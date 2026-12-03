// The game frame: starts the Unity web build of PEAK (from the player's own
// game file; ../sw.js serves it from Cache Storage), with online play and
// voice chat (peak-net.js) loaded first. Up to 4 players: the game's "Play"
// hosts a room with a 4-letter code (shown in the top corner), its "Join"
// opens this frame's code box, and "Solo" plays offline. The microphone is
// asked for only when hosting or joining. This frame shows the room code,
// the code box and short notes; the game page around it (window.PeakHost,
// peak.js) keeps the install.
import { touchpadR } from "/launcher/touchpad.js";

const host = parent !== self ? parent.PeakHost : null;
host?.hookKeys?.(self);
touchpadR({ canvas: () => document.getElementById("canvas"), events: "mouse" });

const PLAY = "/games/peak/play/";
const BUILD = PLAY + "Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text, quiet = false) => { status.textContent = text; if (text && !quiet) console.log("[peak]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[peak]", message);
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

// At most about 1080p worth of pixels, else the screen's own (at most 2). Build 3
// used 1 per CSS pixel: on a high-DPI Chromebook the browser stretched the
// picture and the HUD text went blocky. The 3D is drawn at the game's render
// scale (default 0.2) either way, so this mostly sharpens the HUD.
const pixelRatio = Math.max(0.5, Math.min(devicePixelRatio || 1, 2, Math.sqrt((1920 * 1080) / Math.max(1, innerWidth * innerHeight))));

// The game's name for this player (MCWebPeak.jslib reads it): the account's display name.
self.mcwebPlayerName = String(host?.account?.shown || host?.account?.name || "");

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
		const voice = state.voice === "on" ? "" : state.voice === "denied" ? " · voice off (no microphone access)" : state.voice === "none" ? " · voice off (no microphone)" : "";
		small.textContent = (state.code
			? `${state.players}/4 players · friends join with this code${state.hosting === "unreachable" ? " (not right now)" : ""}`
			: `${state.players}/4 players`) + voice;
		roomEl.append(small);
	} else {
		roomEl.textContent = state.error;
	}
}
// Short notes: why a join didn't work (the game shows its own message too), the code when asked for.
const noteEl = document.getElementById("note");
let lastError = "", noteTimer = 0;
function note(text, ms = 7000) {
	noteEl.textContent = text;
	noteEl.hidden = false;
	clearTimeout(noteTimer);
	noteTimer = setTimeout(() => { noteEl.hidden = true; }, ms);
}
function paintNote(state) {
	const error = !state.code && !state.joined ? state.error || "" : "";
	if (error === lastError) return;
	lastError = error;
	if (error) note(error);
}
// The game's "copy code" / "invite friends" / airport kiosk.
async function showCode(code, copy) {
	let copied = false;
	if (copy) {
		try { await navigator.clipboard.writeText(code); copied = true; } catch { }
	}
	note(`Room code ${code}${copied ? " (copied)" : ""}: friends press Join and type it.`, 6000);
}

// ---- the code box (the game's Join) ----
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
	if (code) note(`Joining room ${code}…`, 5000);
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
	say("Loading PEAK…");
	await loadScript(PLAY + "peak-net.js");
	MCWebPeakNet.setAccount(host?.account);
	MCWebPeakNet.onChange((state) => { paintRoom(state); paintNote(state); host?.network?.(state); });
	MCWebPeakNet.onAsk(openJoin);
	MCWebPeakNet.onShowCode(showCode);
	await loadScript(BUILD + "loader.js");
	const canvas = document.getElementById("canvas");
	instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		// Absolute: the frame is also served at play/a/<account>/.
		streamingAssetsUrl: location.origin + PLAY + "StreamingAssets",
		companyName: "LandCrab",
		productName: "PEAK",
		productVersion: host?.version || "1",
		devicePixelRatio: pixelRatio,
		// The game's own Quit (Application.Quit -> Unity's QuitCleanup): back to the launcher.
		onQuit: () => host?.quit?.(),
		// Saves (persistentDataPath) go to the browser's storage as soon as they're written.
		autoSyncPersistentDataPath: true,
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[peak]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading PEAK… ${Math.floor(progress * 100)}%` : "Starting the game…", true);
	});
	self.peakInstance = instance;
	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
