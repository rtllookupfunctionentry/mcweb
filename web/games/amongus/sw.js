// Serves the Among Us game frame's files: /games/amongus/play/files/ (what
// the rebuild reads from the player's own copy, from their game file) comes
// from Cache Storage, where the game page's install worker put it. It is
// never on the site. The frame's own page and code come from the site as usual.
const FILES = "/games/amongus/play/files/";
const META_CACHE = "amongus-meta";
const META_URL = "/games/amongus/__install.json";

let install = null; // Promise<Cache|null>

function files() {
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
	if (event.data === "amongus:changed") install = null;
});

async function serve(url) {
	const cache = await files();
	// An exact lookup: keys never have a query.
	const hit = cache && await cache.match(url.origin + url.pathname);
	return hit || new Response("Among Us isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } });
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin === self.location.origin && url.pathname.startsWith(FILES)) event.respondWith(serve(url));
});
