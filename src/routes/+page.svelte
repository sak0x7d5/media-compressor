<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { getVersion } from '@tauri-apps/api/app';
	import { getCurrentWebview } from '@tauri-apps/api/webview';
	import { open } from '@tauri-apps/plugin-dialog';
	import type { UnlistenFn } from '@tauri-apps/api/event';

	import ChooseSize from '$lib/components/ChooseSize.svelte';
	import ComparePreview from '$lib/components/ComparePreview.svelte';
	import DropZone from '$lib/components/DropZone.svelte';
	import FileRow from '$lib/components/FileRow.svelte';
	import FirstRun from '$lib/components/FirstRun.svelte';
	import ResultCard from '$lib/components/ResultCard.svelte';
	import Settings from '$lib/components/Settings.svelte';
	import ShellOffer from '$lib/components/ShellOffer.svelte';
	import TargetPicker from '$lib/components/TargetPicker.svelte';
	import UpdateBar from '$lib/components/UpdateBar.svelte';
	import WhatsNew from '$lib/components/WhatsNew.svelte';

	import { JobList, type Job } from '$lib/jobs.svelte';
	import { Updater } from '$lib/updates.svelte';
	import { formatBytes } from '$lib/format';
	import {
		addFiles,
		cancelAll,
		cancelJob,
		changelog,
		copyToClipboard,
		dismissShellOffer,
		dismissWhatsNew,
		installFfmpeg,
		onInstallProgress,
		onJobEvent,
		onOpenFiles,
		pauseQueue,
		previewPair,
		resumeQueue,
		revealInFolder,
		setAutoCheck,
		setShellMenu,
		showWindow,
		startup,
		systemFfmpeg,
		takeLaunches,
		useSystemFfmpeg,
		uiReady,
		updatePrefs,
		whatsNew,
		type EncodeSettings,
		type Launch,
		type FfmpegStatus,
		type InstallProgress,
		type OutputMode,
		type PresetFile,
		type PreviewPair,
		type Release,
		type SystemBuild,
		type UpdatePrefs
	} from '$lib/ipc';

	const CUSTOM = '__custom__';
	/* Must stay a superset of EXTENSIONS in shell_integration.rs: anything the
	   Explorer menu offers has to be accepted here, or right-clicking a file the
	   app itself advertised ends in "that file type is not supported".

	   It keeps 'ts' even though the Explorer menu drops it: dragging a file in
	   or picking it from the browse dialog is a deliberate choice about that one
	   file, so a TypeScript source can never turn up here unasked the way a
	   registered .ts menu entry turns up on every source file on the machine. */
	const MEDIA_EXTENSIONS = [
		'mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'gif',
		'png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'tif', 'tiff'
	];

	/** How long to leave the window alone before asking about updates. Long
	    enough that a launch which arrived with a file to compress is already
	    encoding, short enough that nobody has closed the app yet. */
	const UPDATE_CHECK_DELAY_MS = 4000;

	const jobs = new JobList();
	const updater = new Updater();
	let checkTimer: ReturnType<typeof setTimeout> | undefined;

	let version = $state('');
	let prefs = $state<UpdatePrefs | null>(null);

	/** The release-notes panel: the greeting after an update, or the full
	    history when asked for from Settings. */
	type NotesView = {
		title: string;
		subtitle?: string;
		releases: Release[];
		dismissLabel: string;
		/** Closing it records the version as seen. Only the greeting does. */
		acknowledge: boolean;
	};
	let notes = $state<NotesView | null>(null);

	let status = $state<FfmpegStatus | null>(null);
	/* Only consulted when there is nothing installed, to explain why an FFmpeg
	   the user can see on their PATH is not the one about to be used. The
	   backend decided this at startup and cached it, so asking is free. */
	let systemBuild = $state<SystemBuild | null>(null);
	let presets = $state<PresetFile | null>(null);
	let selectedId = $state('');
	let customBytes = $state(20_000_000);

	let installing = $state(false);
	let installProgress = $state<InstallProgress | null>(null);
	let installError = $state<string | null>(null);

	let hovering = $state(false);
	let toast = $state<string | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;

	let showSettings = $state(false);
	let shellSupported = $state(false);
	let offerShellMenu = $state(false);

	/* Files sent by "Choose a size…", waiting for one. */
	let choosing = $state<string[]>([]);

	/* Where results go. "beside" writes next to the original, which is the
	   default and needs no folder at all. */
	let outputMode = $state<OutputMode>('beside');
	/* Replacing is the one mode that gives up a file the user already had, so it
	   stays visible in the footer rather than only in the settings panel it was
	   set from. */
	const replacing = $derived(outputMode === 'replace');
	let outputDir = $state<string | null>(null);
	let preview = $state<PreviewPair | null>(null);
	let previewBusy = $state(false);
	/* The clip the open comparison came from, kept so that scrubbing can go
	   back to the same two files without depending on the job still being
	   the one on screen. Duration is zero for a still, which has no
	   timeline. */
	let previewSource = $state<{ input: string; output: string; duration: number } | null>(null);
	let previewSeeking = $state(false);
	let seekToken = 0;
	let seekTimer: ReturnType<typeof setTimeout> | undefined;
	/* Frames already pulled for the open comparison. Going back and forth
	   between two moments is how this gets used, and the second visit
	   should not pay ffmpeg again. Bounded because each entry is two
	   base64 frames. */
	const SEEK_CACHE_LIMIT = 16;
	let seekCache = new Map<string, PreviewPair>();

	let options = $state<Omit<EncodeSettings, 'target_bytes'>>({
		safety_margin: 0.95,
		codec: 'h264',
		bias: 'balanced',
		speed: 'balanced',
		image_format: 'webp'
	});

	const limitBytes = $derived(
		selectedId === CUSTOM
			? customBytes
			: (presets?.presets.find((preset) => preset.id === selectedId)?.bytes ?? customBytes)
	);

	const settings = $derived<EncodeSettings>({ ...options, target_bytes: limitBytes });
	const soleResult = $derived(jobs.soleResult);

	/* Stopping keeps the queue, so the footer has to distinguish "nothing left
	   to do" from "plenty left, deliberately not doing it". */
	let paused = $state(false);
	const hasWork = $derived(jobs.hasWork);

	/* A finished row can be opened to get the same result card a single file
	   gets. Only finished jobs have a result to show, and the selection is
	   dropped the moment that job stops existing. */
	let openJobId = $state<string | null>(null);
	const selectedJob = $derived(
		openJobId
			? jobs.jobs.find((job) => job.id === openJobId && job.state === 'done')
			: undefined
	);
	const detailJob = $derived(selectedJob ?? soleResult);
	const canGoBack = $derived(Boolean(selectedJob) && jobs.jobs.length > 1);

	function flash(message: string) {
		toast = message;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = null), 2600);
	}

	function looksLikeMedia(path: string): boolean {
		const extension = path.split('.').pop()?.toLowerCase() ?? '';
		return MEDIA_EXTENSIONS.includes(extension);
	}

	/**
	 * The folder for this batch, asking first when that is the chosen mode.
	 * Returns undefined when the user cancels, which must abort the whole add
	 * rather than silently falling back to writing beside the originals.
	 */
	async function resolveOutputDir(): Promise<string | null | undefined> {
		if (outputMode === 'beside') return null;
		// Replacing happens in the original's own folder by definition, so there
		// is nothing to choose.
		if (outputMode === 'replace') return null;
		if (outputMode === 'folder') return outputDir;

		const chosen = await open({ directory: true, title: 'Save compressed files to' });
		if (!chosen) return undefined;
		return Array.isArray(chosen) ? chosen[0] : chosen;
	}

	/**
	 * Queue files. `target` is a size picked from the Explorer menu, which
	 * applies to those files alone and reports by notification: it must neither
	 * move the picker nor take the screen off whatever is being looked at.
	 *
	 * Returns whether anything was queued.
	 */
	async function enqueue(paths: string[], target: number | null = null): Promise<boolean> {
		const media = paths.filter(looksLikeMedia);
		if (media.length === 0) {
			if (paths.length > 0) flash('That file type is not supported');
			return false;
		}

		const dir = await resolveOutputDir();
		if (dir === undefined) return false;

		const background = target !== null;
		const limit = target ?? limitBytes;
		if (!background) {
			preview = null;
			openJobId = null;
		}
		// Work arriving beats anything being read. Closing the greeting here
		// counts as having seen it — showing it again next launch, to someone
		// who moved on to compressing a file, is nagging.
		if (notes && !background) closeNotes();

		try {
			const queued = await addFiles(
				media,
				{
					...settings,
					target_bytes: limit,
					output_dir: dir,
					disposition: replacing ? 'replace' : 'keep'
				},
				background
			);
			jobs.add(queued, limit);
			// Adding work restarts a stopped queue, backend included. Mirroring
			// it here rather than asking keeps the footer honest immediately.
			paused = false;
			if (queued.length === 0) flash('Those files are no longer there');
			return queued.length > 0;
		} catch (error) {
			flash(String(error));
			return false;
		}
	}

	/** Act on one launch from Explorer. */
	async function open_(launch: Launch) {
		if (launch.choose) {
			choosing = [...choosing, ...launch.files];
			showSettings = false;
			return;
		}

		const queued = await enqueue(launch.files, launch.target_bytes);
		// Nothing will ever report on a batch that never started, and there may
		// be no window to read the reason in.
		if (!queued && launch.target_bytes !== null) await showWindow();
	}

	/**
	 * Collect and act on whatever launches have left waiting. Returns whether
	 * there was anything.
	 *
	 * Without FFmpeg they stay where they are, and are collected once the
	 * first-run screen has installed one.
	 */
	async function openWaiting(): Promise<boolean> {
		if (!status?.installed) return false;

		const launches = await takeLaunches();
		for (const launch of launches) await open_(launch);
		return launches.length > 0;
	}

	async function startChosen() {
		const files = choosing;
		choosing = [];
		await enqueue(files);
	}

	/** Stop, keeping the queue. The file being encoded goes back in the queue. */
	async function stop() {
		paused = (await pauseQueue()).paused;
	}

	async function resume() {
		paused = (await resumeQueue()).paused;
	}

	/**
	 * Empty the list.
	 *
	 * Anything still queued has to be cancelled in the backend too, or the rows
	 * would vanish while the encoder carried on working through them.
	 */
	async function clearList() {
		paused = (await cancelAll()).paused;
		jobs.clear();
		openJobId = null;
		preview = null;
	}

	async function browse() {
		const chosen = await open({
			multiple: true,
			filters: [{ name: 'Media', extensions: MEDIA_EXTENSIONS }]
		});
		if (!chosen) return;
		await enqueue(Array.isArray(chosen) ? chosen : [chosen]);
	}

	async function install(addToExplorerMenu: boolean) {
		installing = true;
		installError = null;
		try {
			status = await installFfmpeg();
		} catch (error) {
			installError = String(error);
			return;
		} finally {
			installing = false;
		}
		await addShellMenuIfWanted(addToExplorerMenu);
	}

	/** Offered only when startup found a usable build but stopped waiting on it. */
	async function adoptSystem(addToExplorerMenu: boolean) {
		installing = true;
		installError = null;
		try {
			status = await useSystemFfmpeg();
		} catch (error) {
			installError = String(error);
			return;
		} finally {
			installing = false;
		}
		await addShellMenuIfWanted(addToExplorerMenu);
	}

	/**
	 * Deliberately after FFmpeg is installed and verified, whichever way it
	 * arrived. A right-click entry that opens an app which can't compress
	 * anything is worse than no entry at all.
	 */
	async function addShellMenuIfWanted(wanted: boolean) {
		// Either answer counts as having been asked.
		offerShellMenu = false;
		void dismissShellOffer();
		void openWaiting();
		if (!wanted || !shellSupported) return;
		try {
			await setShellMenu(true);
		} catch {
			// Never fail the install over this — it's undoable and retryable.
			flash('Could not add the right-click entry. You can retry it in Settings.');
		}
	}

	async function acceptShellOffer() {
		await addShellMenuIfWanted(true);
	}

	function declineShellOffer() {
		offerShellMenu = false;
		void dismissShellOffer();
	}

	async function copy(path: string) {
		try {
			await copyToClipboard([path]);
			flash('Copied — paste it into Discord');
		} catch (error) {
			flash(String(error));
		}
	}

	async function copyAllFinished() {
		const paths = jobs.finished.map((job) => job.output);
		if (paths.length === 0) return;
		try {
			await copyToClipboard(paths);
			flash(paths.length === 1 ? 'Copied' : `Copied ${paths.length} files`);
		} catch (error) {
			flash(String(error));
		}
	}

	async function compare(job: Job) {
		previewBusy = true;
		seekCache = new Map();
		try {
			preview = await previewPair(job.input, job.output);
			previewSource = {
				input: job.input,
				output: job.output,
				duration: job.outcome?.kind === 'video' ? job.outcome.info.duration_secs : 0
			};
		} catch (error) {
			flash(String(error));
		} finally {
			previewBusy = false;
		}
	}

	/**
	 * Move the comparison to another moment in the clip.
	 *
	 * Each seek is two ffmpeg runs against files on disk, so it waits for the
	 * drag to settle rather than firing per pixel — a swap mid-drag is a frame
	 * nobody looks at anyway.
	 */
	function seekPreview(seconds: number, immediate = false) {
		clearTimeout(seekTimer);

		/* A frame already in hand is not worth a round trip, or the debounce
		   that exists to protect one. */
		const cached = seekCache.get(seconds.toFixed(1));
		if (cached) {
			seekToken++;
			preview = cached;
			previewSeeking = false;
			return;
		}

		if (previewSource) previewSeeking = true;
		if (immediate) void runSeek(seconds);
		else seekTimer = setTimeout(() => void runSeek(seconds), 150);
	}

	/* Replies can land out of order, so a stale one is dropped rather than
	   allowed to paint over a newer frame. */
	async function runSeek(seconds: number) {
		const source = previewSource;
		if (!source) {
			previewSeeking = false;
			return;
		}

		const token = ++seekToken;
		previewSeeking = true;
		try {
			const pair = await previewPair(source.input, source.output, seconds);
			seekCache.set(seconds.toFixed(1), pair);
			// Oldest first, so deleting from the front drops the least recent.
			if (seekCache.size > SEEK_CACHE_LIMIT) {
				seekCache.delete(seekCache.keys().next().value as string);
			}
			if (token === seekToken) preview = pair;
		} catch (error) {
			if (token === seekToken) flash(String(error));
		} finally {
			if (token === seekToken) previewSeeking = false;
		}
	}

	function closePreview() {
		clearTimeout(seekTimer);
		seekCache = new Map();
		seekToken++;
		preview = null;
		previewSource = null;
		previewSeeking = false;
	}

	function closeNotes() {
		// Only the post-update greeting moves the bookmark; browsing the history
		// from Settings must not swallow notes the user has not been shown.
		if (notes?.acknowledge) void dismissWhatsNew();
		notes = null;
	}

	async function showReleaseNotes() {
		try {
			const releases = await changelog();
			showSettings = false;
			notes = { title: 'Release notes', releases, dismissLabel: 'Close', acknowledge: false };
		} catch (error) {
			flash(String(error));
		}
	}

	async function toggleAutoCheck(enabled: boolean) {
		try {
			prefs = await setAutoCheck(enabled);
		} catch (error) {
			flash(String(error));
		}
	}

	/**
	 * Fill the UI in and show the window.
	 *
	 * The window is created hidden, so this is the only thing that makes the app
	 * appear — which is why the reveal sits in `finally` and is awaited on a
	 * settled DOM. A backend that failed to answer must still leave the user
	 * with a window, and one that answered must not be shown mid-populate.
	 */
	async function boot(listening: Promise<unknown>) {
		try {
			const initial = await startup();
			status = initial.ffmpeg;
			presets = initial.presets;
			shellSupported = initial.shell_supported;
			offerShellMenu = initial.offer_shell_menu;

			const fallback = presets.presets.find((preset) => preset.default) ?? presets.presets[0];
			if (fallback) {
				selectedId = fallback.id;
				customBytes = fallback.bytes;
			}
		} catch (error) {
			flash(String(error));
		} finally {
			await tick();
			void uiReady();
		}

		// After the reveal: the first-run screen is worth a sentence about the
		// FFmpeg already on the machine, but not a delay before the window.
		if (status && !status.installed) {
			try {
				systemBuild = await systemFfmpeg();
			} catch {
				// Nothing to say about PATH is the same as having nothing to say.
			}
		}

		// Files handed to us on the command line — the Explorer context menu
		// path for a cold start. Queued after the reveal so a folder prompt has
		// a window to sit in front of.
		//
		// Only once the listener is in place: a launch arriving before that is
		// picked up here, and one arriving after it is heard.
		await listening;
		const launchedWithFiles = await openWaiting();

		version = await getVersion();

		// A launch that arrived with work to do is not the moment for release
		// notes; the panel would cover the queue it was asked to run.
		if (!launchedWithFiles) {
			const news = await whatsNew();
			if (news && news.releases.length > 0) {
				notes = {
					title: `What's new in ${news.current}`,
					subtitle: news.from ? `Updated from ${news.from}.` : undefined,
					releases: news.releases,
					dismissLabel: 'Got it',
					acknowledge: true
				};
			}
		}

		prefs = await updatePrefs();
		// Never in a dev session. `pnpm tauri dev` runs from source, and an
		// updater that decided the published release was newer would install
		// a bundled copy over the top of what you are editing. Settings'
		// "Check now" still works, so the path stays testable on purpose
		// rather than by accident.
		if (prefs.auto_check && !import.meta.env.DEV) {
			checkTimer = setTimeout(() => void updater.check(), UPDATE_CHECK_DELAY_MS);
		}
	}

	onMount(() => {
		const unlisteners: Promise<UnlistenFn>[] = [];

		unlisteners.push(onJobEvent((event) => jobs.apply(event)));
		unlisteners.push(onInstallProgress((event) => (installProgress = event)));
		// A second launch forwards its files here rather than opening a window.
		const listening = onOpenFiles(() => void openWaiting());
		unlisteners.push(listening);

		// Tauri delivers OS drag-and-drop to the webview rather than as DOM
		// events, so the browser's own dragover/drop never fire here.
		unlisteners.push(
			getCurrentWebview().onDragDropEvent((event) => {
				if (event.payload.type === 'over') hovering = true;
				else if (event.payload.type === 'leave') hovering = false;
				else if (event.payload.type === 'drop') {
					hovering = false;
					void enqueue(event.payload.paths);
				}
			})
		);

		void boot(listening);

		return () => {
			clearTimeout(toastTimer);
			clearTimeout(checkTimer);
			for (const pending of unlisteners) {
				void pending.then((unlisten) => unlisten());
			}
		};
	});
