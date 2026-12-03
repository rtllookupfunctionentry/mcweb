// The game frame: starts the Unity web build of The Escapists 2 (from the
// player's own game file; ../sw.js serves it, and the game's asset bundles,
// from Cache Storage), with online play (e2-net.js) loaded first. This frame
// shows the room code and the code box; the game page around it
// (window.E2Host, escapists2.js) keeps the install. The browser version is
// silent.
import { touchpadR } from "/launcher/touchpad.js";

const host = parent !== self ? parent.E2Host : null;
host?.hookKeys?.(self);
touchpadR({ canvas: () => document.getElementById("canvas"), events: "mouse" });

const PLAY = "/games/escapists2/play/";
const BUILD = PLAY + "Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text, quiet = false) => { status.textContent = text; if (text && !quiet) console.log("[escapists2]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[escapists2]", message);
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

// Speed: at most about 1080p worth of pixels, and never more than 1.25 per CSS pixel.
const pixelRatio = Math.max(0.5, Math.min(devicePixelRatio || 1, 1.25, Math.sqrt((1920 * 1080) / Math.max(1, innerWidth * innerHeight))));

let instance = null;
// Keys go to the code box, not the game, while it's open.
const captureKeys = (on) => { try { instance?.SendMessage("MCWebNet", "CaptureKeys", on ? 1 : 0); } catch { } };

// ---- the room code (top corner) ----
const roomEl = document.getElementById("room");
function paintRoom(state) {
	const code = state.code || state.joined;
	roomEl.hidden = !code && !(state.hosting === "unreachable" && state.error);
	if (roomEl.hidden) return;
	roomEl.replaceChildren();
	if (code) {
		roomEl.append("Room ", Object.assign(document.createElement("b"), { textContent: code }));
		const small = document.createElement("small");
		small.textContent = state.code
			? `${state.players}/4 players · friends join with this code${state.hosting === "unreachable" ? " (not right now)" : ""}`
			: `${state.players}/4 players`;
		roomEl.append(small);
	} else {
		roomEl.textContent = state.error;
	}
}
// Why a join didn't work, for a few seconds (the game shows its own message too).
const noteEl = document.getElementById("note");
let lastError = "", noteTimer = 0;
function paintNote(state) {
	const error = !state.code && !state.joined ? state.error || "" : "";
	if (error === lastError) return;
	lastError = error;
	if (!error) return;
	noteEl.textContent = error;
	noteEl.hidden = false;
	clearTimeout(noteTimer);
	noteTimer = setTimeout(() => { noteEl.hidden = true; }, 7000);
}

// ---- the code box (the game's Join / Browse / Quick Match) ----
const joinEl = document.getElementById("join");
const codeInput = document.getElementById("join-code");
const joinError = document.getElementById("join-error");
let answer = null;
function openJoin(reply) {
	// A code from a friend's Join button or invite: use it straight away.
	const ready = host?.pendingCode?.();
	if (ready) { answer?.(null); answer = null; reply(ready); return; }
	answer?.(null);
	answer = reply;
	joinError.textContent = "";
	codeInput.value = "";
	joinEl.hidden = false;
	captureKeys(false);
	setTimeout(() => codeInput.focus(), 0);
}
function closeJoin(code) {
	if (!answer) return;
	const reply = answer;
	answer = null;
	joinEl.hidden = true;
	captureKeys(true);
	document.getElementById("canvas").focus();
	reply(code);
}
codeInput.addEventListener("input", () => {
	const clean = codeInput.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
	if (clean !== codeInput.value) codeInput.value = clean;
	joinError.textContent = "";
});
joinEl.querySelector("form").addEventListener("submit", (e) => {
	e.preventDefault();
	const code = codeInput.value.toUpperCase().replace(/[^A-Z]/g, "");
	if (code.length !== 4 || /[ILO]/.test(code)) { joinError.textContent = "A room code is 4 letters (no I, L or O)."; codeInput.focus(); return; }
	closeJoin(code);
});
document.getElementById("join-cancel").addEventListener("click", () => closeJoin(null));
joinEl.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeJoin(null); } });

try {
	say("Loading The Escapists 2…");
	await loadScript(PLAY + "e2-net.js");
	MCWebE2Net.setAccount(host?.account);
	MCWebE2Net.onChange((state) => { paintRoom(state); paintNote(state); host?.network?.(state); });
	MCWebE2Net.onAsk(openJoin);
	await loadScript(BUILD + "loader.js");
	const canvas = document.getElementById("canvas");
	instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		// Absolute: the frame is also served at play/a/<account>/.
		streamingAssetsUrl: location.origin + PLAY + "StreamingAssets",
		companyName: "Team17",
		productName: "The Escapists 2",
		productVersion: host?.version || "1",
		devicePixelRatio: pixelRatio,
		// The game's own Quit (Application.Quit -> Unity's QuitCleanup): back to the launcher.
		onQuit: () => host?.quit?.(),
		// Saves (persistentDataPath) go to the browser's storage as soon as they're written.
		autoSyncPersistentDataPath: true,
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[escapists2]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading The Escapists 2… ${Math.floor(progress * 100)}%` : "Starting the game…", true);
	});
	self.e2Instance = instance;
	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
