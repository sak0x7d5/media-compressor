# Too ~~broke~~... I mean, too smart not to buy Nitro? I GOTCHA!

Compress. Upload. Fail. Lower the bitrate. Repeat.

**Or — drop it here once.** Media Compressor takes a video or an image and a
target size, and hands back the best-looking file that fits under it. First try.

Built because Discord caps attachments and keeps moving the cap: 25 MB → 8 → 25
→ 10 → **20 MB (13 August 2026)**. Nothing about this app is Discord-specific
though; Discord is just the loudest preset.

---

## "Why not just use one of those websites?"

Because to compress a 400 MB clip on a website, you have to upload 400 MB first.

That restates the problem rather than solving it. You have a file that is too big
to send, and the proposed fix is to send it somewhere else — over the slowest
link you own. Home connections upload several times slower than they download,
so a few hundred megabytes is minutes of progress bar *before any compression
has started*. Then a queue. Then a download.

This encodes on the machine the file is already on. Nothing is uploaded.

### The caveats stack up from there

| | Browser-based compressor | This |
|---|---|---|
| Before it starts | Upload the entire file | Nothing — the file is already here |
| Input size limit | Usually capped, often below the sizes that need compressing | Whatever your disk holds |
| What you ask for | A quality preset, or a percentage | The exact number of bytes |
| If it misses the cap | Lower a setting, re-upload, wait again | Measured and corrected automatically |
| Resolution | Left alone, bitrate starved until it blocks | Fitted to the budget before encoding starts |
| Several files | One at a time | A queue |
| Privacy | Your footage sits on a stranger's server | Never leaves the machine |
| Cost | Free tier, a watermark, or a subscription | Free |

The input cap is the one worth dwelling on: **a compressor that rejects files
over 100 MB only works on files you did not need to compress.** It fails at
precisely the moment it becomes useful.

In fairness, a few sites do let you type a target size. Almost none of them then
*change the picture to fit it* — they hold your resolution and starve the
bitrate, which is how you get 1080p that looks like wet paper. That decision is
the entire subject of the next section.

### Where a website stops, and this doesn't

A website hands you a file in your Downloads folder. You still have to find it,
drag it into Discord, and hope you grabbed the right one of the four you made.

- **Copy** puts the result on the clipboard *as a file*. Ctrl+V in the Discord
  message box attaches it — no folder, no dragging.
- **Right-click → Shrink → a size** in Explorer, and it never has to be opened
  in anything at all. A notification says when the file is ready.
- **Drop in twelve clips and walk away.** They encode one after another, because
  two at once finish no sooner — they only make both progress bars lie.

### Use something else if

- **You are on a phone, a Chromebook, or a locked-down work machine.** A website
  runs anywhere. This needs Windows and an install, and that is a real advantage
  for the website, not a small one.
- **You compress one file a year.** An install — and the installer carries a
  full FFmpeg, so it is not small — to save a single upload is a bad trade.
- **You want the controls, not the answer.** Handbrake exposes every knob this
  decides for you. If you already know which ones you want, use it.

### And Nitro?

Nitro raises the ceiling. It does not make anything smaller. It is a monthly fee,
it has a limit of its own that you will eventually hit, and it does nothing for
every other place you have to fit a file under a number. If you already pay for
it, enjoy — you still cannot send a 400 MB clip.

---

## What makes it different

Most size-targeting tools do one of two things badly. They guess a bitrate and
overshoot, so you re-encode three times. Or they aim so far under the cap that
you send a mushy file when 19.9 MB was available.

This one treats the cap as a budget to *spend*, not a wall to hide from.

**1. It fits the picture to the budget before it encodes anything.**
This is the biggest quality lever and the step most tools skip. 1080p at 900 kbps
isn't soft 1080p — it's blocking and smear. The same 900 kbps at 540p is a clean
540p. The app computes bits per pixel (`bitrate / (width × height × fps)`), walks
a resolution ladder, and picks the largest picture that still clears the codec's
quality floor. Resolution is spent down to 480p before framerate is touched at
all, because below that, lost detail hurts more than judder does.

