// Patch notes: one entry per game build. Everyone signed in reads them on the
// game's library page. They're written in patch-notes.json and synced here by
// tools/patch-notes.mjs; admins with the patch_notes permission can also edit
// them on the site. Bodies are plain text (lines starting "- " show as
// bullets); nothing is ever rendered as HTML. "reinstall" marks a build that
// needs a new game file (1: players with an older one see Update Needed) or
// offers one (2: they're told an update is available, and can keep playing).
import { adminPerms } from "./auth.js";
import { GAME_ID_RE } from "./games.js";
import { HEAD_ADMIN_ID, audit, fail, int, json, text } from "./util.js";

const TITLE_MAX = 80;
const BODY_MAX = 4000;

async function canEdit(c) {
  const perms = await adminPerms(c.db, c.user);
  return perms === null || perms.includes("patch_notes");
}

async function list(c, game) {
  // The notes and (as canEdit reads it; the head admin may always edit) the edit permission in one batch.
  const head = c.user.id === HEAD_ADMIN_ID;
  const [rows, grant] = await c.db.batch([
    c.db.prepare("SELECT id, build, title, body, released, updated, reinstall FROM patch_notes WHERE game_id = ? ORDER BY build DESC").bind(game),
    ...(head ? [] : [c.db.prepare("SELECT 1 FROM admin_grants WHERE user_id = ? AND perm = 'patch_notes'").bind(c.user.id)]),
  ]);
  return json({ notes: rows.results, canEdit: head || grant.results.length > 0 });
}

export const patchNoteRoutes = {
  async patch_notes(c, body) {
    const game = text(body.game, 32);
    if (!GAME_ID_RE.test(game)) return fail("Unknown game.");
    return list(c, game);
  },

  async patch_note_save(c, body) {
    if (!(await canEdit(c))) return fail("You don't have permission to do that.", 403);
    const game = text(body.game, 32);
    const build = int(body.build);
    const title = text(body.title, TITLE_MAX);
    const notes = String(body.body ?? "").replace(/\r\n?/g, "\n").trim().slice(0, BODY_MAX);
    const released = int(body.released) || c.now;
    // 1: players must load the new game file; 2: it's optional (an update is offered); 3: optional, recommended.
    const reinstall = body.reinstall === true || body.reinstall === 1 ? 1 : body.reinstall === 2 || body.reinstall === 3 ? body.reinstall : 0;
    if (!GAME_ID_RE.test(game) || !(await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("Unknown game.");
    if (build < 1 || build > 1_000_000) return fail("The build number must be 1 or more.");
    if (!title) return fail("Give it a title.");
    if (!notes) return fail("Write what changed.");
    const id = int(body.id);
    const clash = await c.db.prepare("SELECT id FROM patch_notes WHERE game_id = ? AND build = ?").bind(game, build).first();
    if (clash && clash.id !== id) return fail(`Build ${build} already has patch notes. Edit that one instead.`, 409);
    if (id) {
      const res = await c.db.prepare("UPDATE patch_notes SET build = ?, title = ?, body = ?, released = ?, reinstall = ?, updated = ?, by = ? WHERE id = ? AND game_id = ?")
        .bind(build, title, notes, released, reinstall, c.now, c.user.id, id, game).run();
      if (!res.meta?.changes) return fail("Those patch notes are gone.", 404);
    } else {
      await c.db.prepare("INSERT INTO patch_notes (game_id, build, title, body, released, reinstall, created, updated, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(game, build, title, notes, released, reinstall, c.now, c.now, c.user.id).run();
    }
    await audit(c, "patch_notes.save", "game", game, { build, reinstall });
    return list(c, game);
  },

  async patch_note_delete(c, body) {
    if (!(await canEdit(c))) return fail("You don't have permission to do that.", 403);
    const row = await c.db.prepare("SELECT game_id, build FROM patch_notes WHERE id = ?").bind(int(body.id)).first();
    if (!row) return fail("Those patch notes are gone.", 404);
    await c.db.prepare("DELETE FROM patch_notes WHERE id = ?").bind(int(body.id)).run();
    await audit(c, "patch_notes.delete", "game", row.game_id, { build: row.build });
    return list(c, row.game_id);
  },
};
