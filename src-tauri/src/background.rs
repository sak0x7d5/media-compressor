//! Jobs started from Explorer, which run without a window.
//!
//! Picking a size from the right-click menu already says everything the app
//! needs to know, so nothing is shown: the files are compressed and a Windows
//! notification says how it went. Two things follow from having no window, and
//! both live here.
//!
//! * **Reporting.** Explorer starts the app once per selected file, so a batch
//!   arrives in pieces. Results are collected until the work goes quiet, then
//!   summed up once — a notification per file would bury the one that matters.
//! * **Leaving.** A process nobody can see must not outlive its work. Once the
//!   last job is reported and no window was ever shown, the app exits.
//!
//! [`Tracker`] and [`summarise`] are free of Tauri so the decisions can be
//! tested; the functions at the bottom are the wiring.

use crate::queue::{JobEvent, Original};
use crate::shell_menu::format_bytes;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

/// How long the work must stay finished before it is reported.
///
/// A small image compresses in well under a second, so the first file of a
/// selection can be done before Explorer has started the process carrying the
/// second. Long enough to bridge that, short enough to still feel immediate.
const SETTLE: Duration = Duration::from_millis(1500);

/// How long an unseen app stays after its last notification.
///
/// The notification is handed to the system from another thread, and exiting
/// straight away can take it down before Windows has it.
const LINGER: Duration = Duration::from_secs(3);

/// Windows cuts a notification off after a few lines, and FFmpeg's complaints
/// can run to hundreds of characters.
const MAX_REASON_CHARS: usize = 160;

/// What a job was asked to do, kept because the event that ends it does not
/// say — and because the row that would is on a screen nobody is looking at.
#[derive(Debug, Clone)]
pub struct Job {
    pub input: PathBuf,
    pub input_bytes: u64,
    pub limit_bytes: u64,
}

impl Job {
    fn name(&self) -> String {
        self.input.file_name().unwrap_or(self.input.as_os_str()).to_string_lossy().to_string()
    }
}

#[derive(Debug, Clone)]
pub enum Ending {
    /// There is a file under the limit.
    Ready { output: PathBuf, output_bytes: u64, original: Original },
    /// A file was written, but it is still over the limit.
    OverLimit { output_bytes: u64 },
    /// The result was discarded because it was no smaller than the source.
    NotSmaller,
    Failed { reason: String },
}

#[derive(Debug, Clone)]
pub struct Report {
    pub job: Job,
    pub ending: Ending,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Note {
    pub title: String,
    pub body: String,
}

#[derive(Default)]
struct Inner {
    waiting: HashMap<String, Job>,
    reports: Vec<Report>,
    /// Bumped by anything that means "not finished after all", so a settling
    /// timer can tell that it was overtaken.
    generation: u64,
}

/// Which background jobs are outstanding, and how the rest turned out.
#[derive(Default)]
pub struct Tracker {
    inner: Mutex<Inner>,
}

impl Tracker {
    /// Follow a job. Must happen before it is queued: a small image can finish
    /// before the call that queued it returns.
    pub fn register(&self, id: &str, job: Job) {
        let mut inner = self.inner.lock().unwrap();
        inner.generation += 1;
        inner.waiting.insert(id.to_string(), job);
    }

    /// Note that more work is on its way, so nothing settles in the meantime.
    pub fn touch(&self) {
        self.inner.lock().unwrap().generation += 1;
    }

    /// Whether anything is still running or finished but not yet announced.
    pub fn is_busy(&self) -> bool {
        let inner = self.inner.lock().unwrap();
        !inner.waiting.is_empty() || !inner.reports.is_empty()
    }

    /// Take in a job event. Returns the generation to settle on when this was
    /// the end of a job and no background work is left.
    pub fn observe(&self, event: &JobEvent) -> Option<u64> {
        let id = match event {
            JobEvent::Finished { id, .. } | JobEvent::Failed { id, .. } | JobEvent::Cancelled { id } => id,
            _ => return None,
        };

        let mut inner = self.inner.lock().unwrap();
        if let Some(job) = inner.waiting.remove(id) {
            // Cancelling takes a window and a click, so there is nothing to
            // tell anyone: they just did it.
            if let Some(ending) = ending_of(event) {
                inner.reports.push(Report { job, ending });
            }
        }

        inner.waiting.is_empty().then_some(inner.generation)
    }

