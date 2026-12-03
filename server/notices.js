// The notification centre (notices table) and Web Push (push_subs). A notice
// is one line with a link into the launcher. A push carries no text: the
// site's service worker (web/push-sw.js) asks `push_latest` for what to show,
// so no message encryption is needed. VAPID keys come from Cloudflare secrets
// (VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT), never from files.
import { fail, int, json, limit, text } from "./util.js";

export const PUSH_KINDS = ["friend", "invite", "dm", "mention", "night"];
const KEEP = 100; // notices kept per player
const AWAY_MS = 120_000;

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

async function vapidHeader(env, endpoint) {
  const pub = unb64u(env.VAPID_PUBLIC);
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)) },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const body = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || "mailto:admin@example.com" })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(body));
  return `vapid t=${body}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}

/** Pushes to every subscription of these accounts (only people who aren't on the site, and who want this kind). */
async function pushTo(env, db, ids, kind) {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE || !ids.length) return;
  const rows = (await db.prepare("SELECT s.endpoint, u.prefs, u.last_seen, u.left_site, u.status FROM push_subs s JOIN users u ON u.id = s.user_id "
    + "WHERE s.user_id IN (SELECT value FROM json_each(?)) LIMIT 100").bind(JSON.stringify(ids)).all()).results;
  const now = Date.now();
  for (const r of rows) {
    if (!r.left_site && now - r.last_seen < AWAY_MS) continue; // (on the site in some tab)
    let prefs = {};
    try { prefs = JSON.parse(r.prefs || "{}"); } catch {}
    if (r.status === "dnd" || String(prefs.pushOff || "").split(",").includes(kind)) continue;
    try {
      const res = await fetch(r.endpoint, { method: "POST", headers: { authorization: await vapidHeader(env, r.endpoint), ttl: "3600", urgency: "normal", "content-length": "0" } });
      if (res.status === 404 || res.status === 410) await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(r.endpoint).run();
    } catch (e) { console.warn("push failed", e?.message || e); }
  }
}

/**
 * Adds a notice for each of `ids` and pushes it. Never fails the request it's
 * part of. An unread notice with the same kind and link is replaced, so a burst
 * of messages stays one line.
 */
export async function addNotice(c, ids, kind, line, link = null) {
  const to = [...new Set(ids)].filter((id) => id && id !== c.user?.id).slice(0, 200);
  if (!to.length) return;
  const run = async () => {
    const list = JSON.stringify(to);
    const body = text(line, 200);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM notices WHERE kind = ? AND read = 0 AND COALESCE(link, '') = ? AND user_id IN (SELECT value FROM json_each(?))").bind(kind, link || "", list),
      c.env.DB.prepare("INSERT INTO notices (user_id, kind, text, link, created) SELECT value, ?, ?, ?, ? FROM json_each(?)").bind(kind, body, link, c.now, list),
      c.env.DB.prepare(`DELETE FROM notices WHERE user_id IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT id FROM notices n WHERE n.user_id = notices.user_id ORDER BY id DESC LIMIT ${KEEP})`).bind(list),
    ]);
    c.notes?.push({ ids: to, event: { t: "notice" } });
    if (PUSH_KINDS.includes(kind)) await pushTo(c.env, c.env.DB, to, kind);
  };
  try { await run(); } catch (e) { console.warn("notice failed", e?.message || e); }
}

export const noticeRoutes = {
  /** The bell: my notices, plus site announcements and updates to games I play, newest first. */
  async notices(c) {
    const { db, user, now } = c;
    const [mine, news, updates] = await db.batch([
      db.prepare("SELECT id, kind, text, link, created, read FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 60").bind(user.id),
      db.prepare("SELECT id, body, link, starts FROM announcements WHERE kind = 'notice' AND starts <= ? AND (ends IS NULL OR ends > ?) ORDER BY starts DESC LIMIT 10").bind(now, now),
      db.prepare("SELECT n.game_id, n.build, n.title, n.released, g.name FROM patch_notes n JOIN games g ON g.id = n.game_id "
        + "JOIN play_stats p ON p.game = n.game_id AND p.user_id = ? WHERE n.released > ? AND n.released <= ? AND g.state = 'live' ORDER BY n.released DESC LIMIT 15").bind(user.id, now - 14 * 86_400_000, now),
    ]);
    return json({
      notices: mine.results.map((r) => ({ id: r.id, kind: r.kind, text: r.text, link: r.link, at: r.created, read: !!r.read })),
      announcements: news.results.map((r) => ({ id: r.id, text: r.body, link: r.link, at: r.starts })),
      updates: updates.results.map((r) => ({ key: `${r.game_id}:${r.build}`, game: r.game_id, text: `${r.name} was updated: ${r.title}`, at: r.released })),
    });
  },
  async notices_read(c, body) {
    if (body.all) await c.db.prepare("UPDATE notices SET read = 1 WHERE user_id = ? AND read = 0").bind(c.user.id).run();
    else await c.db.prepare("UPDATE notices SET read = 1 WHERE user_id = ? AND id = ?").bind(c.user.id, int(body.id)).run();
    return json({ ok: true });
  },
  async notices_clear(c) {
    await c.db.prepare("DELETE FROM notices WHERE user_id = ?").bind(c.user.id).run();
    return json({ ok: true });
  },
  /** What the service worker shows for a push. */
  async push_latest(c) {
    const row = await c.db.prepare("SELECT kind, text, link FROM notices WHERE user_id = ? AND read = 0 ORDER BY id DESC LIMIT 1").bind(c.user.id).first();
    return json({ notice: row || null });
  },
  async push_key(c) {
    const n = await c.db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?").bind(c.user.id).first();
    return json({ key: c.env.VAPID_PRIVATE ? c.env.VAPID_PUBLIC || null : null, subscriptions: n.n });
  },
  async push_subscribe(c, body) {
    const endpoint = String(body.endpoint || "");
    // (only the browser makers' push services, so a subscription can't point the site's server anywhere else)
    let host = "";
    try { const u = new URL(endpoint); if (u.protocol === "https:") host = u.hostname; } catch {}
    if (endpoint.length > 600 || !/(^|\.)(googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/.test(host)) return fail("That isn't a push address.");
    if (!(await limit(c, `pushsub:${c.user.id}`, 20, 86_400_000))) return fail("Too many tries today.", 429);
    await c.db.batch([
      c.db.prepare("INSERT OR REPLACE INTO push_subs (endpoint, user_id, created) VALUES (?, ?, ?)").bind(endpoint, c.user.id, c.now),
      c.db.prepare("DELETE FROM push_subs WHERE user_id = ?1 AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id = ?1 ORDER BY created DESC LIMIT 5)").bind(c.user.id),
    ]);
    return json({ ok: true });
  },
  async push_unsubscribe(c, body) {
    await c.db.prepare("DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?").bind(c.user.id, String(body.endpoint || "")).run();
    return json({ ok: true });
  },
};
