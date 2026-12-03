// V: server invite links, "<site>/invite/CODE". A code is 6 random characters
// or a custom name (3-32 letters and numbers, one per name site-wide, any case).
// The same D1 serves every address the site runs on, so a link works on all.
import { P, basePerms } from "./perms.js";
import { loadServer } from "./servers.js";
import { fail, int, json, limit, text } from "./util.js";

const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_RE = /^[A-Za-z0-9]{3,32}$/;
const EXPIRES = { "30m": 30 * 60_000, "1h": 3_600_000, "6h": 6 * 3_600_000, "1d": 86_400_000, "7d": 7 * 86_400_000, never: null };
const USES = [1, 5, 10, 25, 50, 100, 0];
const RESERVED = new Set(["admin", "api", "invite", "invites", "status", "support", "login", "signin", "signup", "register", "help", "official", "staff", "mod", "mods", "moderator", "launcher", "games", "settings", "library", "social", "mcweb", "owner", "root", "system", "www"]);
const LINKS_MAX = 25;
const MAX_MEMBERS = 200;
const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Why a link can't be used, as a plain sentence, or null. */
export const linkProblem = (link, now) => (!link ? "That invite link doesn't exist."
  : link.revoked ? "That invite link was turned off."
  : link.expires && link.expires <= now ? "That invite link has expired."
  : link.max_uses && link.uses >= link.max_uses ? "That invite link has been used up." : null);

async function canManage(c, serverId) {
  const ctx = await loadServer(c.db, serverId, false);
  if (!ctx?.memberIds.has(c.user.id)) return { error: fail("You're not in that server.", 404) };
  if (ctx.server.general) return { error: fail("Everyone is in the General Server, always.", 409) };
  if (!(basePerms(ctx, c.user.id) & P.CREATE_INVITE)) return { error: fail("You can't make invite links here.", 403) };
  return { ctx, manager: !!(basePerms(ctx, c.user.id) & P.MANAGE_SERVER) };
}

/** What anyone holding the link sees: the server's name, picture and size. */
async function card(c, code, userId) {
  const link = CODE_RE.test(code) ? await c.db.prepare("SELECT * FROM invite_links WHERE code = ?").bind(code).first() : null;
  const problem = linkProblem(link, c.now);
  if (!link) return { ok: false, problem };
  const [server, counts, member] = await c.db.batch([
    c.db.prepare("SELECT id, name, icon FROM servers WHERE id = ?").bind(link.server_id),
    c.db.prepare("SELECT COUNT(*) AS members, SUM(CASE WHEN u.left_site = 0 AND u.status != 'invisible' AND u.last_seen > ? THEN 1 ELSE 0 END) AS online "
      + "FROM server_members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ?").bind(c.now - 120_000, link.server_id),
    c.db.prepare("SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?").bind(link.server_id, userId || 0),
  ]);
  const s = server.results[0];
  if (!s) return { ok: false, problem: "That server is gone." };
  const isMember = !!member.results[0];
  return {
    ok: !problem || isMember, problem: isMember ? null : problem, code: link.code, member: isMember,
    server: { id: isMember ? s.id : undefined, name: s.name, icon: s.icon || null, members: counts.results[0].members, online: counts.results[0].online || 0 },
  };
}

