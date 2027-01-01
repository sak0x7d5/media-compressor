<script lang="ts">
	/* What "Choose a size…" in Explorer opens onto. The files are held rather
	   than queued: the whole point of that entry is that no size has been
	   picked yet, so starting on them would answer the question for you. */

	import TargetPicker from './TargetPicker.svelte';
	import type { PresetFile } from '$lib/ipc';
	import { formatBytes } from '$lib/format';

	let { files, presets, selectedId, customBytes, limitBytes, onSelect, onCustom, onStart, onCancel }: {
		files: string[];
		presets: PresetFile | null;
		selectedId: string;
		customBytes: number;
		limitBytes: number;
		onSelect: (id: string) => void;
		onCustom: (bytes: number) => void;
		onStart: () => void;
		onCancel: () => void;
	} = $props();

	/** Enough to recognise the selection by, without scrolling for it. */
	const SHOWN = 4;

	const names = $derived(files.map((path) => path.split(/[\\/]/).pop() ?? path));
	const hidden = $derived(Math.max(names.length - SHOWN, 0));
</script>

<div class="choose">
	<h1>How small should {files.length === 1 ? 'this' : 'these'} be?</h1>

	<ul>
		{#each names.slice(0, SHOWN) as name, index (index)}
			<li title={name}>{name}</li>
		{/each}
		{#if hidden > 0}
			<li class="more">and {hidden} more</li>
		{/if}
	</ul>

	<TargetPicker {presets} {selectedId} {customBytes} {onSelect} {onCustom} />

	<div class="actions">
		<button class="primary" onclick={onStart}>Compress to {formatBytes(limitBytes)}</button>
		<button onclick={onCancel}>Cancel</button>
	</div>
</div>

<style>
	.choose {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		min-height: 100%;
		padding: 20px 28px;
	}

	h1 {
		margin: 0 0 12px;
		font-size: 16px;
		font-weight: 500;
		color: var(--text);
	}

	ul {
		margin: 0 0 18px;
		padding: 0;
		list-style: none;
		max-width: 100%;
	}

	li {
		font-size: 12px;
		line-height: 1.7;
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.more {
		color: var(--text-muted);
	}

	.actions {
		display: flex;
		gap: 8px;
		margin-top: 18px;
	}

	button {
		background: none;
		border: 1px solid var(--border);
		color: var(--text-secondary);
		border-radius: 6px;
		padding: 7px 15px;
		font-size: 13px;
	}

	button:hover {
		color: var(--text);
		background: var(--bg-row-hover);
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
</style>
