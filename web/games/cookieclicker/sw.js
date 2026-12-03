// Serves the Cookie Clicker game frame's files:
// - /games/cookieclicker/play/Build/ (the player's own game files) comes from
//   Cache Storage, where the game page's
//   install worker put it. It is never on the site.
// - /games/cookieclicker/play/a/<account>/ is the play page under a path of
//   its own for each account. The bundled host shim namespaces local saves.
const PLAY = "/games/cookieclicker/play/";
const BUILD = PLAY + "Build/";
const ACCOUNT_PAGE = /^\/games\/cookieclicker\/play\/a\/[\w-]+\/$/;
const META_CACHE = "cookieclicker-meta";
const META_URL = "/games/cookieclicker/__install.json";

let install = null; // Promise<Cache|null>

function build() {
	install ||= (async () => {
		const res = await (await caches.open(META_CACHE)).match(META_URL);
		const meta = res ? await res.json() : null;
		return meta?.cache && await caches.has(meta.cache) ? caches.open(meta.cache) : null;
	})().catch(() => null);
	return install;
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// The page says when it has installed or removed the game.
self.addEventListener("message", (event) => {
	if (event.data === "cookieclicker:changed") install = null;
});

// A big file the install worker stored in parts (<key>.part0, .part1, ...):
// one response that streams the parts in order, a part at a time.
async function joined(cache, key) {
	const parts = [];
	for (let n = 0; ; n++) {
		const part = await cache.match(`${key}.part${n}`);
		if (!part) break;
		parts.push(part);
	}
	if (!parts.length) return null;
	const size = parts.reduce((sum, part) => sum + Number(part.headers.get("content-length") || 0), 0);
	let at = 0;
	let reader = null;
	const body = new ReadableStream({
		async pull(controller) {
			for (;;) {
				reader ||= at < parts.length ? parts[at].body.getReader() : null;
				if (!reader) { controller.close(); return; }
				const { value, done } = await reader.read();
				if (!done) { controller.enqueue(value); return; }
				reader = null;
				at++;
			}
		},
		cancel() { reader?.cancel().catch(() => {}); },
	});
	return new Response(body, { headers: { "content-type": "application/octet-stream", "content-length": String(size) } });
}

async function serve(request, url) {
	if (url.pathname.startsWith(BUILD)) {
		const cache = await build();
		// An exact lookup: keys never have a query.
		const key = url.origin + url.pathname;
		const hit = cache && (await cache.match(key) || await joined(cache, key));
		if (hit && url.pathname === BUILD + "main.js") {
			// The desktop copy expects a top-level window. Allow the launcher's
			// own same-origin play frame while preserving the check elsewhere.
			const script = (await hit.text()).replace(
				/if\s*\(top\s*!=\s*self\)\s*Game\.ErrorFrame\(\);/,
				"if (top != self && !(window.frameElement && parent.CookieClickerHost && location.pathname.startsWith('/games/cookieclicker/play/a/'))) Game.ErrorFrame();",
			)
				// No debug menu: the "saysopensesame" bakery name (and anything else that calls
				// Game.OpenSesame) does nothing, so nobody can give themselves cookies for the board.
				.replace(/Game\.OpenSesame\s*=\s*function\s*\(\)\s*\{/, "Game.OpenSesame=function(){};Game.OpenSesameOff=function(){");
			return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		}
		return hit || new Response("Cookie Clicker isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } });
	}
	const cache = await build();
	const hit = cache && await cache.match(url.origin + BUILD + "index.html");
	return hit || new Response("Cookie Clicker isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } });
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith(BUILD) || ACCOUNT_PAGE.test(url.pathname)) event.respondWith(serve(request, url));
});
