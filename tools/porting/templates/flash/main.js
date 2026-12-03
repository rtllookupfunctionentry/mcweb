// The game frame for a Flash game: Ruffle (open-source Flash player in WebAssembly) plays the
// movie from the player's own game file (../sw.js serves it from this browser's storage).
// Made by tools/porting from the Henry Stickmin frame; game.json (in the game file) names the movie.
const host = parent !== self ? parent.__HOST__ : null;
host?.hookKeys?.(self);

// Flash saves (SharedObjects) live in localStorage: keep each MC-Web account's apart.
const prefix = "mcweb-__ID__-" + (host?.account || "0") + ":";
const store = window.localStorage;
const keys = () => Object.keys(store).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
const methods = {
	getItem: (k) => store.getItem(prefix + k),
	setItem: (k, v) => store.setItem(prefix + k, v),
	removeItem: (k) => store.removeItem(prefix + k),
	clear: () => keys().forEach((k) => store.removeItem(prefix + k)),
	key: (i) => keys()[i] ?? null,
};
Object.defineProperty(window, "localStorage", { value: new Proxy(Object.create(Storage.prototype), {
	get(t, k) {
		if (k === "length") return keys().length;
		if (typeof k !== "string") return Reflect.get(t, k);
		return Object.hasOwn(methods, k) ? methods[k] : methods.getItem(k) ?? undefined;
	},
	set(t, k, v) { methods.setItem(k, v); return true; },
	deleteProperty(t, k) { methods.removeItem(k); return true; },
	ownKeys: keys,
	getOwnPropertyDescriptor(t, k) { const v = methods.getItem(k); return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true }; },
}) });

const BUILD = new URL("./Build/", import.meta.url);
const status = document.getElementById("status");
const say = (t) => { status.textContent = t; };
const fail = (e) => { const m = String(e?.message || e); say("Error: " + m); host?.failed?.(m); };
document.getElementById("main-menu")?.remove();

const game = await fetch(new URL("game.json", BUILD)).then((r) => r.json()).catch(() => null);
if (!game) fail("The game files aren't in this browser any more. Load your game file again on the game page.");
else {
	window.RufflePlayer = window.RufflePlayer || {};
	window.RufflePlayer.config = {
		publicPath: BUILD.href,
		autoplay: "on",
		unmuteOverlay: "hidden",
		contextMenu: "off",
		splashScreen: false,
		letterbox: "on",
		preferredRenderer: "webgl",
		...(game.air ? { playerRuntime: "air" } : {}),
	};
	const script = document.createElement("script");
	script.src = new URL("ruffle.js", BUILD).href;
	script.onerror = () => fail("The game files aren't in this browser any more. Load your game file again on the game page.");
	script.onload = async () => {
		try {
			const player = window.RufflePlayer.newest().createPlayer();
			document.getElementById("stage").append(player);
			say("Loading…");
			const movie = new URL("game/" + game.main, BUILD);
			// base: the movie's own folder, so the files it loads by name are found.
			await player.load({ url: movie.href, base: new URL(".", movie).href });
			say("");
			host?.started?.(player);
			player.focus();
		} catch (e) { fail(e); }
	};
	document.head.append(script);
}
