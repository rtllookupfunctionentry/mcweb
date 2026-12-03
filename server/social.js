// Friends, presence, DMs, group DMs (stored as "parties"), messages in DMs,
// group DMs and server channels, reactions, pictures and profiles.
import { GAME_ID_RE } from "./games.js";
import { P } from "./perms.js";
import { channelChat, recordMentions, serverSummaries } from "./servers.js";
import { addNotice } from "./notices.js";
import { SEQUEL_TAGS_KEY, sequelTags } from "./sequel.js";
import { profileFrom, profileSteps } from "./stats.js";
import { DAY, NAME_RE, avatarUrl, cleanDisplay, displayNamesFrom, displayNamesStep, fail, gameName, int, json, limit, randomKey, text, userByName } from "./util.js";

const ONLINE_WINDOW_MS = 120_000;
const STATUSES = new Set(["online", "away", "dnd", "invisible"]);
const CODE_RE = /^[A-Z0-9]{4,8}$/;
// A guest's play_sessions row stays open while heartbeats keep coming; a gap this long starts a new one.
const SESSION_GAP_MS = 3 * 60_000;
const worldName = (v) => String(v ?? "").replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 64) || null;
const AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR = 200_000;
const MAX_IMAGE = 700_000;
// K: several pictures and some text in one message: "::imgs::<id>,<id>...\n<text>".
const IMGS_RE = /^::imgs::[0-9a-f]{32}(,[0-9a-f]{32}){0,9}(\n[\s\S]*)?$/;
const MAX_MESSAGE = 2000;
// A GIF from the picker (web/social/gifs.js): its size, then a KLIPY or GIPHY
// media link exactly as their APIs gave it. Only those hosts, so a message
// can't load a picture from anywhere else.
const GIF_RE = /^::gif::\d{1,4}x\d{1,4} https:\/\/(?:static\d?\.klipy\.com|media\d?\.giphy\.com|i\.giphy\.com)\/[^\s"'<>\\]{1,900}$/;
// A reaction is one emoji (with its skin tone, ZWJ or keycap parts); each
// message holds up to MAX_REACTIONS different ones.
const EMOJI_RE = /^(?:[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}‍️⃣#*0-9])+$/u;
// (or a game's own reaction, drawn from its icon)
const GAME_REACT_RE = /^:game:[a-z0-9-]{2,32}:$/;
const isEmoji = (e) => typeof e === "string" && (GAME_REACT_RE.test(e) || (e.length <= 32 && EMOJI_RE.test(e) && /[\p{Extended_Pictographic}\p{Regional_Indicator}⃣]/u.test(e)));
const MAX_REACTIONS = 20;
const PURGE_MAX = 100; // /purge deletes up to this many messages at once
const PARTY_MAX = 10;
const EDIT_MARK = "​";

// A profile's showcase (cover art and pinned game), from the owner's prefs.
function showcaseOf(u) {
  let p = {};
  try { p = JSON.parse(u.prefs || "{}") || {}; } catch {}
  const ok = (v) => (typeof v === "string" && GAME_ID_RE.test(v) ? v : null);
  return { cover: ok(p.cover), pin: ok(p.pin) };
}

export const areFriends = async (db, a, b) => !!(await db.prepare("SELECT 1 FROM friends WHERE a = ? AND b = ?").bind(a, b).first());
const blocked = async (db, a, b) =>
  !!(await db.prepare("SELECT 1 FROM blocks WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)").bind(a, b, b, a).first());
/**
 * Everyone who sees this user's presence: friends, group DM mates and server
 * mates, in one query, each with whether a block stands between the two (x).
 * Not the General Server: that's every account. Its member list catches up
 * when it's opened.
 */
const watchers = async (db, id) => (await db.prepare(
  "SELECT w.id, EXISTS (SELECT 1 FROM blocks WHERE (a = ?1 AND b = w.id) OR (a = w.id AND b = ?1)) AS x FROM ("
  + "SELECT b AS id FROM friends WHERE a = ?1 "
  + "UNION SELECT user_id FROM party_members WHERE party_id IN (SELECT party_id FROM party_members WHERE user_id = ?1) AND user_id != ?1 "
  + "UNION SELECT user_id FROM server_members WHERE server_id IN (SELECT sm.server_id FROM server_members sm JOIN servers s ON s.id = sm.server_id WHERE sm.user_id = ?1 AND s.general = 0) AND user_id != ?1) w",
).bind(id).all()).results;

// A custom status: short plain text, set from the status picker (status_note).
const NOTE_MAX = 60;
const NOTE_MAX_MS = 8 * DAY;
/**
 * The text as shown: no control, bidi or zero-width characters (the zero-width joiner stays,
 * emoji are built with it), spaces squeezed, at most NOTE_MAX characters.
 */
export const cleanNote = (v) => [...String(v ?? "").replace(/[\x00-\x1f\x7f-\x9f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g, " ")
  .replace(/\s+/g, " ").trim()].slice(0, NOTE_MAX).join("").trim() || null;
/** The custom status while it hasn't run out (note_until null: until it's cleared). */
const liveNote = (user, now) => (user.note && (!user.note_until || user.note_until > now) ? user.note : null);

/**
 * What others see: invisible, closed and stale presence all read as offline.
 * Joinable but idle reads as away and stays joinable. A custom status shows
 * only while they're on (never while invisible) and hasn't run out.
 */
export function presence(user, now) {
  const live = !user.left_site && now - user.last_seen < ONLINE_WINDOW_MS;
  const set = !live || user.status === "invisible" ? "offline" : user.status;
  const idle = set === "online" && user.idle_since ? user.idle_since : null;
  const note = set === "offline" ? null : liveNote(user, now);
  return {
    name: user.name,
    avatar: avatarUrl(user.name, user.avatar),
    status: idle ? "away" : set,
    idleSince: idle,
    lastSeen: user.status === "invisible" && live ? null : user.last_seen || null,
    game: set === "offline" ? null : user.game || null,
    // What they're doing in it and since when (the game's own page reports it).
    activity: set === "offline" || !user.game ? null : user.activity || null,
    since: set === "offline" || !user.game ? null : user.game_since || null,
    worldCode: set === "online" ? user.world_code || null : null,
    playingWith: set === "offline" ? null : user.playing_with || null,
    note,
    noteUntil: note ? user.note_until || null : null,
  };
}
/** Presence for someone with a block between them and the viewer: no custom status. */
export function unnoted(p) { return p.note ? { ...p, note: null, noteUntil: null } : p; }
const visible = (p) => JSON.stringify([p.status, !!p.idleSince, p.worldCode, p.playingWith, p.avatar, p.game, p.activity, p.since, p.note, p.noteUntil]);
/**
 * Tells everyone who sees this user what they now look like (the presence
 * itself, so their pages patch it in without asking the server again), and
 * the user's own other tabs their status and custom status.
 */
async function tellPresence(c, user, { others = true, mine = false } = {}) {
  if (mine) {
    const note = liveNote(user, c.now);
    push(c, [user.id], { t: "me", status: user.status, note, noteUntil: note ? user.note_until || null : null });
  }
  if (!others) return;
  const p = presence(user, c.now);
  const list = await watchers(c.db, user.id);
  push(c, list.filter((w) => !w.x).map((w) => w.id), { t: "presence", name: user.name, p });
  push(c, list.filter((w) => w.x).map((w) => w.id), { t: "presence", name: user.name, p: unnoted(p) });
}

export async function state(c) {
  const { db, user, now } = c;
  const id = user.id;
  // Servers are read at the same time as the rest.
  const [[friends, incoming, outgoing, unread, blocks, parties, members, partyUnread, dms, shown], servers] = await Promise.all([db.batch([
    db.prepare("SELECT u.* FROM friends f JOIN users u ON u.id = f.b WHERE f.a = ?").bind(id),
    db.prepare("SELECT u.name, u.avatar, r.created FROM requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? ORDER BY r.created DESC").bind(id),
    db.prepare("SELECT u.name, u.avatar, r.created FROM requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = ? ORDER BY r.created DESC").bind(id),
    db.prepare("SELECT u.name, COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.from_id WHERE m.to_id = ? AND m.party_id IS NULL AND m.channel_id IS NULL AND m.seen = 0 AND m.deleted = 0 GROUP BY u.name").bind(id),
    // Blocks either way: the ones this user made (mine) are listed; any of them hides a custom status.
    db.prepare("SELECT u.name, b.a = ?1 AS mine FROM blocks b JOIN users u ON u.id = (CASE WHEN b.a = ?1 THEN b.b ELSE b.a END) WHERE b.a = ?1 OR b.b = ?1").bind(id),
    // A group's last activity: its newest message, or when it was made.
    db.prepare("SELECT p.id, p.name, p.owner, COALESCE((SELECT MAX(m.created) FROM messages m WHERE m.party_id = p.id), p.created) AS last_at "
      + "FROM party_members pm JOIN parties p ON p.id = pm.party_id WHERE pm.user_id = ? ORDER BY p.id").bind(id),
    db.prepare("SELECT pm.party_id, u.* FROM party_members pm JOIN users u ON u.id = pm.user_id WHERE pm.user_id != ? AND pm.party_id IN (SELECT party_id FROM party_members WHERE user_id = ?)").bind(id, id),
    db.prepare("SELECT m.party_id, COUNT(*) AS n FROM messages m JOIN party_members pm ON pm.party_id = m.party_id AND pm.user_id = ? WHERE m.id > pm.last_read AND m.from_id != ? AND m.deleted = 0 GROUP BY m.party_id").bind(id, id),
    // Recent one-to-one chats, friends or not, newest first.
    // (sent and received read apart, each from its own index (migrate-57): "from = ? OR to = ?"
    // read every message on the site, about 6,000 rows, each time)
    db.prepare("SELECT u.*, x.last, x.last_at FROM (SELECT other, MAX(id) AS last, MAX(created) AS last_at FROM ("
      + "SELECT to_id AS other, id, created FROM messages WHERE from_id = ?1 AND party_id IS NULL AND channel_id IS NULL AND to_id != 0 "
      + "UNION ALL SELECT from_id AS other, id, created FROM messages WHERE to_id = ?1 AND party_id IS NULL AND channel_id IS NULL"
      + ") GROUP BY other ORDER BY last DESC LIMIT 40) x JOIN users u ON u.id = x.other").bind(id),
    displayNamesStep(db),
  ]), serverSummaries(c)]);
  const punread = Object.fromEntries(partyUnread.results.map((r) => [r.party_id, r.n]));
  const friendNames = new Set(friends.results.map((f) => f.name));
  const shut = new Set(blocks.results.map((r) => r.name.toLowerCase()));
  const seen = (u) => (shut.has(u.name.toLowerCase()) ? unnoted(presence(u, now)) : presence(u, now));
  const note = liveNote(user, now);
  return {
    me: { id: user.id, name: user.name, gameName: gameName(user), avatar: avatarUrl(user.name, user.avatar), status: user.status, note, noteUntil: note ? user.note_until || null : null, created: user.created, hasPassword: !!user.pw_hash, displayName: user.display_name || null },
    now,
    // displayNames: {lowercase username: display name} for everyone who set one (core.js S.shown)
    displayNames: displayNamesFrom(shown.results),
    friends: friends.results.map(seen),
    dms: dms.results.map((u) => ({ ...seen(u), friend: friendNames.has(u.name), last: u.last, lastAt: u.last_at })),
    incoming: incoming.results.map((r) => ({ ...r, avatar: avatarUrl(r.name, r.avatar) })),
    outgoing: outgoing.results.map((r) => ({ ...r, avatar: avatarUrl(r.name, r.avatar) })),
    unread: Object.fromEntries(unread.results.map((r) => [r.name, r.n])),
    blocked: blocks.results.filter((r) => r.mine).map((r) => r.name),
    parties: parties.results.map((p) => ({
      id: p.id,
      name: p.name,
      mine: p.owner === id,
      members: members.results.filter((m) => m.party_id === p.id).map((m) => ({ ...seen(m), owner: m.id === p.owner })),
      unread: punread[p.id] || 0,
      lastAt: p.last_at,
    })),
    ...servers,
  };
}

const push = (c, ids, event) => { if (ids.length) c.notes.push({ ids, event }); };
const reply = async (c) => json(await state(c));

/**
 * Resolves {with|to} (a person), {party} or {channel} into a chat the caller
 * is in. Every chat route starts here, so a group or a person is one query
 * (each D1 query is a network round trip from the Function).
 */
async function chatOf(c, body, need, { read = false } = {}) {
  if (body.channel != null) return channelChat(c, body.channel, need);
  if (body.party != null) {
    const id = int(body.party);
    const ids = (await c.db.prepare("SELECT user_id FROM party_members WHERE party_id = ?").bind(id).all()).results.map((r) => r.user_id);
    if (!ids.includes(c.user.id)) return { error: fail("You're not in that group.", 403) };
    return { party: id, others: ids.filter((x) => x !== c.user.id) };
  }
  // The person, and whether a block, a friendship or a shared server stands between them and the caller.
  const row = await c.db.prepare("SELECT u.*, "
    + "EXISTS (SELECT 1 FROM blocks WHERE (a = ?1 AND b = u.id) OR (a = u.id AND b = ?1)) AS x_blocked, "
    + "EXISTS (SELECT 1 FROM friends WHERE a = ?1 AND b = u.id) AS x_friend, "
    + "EXISTS (SELECT 1 FROM server_members x JOIN server_members y ON y.server_id = x.server_id AND y.user_id = u.id WHERE x.user_id = ?1) AS x_shared "
    + "FROM users u WHERE u.name = ?2").bind(c.user.id, String((body.with ?? body.to) || "").trim()).first();
  if (!row || row.id === c.user.id) return { error: fail("No one has that username.", 404) };
  const { x_blocked: isBlocked, x_friend: friend, x_shared: shared, ...other } = row;
  if (isBlocked) return { error: fail("You can't message them.", 403) };
  if (!friend && !shared) {
    // The site's own accounts (lx_maint, lx_backup: no password, a test account) write to players
    // in the secret hunt: their DMs can be read, but they don't take replies.
    const system = other.pw_hash == null && other.test_of != null;
    if (system && read) return { other, others: [other.id] };
    if (system) return { error: fail(`${other.name} doesn't read replies.`, 403) };
    return { error: fail("You can message friends and people in your servers.", 403) };
  }
  return { other, others: [other.id] };
}
/** SQL that picks a chat's messages (table alias m), and its values. */
// As pieces that each read from one index: a DM is two (sent, received). One condition with
// "(from = a AND to = b) OR (from = b AND to = a)" read every message on the site.
function chatParts(c, chat) {
  if (chat.channel != null) return [["m.channel_id = ?", [chat.channel]]];
  if (chat.party != null) return [["m.party_id = ?", [chat.party]]];
  const dm = "m.from_id = ? AND m.to_id = ? AND m.party_id IS NULL AND m.channel_id IS NULL";
  return [[dm, [c.user.id, chat.other.id]], [dm, [chat.other.id, c.user.id]]];
}
/** The ids of a chat's messages, picked by `tail` per piece (UNION ALL of the pieces), and its values. */
function chatIds(parts, make) {
  const sql = parts.map(([where]) => make(where)).join(" UNION ALL ");
  return [sql, parts.flatMap(([, args]) => args)];
}
// A reply preview only shows a message from this same chat.
const inChat = (c, chat, r) => (chat.channel != null ? r.channel_id === chat.channel : chat.party != null ? r.party_id === chat.party
  : r.channel_id == null && r.party_id == null && [r.from_id, r.to_id].includes(c.user.id));
const replyPreview = (r) => ({ id: r.id, from: r.from_name, body: r.deleted ? "" : r.body.replace(/^​/, "").slice(0, 120), deleted: !!r.deleted });
/** A message row as the chat routes return it. */
const messageOut = (m, user, replyBy, reacts) => ({
  id: m.id, from: m.from_name, avatar: avatarUrl(m.from_name, m.from_avatar), mine: m.from_id === user.id, created: m.created,
  body: m.deleted ? "" : m.body.replace(/^​/, ""), deleted: !!m.deleted, edited: !m.deleted && m.body.startsWith(EDIT_MARK),
  pinned: !!m.pinned, reply: m.reply_to ? replyBy.get(m.reply_to) || { id: m.reply_to, deleted: true } : null,
  reactions: reacts.map((r) => ({ emoji: r.emoji, n: r.n, mine: !!r.mine, names: String(r.names || "").split(",").slice(0, 30) })),
});
/** Tells everyone in a chat (and the caller's other tabs) that it changed. */
function pushChat(c, chat, event) {
  if (chat.channel != null) push(c, [...chat.others, c.user.id], { ...event, channel: chat.channel, server: chat.server });
  else if (chat.party != null) push(c, [...chat.others, c.user.id], { ...event, party: chat.party });
  else {
    push(c, chat.others, { ...event, dm: c.user.name });
    push(c, [c.user.id], { ...event, dm: chat.other.name });
  }
}
async function chatOfMessage(c, m, need) {
  if (m.channel_id != null) return chatOf(c, { channel: m.channel_id }, need);
  if (m.party_id != null) return chatOf(c, { party: m.party_id });
  if (m.from_id !== c.user.id && m.to_id !== c.user.id) return { error: fail("That message is gone.", 404) };
  const otherId = m.from_id === c.user.id ? m.to_id : m.from_id;
  const other = await c.db.prepare("SELECT * FROM users WHERE id = ?").bind(otherId).first();
  return other ? { other, others: [other.id] } : { error: fail("That message is gone.", 404) };
}

/**
 * Q: server channels linked to `game` get one card for this host's new room:
 * "::room::<game>::<code>::<host>". Pages show it live from the host's presence
 * (same game and room code) and grey it out once the room is gone.
 */
async function postRoomCards(c, game, code) {
  const { db, user, now } = c;
  const channels = (await db.prepare("SELECT ch.id FROM channels ch JOIN server_members m ON m.server_id = ch.server_id AND m.user_id = ? WHERE ch.game = ? AND ch.kind = 'text' LIMIT 10")
    .bind(user.id, game).all()).results;
  if (!channels.length || !(await limit(c, `room:${user.id}`, 12, 3_600_000))) return;
  const body = `::room::${game}::${code}::${user.name}`;
  for (const { id } of channels) {
    const chat = await channelChat(c, id, P.VIEW_CHANNEL | P.SEND_MESSAGES);
    if (chat.error) continue;
    // (the same room coming back, say after a reload, keeps its first card)
    if (await db.prepare("SELECT 1 FROM messages WHERE channel_id = ? AND from_id = ? AND body = ? AND deleted = 0 AND created > ?").bind(id, user.id, body, now - 3_600_000).first()) continue;
    const added = await db.prepare("INSERT INTO messages (from_id, to_id, channel_id, body, created) VALUES (?, 0, ?, ?, ?) RETURNING id").bind(user.id, id, body, now).first();
    const message = messageOut({ id: added.id, from_id: user.id, from_name: user.name, from_avatar: user.avatar, created: now, body, deleted: 0, pinned: 0, reply_to: null }, user, new Map(), []);
    pushChat(c, chat, { t: "msg", from: user.name, id: added.id, prev: 0, message: { ...message, mine: false } });
  }
}

export const socialRoutes = {
  state: reply,

  async sync(c, body) {
    const { user, now } = c;
    const before = visible(presence(user, now));
    const status = STATUSES.has(body.status) ? body.status : user.status;
    const leaving = body.leaving === true;
    // Game fields change only when a tab sends them, so a launcher tab's
    // heartbeat doesn't wipe what a game tab reported.
    const gameTab = "game" in body || leaving;
    const code = leaving ? null : gameTab ? (CODE_RE.test(String(body.worldCode || "")) ? body.worldCode : null) : user.world_code;
    const idle = Number.isSafeInteger(body.idleSince) && body.idleSince <= now && status === "online"
      ? Math.max(body.idleSince, now - 30 * DAY) : null;
    const playing = leaving ? null : gameTab ? (typeof body.playingWith === "string" && body.playingWith.trim() ? body.playingWith.trim() : null) : user.playing_with;
    const game = leaving ? null : gameTab ? (GAME_ID_RE.test(String(body.game || "")) ? body.game : null) : user.game;
    // The host's page names its world; a guest's heartbeats time their stay in it.
    const world = leaving ? null : gameTab ? worldName(body.worldName) : user.world_name;
    // Game tabs send a game only while it runs (not just because the page is open).
    const activity = !game ? null : gameTab ? worldName(body.activity) : user.activity;
    const since = !game ? null : game === user.game && user.game_since && now - user.last_seen < SESSION_GAP_MS ? user.game_since : now;
    let session = null;
    const writes = [];
    if (playing && user.play_session && playing === user.playing_with && now - user.last_seen < SESSION_GAP_MS) {
      session = user.play_session;
      writes.push(c.db.prepare("UPDATE play_sessions SET last = ?, world = COALESCE(world, (SELECT world_name FROM users WHERE id = host_id)) WHERE id = ?").bind(now, session));
    } else if (playing) {
      const host = await userByName(c.db, playing);
      if (host && host.id !== user.id) {
        session = (await c.db.prepare("INSERT INTO play_sessions (a, b, host_id, game, world, started, last) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
          .bind(Math.min(host.id, user.id), Math.max(host.id, user.id), host.id, game || host.game || "minecraft", host.world_name || null, now, now).first()).id;
      }
    }
    // Play time: each heartbeat from the game's own tab adds the time since its
    // last one; a gap longer than a session's starts a new launch. Launcher
    // tabs don't count (they keep showing the game after a tab closes unseen).
    if (game && gameTab) {
      // (per UTC day too, for the Usage page's Most hours: read before play_stats moves `last` on)
      writes.push(c.db.prepare("INSERT INTO play_daily (day, user_id, game, ms) SELECT ?1, ?2, ?3, ?4 - last FROM play_stats "
        + "WHERE user_id = ?2 AND game = ?3 AND ?4 - last BETWEEN 1 AND ?5 ON CONFLICT (day, user_id, game) DO UPDATE SET ms = ms + excluded.ms")
        .bind(new Date(now).toISOString().slice(0, 10), user.id, game, now, SESSION_GAP_MS));
      writes.push(c.db.prepare("INSERT INTO play_stats (user_id, game, first, last, total_ms, launches) VALUES (?1, ?2, ?3, ?3, 0, 1) "
        + "ON CONFLICT (user_id, game) DO UPDATE SET total_ms = total_ms + (CASE WHEN ?3 - last BETWEEN 0 AND ?4 THEN ?3 - last ELSE 0 END), "
        + "launches = launches + (CASE WHEN ?3 - last BETWEEN 0 AND ?4 THEN 0 ELSE 1 END), last = ?3")
        .bind(user.id, game, now, SESSION_GAP_MS));
      // The last thing they were doing in it, for "Resume where you left" (their own pages only).
      if (activity && activity !== user.activity) writes.push(c.db.prepare("UPDATE play_stats SET activity = ? WHERE user_id = ? AND game = ?").bind(activity, user.id, game));
    }
    // Active users per 15 minutes (admin Usage graph): an account counts once in a slot,
    // on its first heartbeat there. Test accounts don't count.
    const SLOT = 900_000;
    if (!leaving && !user.test_of && Math.floor((user.last_seen || 0) / SLOT) !== Math.floor(now / SLOT)) {
      writes.push(c.db.prepare("INSERT INTO active_slots (slot, n) VALUES (?, 1) ON CONFLICT (slot) DO UPDATE SET n = n + 1").bind(Math.floor(now / SLOT)));
    }
    // A custom status that ran out is cleared here, on the next heartbeat.
    const ran = !!user.note && !liveNote(user, now);
    if (ran) writes.push(c.db.prepare("UPDATE users SET note = NULL, note_until = NULL WHERE id = ? AND note_until <= ?").bind(user.id, now));
    writes.push(c.db.prepare("UPDATE users SET status = ?, world_code = ?, last_seen = ?, idle_since = ?, left_site = ?, playing_with = ?, game = ?, world_name = ?, play_session = ?, activity = ?, game_since = ? WHERE id = ?")
      .bind(status, code, now, idle, leaving ? 1 : 0, playing, game, world, session, activity, since, user.id));
    const write = c.db.batch(writes);
    // Q: a new room in a game some channel is linked to gets one "is hosting" card there.
    const newRoom = gameTab && !leaving && status !== "invisible" && code && game && code !== user.world_code;
    const mine = status !== user.status || ran;
    Object.assign(user, { status, world_code: code, last_seen: now, idle_since: idle, left_site: leaving ? 1 : 0, playing_with: playing, game, world_name: world, play_session: session, activity, game_since: since });
    if (ran) Object.assign(user, { note: null, note_until: null });
    // The write, telling the watchers and the reply's reads all go at once: the
    // reply shows this user from the values above, and others from their own rows.
    // Watchers are told only when something they'd see changed (not every heartbeat).
    const others = visible(presence(user, now)) !== before;
    const tell = others || mine ? tellPresence(c, user, { others, mine }) : null;
    // (a light heartbeat, body.beat: the page has the live connection, so no state back)
    const light = body.beat === true && !mine;
    const [, , out] = await Promise.all([write, tell, leaving || light ? null : state(c)]);
    if (newRoom) await postRoomCards(c, game, code).catch((e) => console.warn("room card", e?.message || e));
    return leaving || light ? json({ ok: true, now }) : json(out);
  },

  async avatar(c, body) {
    const avatar = body.avatar === null ? null : String(body.avatar || "");
    if (avatar !== null && (avatar.length > MAX_AVATAR || !AVATAR_RE.test(avatar))) return fail("That picture couldn't be used.");
    await c.db.prepare("UPDATE users SET avatar = ? WHERE id = ?").bind(avatar, c.user.id).run();
    c.user.avatar = avatar;
    await tellPresence(c, c.user);
    return reply(c);
  },

  /**
   * The custom status: {text, until} (until: when it clears, ms; null keeps it
   * until it's cleared). Empty text clears it. Answers with just the caller's
   * own fields: nothing else changed.
   */
  /** Your display name: any characters, up to DISPLAY_MAX (util.js); empty clears it (shows the username). */
  async display_name(c, body) {
    const { db, user } = c;
    const shown = cleanDisplay(body.name);
    if ((user.display_name || null) === shown) return json({ ok: true, displayName: shown });
    await db.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(shown, user.id).run();
    user.display_name = shown;
    return json({ ok: true, displayName: shown });
  },

  async status_note(c, body) {
    const { db, user, now } = c;
    const note = cleanNote(body.text);
    let until = null;
    if (note && body.until != null) {
      until = Number(body.until);
      if (!Number.isSafeInteger(until) || until <= now) return fail("Pick when it clears.");
      until = Math.min(until, now + NOTE_MAX_MS);
    }
    if (note === (liveNote(user, now) || null) && until === (note ? user.note_until || null : null)) return json({ ok: true, note, noteUntil: until });
    await db.prepare("UPDATE users SET note = ?, note_until = ? WHERE id = ?").bind(note, note ? until : null, user.id).run();
    const before = visible(presence(user, now));
    Object.assign(user, { note, note_until: note ? until : null });
    await tellPresence(c, user, { others: visible(presence(user, now)) !== before, mine: true });
    return json({ ok: true, note, noteUntil: note ? until : null });
  },

  async request(c, body) {
    const { db, user, now } = c;
    const other = await userByName(db, body.name);
    if (!other || other.disabled || await blocked(db, user.id, other.id)) return fail("No one has that username.", 404);
    if (other.id === user.id) return fail("That's you.");
    if (await areFriends(db, user.id, other.id)) return fail("You're already friends.");
    const reverse = await db.prepare("SELECT 1 FROM requests WHERE from_id = ? AND to_id = ?").bind(other.id, user.id).first();
    if (reverse) return socialRoutes.respond(c, { name: other.name, accept: true });
    const fresh = now - user.req_window > DAY;
    if (!fresh && user.req_count >= 20) return fail("That's 20 friend requests today. Try again tomorrow.", 429);
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO requests (from_id, to_id, created) VALUES (?, ?, ?)").bind(user.id, other.id, now),
      db.prepare("UPDATE users SET req_count = ?, req_window = ? WHERE id = ?").bind(fresh ? 1 : user.req_count + 1, fresh ? now : user.req_window, user.id),
    ]);
    push(c, [other.id], { t: "sync", request: user.name });
    await addNotice(c, [other.id], "friend", `${user.name} sent you a friend request`, "#/social/friends");
    return reply(c);
  },

  async respond(c, body) {
    const { db, user, now } = c;
    const other = await userByName(db, body.name);
    if (!other) return fail("No one has that username.", 404);
    const pending = await db.prepare("SELECT 1 FROM requests WHERE from_id = ? AND to_id = ?").bind(other.id, user.id).first();
    if (!pending) return fail("That request is gone.", 404);
    const steps = [db.prepare("DELETE FROM requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)")
      .bind(other.id, user.id, user.id, other.id)];
    if (body.accept) {
      steps.push(db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(user.id, other.id, now));
      steps.push(db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(other.id, user.id, now));
    }
    await db.batch(steps);
    push(c, [other.id], { t: "sync" });
    return reply(c);
  },

  async cancel(c, body) {
    const other = await userByName(c.db, body.name);
    if (other) {
      await c.db.prepare("DELETE FROM requests WHERE from_id = ? AND to_id = ?").bind(c.user.id, other.id).run();
      push(c, [other.id], { t: "sync" });
    }
    return reply(c);
  },

  async remove(c, body) {
    const other = await userByName(c.db, body.name);
    if (other) {
      await c.db.prepare("DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)").bind(c.user.id, other.id, other.id, c.user.id).run();
      push(c, [other.id], { t: "sync" });
    }
    return reply(c);
  },

  async block(c, body) {
    const { db, user } = c;
    const other = await userByName(db, body.name);
    if (!other || other.id === user.id) return fail("No one has that username.", 404);
    await db.batch([
      db.prepare("DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)").bind(user.id, other.id, other.id, user.id),
      db.prepare("DELETE FROM requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)").bind(user.id, other.id, other.id, user.id),
      db.prepare("INSERT OR IGNORE INTO blocks (a, b) VALUES (?, ?)").bind(user.id, other.id),
    ]);
    push(c, [other.id], { t: "sync" });
    return reply(c);
  },

  async unblock(c, body) {
    const other = await userByName(c.db, body.name);
    if (other) await c.db.prepare("DELETE FROM blocks WHERE a = ? AND b = ?").bind(c.user.id, other.id).run();
    return reply(c);
  },

  async messages(c, body) {
    const { db, user } = c;
    const chat = await chatOf(c, body, undefined, { read: true });
    if (chat.error) return chat.error;
    const after =Number.isSafeInteger(body.after) ? body.after : 0;
    const since = Number.isSafeInteger(body.since) ? body.since : c.now;
    const before = Number.isSafeInteger(body.before) && body.before > 0 ? body.before : null;
    // The page asked for: new and changed messages since the last look
    // (after/since), or older ones (before). The page, its reactions, its
    // reply previews and the read marks all go in one batch: one round trip.
    // The page's ids, each piece from its index: the newest 60 (past `after`, or before
    // `before`), plus, for a fresh look, anything edited since `since` (messages_updated).
    const parts = chatParts(c, chat);
    const [newIds] = chatIds(parts, (w) => `SELECT id FROM (SELECT m.id FROM messages m WHERE ${w} AND m.id ${before ? "<" : ">"} ? ORDER BY m.id DESC LIMIT 60)`);
    const [editIds] = before ? [""] : chatIds(parts, (w) => `SELECT m.id FROM messages m INDEXED BY messages_updated WHERE m.updated > ? AND ${w}`);
    const ids = before ? newIds : `${newIds} UNION ALL ${editIds}`;
    const page = `FROM messages m JOIN users mu ON mu.id = m.from_id WHERE m.id IN (${ids}) ORDER BY m.id DESC LIMIT 60`;
    // (the values in the order the pieces use them: each new-piece's chat values then its id bound, then each edit-piece's)
    const pageArgs = [...parts.flatMap(([, a]) => [...a, before || after]), ...(before ? [] : parts.flatMap(([, a]) => [since, ...a]))];
    const newest = `(SELECT MAX(id) FROM (SELECT m.id ${page}))`;
    const steps = [
      db.prepare(`SELECT m.*, mu.name AS from_name, mu.avatar AS from_avatar ${page}`).bind(...pageArgs),
      db.prepare(`SELECT r.msg_id, r.emoji, COUNT(*) AS n, MAX(r.user_id = ?) AS mine, GROUP_CONCAT(u.name, ',') AS names FROM reactions r JOIN users u ON u.id = r.user_id WHERE r.msg_id IN (SELECT m.id ${page}) GROUP BY r.msg_id, r.emoji ORDER BY MIN(r.rowid)`)
        .bind(user.id, ...pageArgs),
      db.prepare(`SELECT r.id, r.body, r.deleted, r.channel_id, r.party_id, r.from_id, r.to_id, u.name AS from_name FROM messages r JOIN users u ON u.id = r.from_id WHERE r.id IN (SELECT m.reply_to ${page})`)
        .bind(...pageArgs),
    ];
    // Read up to the newest message on the page (not for older pages); a DM marks the other's messages seen.
    if (chat.channel != null && !before) {
      steps.push(db.prepare(`INSERT INTO channel_reads (user_id, channel_id, last_read) SELECT ?, ?, n FROM (SELECT ${newest} AS n) WHERE n IS NOT NULL `
        + "ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read = MAX(last_read, excluded.last_read)").bind(user.id, chat.channel, ...pageArgs));
    } else if (chat.party != null && !before) {
      steps.push(db.prepare(`UPDATE party_members SET last_read = MAX(last_read, COALESCE(${newest}, 0)) WHERE party_id = ? AND user_id = ? AND ${newest} IS NOT NULL`)
        .bind(...pageArgs, chat.party, user.id, ...pageArgs));
    } else if (chat.other) {
      steps.push(db.prepare("UPDATE messages SET seen = 1 WHERE from_id = ? AND to_id = ? AND party_id IS NULL AND channel_id IS NULL AND seen = 0").bind(chat.other.id, user.id),
        db.prepare("SELECT MAX(id) AS id FROM messages WHERE from_id = ? AND to_id = ? AND party_id IS NULL AND channel_id IS NULL AND seen = 1").bind(user.id, chat.other.id));
    }
    const [rows, reacts, replies, marked, seen] = await db.batch(steps);
    const list = rows.results.reverse();
    let seenUpTo = 0;
    if (chat.other) {
      if (marked.meta?.changes) push(c, [chat.other.id], { t: "seen", dm: user.name });
      seenUpTo = seen.results[0]?.id || 0;
    }
    const replyBy = new Map(replies.results.filter((r) => inChat(c, chat, r)).map((r) => [r.id, replyPreview(r)]));
    return json({
      now: c.now,
      seenUpTo,
      more: list.length === 60,
      perms: chat.perms ?? null,
      messages: list.map((m) => messageOut(m, user, replyBy, reacts.results.filter((r) => r.msg_id === m.id))),
    });
  },

  async send(c, body) {
    const { db, user, now } = c;
    const raw = String(body.body || "");
    const chat = await chatOf(c, { with: body.to, party: body.party, channel: body.channel },
      /^::(imgs?|gif)::/.test(raw) ? P.VIEW_CHANNEL | P.SEND_MESSAGES | P.ATTACH_FILES : P.VIEW_CHANNEL | P.SEND_MESSAGES);
    if (chat.error) return chat.error;
    // A leading U+200B is the edit mark: a new message can't start with one.
    const textBody = raw.trim().replace(/^​+/, "").slice(0, MAX_MESSAGE);
    if (!textBody) return fail("Empty message.");
    if (textBody.startsWith("::gif::") && !GIF_RE.test(textBody)) return fail("That GIF can't be sent.");
    if (textBody.startsWith("::imgs::") && !IMGS_RE.test(textBody)) return fail("Those pictures can't be sent.");
    if (textBody.startsWith("::room::")) return fail("Room cards are posted by the site.");
    if (chat.channel != null && /^::(invite|ask)::/.test(textBody)) return fail("World invites go in DMs and group chats.");
    const replyTo = int(body.reply) || null;
    // One batch: the chat's newest message so far (so the sender knows it
    // missed nothing in between), the insert, which the rate limit (15 in
    // 10 s) guards inside the same query, and the reply's preview.
    const [maxes, maxArgs] = chatIds(chatParts(c, chat), (w) => `SELECT MAX(m.id) AS id FROM messages m WHERE ${w}`);
    const steps = [
      db.prepare(`SELECT MAX(id) AS id FROM (${maxes})`).bind(...maxArgs),
      // (the rate limit counts from messages_sender: only the last 10 s of this sender's)
      db.prepare("INSERT INTO messages (from_id, to_id, party_id, channel_id, reply_to, body, created) SELECT ?, ?, ?, ?, ?, ?, ? "
        + "WHERE (SELECT COUNT(*) FROM messages WHERE from_id = ? AND created > ?) < 15 RETURNING id")
        .bind(user.id, chat.other?.id ?? 0, chat.party ?? null, chat.channel ?? null, replyTo, textBody, now, user.id, now - 10_000),
    ];
    if (replyTo) {
      steps.push(db.prepare("SELECT r.id, r.body, r.deleted, r.channel_id, r.party_id, r.from_id, r.to_id, u.name AS from_name FROM messages r JOIN users u ON u.id = r.from_id WHERE r.id = ?").bind(replyTo));
    }
    const [prev, added, replied] = await db.batch(steps);
    const id = added.results[0]?.id;
    if (!id) return fail("Slow down a little.", 429);
    let mentioned = [];
    if (chat.channel != null) mentioned = await recordMentions(c, chat, id, textBody);
    // AI / AJ: invites, DMs and mentions go to the notification centre (and push when they're away).
    const who = user.display_name || user.name;
    if (mentioned.length) await addNotice(c, mentioned, "mention", `${who} mentioned you in #${chat.chan?.name || "a channel"}`, "#/social");
    else if (chat.other) {
      const invite = textBody.startsWith("::invite::");
      await addNotice(c, [chat.other.id], invite ? "invite" : "dm", invite ? `${who} invited you to play` : `New message from ${who}`, `#/social/dm/${encodeURIComponent(user.name)}`);
    }
    // The new message as `messages` would list it, so the sender shows it without asking again,
    // and the others' tabs show it straight from the live event (`prev` lets them spot a gap).
    const replyBy = new Map((replied?.results || []).filter((r) => inChat(c, chat, r)).map((r) => [r.id, replyPreview(r)]));
    const message = messageOut({ id, from_id: user.id, from_name: user.name, from_avatar: user.avatar, created: now, body: textBody, deleted: 0, pinned: 0, reply_to: replyTo }, user, replyBy, []);
    const prevId = prev.results[0]?.id || 0;
    pushChat(c, chat, { t: "msg", from: user.name, id, prev: prevId, message: { ...message, mine: false } });
    if (mentioned.length) push(c, mentioned, { t: "mention", from: user.name, channel: chat.channel, server: chat.server });
    return json({ ok: true, id, prev: prevId, message });
  },

  async edit(c, body) {
    const m = await c.db.prepare("SELECT * FROM messages WHERE id = ? AND from_id = ? AND deleted = 0").bind(int(body.id), c.user.id).first();
    const chat = m && await chatOfMessage(c, m, P.VIEW_CHANNEL);
    const textBody = String(body.body || "").trim().slice(0, MAX_MESSAGE);
    if (!m || chat.error || m.body.startsWith("::")) return fail("You can't edit that message.", 403);
    if (!textBody) return socialRoutes.delete(c, body);
    // Edits are marked by a leading U+200B the client strips; reactions also
    // bump "updated", so updated alone can't mean "edited".
    await c.db.prepare("UPDATE messages SET body = ?, updated = ? WHERE id = ?").bind(EDIT_MARK + textBody, c.now, m.id).run();
    pushChat(c, chat, { t: "edit" });
    return json({ ok: true });
  },

  async delete(c, body) {
    const m = await c.db.prepare("SELECT * FROM messages WHERE id = ? AND deleted = 0").bind(int(body.id)).first();
    if (!m) return fail("That message is gone.", 404);
    const mine = m.from_id === c.user.id;
    const chat = await chatOfMessage(c, m, mine ? P.VIEW_CHANNEL : P.VIEW_CHANNEL | P.MANAGE_MESSAGES);
    if (chat.error || (!mine && m.channel_id == null)) return fail("You can't delete that message.", 403);
    await c.db.batch([
      c.db.prepare("UPDATE messages SET body = '', deleted = 1, pinned = 0, updated = ? WHERE id = ?").bind(c.now, m.id),
      c.db.prepare("DELETE FROM reactions WHERE msg_id = ?").bind(m.id),
      c.db.prepare("DELETE FROM mentions WHERE msg_id = ?").bind(m.id),
    ]);
    pushChat(c, chat, { t: "edit" });
    return json({ ok: true });
  },

  // /purge: a channel's newest messages, deleted as one (Manage Messages).
  async purge(c, body) {
    const count = int(body.count);
    if (!Number.isSafeInteger(count) || count < 1 || count > PURGE_MAX) return fail(`Purge 1 to ${PURGE_MAX} messages at a time.`);
    if (body.channel == null) return fail("Purge works in server channels.");
    const chat = await chatOf(c, { channel: body.channel }, P.VIEW_CHANNEL | P.MANAGE_MESSAGES);
    if (chat.error) return chat.error;
    const ids = (await c.db.prepare("SELECT id FROM messages WHERE channel_id = ? AND deleted = 0 ORDER BY id DESC LIMIT ?").bind(chat.channel, count).all()).results.map((r) => r.id);
    if (!ids.length) return json({ ok: true, n: 0 });
    const list = JSON.stringify(ids);
    await c.db.batch([
      c.db.prepare("UPDATE messages SET body = '', deleted = 1, pinned = 0, updated = ? WHERE id IN (SELECT value FROM json_each(?))").bind(c.now, list),
      c.db.prepare("DELETE FROM reactions WHERE msg_id IN (SELECT value FROM json_each(?))").bind(list),
      c.db.prepare("DELETE FROM mentions WHERE msg_id IN (SELECT value FROM json_each(?))").bind(list),
    ]);
    pushChat(c, chat, { t: "edit" });
    return json({ ok: true, n: ids.length });
  },

  async react(c, body) {
    const { db, user } = c;
    if (!isEmoji(body.emoji)) return fail("That isn't an emoji.");
    const m = await db.prepare("SELECT * FROM messages WHERE id = ? AND deleted = 0").bind(int(body.id)).first();
    if (!m) return fail("That message is gone.", 404);
    const had = await db.prepare("SELECT 1 FROM reactions WHERE msg_id = ? AND user_id = ? AND emoji = ?").bind(m.id, user.id, body.emoji).first();
    const chat = await chatOfMessage(c, m, had ? P.VIEW_CHANNEL : P.VIEW_CHANNEL | P.ADD_REACTIONS);
    if (chat.error) return chat.error;
    if (!had) {
      const kinds = await db.prepare("SELECT COUNT(DISTINCT emoji) AS n, MAX(emoji = ?) AS has FROM reactions WHERE msg_id = ?").bind(body.emoji, m.id).first();
      if (!kinds.has && kinds.n >= MAX_REACTIONS) return fail(`Messages can have up to ${MAX_REACTIONS} different reactions.`);
    }
    await db.batch([
      db.prepare("UPDATE messages SET updated = ? WHERE id = ?").bind(c.now, m.id),
      had ? db.prepare("DELETE FROM reactions WHERE msg_id = ? AND user_id = ? AND emoji = ?").bind(m.id, user.id, body.emoji)
        : db.prepare("INSERT INTO reactions (msg_id, user_id, emoji) VALUES (?, ?, ?)").bind(m.id, user.id, body.emoji),
    ]);
    pushChat(c, chat, { t: "edit" });
    return json({ ok: true });
  },

  async typing(c, body) {
    const chat = await chatOf(c, body, P.VIEW_CHANNEL | P.SEND_MESSAGES);
    if (chat.error) return chat.error;
    if (chat.channel != null) push(c, chat.others, { t: "typing", channel: chat.channel, from: c.user.name });
    else if (chat.party != null) push(c, chat.others, { t: "typing", party: chat.party, from: c.user.name });
    else push(c, chat.others, { t: "typing", dm: c.user.name, from: c.user.name });
    return json({ ok: true });
  },

  async image(c, body) {
    const data = String(body.data || "");
    if (data.length > MAX_IMAGE || !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(data)) return fail("That image is too big or not a picture.");
    const recent = await c.db.prepare("SELECT COUNT(*) AS n FROM images WHERE owner = ? AND created > ?").bind(c.user.id, c.now - 3_600_000).first();
    if (recent.n >= 30) return fail("That's a lot of pictures. Try again in a bit.", 429);
    const id = randomKey().slice(0, 32);
    await c.db.prepare("INSERT INTO images (id, owner, data, created) VALUES (?, ?, ?, ?)").bind(id, c.user.id, data, c.now).run();
    return json({ id });
  },

  async profile(c, body) {
    const { db, user } = c;
    // The person and whether they're a friend or share a server with the
    // caller in one query, then everything the page shows in one batch.
    const row = await db.prepare("SELECT u.*, EXISTS (SELECT 1 FROM friends WHERE a = ?1 AND b = u.id) AS x_friend, "
      + "EXISTS (SELECT 1 FROM server_members x JOIN server_members y ON y.server_id = x.server_id AND y.user_id = u.id WHERE x.user_id = ?1) AS x_shared, "
      + "EXISTS (SELECT 1 FROM blocks WHERE (a = ?1 AND b = u.id) OR (a = u.id AND b = ?1)) AS x_blocked "
      + "FROM users u WHERE u.name = ?2").bind(user.id, String(body.name || "").trim()).first();
    if (!row || row.disabled) return fail("No one has that username.", 404);
    const { x_friend: isFriend, x_shared: shared, x_blocked: isBlocked, ...other } = row;
    const friend = !!isFriend;
    if (other.id !== user.id && !friend && !shared) return fail("You can see profiles of friends and people in your servers.", 403);
    const [mutual, together, since, servers, tags, ...stats] = await db.batch([
      db.prepare("SELECT u.name FROM friends f1 JOIN friends f2 ON f2.b = f1.b AND f2.a = ? JOIN users u ON u.id = f1.b WHERE f1.a = ? ORDER BY u.name").bind(other.id, user.id),
      // Each world the two played in together: whose it is, which game, how long and how often.
      db.prepare("SELECT s.game, s.world, u.name AS host, COUNT(*) AS sessions, SUM(s.last - s.started) AS ms, MIN(s.started) AS first, MAX(s.last) AS last "
        + "FROM play_sessions s JOIN users u ON u.id = s.host_id WHERE s.a = ? AND s.b = ? GROUP BY s.host_id, s.game, s.world ORDER BY last DESC LIMIT 50")
        .bind(Math.min(user.id, other.id), Math.max(user.id, other.id)),
      db.prepare("SELECT created FROM friends WHERE a = ? AND b = ?").bind(user.id, other.id),
      db.prepare("SELECT s.name FROM server_members x JOIN server_members y ON y.server_id = x.server_id AND y.user_id = ? JOIN servers s ON s.id = x.server_id WHERE x.user_id = ? AND s.general = 0").bind(other.id, user.id),
      db.prepare("SELECT v FROM settings WHERE k = ?").bind(SEQUEL_TAGS_KEY),
      ...profileSteps(db, other.id),
    ]);
    return json({
      ...(isBlocked ? unnoted(presence(other, c.now)) : presence(other, c.now)), friend,
      mutual: mutual.results.map((r) => r.name), mutualServers: servers.results.map((r) => r.name),
      together: together.results, since: since.results[0]?.created || null, joined: other.created,
      // (the Horizon Server's Sequel: "owner" and/or "smith", shown as tags by the name)
      sequel: sequelTags(tags.results[0]?.v, other.name),
      test: !!other.test_of,
      // (their chosen cover art and pinned game, from their prefs: auth.js PREF_SHAPE)
      showcase: showcaseOf(other),
      ...profileFrom(stats),
    });
  },

  async kick(c, body) {
    const other = await userByName(c.db, body.name);
    if (!other || other.playing_with !== c.user.name) return fail("They aren't in your world.", 404);
    push(c, [other.id], { t: "kick", from: c.user.name });
    return json({ ok: true });
  },

  async party_create(c, body) {
    const { db, user, now } = c;
    const name = text(body.name, 32);
    if (!name) return fail("Give the group a name.");
    const names = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].slice(0, PARTY_MAX - 1);
    const ids = [];
    for (const n of names) {
      const u = await userByName(db, n);
      if (u && await areFriends(db, user.id, u.id)) ids.push(u.id);
    }
    if (!ids.length) return fail("Pick at least one friend.");
    const res = await db.prepare("INSERT INTO parties (name, owner, created) VALUES (?, ?, ?)").bind(name, user.id, now).run();
    const pid = res.meta.last_row_id;
    await db.batch([user.id, ...ids].map((id) => db.prepare("INSERT OR IGNORE INTO party_members (party_id, user_id) VALUES (?, ?)").bind(pid, id)));
    push(c, ids, { t: "sync" });
    return json({ party: pid, ...(await state(c)) });
  },

  async party_rename(c, body) {
    const chat = await chatOf(c, { party: body.id });
    if (chat.error) return chat.error;
    const name = text(body.name, 32);
    if (!name) return fail("Give the group a name.");
    await c.db.prepare("UPDATE parties SET name = ? WHERE id = ?").bind(name, chat.party).run();
    push(c, [...chat.others], { t: "sync" });
    return reply(c);
  },

  async party_add(c, body) {
    const { db, user } = c;
    const chat = await chatOf(c, { party: body.id });
    if (chat.error) return chat.error;
    const other = await userByName(db, body.name);
    if (!other || !(await areFriends(db, user.id, other.id))) return fail("You can only add your friends.");
    if (chat.others.length + 1 >= PARTY_MAX) return fail(`Groups hold up to ${PARTY_MAX} people.`);
    await db.prepare("INSERT OR IGNORE INTO party_members (party_id, user_id) VALUES (?, ?)").bind(chat.party, other.id).run();
    push(c, [...chat.others, other.id], { t: "sync" });
    return reply(c);
  },

  async party_leave(c, body) {
    const { db, user } = c;
    const chat = await chatOf(c, { party: body.id });
    if (chat.error) return chat.error;
    const steps = [db.prepare("DELETE FROM party_members WHERE party_id = ? AND user_id = ?").bind(chat.party, user.id)];
    if (!chat.others.length) {
      steps.push(db.prepare("DELETE FROM reactions WHERE msg_id IN (SELECT id FROM messages WHERE party_id = ?)").bind(chat.party));
      steps.push(db.prepare("DELETE FROM messages WHERE party_id = ?").bind(chat.party));
      steps.push(db.prepare("DELETE FROM parties WHERE id = ?").bind(chat.party));
    }
    await db.batch(steps);
    push(c, chat.others, { t: "sync" });
    return reply(c);
  },
};

export { chatOf };
