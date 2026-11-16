// Website administration. The head admin is users.id 1 (never matched by
// name) and holds every permission. Other admins hold only what the head admin
// granted them. Nobody can act on the head admin, and only the head admin can
// act on other admins. Admins never see message contents.
import { RECOVERY_TTL, adminPerms } from "./auth.js";
import { GAME_ID_RE, GAME_PATH_RE, GAME_STATES } from "./games.js";
import { removeTime } from "./times.js";
import { pruneUsage } from "./meter.js";
import { billingDay, playerHours, playerUsage, siteUsage } from "./usage.js";
import {
  DAY, HEAD_ADMIN_ID, NAME_RE, audit, avatarUrl, fail, int, json, putSetting, pwHash, randomKey, setting, sha256, text, userById, userByName,
} from "./util.js";

export const ADMIN_PERMS = {
  view_accounts: "See the account list and account details",
  suspend: "Suspend and unsuspend accounts",
  ban: "Ban and unban accounts",
  revoke_sessions: "Log accounts out everywhere",
  recovery: "Make password recovery codes",
  rename: "Rename accounts",
  disable: "Disable and restore accounts",
  game_access: "Change which games an account can play",
  game_registry: "Add and edit games in the library",
  patch_notes: "Write and edit games' patch notes",
  servers: "See and delete social servers",
  leaderboards: "Take times off game leaderboards",
  banner: "Set the announcement banner everyone sees",
  site_settings: "Change the Downloads link",
  view_audit: "Read the audit log",
  view_usage: "See the site's Cloudflare usage and what's left this month",
  feedback: "Read and answer players' feedback and support requests",
  horizon: "Edit the Horizon Server's Sequel: border tiers, tribute, rewards, buffs and events",
  name_tags: "Make name tags and give them to people (shown by their name on the website)",
};
// The sign-up phrase and admin grants are the head admin's alone.

const isHead = (c) => c.user.id === HEAD_ADMIN_ID;
const needs = (perm) => async (c) => {
  const perms = await adminPerms(c.db, c.user);
  if (perms === null || perms.includes(perm)) return null;
  return fail("You don't have permission to do that.", 403);
};
const headOnly = (c) => (isHead(c) ? null : fail("Only the head admin can do that.", 403));

async function isAdmin(db, id) {
  return id === HEAD_ADMIN_ID || !!(await db.prepare("SELECT 1 FROM admin_grants WHERE user_id = ?").bind(id).first());
}
/** Loads the target account and checks the caller may act on it. */
async function target(c, body) {
  const t = await userById(c.db, body.id);
  if (!t) return { error: fail("No such account.", 404) };
  if (t.id === HEAD_ADMIN_ID) return { error: fail("Nobody can change the head admin's account here.", 403) };
  if (t.id === c.user.id) return { error: fail("Use your own settings for your account.", 403) };
  if (!isHead(c) && await isAdmin(c.db, t.id)) return { error: fail("Only the head admin can act on another admin.", 403) };
  return { t };
}
const kickOut = (c, id) => c.notes.push({ ids: [id], event: { t: "signedout" } });

function accountRow(u, now, admins) {
  return {
    id: u.id, name: u.name, avatar: avatarUrl(u.name, u.avatar), created: u.created, lastSeen: u.last_seen || null,
    online: !u.left_site && now - u.last_seen < 120_000,
    banned: !!u.banned, disabled: !!u.disabled, suspendedUntil: u.suspended_until > now ? u.suspended_until : null,
    reason: u.mod_reason || null, admin: u.id === HEAD_ADMIN_ID ? "head" : admins.has(u.id) ? "admin" : null,
  };
}

