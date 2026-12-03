import { watchStars } from "/games/badpiggies/play/scores.js";
// The game frame: starts the Unity web build of Bad Piggies (from the game
// file; ../sw.js serves it from Cache Storage).
const host = parent !== self ? parent.BadPiggiesHost : null;
// The stars for the leaderboard, from the progress file as the game saves it.
const stars = watchStars((total) => host?.score?.(total));
addEventListener("pagehide", () => stars.flush());
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);

const BUILD = "/games/badpiggies/play/Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[badpiggies]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[badpiggies]", message);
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
	say("Loading Bad Piggies…");
	await loadScript(BUILD + "loader.js");
	const canvas = document.getElementById("canvas");
	const instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		streamingAssetsUrl: "StreamingAssets",
		companyName: "Rovio",
		productName: "Bad Piggies",
		productVersion: host?.version || "1",
		devicePixelRatio: pixelRatio,
		// The game writes its saves as files: copy them to IndexedDB as they change.
		autoSyncPersistentDataPath: true,
		// Unity's own error pop-ups would cover the game; errors show in the status line.
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[badpiggies]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading Bad Piggies… ${Math.floor(progress * 100)}%` : "Starting the game…");
	});
	self.badPiggiesInstance = instance;
	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
