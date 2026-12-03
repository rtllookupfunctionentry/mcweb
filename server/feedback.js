// Feedback: support requests, game and feature suggestions and bug reports.
// Players send them from the Feedback tab and see their own; admins with the
// "feedback" permission (Admin > Feedback) see everyone's, set a status and
// reply. A submission is a short thread (feedback_msgs) both sides can add to.
// Bodies are plain text; nothing is ever rendered as HTML.
import { adminPerms } from "./auth.js";
import { HEAD_ADMIN_ID, audit, avatarUrl, fail, int, json, limit, text } from "./util.js";

// In-game feedback from the Horizon Server by someone with no account here is
// filed under user id 0 (server/sequel.js hzSequelFeedback): no account has it.
const HORIZON_FEEDBACK_USER = 0;
const nameless = (userId) => (userId === HORIZON_FEEDBACK_USER ? "Horizon Server" : "Deleted account");

export const FEEDBACK_KINDS = ["support", "game", "feature", "bug", "other"];
export const FEEDBACK_STATUSES = ["open", "progress", "done", "declined"];
const TITLE_MAX = 100;
const BODY_MAX = 4000;
const HOUR = 3_600_000;

const canSee = async (c) => {
  const perms = await adminPerms(c.db, c.user);
  return perms === null || perms.includes("feedback");
};

/** Everyone who reads feedback: the head admin and admins granted it. */
async function staffIds(db) {
  const rows = (await db.prepare("SELECT user_id FROM admin_grants WHERE perm = 'feedback'").all()).results;
  return [...new Set([HEAD_ADMIN_ID, ...rows.map((r) => r.user_id)])];
}

const row = (r) => ({
  id: r.id, kind: r.kind, title: r.title, body: r.body, status: r.status, created: r.created, updated: r.updated,
  unread: !!r.player_unread, adminUnread: !!r.admin_unread, msgs: r.msgs ?? 0,
  ...(r.name !== undefined ? { by: { id: r.user_id, name: r.name, avatar: avatarUrl(r.name, r.avatar) } } : {}),
});

async function thread(db, id) {
  return (await db.prepare(
    "SELECT m.id, m.staff, m.body, m.at, u.name, u.avatar FROM feedback_msgs m LEFT JOIN users u ON u.id = m.user_id WHERE m.feedback_id = ? ORDER BY m.id",
  ).bind(id).all()).results.map((m) => ({ id: m.id, staff: !!m.staff, body: m.body, at: m.at, name: m.name || "Deleted account", avatar: avatarUrl(m.name, m.avatar) }));
}

const MSG_COUNT = "(SELECT COUNT(*) FROM feedback_msgs m WHERE m.feedback_id = f.id) AS msgs";

