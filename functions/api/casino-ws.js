// The WebSocket a casino page opens to its table: /api/casino-ws?game=blackjack&n=1
// Signs the player in with their session cookie, checks the game is theirs to play, then hands
// the socket to the table room through the hub (rt/index.js -> rt/tables.js).
import { accountBlock, authed } from "../../server/auth.js";
import { gamesFor } from "../../server/games.js";
import { tableOf } from "../../server/casino/tables.js";

const fail = (text, status) => new Response(JSON.stringify({ error: text }), { status, headers: { "content-type": "application/json" } });

export async function onRequest({ request, env }) {
  if (request.method !== "GET" || request.headers.get("upgrade") !== "websocket" || !env.RT || !env.DB) return fail("WebSocket only.", 426);
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((origin && origin !== own) || (site && site !== "same-origin" && site !== "none")) return fail("Wrong origin.", 403);
  const q = new URL(request.url).searchParams;
  const game = q.get("game") || "";
  const n = Number(q.get("n"));
  if (!tableOf(game, n)) return fail("No such table.", 404);
  const c = { db: env.DB, env, request, now: Date.now(), cookies: [] };
  const auth = await authed(c);
  if (!auth || accountBlock(auth.user, c.now)) return fail("Signed out.", 401);
  if (!(await gamesFor(c.db, auth.user.id)).some((g) => g.id === game && g.path)) return fail("You can't play that game.", 403);
  const headers = new Headers(request.headers);
  headers.set("x-uid", String(auth.user.id));
  headers.set("x-name", String(auth.user.display_name || auth.user.name));
  return env.RT.get(env.RT.idFromName("hub")).fetch(`https://hub/table/${game}/${n}/ws`, { headers });
}