**2. It only uses two-pass when it has to.**
Two-pass is *rate control*, not a quality mode. If a short sample encode predicts
the file already fits at a quality target, it ships a plain CRF encode — which
spends *fewer* bits than the budget and looks better per byte than any VBR pass.
Two-pass only comes out when the file would otherwise bust the cap.

**3. It checks its work.**
The output is measured. Over the limit → one corrective re-encode scaled by how
far it missed, with audio excluded from the ratio because audio is a fixed cost.
Capped at two corrections; an unbounded bisection converges beautifully and turns
a 40-second job into four minutes.

**4. Images get a real search, not an estimate.**
An image encode takes milliseconds, so there's nothing to predict — it binary
searches the quality parameter against the actual encoder until the file lands
just under target, then downscales only if no quality setting fits.

---

## Codec defaults, and why

| Target | Default | Reason |
|---|---|---|
| Discord video | **H.264** | Discord disabled AV1 video embeds — their servers can't generate a thumbnail for it, so an AV1 file posts as a bare download link with no inline player. |
| Other video | AV1 (opt-in) | ~25–30% fewer bits than H.265 at equal quality. Much slower. |
| Images | **WebP** | Discord added native WebP and AVIF support. WebP encodes in milliseconds; AVIF is smaller but seconds per image, and the search does that seven times. |

Audio matters more than it looks: at a 20 MB cap on a three-minute clip, 128 kbps
stereo is 15% of the whole file. Default is AAC 96k, dropping down a ladder
before video is allowed to fall below its quality floor.

Hardware encoders (NVENC/QSV/AMF) are deliberately **not** the default. They're
faster and meaningfully worse per bit, which is the wrong trade when the entire
job is fitting under a cap.

---

## Upload limits

Limits live in data, not code, in three layers:

1. a built-in list compiled into the binary, which can never fail to load;
2. a user copy in the config directory, which wins when present;
3. optionally, a URL you control, re-checked once a day.

**With no URL configured — the default — the app makes no network requests for
presets at all.** Set one in Settings and a platform changing its cap stops
needing a new release. Fetched lists are validated, not trusted: https only,
size-capped, and every entry checked for sane sizes and unique ids before it is
allowed to replace anything.

Every target aims at 95% of the stated limit by default. "20 MB" is ambiguous
between 20,000,000 and 20,971,520 bytes and platforms disagree about which they
mean; nobody has ever been annoyed that a file came out at 19.2 MB.

---

## Where results go

Four choices, in Settings:

| Mode | Result | Original |
|---|---|---|
| Next to the original *(default)* | `clip (compressed).mp4` | untouched |
| In a folder I choose | `clip.mp4`, in that folder | untouched |
| Ask me each time | `clip.mp4`, in the folder picked per batch | untouched |
| Replace the original | `clip.mp4`, where `clip.mp4` was | **recycle bin** |

A result landing in a folder of its own keeps the source's exact name; sharing a
folder with the source it has to be distinguished, hence the suffix. Names
matter here because Discord shows the filename to everyone in the channel.

**Replacing gives up files you already had, and lossy compression is not
reversible.** It is off by default, asks for confirmation the first time it is
switched on, and the footer says `replacing originals` for as long as it stays
on. What it does not do:

- It never encodes over the file it is reading. The encode goes to a scratch
  file beside the original, and only a *finished* encode is moved into place —
  a crash, a cancel, or a failed encode leaves the original as it was.
- It never touches a file that isn't the one being compressed. Compressing
  `clip.mov` next to an unrelated `clip.mp4` steps around the `clip.mp4` rather
  than consuming it.
- It never trades a file for a worse one. A result that comes out no smaller
  than its source is discarded and the original left alone — that outcome would
  be larger *and* re-encoded.
- It never trades a file for one that still doesn't fit. A result that missed
  the limit is discarded too, because taking the original's place would leave
  nothing to encode again from at a looser target.
