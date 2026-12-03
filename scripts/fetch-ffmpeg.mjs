/**
 * Fetch the FFmpeg that goes inside the installer.
 *
 *   node scripts/fetch-ffmpeg.mjs                # download, verify, unpack
 *   node scripts/fetch-ffmpeg.mjs --print-latest # what gyan.dev publishes now
 *
 * This runs on the build machine, never on a user's: the installer carries the
 * plain .exe/.dll files and its own compressor unpacks them. 7-Zip is needed
 * here only because the archive is a .7z (a third of the zip's size, because
 * solid compression finds the code the binaries share); Windows CI runners
 * already have it.
 *
 * What it refuses to do is trust the download. The archive must hash to the
 * value pinned in ffmpeg-pin.json — which is the .sha256 gyan.dev publishes
 * beside it — and, on Windows, the unpacked ffmpeg.exe must actually run and
 * list every encoder the app can ask for. A build missing one would otherwise
 * surface as a failed job on somebody's file, long after release.
 */

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pinPath = join(here, 'ffmpeg-pin.json');
const outDir = join(here, '..', 'src-tauri', 'resources', 'ffmpeg');
const STAMP = '.pinned';

/** Mirrors `VideoCodec::encoder()` in strategy/mod.rs. */
const REQUIRED_ENCODERS = ['libx264', 'libx265', 'libsvtav1'];

/** ffplay is never launched by this app and is another 20 MB of installer. */
const SKIP = new Set(['ffplay.exe']);

function fail(message) {
	console.error(`fetch-ffmpeg: ${message}`);
	process.exit(1);
}

async function sha256(path) {
	const hash = createHash('sha256');
	await pipeline(createReadStream(path), hash);
	return hash.digest('hex');
}

if (process.argv.includes('--print-latest')) {
	const base = 'https://www.gyan.dev/ffmpeg/builds';
	const version = (await (await fetch(`${base}/release-version`)).text()).trim();
	const archive = `ffmpeg-${version}-full_build-shared.7z`;
	const url = `${base}/packages/${archive}`;
	const hash = (await (await fetch(`${url}.sha256`)).text()).trim().split(/\s+/)[0];
	console.log(JSON.stringify({ version, archive, root: archive.replace(/\.7z$/, ''), url, sha256: hash }, null, 2));
	process.exit(0);
}

const pin = JSON.parse(await readFile(pinPath, 'utf8'));

// Already unpacked from exactly this archive: nothing to do. Keyed on the hash,
// so bumping the pin refetches and an untouched checkout does not.
const stamp = join(outDir, STAMP);
try {
	if ((await readFile(stamp, 'utf8')).trim() === pin.sha256) {
		console.log(`fetch-ffmpeg: ${pin.version} already in place`);
		process.exit(0);
	}
} catch {
	// No stamp yet.
}

function findSevenZip() {
	const candidates = ['7z', '7zz', '7za', 'C:\\Program Files\\7-Zip\\7z.exe'];
	for (const candidate of candidates) {
		const probe = spawnSync(candidate, [], { stdio: 'ignore' });
		if (!probe.error) return candidate;
	}
	fail('7-Zip is needed to unpack the archive (install it, or `apt install 7zip`).');
}

const work = await mkdtemp(join(tmpdir(), 'fetch-ffmpeg-'));
try {
	const archive = join(work, pin.archive);
	console.log(`fetch-ffmpeg: downloading ${pin.url}`);
	const response = await fetch(pin.url);
	if (!response.ok) fail(`download failed: HTTP ${response.status}`);
	await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));

	const actual = await sha256(archive);
	if (actual !== pin.sha256) {
		fail(`SHA-256 mismatch.\n  pinned: ${pin.sha256}\n  got:    ${actual}\nRefusing to bundle it.`);
	}

	const unpacked = join(work, 'x');
	const sevenZip = findSevenZip();
	const extract = spawnSync(
		sevenZip,
		['x', '-y', `-o${unpacked}`, archive, `${pin.root}/bin`, `${pin.root}/LICENSE`, `${pin.root}/README.txt`],
		{ stdio: ['ignore', 'ignore', 'inherit'] },
	);
	if (extract.status !== 0) fail('7-Zip could not unpack the archive.');

	await rm(outDir, { recursive: true, force: true });
	await mkdir(outDir, { recursive: true });
	// Tauri refuses a resource glob that matches nothing, so an unfetched
	// checkout (dev builds, `cargo test`) needs one tracked file to keep the
	// folder valid. Recreated here because the line above just removed it.
	await writeFile(join(outDir, '.gitkeep'), '');

	const bin = join(unpacked, pin.root, 'bin');
	for (const name of await readdir(bin)) {
		if (SKIP.has(name.toLowerCase())) continue;
		await copyFile(join(bin, name), join(outDir, name));
	}
	// The licence and the build's own README (which names the exact source
	// commit) travel with the binaries: shipping a GPL program means shipping
	// the text and the way to the source.
	await copyFile(join(unpacked, pin.root, 'LICENSE'), join(outDir, 'LICENSE'));
	await copyFile(join(unpacked, pin.root, 'README.txt'), join(outDir, 'README.txt'));

	for (const required of ['ffmpeg.exe', 'ffprobe.exe']) {
		if (!(await readdir(outDir)).includes(required)) fail(`the archive had no ${required}`);
	}

	if (process.platform === 'win32') {
		const run = spawnSync(join(outDir, 'ffmpeg.exe'), ['-hide_banner', '-encoders'], {
			encoding: 'utf8',
		});
		if (run.status !== 0) fail('the unpacked ffmpeg.exe would not run');
		const names = new Set(
			run.stdout.split('\n').map((line) => line.trim().split(/\s+/)[1]).filter(Boolean),
		);
		const missing = REQUIRED_ENCODERS.filter((encoder) => !names.has(encoder));
		if (missing.length > 0) fail(`this build lacks ${missing.join(', ')}; the app needs them`);
		console.log(`fetch-ffmpeg: ffmpeg.exe runs and has ${REQUIRED_ENCODERS.join(', ')}`);
	} else {
		console.log('fetch-ffmpeg: not Windows, so the binary was not executed to check its encoders');
	}

	await writeFile(stamp, `${pin.sha256}\n`);
	console.log(`fetch-ffmpeg: FFmpeg ${pin.version} unpacked to src-tauri/resources/ffmpeg`);
} finally {
	await rm(work, { recursive: true, force: true });
}
