// The MC-Web server: the official Minecraft server on the owner's spare
// laptop, which every player's game lists as "play.mcweb".
//
// The laptop (laptop-server/run.mjs) has no open ports. It runs a Cloudflare
// quick tunnel and checks in here every minute with the tunnel's address.
// Everything the laptop sends is signed with its own private key (ECDSA
// P-256, kept only in its config.json); this side holds the public half, so
// there is no shared secret anywhere on Cloudflare.
//
// The game's gateway socket, /mcweb/socket, is proxied to the laptop with a
// one-time ticket: a random nonce whose hash is stored here with the
// signed-in account's name for one minute. When a player logs in, the laptop
// redeems the nonce (signed) and logs them in under exactly that name, which
// is what keeps an offline-mode server from letting anyone play as anyone.
// The tunnel address never leaves this side.
import { accountBlock, authed } from "./auth.js";
import { unlock } from "./stats.js";
import { HOSTED_HOST, hostedSocket } from "./hosting.js";
import { NAME_RE, gameName, json, randomKey, sha256, setting, userById, userByName } from "./util.js";

/** The laptop's public key (uncompressed P-256 point). Its private key is in laptop-server/config.json. */
const LAPTOP_KEY = "BE0xLQdgFstmrD5yF/sEATZ9x130Lmc90aq6g/q6HvtpT4KiglxKSIBT1f6aKazprlZBCcd58pkxet2ByvAleyY=";
const URL_KEY = "mcserver.url";
const SEEN_KEY = "mcserver.seen";
export const END_KEY = "mcserver.end";
/** Three missed check-ins and the server counts as offline. */
const OFFLINE_AFTER_MS = 3 * 60_000;
const TICKET_MS = 60_000;
const CLOCK_SKEW_MS = 5 * 60_000;
const QUICK_TUNNEL = /^https:\/\/[a-z0-9-]{3,80}\.trycloudflare\.com$/;

const plain = (message, status) => new Response(message, { status, headers: { "content-type": "text/plain" } });

let laptopKey = null;
/** True when `signature` (hex r||s) is the laptop's signature over `message`. */
async function signedByLaptop(message, signature) {
  if (!/^[0-9a-f]{128}$/.test(signature)) return false;
  laptopKey ??= await crypto.subtle.importKey("raw", Uint8Array.from(atob(LAPTOP_KEY), (ch) => ch.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const sig = Uint8Array.from(signature.match(/../g), (byte) => parseInt(byte, 16));
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, laptopKey, sig, new TextEncoder().encode(message));
}

/**
 * A request from the laptop: header X-MCWeb-Host "<ms>.<signature>" over
 * "<kind>\n<ms>\n<body>". Returns the parsed body, or a ready error response.
 */
async function laptopRequest(request, kind, maxBody = 300) {
  if (request.method !== "POST") return { error: plain("POST only.", 405) };
  const body = await request.text();
  if (body.length > maxBody) return { error: plain("Too big.", 413) };
  const signed = /^(\d{13})\.([0-9a-f]{128})$/.exec(request.headers.get("x-mcweb-host") || "");
  if (!signed || Math.abs(Date.now() - Number(signed[1])) > CLOCK_SKEW_MS
      || !(await signedByLaptop(`${kind}\n${signed[1]}\n${body}`, signed[2]))) {
    return { error: plain("Not signed.", 401) };
  }
  try {
    return { body: JSON.parse(body) ?? {} };
  } catch {
    return { error: plain("Bad body.", 400) };
  }
}

/** The same check as the API's: a browser socket from another site can't ride a player's cookie. */
function sameOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== own) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

