// Admin pages from the features round: game health (A), errors (U), reports
// (I), announcements and status incidents (S, AH), player lookup (AF), who's
// online (AG), the weekly digest (AP), collections (AO) and test accounts (AQ).
// Admins still never see messages, except the few a player attached by
// reporting one.
import { adminPerms, cookieKey, lookOf, newSession, sessionCookie } from "./auth.js";
import { addNotice } from "./notices.js";
import { HEAD_ADMIN_ID, audit, avatarUrl, fail, int, json, putSetting, randomKey, setting, sha256, text, userByName } from "./util.js";

const DAY = 86_400_000;
const ONLINE_MS = 120_000;
const TESTS_MAX = 3;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const REAL = "u.test_of IS NULL";

const needs = async (c, ...perms) => {
  const have = await adminPerms(c.db, c.user);
  return have === null || perms.some((p) => have.includes(p)) ? null : fail("You don't have permission to do that.", 403);
};

// ---- AP: the weekly digest ----
async function digestNumbers(db, now) {
  const week = now - 7 * DAY, before = now - 14 * DAY;
  const pair = (sql, a, b) => [db.prepare(sql).bind(...a), db.prepare(sql).bind(...b)];
  const steps = [
    ...pair(`SELECT COUNT(*) AS n FROM users u WHERE ${REAL} AND created >= ? AND created < ?`, [week, now], [before, week]),
    ...pair(`SELECT COUNT(DISTINCT d.user_id) AS n FROM play_daily d JOIN users u ON u.id = d.user_id AND ${REAL} WHERE d.day > ? AND d.day <= ?`, [day(week), day(now)], [day(before), day(week)]),
    ...pair("SELECT COUNT(*) AS n FROM game_fails WHERE at >= ? AND at < ?", [week, now], [before, week]),
    ...pair("SELECT COUNT(*) AS n FROM client_errors WHERE last >= ? AND last < ?", [week, now], [before, week]),
    ...pair("SELECT COUNT(*) AS n FROM reports WHERE created >= ? AND created < ?", [week, now], [before, week]),
    db.prepare(`SELECT d.game, SUM(d.ms) AS ms, COUNT(DISTINCT d.user_id) AS players FROM play_daily d JOIN users u ON u.id = d.user_id AND ${REAL} WHERE d.day > ? GROUP BY d.game ORDER BY ms DESC LIMIT 5`).bind(day(week)),
  ];
  const out = await db.batch(steps);
  const labels = [["newPlayers", "New players"], ["active", "Active players"], ["fails", "Games that failed to start"], ["errors", "Browser errors seen"], ["reports", "New reports"]];
  return {
    rows: labels.map(([id, label], i) => ({ id, label, now: out[i * 2].results[0].n, before: out[i * 2 + 1].results[0].n })),
    games: out[10].results,
  };
}
/** The first admin visit of a week puts the digest in every admin's bell. */
export async function weeklyDigest(c) {
  try {
    const last = Number(await setting(c.db, "digest_sent")) || 0;
    if (c.now - last < 7 * DAY) return;
    await putSetting(c, "digest_sent", c.now);
    const d = await digestNumbers(c.db, c.now);
    const n = Object.fromEntries(d.rows.map((r) => [r.id, r.now]));
    const admins = (await c.db.prepare("SELECT DISTINCT user_id FROM admin_grants").all()).results.map((r) => r.user_id);
    const ids = [HEAD_ADMIN_ID, ...admins];
    const line = `Weekly summary: ${n.active} active, ${n.newPlayers} new, ${n.fails} failed starts, ${n.reports} reports`;
    // (addNotice skips the account asking, so its own line is written here)
    await addNotice(c, ids, "digest", line, "#/admin/digest");
    await c.db.prepare("INSERT INTO notices (user_id, kind, text, link, created) VALUES (?, 'digest', ?, '#/admin/digest', ?)").bind(c.user.id, line, c.now).run();
  } catch (e) { console.warn("digest", e?.message || e); }
}

