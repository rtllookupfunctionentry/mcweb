// The Roblox page on its own address (Cloudflare Pages, advanced mode), like partylobby for
// Jackbox. Roblox's pages run here through Scramjet, so they never share an origin with the
// Launcher: they can't reach its storage or its API, and if this address is ever flagged
// or blocked, the Launcher's own address isn't.
//
//   /api/link?pass=…  the encrypted tunnel (server/wisp.js), for a pass the site signed
//                     (server/roblox-pass.js)
//   …&exit=login      the same, out through ROBLOX_LOGIN_PROXY (a secret), for signing in
//   /play/            the Roblox page (no "roblox" in its addresses, for web filters to match)
//   /play/~/p/…       frame addresses its service worker couldn't answer (server/roblox-fallback.js)
//   /                 -> the Launcher (SITE), so its links (/#/library/roblox, ...) lead home:
//                        browsers keep the #fragment through the redirect
//   everything else   the page's files (tools/stage-roblox-lobby.mjs)
//
// Needs the ROBLOX_PASS_KEY secret, the same one the site holds, and SITE (wrangler.toml).
// Optional secret ROBLOX_LOGIN_PROXY: https://user:password@host:port (roblox-lobby/wrangler.toml).
import { checkPass } from "./roblox-pass-key.js";
import { wispSocket } from "./wisp.js";
import { frameFallback } from "./roblox-fallback.js";

const text = (body, status) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

function sameOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== own) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // (/api/wisp: the old page's name for it, for a tab still open from before)
    if (url.pathname === "/api/link" || url.pathname === "/api/wisp") {
      if (request.method !== "GET" || request.headers.get("upgrade") !== "websocket") return text("WebSocket only.", 426);
      if (!sameOrigin(request)) return text("Wrong origin.", 403);
      if (!(await checkPass(env.ROBLOX_PASS_KEY, url.searchParams.get("pass"), Date.now()))) return text("Open Roblox from the Launcher again.", 401);
      // (signing in: through ROBLOX_LOGIN_PROXY, if set, so Roblox's sign-in check sees its address, not Cloudflare's)
      return wispSocket(url.searchParams.get("exit") === "login" ? env.ROBLOX_LOGIN_PROXY : undefined);
    }
    // The page's old address (a site not yet redeployed, an old tab or bookmark): to /play/.
    // (browsers keep the #fragment, and the pass in it, through the redirect)
    if (url.pathname === "/games/roblox" || url.pathname.startsWith("/games/roblox/")) return Response.redirect(`${url.origin}/play/${url.search}`, 302);
    // Frame addresses the page's service worker couldn't answer (server/roblox-fallback.js).
    const fallback = await frameFallback(request, url);
    if (fallback) return fallback;
    if (url.pathname === "/") return Response.redirect(env.SITE ? `${env.SITE.replace(/\/$/, "")}/` : `${url.origin}/play/`, 302);
    return env.ASSETS.fetch(request);
  },
};
