// The game frame: starts Dome Keeper's own pack (game.pck) on the Godot 3 web
// engine, both from the player's game file (../sw.js serves them from Cache
// Storage). window.DomeKeeperHost (domekeeper.js) keeps the install and the
// fullscreen frame.
const host = parent !== self ? parent.DomeKeeperHost : null;
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);

const BUILD = "/games/domekeeper/play/Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[domekeeper]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[domekeeper]", message);
	host?.failed?.(message);
};

function loadScript(src) {
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = src;
		script.onload = resolve;
		script.onerror = () => reject(new Error("The game files aren't in this browser any more. Load your game file again on the game page."));
		document.head.append(script);
	});
}

try {
	say("Loading Dome Keeper…");
	// Each MC-Web account on this device keeps its saves in a database of its
	// own: the game file's engine names its save database with this prefix.
	globalThis.DOMEKEEPER_DB = `mcweb-${host?.account || "0"}:`;
	await loadScript(BUILD + "godot.js");
	const canvas = document.getElementById("canvas");
	let didExit = false;
	let finishExit;
	const exited = new Promise((resolve) => { finishExit = resolve; });
	const engine = new Engine({
		executable: BUILD + "godot",
		mainPack: BUILD + "game.pck",
		canvas,
		// Adaptive: the canvas follows the frame's size.
		canvasResizePolicy: 2,
		persistentPaths: ["/userfs"],
		onPrint: (...parts) => console.log(...parts),
		onPrintError: (...parts) => console.warn(...parts),
		// Quit on the game's title menu.
		onExit: () => { didExit = true; finishExit(true); host?.quit?.(); },
	});
	self.domekeeperEngine = engine;
	self.domekeeperQuit = () => {
		if (!didExit) engine.requestQuit();
		return exited;
	};
	await engine.startGame({
		onProgress: (current, total) => {
			if (total > 0) {
				bar.firstElementChild.style.width = `${Math.round((current / total) * 100)}%`;
				say(current < total ? `Loading Dome Keeper… ${Math.floor((current / total) * 100)}%` : "Starting the game…");
			}
		},
	});
	bar.remove();
	say("");
	host?.started?.(engine);
	canvas.focus();
} catch (error) {
	fail(error);
}