const routes = {
  async overview(c) {
    const { db, now } = c;
    // The counts and the caller's permissions at the same time (adminPerms asks nothing of the head admin).
    const [perms, [users, online, servers, sessions]] = await Promise.all([adminPerms(db, c.user), db.batch([
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE disabled = 0"),
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE left_site = 0 AND last_seen > ?").bind(now - 120_000),
      db.prepare("SELECT COUNT(*) AS n FROM servers"),
      db.prepare("SELECT COUNT(*) AS n FROM sessions"),
    ])]);
    return json({
      head: isHead(c), perms: perms === null ? Object.keys(ADMIN_PERMS) : perms, permInfo: ADMIN_PERMS,
      counts: { users: users.results[0].n, online: online.results[0].n, servers: servers.results[0].n, sessions: sessions.results[0].n },
    });
  },

  async users(c, body) {
    const deny = await needs("view_accounts")(c);
    if (deny) return deny;
    const q = text(body.q, 16).replace(/[%_]/g, "");
    const rows = (await c.db.prepare("SELECT * FROM users WHERE name LIKE ? ORDER BY id LIMIT 200").bind(`%${q}%`).all()).results;
    const admins = new Set((await c.db.prepare("SELECT DISTINCT user_id FROM admin_grants").all()).results.map((r) => r.user_id));
    return json({ users: rows.map((u) => accountRow(u, c.now, admins)) });
  },

  async user(c, body) {
    const deny = await needs("view_accounts")(c);
    if (deny) return deny;
    const { db } = c;
    const u = await userById(db, body.id);
    if (!u) return fail("No such account.", 404);
    const [sessions, access, grants, owned, joined, friends] = await db.batch([
      db.prepare("SELECT created, last_used, agent FROM sessions WHERE user_id = ? ORDER BY last_used DESC").bind(u.id),
      db.prepare("SELECT game_id, allowed FROM game_access WHERE user_id = ?").bind(u.id),
      db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(u.id),
      db.prepare("SELECT id, name FROM servers WHERE owner = ?").bind(u.id),
      db.prepare("SELECT COUNT(*) AS n FROM server_members WHERE user_id = ?").bind(u.id),
      db.prepare("SELECT COUNT(*) AS n FROM friends WHERE a = ?").bind(u.id),
    ]);
    const admins = new Set(grants.results.length ? [u.id] : []);
    return json({
      user: accountRow(u, c.now, admins),
      sessions: sessions.results.map((s) => ({ created: s.created, lastUsed: s.last_used || s.created, agent: s.agent || "Unknown browser" })),
      access: Object.fromEntries(access.results.map((r) => [r.game_id, !!r.allowed])),
      grants: u.id === HEAD_ADMIN_ID ? Object.keys(ADMIN_PERMS) : grants.results.map((r) => r.perm),
      servers: { owned: owned.results, joined: joined.results[0].n },
      friends: friends.results[0].n,
    });
  },

  async suspend(c, body) {
    const deny = await needs("suspend")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const days = Number(body.days);
    const until = body.lift ? null : Number.isFinite(days) && days > 0 && days <= 365 ? c.now + Math.round(days * DAY) : -1;
    if (until === -1) return fail("Pick a length from 1 to 365 days.");
    await c.db.prepare("UPDATE users SET suspended_until = ?, mod_reason = ? WHERE id = ?").bind(until, until ? text(body.reason, 200) || null : null, t.id).run();
    if (until) kickOut(c, t.id);
    await audit(c, until ? "admin.suspend" : "admin.unsuspend", "user", t.id, until ? { until, reason: text(body.reason, 200) } : null);
    return json({ ok: true });
  },

  async ban(c, body) {
    const deny = await needs("ban")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const ban = body.ban !== false;
    const steps = [c.db.prepare("UPDATE users SET banned = ?, mod_reason = ? WHERE id = ?").bind(ban ? 1 : 0, ban ? text(body.reason, 200) || null : null, t.id)];
    if (ban) steps.push(c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id));
    await c.db.batch(steps);
    if (ban) kickOut(c, t.id);
    await audit(c, ban ? "admin.ban" : "admin.unban", "user", t.id, ban ? { reason: text(body.reason, 200) } : null);
    return json({ ok: true });
  },

  async revoke(c, body) {
    const deny = await needs("revoke_sessions")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const res = await c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id).run();
    kickOut(c, t.id);
    await audit(c, "admin.revoke_sessions", "user", t.id, { count: res.meta?.changes || 0 });
    return json({ ok: true });
  },

  async recovery(c, body) {
    const deny = await needs("recovery")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    // 20 characters from a 32-letter alphabet without look-alikes: 100 bits.
    const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    const token = [...bytes].map((b) => ABC[b & 31]).join("");
    await c.db.batch([
      c.db.prepare("UPDATE recovery SET used = ? WHERE user_id = ? AND used IS NULL").bind(c.now, t.id),
      c.db.prepare("INSERT INTO recovery (token_hash, user_id, created, expires, by) VALUES (?, ?, ?, ?, ?)")
        .bind(await sha256(token), t.id, c.now, c.now + RECOVERY_TTL, c.user.id),
    ]);
    await audit(c, "admin.recovery_code", "user", t.id);
    return json({ code: token.match(/.{4}/g).join("-"), expires: c.now + RECOVERY_TTL });
  },

  async rename(c, body) {
    const deny = await needs("rename")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    // Any characters, any length (the user, 2026-11-15); only empty is refused.
    const name = String(body.name ?? "").trim();
    if (!name) return fail("Type a name.");
    const clash = await userByName(c.db, name);
    if (clash && clash.id !== t.id) return fail("That username is taken.", 409);
    await c.db.batch([
      c.db.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, t.id),
      c.db.prepare("UPDATE played SET host = ? WHERE host = ?").bind(name, t.name),
      c.db.prepare("UPDATE users SET playing_with = ? WHERE playing_with = ?").bind(name, t.name),
    ]);
    kickOut(c, t.id);
    await audit(c, "admin.rename", "user", t.id, { from: t.name, to: name });
    return json({ ok: true });
  },

  async disable(c, body) {
    const deny = await needs("disable")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const off = body.disabled !== false;
    const steps = [c.db.prepare("UPDATE users SET disabled = ? WHERE id = ?").bind(off ? 1 : 0, t.id)];
    if (off) steps.push(c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id));
    await c.db.batch(steps);
    if (off) kickOut(c, t.id);
    await audit(c, off ? "admin.disable" : "admin.restore", "user", t.id);
    return json({ ok: true });
  },

  async game_access(c, body) {
    const deny = await needs("game_access")(c);
    if (deny) return deny;
    const t = await userById(c.db, body.id);
    if (!t) return fail("No such account.", 404);
    if (t.id !== c.user.id && t.id === HEAD_ADMIN_ID) return fail("Nobody can change the head admin's account here.", 403);
    if (!isHead(c) && t.id !== c.user.id && await isAdmin(c.db, t.id)) return fail("Only the head admin can act on another admin.", 403);
    const game = String(body.game || "");
    if (!(await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("No such game.", 404);
    if (body.allowed === null) await c.db.prepare("DELETE FROM game_access WHERE user_id = ? AND game_id = ?").bind(t.id, game).run();
    else await c.db.prepare("INSERT OR REPLACE INTO game_access (user_id, game_id, allowed) VALUES (?, ?, ?)").bind(t.id, game, body.allowed ? 1 : 0).run();
    await audit(c, "admin.game_access", "user", t.id, { game, allowed: body.allowed ?? "default" });
    return json({ ok: true });
  },

  async games(c) {
    const deny = await needs("game_registry")(c);
    if (deny) return deny;
    return json({ games: (await c.db.prepare("SELECT * FROM games ORDER BY sort, name").all()).results });
  },

  async game_save(c, body) {
    const deny = await needs("game_registry")(c);
    if (deny) return deny;
    const id = String(body.id || "");
    if (!GAME_ID_RE.test(id)) return fail("Game ids are 2-32 lowercase letters, numbers or dashes.");
    const name = text(body.name, 40);
    if (!name) return fail("Give the game a name.");
    const state = GAME_STATES.has(body.state) ? body.state : "soon";
    const path = body.path ? String(body.path) : null;
    if (path && !GAME_PATH_RE.test(path)) return fail("The launch path must look like /games/name/.");
    if (state === "live" && !path) return fail("A live game needs a launch path.");
    // An art id (the game's pictures, e.g. "plague") or a plain colour.
    const art = /^([a-z0-9-]{2,32}|#[0-9a-f]{6})$/.test(String(body.art || "")) ? body.art : null;
    // A short label beside the name ("Testing", "New"...); empty = none.
    const tag = text(body.tag, 20) || null;
    // A rebuild: the game's code was written again for the browser.
    const rebuild = body.rebuild === true ? 1 : 0;
    // When a coming-soon game goes live by itself (ms); none = an admin sets it live.
    const unlocks = state === "soon" && Number.isSafeInteger(body.unlocks) && body.unlocks > 0 ? body.unlocks : null;
    if (unlocks && !path) return fail("A game that unlocks by itself needs a launch path.");
    const existing = await c.db.prepare("SELECT created FROM games WHERE id = ?").bind(id).first();
    await c.db.prepare("INSERT OR REPLACE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag, rebuild, unlocks) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, name, text(body.tagline, 120), path, art, state, body.openToAll === false ? 0 : 1, int(body.sort), existing?.created || c.now, tag, rebuild, unlocks).run();
    await audit(c, existing ? "admin.game_edit" : "admin.game_add", "game", id, { name, state, path, tag, rebuild, unlocks });
    return routes.games(c);
  },

  async game_delete(c, body) {
    const deny = await needs("game_registry")(c);
    if (deny) return deny;
    const id = String(body.id || "");
    await c.db.batch([
      c.db.prepare("DELETE FROM games WHERE id = ?").bind(id),
      c.db.prepare("DELETE FROM game_access WHERE game_id = ?").bind(id),
    ]);
    await audit(c, "admin.game_delete", "game", id);
    return routes.games(c);
  },

  async servers(c) {
    const deny = await needs("servers")(c);
    if (deny) return deny;
    const rows = (await c.db.prepare(
      "SELECT s.id, s.name, s.created, s.general, u.name AS owner, (SELECT COUNT(*) FROM server_members m WHERE m.server_id = s.id) AS members FROM servers s LEFT JOIN users u ON u.id = s.owner ORDER BY s.id",
    ).all()).results;
    return json({ servers: rows });
  },

  async server_delete(c, body) {
    const deny = await needs("servers")(c);
    if (deny) return deny;
    const s = await c.db.prepare("SELECT * FROM servers WHERE id = ?").bind(int(body.id)).first();
    if (!s) return fail("No such server.", 404);
    if (s.general) return fail("The General Server can't be deleted.", 403);
    const members = (await c.db.prepare("SELECT user_id FROM server_members WHERE server_id = ?").bind(s.id).all()).results.map((r) => r.user_id);
    await deleteServer(c.db, s.id);
    c.notes.push({ ids: members, event: { t: "sync" } });
    await audit(c, "admin.server_delete", "server", s.id, { name: s.name, members: members.length });
    return json({ ok: true });
  },

  async settings(c) {
    const perms = await adminPerms(c.db, c.user);
    if (perms !== null && !perms.includes("site_settings") && !perms.includes("banner")) return fail("You don't have permission to do that.", 403);
    const [banner, downloads, update, phrase, perGame, klipy, giphy] = await Promise.all([setting(c.db, "banner"), setting(c.db, "downloads_url"), setting(c.db, "update_url"), setting(c.db, "signup_phrase"),
      c.db.prepare("SELECT k, v FROM settings WHERE k LIKE 'banner:%'").all(), setting(c.db, "gif_klipy"), setting(c.db, "gif_giphy")]);
    const gameBanners = Object.fromEntries(perGame.results.map((r) => [r.k.slice(7), r.v]));
    return json({ banner: banner || "", gameBanners, downloads: downloads || "", update: update || "", phraseSet: !!phrase, gifKeys: { klipy: klipy || "", giphy: giphy || "" } });
  },

  async settings_save(c, body) {
    // Both links go to the site's own Google Drive files.
    const DRIVE = /^https:\/\/drive\.google\.com\/[A-Za-z0-9_\-./?=&%#]+$/;
    if ("downloads" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      const url = text(body.downloads, 500);
      if (url && !DRIVE.test(url)) return fail("The Downloads link must be a https://drive.google.com/ address.");
      await putSetting(c, "downloads_url", url || null);
      await audit(c, "admin.downloads_url", "setting", "downloads_url", { url: url || null });
    }
    // Where "Update Needed" sends players for a new game file.
    if ("update" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      const url = text(body.update, 500);
      if (url && !DRIVE.test(url)) return fail("The Update link must be a https://drive.google.com/ address.");
      await putSetting(c, "update_url", url || null);
      await audit(c, "admin.update_url", "setting", "update_url", { url: url || null });
    }
    // The chat's GIF search keys (web/social/gifs.js). Players' browsers call
    // KLIPY and GIPHY with them directly, as both require, so they aren't secret.
    if ("gifKeys" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      for (const name of ["klipy", "giphy"]) {
        if (!(name in (body.gifKeys || {}))) continue;
        const key = String(body.gifKeys[name] || "").trim();
        if (key && !/^[A-Za-z0-9_.-]{8,200}$/.test(key)) return fail(`That doesn't look like a ${name === "klipy" ? "KLIPY" : "GIPHY"} API key.`);
        await putSetting(c, `gif_${name}`, key || null);
        await audit(c, "admin.gif_key", "setting", `gif_${name}`, { set: !!key });
      }
      c.notes.push({ ids: "all", event: { t: "site" } });
    }
    if ("banner" in body) {
      const deny = await needs("banner")(c);
      if (deny) return deny;
      const banner = text(body.banner, 300).replace(/[\r\n]+/g, " ");
      await putSetting(c, "banner", banner || null);
      await audit(c, "admin.banner", "setting", "banner", { text: banner || null });
      c.notes.push({ ids: "all", event: { t: "site" } });
    }
    // A game's own banner: on that game's page it shows instead of the main one.
    if ("gameBanner" in body) {
      const deny = await needs("banner")(c);
      if (deny) return deny;
      const game = text(body.gameBanner?.game, 40);
      if (!game || !(await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("That game doesn't exist.");
      const banner = text(body.gameBanner?.text, 300).replace(/[\r\n]+/g, " ");
      await putSetting(c, `banner:${game}`, banner || null);
      await audit(c, "admin.game_banner", "game", game, { text: banner || null });
      c.notes.push({ ids: "all", event: { t: "site" } });
    }
    if ("phrase" in body) {
      const deny = headOnly(c);
      if (deny) return deny;
      const phrase = String(body.phrase || "").trim().toLowerCase();
      if (phrase && (phrase.length < 6 || phrase.length > 100)) return fail("The secret phrase needs 6 to 100 characters.");
      const salt = randomKey().slice(0, 32);
      await putSetting(c, "signup_phrase", phrase ? `${salt}:${await pwHash(phrase, salt)}` : null);
      await audit(c, phrase ? "admin.signup_phrase_set" : "admin.signup_closed", "setting", "signup_phrase");
    }
    return routes.settings(c);
  },

  async admins(c) {
    const deny = headOnly(c);
    if (deny) return deny;
    const rows = (await c.db.prepare("SELECT g.user_id, g.perm, u.name FROM admin_grants g JOIN users u ON u.id = g.user_id ORDER BY u.name").all()).results;
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.user_id)) by.set(r.user_id, { id: r.user_id, name: r.name, perms: [] });
      by.get(r.user_id).perms.push(r.perm);
    }
    return json({ admins: [...by.values()], permInfo: ADMIN_PERMS });
  },

  async grants(c, body) {
    const deny = headOnly(c);
    if (deny) return deny;
    const t = await userById(c.db, body.id);
    if (!t) return fail("No such account.", 404);
    if (t.id === HEAD_ADMIN_ID) return fail("The head admin already has everything.", 400);
    if (t.banned || t.disabled) return fail("Banned or disabled accounts can't be admins.");
    const perms = [...new Set((Array.isArray(body.perms) ? body.perms : []).filter((p) => Object.hasOwn(ADMIN_PERMS, p)))];
    const before = (await c.db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(t.id).all()).results.map((r) => r.perm);
    await c.db.batch([
      c.db.prepare("DELETE FROM admin_grants WHERE user_id = ?").bind(t.id),
      ...perms.map((p) => c.db.prepare("INSERT INTO admin_grants (user_id, perm, granted_by, created) VALUES (?, ?, ?, ?)").bind(t.id, p, c.user.id, c.now)),
    ]);
    c.notes.push({ ids: [t.id], event: { t: "boot" } });
    await audit(c, "admin.grants", "user", t.id, { before, after: perms });
    return routes.admins(c);
  },

  async times_remove(c, body) {
    const deny = await needs("leaderboards")(c);
    return deny || removeTime(c, body);
  },

  // body.billingDay (head admin): the day of the month the Workers Paid plan renews
  async usage(c, body) {
    const deny = await needs("view_usage")(c);
    if (deny) return deny;
    if (!c.env.RT) return fail("The hub isn't set up on this site.", 503);
    if ("billingDay" in body) {
      if (!isHead(c)) return fail("Only the head admin can do that.", 403);
      const day = int(body.billingDay);
      if (day < 1 || day > 28) return fail("Pick a day from 1 to 28.");
      if (day !== await billingDay(c.db)) {
        await putSetting(c, "billing_day", day);
        await audit(c, "admin.billing_day", "setting", "billing_day", { day });
      }
    }
    // (the player list doesn't need Cloudflare's numbers, so it shows even when they fail)
    await pruneUsage(c.db, c.now);
    const [out, players, hours] = await Promise.all([siteUsage(c, !!body.refresh), playerUsage(c), playerHours(c)]);
    return json(out.error ? { cfError: out.error, players, hours } : { ...out, players, hours });
  },

  async audit(c, body) {
    const deny = await needs("view_audit")(c);
    if (deny) return deny;
    const before = int(body.before) || Number.MAX_SAFE_INTEGER;
    const rows = (await c.db.prepare(
      "SELECT a.*, u.name AS actor_name FROM audit a LEFT JOIN users u ON u.id = a.actor WHERE a.id < ? ORDER BY a.id DESC LIMIT 100",
    ).bind(before).all()).results;
    const ids = [...new Set(rows.filter((r) => r.target_type === "user").map((r) => Number(r.target_id)))];
    const names = ids.length ? Object.fromEntries((await c.db.prepare("SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(ids)).all()).results.map((r) => [r.id, r.name])) : {};
    return json({
      entries: rows.map((r) => ({
        id: r.id, at: r.at, actor: r.actor_name || (r.actor ? `#${r.actor}` : "—"), action: r.action,
        target: r.target_type === "user" ? names[Number(r.target_id)] || `#${r.target_id}` : r.target_id ? `${r.target_type} ${r.target_id}` : "",
        detail: r.detail ? JSON.parse(r.detail) : null,
      })),
    });
  },
};

export async function deleteServer(db, id) {
  await db.batch([
    db.prepare("DELETE FROM reactions WHERE msg_id IN (SELECT id FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?))").bind(id),
    db.prepare("DELETE FROM mentions WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM channel_reads WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM overwrites WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM channels WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM member_roles WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM roles WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_members WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_bans WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_invites WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_audit WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM servers WHERE id = ?").bind(id),
  ]);
}

/** Admin routes are reachable only by accounts with at least one grant. */
export const adminRoutes = Object.fromEntries(Object.entries(routes).map(([name, fn]) => [`admin_${name}`, async (c, body) => {
  const perms = await adminPerms(c.db, c.user);
  if (perms !== null && !perms.length) return fail("Not found.", 404);
  return fn(c, body);
}]));
