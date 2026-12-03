// Patch notes: patch-notes.json (repo root) is where they're written, one
// entry per game build; the site reads them from D1. Claude adds the entry
// for every build it makes, then syncs:
//
//   node tools/patch-notes.mjs check          validate the file
//   node tools/patch-notes.mjs sql [--out F]  the SQL a sync runs
//   node tools/patch-notes.mjs sync           write them to the live database
//
// A sync never overwrites the text of a note someone edited on the site
// (patch_notes.by is set then); "needs a new game file" always follows the file.
//
// newGameFile: true (players must load the new file: Update Needed), false
// (nothing to load), "optional" (the new file is worth getting but the old
// one keeps working: the site says an update is available, never forces it),
// or "recommended" (optional, and the site says it is recommended).
// D1 stores it as patch_notes.reinstall 1, 0, 2 or 3.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const NOTES_FILE = join(ROOT, "patch-notes.json");
const GAME_ID = /^[a-z0-9-]{2,32}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// The site's own limits (server/patchnotes.js).
const TITLE_MAX = 80;
const BODY_MAX = 4000;

/** The note's text as the site stores it: one "- " bullet per change. */
export const noteBody = (note) => note.changes.map((line) => `- ${line}`).join("\n");

export function validate(data) {
  if (!data || typeof data.games !== "object") throw new Error("patch-notes.json needs a \"games\" object");
  for (const [game, notes] of Object.entries(data.games)) {
    if (!GAME_ID.test(game)) throw new Error(`bad game id "${game}"`);
    if (!Array.isArray(notes)) throw new Error(`${game}: notes must be a list`);
    let last = Infinity;
    for (const n of notes) {
      const where = `${game} build ${n?.build}`;
      if (!Number.isInteger(n?.build) || n.build < 1 || n.build > 1_000_000) throw new Error(`${game}: bad build number ${JSON.stringify(n?.build)}`);
      if (n.build >= last) throw new Error(`${where}: list builds newest first, each once`);
      last = n.build;
      if (!DATE.test(n.date || "") || Number.isNaN(Date.parse(`${n.date}T12:00:00Z`))) throw new Error(`${where}: date must be YYYY-MM-DD`);
      if (typeof n.title !== "string" || !n.title.trim() || n.title.length > TITLE_MAX) throw new Error(`${where}: title must be 1-${TITLE_MAX} characters`);
      if (typeof n.newGameFile !== "boolean" && n.newGameFile !== "optional" && n.newGameFile !== "recommended") throw new Error(`${where}: newGameFile must be true, false, "optional" or "recommended"`);
      if (!Array.isArray(n.changes) || !n.changes.length || !n.changes.every((c) => typeof c === "string" && c.trim() && !c.includes("\n"))) {
        throw new Error(`${where}: changes must be a list of one-line strings`);
      }
      if (noteBody(n).length > BODY_MAX) throw new Error(`${where}: changes are over ${BODY_MAX} characters`);
    }
  }
  return data;
}

export function readNotes(file = NOTES_FILE) {
  return validate(JSON.parse(readFileSync(file, "utf8")));
}

/** The newest build of a game, or of those that need a new game file (optional ones don't count). */
export function newestBuild(data, game, { newGameFile = false } = {}) {
  return (data.games[game] || []).find((n) => !newGameFile || n.newGameFile === true)?.build ?? 0;
}

/** patch_notes.reinstall for a note: 1 required, 2 optional, 3 optional and recommended, 0 none. */
export const reinstallOf = (note) => (note.newGameFile === true ? 1 : note.newGameFile === "optional" ? 2 : note.newGameFile === "recommended" ? 3 : 0);

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

export function toSql(data, now = Date.now()) {
  const rows = [];
  for (const [game, notes] of Object.entries(data.games)) {
    for (const n of notes) {
      rows.push("INSERT INTO patch_notes (game_id, build, title, body, released, created, updated, by, reinstall) VALUES ("
        + `${q(game)}, ${n.build}, ${q(n.title.trim())}, ${q(noteBody(n))}, ${Date.parse(`${n.date}T12:00:00Z`)}, ${now}, ${now}, NULL, ${reinstallOf(n)}) `
        + "ON CONFLICT(game_id, build) DO UPDATE SET reinstall = excluded.reinstall, "
        + "updated = CASE WHEN patch_notes.by IS NULL AND (patch_notes.title IS NOT excluded.title OR patch_notes.body IS NOT excluded.body OR patch_notes.released IS NOT excluded.released) THEN excluded.updated ELSE patch_notes.updated END, "
        + "title = CASE WHEN patch_notes.by IS NULL THEN excluded.title ELSE patch_notes.title END, "
        + "body = CASE WHEN patch_notes.by IS NULL THEN excluded.body ELSE patch_notes.body END, "
        + "released = CASE WHEN patch_notes.by IS NULL THEN excluded.released ELSE patch_notes.released END;");
    }
  }
  return `-- From patch-notes.json (tools/patch-notes.mjs). Notes edited on the site keep their text.\n${rows.join("\n")}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  const data = readNotes();
  const count = Object.values(data.games).reduce((sum, notes) => sum + notes.length, 0);
  if (command === "check") {
    for (const game of Object.keys(data.games)) {
      console.log(`${game}: newest build ${newestBuild(data, game)}, newest needing a new game file ${newestBuild(data, game, { newGameFile: true })}`);
    }
    console.log(`${count} notes OK`);
  } else if (command === "sql") {
    const out = args.indexOf("--out");
    if (out >= 0) writeFileSync(args[out + 1], toSql(data));
    else process.stdout.write(toSql(data));
  } else if (command === "sync") {
    const dir = mkdtempSync(join(tmpdir(), "mcweb-notes-"));
    try {
      const file = join(dir, "patch-notes.sql");
      writeFileSync(file, toSql(data));
      const run = spawnSync("npx", ["--yes", "wrangler@4.146.0", "d1", "execute", "mcweb-friends", "--remote", "--yes", `--file=${file}`],
        { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
      if (run.status !== 0) process.exit(run.status || 1);
      console.log(`synced ${count} notes`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    console.log("usage: node tools/patch-notes.mjs check | sql [--out FILE] | sync");
    process.exit(1);
  }
}