/** GET /mcweb/socket: the game's gateway WebSocket, passed through to the laptop. */
export async function mcSocket({ request, env }) {
  if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") return plain("WebSocket only.", 426);
  if (!env.DB) return plain("The MC-Web server isn't set up.", 503);
  if (!sameOrigin(request)) return plain("Wrong origin.", 403);
  const now = Date.now();
  // A player-hosted server (hosting.js): the game names it in the address it dials.
  const hosted = HOSTED_HOST.exec((new URL(request.url).searchParams.get("host") || "").toLowerCase());
  if (hosted) return hostedSocket({ request, env, code: hosted[1], auth: await authed({ db: env.DB, env, request, now, cookies: [] }) });
  const [url, seen] = await Promise.all([setting(env.DB, URL_KEY), setting(env.DB, SEEN_KEY)]);
  if (!url || !QUICK_TUNNEL.test(url) || now - Number(seen || 0) > OFFLINE_AFTER_MS) {
    return plain("The MC-Web server is offline.", 503);
  }
  // Only what a WebSocket handshake needs goes to the laptop: never the
  // session cookie. Without a ticket the laptop answers server-list pings but
  // refuses to log anyone in.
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
      env.DB.prepare("INSERT INTO mc_tickets (nonce_hash, name, expires) VALUES (?, ?, ?)").bind(await sha256(nonce), gameName(auth.user), now + TICKET_MS),
    ]);
    headers.set("x-mcweb-ticket", nonce);
  }
  try {
    // Returned untouched, so Cloudflare pipes the two sockets together and
    // this Function does no work per packet.
    return await fetch(`${url}/mcweb/socket`, { headers });
  } catch {
    return plain("The MC-Web server didn't answer.", 502);
  }
}

/** POST /mcweb/redeem {"nonce"}: the laptop trades a ticket for the account name, once. */
export async function mcRedeem({ request, env }) {
  if (!env.DB) return plain("The MC-Web server isn't set up.", 503);
  const { body, error } = await laptopRequest(request, "redeem");
  if (error) return error;
  if (!/^[0-9a-f]{64}$/.test(body.nonce || "")) return plain("Bad ticket.", 400);
  const row = await env.DB.prepare("DELETE FROM mc_tickets WHERE nonce_hash = ? RETURNING name, expires")
    .bind(await sha256(body.nonce)).first();
  if (!row || row.expires < Date.now()) return plain("Unknown or expired ticket.", 404);
  return json({ name: row.name });
}

/**
 * POST /mcweb/advancements {"name", "ids"}: a player's finished advancements
 * on the laptop's server (read from its world folder). They count as
 * Minecraft achievements like the ones from single-player worlds, which the
 * game page reads from this browser's saves.
 */
export async function mcAdvancements({ request, env }) {
  if (!env.DB) return plain("The MC-Web server isn't set up.", 503);
  const { body, error } = await laptopRequest(request, "advancements", 32_768);
  if (error) return error;
  if (!NAME_RE.test(body.name || "") || !Array.isArray(body.ids)) return plain("Bad report.", 400);
  let user = await userByName(env.DB, body.name);
  const byId = !user && /_(d+)$/.exec(body.name); // a renamed account plays as <name>_<id> (gameName)
  if (byId) { const u = await userById(env.DB, byId[1]); if (u && gameName(u) === body.name) user = u; }
  if (!user || user.disabled) return json({ fresh: 0 });
  const ids = body.ids.filter((id) => typeof id === "string" && !id.startsWith("minecraft:recipes/"));
  const out = await unlock({ db: env.DB, user, now: Date.now() }, "minecraft", ids);
  return json({ fresh: out.fresh.length });
}

/**
 * POST /mcweb/end {"open": bool}: whether the End is open on the laptop's
 * world. It stays locked until the owner opens it in-game, so the dragon
 * fight happens with as many people on as possible; the Minecraft pages say
 * which (boot's site.mcEnd). Stored as "locked" or "open:<ms first seen>".
 */
export async function mcEnd({ request, env }) {
  if (!env.DB) return plain("The MC-Web server isn't set up.", 503);
  const { body, error } = await laptopRequest(request, "end");
  if (error) return error;
  if (typeof body.open !== "boolean") return plain("Bad report.", 400);
  const was = await setting(env.DB, END_KEY);
  const value = !body.open ? "locked" : was?.startsWith("open:") ? was : `open:${Date.now()}`;
  if (value !== was) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v, updated, by) VALUES (?, ?, ?, NULL)").bind(END_KEY, value, Date.now()).run();
  }
  return json({ ok: true });
}

/** For boot: {open, since} once the laptop has reported, else null. */
export async function endState(db) {
  return endFrom(await setting(db, END_KEY));
}
/** endState from the stored setting (boot reads it with the other settings). */
export function endFrom(value) {
  if (value === "locked") return { open: false, since: null };
  if (value?.startsWith("open:")) return { open: true, since: Number(value.slice(5)) || null };
  return null;
}

