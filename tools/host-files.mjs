#!/usr/bin/env node
// Uploads the game files the site hosts (only games whose makers allow it) to the R2 bucket
// that functions/api/files/ serves them from. For each game it takes the newest matching file in the
// game files folder, uploads it in parts (wrangler uploads at most 300 MB at a time), then
// writes index.json, which lists each game's file and its parts. A file already up there
// (same name, size and date) is skipped.
//
//   node tools/host-files.mjs --dry                      what would go up, nothing sent
//   node tools/host-files.mjs --remote                   upload to the real bucket
//   node tools/host-files.mjs --local --persist-to DIR   fill a local test bucket (wrangler pages dev --persist-to DIR)
// Options: --dir "G:\My Drive\Downloads" (where the game files are), --only cookieclicker,fnaf1, --force (upload again)
//
// Before the first --remote: npx wrangler r2 bucket create mcweb-games
import { spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const BUCKET = "mcweb-games";
const WRANGLER = ["--yes", "wrangler@4.146.0"];
const PART = 256 * 1024 * 1024;
// Which games are hosted, and how to find each one's file (newest build wins).
// Cookie Clicker (Orteil), FNAF (Scott Cawthon), Angry Birds (Rovio), Gardendless (its developers);
// 2026-11-25: Getting Over It (Bennett Foddy), The Escapists 2, Stardew Valley (the user says their makers allow it).
// 2026-11-25 later: Among Us + Henry Stickmin (Innersloth), PEAK (its developers).
// Balatro, Brotato (their developers, 2026-11-25).
// Terraria, Stick Fight (their developers, 2026-11-25).
// Luck be a Landlord, Dome Keeper (their developers, 2026-11-25).
const GAMES = {
  cookieclicker: { dir: "", match: /^CookieClicker_(\d+)\.ccgame$/i },
  fnaf1: { dir: "FNAF Collection", match: /^FNAF1_(\d+)\.fnafgame$/i },
  fnaf2: { dir: "FNAF Collection", match: /^FNAF2_(\d+)\.fnafgame$/i },
  fnaf3: { dir: "FNAF Collection", match: /^FNAF3_(\d+)\.fnafgame$/i },
  fnaf4: { dir: "FNAF Collection", match: /^FNAF4_(\d+)\.fnafgame$/i },
  fnaf4he: { dir: "FNAF Collection", match: /^FNAF4HalloweenEdition_(\d+)\.fnafgame$/i },
  fnafworld: { dir: "FNAF Collection", match: /^FNaFWorld_(\d+)\.fnafgame$/i },
  fnafsl: { dir: "FNAF Collection", match: /^SisterLocation_(\d+)\.fnafgame$/i },
  fnafucn: { dir: "FNAF Collection", match: /^UltimateCustomNight_(\d+)\.fnafgame$/i },
  angrybirds: { dir: "Angry Birds Collection", match: /^AngryBirds_(\d+)\.abgame$/i },
  angrybirdsspace: { dir: "Angry Birds Collection", match: /^AngryBirdsSpace_(\d+)\.abgame$/i },
  angrybirdsstarwars: { dir: "Angry Birds Collection", match: /^AngryBirdsStarWars_(\d+)\.abgame$/i },
  angrybirdsstarwars2: { dir: "Angry Birds Collection", match: /^AngryBirdsStarWars2_(\d+)\.abgame$/i },
  angrybirdsgo: { dir: "Angry Birds Collection", match: /^AngryBirdsGo_(\d+)\.abgame$/i },
  gardendless: { dir: "", match: /^pvzge-(\d+(?:\.\d+)*)\.exe$/i },
  gettingoverit: { dir: "", match: /^GettingOverIt_(\d+)\.goigame$/i },
  escapists2: { dir: "", match: /^Escapists2_(\d+)\.e2game$/i },
  stardew: { dir: "", match: /^Stardew_(\d+)\.svgame$/i },
  amongus: { dir: "", match: /^AmongUs_(\d+)\.augame$/i },
  henrystickmin: { dir: "", match: /^HenryStickmin_(\d+)\.hsgame$/i },
  peak: { dir: "", match: /^Peak_(\d+)\.peakgame$/i },
  balatro: { dir: "", match: /^Balatro_(\d+)\.balatrogame$/i },
  brotato: { dir: "", match: /^Brotato_(\d+)\.btgame$/i },
  terraria: { dir: "", match: /^Terraria_(\d+)\.tgame$/i },
  stickfight: { dir: "", match: /^StickFight_(\d+)\.sfgame$/i },
  landlord: { dir: "", match: /^LuckBeALandlord_(\d+)\.lbalgame$/i },
  badpiggies: { dir: "Angry Birds Collection", match: /^BadPiggies_(\d+)\.bpgame$/i },
  domekeeper: { dir: "", match: /^DomeKeeper_(\d+)\.dkgame$/i },
  // YARG (free software, GNU LGPL; the owner asked for it to be hosted, 2026-12-01). No songs are in it.
  guitarhero: { dir: "", match: /^YARG_(?:Build)?(\d+)\.ghgame$/i },
  minecraft: { dir: "", match: /^Minecraft_(\d+)\.mcweb$/i },
  horizon: { dir: "", match: /^Horizon_(\d+)\.hzgame$/i },
  btd6: { dir: "", match: /^BTD6_(\d+)\.btd6game$/i },
};

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const dry = flag("--dry"), remote = flag("--remote"), local = flag("--local"), force = flag("--force");
const persist = opt("--persist-to", null);
const root = opt("--dir", "G:\\My Drive\\Downloads");
const only = opt("--only", null)?.split(",").map((s) => s.trim()).filter(Boolean);
if (!dry && remote === local) { console.error("Say where: --remote (the real bucket), --local --persist-to DIR (a test bucket), or --dry."); process.exit(2); }

const newer = (a, b) => { const x = a.split("."), y = b.split("."); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (Number(x[i]) || 0) - (Number(y[i]) || 0); if (d) return d > 0; } return false; };
function find(id) {
  const { dir, match } = GAMES[id];
  const folder = join(root, dir);
  if (!existsSync(folder)) return null;
  let best = null;
  for (const name of readdirSync(folder)) {
    const m = name.match(match);
    if (m && (!best || newer(m[1], best.build))) best = { name, build: m[1], path: join(folder, name) };
  }
  if (!best) return null;
  const st = statSync(best.path);
  return { ...best, size: st.size, etag: `${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}` };
}

