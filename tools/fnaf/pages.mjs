// Writes each FNAF Collection game's own files from the shared templates:
//   web/games/<id>/index.html       from web/games/fnaf/page.html
//   web/games/<id>/play/index.html  from web/games/fnaf/play.html
//   web/games/<id>/sw.js            one importScripts of /games/fnaf/sw-core.js
// Every game has its own page, game file and install; the code is shared in
// web/games/fnaf/. Run after editing a template or tools/fnaf/games.mjs:
//   node tools/fnaf/pages.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FNAF_GAMES } from "./games.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHARED = join(ROOT, "web", "games", "fnaf");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fill = (template, game) => template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
  if (!(k in game)) throw new Error(`template asks for {{${k}}}`);
  return esc(String(game[k]));
});

const page = readFileSync(join(SHARED, "page.html"), "utf8");
const play = readFileSync(join(SHARED, "play.html"), "utf8");
for (const game of FNAF_GAMES) {
  const dir = join(ROOT, "web", "games", game.id);
  mkdirSync(join(dir, "play"), { recursive: true });
  writeFileSync(join(dir, "index.html"), fill(page, game));
  writeFileSync(join(dir, "play", "index.html"), fill(play, game));
  writeFileSync(join(dir, "sw.js"), `// ${game.name}'s service worker (made by tools/fnaf/pages.mjs): the shared\n// FNAF Collection one, serving this game (its scope, /games/${game.id}/).\nimportScripts("/games/fnaf/sw-core.js");\n`);
  console.log(`web/games/${game.id}/`);
}
