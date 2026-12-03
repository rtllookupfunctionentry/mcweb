// Pre-generates a world in the browser build and saves it as a Java Edition
// .zip, the same file a player gets from "Your worlds -> EXPORT .ZIP".
//
//   node tools/browser-bench/world-pregen.mjs --name "Cherry Valley" --seed 123 \
//     --out worlds/cherry-valley.zip [--center X,Z] [--spawn X,Z] [--chunks 32] [--shots DIR]
//
// It drives the real game (game-session.mjs) against the local dev server:
// create a Survival world with commands on, then /forceload chunk-aligned
// batches around --center (default 0,0) until a square of --chunks chunks a
// side is fully generated. A forced chunk also brings the two chunks around
// it to full status, so the forced square is 2 chunks smaller on each side.
// The game saves through Save and Quit and the page exports the world
// (web/dev/world-files.js), so the zip holds what the game wrote. The saved
// chunks are then checked; any chunk of the square that is not fully
// generated is force-loaded again in a second visit. Last, tools/world-info.mjs
// puts the spawn and the player on the safe ground closest to the centre, in
// Survival. The world is left at Normal difficulty, morning, clear weather.
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { openSession } from "./game-session.mjs";
import { chooseSpawn, missingChunks, withSpawn, worldInfo } from "../world-info.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const NAME = option("name");
const SEED = option("seed");
const OUT = option("out");
const CHUNKS = Number(option("chunks", 32));
const [CENTER_X, CENTER_Z] = option("center", "0,0").split(",").map(Number);
// Where to look for the spawn, when it should not be the middle of the area
// (say, beside a mansion rather than on its roof).
const [SPAWN_X, SPAWN_Z] = option("spawn", `${CENTER_X},${CENTER_Z}`).split(",").map(Number);
const SHOTS = option("shots", tmpdir());
if (!NAME || !SEED || !OUT) throw new Error("usage: --name NAME --seed SEED --out FILE.zip");
if (!/^-?\d{1,19}$/.test(SEED)) throw new Error("--seed must be the numeric seed (text seeds: use their hash)");
if (!(CHUNKS >= 8)) throw new Error("--chunks must be 8 or more");