// ---- AQ: test accounts ----
const HOME = "__Host-lsid-home";
const homeCookie = (key) => key
  ? `${HOME}=${key}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Strict`
  : `${HOME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
function homeKey(request) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === HOME && /^[0-9a-f]{64}$/.test(v || "")) return v;
  }
  return "";
}
/** The admin behind a test account's browser: only the one whose own session cookie is still here. */
async function homeAdmin(c) {
  if (!c.user.test_of) return null;
  const key = homeKey(c.request);
  if (!key) return null;
  const row = await c.db.prepare("SELECT s.user_id FROM sessions s WHERE s.token_hash = ?").bind(await sha256(key)).first();
  return row && row.user_id === c.user.test_of && row.user_id === HEAD_ADMIN_ID ? { key, id: row.user_id } : null;
}
const testList = async (c, owner) => (await c.db.prepare("SELECT id, name, avatar FROM users WHERE test_of = ? ORDER BY id").bind(owner).all()).results
  .map((u) => ({ id: u.id, name: u.name, avatar: avatarUrl(u.name, u.avatar) }));

/** Signed-in routes a test account can use too. */
export const testRoutes = {
  async test_state(c) {
    if (c.user.id === HEAD_ADMIN_ID) return json({ role: "admin", tests: await testList(c, c.user.id) });
    const home = await homeAdmin(c);
    return json(home ? { role: "test", tests: await testList(c, home.id) } : { role: c.user.test_of ? "test" : null, tests: [] });
  },
  async test_switch(c, body) {
    const home = c.user.id === HEAD_ADMIN_ID ? { key: cookieKey(c.request), id: c.user.id, fresh: true } : await homeAdmin(c);
    if (!home || !home.key) return fail("Only the head admin can switch test accounts.", 403);
    if (body.back) {
      if (home.fresh) return json({ ok: true });
      await c.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.tokenHash).run();
      c.cookies.push(sessionCookie(home.key), homeCookie(null));
      return json({ ok: true });
    }
    const t = await c.db.prepare("SELECT id FROM users WHERE id = ? AND test_of = ?").bind(int(body.id), home.id).first();
    if (!t) return fail("No such test account.", 404);
    if (!home.fresh) await c.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.tokenHash).run();
    await newSession(c, t.id);
    c.cookies.push(homeCookie(home.key));
    return json({ ok: true });
  },
};

const routes = {
  // ---- A ----
  async health(c) {
    const deny = await needs(c, "view_usage", "game_registry");
    if (deny) return deny;
    const d7 = day(c.now - 6 * DAY), d30 = day(c.now - 29 * DAY);
    const [games, installs, stats, daily, fails, reasons] = await c.db.batch([
      c.db.prepare("SELECT id, name FROM games ORDER BY sort, name"),
      c.db.prepare(`SELECT i.game, COUNT(*) AS n FROM installs i JOIN users u ON u.id = i.user_id AND ${REAL} GROUP BY i.game`),
      c.db.prepare(`SELECT p.game, SUM(p.launches) AS launches, SUM(p.total_ms) AS ms, SUM(CASE WHEN p.last >= ? AND p.low = 1 THEN 1 ELSE 0 END) AS low, SUM(CASE WHEN p.last >= ? AND p.low = 0 THEN 1 ELSE 0 END) AS normal FROM play_stats p JOIN users u ON u.id = p.user_id AND ${REAL} GROUP BY p.game`).bind(c.now - 30 * DAY, c.now - 30 * DAY),
      c.db.prepare(`SELECT d.game, COUNT(DISTINCT d.user_id) AS p30, COUNT(DISTINCT CASE WHEN d.day >= ? THEN d.user_id END) AS p7 FROM play_daily d JOIN users u ON u.id = d.user_id AND ${REAL} WHERE d.day >= ? GROUP BY d.game`).bind(d7, d30),
      c.db.prepare("SELECT game, COUNT(*) AS n, COUNT(DISTINCT user_id) AS who, SUM(low) AS low FROM game_fails WHERE at >= ? GROUP BY game").bind(c.now - 30 * DAY),
      c.db.prepare("SELECT game, msg, COUNT(*) AS n, MAX(at) AS last FROM game_fails WHERE at >= ? GROUP BY game, msg ORDER BY n DESC LIMIT 60").bind(c.now - 30 * DAY),
    ]);
    const by = (rows) => new Map(rows.results.map((r) => [r.game, r]));
    const I = by(installs), S = by(stats), D = by(daily), F = by(fails);
    return json({
      games: games.results.map((g) => {
        const s = S.get(g.id), dd = D.get(g.id), f = F.get(g.id);
        return {
          id: g.id, name: g.name, installs: I.get(g.id)?.n || 0, launches: s?.launches || 0, p7: dd?.p7 || 0, p30: dd?.p30 || 0,
          avgMs: s?.launches ? Math.round(s.ms / s.launches) : 0, fails: f?.n || 0, failPlayers: f?.who || 0, failLow: f?.low || 0, low: s?.low || 0, normal: s?.normal || 0,
        };
      }),
      reasons: reasons.results,
    });
  },

  // ---- U ----
  async errors(c, body) {
    const deny = await needs(c, "view_usage");
    if (deny) return deny;
    if (body.clear) {
      await c.db.prepare(body.clear === "all" ? "DELETE FROM client_errors" : "DELETE FROM client_errors WHERE k = ?").bind(...(body.clear === "all" ? [] : [String(body.clear)])).run();
    }
    const rows = (await c.db.prepare("SELECT * FROM client_errors ORDER BY last DESC LIMIT 200").all()).results;
    return json({ errors: rows.map((r) => ({ id: r.k, message: r.message, file: r.file, line: r.line, count: r.n, first: r.first, last: r.last, games: r.games.split(",").filter(Boolean), devices: r.devices.split(",").filter(Boolean) })) });
  },

  // ---- I ----
  async reports(c, body) {
    const deny = await needs(c, "suspend");
    if (deny) return deny;
    if (body.id != null && ["open", "dismissed", "actioned"].includes(body.status)) {
      await c.db.prepare("UPDATE reports SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?").bind(body.status, c.user.id, c.now, int(body.id)).run();
      await audit(c, "admin.report", "report", int(body.id), { status: body.status });
    }
    const view = body.view === "done" ? "r.status != 'open'" : "r.status = 'open'";
    const rows = (await c.db.prepare(`SELECT r.*, a.name AS by_name, t.name AS target_name, t.suspended_until, t.banned, (SELECT COUNT(*) FROM reports x WHERE x.target = r.target) AS total FROM reports r LEFT JOIN users a ON a.id = r.reporter LEFT JOIN users t ON t.id = r.target WHERE ${view} ORDER BY r.id DESC LIMIT 100`).all()).results;
    const open = await c.db.prepare("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'").first();
    return json({
      open: open.n,
      reports: rows.map((r) => ({
        id: r.id, reason: r.reason, note: r.note, status: r.status, at: r.created, by: r.by_name || "?", target: r.target_name || "?", targetId: r.target,
        suspendedUntil: r.suspended_until > c.now ? r.suspended_until : null, banned: !!r.banned, total: r.total, context: r.context ? JSON.parse(r.context) : null, msg: r.msg_id,
      })),
    });
  },

  // ---- S / AH ----
  async announcements(c, body) {
    const deny = await needs(c, "banner");
    if (deny) return deny;
    if (body.save) {
      const s = body.save;
      const line = text(s.body, 300).replace(/[\r\n]+/g, " ");
      if (!line) return fail("Write the notice.");
      const kind = s.kind === "incident" ? "incident" : "notice";
      const link = text(s.link, 300);
      if (link && !/^(https:\/\/\S+|#\/\S*)$/.test(link)) return fail("A link starts with https:// or #/.");
      const starts = Number.isSafeInteger(s.starts) && s.starts > 0 ? s.starts : c.now;
      const ends = Number.isSafeInteger(s.ends) && s.ends > 0 ? s.ends : null;
      if (ends && ends <= starts) return fail("It has to end after it starts.");
      if (s.id) await c.db.prepare("UPDATE announcements SET kind = ?, body = ?, link = ?, starts = ?, ends = ? WHERE id = ?").bind(kind, line, link || null, starts, ends, int(s.id)).run();
      else await c.db.prepare("INSERT INTO announcements (kind, body, link, starts, ends, created, by) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(kind, line, link || null, starts, ends, c.now, c.user.id).run();
      await audit(c, "admin.announcement", "announcement", s.id || "new", { kind, text: line });
      c.notes.push({ ids: "all", event: { t: "announce" } });
    }
    if (body.delete) {
      await c.db.prepare("DELETE FROM announcements WHERE id = ?").bind(int(body.delete)).run();
      await audit(c, "admin.announcement_delete", "announcement", int(body.delete));
      c.notes.push({ ids: "all", event: { t: "announce" } });
    }
    const rows = (await c.db.prepare("SELECT * FROM announcements ORDER BY id DESC LIMIT 50").all()).results;
    return json({ list: rows.map((r) => ({ id: r.id, kind: r.kind, body: r.body, link: r.link, starts: r.starts, ends: r.ends })) });
  },

  // ---- AF ----
  async lookup(c, body) {
    const deny = await needs(c, "view_accounts");
    if (deny) return deny;
    const q = text(body.name, 64);
    const u = body.id ? await c.db.prepare("SELECT * FROM users WHERE id = ?").bind(int(body.id)).first() : await userByName(c.db, q);
    if (!u) {
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const rows = (await c.db.prepare("SELECT id, name FROM users WHERE name LIKE ? OR display_name LIKE ? ORDER BY last_seen DESC LIMIT 20").bind(like, like).all()).results;
      return json({ matches: rows });
    }
    const [sessions, play, about, by, blocks, blockedBy, renames, grants, friends, servers] = await c.db.batch([
      c.db.prepare("SELECT created, last_used, agent FROM sessions WHERE user_id = ? ORDER BY last_used DESC LIMIT 30").bind(u.id),
      c.db.prepare("SELECT game, total_ms, launches, last, low FROM play_stats WHERE user_id = ? ORDER BY total_ms DESC").bind(u.id),
      c.db.prepare("SELECT r.reason, r.note, r.status, r.created, a.name FROM reports r LEFT JOIN users a ON a.id = r.reporter WHERE r.target = ? ORDER BY r.id DESC LIMIT 30").bind(u.id),
      c.db.prepare("SELECT r.reason, r.note, r.status, r.created, a.name FROM reports r LEFT JOIN users a ON a.id = r.target WHERE r.reporter = ? ORDER BY r.id DESC LIMIT 30").bind(u.id),
      c.db.prepare("SELECT x.name FROM blocks b JOIN users x ON x.id = b.b WHERE b.a = ? LIMIT 100").bind(u.id),
      c.db.prepare("SELECT COUNT(*) AS n FROM blocks WHERE b = ?").bind(u.id),
      c.db.prepare("SELECT at, action, detail FROM audit WHERE target_type = 'user' AND target_id = ? AND action IN ('admin.rename','admin.suspend','admin.unsuspend','admin.ban','admin.unban','admin.disable','admin.restore','admin.revoke_sessions') ORDER BY id DESC LIMIT 60").bind(String(u.id)),
      c.db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(u.id),
      c.db.prepare("SELECT COUNT(*) AS n FROM friends WHERE a = ?").bind(u.id),
      c.db.prepare("SELECT s.name FROM server_members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ? AND s.general = 0 LIMIT 50").bind(u.id),
    ]);
    const history = renames.results.map((r) => ({ at: r.at, action: r.action, detail: r.detail ? JSON.parse(r.detail) : null }));
    return json({
      user: {
        id: u.id, name: u.name, displayName: u.display_name || null, avatar: avatarUrl(u.name, u.avatar), created: u.created, lastSeen: u.last_seen || null,
        online: !u.left_site && c.now - u.last_seen < ONLINE_MS, game: u.game || null, banned: !!u.banned, disabled: !!u.disabled,
        suspendedUntil: u.suspended_until > c.now ? u.suspended_until : null, reason: u.mod_reason || null, test: !!u.test_of,
        admin: u.id === HEAD_ADMIN_ID ? "head" : grants.results.length ? "admin" : null, friends: friends.results[0].n, look: lookOf(u),
      },
      sessions: sessions.results.map((s) => ({ created: s.created, lastUsed: s.last_used || s.created, agent: s.agent || "Unknown browser" })),
      play: play.results.map((p) => ({ game: p.game, ms: p.total_ms, launches: p.launches, last: p.last, low: p.low })),
      reportsAbout: about.results, reportsBy: by.results,
      blocks: blocks.results.map((r) => r.name), blockedBy: blockedBy.results[0].n,
      history, names: history.filter((h) => h.action === "admin.rename" && h.detail?.from).map((h) => ({ at: h.at, from: h.detail.from, to: h.detail.to })),
      servers: servers.results.map((r) => r.name),
    });
  },

  // ---- AG ----
  async online(c) {
    const deny = await needs(c, "view_accounts");
    if (deny) return deny;
    const rows = (await c.db.prepare("SELECT id, name, game, activity, world_code, status, test_of FROM users WHERE left_site = 0 AND last_seen > ? ORDER BY name COLLATE NOCASE LIMIT 2000").bind(c.now - ONLINE_MS).all()).results;
    const by = new Map();
    const rooms = [];
    for (const u of rows) {
      const g = u.game || "";
      if (!by.has(g)) by.set(g, []);
      by.get(g).push({ name: u.name, activity: u.activity || null, test: !!u.test_of });
      // (the room code itself stays hidden)
      if (u.world_code && u.game) rooms.push({ game: u.game, host: u.name, players: Number(/(\d+) players?\b/.exec(u.activity || "")?.[1]) || null, activity: u.activity || null });
    }
    let calls = [];
    try {
      if (c.env.RT) {
        const res = await c.env.RT.get(c.env.RT.idFromName("hub")).fetch("https://hub/voice/all", { method: "POST", body: "{}" });
        if (res.ok) calls = Object.entries((await res.json()).rooms || {}).map(([room, m]) => ({ kind: room[0] === "c" ? "Server voice channel" : room[0] === "p" ? "Group call" : "Direct call", people: m.map((x) => x.name) }));
      }
    } catch {}
    return json({
      total: rows.length, playing: rows.filter((u) => u.game).length,
      games: [...by.entries()].filter(([g]) => g).map(([game, players]) => ({ game, players })).sort((a, b) => b.players.length - a.players.length),
      idle: by.get("") || [], rooms, calls,
    });
  },

  // ---- AP ----
  async digest(c) {
    const deny = await needs(c, "view_usage");
    if (deny) return deny;
    return json(await digestNumbers(c.db, c.now));
  },

  // ---- AO ----
  async collections(c, body) {
    const deny = await needs(c, "game_registry");
    if (deny) return deny;
    if (body.save) {
      const s = body.save;
      const name = text(s.name, 40);
      if (!name) return fail("Give the collection a name.");
      const tag = /^[a-z0-9-]{1,20}$/.test(String(s.tag || "")) ? s.tag : null;
      const games = (Array.isArray(s.games) ? s.games : []).filter((g) => /^[a-z0-9-]{2,32}$/.test(g)).slice(0, 60).join(",") || null;
      if (!tag && !games) return fail("Pick a tag or some games.");
      if (s.id) await c.db.prepare("UPDATE collections SET name = ?, tag = ?, games = ?, sort = ? WHERE id = ?").bind(name, tag, games, int(s.sort), int(s.id)).run();
      else await c.db.prepare("INSERT INTO collections (name, tag, games, sort) VALUES (?, ?, ?, ?)").bind(name, tag, games, int(s.sort)).run();
    }
    if (body.delete) await c.db.prepare("DELETE FROM collections WHERE id = ?").bind(int(body.delete)).run();
    const rows = (await c.db.prepare("SELECT * FROM collections WHERE COALESCE(tag, '') != 'chromebook' ORDER BY sort, id").all()).results;
    return json({ collections: rows.map((r) => ({ id: r.id, name: r.name, tag: r.tag || null, games: r.games ? r.games.split(",") : [], sort: r.sort })) });
  },

  // ---- AQ ----
  async test_make(c) {
    if (c.user.id !== HEAD_ADMIN_ID) return fail("Only the head admin can make test accounts.", 403);
    const have = await testList(c, c.user.id);
    if (have.length >= TESTS_MAX) return fail(`You can have ${TESTS_MAX} test accounts.`, 409);
    let name = "";
    for (let i = 1; i <= 99 && !name; i++) if (!(await userByName(c.db, `TEST_${i}`))) name = `TEST_${i}`;
    await c.db.prepare("INSERT INTO users (name, token_hash, status, last_seen, created, test_of) VALUES (?, ?, 'online', 0, ?, ?)")
      .bind(name, await sha256(randomKey()), c.now, c.user.id).run();
    const t = await userByName(c.db, name);
    await c.db.batch([
      c.db.prepare("INSERT OR IGNORE INTO server_members (server_id, user_id, joined) SELECT id, ?, ? FROM servers WHERE general = 1").bind(t.id, c.now),
      c.db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(c.user.id, t.id, c.now),
      c.db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(t.id, c.user.id, c.now),
      ...have.flatMap((o) => [c.db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(o.id, t.id, c.now),
        c.db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(t.id, o.id, c.now)]),
    ]);
    await audit(c, "admin.test_account", "user", t.id);
    return json({ tests: await testList(c, c.user.id) });
  },
};

export const adminXRoutes = Object.fromEntries(Object.entries(routes).map(([name, fn]) => [`admin_${name}`, async (c, body) => {
  const perms = await adminPerms(c.db, c.user);
  if (perms !== null && !perms.length) return fail("Not found.", 404);
  return fn(c, body);
}]));
