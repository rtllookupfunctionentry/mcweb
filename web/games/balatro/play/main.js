// The game frame: runs Balatro's own .love archive (game.love) on the LÖVE 11.4
// WebGL 2 WebAssembly engine (love.js + love.wasm), all from the player's own
// game file (../sw.js serves them from Cache Storage). window.BalatroHost
// (balatro.js) keeps the install and the fullscreen frame.
const host = parent !== self ? parent.BalatroHost : null;
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);

const BUILD = "/games/balatro/play/Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[balatro]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[balatro]", message);
	host?.failed?.(message);
};
const GONE = "The game files aren't in this browser any more. Load your game file again on the game page.";

function loadScript(src) {
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = src;
		script.onload = resolve;
		script.onerror = () => reject(new Error(GONE));
		document.head.append(script);
	});
}

// love.js with the engine-error fix in (engine-fix.js), run from a blob.
async function loadLoveJs() {
	const res = await fetch(BUILD + "love.js");
	if (!res.ok) throw new Error(GONE);
	const { fixLoveJs } = await import("./engine-fix.js");
	const url = URL.createObjectURL(new Blob([fixLoveJs(await res.text())], { type: "text/javascript" }));
	try { await loadScript(url); } finally { URL.revokeObjectURL(url); }
}

async function fetchGameLove() {
	const res = await fetch(BUILD + "game.love");
	if (!res.ok) throw new Error(GONE);
	const total = Number(res.headers.get("content-length")) || 0;
	const chunks = [];
	const reader = res.body.getReader();
	let at = 0;
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		chunks.push(value);
		at += value.length;
		if (total) {
			bar.firstElementChild.style.width = `${Math.round((at / total) * 100)}%`;
			say(`Loading Balatro… ${Math.floor((at / total) * 100)}%`);
		}
	}
	const out = new Uint8Array(at);
	let off = 0;
	for (const c of chunks) { out.set(c, off); off += c.length; }
	return out;
}

try {
	say("Loading Balatro…");
	// Each MC-Web account on this device keeps its saves in a database of its own.
	globalThis.BALATRO_DB = `mcweb-${host?.account || "0"}:`;
	let [loveBytes] = await Promise.all([fetchGameLove(), loadLoveJs()]);
	// Mods (../mods.js). If the last start with mods never got going, they're left out this time.
	const modFlag = `balatro-mods-starting:${host?.account || "0"}`;
	let modded = false;
	try {
		const { listMods, applyMods, disableAll, readSaveState } = await import("/games/balatro/mods.js");
		const mods = await listMods(host?.account || "0");
		if (mods.some((m) => m.enabled)) {
			if (localStorage.getItem(modFlag)) {
				await disableAll(host?.account || "0");
				localStorage.removeItem(modFlag);
				host?.notice?.("Balatro didn't start with your mods last time, so they were all turned off.");
			} else {
				say("Adding your mods…");
				// (what Steamodded's own mod menu turned off lives in the save folder)
				const save = await readSaveState(globalThis.BALATRO_DB).catch(() => undefined);
				const out = await applyMods(loveBytes, mods, { save });
				loveBytes = out.bytes;
				modded = out.applied.length > 0;
				if (modded) localStorage.setItem(modFlag, "1");
				if (out.problems.length) host?.notice?.(out.problems.slice(0, 3).join(" "));
				// (patches that found nothing: Lovely only logs these too)
				for (const m of out.misses || []) console.info("[lovely-web]", m);
				console.info("[lovely-web]", out.counts);
			}
		}
	} catch (error) {
		console.warn("[balatro] mods", error);
		host?.notice?.(`Your mods couldn't be added: ${error.message}`);
	}
	// (running for 20 seconds counts as started)
	if (modded) setTimeout(() => localStorage.removeItem(modFlag), 20000);
	say("Starting Balatro…");

	const canvas = document.getElementById("canvas");
	canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); fail("WebGL context lost. Reload to continue."); }, false);
	// love.js requests WebGL 1, where Balatro's mipmapped non-power-of-two
	// textures are invalid; give it a WebGL 2 context (a superset) instead.
	const getContext = canvas.getContext;
	canvas.getContext = function (type, attrs) {
		if (type === "webgl" || type === "experimental-webgl") {
			const gl2 = getContext.call(this, "webgl2", attrs);
			if (gl2) return gl2;
		}
		return getContext.call(this, type, attrs);
	};

	let syncTimer = null;
	let engineError = null;
	let saving = null;
	let restarting = false;
	const Module = {
		arguments: ["./game.love"],
		INITIAL_MEMORY: 536870912,
		canvas,
		locateFile: (p) => BUILD + p,
		print: (text) => {
			console.log("[balatro]", text);
			// A mod loader asked for a restart (Steamodded after turning mods on or off): save, then start again.
			if (text === "[lovely-web] restart" && !restarting) {
				restarting = true;
				localStorage.removeItem(modFlag); // (a restart isn't a failed start)
				say("Restarting Balatro…");
				Promise.resolve(self.balatroSave?.()).finally(() => location.reload());
			}
		},
		printErr: (text) => console.warn("[balatro]", text),
		// love.js only exports the FS_* helpers (not Module.FS), and mounts the
		// save directory (/home/web_user/love) on IDBFS itself, syncing on unload.
		preRun: [() => {
			Module.FS_createDataFile("/", "game.love", loveBytes, true, true, true);
		}],
		onRuntimeInitialized: () => {
			// Flush love.js's IDBFS save directory to IndexedDB on demand.
			const saveNow = () => (saving ||= new Promise((resolve) => {
				try {
					if (Module._syncSaves) Module._syncSaves((error) => resolve(!error));
					else resolve(false);
				} catch { resolve(false); }
			}).finally(() => { saving = null; }));
			self.balatroSave = async () => {
				if (saving) await saving;
				return saveNow();
			};
			syncTimer = setInterval(saveNow, 4000);
			addEventListener("pagehide", saveNow);
			document.addEventListener("visibilitychange", () => { if (document.hidden) saveNow(); });
			bar.remove();
			say("");
			host?.started?.(Module);
			canvas.focus();
		},
		onAbort: (w) => console.error('[balatro] abort', w),
		// (engine errors the game doesn't catch itself end the game: say why instead of just closing)
		onEngineError: (message) => { engineError = { message, at: performance.now() }; console.warn("[balatro] engine error:", message); },
		onExit: (code) => {
			console.warn('[balatro] exit', code);
			if (syncTimer) clearInterval(syncTimer);
			if (code && engineError && performance.now() - engineError.at < 3000) {
				Promise.resolve(self.balatroSave?.()).finally(() => fail(`Balatro stopped: ${engineError.message}`));
				return;
			}
			Promise.resolve(self.balatroSave?.()).finally(() => host?.quit?.());
		},
	};
	self.balatroModule = Module;
	// love.js calls alert() whenever an engine error is made, even one the game handles
	// (a mod's shader that doesn't compile). Players get the console line instead of a pop-up.
	self.alert = (m) => console.warn("[balatro]", m);
	await globalThis.Love(Module);
} catch (error) {
	if (error !== "unwind" && error?.name !== "ExitStatus") fail(error);
}
