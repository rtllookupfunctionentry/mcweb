// Serves Horizon's game page and game frame. Two jobs, like Terraria's:
// - Every page, script, worker and wasm under /games/horizon/ gets the headers
//   that make it "cross-origin isolated" (COOP, COEP, CORP). The game runs on
//   several threads (SharedArrayBuffer, module workers), and browsers only
//   allow that in an isolated page.
// - The frame's engine, /games/horizon/play/horizon_web.js and
//   horizon_web_bg.wasm (from the player's own game file), comes from Cache
//   Storage, where the game page's install worker put it. It is never on the
//   site.
// The game's resources are not served: the game reads them straight from this
// browser's private file system (OPFS, horizon/resources).
const OWN = "/games/horizon/";
const PLAY = "/games/horizon/play/";
const ENGINE = new Map([
	[PLAY + "horizon_web.js", "text/javascript"],
	[PLAY + "horizon_web_bg.wasm", "application/wasm"],
]);
const META_CACHE = "horizon-meta";
const META_URL = "/games/horizon/__install.json";

let install = null; // Promise<Cache|null>

function engine() {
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
	if (event.data === "horizon:changed") install = null;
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

// A big file the install worker stored in parts (<key>.part0, .part1, ...):
// one response that streams the parts in order, a part at a time.
async function joined(cache, key, type) {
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
	// (the real type: WebAssembly.compileStreaming insists on application/wasm)
	return new Response(body, { headers: { "content-type": type, "content-length": String(size) } });
}

async function serve(request, url) {
	const type = ENGINE.get(url.pathname);
	if (type) {
		const cache = await engine();
		// An exact lookup: keys never have a query.
		const key = url.origin + url.pathname;
		const hit = cache && (await cache.match(key) || await joined(cache, key, type));
		if (!hit) return isolated(new Response("Horizon isn't loaded in this browser.", { status: 404, headers: { "content-type": "text/plain" } }));
		return isolated(hit, { "content-type": type, "cache-control": "no-store" });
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
