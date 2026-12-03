// The game frame: starts the browser build of Stardew Valley (.NET in WebAssembly,
// from the player's own game file; sw.js serves it from Cache Storage) and drives
// it one frame per animation frame. The game reads its Content folder and keeps its
// saves in this browser's private file system (OPFS), under stardew/.
//
// On the site this page is a frame of the Stardew Valley game page, which sets
// window.StardewHost (data folder, account, quit, co-op and screenshot hooks). Opened
// on its own from the local test server, it copies Content from that server first.
import { createNetwork } from "./net.js";
import { touchpadR } from "/launcher/touchpad.js";

const host = parent !== self ? parent.StardewHost : null;
// The page's social hotkey, ahead of every other key listener here (holdBack, SDL).
host?.hookKeys?.(self);
const status = document.getElementById("status");
const say = (text) => { step = null; status.textContent = text; if (text) console.log("[stardew]", text); };

// Start-up steps. Each says what it's doing and, once it's slow, how long it has
// taken, so a slow device shows progress instead of a black screen.
let step = null; // {text, since}
const lowMemory = navigator.deviceMemory > 0 && navigator.deviceMemory <= 4;
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// What a stuck start-up is waiting on, shown once a step is very slow so a player
// can pass it on: the game's threads (each one a Web Worker, "ready" once it has
// loaded the game) and the last errors the runtime printed.
const diag = { threads: 0, ready: 0, errors: [] };
// (for start-up reports, below: start-up's console lines, and more of the errors)
const trail = [];
const allErrors = [];
const keepLine = (list, line, max) => { list.push(String(line).replace(/\s+/g, " ").slice(0, 240)); if (list.length > max) list.shift(); };
const noteError = (text) => {
	diag.errors.push(String(text).replace(/\s+/g, " ").slice(0, 160));
	if (diag.errors.length > 3) diag.errors.shift();
	keepLine(allErrors, `${Math.round(performance.now())} ${text}`, 40);
};
const PageWorker = self.Worker;
self.Worker = class extends PageWorker {
	constructor(...args) {
		super(...args);
		diag.threads++;
		this.addEventListener("message", (event) => { if (event.data?.cmd === "loaded") diag.ready++; });
		this.addEventListener("error", (event) => noteError(`A game thread failed to start: ${event.message || "no reason given"}`));
	}
};
for (const level of ["error", "warn"]) {
	const print = console[level];
	console[level] = (...parts) => { noteError(parts.map(String).join(" ")); print.apply(console, parts); };
}
addEventListener("error", (event) => noteError(event.message));
addEventListener("unhandledrejection", (event) => noteError(event.reason?.message || event.reason));
function details() {
	const chrome = navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/)?.[1];
	const device = [chrome ? `Chrome ${chrome}` : "", navigator.deviceMemory ? `${navigator.deviceMemory} GB` : "",
		navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} cores` : "",
		`game threads ready ${diag.ready} of ${diag.threads}`].filter(Boolean).join(", ");
	return [`Details: ${device}.`, ...diag.errors.map((e) => `Error: ${e}`)];
}

// Start-up reports, which the game page passes to the site (server stats.js
// boot_report): when the frame opens, when a step is still going after 45 s and
// after 3 min, when start-up fails or the player leaves during it, and when the game
// is up; after that, when the game stops with an error and when the page closes.
// Each has the step, the times, the device (graphics and storage checked in
// a worker, like the game uses them) and the last console lines, so a start-up that
// hangs on a player's device can be looked at without asking them for anything.
const pageLog = console.log;
console.log = (...parts) => {
	const line = parts.map(String).join(" ");
	if (/^\[(boot|stardew|host)\]/.test(line)) keepLine(trail, `${Math.round(performance.now())} ${line}`, 40);
	pageLog.apply(console, parts);
};
// Graphics (WebGL2 on an OffscreenCanvas) and the private file system (a sync
// access handle), from a worker like the game's threads; 8 s each at most.
function probeWorker() {
	const code = `(async () => {
		const out = {};
		try {
			const gl = new OffscreenCanvas(4, 4).getContext("webgl2");
			const gpu = gl?.getExtension("WEBGL_debug_renderer_info");
			out.webgl2 = gl ? String(gl.getParameter(gpu ? gpu.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) + " / " + String(gl.getParameter(gl.VERSION)) : "none";
			gl?.getExtension("WEBGL_lose_context")?.loseContext();
		} catch (e) { out.webgl2 = "error: " + e.message; }
		postMessage(out);
		const t = performance.now();
		try {
			const root = await navigator.storage.getDirectory();
			out.opfsRoot = Math.round(performance.now() - t);
			const name = ".boot-probe-" + Math.random().toString(36).slice(2);
			const handle = await (await root.getFileHandle(name, { create: true })).createSyncAccessHandle();
			handle.write(new Uint8Array([1]));
			handle.flush();
			handle.close();
			await root.removeEntry(name);
			out.opfsSync = Math.round(performance.now() - t);
		} catch (e) { out.opfs = "error: " + (e.name || "") + " " + e.message; }
		postMessage(out);
	})();`;
	return new Promise((resolve) => {
		let out = { probe: "no answer" };
		let worker;
		const done = () => { worker?.terminate(); resolve(out); };
		setTimeout(() => { out.opfs ??= "no answer in 8 s"; done(); }, 8000);
		try {
			worker = new PageWorker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
			worker.onmessage = ({ data }) => { out = data; if ("opfsSync" in data || "opfs" in data) done(); };
			worker.onerror = (e) => { out = { probe: "error: " + (e.message || "worker failed") }; done(); };
		} catch (e) { out = { probe: "error: " + e.message }; done(); }
	});
}
let device = null;
function deviceInfo(full) {
	device ||= (async () => {
		const out = {
			ua: navigator.userAgent, memory: navigator.deviceMemory, cores: navigator.hardwareConcurrency,
			screen: `${screen.width}x${screen.height}@${devicePixelRatio}`, isolated: crossOriginIsolated,
			heapLimit: performance.memory?.jsHeapSizeLimit,
		};
		try { Object.assign(out, await navigator.userAgentData?.getHighEntropyValues(["architecture", "bitness", "model", "platformVersion", "uaFullVersion"])); } catch {}
		delete out.brands;
		delete out.mobile;
		try { const e = await navigator.storage.estimate(); out.storage = `${Math.round(e.usage / 1e6)} MB of ${Math.round(e.quota / 1e6)} MB`; } catch {}
		try { out.persisted = await navigator.storage.persisted(); } catch {}
		return out;
	})();
	return full ? device.then(async (d) => (d.worker ||= await probeWorker(), d)) : device;
}
const reported = new Set();
async function report(kind, extra = {}) {
	if (!host?.report) return;
	const stepNow = step || lastStep;
	const info = {
		kind, step: stepNow?.text ?? null, onStep: stepNow ? Math.round(performance.now() - stepNow.since) : null,
		sincePage: Math.round(performance.now()), hidden: document.hidden,
		threads: diag.threads, ready: diag.ready, memory: self.stardew?.dotnet?.instance?.Module?.HEAPU8?.length,
		...extra, errors: allErrors.slice(), trail: trail.slice(),
	};
	// (leaving: sent at once, while the page still can)
	if (kind !== "left" && kind !== "closed") try { info.device = await deviceInfo(["slow", "stuck", "failed"].includes(kind)); } catch {}
	try { host.report(info); } catch {}
}
let lastStep = null;
function bootStep(text) {
	console.log("[stardew]", text, `(${Math.round(performance.now())} ms after the page opened)`);
	step = lastStep = { text, since: performance.now() };
	showStep();
}
function showStep() {
	if (!step) return;
	const seconds = Math.floor((performance.now() - step.since) / 1000);
	for (const [after, kind] of [[45, "slow"], [180, "stuck"], [600, "stuck"]]) {
		const key = `${step.text}|${after}`;
		if (seconds >= after && !reported.has(key)) { reported.add(key); report(kind); }
	}
	const lines = [seconds >= 5 ? `${step.text} ${clock(seconds)}` : step.text];
	if (seconds >= 180) lines.push("This is taking far longer than it should. Close other tabs and apps, then reload this page.");
	else if (seconds >= 30) lines.push("Still working: the first start is slow on some devices.");
	if (lowMemory && seconds >= 10) lines.push("This device has little memory: closing other tabs and apps makes Stardew Valley load faster.");
	if (seconds >= 60) lines.push(...details());
	status.textContent = lines.join("\n");
}
const stepTimer = setInterval(showStep, 1000);

// SDL handles page events (input, resize, focus, visibility) on the game's thread, and
// the page waits for each one to be handled. The game's first frame loads its content
// (seconds; longer on slow devices), so one mouse move then would freeze this page and
// the site around it until the load ends. Hold events back until that frame is done.
// (Listeners on window in the capture phase run before SDL's, which are added later.)
let booting = true;
const holdBack = (event) => { if (booting) event.stopImmediatePropagation(); };
for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerenter", "pointerleave",
	"mousedown", "mousemove", "mouseup", "wheel", "keydown", "keyup", "keypress", "resize", "focus", "blur",
	"visibilitychange", "fullscreenchange", "pointerlockchange", "orientationchange", "dragover", "drop", "dragend", "dragleave"]) {
	addEventListener(type, holdBack, { capture: true });
}
// Right-click is the game's (Chrome's own menu would open over it and take the mouse).
addEventListener("contextmenu", (event) => event.preventDefault());
// Touchpad mode's R right-click, except while the player types (the game says so
// after each frame; game files before build 4 can't, so R stays a key with those).
let typing = true;
  self.mcwebTyping = () => typing;
touchpadR({ canvas: () => document.getElementById("canvas"), events: "pointer", typing: () => typing });

// This game's part of the browser's private file system.
const gameDir = async (create = false) => (await navigator.storage.getDirectory()).getDirectoryHandle("stardew", { create });

// Local test server only: copies its Content folder into OPFS once.
async function copyTestContent() {
	const root = await gameDir(true);
	const list = await (await fetch("/__content/list.json")).json();
	const marker = `content-${list.version}`;
	try { await root.getFileHandle(marker); return; } catch {}
	let done = 0;
	const total = list.files.reduce((n, f) => n + f.size, 0);
	const content = await root.getDirectoryHandle("Content", { create: true });
	const dirs = new Map();
	const dirFor = async (path) => {
		if (!dirs.has(path)) dirs.set(path, (async () => {
			const cut = path.lastIndexOf("/");
			const parent = cut < 0 ? content : await dirFor(path.slice(0, cut));
			return parent.getDirectoryHandle(path.slice(cut + 1), { create: true });
		})());
		return dirs.get(path);
	};
	let next = 0, shown = -1;
	const copyOne = async (f) => {
		const cut = f.path.lastIndexOf("/");
		const dir = cut < 0 ? content : await dirFor(f.path.slice(0, cut));
		const handle = await dir.getFileHandle(f.path.slice(cut + 1), { create: true });
		if ((await handle.getFile()).size === f.size) return; // copied on an earlier try
		const res = await fetch("/__content/files/" + f.path.split("/").map(encodeURIComponent).join("/"));
		if (!res.ok) throw new Error(`Could not copy ${f.path}: ${res.status}`);
		await res.body.pipeTo(await handle.createWritable());
	};
	const worker = async () => {
		while (next < list.files.length) {
			const f = list.files[next++];
			await copyOne(f);
			done += f.size;
			const pct = Math.floor(done / total * 100);
			if (pct !== shown) { shown = pct; say(`Copying game files… ${pct}%`); }
		}
	};
	await Promise.all(Array.from({ length: 12 }, worker));
	await root.getFileHandle(marker, { create: true });
}

async function hasContent() {
	try {
		const xact = await (await (await gameDir()).getDirectoryHandle("Content")).getDirectoryHandle("XACT");
		await xact.getFileHandle("Wave Bank.xwb");
		return true;
	} catch {
		return false;
	}
}

report("open");
// (after start-up: "closed", so an "up" followed by the next "open" with neither a
// "crash" nor "closed" between means the tab itself died, e.g. out of memory)
addEventListener("pagehide", () => report(booting ? "left" : "closed"));
try {
	if (!crossOriginIsolated) throw new Error("This page isn't isolated, so the game can't use threads. Reload the page.");
	bootStep("Checking the game files…");
	if (!host && !(await hasContent())) await copyTestContent();
	else if (!(await hasContent())) throw new Error("The game files aren't in this browser any more. Load your game file again on the game page.");
	bootStep("Starting the game engine…");
	const { dotnet } = await import("./_framework/dotnet.js");
	// A garbage collection waits for every thread to pause, and the runtime gives up
	// (crashes the game) if one takes over 200 ms: wait longer instead (a hitch, not a
	// crash). The game's threads are Web Workers: start the 4 that start-up uses now,
	// so no step waits on a new one loading the game (slow on a small device).
	const runtime = await dotnet.withConfig({ pthreadPoolInitialSize: 4 })
		.withEnvironmentVariable("MONO_SLEEP_ABORT_LIMIT", "20000").create();
	const config = runtime.getConfig();
	const exports = await runtime.getAssemblyExports(config.mainAssemblyName);
	dotnet.instance.Module.canvas = document.getElementById("canvas");
	self.stardew = { runtime, exports, dotnet };
	await runtime.runMain();
	bootStep("Opening the game's storage…");
	const game = exports.StardewWeb;
	await game.PreInit();
	if (host?.data) await game.SetEnvironment("STARDEW_DATA", host.data);
	if (host?.me?.id != null) await game.SetEnvironment("STARDEW_USER", String(host.me.id));
	if (!host) {
		for (const pair of new URLSearchParams(location.search).getAll("env")) {
			const cut = pair.indexOf("=");
			await game.SetEnvironment(pair.slice(0, cut), pair.slice(cut + 1));
			console.log("[stardew] env", pair);
		}
	}
	bootStep("Loading Stardew Valley…");
	await game.Init();
	bootStep("Loading Stardew Valley's content…");
	self.stardew.net = createNetwork({
		game,
		me: host?.me,
		onChange: (state) => host?.hosting?.(state),
		onInvite: (code) => host?.invite?.(code),
		onScreenshot: (path) => host?.screenshotSaved?.(path),
		onScreenshots: () => host?.screenshots?.(),
	});
	host?.started?.();
	// One game frame per animation frame. A frame that runs past the next one (a slow
	// device) is followed straight away instead of waiting for the one after, so the
	// game keeps near 60 updates a second instead of dropping to 30; the game itself
	// keeps time (fixed steps). A hidden page gets no animation frames: the game keeps
	// going on a timer then, which the browser may slow down.
	let running = false, owed = false, closed = false, sized = false;
	const frame = async () => {
		if (closed) return;
		if (running) { owed = true; return; }
		running = true;
		try {
			do {
				owed = false;
				const state = await game.MainLoop();
				typing = typeof state !== "number" || state === 3;
				if (!state) {
					closed = true;
					say("Stardew Valley closed.");
					host?.quit?.();
					return;
				}
				// The game only fits itself to the frame when the window resizes: fit it
				// once after the first frame. Page events reach the game from here on.
				if (!sized) {
					sized = true;
					booting = false;
					report("up");
					clearInterval(stepTimer);
					say("");
					dispatchEvent(new Event("resize"));
					if (document.hidden) document.dispatchEvent(new Event("visibilitychange"));
					// Stardew pauses (by default) while its window isn't focused, with nothing on
					// screen, so a click on the site around it looks like a frozen game: say so.
					addEventListener("blur", () => { if (!closed) status.textContent = "Paused: click the game to keep playing."; });
					addEventListener("focus", () => { if (!closed) status.textContent = ""; });
				}
			} while (owed);
		} catch (error) {
			closed = true;
			throw error;
		} finally {
			running = false;
		}
	};
	// A covered window can stop animation frames without hiding the page, so a slow
	// timer stands by. The first frame (the long content load) starts at once.
	const loop = () => {
		if (closed) return;
		frame().catch((error) => {
			say("Error: " + (error?.message || error));
			console.error("[stardew]", error?.message || String(error));
			report(booting ? "failed" : "crash", { error: String(error?.message || error) });
			host?.failed?.(String(error?.message || error));
		});
		let called = false;
		const next = () => { if (!called) { called = true; loop(); } };
		if (!document.hidden) requestAnimationFrame(next);
		setTimeout(next, document.hidden ? 16 : 250);
	};
	loop();
} catch (error) {
	say("Error: " + (error?.message || error));
	console.error("[stardew]", error?.message || String(error));
	report("failed", { error: String(error?.message || error) });
	host?.failed?.(String(error?.message || error));
}
