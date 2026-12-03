// The game frame: runs one game of the collection — its own ARM native library on the
// page's ARM emulator (../emu), with the Android pieces stood in by ../runtime. The game's
// files come from the player's game file (../sw.js serves them from Cache Storage).
// window.AngryBirdsHost (angrybirds.js) keeps the install and the fullscreen frame.
import createABEmu from '/games/angrybirds/emu/abemu.js';
import { Emu } from '/games/angrybirds/runtime/core.js';
import { JNI } from '/games/angrybirds/runtime/jni.js';
import { AssetStore, LazyAssetStore } from '/games/angrybirds/runtime/gamefile.js';
import { AudioPump } from '/games/angrybirds/runtime/audio.js';
import { mountSaves, SaveStore } from '/games/angrybirds/runtime/saves.js';
import { watchScore } from '/games/angrybirds/runtime/scores.js';
import { GAMES } from '/games/angrybirds/runtime/games.js';

const host = parent !== self ? parent.AngryBirdsHost : null;
host?.hookKeys?.(self);
const params = new URLSearchParams(location.search);
// /games/<id>/play/a/<account>/ (or ?game= when opened directly)
const fromPath = /^\/games\/([a-z0-9]+)\/play\/a\/([^/]+)\/$/.exec(location.pathname);
const GAME = host?.game || fromPath?.[1] || params.get('game') || 'angrybirds';
const ACCOUNT = host?.account || (fromPath ? decodeURIComponent(fromPath[2]) : '0');
const BUILD = `/games/${GAME}/play/Build/`;

const canvas = document.getElementById('canvas');
const statusEl = document.getElementById('status');
const bar = document.getElementById('bar');
const say = (text) => { statusEl.textContent = text; if (text) console.log('[angrybirds]', text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say('Error: ' + message);
	console.error('[angrybirds]', error);
	host?.failed?.(message);
};
const progress = (f) => { bar.firstElementChild.style.width = `${Math.round(f * 100)}%`; };

async function fetchOk(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error("The game files aren't in this browser any more. Load your game file again on the game page.");
	return res;
}
// The whole of a file, read as a stream with progress
async function readAll(url, total, onBytes) {
	const res = await fetchOk(url);
	const out = new Uint8Array(total);
	const reader = res.body.getReader();
	let at = 0;
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		out.set(value, at); at += value.length;
		onBytes(at);
	}
	if (at !== total) throw new Error('The game files in this browser are damaged. Load your game file again on the game page.');
	return out;
}

const KEY_BACK = 4; // Android KEYCODE_BACK
const LAZY_TOTAL = 256 << 20; // games with more files than this read them lazily

