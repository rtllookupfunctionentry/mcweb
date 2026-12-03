// The Horizon server: a Horizon (Minecraft 26.3 in Rust) dedicated server on the
// owner's other PC, for the in-browser Horizon game. The same design as the MC-Web
// Java server (server/mcserver.js), with its own key and settings:
//
// The PC (HorizonWeb web/server/horizon-server/run.mjs) has no open ports. It runs a
// Cloudflare quick tunnel and checks in here every minute with the tunnel's address,
// signed with its own ECDSA P-256 key (this side holds only the public half).
//
// /horizon/socket is the game's socket, proxied to the PC with a one-time ticket: a
// random nonce whose hash is stored with the signed-in account's name for one minute.
// When a player logs in, the PC redeems it (signed) and logs them in under exactly
// that name. The socket carries the raw Minecraft byte stream (the browser game's
// TCP); the tunnel address never leaves this side.
import { accountBlock, authed } from "./auth.js";
import { NAME_RE, fail, gameName, json, randomKey, sha256, setting } from "./util.js";

/** The Horizon server's public key (uncompressed P-256 point). Its private key is in its config.json. */
const HORIZON_KEY = "BHhXKXh403k0tr02EohijVkoMBrCshG1IfLwCxKAOoMnRKXLTdpyyiWGQkWRIo8pi8/udeEYwgDkNLt+N8HPv0U=";
const URL_KEY = "hzserver.url";
const SEEN_KEY = "hzserver.seen";
/** Whether the End is open on the Horizon Server: "locked" or "open:<ms first seen>", as mcserver.end. */
export const HZ_END_KEY = "hzserver.end";
const OFFLINE_AFTER_MS = 3 * 60_000;
const TICKET_MS = 60_000;
const CLOCK_SKEW_MS = 5 * 60_000;
const QUICK_TUNNEL = /^https:\/\/[a-z0-9-]{3,80}\.trycloudflare\.com$/;

export const plain = (message, status) => new Response(message, { status, headers: { "content-type": "text/plain" } });

let serverKey = null;
async function signedByServer(message, signature) {
  if (!/^[0-9a-f]{128}$/.test(signature)) return false;
  serverKey ??= await crypto.subtle.importKey("raw", Uint8Array.from(atob(HORIZON_KEY), (ch) => ch.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const sig = Uint8Array.from(signature.match(/../g), (byte) => parseInt(byte, 16));
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, serverKey, sig, new TextEncoder().encode(message));
}

export const hzRoutes = {
  /** {online} for the Horizon pages: the PC checked in within the last few minutes. */
  async hz_status(c) {
    const rows = (await c.db.prepare("SELECT k, v FROM settings WHERE k IN (?, ?)").bind(URL_KEY, SEEN_KEY).all()).results;
    const set = Object.fromEntries(rows.map((r) => [r.k, r.v]));
    const url = set[URL_KEY];
    return json({ online: !!url && QUICK_TUNNEL.test(url) && c.now - Number(set[SEEN_KEY] || 0) <= OFFLINE_AFTER_MS });
  },

  /** The account's Horizon waypoints, one file per server (games/horizon/play/waypoints.js). */
  async hz_waypoints_get(c) {
    const rows = (await c.db.prepare("SELECT k, v FROM hz_waypoints WHERE user_id = ? ORDER BY updated DESC LIMIT ?")
      .bind(c.user.id, WAYPOINT_FILES).all()).results;
    return json({ me: c.user.id, files: rows });
  },

  /** {k: "mp_<server>", v: the waypoints.json text}: saved for the account. */
  async hz_waypoints_put(c, body) {
    const k = String(body.k || "");
    const v = typeof body.v === "string" ? body.v : "";
    if (!WAYPOINT_KEY.test(k)) return fail("Not a server's waypoints.");
    if (v.length > WAYPOINT_BYTES) return fail("Too many waypoints.", 413);
    let list;
    try {
      list = JSON.parse(v)?.waypoints;
    } catch {}
    if (!Array.isArray(list)) return fail("Not a waypoints file.");
    const { db, user, now } = c;
    const have = await db.prepare("SELECT COUNT(*) AS n, SUM(k = ?) AS mine FROM hz_waypoints WHERE user_id = ?").bind(k, user.id).first();
    if (!have?.mine && (have?.n || 0) >= WAYPOINT_FILES) return fail("Waypoints are kept for up to 20 servers.", 413);
    await db.prepare("INSERT INTO hz_waypoints (user_id, k, v, updated) VALUES (?, ?, ?, ?) "
      + "ON CONFLICT (user_id, k) DO UPDATE SET v = excluded.v, updated = excluded.updated").bind(user.id, k, v, now).run();
    return json({ ok: true });
  },
};
const WAYPOINT_KEY = /^mp_[A-Za-z0-9_.-]{1,80}$/;
const WAYPOINT_BYTES = 64 * 1024;
const WAYPOINT_FILES = 20;

/**
 * A signed request from the PC: header X-MCWeb-Host "<ms>.<signature>" over "<kind>\n<ms>\n<body>".
 * (kind: the route's name, or a list when a route takes more than one spelling; server/sequel.js uses this too)
 */
export async function serverRequest(request, kind, maxBody = 300) {
  if (request.method !== "POST") return { error: plain("POST only.", 405) };
  const body = await request.text();
  if (body.length > maxBody) return { error: plain("Too big.", 413) };
  const signed = /^(\d{13})\.([0-9a-f]{128})$/.exec(request.headers.get("x-mcweb-host") || "");
  let ok = !!signed && Math.abs(Date.now() - Number(signed[1])) <= CLOCK_SKEW_MS;
  if (ok) {
    ok = false;
    for (const k of [].concat(kind)) {
      if (await signedByServer(`${k}\n${signed[1]}\n${body}`, signed[2])) { ok = true; break; }
    }
  }
  if (!ok) return { error: plain("Not signed.", 401) };
  try {
    return { body: JSON.parse(body) ?? {} };
  } catch {
    return { error: plain("Bad body.", 400) };
  }
}

function sameOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== own) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

