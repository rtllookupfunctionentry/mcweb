// The Roblox page's worker. Two jobs:
// - Roblox's own pages, in the page's frame, go through Scramjet (vendor/controller.sw.js):
//   the page rewrites them in this browser and fetches them over its encrypted tunnel.
// - Every page and script of our own under /games/roblox/ gets the headers that make it
//   "cross-origin isolated" (COOP, COEP, CORP): Roblox's engine runs on several threads,
//   and browsers only allow that in an isolated page. (Scramjet does the same for the frame.)
importScripts("/games/roblox/vendor/controller.sw.js");

const OWN = "/games/roblox/";

function isolated(res) {
	// Redirects and opaque responses can't be rebuilt; the browser follows them.
	if (res.status === 0 || res.type === "opaqueredirect") return res;
	const headers = new Headers(res.headers);
	headers.set("Cross-Origin-Opener-Policy", "same-origin");
	headers.set("Cross-Origin-Embedder-Policy", "credentialless");
	headers.set("Cross-Origin-Resource-Policy", "same-origin");
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener("fetch", (event) => {
	if ($scramjetController.shouldRoute(event)) {
		event.respondWith($scramjetController.route(event));
		return;
	}
	const request = event.request;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith(OWN) || url.pathname === OWN + "sw.js") return;
	event.respondWith(fetch(request).then(isolated));
});
