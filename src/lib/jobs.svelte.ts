/** Job list state, and the translation from backend events into what a row shows. */

import type {
	EncodePlan,
	JobEvent,
	MediaInfo,
	MediaOutcome,
	Original,
	QueuedFile,
	Stage
} from './ipc';
import { formatBitrate, formatBytes, formatFps } from './format';

export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface Job {
	id: string;
	name: string;
	input: string;
	output: string;
	inputBytes: number;
	/** The cap this file was queued against, whatever the picker says since. */
	limitBytes: number;
	state: JobState;
	/** Short right-aligned status: "queued", "pass 1", "42%", "done". */
	status: string;
	/** Progress through the whole job, 0–1. */
	fraction: number;
	/** The monospace subtitle: what the encoder decided. */
	detail: string;
	outcome?: MediaOutcome;
	error?: string;
	/** True while this job is still expected to delete its source. */
	replacesInput: boolean;
	/**
	 * What became of the source, known only once the job has finished. A
	 * replaced source is gone, which rules out anything that wants to read it —
	 * the before/after comparison above all.
	 */
	original?: Original;
}

const CODEC_LABEL: Record<EncodePlan['codec'], string> = {
	h264: 'h264',
	hevc: 'h265',
	av1: 'av1'
};

/** "1080p60 → 854×480@30 · 2-pass · 732 kbps" — the reasoning, not just a number. */
export function describePlan(plan: EncodePlan, info?: MediaInfo): string {
	const parts: string[] = [];

	const target = `${plan.scale.width}×${plan.scale.height}@${formatFps(plan.scale.fps)}`;
	if (info && (info.width !== plan.scale.width || info.height !== plan.scale.height || info.fps > plan.scale.fps + 0.01)) {
		parts.push(`${info.width}×${info.height}@${formatFps(info.fps)} → ${target}`);
	} else {
		parts.push(target);
	}

	parts.push(CODEC_LABEL[plan.codec]);

	if (plan.rate_control.mode === 'two-pass') {
		parts.push('2-pass');
		parts.push(formatBitrate(plan.rate_control.video_bps));
	} else {
		parts.push(`crf ${plan.rate_control.crf}`);
	}

	if (plan.scale.below_floor) {
		parts.push('at quality floor');
	}

	return parts.join(' · ');
}

/** Output geometry, marking a downscale compactly: "1080->480p30". */
function geometry(plan: EncodePlan, info?: MediaInfo): string {
	const fps = formatFps(plan.scale.fps);
	const rescaled =
		info && (info.width !== plan.scale.width || info.height !== plan.scale.height);
	return rescaled
		? `${info.height}→${plan.scale.height}p${fps}`
		: `${plan.scale.height}p${fps}`;
}

/**
 * The finished-row summary: "312 MB → 19.2 MB · 1080→480p30 · h264 · 2-pass".
 *
 * Sizes lead because that is the answer. The bitrate that used to sit here is
 * an encoder detail — it never told you whether the file was usable.
 */
export function describeResult(inputBytes: number, outcome: MediaOutcome): string {
	const size = `${formatBytes(inputBytes)} → ${formatBytes(outcome.output_bytes)}`;

	if (outcome.kind === 'image') {
		return [size, `${outcome.width}×${outcome.height}`, `quality ${outcome.quality}`].join(' · ');
	}

	const rate =
		outcome.plan.rate_control.mode === 'two-pass'
			? '2-pass'
			: `crf ${outcome.plan.rate_control.crf}`;

	return [size, geometry(outcome.plan, outcome.info), CODEC_LABEL[outcome.plan.codec], rate].join(
		' · '
	);
}

/** "1440×810 · webp · quality 74 · 6 encodes" — what the search settled on. */
export function describeImage(outcome: Extract<MediaOutcome, { kind: 'image' }>): string {
	const parts = [`${outcome.width}×${outcome.height}`, `quality ${outcome.quality}`];
	if (outcome.downscale_steps > 0) {
		parts.push(`downscaled ${outcome.downscale_steps}×`);
	}
	parts.push(`${outcome.encodes} encodes`);
	return parts.join(' · ');
}

function stageStatus(stage: Stage): { status: string; fraction?: number; detail?: string } {
	switch (stage.stage) {
		case 'probing':
			return { status: 'reading', fraction: 0 };
		case 'predicting':
			return { status: 'sampling', fraction: 0 };
		case 'planned':
			return { status: 'planned', detail: describePlan(stage.plan) };
		case 'encoding': {
			const label = stage.of_passes > 1 ? `pass ${stage.pass}/${stage.of_passes}` : 'encoding';
			return { status: label, fraction: stage.overall_fraction };
		}
		case 'correcting':
			return { status: `retry ${stage.attempt}`, detail: `overshot at ${formatBytes(stage.actual_bytes)}, re-encoding` };
		case 'searching':
			return {
				status: `try ${stage.encode}`,
				// Images search rather than predict, so the bar tracks probes.
				fraction: stage.encode / Math.max(stage.of, 1),
				detail: `quality ${stage.quality} → ${formatBytes(stage.bytes)}${stage.fits ? ' ✓' : ''}`
			};
	}
}

