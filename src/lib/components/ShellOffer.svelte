<script lang="ts">
	/* Asked once, on the empty screen. It used to be a checkbox on the FFmpeg
	   download screen, which nobody sees now that FFmpeg ships inside the
	   installer — and a feature that lives in another program's menu is not one
	   anybody finds by looking around this one. */

	let { onAccept, onDecline }: { onAccept: () => void; onDecline: () => void } = $props();
</script>

<div class="offer">
	<div class="text">
		<strong>Compress straight from File Explorer?</strong>
		<span>
			Right-click a video or image, pick a size under <em>Shrink</em>, and get a notification
			when it's done. On Windows&nbsp;11 it's under “Show more options”.
		</span>
	</div>
	<button class="primary" onclick={onAccept}>Add it</button>
	<button onclick={onDecline}>No thanks</button>
</div>

<style>
	.offer {
		flex: none;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 14px;
		border-bottom: 1px solid var(--border);
		background: rgba(127, 119, 221, 0.1);
	}

	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 12px;
		line-height: 1.5;
		color: var(--text-secondary);
	}

	strong {
		font-weight: 500;
		color: var(--text);
	}

	em {
		font-style: normal;
		color: var(--text);
	}

	button {
		flex: none;
		background: none;
		border: 1px solid var(--border);
		color: var(--text-secondary);
		border-radius: 5px;
		font-size: 11px;
		padding: 4px 10px;
	}

	button:hover {
		color: var(--text);
	}

	.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
		font-weight: 500;
	}

	.primary:hover {
		color: var(--accent-ink);
		filter: brightness(1.1);
	}
</style>
