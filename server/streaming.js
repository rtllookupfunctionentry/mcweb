import { accountBlock } from "./auth.js";
import { fail, json, limit, putSetting, setting, userById, userByName } from "./util.js";

const grantKey = (owner, viewer) => `streaming:${owner}:${viewer}`;
const liveKey = (owner) => `stream-live:${owner}`;
const connId = /^[a-f0-9]{18}$/;
const requestId = /^[a-f0-9]{32}$/;
const modes = new Set(["private", "invited", "friends", "public"]);
const leaseMs = 75_000;
const grantRole = (role) => role === "control" ? "control" : role === "watch" || role === "1" ? "watch" : null;
const accessRole = (sameAccount, mode, grant, friend = false) => sameAccount ? "control" :
  mode === "private" || (mode === "friends" && !friend) ? null :
    grantRole(grant) || (mode === "public" || mode === "friends" ? "watch" : null);

export function streamingAccess() {
  return { allowed: true, owner: true, role: "control" };
}

async function viewers(c) {
  const prefix = grantKey(c.user.id, "");
  const { results } = await c.db.prepare(
    "SELECT users.*, settings.v AS stream_role FROM settings JOIN users ON users.id = CAST(substr(settings.k, ?) AS INTEGER) " +
    "WHERE settings.k GLOB ? AND settings.v IN ('1', 'watch', 'control') ORDER BY users.name"
  ).bind(prefix.length + 1, prefix + "*").all();
  return results.map((u) => ({ id: u.id, name: u.name, active: !accountBlock(u, c.now), role: grantRole(u.stream_role) }));
}

async function liveOf(c, userId) {
  const row = await c.db.prepare("SELECT v FROM settings WHERE k = ? AND updated > ?")
    .bind(liveKey(userId), c.now - leaseMs).first();
  return row ? JSON.parse(row.v) : null;
}

async function roleOf(c, owner, viewer, mode) {
  if (owner === viewer || mode === "private") return accessRole(owner === viewer, mode);
  const friend = mode === "friends" && !!(await c.db.prepare("SELECT 1 FROM friends WHERE a = ? AND b = ?").bind(owner, viewer).first());
  const grant = owner !== viewer && mode !== "private" ? await setting(c.db, grantKey(owner, viewer)) : null;
  return accessRole(false, mode, grant, friend);
}

