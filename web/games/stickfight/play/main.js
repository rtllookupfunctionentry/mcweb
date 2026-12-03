// The game frame: starts the Unity web build of Stick Fight (from the
// player's own game file; ../sw.js serves it from Cache Storage), with
// online play (sf-net.js) loaded first. This frame shows the room code and
// the code box; the game page around it (window.SFHost, stickfight.js)
// keeps the install.
import { touchpadR } from "/launcher/touchpad.js";

const host = parent !== self ? parent.SFHost : null;
host?.hookKeys?.(self);
// Touchpad mode: R is right-click (block). The code box is the page's, so R types there.
touchpadR({ canvas: () => document.getElementById("canvas"), events: "mouse" });

const BUILD = "/games/stickfight/play/Build/";
const status = document.getElementById("status");
const bar = document.getElementById("bar");
const say = (text, quiet = false) => { status.textContent = text; if (text && !quiet) console.log("[stickfight]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[stickfight]", message);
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

// Bound GPU fill cost on dense effects, especially on high-DPI Chromebooks.
const limitedMemory = navigator.deviceMemory > 0 && navigator.deviceMemory <= 4;
const pixelBudget = limitedMemory ? 1280 * 720 : 1600 * 900;
const pixelRatio = Math.min(devicePixelRatio || 1, 1, Math.sqrt(pixelBudget / Math.max(1, innerWidth * innerHeight)));

let instance = null;
// Keys go to the code box, not the game, while it's open.
const captureKeys = (on) => { try { instance?.SendMessage("MCWebSteam", "CaptureKeys", on ? 1 : 0); } catch { } };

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
		small.textContent = `${state.players}/8 players${state.hosting === "unreachable" ? " · new friends can't join right now" : ""}`;
		roomEl.append(small);
	} else {
		roomEl.textContent = state.error;
	}
}

// ---- the code box ----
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
	say("Loading Stick Fight…");
	await loadScript(new URL("./sf-net.js", import.meta.url).href);
	MCWebSFNet.setAccount(host?.account);
	MCWebSFNet.onChange((state) => { paintRoom(state); host?.network?.(state); });
	MCWebSFNet.onAsk(openJoin);
	await loadScript(BUILD + "loader.js");
	const canvas = document.getElementById("canvas");
	canvas.addEventListener("webglcontextlost", () => {
		fail("The graphics context was lost. Close other heavy tabs and reload Stick Fight.");
	}, { once: true });
	instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		streamingAssetsUrl: "StreamingAssets",
		companyName: "Landfall Games",
		productName: "Stick Fight: The Game",
		productVersion: host?.version || "1",
		devicePixelRatio: pixelRatio,
		// The game's own Quit (Application.Quit -> Unity's QuitCleanup): back to the launcher.
		onQuit: () => host?.quit?.(),
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[stickfight]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading Stick Fight… ${Math.floor(progress * 100)}%` : "Starting the game…", true);
	});
	self.sfInstance = instance;
	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