function wrangler(...rest) {
  const where = remote ? ["--remote"] : ["--local", ...(persist ? ["--persist-to", persist] : [])];
  const r = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", [...WRANGLER, ...rest, ...where], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", shell: process.platform === "win32", maxBuffer: 64 << 20 });
  return r;
}
function put(key, file, type) {
  const r = wrangler("r2", "object", "put", `${BUCKET}/${key}`, "--file", file, "--content-type", type);
  if (r.status !== 0) throw new Error(`upload of ${key} failed:\n${r.stdout}\n${r.stderr}`);
}
function current() {
  const tmp = mkdtempSync(join(tmpdir(), "hostidx-"));
  try {
    const out = join(tmp, "index.json");
    const r = wrangler("r2", "object", "get", `${BUCKET}/index.json`, "--file", out);
    return r.status === 0 && existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : { games: {} };
  } catch { return { games: {} }; } finally { rmSync(tmp, { recursive: true, force: true }); }
}

async function main() {
  const ids = Object.keys(GAMES).filter((id) => !only || only.includes(id));
  const found = ids.map((id) => [id, find(id)]);
  for (const [id, f] of found) console.log(f ? `${id.padEnd(20)} ${f.name}  ${(f.size / 1e6).toFixed(0)} MB  (${Math.ceil(f.size / PART)} part${f.size > PART ? "s" : ""})` : `${id.padEnd(20)} (no file found in ${join(root, GAMES[id].dir)})`);
  const total = found.reduce((n, [, f]) => n + (f?.size || 0), 0);
  console.log(`\n${(total / 1e9).toFixed(2)} GB in all.`);
  if (dry) return;

  const index = current();
  index.games ||= {};
  const tmp = mkdtempSync(join(tmpdir(), "hostparts-"));
  try {
    for (const [id, f] of found) {
      if (!f) continue;
      const have = index.games[id];
      if (!force && have && have.name === f.name && have.etag === f.etag && have.size === f.size) { console.log(`${id}: already up`); continue; }
      const parts = [];
      for (let at = 0, n = 0; at < f.size; at += PART, n++) {
        const size = Math.min(PART, f.size - at);
        const key = `${id}/${f.etag}/${n}`;
        const file = join(tmp, "part");
        await pipeline(createReadStream(f.path, { start: at, end: at + size - 1 }), createWriteStream(file));
        process.stdout.write(`${id}: part ${n + 1} of ${Math.ceil(f.size / PART)}…`);
        put(key, file, "application/octet-stream");
        rmSync(file, { force: true });
        process.stdout.write(" done\n");
        parts.push({ key, size });
      }
      index.games[id] = { name: f.name, size: f.size, etag: f.etag, parts, uploaded: Date.now() };
      // (the index goes up after each game, so a run cut short still serves what finished)
      const idx = join(tmp, "index.json");
      writeFileSync(idx, JSON.stringify(index));
      put("index.json", idx, "application/json");
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log("\nDone. Old parts of replaced files stay in the bucket: delete them in the Cloudflare dashboard (R2 > mcweb-games) if you want the space back.");
}
main().catch((e) => { console.error(e.message || e); process.exit(1); });