export const inviteRoutes = {
  async invite_link_create(c, body) {
    const { db, user, now } = c;
    const { ctx, error } = await canManage(c, body.id);
    if (error) return error;
    if (!(body.expires in EXPIRES)) return fail("Pick when it expires.");
    const maxUses = int(body.maxUses);
    if (!USES.includes(maxUses)) return fail("Pick how many times it can be used.");
    const live = await db.prepare("SELECT COUNT(*) AS n FROM invite_links WHERE server_id = ? AND revoked = 0 AND (expires IS NULL OR expires > ?) AND (max_uses IS NULL OR uses < max_uses)")
      .bind(ctx.server.id, now).first();
    if (live.n >= LINKS_MAX) return fail(`A server can have ${LINKS_MAX} working links. Revoke one first.`, 409);
    if (!(await limit(c, `ilink:${user.id}`, 30, 86_400_000))) return fail("That's a lot of links today. Try again tomorrow.", 429);
    const expires = EXPIRES[body.expires] ? now + EXPIRES[body.expires] : null;
    let code = text(body.custom, 40);
    const custom = !!code;
    if (custom) {
      if (!CODE_RE.test(code)) return fail("A custom name is 3 to 32 letters and numbers.");
      const low = code.toLowerCase();
      if (RESERVED.has(low)) return fail("That name is reserved.", 409);
      // Not another server's own name.
      const others = (await db.prepare("SELECT name FROM servers WHERE id != ?").bind(ctx.server.id).all()).results;
      if (others.some((s) => squash(s.name) === low)) return fail("That's another server's name.", 409);
      const taken = await db.prepare("SELECT * FROM invite_links WHERE code = ?").bind(code).first();
      if (taken) {
        // (a name stays with the first server to take it; that server can make it again once its old link is done)
        if (taken.server_id !== ctx.server.id || !linkProblem(taken, now)) return fail("That name is taken.", 409);
        await db.prepare("DELETE FROM invite_links WHERE code = ?").bind(code).run();
      }
    }
    for (let tries = 0; ; tries++) {
      if (!custom) code = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => ABC[b & 31]).join("");
      try {
        await db.prepare("INSERT INTO invite_links (code, server_id, creator, created, expires, max_uses, custom) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(code, ctx.server.id, user.id, now, expires, maxUses || null, custom ? 1 : 0).run();
        break;
      } catch (e) {
        if (custom || tries > 4) return fail("That name is taken.", 409);
      }
    }
    return json({ code });
  },

  async invite_link_list(c, body) {
    const { ctx, manager, error } = await canManage(c, body.id);
    if (error) return error;
    const rows = (await c.db.prepare("SELECT l.*, u.name AS by_name FROM invite_links l LEFT JOIN users u ON u.id = l.creator WHERE l.server_id = ? ORDER BY l.created DESC LIMIT 100")
      .bind(ctx.server.id).all()).results;
    return json({
      links: rows.filter((r) => manager || r.creator === c.user.id).map((r) => ({
        code: r.code, by: r.by_name || "?", created: r.created, expires: r.expires, maxUses: r.max_uses, uses: r.uses, custom: !!r.custom, problem: linkProblem(r, c.now),
      })),
    });
  },

  async invite_link_revoke(c, body) {
    const { ctx, manager, error } = await canManage(c, body.id);
    if (error) return error;
    await c.db.prepare("UPDATE invite_links SET revoked = 1 WHERE code = ? AND server_id = ? AND (creator = ? OR ?)")
      .bind(String(body.code || ""), ctx.server.id, c.user.id, manager ? 1 : 0).run();
    return inviteRoutes.invite_link_list(c, body);
  },

  /** The link as a signed-in player sees it (chat cards and the invite page). */
  async invite_link_peek(c, body) {
    return json(await card(c, String(body.code || ""), c.user.id));
  },

  /** Join through a link: every condition is checked in the same statement that counts the use. */
  async invite_link_join(c, body) {
    const { db, user, now } = c;
    const code = String(body.code || "");
    const seen = await card(c, code, user.id);
    if (seen.member) return json({ server: seen.server.id });
    if (!seen.ok) return fail(seen.problem, 410);
    const link = await db.prepare("SELECT * FROM invite_links WHERE code = ?").bind(code).first();
    if (await db.prepare("SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?").bind(link.server_id, user.id).first()) return fail("You're banned from that server.", 403);
    if (seen.server.members >= MAX_MEMBERS) return fail("That server is full.", 409);
    // One transaction: the use is counted only if the link still works and the account may join,
    // and the member row goes in only if that use was counted (changes()).
    const [claim] = await db.batch([
      db.prepare("UPDATE invite_links SET uses = uses + 1 WHERE code = ?1 AND revoked = 0 AND (expires IS NULL OR expires > ?2) AND (max_uses IS NULL OR uses < max_uses) "
        + "AND NOT EXISTS (SELECT 1 FROM server_bans WHERE server_id = ?3 AND user_id = ?4) AND NOT EXISTS (SELECT 1 FROM server_members WHERE server_id = ?3 AND user_id = ?4) "
        + "AND (SELECT COUNT(*) FROM server_members WHERE server_id = ?3) < ?5").bind(code, now, link.server_id, user.id, MAX_MEMBERS),
      db.prepare("INSERT INTO server_members (server_id, user_id, joined) SELECT ?, ?, ? WHERE changes() = 1").bind(link.server_id, user.id, now),
    ]);
    if (!claim.meta?.changes) {
      const after = await card(c, code, user.id);
      if (after.member) return json({ server: link.server_id });
      return fail(after.problem || "Couldn't join that server.", 410);
    }
    await db.batch([
      db.prepare("DELETE FROM server_invites WHERE server_id = ? AND user_id = ?").bind(link.server_id, user.id),
      db.prepare("INSERT INTO server_audit (server_id, at, actor, action, detail) VALUES (?, ?, ?, 'member.join', ?)").bind(link.server_id, now, user.id, JSON.stringify({ link: code })),
    ]);
    const members = (await db.prepare("SELECT user_id FROM server_members WHERE server_id = ?").bind(link.server_id).all()).results.map((r) => r.user_id);
    c.notes.push({ ids: members, event: { t: "server", server: link.server_id } });
    return json({ server: link.server_id });
  },
};

export const publicInviteRoutes = {
  async invite_peek(c, body) {
    if (!(await limit(c, `ipeek:${c.ip || "none"}`, 60, 600_000))) return fail("Too many tries. Wait a few minutes.", 429);
    const seen = await card(c, String(body.code || ""), 0);
    // (signed out: no server id)
    if (seen.server) delete seen.server.id;
    return json(seen);
  },
};