const started = Date.now();
const log = (line) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${line}`);

// The square to generate, in chunk coordinates, and the smaller square to force.
const cx = Math.floor(CENTER_X / 16);
const cz = Math.floor(CENTER_Z / 16);
const square = [cx - CHUNKS / 2, cz - CHUNKS / 2, cx + CHUNKS / 2 - 1, cz + CHUNKS / 2 - 1].map(Math.floor);
const forced = [square[0] + 2, square[1] + 2, square[2] - 2, square[3] - 2];

/** Splits [lo..hi] into runs of at most 15 (15 x 15 = 225, under /forceload's 256). */
function runs(lo, hi) {
  const count = Math.ceil((hi - lo + 1) / 15);
  const size = Math.ceil((hi - lo + 1) / count);
  const out = [];
  for (let at = lo; at <= hi; at += size) out.push([at, Math.min(hi, at + size - 1)]);
  return out;
}

const blockBox = ([x0, z0, x1, z1]) => `${x0 * 16} ${z0 * 16} ${x1 * 16 + 15} ${z1 * 16 + 15}`;
const loaded = (chunks) => chunks.map(([x, z]) => `if loaded ${x * 16 + 8} 0 ${z * 16 + 8}`).join(" ");

const session = await openSession({ query: `&mcweb_cheats=1&mcweb_seed=${SEED}`, shots: SHOTS, log });

/** Force-loads `box` (chunks) and waits until the game reports `probe` chunks fully loaded. */
async function generate(box, probe, label) {
  const t0 = Date.now();
  await session.command(`/forceload add ${blockBox(box)}`);
  let quiet = 0;
  let busy = 1;
  await session.waitFor(label, async () => {
    await session.sleep(2000);
    busy = await session.serverBusy();
    if (process.env.PREGEN_VERBOSE) log(`  server busy ${Math.round(busy * 100)}%`);
    quiet = busy < 0.35 ? quiet + 1 : 0;
    if (quiet < 2) return false;
    for (let at = 0; at < probe.length; at += 6) {
      if (!(await session.holds(loaded(probe.slice(at, at + 6))))) return false;
    }
    return true;
  }, 900);
  await session.command(`/forceload remove ${blockBox(box)}`);
  log(`${label} done in ${((Date.now() - t0) / 1000).toFixed(0)}s (server busy ${Math.round(busy * 100)}%)`);
}

async function finishAndSave() {
  await session.command("/forceload remove all");
  await session.waitFor("unloads", async () => (await session.serverBusy()) < 0.35, 300);
  await session.command("/difficulty normal");
  await session.command("/time set 0");
  await session.command("/weather clear");
  await session.sleep(2000);
  const chars = await session.saveAndQuit();
  const ids = await session.worldIds();
  const levelId = ids.includes(NAME) ? NAME : ids[0];
  log(`saved as "${levelId}" (${chars} chars)`);
  return session.exportWorld(levelId);
}

try {
  await session.boot();
  await session.createWorld(NAME);
  log(`in "${NAME}" (seed ${SEED}); generating chunks ${square.join(",")}`);
  // A spectator neither drowns nor falls, and nothing can hurt the player
  // while the area generates. The spectator state is replaced at the end.
  await session.command("/gamemode spectator");
  await session.command("/difficulty peaceful");
  await session.command(`/tp @s ${CENTER_X} 200 ${CENTER_Z}`);
  await session.sleep(3000);

  const batches = [];
  for (const [x0, x1] of runs(forced[0], forced[2])) {
    for (const [z0, z1] of runs(forced[1], forced[3])) batches.push([x0, z0, x1, z1]);
  }
  for (const [index, box] of batches.entries()) {
    const [x0, z0, x1, z1] = box;
    const mx = Math.floor((x0 + x1) / 2);
    const mz = Math.floor((z0 + z1) / 2);
    const probe = [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [mx, mz], [mx, z0], [x0, mz], [x1, mz], [mx, z1]];
    await generate(box, probe, `batch ${index + 1}/${batches.length}`);
  }
  let exported = await finishAndSave();

  for (let pass = 1; ; pass++) {
    const missing = missingChunks(exported, square);
    if (missing.length === 0) break;
    if (pass > 2) throw new Error(`${missing.length} chunks still not generated: ${JSON.stringify(missing.slice(0, 20))}`);
    log(`repair ${pass}: ${missing.length} chunks not fully generated; visiting again`);
    await session.playFirstWorld();
    for (let at = 0; at < missing.length; at += 6) {
      for (const [x, z] of missing.slice(at, at + 6)) await session.command(`/forceload add ${x * 16} ${z * 16}`);
      await session.waitFor(`repair ${pass}`, async () => {
        await session.sleep(2000);
        return (await session.serverBusy()) < 0.35 && session.holds(loaded(missing.slice(at, at + 6)));
      }, 600);
      for (const [x, z] of missing.slice(at, at + 6)) await session.command(`/forceload remove ${x * 16} ${z * 16}`);
    }
    exported = await finishAndSave();
  }

  const spawn = chooseSpawn(exported, SPAWN_X, SPAWN_Z);
  log(`spawn ${spawn.block.join(" ")} on ${spawn.ground} (${spawn.biome})`);
  const zip = await withSpawn(exported, spawn.block);
  mkdirSync(dirname(resolve(OUT)), { recursive: true });
  writeFileSync(resolve(OUT), zip);
  const info = worldInfo(zip);
  log(`wrote ${OUT} (${(zip.byteLength / 1048576).toFixed(1)} MB): ${info.fullChunks} full chunks over ${info.fullSpan.join("x")}`);
  writeFileSync(join(SHOTS, `pregen-${NAME.replace(/\W+/g, "-")}.json`), JSON.stringify(info, null, 1));
  const errors = session.seen.errors.filter((text) => !/SLF4J\(I\)|native\.encoding value : 'Cp1252'/.test(text));
  if (errors.length) log(`console errors: ${JSON.stringify(errors)}`);
} finally {
  await session.close();
}
// Something (a socket of the closed Chrome) keeps Node alive for minutes.
log("done");
process.exit(0);