export const streamingRoutes = {
  async streaming_status(c, body) {
    const owner = body.owner ? await userById(c.db, body.owner) : null;
    const live = owner && !accountBlock(owner, c.now) ? await liveOf(c, owner.id) : null;
    const role = live ? await roleOf(c, owner.id, c.user.id, live.mode) : null;
    const friends = body.friends === true
      ? (await c.db.prepare("SELECT b FROM friends WHERE a = ?").bind(c.user.id).all()).results.map((row) => row.b)
      : [];
    return json({ viewers: await viewers(c), friends, watch: role ? { conn: live.conn, role } : null });
  },

  async streaming_directory(c) {
    const { results } = await c.db.prepare(
      "SELECT u.*, s.v AS live, g.v AS grant, f.b IS NOT NULL AS friend FROM settings s " +
      "JOIN users u ON u.id = CAST(substr(s.k, 13) AS INTEGER) " +
      "LEFT JOIN settings g ON g.k = 'streaming:' || u.id || ':' || ? " +
      "LEFT JOIN friends f ON f.a = u.id AND f.b = ? " +
      "WHERE s.k GLOB 'stream-live:*' AND s.updated > ? AND " +
      "(u.id = ? OR json_extract(s.v, '$.mode') = 'public' OR (json_extract(s.v, '$.mode') = 'friends' AND f.b IS NOT NULL) OR " +
      "(json_extract(s.v, '$.mode') = 'invited' AND g.v IN ('1', 'watch', 'control'))) " +
      "ORDER BY (u.id = ?) DESC, (g.v IS NOT NULL) DESC, u.name LIMIT 100"
    ).bind(String(c.user.id), c.user.id, c.now - leaseMs, c.user.id, c.user.id).all();
    return json({ streams: results.filter((u) => !accountBlock(u, c.now)).map((u) => {
      const { mode } = JSON.parse(u.live);
      return { id: u.id, name: u.name, own: u.id === c.user.id, mode, role: accessRole(u.id === c.user.id, mode, u.grant, !!u.friend) };
    }) });
  },

  async streaming_live(c, body) {
    const { conn, session, mode, start } = body;
    if (!connId.test(conn) || !requestId.test(session) || !modes.has(mode)) return fail("Invalid broadcast session.");
    const value = JSON.stringify({ conn, session, mode });
    // Going live again takes over this account's earlier session (a closed or restarted
    // app can't always say it stopped); that one stops at its next lease refresh.
    const result = start === true
      ? await c.db.prepare(
        "INSERT INTO settings (k, v, updated, by) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE " +
        "SET v = excluded.v, updated = excluded.updated"
      ).bind(liveKey(c.user.id), value, c.now, c.user.id).run()
      : await c.db.prepare(
        "UPDATE settings SET v = ?, updated = ? WHERE k = ? AND json_extract(v, '$.session') = ? AND json_extract(v, '$.conn') = ?"
      ).bind(value, c.now, liveKey(c.user.id), session, conn).run();
    if (!result.meta?.changes) return fail("This account already has a live stream, or this session ended.", 409);
    return json({ ok: true });
  },

  async streaming_stop(c, body) {
    if (!requestId.test(body.session)) return fail("Invalid broadcast session.");
    await c.db.prepare("DELETE FROM settings WHERE k = ? AND json_extract(v, '$.session') = ?")
      .bind(liveKey(c.user.id), body.session).run();
    return json({ ok: true });
  },

  async streaming_grant(c, body) {
    const role = body.role;
    if (role !== null && role !== "watch" && role !== "control") return fail("Choose Watch or Control access.");
    const viewer = await userByName(c.db, String(body.name || "").slice(0, 32));
    if (!viewer || viewer.id === c.user.id) return fail("Enter another launcher username.", 404);
    if (role && accountBlock(viewer, c.now)) return fail("That account is unavailable.", 403);
    await putSetting(c, grantKey(c.user.id, viewer.id), role);
    c.notes.push({ ids: [viewer.id], event: { t: "stream_access", owner: c.user.id } });
    c.notes.push({ ids: [c.user.id], event: { t: "stream_grants_changed", viewer: viewer.id } });
    return json({ viewers: await viewers(c) });
  },

  async streaming_signal(c, body) {
    if (!c.env.RT) return fail("Streaming signaling is unavailable.", 503);
    const { kind, conn, toConn, id, sdp } = body;
    if (!connId.test(conn) || !requestId.test(id)) return fail("Invalid streaming connection.");
    const fromHost = kind === "offer" || kind === "ended";
    if (!fromHost && !["ready", "answer", "leave"].includes(kind)) return fail("Invalid streaming signal.");
    if (kind !== "ready" && (!connId.test(toConn) || toConn === conn)) return fail("Invalid streaming recipient.");
    if ((kind === "offer" || kind === "answer") && (typeof sdp !== "string" || sdp.length > 48_000 || !sdp.startsWith("v=0"))) {
      return fail("Invalid streaming description.");
    }
    const owner = fromHost ? c.user : await userById(c.db, body.owner);
    if (!owner || accountBlock(owner, c.now)) return fail("Stream unavailable.", 404);
    const live = await liveOf(c, owner.id);
    if (!live || (fromHost ? live.conn !== conn : kind === "ready" ? live.conn === conn : live.conn !== toConn)) {
      return fail("Stream unavailable.", 404);
    }
    const viewer = fromHost ? await userById(c.db, body.to) : c.user;
    if (!viewer || accountBlock(viewer, c.now)) return fail("Stream unavailable.", 404);
    const role = await roleOf(c, owner.id, viewer.id, live.mode);
    if (!role && kind !== "ended" && kind !== "leave") return fail("Stream unavailable.", 404);
    if (!(await limit(c, "streaming:" + c.user.id, 90, 60_000))) return fail("Too many streaming requests. Try again in a minute.", 429);
    c.notes.push({ ids: [fromHost ? viewer.id : owner.id], event: {
      t: "stream_signal", kind, conn, toConn: kind === "ready" ? live.conn : toConn, id,
      from: c.user.id, name: c.user.name, owner: owner.id, role, sdp: kind === "offer" || kind === "answer" ? sdp : null,
    } });
    return json({ ok: true });
  },
};