- It never deletes outright. Replaced originals go to the recycle bin, because
  the file standing in for them is lossy and may be the only copy there was. A
  bin that refuses the file stops the swap rather than falling back to erasing
  it. Emptying the bin is still final, so keep anything you cannot re-download
  backed up elsewhere.

A format change replaces across the extension: compressing `clip.mov` leaves
`clip.mp4` and no `clip.mov`. Comparing before and after is unavailable for a
replaced file, because there is no longer a "before" to read.

## Explorer right-click

Offered once, the first time the app opens, and toggleable afterwards under
Settings → Explorer right-click. It puts a **Shrink** cascade on videos
and images:

```
Shrink  >   Discord Free · 20.0 MB
            Discord      >   Free · 20.0 MB
            Email        >   Gmail attachment · 25.0 MB
            Messaging    >   ...
            Choose a size…
```

Not "Compress": Windows 11 already puts its own **Compress to...** — which
makes a ZIP — in the same menu, and two neighbouring entries opening with the
same verb is a coin flip for the reader.

The submenu is generated from the preset list rather than hardcoded, so editing
a size in Settings or picking one up from a remote refresh rewrites the menu to
match. The default preset is promoted to the top level so the common case is two
clicks. Each size passes `--target <bytes>`, and a value that fails to parse or is implausible as an
upload limit is ignored rather than fatal — you still get your files, just at the
default size.

**Picking a size runs without a window.** The menu already said which files and
how small, so there is nothing left to ask: the app starts hidden, compresses,
sends a Windows notification with the result, and exits. If its window is
already open the files join the queue there, and it stays where it is rather
than jumping in front of what you are doing. Closing that window while such
files are outstanding hides it until they are done. The window appears only when
something needs one, such as FFmpeg being missing. *Choose a size…* passes
`--choose`, opens the window, and holds the files until you have picked.

Explorer starts the app once per selected file, so a batch arrives in pieces.
Files wait in the backend until the UI collects them, which is what stops the
later ones being lost while the first is still starting, and results are
reported once the work has been quiet for a moment, so a dozen files make one
notification rather than twelve.

Registration writes under `HKEY_CURRENT_USER\Software\Classes`, so it needs no
administrator rights and touches no other account on the machine. It attaches
per extension rather than to `*`, which keeps the entry off every text file and
spreadsheet, and it hangs off `SystemFileAssociations` rather than a ProgID so
it survives the user changing their default video player.

All twenty extensions point at **one** shared definition of the submenu through
`ExtendedSubCommandsKey`, so adding a preset rewrites a single key rather than
twenty copies of the same tree. Nesting uses an empty `SubCommands` plus a
`shell` subkey, which keeps the whole thing per-user; a semicolon-separated
list there would instead resolve against the machine-wide `CommandStore`, which
needs administrator rights.

**On Windows 11 the entry appears under "Show more options"**, not in the short
menu that opens first. Nothing about the registry can change that: the short
menu only lists `IExplorerCommand` handlers shipped in a signed MSIX package.
It is the same reason 7-Zip's entry lives down there.

`register` and `unregister` are exact inverses, and both trees are rebuilt from
scratch on every registration rather than merged into — a shrunken preset list
would otherwise leave orphaned entries behind. A part-written menu reports
itself as disabled, so re-enabling it rewrites the whole list and repairs the
gap.

Uninstalling removes the keys too, from `src-tauri/nsis/hooks.nsh`, rather than
by calling `unregister` — by uninstall time there may be no working copy of the
app left to run it, and someone who never opened Settings would be left with the
keys regardless. That means the extension list exists in two places, so tests in
`shell_integration.rs` read the `.nsh` file and fail if the two drift apart; the
failure mode otherwise is silent, a menu entry pointing at an executable that no
longer exists. The hook assumes the per-user install NSIS defaults to: under
`installMode: "perMachine"` the uninstaller runs elevated, `HKCU` resolves to the
administrator's hive, and it would clean nothing.

---

## FFmpeg

FFmpeg does all the actual encoding, and the installer carries it, so a first
launch has nothing to download and nothing to explain. Four places are searched,
in this order:

1. **The app's own downloaded copy**, in its app-data folder. Installs from
   before FFmpeg was bundled have one, and whatever an existing install is
   already using stays in use — an ordinary launch never switches encoders
   behind your back.
2. **`MEDIA_COMPRESSOR_FFMPEG`**, a directory containing `ffmpeg` and `ffprobe`.
   Exempt from the check below: its whole purpose is pointing the app at an
   unusual build deliberately.
3. **The copy shipped in the installer**, in the app's resource folder. It
   outranks PATH because it is the one build every encoder was checked against.
4. **Your PATH** — an FFmpeg you already have.

Only if none of those turn anything up does it fall back to downloading one,
into its own folder, verifying the binaries execute before accepting the
install. That path is now an emergency exit, not the normal first run.

### What ships, and how it is chosen

`scripts/ffmpeg-pin.json` pins one gyan.dev build by version and SHA-256, and
`scripts/fetch-ffmpeg.mjs` fetches it when the installer is built. Two choices
in that pin are not obvious:

- **The *full* build, not *essentials*.** Essentials has no `libsvtav1`, and
  choosing AV1 asks for it. Full carries `libx264`, `libx265` and `libsvtav1`.
- **The *shared* build, not static.** A static full build is ~230 MB per
  executable, and `ffmpeg` and `ffprobe` each carry the same code. The shared
  build keeps it in one set of DLLs next to two sub-megabyte executables.

The build fails if the archive does not hash to the pinned value, or — on the
Windows build machine — if the unpacked `ffmpeg.exe` does not run and list all
three encoders. `ffplay` is dropped; this app never launches it.

To move to a newer FFmpeg, `node scripts/fetch-ffmpeg.mjs --print-latest` prints
the current gyan.dev version with the hash it publishes beside the archive.

### On trusting the FFmpeg you already have

Builds differ in which encoders were compiled in, and one missing encoder
otherwise surfaces minutes later as a dead job on a file you already dropped. So
a build on PATH is adopted only after being asked, out loud, whether it has
every encoder this app can ask for — `libx264`, `libx265` and `libsvtav1`, a
list derived from `VideoCodec` so it cannot drift.

That costs one `ffmpeg -encoders` the first time and nothing afterwards: the
answer is cached in `system.json` next to the binary's size and timestamp, and
a build that changes underneath us fails that match and gets asked again. If
your FFmpeg doesn't make the bar, the first-run screen says which encoder it
lacks rather than downloading in silence.

Settings shows which of the three is in use and lets you move between the two
that are yours to choose: download a private copy while using your own, or
switch to your own and delete the private copy.

### On integrity

The FFmpeg in the installer is pinned to a specific build and checked against
the SHA-256 gyan.dev publishes beside it, at build time. That proves the file is
the one gyan.dev published and not corrupted or swapped in transit; it does not
prove gyan.dev itself is trustworthy, and it is no substitute for signing the
installer, which is what Windows SmartScreen actually judges.

The *fallback* download used when no FFmpeg can be found still fetches a rolling
"latest" essentials build and is held only to HTTPS and to its binaries actually
running. Its archive hash and resolved version are recorded in `install.json`
next to the binaries so a later launch can detect the install changing
underneath it. (gyan.dev does publish a `.sha256` for that file too; this path
does not use it yet.)

The fallback archive also carries `ffplay`, which this app never launches; it is
deleted after unpacking rather than left as another 90 MB of someone's disk.

---

## Releases and updating

Nobody reinstalls this app to get a new version of it. A few seconds after
launch it asks the release page whether anything newer exists; if so a one-line
bar appears with the version number and a link to what changed. Clicking
**Update** downloads the installer, runs it, and the app comes back on the new
version. Nothing downloads before you say so, and the bar's **Update** button
stays disabled while the queue is busy — installing closes the app, and losing
a half-finished encode to a version bump is a bad trade.

The launch check is one HTTPS request to the release page and can be turned off
in Settings, where there is also a **Check now** button and the full release
history.

**Nothing is trusted because it came from the right URL.** Every installer is
signed with a private key that lives on the maintainer's machine, and the
matching public key is compiled into the app. A download whose signature does
not verify is discarded rather than run — so a compromised release host, or
anyone who talks the app into fetching from somewhere else, still cannot get a
binary executed.

