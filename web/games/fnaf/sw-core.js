// Shared by every FNAF Collection game's service worker: /games/<id>/sw.js
// (made by tools/fnaf/pages.mjs) is one importScripts of this file, so its
// scope (/games/<id>/) says which game it serves:
// - /games/<id>/play/Build/ (the game's own code, compiled to WebAssembly,
//   and its own pictures and sounds, from the player's game file) comes from
//   Cache Storage, where the game page's install worker put it. It is never
//   on the site.
// - /games/<id>/play/a/<account>/ is the play page under a path of its own
//   for each account, like the other game pages; the saves are kept per
//   account and game by their database name (/games/fnaf/play/main.js).
const OWN = new URL(self.registration.scope).pathname; // /games/<id>/
const GAME = (OWN.match(/^\/games\/([a-z0-9]+)\/$/) || [])[1] || "";
const PLAY = OWN + "play/";
const BUILD = PLAY + "Build/";
const accountPage = (path) => path.startsWith(PLAY + "a/") && /^[\w-]+\/$/.test(path.slice(PLAY.length + 2));
const META_CACHE = `${GAME}-meta`;
const META_URL = OWN + "__install.json";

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
	if (event.data === "fnaf:changed") install = null;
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
		return hit || new Response("This game isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } });
	}
	return fetch(new Request(url.origin + PLAY, { credentials: "same-origin", cache: "no-store" }));
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith(BUILD) || accountPage(url.pathname)) event.respondWith(serve(request, url));
});
