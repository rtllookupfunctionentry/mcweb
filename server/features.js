// Library, social and safety routes from the features round (2026-11-29):
// game fail and browser error reports, players now / top this week / similar /
// collections, block-and-report, profile screenshots, looking for group,
// joining a friend's call, announcements, and backup codes.
import { accountBlock, adminPerms, newSession } from "./auth.js";
import { addNotice } from "./notices.js";
import { P, channelPerms } from "./perms.js";
import { loadServer } from "./servers.js";

import { avatarUrl, fail, int, json, limit, randomKey, sameHex, sha256, text, userByName, HEAD_ADMIN_ID } from "./util.js";

const DAY = 86_400_000;
const GAME_RE = /^[a-z0-9-]{2,32}$/;
export const REPORT_REASONS = ["bullying", "spam", "inappropriate", "cheating", "impersonation", "other"];
const SHOTS_MAX = 50;
const LFG_MS = 30 * 60_000;
const ONLINE_MS = 120_000;
const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// ---- cheap site-wide numbers, kept in this server instance ----
const memo = new Map(); // key -> {at, value}
async function cached(key, ms, load) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = await load();
  memo.set(key, { at: Date.now(), value });
  return value;
}
/** Library games a list may suggest: not hidden, not being fixed. */
const SHOWABLE = "SELECT id FROM games WHERE state = 'live' AND fixing = 0";

const hubAll = async (env) => {
  if (!env.RT) return {};
  const res = await env.RT.get(env.RT.idFromName("hub")).fetch("https://hub/voice/all", { method: "POST", body: "{}" });
  return res.ok ? (await res.json()).rooms || {} : {};
};

/** The message being reported and the five before it in the same chat, as plain text. */
async function reportContext(c, msgId) {
  const m = await c.db.prepare("SELECT * FROM messages WHERE id = ?").bind(msgId).first();
  if (!m) return { error: fail("That message is gone.", 404) };
  // Only a message the reporter can see.
  let where, args;
  if (m.channel_id != null) {
    const ch = await c.db.prepare("SELECT server_id FROM channels WHERE id = ?").bind(m.channel_id).first();
    const ctx = ch && await loadServer(c.db, ch.server_id, false);
    const channel = ctx?.channels.find((x) => x.id === m.channel_id);
    if (!ctx?.memberIds.has(c.user.id) || !(channelPerms(ctx, c.user.id, channel) & P.VIEW_CHANNEL)) return { error: fail("You can't report that.", 403) };
    [where, args] = ["x.channel_id = ?", [m.channel_id]];
  } else if (m.party_id != null) {
    if (!(await c.db.prepare("SELECT 1 FROM party_members WHERE party_id = ? AND user_id = ?").bind(m.party_id, c.user.id).first())) return { error: fail("You can't report that.", 403) };
    [where, args] = ["x.party_id = ?", [m.party_id]];
  } else {
    if (m.from_id !== c.user.id && m.to_id !== c.user.id) return { error: fail("You can't report that.", 403) };
    [where, args] = ["x.party_id IS NULL AND x.channel_id IS NULL AND ((x.from_id = ? AND x.to_id = ?) OR (x.from_id = ? AND x.to_id = ?))", [m.from_id, m.to_id, m.to_id, m.from_id]];
  }
  const rows = (await c.db.prepare(`SELECT x.id, x.body, x.created, x.deleted, u.name FROM messages x JOIN users u ON u.id = x.from_id WHERE ${where} AND x.id <= ? ORDER BY x.id DESC LIMIT 6`)
    .bind(...args, m.id).all()).results.reverse();
  return { message: m, context: rows.map((r) => ({ id: r.id, from: r.name, at: r.created, body: r.deleted ? "(deleted)" : r.body.replace(/^​/, "").slice(0, 600) })) };
}

