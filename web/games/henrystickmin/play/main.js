// Runs The Henry Stickmin Collection (.swf) on the open-source Ruffle WebAssembly
// Flash player, served from the player's own game file in Cache Storage.
const host = parent !== self ? parent.HenryStickminHost : null;
host?.hookKeys?.(self);

// Isolate Ruffle Flash SharedObject saves per MC-Web account in localStorage.
const prefix = "mcweb-hs-" + (host?.account || "0") + ":";
const browserStorage = window.localStorage;
const keys = () => Object.keys(browserStorage).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
const storageMethods = {
	getItem: (key) => browserStorage.getItem(prefix + key),
	setItem: (key, value) => browserStorage.setItem(prefix + key, value),
	removeItem: (key) => browserStorage.removeItem(prefix + key),
	clear: () => keys().forEach((key) => browserStorage.removeItem(prefix + key)),
	key: (index) => keys()[index] ?? null,
};
// Ruffle's WASM storage uses named JS properties. Its save UI uses the methods.
Object.defineProperty(window, "localStorage", { value: new Proxy(Object.create(Storage.prototype), {
	get(target, key) {
		if (key === "length") return keys().length;
		if (typeof key !== "string") return Reflect.get(target, key);
		return Object.hasOwn(storageMethods, key) ? storageMethods[key] : storageMethods.getItem(key) ?? undefined;
	},
	set(target, key, value) { storageMethods.setItem(key, value); return true; },
	deleteProperty(target, key) { storageMethods.removeItem(key); return true; },
	ownKeys: keys,
	getOwnPropertyDescriptor(target, key) {
		const value = storageMethods.getItem(key);
		return value === null ? undefined : { value, writable: true, enumerable: true, configurable: true };
	},
}) });

// Ruffle parses the movie URL directly and uses it to resolve episode files.
const BUILD = new URL("./Build/", import.meta.url);
const status = document.getElementById("status");
const say = (t) => { status.textContent = t; };
const chapters = { ftc: "Henry-FtC.swf", ctm: "Henry-CtM.swf" };
const requested = new URL(location.href).searchParams.get("chapter");
const chapter = Object.hasOwn(chapters, requested) ? requested : "menu";
const movie = chapters[chapter] || "Henry.swf";
function switchChapter(next) {
	if (next === chapter) return;
	// Reload the iframe so the next chapter starts with a fresh WASM heap.
	const url = new URL(location.href);
	if (next === "menu") url.searchParams.delete("chapter");
	else url.searchParams.set("chapter", next);
	location.replace(url.href);
}
const mainMenu = document.getElementById("main-menu");
mainMenu.hidden = chapter === "menu";
mainMenu.addEventListener("click", () => switchChapter("menu"));
const fail = (err) => { const m = String(err?.message || err); say("Error: " + m); host?.failed?.(m); };
// A Rust allocation error can arrive after load() has resolved, while the
// collection's episodes are still being initialized.
addEventListener("error", (event) => {
	if (/handle_alloc_error/.test(event.error?.stack || "")) {
		fail("Ruffle ran out of memory loading The Henry Stickmin Collection.");
	}
});

window.RufflePlayer = window.RufflePlayer || {};
window.RufflePlayer.config = {
	publicPath: BUILD.href,
	autoplay: "on",
	unmuteOverlay: "hidden",
	contextMenu: "off",
	splashScreen: false,
	letterbox: "on",
	preferredRenderer: "webgl",
	playerRuntime: "air",
};

const script = document.createElement("script");
script.src = new URL("ruffle.js", BUILD).href;
script.onerror = () => fail("The game files aren't in this browser any more. Load your game file again on the game page.");
script.onload = async () => {
	try {
		const ruffle = window.RufflePlayer.newest();
		const player = ruffle.createPlayer();
		document.getElementById("stage").append(player);
		say("Loading Henry.swf…");
		await player.load({ url: new URL(movie, BUILD).href, base: BUILD.href });
		const api = player.ruffle();
		if (host?.isPlaying?.() === false) {
			const volume = api.volume;
			api.volume = 0;
			window.activateHenryAudio = () => {
				api.volume = volume;
				player.focus();
				delete window.activateHenryAudio;
			};
		}
		player.traceObserver = (message) => {
			if (message === "MCWEB READY") { say(""); return; }
			const next = message === "StartFtC" ? "ftc" : message === "StartCtM" ? "ctm" : message === "Show" ? "menu" : null;
			if (next) switchChapter(next);
		};
		if (host?.build < 4 || !host?.build) say("");
		host?.started?.(player);
		if (host?.isPlaying?.() !== false) player.focus();
	} catch (e) { fail(e); }
};
document.head.append(script);
