// Packs the FNAF Collection's game files, one per game, from the user's own
// copies of the games. Each game is a game of its own on the site (its own
// page /games/<id>/ and install); tools/fnaf/games.mjs lists them.
//
// Each game is first converted on this PC (FNAFPort/tools/run_all.sh): Chowdren
// (Anaconda's Clickteam Fusion -> C++ translator) turns the game's own .exe
// into C++ (its events) and Assets.dat (its own pictures, sounds, fonts and
// shaders), and Emscripten compiles that with the patched Chowdren runtime to
// game.js + game.wasm. This tool packs what that made, a file per game:
//
//   "FNAFGAM1" | u32 LE header length | header JSON | entry bytes, in order
//   header = { format: 1, game: "<site game id>", name, id, version,
//              build: { number, made }, entries: [{ path, bytes }] }
//   entries: game.js, game.wasm, Assets.dat
//
// web/games/fnaf/install-worker.js unpacks it in the browser, on that game's page.
//
// usage: node tools/fnaf/build.mjs --build <n> [--work <dir>] [--out <dir>] [--games fnaf1,fnafsl,...]
// (--work: the run_all.sh folder, with <dir>/Assets.dat and <dir>-web/game.js|wasm per game)
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { FNAF_GAMES } from "./games.mjs";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const number = Number(arg("build", ""));
if (!Number.isSafeInteger(number) || number < 1) {
  console.error("usage: node tools/fnaf/build.mjs --build <n> [--work <dir>] [--out <dir>] [--games fnaf1,fnafsl,...]");
  process.exit(2);
}
const work = arg("work", join(homedir(), ".mcweb", "fnaf"));
const out = arg("out", join(homedir(), "Downloads"));
const wanted = new Set(arg("games", FNAF_GAMES.map(({ id }) => id).join(",")).split(","));

let made = 0;
for (const game of FNAF_GAMES) {
  if (!wanted.has(game.id)) continue;
  const files = [
    ["game.js", join(work, `${game.dir}-web`, "game.js")],
    ["game.wasm", join(work, `${game.dir}-web`, "game.wasm")],
    ["Assets.dat", join(work, game.dir, "Assets.dat")],
  ];
  const missing = files.filter(([, from]) => !existsSync(from) || statSync(from).size === 0);
  if (missing.length) {
    console.warn(`skipping ${game.name}: not converted yet (${missing.map(([p]) => p).join(", ")})`);
    continue;
  }
  const entries = files.map(([path, from]) => ({ path, from, bytes: statSync(from).size }));
  const hash = createHash("sha256");
  for (const e of entries) hash.update(`${game.id}/${e.path}:${e.bytes}:${statSync(e.from).mtimeMs}\n`);
  const header = {
    format: 1,
    game: game.id,
    name: game.name,
    id: hash.digest("hex").slice(0, 16),
    version: `build ${number}`,
    build: { number, made: new Date().toISOString().slice(0, 10) },
    entries: entries.map(({ path, bytes }) => ({ path, bytes })),
  };
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(json.length);

  const target = join(out, `${game.file}_${number}.fnafgame`);
  const sink = createWriteStream(target);
  const write = async (chunk) => { if (!sink.write(chunk)) await once(sink, "drain"); };
  await write(Buffer.from("FNAFGAM1", "latin1"));
  await write(length);
  await write(json);
  for (const e of entries) {
    for await (const chunk of createReadStream(e.from, { highWaterMark: 8 << 20 })) await write(chunk);
  }
  sink.end();
  await once(sink, "finish");
  console.log(`${target}: ${(statSync(target).size / 1e6).toFixed(0)} MB (id ${header.id})`);
  made++;
}
if (!made) {
  console.error(`No converted games in ${work}. Run FNAFPort/tools/run_all.sh first.`);
  process.exit(1);
}