export const feedbackRoutes = {
  // ---- players ----
  async feedback_submit(c, body) {
    const kind = FEEDBACK_KINDS.includes(body.kind) ? body.kind : null;
    const title = text(body.title, TITLE_MAX);
    const msg = text(body.body, BODY_MAX);
    if (!kind) return fail("Pick what kind of feedback this is.");
    if (title.length < 3) return fail("Give it a short title.");
    if (msg.length < 5) return fail("Say a little more in the details.");
    if (!(await limit(c, `feedback:${c.user.id}`, 6, HOUR))) return fail("You've sent a lot of feedback this hour. Try again later.", 429);
    const r = await c.db.prepare("INSERT INTO feedback (user_id, kind, title, body, created, updated) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
      .bind(c.user.id, kind, title, msg, c.now, c.now).first();
    c.notes.push({ ids: await staffIds(c.db), event: { t: "feedback_new", id: r.id, from: c.user.name, title } });
    return json({ id: r.id });
  },

  async feedback_mine(c) {
    const rows = (await c.db.prepare(`SELECT f.*, ${MSG_COUNT} FROM feedback f WHERE f.user_id = ? ORDER BY f.updated DESC, f.id DESC LIMIT 200`)
      .bind(c.user.id).all()).results;
    return json({ items: rows.map(row) });
  },

  /** One of your own submissions with its thread (and it's marked read). */
  async feedback_thread(c, body) {
    const id = int(body.id);
    const staff = await canSee(c);
    const f = await c.db.prepare("SELECT f.*, u.name, u.avatar FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?").bind(id).first();
    if (!f || (f.user_id !== c.user.id && !staff)) return fail("No such feedback.", 404);
    const mine = f.user_id === c.user.id;
    if (mine && f.player_unread) await c.db.prepare("UPDATE feedback SET player_unread = 0 WHERE id = ?").bind(id).run();
    else if (!mine && f.admin_unread) await c.db.prepare("UPDATE feedback SET admin_unread = 0 WHERE id = ?").bind(id).run();
    return json({ item: row({ ...f, name: f.name ?? nameless(f.user_id) }), msgs: await thread(c.db, id) });
  },

  /** Adds to a thread: the player on their own, or an admin on anyone's. */
  async feedback_reply(c, body) {
    const id = int(body.id);
    const msg = text(body.body, BODY_MAX);
    if (msg.length < 1) return fail("Write a message first.");
    const f = await c.db.prepare("SELECT id, user_id, title, status FROM feedback WHERE id = ?").bind(id).first();
    const mine = f && f.user_id === c.user.id;
    const staff = f && !mine && await canSee(c);
    if (!f || (!mine && !staff)) return fail("No such feedback.", 404);
    if (!(await limit(c, `feedback_msg:${c.user.id}`, staff ? 120 : 30, HOUR))) return fail("Slow down a little, then try again.", 429);
    // A player writing on a closed request opens it again.
    const reopen = mine && (f.status === "done" || f.status === "declined");
    await c.db.batch([
      c.db.prepare("INSERT INTO feedback_msgs (feedback_id, user_id, staff, body, at) VALUES (?, ?, ?, ?, ?)").bind(id, c.user.id, staff ? 1 : 0, msg, c.now),
      staff
        ? c.db.prepare("UPDATE feedback SET updated = ?, player_unread = 1, admin_unread = 0 WHERE id = ?").bind(c.now, id)
        : c.db.prepare(`UPDATE feedback SET updated = ?, admin_unread = 1${reopen ? ", status = 'open'" : ""} WHERE id = ?`).bind(c.now, id),
    ]);
    if (staff) {
      await audit(c, "admin.feedback_reply", "feedback", id, null);
      c.notes.push({ ids: [f.user_id], event: { t: "feedback", id, title: f.title } });
    } else {
      c.notes.push({ ids: await staffIds(c.db), event: { t: "feedback_new", id, from: c.user.name, title: f.title, reply: true } });
    }
    return json({ msgs: await thread(c.db, id) });
  },

  // ---- admins ----
  async admin_feedback(c, body) {
    if (!(await canSee(c))) return fail("You don't have permission to do that.", 403);
    const status = FEEDBACK_STATUSES.includes(body.status) ? body.status : null; // null = all
    const kind = FEEDBACK_KINDS.includes(body.kind) ? body.kind : null;
    const before = int(body.before) || Number.MAX_SAFE_INTEGER;
    const beforeId = int(body.beforeId) || Number.MAX_SAFE_INTEGER;
    const where = ["(f.updated < ? OR (f.updated = ? AND f.id < ?))"];
    const args = [before, before, beforeId];
    if (status) { where.push("f.status = ?"); args.push(status); }
    if (kind) { where.push("f.kind = ?"); args.push(kind); }
    const [rows, counts] = await c.db.batch([
      c.db.prepare(`SELECT f.*, u.name, u.avatar, ${MSG_COUNT} FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE ${where.join(" AND ")} ORDER BY f.updated DESC, f.id DESC LIMIT 50`).bind(...args),
      c.db.prepare("SELECT status, COUNT(*) AS n, SUM(admin_unread) AS unread FROM feedback GROUP BY status"),
    ]);
    return json({
      items: rows.results.map((r) => row({ ...r, name: r.name ?? nameless(r.user_id) })),
      counts: Object.fromEntries(counts.results.map((r) => [r.status, { n: r.n, unread: r.unread || 0 }])),
    });
  },

  async admin_feedback_status(c, body) {
    if (!(await canSee(c))) return fail("You don't have permission to do that.", 403);
    const id = int(body.id);
    const status = FEEDBACK_STATUSES.includes(body.status) ? body.status : null;
    if (!status) return fail("Unknown status.");
    const f = await c.db.prepare("SELECT id, user_id, title, status FROM feedback WHERE id = ?").bind(id).first();
    if (!f) return fail("No such feedback.", 404);
    if (f.status === status) return json({ ok: true });
    await c.db.prepare("UPDATE feedback SET status = ?, updated = ?, player_unread = 1 WHERE id = ?").bind(status, c.now, id).run();
    await audit(c, "admin.feedback_status", "feedback", id, { from: f.status, to: status });
    c.notes.push({ ids: [f.user_id], event: { t: "feedback", id, title: f.title, status } });
    return json({ ok: true });
  },

  async admin_feedback_delete(c, body) {
    if (!(await canSee(c))) return fail("You don't have permission to do that.", 403);
    const id = int(body.id);
    const f = await c.db.prepare("SELECT id, title, user_id FROM feedback WHERE id = ?").bind(id).first();
    if (!f) return fail("No such feedback.", 404);
    await c.db.batch([
      c.db.prepare("DELETE FROM feedback_msgs WHERE feedback_id = ?").bind(id),
      c.db.prepare("DELETE FROM feedback WHERE id = ?").bind(id),
    ]);
    await audit(c, "admin.feedback_delete", "feedback", id, { title: f.title });
    return json({ ok: true });
  },
};
