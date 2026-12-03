// Serves the Getting Over It game frame's files:
// - /games/gettingoverit/play/Build/ (the Unity web build of the player's own
//   copy, from their game file) comes from Cache Storage, where the game page's
//   install worker put it. It is never on the site.
// - /games/gettingoverit/play/a/<account>/ is the play page under a path of
//   its own for each account: the game keeps its saves under its page's
//   address, so each account on this device has its own climb.
const PLAY = "/games/gettingoverit/play/";
const BUILD = PLAY + "Build/";
const ACCOUNT_PAGE = /^\/games\/gettingoverit\/play\/a\/[\w-]+\/$/;
const META_CACHE = "gettingoverit-meta";
const META_URL = "/games/gettingoverit/__install.json";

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
	if (event.data === "gettingoverit:changed") install = null;
});

async function serve(request, url) {
	if (url.pathname.startsWith(BUILD)) {
		const cache = await build();
		// An exact lookup: keys never have a query.
		const hit = cache && await cache.match(url.origin + url.pathname);
		if (hit && url.pathname === BUILD + "framework.js") {
			// Run after the saved files are mounted and before Unity starts.
			const done = 'Module.removeRunDependency("JS_FileSystem_Mount")';
			const framework = (await hit.text()).replace(done, 'if(Module.mcwebPrepareQuality)Module.mcwebPrepareQuality(FS);' + done);
			return new Response(framework, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		}
		return hit || new Response("Getting Over It isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } });
	}
	return fetch(new Request(url.origin + PLAY, { credentials: "same-origin", cache: "no-store" }));
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith(BUILD) || ACCOUNT_PAGE.test(url.pathname)) event.respondWith(serve(request, url));
});
