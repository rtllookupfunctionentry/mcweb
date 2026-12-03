import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { newestBuild, noteBody, readNotes, toSql, validate } from "../tools/patch-notes.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("patch-notes.json is valid and covers every game", () => {
  const data = readNotes();
  assert.deepEqual(Object.keys(data.games).sort(), ["amongus", "btd6", "gardendless", "gettingoverit", "minecraft", "stickfight", "terraria"]);
  for (const notes of Object.values(data.games)) assert.ok(notes.length > 0);
});

test("what each install records matches the newest build that needs a new game file", async () => {
  const data = readNotes();
  const builder = await readFile(`${ROOT}/tools/terraria/build.mjs`, "utf8");
  assert.equal(Number(builder.match(/const GAME_FILE_BUILD = (\d+);/)[1]), newestBuild(data, "terraria", { newGameFile: true }),
    "bump GAME_FILE_BUILD in tools/terraria/build.mjs with a Terraria build that needs a new game file");
  const goi = await readFile(`${ROOT}/tools/gettingoverit/build.mjs`, "utf8");
  assert.equal(Number(goi.match(/const GAME_FILE_BUILD = (\d+);/)[1]), newestBuild(data, "gettingoverit", { newGameFile: true }),
    "bump GAME_FILE_BUILD in tools/gettingoverit/build.mjs with a Getting Over It build that needs a new game file");
  const amongus = await readFile(`${ROOT}/tools/amongus/build.mjs`, "utf8");
  assert.equal(Number(amongus.match(/const GAME_FILE_BUILD = (\d+);/)[1]), newestBuild(data, "amongus", { newGameFile: true }),
    "bump GAME_FILE_BUILD in tools/amongus/build.mjs with an Among Us build that needs a new game file");
  const stickfight = await readFile(`${ROOT}/tools/stickfight/build.mjs`, "utf8");
  assert.equal(Number(stickfight.match(/const GAME_FILE_BUILD = (\d+);/)[1]), newestBuild(data, "stickfight", { newGameFile: true }),
    "bump GAME_FILE_BUILD in tools/stickfight/build.mjs with a Stick Fight build that needs a new game file");
  const btd6 = await readFile(`${ROOT}/tools/btd6/build.mjs`, "utf8");
  assert.equal(Number(btd6.match(/const GAME_FILE_BUILD = (\d+);/)[1]), newestBuild(data, "btd6", { newGameFile: true }),
    "bump GAME_FILE_BUILD in tools/btd6/build.mjs with a Bloons TD 6 build that needs a new game file");
  const gardendless = await readFile(`${ROOT}/web/games/gardendless/gardendless.js`, "utf8");
  assert.equal(Number(gardendless.match(/const INSTALL_BUILD = (\d+);/)[1]), newestBuild(data, "gardendless", { newGameFile: true }),
    "bump INSTALL_BUILD in gardendless.js with a Gardendless build that needs a reinstall");
  // Minecraft game files are stamped with the newest build at export (tools/game-file.mjs),
  // and site-only builds (newGameFile: false) can come between game builds.
  assert.ok(newestBuild(data, "minecraft", { newGameFile: true }) <= newestBuild(data, "minecraft"));
});

test("bad entries are refused", () => {
  const good = { build: 2, date: "2026-10-22", title: "T", newGameFile: false, changes: ["a"] };
  const games = (...notes) => ({ games: { minecraft: notes } });
  assert.ok(validate(games(good, { ...good, build: 1 })));
  assert.throws(() => validate(games({ ...good, build: 1 }, good)), /newest first/);
  assert.throws(() => validate(games(good, good)), /newest first/);
  assert.throws(() => validate(games({ ...good, date: "22/10/2026" })), /date/);
  assert.throws(() => validate(games({ ...good, newGameFile: "yes" })), /newGameFile/);
  assert.throws(() => validate(games({ ...good, changes: [] })), /changes/);
  assert.throws(() => validate(games({ ...good, changes: ["two\nlines"] })), /changes/);
  assert.throws(() => validate(games({ ...good, title: "x".repeat(81) })), /title/);
  assert.throws(() => validate({ games: { "Bad Id": [] } }), /game id/);
});

test("the sync SQL upserts and keeps notes edited on the site", () => {
  const data = { games: { terraria: [{ build: 4, date: "2026-10-23", title: "It's fixed", newGameFile: true, changes: ["One", "Two"] }] } };
  assert.equal(noteBody(data.games.terraria[0]), "- One\n- Two");
  const sql = toSql(data, 5);
  assert.match(sql, /VALUES \('terraria', 4, 'It''s fixed', '- One\n- Two', \d+, 5, 5, NULL, 1\) ON CONFLICT\(game_id, build\) DO UPDATE SET reinstall = excluded\.reinstall/);
  assert.match(sql, /title = CASE WHEN patch_notes\.by IS NULL THEN excluded\.title ELSE patch_notes\.title END/);
  assert.match(sql, /body = CASE WHEN patch_notes\.by IS NULL THEN excluded\.body ELSE patch_notes\.body END/);
});

test("Update Needed shows only for an install older than the newest build that needs a new file", async () => {
  const source = await readFile(`${ROOT}/web/launcher/builds.js`, "utf8");
  const stores = {
    "mcweb-dev-build-v1": { "/dev/graal/current.json": { version: "v-51cb9166aaaa-14c473a8bbbb" } },
    "terraria-meta": { "/games/terraria/__install.json": { cache: "terraria-framework-x", build: 4 } },
    "terraria-framework-x": {},
  };
  const caches = {
    has: async (name) => name in stores,
    open: async (name) => ({ match: async (url) => (stores[name][url] ? { json: async () => stores[name][url] } : undefined) }),
  };
  const context = { caches, location: { pathname: "/" }, document: {}, Number };
  runInNewContext(source, context);
  const B = context.McWebBuilds;
  assert.equal(await B.installed("minecraft"), 24, "a pre-stamp build 24 file is recognised");
  assert.equal(await B.installed("terraria"), 4);
  assert.equal(await B.installed("gardendless"), false);
  stores["mcweb-dev-build-v1"]["/dev/graal/current.json"] = { version: "v-000000000000-111111111111", build: 25 };
  assert.equal(await B.installed("minecraft"), 25);
  stores["mcweb-dev-build-v1"]["/dev/graal/current.json"] = { version: "v-000000000000-111111111111" };
  assert.equal(await B.installed("minecraft"), 0, "an unknown old file counts as too old");
  assert.equal(B.needsUpdate({ gameFileBuild: 24 }, 24), false);
  assert.equal(B.needsUpdate({ gameFileBuild: 25 }, 24), true);
  assert.equal(B.needsUpdate({ gameFileBuild: 25 }, false), false, "not installed: Install, not Update");
  assert.equal(B.needsUpdate({ gameFileBuild: 0 }, 0), false);
  assert.equal(B.updateLink(), null, "no link set: no link");
  context.LauncherSocial = { core: { boot: { site: { update: "https://drive.google.com/drive/folders/x" } } } };
  assert.equal(B.updateLink(), "https://drive.google.com/drive/folders/x");
  context.LauncherSocial.core.boot.site.update = "javascript:alert(1)";
  assert.equal(B.updateLink(), null, "only https links");
});
