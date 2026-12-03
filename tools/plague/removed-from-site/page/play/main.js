// The game frame: starts the Unity web build of Plague Inc: Evolved (from the
// player's own game file; ../sw.js serves it from Cache Storage). The game
// reports achievements to the page around this frame (parent.mcwebAchievement,
// from Plugins/WebGL/MCWebSave.jslib in the build); window.PlagueHost
// (plague.js) keeps the install and the fullscreen frame.
const host = parent !== self ? parent.PlagueHost : null;
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);

const BUILD = "/games/plague/play/Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[plague]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[plague]", message);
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

// The canvas draws at the frame's size times the screen's pixel ratio, capped
// so a high-density screen doesn't make a slow device draw 4x the pixels.
const pixelRatio = Math.min(devicePixelRatio || 1, 1.5);

try {
	say("Loading Plague Inc: Evolved…");
	await loadScript(BUILD + "loader.js");
	const canvas = document.getElementById("canvas");
	const instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		streamingAssetsUrl: "StreamingAssets",
		companyName: "Ndemic Creations",
		productName: "Plague Inc: Evolved",
		productVersion: host?.version || "1",
		devicePixelRatio: pixelRatio,
		// Unity's own error pop-ups would cover the game; errors show in the status line.
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[plague]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading Plague Inc: Evolved… ${Math.floor(progress * 100)}%` : "Starting the game…");
	});
	self.plagueInstance = instance;
	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
