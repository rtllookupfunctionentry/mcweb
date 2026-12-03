// The game frame of a FNAF Collection game (shared by all of them): the
// game's own Clickteam events translated to C++ by Chowdren and compiled to
// WebAssembly (game.js + game.wasm), with the game's own images and sounds
// (Assets.dat), all from the player's game file (the game's sw.js serves them
// from Cache Storage). window.FnafHost (fnaf.js) keeps the install and the frame.
const host = parent !== self ? parent.FnafHost : null;
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);

// The page is /games/<id>/play/a/<account>/ (served by that game's sw.js).
const GAME = (location.pathname.match(/^\/games\/(fnaf[a-z0-9]*)\/play\//) || [])[1] || "";
const BUILD = `/games/${GAME}/play/Build/`;
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[fnaf]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[fnaf]", message);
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

// Assets.dat, read whole into memory (the game reads pictures and sounds from it as it goes).
async function fetchAssets() {
	const res = await fetch(BUILD + "Assets.dat");
	if (!res.ok) throw new Error(GONE);
	const total = Number(res.headers.get("content-length")) || 0;
	const data = new Uint8Array(total);
	const reader = res.body.getReader();
	let at = 0;
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		data.set(value, at);
		at += value.length;
		if (total) {
			bar.firstElementChild.style.width = `${Math.round((at / total) * 100)}%`;
			say(`Loading ${host?.title || "the game"}… ${Math.floor((at / total) * 100)}%`);
		}
	}
	if (at !== total) throw new Error("The game files in this browser are incomplete. Load your game file again on the game page.");
	return data;
}

// Saves: the game writes its save files under /save; they live in IndexedDB,
// a database for each account and game (IDBFS names it after the folder).
function syncSaves(M, populate) {
	return new Promise((resolve) => M.FS.syncfs(populate, (err) => { if (err) console.warn("[fnaf] save sync", err); resolve(); }));
}

try {
	if (!/^[a-z0-9]+$/.test(GAME)) throw new Error("No game picked.");
	say(`Loading ${host?.title || "the game"}…`);
	await loadScript(BUILD + "game.js");
	const assets = await fetchAssets();
	say("Starting the game…");
	const canvas = document.getElementById("canvas");
	const M = await globalThis.ChowdrenGame({
		canvas,
		locateFile: (path) => BUILD + path,
		print: (text) => console.log(text),
		printErr: (text) => console.warn(text),
		// The game's own quit (its Esc key or menu).
		onGameQuit: () => { saveNow().finally(() => host?.quit?.()); },
	});
	self.fnafModule = M;
	M.FS.writeFile("/Assets.dat", assets, { canOwn: true });
	const dir = `/mcweb-fnaf-${host?.account || "0"}-${GAME}`;
	M.FS.mkdir(dir);
	M.FS.mount(M.IDBFS, {}, dir);
	await syncSaves(M, true);
	M.FS.symlink(dir, "/save");
	// The games save under bare names ("freddy", "fn4", "sl"...), in the folder they
	// run in, so they run in the saved folder (before this every save was lost with
	// the tab). Only Assets.dat, which they open as "./Assets.dat", stays outside it.
	const fsOpen = M.FS.open;
	M.FS.open = (path, ...rest) => fsOpen(typeof path === "string" && /(^|\/)Assets\.dat$/.test(path) ? "/Assets.dat" : path, ...rest);
	M.FS.chdir(dir);
	// Write saves back often and when the tab goes away (only changed files are written).
	let saving = null;
	const saveNow = () => (saving ||= syncSaves(M, false).then(() => host?.saved?.()).finally(() => { saving = null; }));
	self.fnafSave = saveNow;
	setInterval(saveNow, 4000);
	addEventListener("pagehide", saveNow);
	document.addEventListener("visibilitychange", () => { if (document.hidden) saveNow(); });

	bar.remove();
	say("");
	M.callMain([]);
	// The canvas follows the frame's size; the game keeps its own shape inside it.
	dispatchEvent(new Event("resize"));
	host?.started?.(M);
	canvas.focus();
} catch (error) {
	if (error !== "unwind" && error?.name !== "ExitStatus") fail(error);
}