### What's new

`CHANGELOG.md` is compiled into the binary — `include_str!`, not a resource
file, so it cannot go missing. On the first launch of a version you haven't
seen, its entries are shown once. A fresh install shows nothing: a changelog is
a poor greeting for someone who has never used the app.

That same file is the source for the notes on the GitHub release and in the
update prompt, lifted out by `pnpm notes` during the release build. Write
entries for the person deciding whether to click Update, not for the commit
log. Changes that have not shipped yet go under `## [Unreleased]`, which the
app ignores until the heading becomes a version.

### Cutting a release

```bash
pnpm version:set 0.2.0
```

That writes the version to `package.json`, `Cargo.toml`, `Cargo.lock` and
`tauri.conf.json` together, and refuses to run without a changelog entry for it
— rename `[Unreleased]` to the version first. The version in `tauri.conf.json`
is the one that reaches `latest.json`, so the four have to agree. Then:

```bash
git commit -am "release v0.2.0"
git tag v0.2.0 && git push origin main v0.2.0
```

That triggers a workflow which runs the tests, builds the installer, signs it,
and creates a **draft** release with the changelog entry as its notes and a
`latest.json` describing the new version. GitHub serves nothing from a draft
until it is published from the Releases page. Once it is, installed copies find
the `latest.json` and offer the update. Until then the in-app check reports that
the server answered but had no release to offer, which is exactly right.

The tag has to match the version in `tauri.conf.json`, and the workflow stops if
it doesn't. That version — not the tag — is what `latest.json` advertises, so
tagging `v0.2.0` on a tree still saying `0.1.0` would publish a release every
installed copy reads as "nothing newer here". It is the one mistake this process
can make silently, which is why it is checked rather than documented and hoped
for. The workflow also refuses if the updater endpoint compiled into the app
does not point at the repository doing the publishing — renaming the repository
is cheap, and forgetting that URL would ship an app that quietly stops being
offered updates.

Running the workflow by hand from the Actions tab builds the installer without
publishing anything, and keeps it as a downloadable artifact, which is the way
to check it works — or to get a runnable build of any branch — before
committing to a tag.

**One thing must be true before a release can be built:**

The **`TAURI_SIGNING_PRIVATE_KEY` secret must be set** to the contents of the
private key file, under Settings → Secrets and variables → Actions. The key
lives outside this repository by design and must never be committed. Back it up
somewhere you will still have it in two years: losing it means every existing
install is stranded, because a new key produces signatures old builds will
correctly refuse, and the only way out is asking everyone to reinstall by hand.

The repository also has to be public, so an installed copy can fetch
`latest.json` without a login — that part is already done.

Until a release is published, the in-app check reports that the server answered
but had no release to offer — the same thing it says while a release is still a
draft — and Settings shows that message rather than guessing at a cause.

**Update support only works forward.** A copy of the app can only update itself
if the build the user installed already contained the updater. Anyone running a
build from before this was added has to install once manually.

---

## Development

### Running it

From inside the checkout — both commands need the project folder as the working
directory, not your home folder:

```bash
cd media-compressor
pnpm install
pnpm tauri dev
```

That builds the Rust side, starts Vite, and opens the app. The first build takes
several minutes because Rust compiles every dependency from scratch; after that
it is seconds, and edits to the UI reload without a restart. Ctrl+C stops it.

FFmpeg is not a prerequisite for running it — a debug build uses whatever is on
PATH, and downloads its own if there is nothing there. To build the installer
with FFmpeg inside it, run `pnpm ffmpeg:fetch` first (it needs 7-Zip on PATH);
without it the build still succeeds and simply bundles nothing.

### On a machine that has never built this

Requires Rust (stable), Node 20+, pnpm 10.33+, and a C toolchain with the system
webview headers. There is a script per platform that installs whatever of that
is missing, then installs dependencies and starts the app.

**Windows** — installs through winget, and additionally the MSVC C++ build tools
and the WebView2 runtime:

```powershell
New-Item -ItemType Directory -Force -Path "$HOME\code" | Out-Null
Set-Location "$HOME\code"
git clone https://github.com/sak0x7d5/media-compressor.git
Set-Location media-compressor
powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

`-ExecutionPolicy Bypass` is for that one run only — Windows refuses unsigned
scripts by default and this changes nothing permanently.

**macOS and Linux** — Xcode command line tools on macOS, and the WebKitGTK
development headers through apt, dnf or pacman on Linux:

```bash
mkdir -p ~/code && cd ~/code
git clone https://github.com/sak0x7d5/media-compressor.git
cd media-compressor
./scripts/setup.sh
```

Either script skips anything already present, so re-running it is harmless.
`-NoStart` (Windows) or `--no-start` (Unix) sets the machine up without
launching anything.

One thing they handle that is easy to hit by hand: a pnpm older than 10.33 rejects
this project's `pnpm-workspace.yaml` — it holds settings rather than a workspace,
so it has no `packages` field — which the scripts fix by upgrading, and, if an
older copy still wins PATH, by calling the newer one directly and telling you
where each one lives.

Windows is the only platform the app is *released* for; the Mica window effect
and the NSIS installer are Windows-only. It builds and runs on the other two for
development.

Tests:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

The unit tests are pure — no FFmpeg, no I/O, no async — because that is where
the quality decisions live and they have to be checkable without spawning a
process. The integration tests in `src-tauri/tests/end_to_end.rs` run real
encodes; they generate their own source clips rather than checking a binary into
the repo, and skip with a printed note when FFmpeg can't be found.

Building an installer additionally needs a signing key. `createUpdaterArtifacts`
is on and a public key is compiled into the binary, so Tauri refuses to produce
updater artifacts it cannot sign — `pnpm tauri build` fails with "a public key
has been found, but no private key" until one is present:

```powershell
pnpm tauri signer generate --ci -p "" -w "$env:USERPROFILE\.tauri\mc-dev.key"

$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$env:USERPROFILE\.tauri\mc-dev.key" -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""

pnpm tauri build
```

A key generated this way does not match the public key compiled in, so the
installer it produces can be installed by hand but can never be *offered* to an
existing install as an update — which is exactly what a local build is for. The
real key lives outside this repository and belongs only in CI. Neither key is
ever committed; keeping the file outside the working tree is the simplest way to
guarantee that.

```
src-tauri/src/
├── strategy/       budget, resolution ladder, CRF-vs-two-pass decision (pure)
├── ffmpeg/         locating, acquiring, probing, encoding, sampling
├── images.rs       binary-search quality targeting
├── pipeline.rs     probe → plan → encode → verify → correct
├── queue.rs        serial video, pause/resume, per-job cancellation
├── changelog.rs    CHANGELOG.md, compiled in and parsed (pure)
├── updates.rs      self-updating, and which entries this profile has been shown
└── commands.rs     the surface the UI calls
```

---

## Licensing note

FFmpeg builds that include x264 and x265 are GPL. This app calls a separate
`ffmpeg` executable rather than linking the libraries, which keeps the two at
arm's length. Statically linking libav into this binary would put the whole app
under the GPL — worth knowing before changing how FFmpeg is invoked.

**The installer redistributes FFmpeg, so the GPL applies to that part.** The
bundled build is gyan.dev's *full-shared* build of FFmpeg, licensed
**GPL v3**, as the build's own `README.txt` states. Installed next to the app,
in the `ffmpeg` folder of its resources, are the full licence text (`LICENSE`)
and that `README.txt`, which records the build's configuration and the exact
source commit it was built from. The corresponding source for the pinned
version is FFmpeg's at the commit named there — see
<https://github.com/FFmpeg/FFmpeg> — and the build comes from
<https://www.gyan.dev/ffmpeg/builds/>. This app's own code is a separate work
that runs FFmpeg as a child process and is not combined with it. That is a
reading of the licence, not legal advice; anyone redistributing a modified
installer should read the GPL for themselves.