export const featureRoutes = {
  // ---- A: a game that didn't start ----
  async gamefail(c, body) {
    const game = text(body.game, 32);
    if (!GAME_RE.test(game)) return fail("Unknown game.");
    if (c.user.test_of || !(await limit(c, `gamefail:${c.user.id}`, 20, 3_600_000))) return json({ ok: false });
    // (an error line, not what anyone typed: the pages pass the engine's own message)
    const msg = text(body.msg, 300).replace(/https?:\/\/\S+/g, "(address)").replace(/\b[0-9a-f]{32,}\b/gi, "(id)");
    await c.db.batch([
      c.db.prepare("INSERT INTO game_fails (at, user_id, game, msg, low) VALUES (?, ?, ?, ?, ?)").bind(c.now, c.user.id, game, msg, body.low ? 1 : 0),
      c.db.prepare("DELETE FROM game_fails WHERE at < ?").bind(c.now - 90 * DAY),
    ]);
    return json({ ok: true });
  },
  /** E, A: which kind of device a game was last played on (sent once per play). */
  async game_device(c, body) {
    const game = text(body.game, 32);
    if (GAME_RE.test(game)) await c.db.prepare("UPDATE play_stats SET low = ? WHERE user_id = ? AND game = ?").bind(body.low ? 1 : 0, c.user.id, game).run();
    return json({ ok: true });
  },

  /** A: this account has a game's files loaded in some browser. */
  async game_installed(c, body) {
    const game = text(body.game, 32);
    if (GAME_RE.test(game)) await c.db.prepare("INSERT OR IGNORE INTO installs (user_id, game, at) SELECT ?, id, ? FROM games WHERE id = ?").bind(c.user.id, c.now, game).run();
    return json({ ok: true });
  },

  // ---- U: browser errors, grouped by message and file ----
  async client_errors(c, body) {
    const list = Array.isArray(body.list) ? body.list.slice(0, 6) : [];
    if (!list.length || !(await limit(c, `cerr:${c.user.id}`, 4, 60_000))) return json({ ok: false });
    const clean = (v, max) => String(v ?? "").replace(/https?:\/\/[^/\s]+/g, "").replace(/[?#][^\s:)]*/g, "").replace(/\b[0-9a-f]{24,}\b/gi, "(id)").replace(/["'`][^"'`]{40,}["'`]/g, "\"(text)\"").slice(0, max);
    const steps = [];
    for (const e of list) {
      const message = clean(e?.message, 200).trim();
      if (!message) continue;
      const file = clean(e.file, 120);
      const line = Math.max(0, int(e.line));
      const game = GAME_RE.test(String(e.game || "")) ? e.game : "launcher";
      const device = e.low ? "low-end" : "normal";
      const n = Math.max(1, Math.min(50, int(e.n)));
      const k = (await sha256(`${message}\n${file}\n${line}`)).slice(0, 24);
      steps.push(c.db.prepare("INSERT INTO client_errors (k, message, file, line, n, first, last, games, devices) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8) "
        + "ON CONFLICT (k) DO UPDATE SET n = n + ?5, last = ?6, "
        + "games = CASE WHEN instr(',' || games || ',', ',' || ?7 || ',') > 0 THEN games ELSE games || ',' || ?7 END, "
        + "devices = CASE WHEN instr(',' || devices || ',', ',' || ?8 || ',') > 0 THEN devices ELSE devices || ',' || ?8 END")
        .bind(k, message, file, line, n, c.now, game, device));
    }
    if (steps.length) await c.db.batch([...steps, c.db.prepare("DELETE FROM client_errors WHERE k NOT IN (SELECT k FROM client_errors ORDER BY last DESC LIMIT 500)")]);
    return json({ ok: true });
  },

  // ---- AC, AN: players now and the week's most played ----
  async players_now(c) {
    const counts = await cached("now", 60_000, async () => Object.fromEntries((await c.db.prepare(
      "SELECT game, COUNT(*) AS n FROM users WHERE game IS NOT NULL AND left_site = 0 AND status != 'invisible' AND test_of IS NULL AND last_seen > ? GROUP BY game")
      .bind(Date.now() - ONLINE_MS).all()).results.map((r) => [r.game, r.n])));
    return json({ counts });
  },
  async top_week(c) {
    const games = await cached("week", 3_600_000, async () => (await c.db.prepare(
      `SELECT d.game, SUM(d.ms) AS ms, COUNT(DISTINCT d.user_id) AS players FROM play_daily d JOIN users u ON u.id = d.user_id AND u.test_of IS NULL WHERE d.day >= ? AND d.game IN (${SHOWABLE}) GROUP BY d.game ORDER BY ms DESC LIMIT 12`)
      .bind(new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10)).all()).results);
    return json({ games });
  },
  /** The library's "Most played" sorts: every game's play time by everyone, all time and this week. */
  async game_hours(c) {
    const games = await cached("hours", 3_600_000, async () => {
      const [all, week] = await c.db.batch([
        c.db.prepare(`SELECT p.game, SUM(p.total_ms) AS ms FROM play_stats p JOIN users u ON u.id = p.user_id AND u.test_of IS NULL WHERE p.game IN (${SHOWABLE}) GROUP BY p.game`),
        c.db.prepare(`SELECT d.game, SUM(d.ms) AS ms FROM play_daily d JOIN users u ON u.id = d.user_id AND u.test_of IS NULL WHERE d.day >= ? AND d.game IN (${SHOWABLE}) GROUP BY d.game`)
          .bind(new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10)),
      ]);
      const out = {};
      for (const r of all.results) out[r.game] = { ms: r.ms || 0, week: 0 };
      for (const r of week.results) (out[r.game] ||= { ms: 0, week: 0 }).week = r.ms || 0;
      return out;
    });
    return json({ games });
  },
  /** R: "players of this game also play": games by how many of this one's players have launched them. */
  async also_play(c, body) {
    const game = text(body.game, 32);
    if (!GAME_RE.test(game)) return fail("Unknown game.");
    const games = await cached("also:" + game, 3_600_000, async () => (await c.db.prepare(
      `SELECT p.game, COUNT(*) AS n FROM play_stats p WHERE p.user_id IN (SELECT user_id FROM play_stats WHERE game = ?1 ORDER BY last DESC LIMIT 200) AND p.game != ?1 AND p.game IN (${SHOWABLE}) GROUP BY p.game ORDER BY n DESC LIMIT 12`)
      .bind(game).all()).results.map((r) => r.game));
    return json({ games });
  },
  async collections(c) {
    const rows = (await c.db.prepare("SELECT id, name, tag, games, sort FROM collections WHERE COALESCE(tag, '') != 'chromebook' ORDER BY sort, id").all()).results;
    return json({ collections: rows.map((r) => ({ id: r.id, name: r.name, tag: r.tag || null, games: r.games ? r.games.split(",") : [], sort: r.sort })) });
  },

  // ---- I: reports ----
  async report(c, body) {
    const { db, user, now } = c;
    const reason = REPORT_REASONS.includes(body.reason) ? body.reason : null;
    if (!reason) return fail("Pick a reason.");
    let target = null, msgId = null, context = null;
    if (body.msg != null) {
      const got = await reportContext(c, int(body.msg));
      if (got.error) return got.error;
      target = await db.prepare("SELECT * FROM users WHERE id = ?").bind(got.message.from_id).first();
      msgId = got.message.id;
      context = JSON.stringify(got.context);
    } else target = await userByName(db, body.name);
    if (!target) return fail("No one has that username.", 404);
    if (target.id === user.id) return fail("That's you.");
    if (!(await limit(c, `report:${user.id}`, 10, DAY))) return fail("That's a lot of reports today. Try again tomorrow.", 429);
    await db.prepare("INSERT INTO reports (reporter, target, msg_id, reason, note, context, created) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(user.id, target.id, msgId, reason, text(body.note, 500) || null, context, now).run();
    const admins = (await db.prepare("SELECT user_id FROM admin_grants WHERE perm = 'suspend'").all()).results.map((r) => r.user_id);
    await addNotice(c, [HEAD_ADMIN_ID, ...admins], "report", "New player report", "#/admin/reports");
    return json({ ok: true });
  },

  // ---- L: screenshots on profiles ----
  async shot_share(c, body) {
    const { db, user, now } = c;
    const image = String(body.image || "");
    if (!/^[0-9a-f]{32}$/.test(image)) return fail("That picture is gone.", 404);
    // Only your own pictures.
    if (!(await db.prepare("SELECT 1 FROM images WHERE id = ? AND owner = ?").bind(image, user.id).first())) return fail("You can only share your own pictures.", 403);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM shots WHERE user_id = ?").bind(user.id).first();
    if (n.n >= SHOTS_MAX) return fail(`Your profile holds ${SHOTS_MAX} screenshots. Delete one first.`, 409);
    const game = GAME_RE.test(String(body.game || "")) ? body.game : null;
    await db.prepare("INSERT OR IGNORE INTO shots (user_id, image_id, game, created) VALUES (?, ?, ?, ?)").bind(user.id, image, game, now).run();
    return json({ ok: true });
  },
  async shots(c, body) {
    const { db, user } = c;
    // The same people who may open the profile (social.js profile), and no block between them.
    const row = await db.prepare("SELECT u.id, u.disabled, EXISTS (SELECT 1 FROM friends WHERE a = ?1 AND b = u.id) AS f, "
      + "EXISTS (SELECT 1 FROM server_members x JOIN server_members y ON y.server_id = x.server_id AND y.user_id = u.id WHERE x.user_id = ?1) AS s, "
      + "EXISTS (SELECT 1 FROM blocks WHERE (a = ?1 AND b = u.id) OR (a = u.id AND b = ?1)) AS x FROM users u WHERE u.name = ?2").bind(user.id, String(body.name || "").trim()).first();
    if (!row || row.disabled) return fail("No one has that username.", 404);
    if (row.id !== user.id && (row.x || (!row.f && !row.s))) return json({ shots: [] });
    const rows = (await db.prepare("SELECT id, image_id, game, created FROM shots WHERE user_id = ? ORDER BY id DESC LIMIT ?").bind(row.id, SHOTS_MAX).all()).results;
    return json({ mine: row.id === user.id, shots: rows.map((r) => ({ id: r.id, image: r.image_id, game: r.game, at: r.created })) });
  },
  async shot_delete(c, body) {
    await c.db.prepare("DELETE FROM shots WHERE id = ? AND user_id = ?").bind(int(body.id), c.user.id).run();
    return json({ ok: true });
  },

  // ---- G: looking for group ----
  async lfg_post(c, body) {
    const { db, user, now } = c;
    if (body.stop) {
      await db.prepare("UPDATE users SET lfg = NULL WHERE id = ?").bind(user.id).run();
      return json({ ok: true, post: null });
    }
    // Any game, from anywhere: a post says which game you want players for. A room you host in
    // that game is attached live by lfg_list (so leaving the game page doesn't break the post).
    if (user.status === "invisible") return fail("You're invisible. Change your status to post.", 409);
    const game = String(body.game || user.game || "");
    if (!/^[a-z0-9_-]{1,40}$/.test(game) || !(await db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("Pick a game.", 400);
    if (!(await limit(c, `lfg:${user.id}`, 20, 3_600_000))) return fail("Too many posts. Try again later.", 429);
    const post = { game, note: text(body.note, 80), need: Math.max(1, Math.min(15, int(body.need) || 1)), at: now };
    await db.prepare("UPDATE users SET lfg = ? WHERE id = ?").bind(JSON.stringify(post), user.id).run();
    // Friends hear about it (the "game nights" kind), at most twice an hour per host.
    if (await limit(c, `lfgping:${user.id}`, 2, 3_600_000)) {
      const friends = (await db.prepare("SELECT b FROM friends WHERE a = ?").bind(user.id).all()).results.map((r) => r.b);
      const name = (await db.prepare("SELECT name FROM games WHERE id = ?").bind(post.game).first())?.name || "a game";
      await addNotice(c, friends, "night", `${user.name} is looking for players in ${name}`, "#/social/lfg");
    }
    return json({ ok: true, post });
  },
  /** Players looking for others: gone when they leave the site, remove it, or after 30 minutes.
   *  A room they're hosting in that game comes with its code, so Join goes straight in. */
  async lfg_list(c) {
    const { db, user, now } = c;
    const rows = (await db.prepare("SELECT * FROM users u WHERE lfg IS NOT NULL AND left_site = 0 AND last_seen > ?1 AND status IN ('online', 'away', 'dnd') AND disabled = 0 AND banned = 0 "
      + "AND (suspended_until IS NULL OR suspended_until < ?2) AND NOT EXISTS (SELECT 1 FROM blocks WHERE (a = ?3 AND b = u.id) OR (a = u.id AND b = ?3)) LIMIT 100")
      .bind(now - ONLINE_MS, now, user.id).all()).results;
    const posts = [];
    let mine = null;
    for (const u of rows) {
      let p = null;
      try { p = JSON.parse(u.lfg); } catch {}
      if (!p?.game || now - p.at > LFG_MS) continue;
      const room = u.game === p.game && u.world_code ? u.world_code : null;
      const players = room ? Number(/(\d+) players?\b/.exec(u.activity || "")?.[1]) || null : null;
      const post = { name: u.name, avatar: avatarUrl(u.name, u.avatar), game: p.game, code: room, inGame: u.game === p.game, note: p.note, need: p.need, players, at: p.at };
      if (u.id === user.id) mine = post; else posts.push(post);
    }
    return json({ posts: posts.sort((a, b) => b.at - a.at), mine, hosting: user.world_code && user.game ? { game: user.game } : null, playing: user.game || null });
  },

  // ---- H: the call a friend is in, if I may join it too ----
  async friend_voice(c, body) {
    const { db, user } = c;
    const other = await userByName(db, body.name);
    if (!other || await db.prepare("SELECT 1 FROM blocks WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1)").bind(user.id, other.id).first()) return json({ call: null });
    const rooms = await cached("voice:all", 5000, () => hubAll(c.env));
    for (const [room, members] of Object.entries(rooms)) {
      if (!members.some((m) => m.uid === other.id) || members.some((m) => m.uid === user.id)) continue;
      if (room[0] === "c") {
        const ch = await db.prepare("SELECT server_id, name FROM channels WHERE id = ?").bind(int(room.slice(1))).first();
        const ctx = ch && await loadServer(db, ch.server_id, false);
        const channel = ctx?.channels.find((x) => x.id === int(room.slice(1)));
        if (ctx?.memberIds.has(user.id) && channelPerms(ctx, user.id, channel) & P.CONNECT) return json({ call: { channel: channel.id, server: ch.server_id, label: ch.name, count: members.length } });
      } else if (room[0] === "p") {
        const id = int(room.slice(1));
        if (await db.prepare("SELECT 1 FROM party_members WHERE party_id = ? AND user_id = ?").bind(id, user.id).first()) return json({ call: { party: id, count: members.length } });
      }
    }
    return json({ call: null });
  },

  // ---- S: announcements ----
  async announcements(c) {
    const rows = (await c.db.prepare("SELECT id, body, link FROM announcements WHERE kind = 'notice' AND starts <= ?1 AND (ends IS NULL OR ends > ?1) ORDER BY starts DESC LIMIT 3").bind(c.now).all()).results;
    return json({ list: rows.map((r) => ({ id: r.id, text: r.body, link: r.link })) });
  },

  // ---- J: backup codes ----
  async codes_status(c) {
    const r = await c.db.prepare("SELECT COUNT(*) AS n, SUM(used IS NULL) AS left, MAX(created) AS made FROM backup_codes WHERE user_id = ?").bind(c.user.id).first();
    return json({ total: r.n, left: r.left || 0, made: r.made || null });
  },
  /** Ten new codes (the old ones stop working). Shown this once; only salted hashes are kept. */
  async codes_make(c) {
    if (!(await limit(c, `codes:${c.user.id}`, 5, DAY))) return fail("Too many new sets today.", 429);
    const salt = randomKey().slice(0, 32);
    const codes = Array.from({ length: 10 }, () => {
      const s = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => CODE_ABC[b & 31]).join("");
      return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
    });
    const hashes = await Promise.all(codes.map((code) => sha256(`${salt}:${code.replace(/-/g, "")}`)));
    await c.db.batch([
      c.db.prepare("DELETE FROM backup_codes WHERE user_id = ?").bind(c.user.id),
      ...hashes.map((h) => c.db.prepare("INSERT INTO backup_codes (user_id, salt, hash, created) VALUES (?, ?, ?, ?)").bind(c.user.id, salt, h, c.now)),
    ]);
    return json({ codes });
  },

  /** AF helper: whether this account is an admin (pages ask before showing admin-only buttons). */
  async am_admin(c) {
    const perms = await adminPerms(c.db, c.user);
    return json({ admin: perms === null || perms.length > 0 });
  },
};

/** Signed-out routes. */
export const publicFeatureRoutes = {
  /** J: sign in with a username and one backup code. The code stops working. */
  async codes_login(c, body) {
    const wrong = () => fail("That username and code don't match, or the code was already used.", 401);
    if (!(await limit(c, `bcode-ip:${c.ip || "none"}`, 10, 3_600_000))) return fail("Too many tries from here. Wait an hour.", 429);
    const user = await userByName(c.db, body.name);
    const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!user || code.length !== 12) return wrong();
    if (!(await limit(c, `bcode-user:${user.id}`, 8, 3_600_000))) return fail("Too many tries for that account. Wait an hour.", 429);
    const rows = (await c.db.prepare("SELECT salt, hash FROM backup_codes WHERE user_id = ? AND used IS NULL").bind(user.id).all()).results;
    let hit = null;
    for (const r of rows) if (sameHex(await sha256(`${r.salt}:${code}`), r.hash)) hit = r;
    if (!hit) return wrong();
    const block = accountBlock(user, c.now);
    if (block?.gone) return fail(block.error, 403, block);
    // (claimed first, so one code can't sign in twice)
    const claim = await c.db.prepare("UPDATE backup_codes SET used = ? WHERE user_id = ? AND hash = ? AND used IS NULL").bind(c.now, user.id, hit.hash).run();
    if (!claim.meta?.changes) return wrong();
    await c.db.prepare("UPDATE users SET fail_count = 0 WHERE id = ?").bind(user.id).run();
    c.user = user;
    await newSession(c, user.id);
    return json({ ok: true, left: rows.length - 1 });
  },
};