    /// The finished reports, provided nothing has happened since `generation`.
    pub fn take_settled(&self, generation: u64) -> Option<Vec<Report>> {
        let mut inner = self.inner.lock().unwrap();
        if inner.generation != generation || !inner.waiting.is_empty() {
            return None;
        }
        Some(std::mem::take(&mut inner.reports))
    }
}

fn ending_of(event: &JobEvent) -> Option<Ending> {
    match event {
        JobEvent::Finished { outcome, output, original, .. } => Some(match original {
            Original::KeptNotSmaller => Ending::NotSmaller,
            _ if !outcome.within_limit() => Ending::OverLimit { output_bytes: outcome.output_bytes() },
            _ => Ending::Ready {
                output: PathBuf::from(output),
                output_bytes: outcome.output_bytes(),
                original: *original,
            },
        }),
        JobEvent::Failed { message, .. } => Some(Ending::Failed { reason: message.clone() }),
        _ => None,
    }
}

/// One notification for everything that finished, or `None` if nothing did.
pub fn summarise(reports: &[Report]) -> Option<Note> {
    match reports {
        [] => None,
        [only] => Some(describe_one(only)),
        many => Some(describe_many(many)),
    }
}

fn describe_one(report: &Report) -> Note {
    let name = report.job.name();
    let limit = format_bytes(report.job.limit_bytes);

    match &report.ending {
        Ending::Ready { output, output_bytes, original } => Note {
            title: format!("{name} is ready"),
            body: format!(
                "{} → {}. {}",
                format_bytes(report.job.input_bytes),
                format_bytes(*output_bytes),
                whereabouts(&report.job.input, output, *original)
            ),
        },
        Ending::OverLimit { output_bytes } => Note {
            title: format!("{name} is still too big"),
            body: format!(
                "It only got down to {}, and the limit was {limit}. Try a larger size.",
                format_bytes(*output_bytes)
            ),
        },
        Ending::NotSmaller => Note {
            title: format!("{name} was left alone"),
            body: "Compressing it didn't make it any smaller.".to_string(),
        },
        Ending::Failed { reason } => Note {
            title: format!("Couldn't compress {name}"),
            body: shorten(reason),
        },
    }
}

/// Where to look for the result, since there is no window to show it in.
fn whereabouts(input: &Path, output: &Path, original: Original) -> String {
    if original == Original::Replaced {
        return "The original is in the recycle bin.".to_string();
    }
    if output.parent() == input.parent() {
        return "Saved next to the original.".to_string();
    }
    match output.parent().and_then(Path::file_name) {
        Some(folder) => format!("Saved in {}.", folder.to_string_lossy()),
        None => "Saved.".to_string(),
    }
}

fn describe_many(reports: &[Report]) -> Note {
    let total = reports.len();
    let (mut ready, mut before, mut after) = (0, 0, 0);
    let (mut over, mut unchanged) = (0, 0);
    let mut failed: Vec<String> = Vec::new();

    for report in reports {
        match &report.ending {
            Ending::Ready { output_bytes, .. } => {
                ready += 1;
                before += report.job.input_bytes;
                after += output_bytes;
            }
            Ending::OverLimit { .. } => over += 1,
            Ending::NotSmaller => unchanged += 1,
            Ending::Failed { .. } => failed.push(report.job.name()),
        }
    }

    let title = if ready == total {
        format!("{total} files are ready")
    } else {
        format!("{ready} of {total} files are ready")
    };

    let mut lines = Vec::new();
    if ready > 0 {
        lines.push(format!("{} → {} in total.", format_bytes(before), format_bytes(after)));
    }
    if over > 0 {
        lines.push(format!("{over} still too big for the limit."));
    }
    if unchanged > 0 {
        lines.push(format!("{unchanged} couldn't be made any smaller."));
    }
    match failed.as_slice() {
        [] => {}
        [name] => lines.push(format!("{name} failed.")),
        [name, rest @ ..] => lines.push(format!("{name} and {} more failed.", rest.len())),
    }

    Note { title, body: lines.join(" ") }
}

fn shorten(reason: &str) -> String {
    if reason.chars().count() <= MAX_REASON_CHARS {
        return reason.to_string();
    }
    let cut: String = reason.chars().take(MAX_REASON_CHARS).collect();
    format!("{}…", cut.trim_end())
}

/// Wait for the work to stay finished, report it, and leave if nobody is
/// looking. Runs on its own thread so the encode worker is never held up.
pub fn settle_later(app: &AppHandle, generation: u64) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(SETTLE);

        let Some(state) = app.try_state::<crate::commands::AppState>() else { return };
        let Some(reports) = state.background.take_settled(generation) else { return };

        if let Some(note) = summarise(&reports) {
            // Nothing to do about a refusal: notifications can be switched off
            // system-wide, and the file is on disk either way.
            let _ = app.notification().builder().title(note.title).body(note.body).show();
        }

