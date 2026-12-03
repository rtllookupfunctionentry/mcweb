// Discord-style servers: channels (text, voice, categories), roles with a
// position hierarchy, per-channel permission overwrites, direct invites to
// friends, kicks and bans, nicknames, pins and a per-server audit log.
import { deleteServer } from "./admin.js";
import { addNotice } from "./notices.js";
import { ALL, DEFAULT_EVERYONE, P, SERVER_ONLY, basePerms, channelPerms, topOf } from "./perms.js";
import { fail, findMentions, int, json, limit, text, userByName } from "./util.js";

// A member with a block between them and the viewer: shown without their custom status (as social.js unnoted).
const unnoted = (p) => (p.note ? { ...p, note: null, noteUntil: null } : p);

const MAX_OWNED = 1;
const MAX_MEMBERS = 200;
const MAX_CHANNELS = 60;
const MAX_ROLES = 30;
const NAME_MAX = 32;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const ICON_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_ICON = 120_000;
const KINDS = new Set(["text", "voice", "category"]);

const channelName = (kind, raw) => {
  const name = text(raw, NAME_MAX);
  return kind === "text" ? name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "") : name;
};

/** Loads a server and everything permission maths needs. `full` adds members. */
export async function loadServer(db, id, full = true, onlyUser = null) {
  const sid = int(id);
  const steps = [
    db.prepare("SELECT * FROM servers WHERE id = ?").bind(sid),
    db.prepare("SELECT * FROM roles WHERE server_id = ? ORDER BY position DESC").bind(sid),
    db.prepare("SELECT * FROM channels WHERE server_id = ? ORDER BY position, id").bind(sid),
    db.prepare("SELECT o.* FROM overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id = ?").bind(sid),
    onlyUser != null
      ? db.prepare("SELECT user_id, role_id FROM member_roles WHERE server_id = ? AND user_id = ?").bind(sid, onlyUser)
      : db.prepare("SELECT user_id, role_id FROM member_roles WHERE server_id = ?").bind(sid),
  ];
  // onlyUser: just what that one member's permissions need (no member list: the General
  // Server's is everyone on the site, read on every social refresh before)
  if (onlyUser != null) {
    steps.push(db.prepare("SELECT user_id AS id FROM server_members WHERE server_id = ? AND user_id = ?").bind(sid, onlyUser));
  } else if (full) {
    steps.push(db.prepare("SELECT sm.nick, sm.joined, u.* FROM server_members sm JOIN users u ON u.id = sm.user_id WHERE sm.server_id = ?").bind(sid));
  } else {
    steps.push(db.prepare("SELECT user_id AS id FROM server_members WHERE server_id = ?").bind(sid));
  }
  const [server, roles, channels, overwrites, memberRoles, members] = await db.batch(steps);
  if (!server.results[0]) return null;
  const ctx = {
    server: server.results[0],
    roles: roles.results,
    roleById: new Map(roles.results.map((r) => [r.id, r])),
    everyone: roles.results.find((r) => r.everyone),
    channels: channels.results,
    overwrites: overwrites.results,
    memberRoles: new Map(),
    members: members.results,
    memberIds: new Set(members.results.map((m) => m.id)),
  };
  for (const r of memberRoles.results) {
    if (!ctx.memberRoles.has(r.user_id)) ctx.memberRoles.set(r.user_id, new Set());
    ctx.memberRoles.get(r.user_id).add(r.role_id);
  }
  return ctx;
}

/** The server, if the caller is a member; otherwise a ready error response. */
async function memberCtx(c, id, full = true) {
  const ctx = await loadServer(c.db, id, full);
  if (!ctx || !ctx.memberIds.has(c.user.id)) return { error: fail("You're not in that server.", 404) };
  return { ctx };
}
const has = (perms, bit) => (perms & bit) === bit;
// The General Server (servers.general = 1): everyone's in it and stays in it.
const GENERAL_FIXED = "Everyone is in the General Server, always.";
const viewers = (ctx, channel) => [...ctx.memberIds].filter((uid) => has(channelPerms(ctx, uid, channel), P.VIEW_CHANNEL));
const sync = (c, ctx) => c.notes.push({ ids: [...ctx.memberIds], event: { t: "server", server: ctx.server.id } });

async function log(c, ctx, action, detail) {
  await c.db.prepare("INSERT INTO server_audit (server_id, at, actor, action, detail) VALUES (?, ?, ?, ?, ?)")
    .bind(ctx.server.id, c.now, c.user.id, action, detail ? JSON.stringify(detail) : null).run();
}

/** Resolves a channel for chat routes: checks membership and `need` bits. */
export async function channelChat(c, channelId, need = P.VIEW_CHANNEL | P.READ_HISTORY) {
  const row = await c.db.prepare("SELECT server_id FROM channels WHERE id = ?").bind(int(channelId)).first();
  if (!row) return { error: fail("That channel is gone.", 404) };
  const { ctx, error } = await memberCtx(c, row.server_id, false);
  if (error) return { error };
  const channel = ctx.channels.find((ch) => ch.id === int(channelId));
  if (channel.kind !== "text") return { error: fail("That isn't a text channel.") };
  const perms = channelPerms(ctx, c.user.id, channel);
  if (!has(perms, need)) return { error: fail("You can't do that in this channel.", 403) };
  return { channel: channel.id, server: ctx.server.id, ctx, chan: channel, perms, others: viewers(ctx, channel).filter((x) => x !== c.user.id) };
}