</script>

<main>
	{#if status && !status.installed}
		<FirstRun
			progress={installProgress}
			error={installError}
			busy={installing}
			system={systemBuild}
			{shellSupported}
			onInstall={install}
			onUseSystem={adoptSystem}
		/>
	{:else}
		{#if updater.offering}
			<UpdateBar {updater} blocked={hasWork} onDismiss={() => updater.dismiss()} />
		{/if}

		{#if offerShellMenu && jobs.jobs.length === 0 && choosing.length === 0 && !showSettings && !notes}
			<ShellOffer onAccept={() => void acceptShellOffer()} onDecline={declineShellOffer} />
		{/if}

		<header>
			<span class="count">
				{jobs.jobs.length === 0
					? 'No files'
					: `${jobs.jobs.length} ${jobs.jobs.length === 1 ? 'file' : 'files'}`}
			</span>
			<div class="target">
				<!-- The panel asking for a size has a picker of its own. -->
				{#if choosing.length === 0}
					<TargetPicker
						{presets}
						{selectedId}
						{customBytes}
						onSelect={(id) => (selectedId = id)}
						onCustom={(bytes) => (customBytes = bytes)}
					/>
				{/if}
			</div>
			<button
				class="icon"
				class:active={showSettings}
				onclick={() => (showSettings = !showSettings)}
				aria-label="Settings"
				title="Settings"
			>
				⚙
			</button>
		</header>

		<section
			class="body"
			class:empty={jobs.jobs.length === 0 && !showSettings && !notes}
			class:fill={Boolean(preview) && !showSettings}
		>
			{#if showSettings}
				<Settings
					settings={{ ...options, target_bytes: limitBytes }}
					{status}
					{shellSupported}
					presetsSourceUrl={presets?.source_url ?? ''}
					{outputMode}
					{outputDir}
					onOutput={(mode, dir) => {
						outputMode = mode;
						outputDir = dir;
					}}
					appVersion={version}
					{updater}
					autoCheck={prefs?.auto_check ?? true}
					onChange={(patch) => (options = { ...options, ...patch })}
					onPresets={(next) => (presets = next)}
					onFfmpeg={(next) => (status = next)}
					onAutoCheck={(enabled) => void toggleAutoCheck(enabled)}
					onReleaseNotes={() => void showReleaseNotes()}
					onClose={() => (showSettings = false)}
				/>
			{:else if choosing.length > 0}
				<ChooseSize
					files={choosing}
					{presets}
					{selectedId}
					{customBytes}
					{limitBytes}
					onSelect={(id) => (selectedId = id)}
					onCustom={(bytes) => (customBytes = bytes)}
					onStart={() => void startChosen()}
					onCancel={() => (choosing = [])}
				/>
			{:else if notes}
				<WhatsNew
					title={notes.title}
					subtitle={notes.subtitle}
					releases={notes.releases}
					dismissLabel={notes.dismissLabel}
					onClose={closeNotes}
				/>
			{:else if preview}
				<ComparePreview
					pair={preview}
					duration={previewSource?.duration ?? 0}
					seeking={previewSeeking}
					onSeek={seekPreview}
					onClose={closePreview}
				/>
			{:else if detailJob}
				<ResultCard
					job={detailJob}
					limitBytes={detailJob.limitBytes}
					busy={previewBusy}
					onCopy={copy}
					onReveal={(path) => void revealInFolder(path)}
					onCompare={() => compare(detailJob)}
					onClear={() => {
						jobs.remove(detailJob.id);
						openJobId = null;
					}}
					onBack={canGoBack ? () => (openJobId = null) : null}
				/>
			{:else if jobs.jobs.length === 0}
				<DropZone {hovering} onBrowse={browse} />
			{:else}
				<div class="list">
					{#each jobs.jobs as job (job.id)}
						<FileRow
							{job}
							{paused}
							onCancel={(id) => void cancelJob(id)}
							onRemove={(id) => {
								jobs.remove(id);
								if (openJobId === id) openJobId = null;
							}}
							onSelect={(id) => (openJobId = id)}
							onCopy={copy}
						/>
					{/each}
				</div>
			{/if}
		</section>

		<footer>
			<span class="summary">
				{#if hasWork && paused}
					stopped · {jobs.waiting.length} waiting
				{:else if hasWork}
					encoding · target {formatBytes(limitBytes)}
				{:else if jobs.finished.length > 0}
					{jobs.finished.length} done · target {formatBytes(limitBytes)}
				{:else}
					target {formatBytes(limitBytes)} · {options.codec}
				{/if}
				{#if replacing}
					· <span class="replacing">replacing originals</span>
				{/if}
			</span>

			{#if jobs.finished.length > 1}
				<button onclick={copyAllFinished}>Copy all</button>
			{/if}

			<!-- Stop is a pause, so it has to come back as Resume — and Clear has
			     to be reachable next to it, or a stopped queue would be a state
			     with no way out but dismissing every row by hand. -->
			{#if hasWork && !paused}
				<button onclick={() => void stop()}>Stop</button>
			{:else}
				{#if hasWork}
					<button onclick={() => void resume()}>Resume</button>
				{/if}
				{#if jobs.jobs.length > 0}
					<button onclick={() => void clearList()}>Clear</button>
				{/if}
			{/if}

			<button class="primary" onclick={browse}>Add files</button>
		</footer>
	{/if}

	{#if toast}
		<div class="toast">{toast}</div>
	{/if}
</main>

<style>
	main {
		position: relative;
		display: flex;
		flex-direction: column;
		margin: 8px;
		height: calc(100vh - 16px);
		background: var(--bg-panel);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}

	header {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 14px;
		border-bottom: 1px solid var(--border);
		flex: none;
	}

	.count {
		font-size: 12px;
		color: var(--text-secondary);
	}

	.target {
		margin-left: auto;
	}

	.icon {
		background: none;
		border: none;
		color: var(--text-muted);
		font-size: 14px;
		padding: 3px 6px;
		border-radius: 5px;
		line-height: 1;
	}

	.icon:hover,
	.icon.active {
		color: var(--text);
		background: var(--bg-row-hover);
	}

	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 6px;
	}

	.body.empty {
		padding: 14px;
	}

	/* The comparison sizes itself to the pane, so the pane must stop scrolling
	   and hand over its height instead. */
	.body.fill {
		display: flex;
		overflow: hidden;
	}

	.list {
		display: flex;
		flex-direction: column;
	}

	footer {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 14px;
		border-top: 1px solid var(--border);
		flex: none;
	}

	.summary {
		flex: 1;
		font-family: var(--font-mono);
		font-size: 11px;
		color: var(--text-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Loud enough to notice before dropping a file in, quiet enough not to
	   look like an error. */
	.replacing {
		color: var(--danger);
	}

	button {
		border: 1px solid var(--border-strong);
		background: none;
		color: var(--text-secondary);
		border-radius: 6px;
		padding: 5px 11px;
		font-size: 12px;
		flex: none;
	}

	button:hover {
		background: var(--bg-row-hover);
		color: var(--text);
	}

	button.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
		font-weight: 500;
	}

	button.primary:hover {
		filter: brightness(1.1);
	}

	.toast {
		position: absolute;
		left: 50%;
		bottom: 62px;
		transform: translateX(-50%);
		background: #2c2c34;
		border: 1px solid var(--border-strong);
		border-radius: 6px;
		padding: 7px 14px;
		font-size: 12px;
		color: var(--text);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.4);
		white-space: nowrap;
	}
</style>
