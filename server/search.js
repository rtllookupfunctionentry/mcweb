// Message search (Discord's search bar) and the mentions inbox.
//
// search: a server's text channels you can read (or one of them: in:), a DM or a group chat.
// Filters: words (all must appear), from:, mentions:, has: (link, image, gif, embed, video),
// pinned:, before: / after: / during: (a day), sorted newest or oldest, 25 a page with the total.
import { P, channelPerms } from "./perms.js";
import { loadServer } from "./servers.js";
import { avatarUrl, fail, int, json, userByName } from "./util.js";

const PAGE = 25;
const EDIT_MARK = "​";
const has = (perms, bit) => (perms & bit) === bit;
// LIKE with % and _ taken literally.
const likeOf = (s) => "%" + String(s).replace(/[\\%_]/g, (ch) => "\\" + ch) + "%";
const LIKE = " LIKE ? ESCAPE '\\'";

const HAS = {
  link: "(m.body LIKE '%http://%' OR m.body LIKE '%https://%')",
  image: "(m.body LIKE '::img::%' OR m.body LIKE '%.png%' OR m.body LIKE '%.jpg%' OR m.body LIKE '%.jpeg%' OR m.body LIKE '%.webp%')",
  gif: "(m.body LIKE '::gif::%' OR m.body LIKE '%.gif%')",
  video: "(m.body LIKE '%.mp4%' OR m.body LIKE '%.webm%' OR m.body LIKE '%.mov%')",
  embed: "(m.body LIKE '%http://%' OR m.body LIKE '%https://%' OR m.body LIKE '::gif::%')",
  file: "(m.body LIKE '::img::%')",
};

/** The channels of a server the caller can read, as id -> channel row. */
async function readable(c, serverId) {
  const ctx = await loadServer(c.db, serverId, false);
  if (!ctx || !ctx.memberIds.has(c.user.id)) return null;
  const out = new Map();
  for (const ch of ctx.channels) {
    if (ch.kind === "text" && has(channelPerms(ctx, c.user.id, ch), P.VIEW_CHANNEL | P.READ_HISTORY)) out.set(ch.id, ch);
  }
  return { ctx, channels: out };
}

const dayStart = (s) => {
  if (Number.isSafeInteger(s) && s > 0) return s; // (the page sends its own local midnight)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return Number.isFinite(t) ? t : null;
};