/** GET /horizon/socket: the game's WebSocket, passed through to the Horizon server's bridge. */
export async function hzSocket({ request, env }) {
  if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") return plain("WebSocket only.", 426);
  if (!env.DB) return plain("The Horizon server isn't set up.", 503);
  if (!sameOrigin(request)) return plain("Wrong origin.", 403);
  const now = Date.now();
  const [url, seen] = await Promise.all([setting(env.DB, URL_KEY), setting(env.DB, SEEN_KEY)]);
  if (!url || !QUICK_TUNNEL.test(url) || now - Number(seen || 0) > OFFLINE_AFTER_MS) {
    return plain("The Horizon server is offline.", 503);
  }
  const headers = new Headers({ upgrade: "websocket" });
  for (const name of ["sec-websocket-key", "sec-websocket-version"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const auth = await authed({ db: env.DB, env, request, now, cookies: [] });
  if (auth && !accountBlock(auth.user, now)) {
    const nonce = randomKey();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM mc_tickets WHERE expires < ?").bind(now),
      env.DB.prepare("INSERT INTO mc_tickets (nonce_hash, name, expires) VALUES (?, ?, ?)").bind(await sha256(`hz:${nonce}`), gameName(auth.user), now + TICKET_MS),
    ]);
    headers.set("x-mcweb-ticket", nonce);
  }
  try {
    return await fetch(`${url}/horizon/socket`, { headers });
  } catch {
    return plain("The Horizon server didn't answer.", 502);
  }
}

/** POST /horizon/redeem {"nonce"}: the PC trades a ticket for the account name, once. */
export async function hzRedeem({ request, env }) {
  if (!env.DB) return plain("The Horizon server isn't set up.", 503);
  const { body, error } = await serverRequest(request, "redeem");
  if (error) return error;
  if (!/^[0-9a-f]{64}$/.test(body.nonce || "")) return plain("Bad ticket.", 400);
  // "hz:" keeps Horizon tickets apart from the Java server's in the shared table.
  const row = await env.DB.prepare("DELETE FROM mc_tickets WHERE nonce_hash = ? RETURNING name, expires")
    .bind(await sha256(`hz:${body.nonce}`)).first();
  if (!row || row.expires < Date.now()) return plain("Unknown or expired ticket.", 404);
  return json({ name: row.name });
}

/** POST /horizon/register {"url"} every minute, or {"url": null} when the server stops. */
export async function hzRegister({ request, env }) {
  if (!env.DB) return plain("The Horizon server isn't set up.", 503);
  const { body, error } = await serverRequest(request, "register");
  if (error) return error;
  const url = body.url ?? null;
  if (url !== null && (typeof url !== "string" || !QUICK_TUNNEL.test(url))) return plain("Not a quick tunnel address.", 400);
  const now = Date.now();
  const put = (k, v) => env.DB.prepare("INSERT OR REPLACE INTO settings (k, v, updated, by) VALUES (?, ?, ?, NULL)").bind(k, v, now);
  if (url === null) {
    await env.DB.prepare("DELETE FROM settings WHERE k IN (?, ?)").bind(URL_KEY, SEEN_KEY).run();
  } else {
    // (only what changed: the address when it's new, "seen" when it's 2 minutes old; the
    // page counts a server as up for 3 minutes. Was 4 row writes a minute, per server)
    const upsert = "INSERT INTO settings (k, v, updated, by) VALUES (?1, ?2, ?3, NULL) ON CONFLICT (k) DO UPDATE SET v = excluded.v, updated = excluded.updated ";
    await env.DB.batch([
      env.DB.prepare(upsert + "WHERE settings.v != excluded.v").bind(URL_KEY, url, now),
      env.DB.prepare(upsert + "WHERE CAST(settings.v AS INTEGER) < ?4").bind(SEEN_KEY, String(now), now, now - 110_000),
    ]);
  }
  return json({ ok: true });
}

/**
 * POST /horizon/end {"open": bool}: whether the End is open on the Horizon Server's
 * world. As on the MC-Web Java server (mcserver.js mcEnd), it stays locked until an
 * admin opens it in-game, so the dragon fight happens with as many people on as
 * possible; the Horizon pages say which (boot's site.hzEnd, read with endFrom).
 */
export async function hzEnd({ request, env }) {
  if (!env.DB) return plain("The Horizon server isn't set up.", 503);
  const { body, error } = await serverRequest(request, "end");
  if (error) return error;
  if (typeof body.open !== "boolean") return plain("Bad report.", 400);
  const was = await setting(env.DB, HZ_END_KEY);
  const value = !body.open ? "locked" : was?.startsWith("open:") ? was : `open:${Date.now()}`;
  if (value !== was) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v, updated, by) VALUES (?, ?, ?, NULL)").bind(HZ_END_KEY, value, Date.now()).run();
  }
  return json({ ok: true });
}