        if crate::window_is_hidden(&app) {
            std::thread::sleep(LINGER);
            // Held across all three checks: `take_launches` bumps the
            // generation under this same lock, so files cannot slip from
            // the inbox towards the queue between one check and the next.
            let inbox = app.state::<crate::Inbox>();
            let waiting = inbox.0.lock().unwrap();
            let finished = waiting.is_empty()
                && state.queue.active_count() == 0
                && state.background.take_settled(generation).is_some();
            drop(waiting);
            if finished && crate::window_is_hidden(&app) {
                app.exit(0);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::images::ImageOutcome;
    use crate::pipeline::MediaOutcome;

    fn job(name: &str) -> Job {
        Job {
            input: Path::new("clips").join(name),
            input_bytes: 312_000_000,
            limit_bytes: 20_000_000,
        }
    }

    fn finished(id: &str, output_bytes: u64, within_limit: bool, original: Original) -> JobEvent {
        JobEvent::Finished {
            id: id.to_string(),
            outcome: MediaOutcome::Image(ImageOutcome {
                output_bytes,
                quality: 74,
                width: 1920,
                height: 1080,
                downscale_steps: 0,
                encodes: 3,
                within_limit,
            }),
            output: Path::new("clips").join("out.webp").to_string_lossy().to_string(),
            original,
        }
    }

    fn report(name: &str, ending: Ending) -> Report {
        Report { job: job(name), ending }
    }

    fn ready(output_bytes: u64) -> Ending {
        Ending::Ready {
            output: Path::new("clips").join("out.mp4"),
            output_bytes,
            original: Original::Kept,
        }
    }

    #[test]
    fn a_batch_settles_only_once_its_last_job_has_ended() {
        let tracker = Tracker::default();
        tracker.register("a", job("a.png"));
        tracker.register("b", job("b.png"));

        assert_eq!(tracker.observe(&finished("a", 1, true, Original::Kept)), None);
        let generation = tracker.observe(&finished("b", 1, true, Original::Kept)).unwrap();

        assert_eq!(tracker.take_settled(generation).unwrap().len(), 2);
    }

    /// Explorer starts one process per file, so the second file can turn up
    /// after the first is already done. That has to stay one notification.
    #[test]
    fn a_file_arriving_late_joins_the_batch_instead_of_splitting_it() {
        let tracker = Tracker::default();
        tracker.register("a", job("a.png"));
        let early = tracker.observe(&finished("a", 1, true, Original::Kept)).unwrap();

        tracker.register("b", job("b.png"));
        assert!(tracker.take_settled(early).is_none(), "the first timer was overtaken");

        let late = tracker.observe(&finished("b", 1, true, Original::Kept)).unwrap();
        assert_eq!(tracker.take_settled(late).unwrap().len(), 2, "both files in one report");
    }

    /// The gap between files being handed to the frontend and coming back as
    /// jobs is the one moment an unseen app could decide it has nothing to do.
    #[test]
    fn work_on_its_way_stops_the_app_from_settling() {
        let tracker = Tracker::default();
        tracker.register("a", job("a.png"));
        let generation = tracker.observe(&finished("a", 1, true, Original::Kept)).unwrap();

        tracker.touch();
        assert!(tracker.take_settled(generation).is_none());
    }

    #[test]
    fn jobs_from_the_window_are_never_reported() {
        let tracker = Tracker::default();
        let generation = tracker.observe(&finished("x", 1, true, Original::Kept)).unwrap();
        assert!(summarise(&tracker.take_settled(generation).unwrap()).is_none());
    }

    #[test]
    fn a_cancelled_job_is_not_news() {
        let tracker = Tracker::default();
        tracker.register("a", job("a.png"));
        let generation = tracker.observe(&JobEvent::Cancelled { id: "a".into() }).unwrap();
        assert!(tracker.take_settled(generation).unwrap().is_empty());
    }

    #[test]
    fn a_finished_file_says_what_it_shrank_to_and_where_it_is() {
        let note = summarise(&[report("clip.mov", ready(19_200_000))]).unwrap();
        assert_eq!(note.title, "clip.mov is ready");
        assert_eq!(note.body, "312.0 MB → 19.2 MB. Saved next to the original.");
    }

    #[test]
    fn a_result_over_the_limit_is_not_called_ready() {
        for original in [Original::Kept, Original::KeptOverLimit] {
            let ending = ending_of(&finished("a", 24_000_000, false, original)).unwrap();
            let note = summarise(&[report("clip.mp4", ending)]).unwrap();
            assert_eq!(note.title, "clip.mp4 is still too big");
            assert!(note.body.contains("24.0 MB") && note.body.contains("20.0 MB"), "{}", note.body);
        }
    }

    #[test]
    fn a_mixed_batch_counts_what_worked_and_names_what_did_not() {
        let note = summarise(&[
            report("a.mp4", ready(20_000_000)),
            report("b.mp4", ready(18_000_000)),
            report("c.mp4", Ending::NotSmaller),
            report("d.mp4", Ending::Failed { reason: "no".into() }),
        ])
        .unwrap();
        assert_eq!(note.title, "2 of 4 files are ready");
        assert_eq!(
            note.body,
            "624.0 MB → 38.0 MB in total. 1 couldn't be made any smaller. d.mp4 failed."
        );
    }

    #[test]
    fn a_long_failure_is_cut_to_fit() {
        let note = summarise(&[report("a.mp4", Ending::Failed { reason: "é".repeat(500) })]).unwrap();
        assert_eq!(note.body.chars().count(), MAX_REASON_CHARS + 1);
    }
}