export const searchRoutes = {
  async search(c, body) {
    const { db, user } = c;
    const where = ["m.deleted = 0"];
    const args = [];
    let channels = null;
    let joined = "";
    // Scope: a server (optionally one channel), a group, or a DM.
    if (body.server != null) {
      const r = await readable(c, int(body.server));
      if (!r) return fail("You're not in that server.", 404);
      channels = r.channels;
      let ids = [...channels.keys()];
      if (body.channel != null) ids = ids.filter((id) => id === int(body.channel));
      if (!ids.length) return json({ total: 0, results: [], page: 0, pages: 0 });
      where.push(`m.channel_id IN (${ids.map(() => "?").join(",")})`);
      args.push(...ids);
      // (only what was said after you joined, like the channel itself shows)
      joined = " AND m.created > (SELECT joined FROM server_members WHERE server_id = ? AND user_id = ?)";
    } else if (body.party != null) {
      const id = int(body.party);
      const inIt = await db.prepare("SELECT 1 FROM party_members WHERE party_id = ? AND user_id = ?").bind(id, user.id).first();
      if (!inIt) return fail("You're not in that group.", 403);
      where.push("m.party_id = ?");
      args.push(id);
    } else {
      const other = await userByName(db, body.with);
      if (!other) return fail("No one has that username.", 404);
      where.push("m.party_id IS NULL AND m.channel_id IS NULL AND ((m.from_id = ? AND m.to_id = ?) OR (m.from_id = ? AND m.to_id = ?))");
      args.push(user.id, other.id, other.id, user.id);
    }
    // Words: every one must be in the message (case doesn't matter).
    const words = String(body.q || "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
    for (const w of words) { where.push("m.body" + LIKE); args.push(likeOf(w.slice(0, 80))); }
    if (body.from) {
      const who = await db.prepare("SELECT id FROM users WHERE name = ? COLLATE NOCASE").bind(String(body.from).trim()).first();
      if (!who) return json({ total: 0, results: [], page: 0, pages: 0 });
      where.push("m.from_id = ?");
      args.push(who.id);
    }
    if (body.mentions) { where.push("m.body" + LIKE); args.push(likeOf("@" + String(body.mentions).slice(0, 48))); }
    for (const k of [].concat(body.has || []).slice(0, 4)) if (HAS[k]) where.push(HAS[k]);
    if (body.pinned === true) where.push("m.pinned = 1");
    const before = dayStart(body.before), after = dayStart(body.after), during = dayStart(body.during);
    if (before != null) { where.push("m.created < ?"); args.push(before); }
    if (after != null) { where.push("m.created >= ?"); args.push(after + 86_400_000); }
    if (during != null) { where.push("m.created >= ? AND m.created < ?"); args.push(during, during + 86_400_000); }
    if (words.length + (body.from ? 1 : 0) + (body.mentions ? 1 : 0) + [].concat(body.has || []).length + (body.pinned ? 1 : 0) + [before, after, during].filter((x) => x != null).length === 0) {
      return fail("Type something to search for.");
    }
    const page = Math.max(0, Math.min(40, int(body.page) || 0));
    const order = body.sort === "old" ? "ASC" : "DESC";
    const joinArgs = joined ? [int(body.server), user.id] : [];
    const sql = `FROM messages m JOIN users u ON u.id = m.from_id WHERE ${where.join(" AND ")}${joined}`;
    const [rows, count] = await db.batch([
      db.prepare(`SELECT m.id, m.body, m.created, m.pinned, m.channel_id, m.reply_to, u.name AS from_name, u.avatar AS from_avatar ${sql} ORDER BY m.id ${order} LIMIT ${PAGE} OFFSET ${page * PAGE}`).bind(...args, ...joinArgs),
      db.prepare(`SELECT COUNT(*) AS n ${sql}`).bind(...args, ...joinArgs),
    ]);
    const total = count.results[0]?.n || 0;
    return json({
      total, page, pages: Math.ceil(total / PAGE),
      results: rows.results.map((m) => ({
        id: m.id, from: m.from_name, avatar: avatarUrl(m.from_name, m.from_avatar), created: m.created, pinned: !!m.pinned,
        body: m.body.replace(/^​/, ""), edited: m.body.startsWith(EDIT_MARK), channel: m.channel_id ?? null,
        channelName: m.channel_id != null ? channels?.get(m.channel_id)?.name || null : null, reply: !!m.reply_to,
      })),
    });
  },

  /** Recent @mentions of you in servers (newest first), where you can still read them. */
  async inbox(c, body) {
    const { db, user } = c;
    const before = int(body.before) || 0;
    const rows = (await db.prepare("SELECT m.id, m.body, m.created, m.channel_id, ch.server_id, ch.name AS channel_name, s.name AS server_name, s.icon AS server_icon, "
      + "u.name AS from_name, u.avatar AS from_avatar, (mn.msg_id > COALESCE(cr.last_read, 0)) AS unread "
      + "FROM mentions mn JOIN messages m ON m.id = mn.msg_id JOIN channels ch ON ch.id = mn.channel_id JOIN servers s ON s.id = ch.server_id "
      + "JOIN server_members sm ON sm.server_id = ch.server_id AND sm.user_id = mn.user_id "
      + "JOIN users u ON u.id = m.from_id LEFT JOIN channel_reads cr ON cr.channel_id = mn.channel_id AND cr.user_id = mn.user_id "
      + `WHERE mn.user_id = ? AND m.deleted = 0${before ? " AND mn.msg_id < ?" : ""} ORDER BY mn.msg_id DESC LIMIT 40`)
      .bind(user.id, ...(before ? [before] : [])).all()).results;
    // (a channel you can't see any more drops out)
    const servers = new Map();
    const out = [];
    for (const r of rows) {
      if (!servers.has(r.server_id)) servers.set(r.server_id, await readable(c, r.server_id));
      if (!servers.get(r.server_id)?.channels.has(r.channel_id)) continue;
      out.push({ id: r.id, from: r.from_name, avatar: avatarUrl(r.from_name, r.from_avatar), created: r.created, body: r.body.replace(/^​/, ""),
        channel: r.channel_id, channelName: r.channel_name, server: r.server_id, serverName: r.server_name, unread: !!r.unread });
    }
    return json({ mentions: out, more: rows.length === 40, next: rows[rows.length - 1]?.id || 0 });
  },
};