/**
 * How many not-yet-known jobs we will hold events for.
 *
 * The buffer only ever holds events for ids the backend just handed us, so it
 * drains almost immediately. The cap is here so that a stray id — one whose row
 * is never created because the add failed — cannot grow the map forever.
 */
const MAX_BUFFERED_JOBS = 64;

export class JobList {
	jobs = $state<Job[]>([]);

	/**
	 * Events that arrived before their row existed.
	 *
	 * A row is created from what `add_files` returns, but the backend starts
	 * work the moment the job is pushed — so `started` and, for a fast image,
	 * even `finished` can reach the webview before that promise resolves.
	 * Dropping those left the row stuck on "queued" with nothing able to move
	 * it. Holding them and replaying on `add` removes the race entirely.
	 */
	#buffered = new Map<string, JobEvent[]>();

	get active(): Job | undefined {
		return this.jobs.find((job) => job.state === 'running');
	}

	get finished(): Job[] {
		return this.jobs.filter((job) => job.state === 'done');
	}

	get waiting(): Job[] {
		return this.jobs.filter((job) => job.state === 'queued');
	}

	/** Anything left to do — running now or waiting its turn. */
	get hasWork(): boolean {
		return this.jobs.some((job) => job.state === 'running' || job.state === 'queued');
	}

	/** True when exactly one file is in play and it has finished — the result-card case. */
	get soleResult(): Job | undefined {
		if (this.jobs.length !== 1) return undefined;
		const only = this.jobs[0];
		return only.state === 'done' ? only : undefined;
	}

	add(files: QueuedFile[], limitBytes: number) {
		for (const file of files) {
			if (this.jobs.some((job) => job.id === file.id)) continue;
			this.jobs.push({
				id: file.id,
				name: file.name,
				input: file.input,
				output: file.output,
				inputBytes: file.input_bytes,
				limitBytes,
				state: 'queued',
				status: 'queued',
				fraction: 0,
				detail: formatBytes(file.input_bytes),
				replacesInput: file.replaces_input
			});

			// Anything that happened while we were waiting for this row.
			const held = this.#buffered.get(file.id);
			if (held) {
				this.#buffered.delete(file.id);
				for (const event of held) this.apply(event);
			}
		}
	}

	remove(id: string) {
		this.jobs = this.jobs.filter((job) => job.id !== id);
		this.#buffered.delete(id);
	}

	/**
	 * Empty the list.
	 *
	 * Rows for work still in the queue go too, so the caller must cancel that
	 * work in the backend first — otherwise it would carry on encoding files
	 * that are no longer on screen.
	 */
	clear() {
		this.jobs = [];
	}

	apply(event: JobEvent) {
		const job = this.jobs.find((candidate) => candidate.id === event.id);
		if (!job) {
			this.#buffer(event);
			return;
		}

		switch (event.event) {
			// Also how a paused job comes back. The encode it had done was
			// thrown away, so the row returns to exactly what it looked like
			// before it started rather than keeping a percentage that no longer
			// means anything.
			case 'queued':
				job.state = 'queued';
				job.status = 'queued';
				job.fraction = 0;
				job.detail = formatBytes(job.inputBytes);
				job.outcome = undefined;
				job.error = undefined;
				break;

			case 'started':
				job.state = 'running';
				job.status = 'starting';
				job.fraction = 0;
				break;

			case 'progress': {
				job.state = 'running';
				const { status, fraction, detail } = stageStatus(event.stage);
				job.status = status;
				if (fraction !== undefined) job.fraction = fraction;
				if (detail !== undefined) job.detail = detail;
				break;
			}

			case 'finished': {
				job.state = 'done';
				job.status = 'done';
				job.fraction = 1;
				job.outcome = event.outcome;
				job.output = event.output;
				job.original = event.original;
				// A replacement that was declined leaves the source in place, so
				// the row stops advertising one.
				job.replacesInput = event.original === 'replaced';
				job.detail = describeResult(job.inputBytes, event.outcome);
				break;
			}

			case 'failed':
				job.state = 'failed';
				job.status = 'failed';
				job.error = event.message;
				job.detail = event.message;
				break;

			case 'cancelled':
				job.state = 'cancelled';
				job.status = 'cancelled';
				job.detail = 'cancelled';
				break;
		}
	}

	/** Hold an event until its row shows up. */
	#buffer(event: JobEvent) {
		const held = this.#buffered.get(event.id);
		if (held) {
			held.push(event);
			return;
		}

		// Evict the oldest rather than grow without bound. Insertion order is
		// what a Map iterates in, so the first key is the stalest.
		if (this.#buffered.size >= MAX_BUFFERED_JOBS) {
			const oldest = this.#buffered.keys().next();
			if (!oldest.done) this.#buffered.delete(oldest.value);
		}

		this.#buffered.set(event.id, [event]);
	}
}