/** @user, @role and @everyone mentions in a channel message. */
export async function recordMentions(c, chat, msgId, body) {
  const { ctx } = chat;
  const ids = new Set();
  if (/(^|\s)@(everyone|here)\b/.test(body) && has(chat.perms, P.MENTION_EVERYONE)) for (const id of viewers(ctx, chat.chan)) ids.add(id);
  // (any username, spaces and all: the longest member name after each "@", util.js findMentions)
  if (body.includes("@")) {
    const rows = (await c.db.prepare("SELECT u.id, u.name FROM server_members sm JOIN users u ON u.id = sm.user_id WHERE sm.server_id = ?")
      .bind(ctx.server.id).all()).results;
    const named = new Set(findMentions(body, rows.map((r) => r.name)).map((x) => x.name.toLowerCase()));
    for (const r of rows) if (named.has(r.name.toLowerCase())) ids.add(r.id);
  }
  for (const m of body.matchAll(/<@&(\d+)>/g)) {
    const role = ctx.roleById.get(Number(m[1]));
    if (!role || role.everyone || (!role.mentionable && !has(chat.perms, P.MENTION_EVERYONE))) continue;
    for (const [uid, set] of ctx.memberRoles) if (set.has(role.id)) ids.add(uid);
  }
  ids.delete(c.user.id);
  const can = [...ids].filter((id) => ctx.memberIds.has(id) && has(channelPerms(ctx, id, chat.chan), P.VIEW_CHANNEL)).slice(0, MAX_MEMBERS);
  if (can.length) {
    await c.db.batch(can.map((id) => c.db.prepare("INSERT OR IGNORE INTO mentions (user_id, msg_id, channel_id) VALUES (?, ?, ?)").bind(id, msgId, chat.channel)));
  }
  return can;
}

/** Server list with unread and mention counts, for the social state. */
export async function serverSummaries(c) {
  const { db, user } = c;
  const [mine, invites, unread, mentions] = await db.batch([
    db.prepare("SELECT s.id, s.name, s.icon, s.owner, s.general FROM server_members sm JOIN servers s ON s.id = sm.server_id WHERE sm.user_id = ? ORDER BY s.general DESC, sm.joined").bind(user.id),
    db.prepare("SELECT s.id, s.name, s.icon, u.name AS by_name, i.created FROM server_invites i JOIN servers s ON s.id = i.server_id JOIN users u ON u.id = i.by WHERE i.user_id = ? ORDER BY i.created DESC").bind(user.id),
    // A channel is unread when its newest message from someone else is past where this
    // member read to (and came after they joined): one message per channel, from the index,
    // instead of counting every unread message on the site each time.
    db.prepare("SELECT x.channel_id, x.server_id FROM (SELECT ch.id AS channel_id, ch.server_id, sm.joined, "
      + "(SELECT cr.last_read FROM channel_reads cr WHERE cr.channel_id = ch.id AND cr.user_id = ?1) AS read_to, "
      + "(SELECT m.id FROM messages m WHERE m.channel_id = ch.id AND m.deleted = 0 AND m.from_id != ?1 ORDER BY m.id DESC LIMIT 1) AS newest "
      + "FROM server_members sm JOIN channels ch ON ch.server_id = sm.server_id WHERE sm.user_id = ?1 AND ch.kind = 'text') x "
      + "JOIN messages n ON n.id = x.newest WHERE x.newest > COALESCE(x.read_to, 0) AND n.created > x.joined")
      .bind(user.id),
    db.prepare("SELECT mn.channel_id, ch.server_id, COUNT(*) AS n FROM mentions mn JOIN channels ch ON ch.id = mn.channel_id "
      + "LEFT JOIN channel_reads cr ON cr.channel_id = mn.channel_id AND cr.user_id = mn.user_id "
      + "WHERE mn.user_id = ? AND mn.msg_id > COALESCE(cr.last_read, 0) GROUP BY mn.channel_id").bind(user.id),
  ]);
  const unreadBy = new Map(unread.results.map((r) => [r.channel_id, r.n]));
  const mentionBy = new Map(mentions.results.map((r) => [r.channel_id, r.n]));
  // Only servers with something unread need their channels and permissions, read together.
  const busy = new Set([...unread.results, ...mentions.results].map((r) => r.server_id));
  const loaded = new Map(await Promise.all(mine.results.filter((s) => busy.has(s.id))
    .map(async (s) => [s.id, await loadServer(db, s.id, false, user.id)])));
  const out = [];
  for (const s of mine.results) {
    let hasUnread = false;
    let mentionCount = 0;
    const ctx = loaded.get(s.id);
    if (ctx) {
      for (const ch of ctx.channels) {
        if (!unreadBy.has(ch.id) && !mentionBy.has(ch.id)) continue;
        if (!has(channelPerms(ctx, user.id, ch), P.VIEW_CHANNEL)) continue;
        if (unreadBy.has(ch.id)) hasUnread = true;
        mentionCount += mentionBy.get(ch.id) || 0;
      }
    }
    out.push({ id: s.id, name: s.name, icon: s.icon || null, mine: s.owner === user.id, general: !!s.general, unread: hasUnread, mentions: mentionCount });
  }
  return {
    servers: out,
    serverInvites: invites.results.map((i) => ({ id: i.id, name: i.name, icon: i.icon || null, by: i.by_name, created: i.created })),
  };
}

