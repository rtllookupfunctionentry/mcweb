// Serves Stardew Valley's game page and game frame. Two jobs:
// - Every page, script and worker under /games/stardew/ gets the headers that
//   make it "cross-origin isolated" (COOP, COEP, CORP). The game runs on
//   several threads, and browsers only allow that in an isolated page.
// - The frame's /games/stardew/play/_framework/ files (the browser build of the
//   player's own Stardew Valley, from their game file) come from Cache Storage, where
//   the game page's install worker put them. They are never on the site.
// The game's Content folder is not served: the game reads it straight from this
// browser's private file system (OPFS).
const OWN = "/games/stardew/";
const FRAMEWORK = "/games/stardew/play/_framework/";
const META_CACHE = "stardew-meta";
const META_URL = "/games/stardew/__install.json";

let install = null; // Promise<Cache|null>

function framework() {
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
	if (event.data === "stardew:changed") install = null;
});

function isolated(res, extra) {
	// Redirects and opaque responses can't be rebuilt; the browser follows them.
	if (res.status === 0 || res.type === "opaqueredirect") return res;
	const headers = new Headers(res.headers);
	headers.set("Cross-Origin-Opener-Policy", "same-origin");
	// "credentialless", not "require-corp": the social layer's pictures from
	// other sites still load, just without cookies.
	headers.set("Cross-Origin-Embedder-Policy", "credentialless");
	headers.set("Cross-Origin-Resource-Policy", "same-origin");
	if (extra) for (const [name, value] of Object.entries(extra)) headers.set(name, value);
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function serve(request, url) {
	if (url.pathname.startsWith(FRAMEWORK)) {
		const cache = await framework();
		// An exact lookup: keys never have a query.
		const hit = cache && await cache.match(url.origin + url.pathname);
		if (!hit) return isolated(new Response("Stardew Valley isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } }));
		return isolated(hit, { "cache-control": "no-store" });
	}
	return isolated(await fetch(request));
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin || !url.pathname.startsWith(OWN) || url.pathname === OWN + "sw.js") return;
	event.respondWith(serve(request, url));
});