const STATUS_KEY = "mcserver.status";
/** A player count this fresh is reused, so page views don't each ping the laptop. */
const STATUS_FRESH_MS = 30_000;
/** After a failed ping the last good count still shows this long, rather than flickering. */
const STATUS_KEEP_MS = 5 * 60_000;

const varInt = (n) => {
  const out = [];
  n >>>= 0;
  do {
    let byte = n & 0x7f;
    n >>>= 7;
    if (n) byte |= 0x80;
    out.push(byte);
  } while (n);
  return out;
};
/** {value, next} from bytes at i, or null. */
function readVarInt(bytes, i) {
  let value = 0;
  for (let shift = 0; shift < 35; shift += 7) {
    if (i >= bytes.length) return null;
    const byte = bytes[i++];
    value |= (byte & 0x7f) << shift;
    if (!(byte & 0x80)) return { value, next: i };
  }
  return null;
}

/**
 * A server-list ping through the laptop's gateway. With no ticket the bridge
 * answers only the status handshake, one packet body per WebSocket message.
 * Returns {players, max}, or null.
 */
async function pingLaptop(url) {
  const res = await fetch(`${url}/mcweb/socket`, { headers: { upgrade: "websocket" } });
  const ws = res.webSocket;
  if (!ws) return null;
  ws.accept();
  const host = [...new TextEncoder().encode("play.mcweb")];
  // Handshake: id 0, protocol -1 ("just asking"), host, port 25565, next state 1 (status).
  const handshake = new Uint8Array([0, ...varInt(-1), ...varInt(host.length), ...host, 0x63, 0xdd, 1]);
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 4000);
      const done = (out) => { clearTimeout(timer); resolve(out); };
      ws.addEventListener("message", (e) => {
        if (typeof e.data === "string") return; // control frames
        const bytes = new Uint8Array(e.data);
        const id = readVarInt(bytes, 0);
        const length = id?.value === 0 ? readVarInt(bytes, id.next) : null;
        if (!length) return done(null);
        try {
          const players = JSON.parse(new TextDecoder().decode(bytes.subarray(length.next, length.next + length.value)))?.players;
          done(Number.isInteger(players?.online) && Number.isInteger(players?.max) ? { players: players.online, max: players.max } : null);
        } catch {
          done(null);
        }
      });
      ws.addEventListener("close", () => done(null));
      ws.addEventListener("error", () => done(null));
      ws.send(handshake);
      ws.send(new Uint8Array([0])); // status request
    });
  } finally {
    try { ws.close(1000); } catch {}
  }
}

export const mcRoutes = {
  /** {online, players, max} for the Minecraft pages; players is null when the count couldn't be read. */
  async mc_status(c) {
    const rows = (await c.db.prepare("SELECT k, v FROM settings WHERE k IN (?, ?, ?)").bind(URL_KEY, SEEN_KEY, STATUS_KEY).all()).results;
    const set = Object.fromEntries(rows.map((r) => [r.k, r.v]));
    const url = set[URL_KEY];
    if (!url || !QUICK_TUNNEL.test(url) || c.now - Number(set[SEEN_KEY] || 0) > OFFLINE_AFTER_MS) return json({ online: false });
    let last = null;
    try { last = JSON.parse(set[STATUS_KEY] || "null"); } catch {}
    if (last && c.now - last.at < STATUS_FRESH_MS) return json({ online: true, players: last.players, max: last.max });
    const got = await pingLaptop(url).catch(() => null);
    if (got) {
      await c.db.prepare("INSERT OR REPLACE INTO settings (k, v, updated, by) VALUES (?, ?, ?, NULL)")
        .bind(STATUS_KEY, JSON.stringify({ ...got, at: c.now }), c.now).run();
    }
    const shown = got || (last && c.now - last.at < STATUS_KEEP_MS ? last : null);
    return json({ online: true, players: shown?.players ?? null, max: shown?.max ?? null });
  },
};

/** POST /mcweb/register {"url": "<tunnel>"} every minute, or {"url": null} when the laptop shuts down. */
export async function mcRegister({ request, env }) {
  if (!env.DB) return plain("The MC-Web server isn't set up.", 503);
  const { body, error } = await laptopRequest(request, "register");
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
