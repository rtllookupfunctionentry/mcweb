// Friends' worlds in Horizon (the in-browser game): a world runs in the host's browser,
// and friends' browsers link to it over WebRTC (HorizonWeb web/runtime/friends.js). This
// is the matchmaking socket both sides use to swap their two connection descriptions.
// It goes through the Hub's world-code relay (rt/index.js "/relay"), under ids only
// this file hands out:
//   mcweb-hz-<CODE>            the host's room, a 6-letter world code;
//   mcweb-hz-j-<name>-<nonce>  a joiner, named after the signed-in account.
// /api/relay refuses the "mcweb-hz-" prefix (server/index.js), so every such socket
// belongs to a signed-in account that may play Horizon, and a host can tell who is
// asking from the id the Hub stamps on each message. Game traffic never comes here.
import { accountBlock, authed } from "./auth.js";
import { gameGate } from "./games.js";
import { gameName, randomKey } from "./util.js";

const CODE_RE = /^[A-Z0-9]{6}$/;
const plain = (message, status) => new Response(message, { status, headers: { "content-type": "text/plain" } });

function sameOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== own) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

/** GET /horizon/friends?host=<CODE> (hold a room) or ?join=1 (ask rooms in): a WebSocket. */
export async function hzFriends({ request, env }) {
  if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") return plain("WebSocket only.", 426);
  if (!env.DB || !env.RT) return plain("Friends' worlds aren't set up.", 503);
  if (!sameOrigin(request)) return plain("Wrong origin.", 403);
  const now = Date.now();
  const auth = await authed({ db: env.DB, env, request, now, cookies: [] });
  if (!auth || accountBlock(auth.user, now)) return plain("Signed out.", 401);
  if (!(await gameGate(env.DB, auth.user, "/games/horizon/")).ok) return plain("No access to Horizon.", 403);
  const query = new URL(request.url).searchParams;
  const code = query.get("host");
  let id;
  if (code !== null) {
    if (!CODE_RE.test(code)) return plain("Bad code.", 400);
    id = `mcweb-hz-${code}`;
  } else if (query.get("join") === "1") {
    id = `mcweb-hz-j-${gameName(auth.user)}-${randomKey().slice(0, 12)}`;
  } else {
    return plain("Bad request.", 400);
  }
  const hub = env.RT.get(env.RT.idFromName("hub"));
  return hub.fetch(`https://hub/relay?id=${encodeURIComponent(id)}`, { headers: request.headers });
}