try {
	const def = GAMES[GAME];
	if (!def) throw new Error(`Unknown game "${GAME}".`);
	if (!def.ready) throw new Error(`${def.title} doesn't run here yet.`);
	say(`Loading ${def.title}…`);
	const index = await (await fetchOk(BUILD + 'index.json')).json();
	// big games (Go!: ~700 MB of files) are read file by file while they run (LazyAssetStore), the rest up front
	const lazy = index.total > LAZY_TOTAL;
	const [lib, blob] = await Promise.all([
		fetchOk(BUILD + 'lib.so').then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
		lazy ? null : readAll(BUILD + 'assets.bin', index.total, (n) => progress(0.9 * n / index.total)),
	]);
	const assets = lazy ? await LazyAssetStore.open(BUILD, index, GAME) : new AssetStore();
	if (!lazy) for (const [path, off, size] of index.files) await assets.add(path, blob.subarray(off, off + size));

	say('Starting…');
	const emu = await Emu.create(createABEmu);
	if (!params.has('nojit')) await emu.enableJit(); // ARM -> wasm translation of hot code (?nojit = interpreter only)
	const logs = [];
	emu.onLog = (s) => { console.log(s); logs.push(s); if (logs.length > 500) logs.shift(); };
	const { install, info } = await def.glue();
	// GLES 1.1 (Classic), 2.0 (the Fusion games) or GLES2 + EGL and extensions (Go!: gles3.js), all on WebGL 2
	const [glName, glFile] = { 1: ['GLES1', 'gles1.js'], 2: ['GLES2', 'gles2.js'], 3: ['GLES3', 'gles3.js'] }[info.gles] || ['GLES1', 'gles1.js'];
	const { [glName]: GL } = await import('/games/angrybirds/runtime/' + glFile);
	const gles = new GL(emu, canvas);
	gles.install();
	const jni = new JNI(emu);

	// Restore this account's saves before the native game starts.
	const saves = await SaveStore.open(ACCOUNT, GAME);
	// the leaderboard score, from what the game saves (a copy: the file's bytes stay the game's)
	const score = watchScore(GAME, emu, (total) => host?.score?.(total));
	await mountSaves(emu, saves, info, (path, bytes) => score.saved(path, bytes?.slice()));

	// sound: the game's own mixer, pulled in small chunks (as its Java AudioOutput did)
	let pump = null;
	const muted = params.has('mute') || !!host?.muted;
	const game = install(emu, jni, {
		...(lazy ? assets.host() : {}), // Go!: fetch / list / files (lazy reads)
		readAsset: assets.readAsset, unzipFirst: assets.unzipFirst, listAssets: assets.listAssets, androidId: '', locale: (navigator.language || 'en-US').replace('-', '_'),
		version: host?.version || '',
		openURL: (url) => { if (/^https:\/\//.test(url)) host?.openURL?.(url); },
		onExit: () => quit(),
		audio: {
			start: (out) => {
				pump ||= new AudioPump({ mix: (n) => game.mix(n), rate: out.rate, channels: out.channels, chunk: out.frameCount >> 3, ahead: out.frameCount >> 1, muted });
				pump.setVolume(out.volume ?? 1);
				pump.start().then(() => pump.ctx.state === 'running' || pump.resumeOnGesture(window)).catch((e) => console.warn('[angrybirds] no sound', e));
				pump.resume();
			},
			stop: () => pump?.pause(),
			volume: (out, v) => pump?.setVolume(v),
		},
	}, info);
	emu.load(lib, index.lib.split('/').pop());
	if (info.cacheDir) emu.vfsRoot(info.cacheDir);
	emu.runInit();
	game.onLoad?.();   // JNI_OnLoad (Fusion games)
	game.config?.();   // MyRenderer.nativeConfig(filesDir)

	// size: the canvas's pixels (device pixels, at most 1920 wide). The games are landscape-only:
	// in a window taller than 4:3 the canvas is a centred 5:3 strip (the phones' shape).
	const layout = () => {
		const vw = innerWidth, vh = innerHeight;
		const tall = vh > vw * 0.75;
		canvas.style.width = `${vw}px`;
		canvas.style.height = tall ? `${Math.round(vw * 0.6)}px` : `${vh}px`;
		canvas.style.marginTop = tall ? `${Math.round((vh - vw * 0.6) / 2)}px` : '0';
	};
	layout();
	addEventListener('resize', layout);
	const size = () => {
		const dpr = Math.min(devicePixelRatio || 1, 2);
		let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
		// at least 720 pixels tall: the games lay their UI out for the screen's size, and a small
		// canvas gets the cramped phone layout (oversized buttons, stars off the edges)
		if (h < 720 && h > 0) { w = Math.round(w * 720 / h); h = 720; }
		if (w > 1920) { h = Math.round(h * 1920 / w); w = 1920; }
		return [Math.max(w, 320), Math.max(h, 200)];
	};
	let [W, H] = size();
	canvas.width = W; canvas.height = H;
	if (!game.init(W, H)) throw new Error('The game could not start.');
	game.resize(W, H);
	game.attachInput?.(self, canvas); // Go!: keyboard steering (the other games have no attachInput)
	addEventListener('resize', () => {
		const [w, h] = size();
		if (w === W && h === H) return;
		W = w; H = h; canvas.width = W; canvas.height = H;
		game.resize(W, H);
	});

	// input: single touch, canvas pixels with a top-left origin (as on Android). A press or
	// release ends a frame's input, so the game sees every touch state for at least a frame.
	const queue = [];
	const pos = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
	let down = null;
	canvas.addEventListener('pointerdown', (e) => {
		if (down !== null) return; // single touch: the first finger only
		down = e.pointerId; try { canvas.setPointerCapture(e.pointerId); } catch {} queue.push([0, ...pos(e)]); canvas.focus();
	});
	canvas.addEventListener('pointermove', (e) => { if (e.pointerId === down) queue.push([2, ...pos(e)]); });
	const up = (e) => { if (e.pointerId !== down) return; down = null; queue.push([1, ...pos(e)]); };
	canvas.addEventListener('pointerup', up);
	canvas.addEventListener('pointercancel', up);
	canvas.addEventListener('contextmenu', (e) => e.preventDefault());
	// Esc (and Backspace) = Android's Back button
	const keys = [];
	// While a Fusion game asks for text (TextInput.enableTextInput), typing goes to it as Android
	// key events (code, 1 = down / 0 = up, character); Backspace is then DEL, not Back.
	const androidKey = (e) => {
		const k = e.key;
		if (k === 'Enter') return [66, 10];
		if (k === 'Backspace') return [67, 8];
		if (k === ' ') return [62, 32];
		if (k.length !== 1) return null;
		const ch = k.charCodeAt(0), up = k.toUpperCase();
		if (up >= 'A' && up <= 'Z') return [29 + up.charCodeAt(0) - 65, ch];
		if (k >= '0' && k <= '9') return [7 + ch - 48, ch];
		return [0, ch];
	};
	addEventListener('keydown', (e) => {
		if (game.textInput && e.key !== 'Escape') {
			const a = androidKey(e);
			if (a) { keys.push([a[0], 1, a[1]], [a[0], 0, a[1]]); e.preventDefault(); }
			return;
		}
		if ((e.key === 'Escape' || e.key === 'Backspace') && !e.repeat) { keys.push([KEY_BACK, 1], [KEY_BACK, 0]); e.preventDefault(); }
	});

	let running = true, quitting = false;
	function finish() {
		if (!quitting) { quitting = true; running = false; pump?.stop(); score.flush(); }
		return saves.flushed();
	}
	function quit() { if (!quitting) finish().then(() => host?.quit?.()); }
	document.addEventListener('visibilitychange', () => {
		if (quitting) return;
		if (document.hidden) { game.pause(); pump?.pause(); }
		else { game.resume(); pump?.resume(); }
	});
	addEventListener('pagehide', () => { try { game.pause(); } catch {} });

	const times = [];
	self.angryBirds = { game, emu, gles, times, get pump() { return pump; }, saves, logs, finish };
	function frame() {
		if (!running) return;
		try {
			while (queue.length) { const [a, x, y] = queue.shift(); game.input(a, x, y, 0); if (a !== 2) break; }
			while (keys.length) { const [k, a, ch] = keys.shift(); game.key(k, a, ch); if (a === 1) break; }
			const t0 = performance.now();
			const alive = game.update();
			score.frame();
			times.push(performance.now() - t0); if (times.length > 240) times.shift();
			emu.jit?.pump();
			pump?.pump();
			if (!alive) { quit(); return; }
		} catch (e) { running = false; fail(e); return; }
		next();
		// lazy files: a game waiting for a read goes on as soon as the bytes are there, not a screen refresh later
		if (assets.pending && !readWait) { readWait = true; assets.idle().then(() => { readWait = false; if (running) frame(); }); }
	}
	let rafQueued = false, readWait = false;
	function next() { if (rafQueued) return; rafQueued = true; requestAnimationFrame(() => { rafQueued = false; frame(); }); }
	bar.remove();
	say('');
	host?.started?.();
	canvas.focus();
	next();
} catch (error) {
	fail(error);
}