/** Target member by name; checks the actor outranks them. */
function outranks(c, ctx, target) {
  if (target.id === ctx.server.owner) return false;
  return topOf(ctx, c.user.id) > topOf(ctx, target.id);
}
async function memberByName(c, ctx, name) {
  const u = await userByName(c.db, name);
  return u && ctx.memberIds.has(u.id) ? u : null;
}

export const serverRoutes = {
  async server_create(c, body) {
    const { db, user, now } = c;
    const name = text(body.name, NAME_MAX);
    if (!name) return fail("Give your server a name.");
    const owned = await db.prepare("SELECT COUNT(*) AS n FROM servers WHERE owner = ? AND general = 0").bind(user.id).first();
    if (owned.n >= MAX_OWNED) return fail("You can own one server. Delete or hand over your current one first.", 409);
    const res = await db.prepare("INSERT INTO servers (name, owner, created) VALUES (?, ?, ?)").bind(name, user.id, now).run();
    const sid = res.meta.last_row_id;
    const textCat = await db.prepare("INSERT INTO channels (server_id, kind, name, position, created) VALUES (?, 'category', 'Text Channels', 0, ?)").bind(sid, now).run();
    const voiceCat = await db.prepare("INSERT INTO channels (server_id, kind, name, position, created) VALUES (?, 'category', 'Voice Channels', 1, ?)").bind(sid, now).run();
    await db.batch([
      db.prepare("INSERT INTO roles (server_id, name, position, perms, everyone) VALUES (?, '@everyone', 0, ?, 1)").bind(sid, DEFAULT_EVERYONE),
      db.prepare("INSERT INTO channels (server_id, kind, name, parent, position, created) VALUES (?, 'text', 'general', ?, 0, ?)").bind(sid, textCat.meta.last_row_id, now),
      db.prepare("INSERT INTO channels (server_id, kind, name, parent, position, created) VALUES (?, 'voice', 'General', ?, 0, ?)").bind(sid, voiceCat.meta.last_row_id, now),
      db.prepare("INSERT INTO server_members (server_id, user_id, joined) VALUES (?, ?, ?)").bind(sid, user.id, now),
    ]);
    const ctx = await loadServer(db, sid, false);
    await log(c, ctx, "server.create", { name });
    return json({ server: sid });
  },

  async server_get(c, body) {
    const { ctx, error } = await memberCtx(c, body.id);
    if (error) return error;
    const uid = c.user.id;
    const base = basePerms(ctx, uid);
    const visible = ctx.channels.filter((ch) => ch.kind === "category" || has(channelPerms(ctx, uid, ch), P.VIEW_CHANNEL));
    const ids = visible.filter((ch) => ch.kind === "text").map((ch) => ch.id);
    const me = ctx.members.find((m) => m.id === uid);
    const [unread, mentions, bans, blocks] = await c.db.batch([
      c.db.prepare("SELECT m.channel_id, COUNT(*) AS n FROM messages m LEFT JOIN channel_reads cr ON cr.channel_id = m.channel_id AND cr.user_id = ? "
        + "WHERE m.channel_id IN (SELECT value FROM json_each(?)) AND m.id > COALESCE(cr.last_read, 0) AND m.created > ? AND m.deleted = 0 AND m.from_id != ? GROUP BY m.channel_id")
        .bind(uid, JSON.stringify(ids), me.joined, uid),
      c.db.prepare("SELECT mn.channel_id, COUNT(*) AS n FROM mentions mn LEFT JOIN channel_reads cr ON cr.channel_id = mn.channel_id AND cr.user_id = mn.user_id "
        + "WHERE mn.user_id = ? AND mn.msg_id > COALESCE(cr.last_read, 0) AND mn.channel_id IN (SELECT value FROM json_each(?)) GROUP BY mn.channel_id").bind(uid, JSON.stringify(ids)),
      c.db.prepare("SELECT u.name, b.reason, b.created FROM server_bans b JOIN users u ON u.id = b.user_id WHERE b.server_id = ?").bind(ctx.server.id),
      // (anyone with a block between them and the caller: their custom status isn't shown)
      c.db.prepare("SELECT CASE WHEN a = ?1 THEN b ELSE a END AS id FROM blocks WHERE a = ?1 OR b = ?1").bind(uid),
    ]);
    const shut = new Set(blocks.results.map((r) => r.id));
    const unreadBy = new Map(unread.results.map((r) => [r.channel_id, r.n]));
    const mentionBy = new Map(mentions.results.map((r) => [r.channel_id, r.n]));
    const canManage = has(base, P.MANAGE_ROLES) || has(base, P.MANAGE_CHANNELS);
    return json({
      server: { id: ctx.server.id, name: ctx.server.name, icon: ctx.server.icon || null, owner: ctx.members.find((m) => m.id === ctx.server.owner)?.name || null, mine: ctx.server.owner === uid, general: !!ctx.server.general },
      perms: base,
      top: topOf(ctx, uid) === Infinity ? 1e9 : topOf(ctx, uid),
      roles: ctx.roles.map((r) => ({ id: r.id, name: r.name, color: r.color, position: r.position, perms: r.perms, hoist: !!r.hoist, mentionable: !!r.mentionable, everyone: !!r.everyone })),
      channels: visible.map((ch) => ({
        id: ch.id, kind: ch.kind, name: ch.name, topic: ch.topic || "", parent: ch.parent, position: ch.position, game: ch.game || null,
        perms: ch.kind === "category" ? base : channelPerms(ctx, uid, ch),
        unread: unreadBy.get(ch.id) || 0, mentions: mentionBy.get(ch.id) || 0,
        overwrites: canManage ? ctx.overwrites.filter((o) => o.channel_id === ch.id).map((o) => ({
          kind: o.kind, target: o.target, allow: o.allow, deny: o.deny,
          name: o.kind === "member" ? ctx.members.find((m) => m.id === o.target)?.name || "?" : undefined,
        })) : undefined,
      })),
      members: ctx.members.map((m) => ({
        id: m.id, name: m.name, nick: m.nick || null, joined: m.joined, owner: m.id === ctx.server.owner,
        roles: [...(ctx.memberRoles.get(m.id) || [])], ...(shut.has(m.id) ? unnoted(c.presence(m)) : c.presence(m)),
      })),
      bans: has(base, P.BAN_MEMBERS) ? bans.results : [],
    });
  },

  async server_update(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_SERVER)) return fail("You can't change this server.", 403);
    const name = body.name != null ? text(body.name, NAME_MAX) : ctx.server.name;
    if (!name) return fail("Give your server a name.");
    let icon = ctx.server.icon;
    if (body.icon !== undefined) {
      icon = body.icon === null ? null : String(body.icon);
      if (icon && (icon.length > MAX_ICON || !ICON_RE.test(icon))) return fail("That picture couldn't be used.");
    }
    await c.db.prepare("UPDATE servers SET name = ?, icon = ? WHERE id = ?").bind(name, icon, ctx.server.id).run();
    await log(c, ctx, "server.update", { name: name !== ctx.server.name ? name : undefined, icon: body.icon !== undefined ? "changed" : undefined });
    sync(c, ctx);
    return json({ ok: true });
  },

  async server_delete(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (ctx.server.owner !== c.user.id) return fail("Only the owner can delete a server.", 403);
    if (ctx.server.general) return fail("The General Server can't be deleted.", 403);
    await deleteServer(c.db, ctx.server.id);
    c.notes.push({ ids: [...ctx.memberIds], event: { t: "sync" } });
    return json({ ok: true });
  },

  async server_leave(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (ctx.server.general) return fail(GENERAL_FIXED, 403);
    if (ctx.server.owner === c.user.id) return fail("Owners can't leave. Hand the server to someone else or delete it.", 409);
    await c.db.batch([
      c.db.prepare("DELETE FROM server_members WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, c.user.id),
      c.db.prepare("DELETE FROM member_roles WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, c.user.id),
    ]);
    await log(c, ctx, "member.leave", null);
    sync(c, ctx);
    return json({ ok: true });
  },

  async server_transfer(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (ctx.server.owner !== c.user.id) return fail("Only the owner can hand over a server.", 403);
    if (ctx.server.general) return fail("The General Server can't be handed over.", 403);
    const to = await memberByName(c, ctx, body.name);
    if (!to || to.id === c.user.id) return fail("Pick another member of this server.");
    const owned = await c.db.prepare("SELECT COUNT(*) AS n FROM servers WHERE owner = ? AND general = 0").bind(to.id).first();
    if (owned.n >= MAX_OWNED) return fail(`${to.name} already owns a server.`, 409);
    await c.db.prepare("UPDATE servers SET owner = ? WHERE id = ?").bind(to.id, ctx.server.id).run();
    await log(c, ctx, "server.transfer", { to: to.name });
    sync(c, ctx);
    return json({ ok: true });
  },

  async server_invite(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (ctx.server.general) return fail(GENERAL_FIXED, 409);
    if (!has(basePerms(ctx, c.user.id), P.CREATE_INVITE)) return fail("You can't invite people to this server.", 403);
    const u = await userByName(c.db, body.name);
    const friend = u && await c.db.prepare("SELECT 1 FROM friends WHERE a = ? AND b = ?").bind(c.user.id, u.id).first();
    if (!friend) return fail("You can invite your friends.", 404);
    if (ctx.memberIds.has(u.id)) return fail(`${u.name} is already here.`);
    if (ctx.memberIds.size >= MAX_MEMBERS) return fail(`Servers hold up to ${MAX_MEMBERS} people.`);
    if (await c.db.prepare("SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id).first()) {
      return fail(`${u.name} is banned from this server.`, 403);
    }
    if (!(await limit(c, `sinvite:${c.user.id}`, 40, 86_400_000))) return fail("That's a lot of invites today. Try again tomorrow.", 429);
    await c.db.prepare("INSERT OR REPLACE INTO server_invites (server_id, user_id, by, created) VALUES (?, ?, ?, ?)").bind(ctx.server.id, u.id, c.user.id, c.now).run();
    await addNotice(c, [u.id], "invite", `${c.user.name} invited you to the server ${ctx.server.name}`, "#/social");
    c.notes.push({ ids: [u.id], event: { t: "sync", invite: ctx.server.name, from: c.user.name } });
    return json({ ok: true });
  },

  async server_invite_respond(c, body) {
    const sid = int(body.id);
    const inv = await c.db.prepare("SELECT * FROM server_invites WHERE server_id = ? AND user_id = ?").bind(sid, c.user.id).first();
    if (!inv) return fail("That invite is gone.", 404);
    await c.db.prepare("DELETE FROM server_invites WHERE server_id = ? AND user_id = ?").bind(sid, c.user.id).run();
    if (!body.accept) return json({ ok: true });
    const ctx = await loadServer(c.db, sid, false);
    if (!ctx) return fail("That server is gone.", 404);
    if (await c.db.prepare("SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?").bind(sid, c.user.id).first()) return fail("You're banned from that server.", 403);
    if (ctx.memberIds.size >= MAX_MEMBERS) return fail("That server is full.", 409);
    await c.db.prepare("INSERT OR IGNORE INTO server_members (server_id, user_id, joined) VALUES (?, ?, ?)").bind(sid, c.user.id, c.now).run();
    await log(c, ctx, "member.join", null);
    sync(c, ctx);
    return json({ server: sid });
  },

  async server_kick(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (ctx.server.general) return fail(GENERAL_FIXED, 403);
    if (!has(basePerms(ctx, c.user.id), P.KICK_MEMBERS)) return fail("You can't kick people here.", 403);
    const u = await memberByName(c, ctx, body.name);
    if (!u || !outranks(c, ctx, u)) return fail("You can only kick people whose top role is below yours.", 403);
    await c.db.batch([
      c.db.prepare("DELETE FROM server_members WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id),
      c.db.prepare("DELETE FROM member_roles WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id),
    ]);
    await log(c, ctx, "member.kick", { name: u.name, reason: text(body.reason, 200) || undefined });
    sync(c, ctx);
    return json({ ok: true });
  },

  async server_ban(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (ctx.server.general) return fail(GENERAL_FIXED, 403);
    if (!has(basePerms(ctx, c.user.id), P.BAN_MEMBERS)) return fail("You can't ban people here.", 403);
    const u = await userByName(c.db, body.name);
    if (!u || u.id === c.user.id) return fail("No one has that username.", 404);
    if (body.ban === false) {
      await c.db.prepare("DELETE FROM server_bans WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id).run();
      await log(c, ctx, "member.unban", { name: u.name });
      sync(c, ctx);
      return json({ ok: true });
    }
    if (ctx.memberIds.has(u.id) && !outranks(c, ctx, u)) return fail("You can only ban people whose top role is below yours.", 403);
    if (u.id === ctx.server.owner) return fail("You can't ban the owner.", 403);
    await c.db.batch([
      c.db.prepare("INSERT OR REPLACE INTO server_bans (server_id, user_id, by, reason, created) VALUES (?, ?, ?, ?, ?)").bind(ctx.server.id, u.id, c.user.id, text(body.reason, 200) || null, c.now),
      c.db.prepare("DELETE FROM server_members WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id),
      c.db.prepare("DELETE FROM member_roles WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id),
      c.db.prepare("DELETE FROM server_invites WHERE server_id = ? AND user_id = ?").bind(ctx.server.id, u.id),
    ]);
    await log(c, ctx, "member.ban", { name: u.name, reason: text(body.reason, 200) || undefined });
    sync(c, ctx);
    c.notes.push({ ids: [u.id], event: { t: "sync" } });
    return json({ ok: true });
  },

  async server_nick(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    const base = basePerms(ctx, c.user.id);
    const target = body.name ? await memberByName(c, ctx, body.name) : c.user;
    if (!target) return fail("They aren't in this server.", 404);
    const self = target.id === c.user.id;
    if (self ? !has(base, P.CHANGE_NICKNAME) && !has(base, P.MANAGE_NICKNAMES) : !has(base, P.MANAGE_NICKNAMES) || !outranks(c, ctx, target)) {
      return fail("You can't change that nickname.", 403);
    }
    const nick = text(body.nick, NAME_MAX) || null;
    await c.db.prepare("UPDATE server_members SET nick = ? WHERE server_id = ? AND user_id = ?").bind(nick, ctx.server.id, target.id).run();
    if (!self) await log(c, ctx, "member.nick", { name: target.name, nick });
    sync(c, ctx);
    return json({ ok: true });
  },

  async channel_create(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_CHANNELS)) return fail("You can't manage channels here.", 403);
    const kind = KINDS.has(body.kind) ? body.kind : "text";
    const name = channelName(kind, body.name);
    if (!name) return fail("Give the channel a name.");
    if (ctx.channels.length >= MAX_CHANNELS) return fail(`Servers hold up to ${MAX_CHANNELS} channels.`);
    const parent = kind !== "category" && ctx.channels.some((ch) => ch.id === int(body.parent) && ch.kind === "category") ? int(body.parent) : null;
    const siblings = ctx.channels.filter((ch) => (kind === "category" ? ch.kind === "category" : ch.parent === parent && ch.kind !== "category"));
    const res = await c.db.prepare("INSERT INTO channels (server_id, kind, name, topic, parent, position, created) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(ctx.server.id, kind, name, text(body.topic, 300) || null, parent, siblings.length, c.now).run();
    if (body.private && kind !== "category") {
      await c.db.batch([
        c.db.prepare("INSERT INTO overwrites (channel_id, kind, target, allow, deny) VALUES (?, 'role', ?, 0, ?)").bind(res.meta.last_row_id, ctx.everyone.id, P.VIEW_CHANNEL),
        c.db.prepare("INSERT INTO overwrites (channel_id, kind, target, allow, deny) VALUES (?, 'member', ?, ?, 0)").bind(res.meta.last_row_id, c.user.id, P.VIEW_CHANNEL),
      ]);
    }
    await log(c, ctx, "channel.create", { name, kind, private: !!body.private || undefined });
    sync(c, ctx);
    return json({ channel: res.meta.last_row_id });
  },

  async channel_update(c, body) {
    const row = await c.db.prepare("SELECT server_id FROM channels WHERE id = ?").bind(int(body.channel)).first();
    if (!row) return fail("That channel is gone.", 404);
    const { ctx, error } = await memberCtx(c, row.server_id, false);
    if (error) return error;
    const ch = ctx.channels.find((x) => x.id === int(body.channel));
    if (!has(channelPerms(ctx, c.user.id, ch) | (ch.kind === "category" ? basePerms(ctx, c.user.id) : 0), P.MANAGE_CHANNELS)) return fail("You can't manage this channel.", 403);
    const name = body.name != null ? channelName(ch.kind, body.name) : ch.name;
    if (!name) return fail("Give the channel a name.");
    const topic = body.topic !== undefined ? text(body.topic, 300) || null : ch.topic;
    let parent = ch.parent;
    if (body.parent !== undefined && ch.kind !== "category") {
      parent = body.parent === null ? null : ctx.channels.some((x) => x.id === int(body.parent) && x.kind === "category") ? int(body.parent) : ch.parent;
    }
    // Q: the game a text channel is linked to (members hosting it get a Join card there).
    let game = ch.game || null;
    if (body.game !== undefined && ch.kind === "text") {
      game = body.game && await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(String(body.game)).first() ? String(body.game) : null;
    }
    await c.db.prepare("UPDATE channels SET name = ?, topic = ?, parent = ?, game = ? WHERE id = ?").bind(name, topic, parent, game, ch.id).run();
    await log(c, ctx, "channel.update", { channel: ch.name, name: name !== ch.name ? name : undefined, topic: topic !== ch.topic ? "changed" : undefined });
    sync(c, ctx);
    return json({ ok: true });
  },

  async channel_delete(c, body) {
    const row = await c.db.prepare("SELECT server_id FROM channels WHERE id = ?").bind(int(body.channel)).first();
    if (!row) return fail("That channel is gone.", 404);
    const { ctx, error } = await memberCtx(c, row.server_id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_CHANNELS)) return fail("You can't manage channels here.", 403);
    const ch = ctx.channels.find((x) => x.id === int(body.channel));
    await c.db.batch([
      c.db.prepare("DELETE FROM reactions WHERE msg_id IN (SELECT id FROM messages WHERE channel_id = ?)").bind(ch.id),
      c.db.prepare("DELETE FROM mentions WHERE channel_id = ?").bind(ch.id),
      c.db.prepare("DELETE FROM channel_reads WHERE channel_id = ?").bind(ch.id),
      c.db.prepare("DELETE FROM messages WHERE channel_id = ?").bind(ch.id),
      c.db.prepare("DELETE FROM overwrites WHERE channel_id = ?").bind(ch.id),
      c.db.prepare("UPDATE channels SET parent = NULL WHERE parent = ?").bind(ch.id),
      c.db.prepare("DELETE FROM channels WHERE id = ?").bind(ch.id),
    ]);
    await log(c, ctx, "channel.delete", { name: ch.name, kind: ch.kind });
    sync(c, ctx);
    return json({ ok: true });
  },

  /** Reorders channels: body.order is [{id, parent}] in display order. */
  async channel_order(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_CHANNELS)) return fail("You can't manage channels here.", 403);
    const byId = new Map(ctx.channels.map((ch) => [ch.id, ch]));
    const order = (Array.isArray(body.order) ? body.order : []).filter((o) => byId.has(int(o?.id)));
    const pos = new Map();
    const steps = order.map((o) => {
      const ch = byId.get(int(o.id));
      const parent = ch.kind === "category" ? null : byId.get(int(o.parent))?.kind === "category" ? int(o.parent) : null;
      const key = ch.kind === "category" ? "cat" : String(parent);
      pos.set(key, (pos.get(key) ?? -1) + 1);
      return c.db.prepare("UPDATE channels SET position = ?, parent = ? WHERE id = ?").bind(pos.get(key), parent, ch.id);
    });
    if (steps.length) await c.db.batch(steps);
    sync(c, ctx);
    return json({ ok: true });
  },

  async overwrite_set(c, body) {
    const row = await c.db.prepare("SELECT server_id FROM channels WHERE id = ?").bind(int(body.channel)).first();
    if (!row) return fail("That channel is gone.", 404);
    const { ctx, error } = await memberCtx(c, row.server_id, false);
    if (error) return error;
    const base = basePerms(ctx, c.user.id);
    if (!has(base, P.MANAGE_ROLES) || !has(base, P.MANAGE_CHANNELS)) return fail("You need Manage Roles and Manage Channels.", 403);
    const ch = ctx.channels.find((x) => x.id === int(body.channel));
    const kind = body.kind === "member" ? "member" : "role";
    let targetId;
    if (kind === "role") {
      const role = ctx.roleById.get(int(body.target));
      if (!role) return fail("No such role.", 404);
      if (!role.everyone && role.position >= topOf(ctx, c.user.id)) return fail("You can only set roles below your top role.", 403);
      targetId = role.id;
    } else {
      const u = await memberByName(c, ctx, body.target);
      if (!u) return fail("They aren't in this server.", 404);
      targetId = u.id;
    }
    if (body.remove) {
      await c.db.prepare("DELETE FROM overwrites WHERE channel_id = ? AND kind = ? AND target = ?").bind(ch.id, kind, targetId).run();
    } else {
      const mask = (base === ALL ? ALL : base) & ~SERVER_ONLY;
      const allow = int(body.allow) & mask;
      const deny = int(body.deny) & mask & ~allow;
      await c.db.prepare("INSERT OR REPLACE INTO overwrites (channel_id, kind, target, allow, deny) VALUES (?, ?, ?, ?, ?)").bind(ch.id, kind, targetId, allow, deny).run();
    }
    await log(c, ctx, "channel.permissions", { channel: ch.name, kind, target: kind === "role" ? ctx.roleById.get(targetId).name : String(body.target) });
    sync(c, ctx);
    return json({ ok: true });
  },

  async role_create(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    const base = basePerms(ctx, c.user.id);
    if (!has(base, P.MANAGE_ROLES)) return fail("You can't manage roles here.", 403);
    if (ctx.roles.length >= MAX_ROLES) return fail(`Servers hold up to ${MAX_ROLES} roles.`);
    const name = text(body.name, NAME_MAX) || "new role";
    const color = COLOR_RE.test(String(body.color || "")) ? body.color : null;
    // New roles go just above @everyone; everything else moves up one.
    await c.db.batch([
      c.db.prepare("UPDATE roles SET position = position + 1 WHERE server_id = ? AND everyone = 0").bind(ctx.server.id),
      c.db.prepare("INSERT INTO roles (server_id, name, color, position, perms, hoist, mentionable) VALUES (?, ?, ?, 1, ?, ?, ?)")
        .bind(ctx.server.id, name, color, int(body.perms) & base, body.hoist ? 1 : 0, body.mentionable ? 1 : 0),
    ]);
    await log(c, ctx, "role.create", { name });
    sync(c, ctx);
    return json({ ok: true });
  },

  async role_update(c, body) {
    const role = await c.db.prepare("SELECT * FROM roles WHERE id = ?").bind(int(body.role)).first();
    if (!role) return fail("No such role.", 404);
    const { ctx, error } = await memberCtx(c, role.server_id, false);
    if (error) return error;
    const base = basePerms(ctx, c.user.id);
    if (!has(base, P.MANAGE_ROLES)) return fail("You can't manage roles here.", 403);
    if (!role.everyone && role.position >= topOf(ctx, c.user.id)) return fail("You can only edit roles below your top role.", 403);
    const name = role.everyone ? role.name : text(body.name ?? role.name, NAME_MAX) || role.name;
    const color = body.color === null ? null : COLOR_RE.test(String(body.color || "")) ? body.color : role.color;
    // Bits you don't have yourself stay as they were.
    const perms = body.perms != null ? (role.perms & ~base) | (int(body.perms) & base) : role.perms;
    await c.db.prepare("UPDATE roles SET name = ?, color = ?, perms = ?, hoist = ?, mentionable = ? WHERE id = ?")
      .bind(name, role.everyone ? null : color, perms, body.hoist != null ? (body.hoist ? 1 : 0) : role.hoist,
        body.mentionable != null ? (body.mentionable ? 1 : 0) : role.mentionable, role.id).run();
    await log(c, ctx, "role.update", { role: role.name, name: name !== role.name ? name : undefined, perms: perms !== role.perms ? "changed" : undefined });
    sync(c, ctx);
    return json({ ok: true });
  },

  async role_delete(c, body) {
    const role = await c.db.prepare("SELECT * FROM roles WHERE id = ?").bind(int(body.role)).first();
    if (!role || role.everyone) return fail("That role can't be deleted.", 400);
    const { ctx, error } = await memberCtx(c, role.server_id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_ROLES) || role.position >= topOf(ctx, c.user.id)) return fail("You can only delete roles below your top role.", 403);
    await c.db.batch([
      c.db.prepare("DELETE FROM member_roles WHERE role_id = ?").bind(role.id),
      c.db.prepare("DELETE FROM overwrites WHERE kind = 'role' AND target = ?").bind(role.id),
      c.db.prepare("DELETE FROM roles WHERE id = ?").bind(role.id),
      c.db.prepare("UPDATE roles SET position = position - 1 WHERE server_id = ? AND position > ?").bind(ctx.server.id, role.position),
    ]);
    await log(c, ctx, "role.delete", { name: role.name });
    sync(c, ctx);
    return json({ ok: true });
  },

  /** body.order: role ids, highest first. Only roles below your top move. */
  async role_order(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_ROLES)) return fail("You can't manage roles here.", 403);
    const top = topOf(ctx, c.user.id);
    const movable = ctx.roles.filter((r) => !r.everyone && r.position < top);
    const ids = (Array.isArray(body.order) ? body.order : []).map(int).filter((id) => movable.some((r) => r.id === id));
    if (ids.length !== movable.length) return fail("Send every role you can move.");
    const slots = movable.map((r) => r.position).sort((a, b) => b - a);
    await c.db.batch(ids.map((id, i) => c.db.prepare("UPDATE roles SET position = ? WHERE id = ?").bind(slots[i], id)));
    await log(c, ctx, "role.order", null);
    sync(c, ctx);
    return json({ ok: true });
  },

  async member_roles(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_ROLES)) return fail("You can't manage roles here.", 403);
    const u = await memberByName(c, ctx, body.name);
    if (!u) return fail("They aren't in this server.", 404);
    if (u.id !== c.user.id && !outranks(c, ctx, u)) return fail("You can only change roles of people below you.", 403);
    const top = topOf(ctx, c.user.id);
    const want = new Set((Array.isArray(body.roles) ? body.roles : []).map(int));
    const have = ctx.memberRoles.get(u.id) || new Set();
    const steps = [];
    const changed = [];
    for (const r of ctx.roles) {
      if (r.everyone || r.position >= top) continue;
      if (want.has(r.id) && !have.has(r.id)) { steps.push(c.db.prepare("INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)").bind(ctx.server.id, u.id, r.id)); changed.push("+" + r.name); }
      if (!want.has(r.id) && have.has(r.id)) { steps.push(c.db.prepare("DELETE FROM member_roles WHERE role_id = ? AND user_id = ?").bind(r.id, u.id)); changed.push("-" + r.name); }
    }
    if (steps.length) {
      await c.db.batch(steps);
      await log(c, ctx, "member.roles", { name: u.name, changed });
      sync(c, ctx);
    }
    return json({ ok: true });
  },

  async server_audit_log(c, body) {
    const { ctx, error } = await memberCtx(c, body.id, false);
    if (error) return error;
    if (!has(basePerms(ctx, c.user.id), P.MANAGE_SERVER)) return fail("You need Manage Server to read the audit log.", 403);
    const rows = (await c.db.prepare("SELECT a.*, u.name AS actor_name FROM server_audit a LEFT JOIN users u ON u.id = a.actor WHERE a.server_id = ? ORDER BY a.id DESC LIMIT 100")
      .bind(ctx.server.id).all()).results;
    return json({ entries: rows.map((r) => ({ at: r.at, actor: r.actor_name || "?", action: r.action, detail: r.detail ? JSON.parse(r.detail) : null })) });
  },

  async pins(c, body) {
    const chat = await channelChat(c, body.channel);
    if (chat.error) return chat.error;
    const rows = (await c.db.prepare("SELECT m.*, u.name AS from_name FROM messages m JOIN users u ON u.id = m.from_id WHERE m.channel_id = ? AND m.pinned = 1 AND m.deleted = 0 ORDER BY m.id DESC LIMIT 50")
      .bind(chat.channel).all()).results;
    return json({ pins: rows.map((m) => ({ id: m.id, from: m.from_name, created: m.created, body: m.body.replace(/^​/, "") })) });
  },

  async pin(c, body) {
    const m = await c.db.prepare("SELECT * FROM messages WHERE id = ? AND deleted = 0").bind(int(body.id)).first();
    if (!m?.channel_id) return fail("Only server messages can be pinned.", 400);
    const chat = await channelChat(c, m.channel_id, P.VIEW_CHANNEL | P.MANAGE_MESSAGES);
    if (chat.error) return chat.error;
    await c.db.prepare("UPDATE messages SET pinned = ?, updated = ? WHERE id = ?").bind(body.pinned === false ? 0 : 1, c.now, m.id).run();
    c.notes.push({ ids: [...chat.others, c.user.id], event: { t: "edit", channel: chat.channel, server: chat.server } });
    return json({ ok: true });
  },
};
