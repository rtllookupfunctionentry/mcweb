// MC-Web game file: the built runtime (and, optionally, the staged audio)
// packed into one gzip file that a browser can import without a local server.
//
// Built on a PC from the player's own Minecraft files; meant to be carried to
// a Chromebook (USB stick, Drive) and loaded from the page. It is a private
// copy for the person who built it: never publish or host it.
//
//   node tools/game-file.mjs export [--out FILE] [--no-audio] [--build N]
//
// Layout before gzip (web/dev/game-file.js reads the same format):
//   "MCWEBGF1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, runtime: <runtime manifest>, build, entries: [{ area, path, bytes, sha256 }] }
// build: the build number (default: the newest Minecraft entry in
// patch-notes.json, so write the build's patch notes first). The site shows
// "Update Needed" to players whose file is older than the newest build that
// needs a new file.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";
import { newestBuild, readNotes } from "./patch-notes.mjs";
import { runtimeManifest, RUNTIME_FILES } from "./runtime-manifest.mjs";

export const GAME_FILE_MAGIC = "MCWEBGF1";
export const GAME_FILE_FORMAT = 1;
const AUDIO_DIR = "mcweb-audio";
const AUDIO_PATH = /^minecraft\/(?:sounds\.json|sounds\/[a-z0-9_./-]+\.ogg)$/;

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function listAudio(root) {
  const base = join(root, AUDIO_DIR);
  if (!existsSync(join(base, "minecraft", "sounds.json"))) return [];
  const out = [];
  const walk = (dir) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, item.name);
      if (item.isDirectory()) walk(file);
      else if (item.isFile()) {
        const path = relative(base, file).split(sep).join("/");
        if (AUDIO_PATH.test(path) && !path.includes("..")) out.push({ path, file });
      }
    }
  };
  walk(base);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Header plus the on-disk file behind each entry, without writing anything. */
export function planGameFile(root, { audio = true, build = null } = {}) {
  const runtime = runtimeManifest(root);
  if (!runtime) throw new Error(`no browser build under ${join(root, "graal")}; build the game first`);
  const files = RUNTIME_FILES.map((name) => ({ area: "runtime", path: name, file: join(root, "graal", name) }));
  if (audio) files.push(...listAudio(root).map((item) => ({ area: "audio", ...item })));
  const entries = files.map((item) => {
    const bytes = statSync(item.file).size;
    const known = item.area === "runtime" && runtime.files.find((entry) => entry.name === item.path);
    return { area: item.area, path: item.path, bytes, sha256: known ? known.sha256 : sha256File(item.file) };
  });
  const stamp = Number.isSafeInteger(build) && build > 0 ? { build } : {};
  return { header: { format: GAME_FILE_FORMAT, runtime, ...stamp, entries }, files: files.map((item) => item.file) };
}

/** Async iterable of the uncompressed container bytes. */
async function* containerBytes(plan) {
  const header = Buffer.from(JSON.stringify(plan.header));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, header]);
  for (const file of plan.files) yield* createReadStream(file);
}

/** Streams a gzip game file into `destination` (a Writable). */
export async function writeGameFile(root, destination, options = {}) {
  const plan = planGameFile(root, options);
  await pipeline(containerBytes(plan), createGzip({ level: 6 }), destination);
  return plan.header;
}

/** Game_Build#, the name every game file gets (Minecraft_25.mcweb). */
export function gameFileName(build) {
  return `Minecraft_${build || 0}.mcweb`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] !== "export" || args.includes("--help")) {
    console.log("usage: node tools/game-file.mjs export [--out FILE] [--no-audio] [--build N]");
    process.exit(args[0] === "export" || args.includes("--help") ? 0 : 1);
  }
  const root = normalize(resolve(process.env.MC_WEB_ROOT || "build/web-graal"));
  const audio = !args.includes("--no-audio");
  const buildIndex = args.indexOf("--build");
  const build = buildIndex >= 0 ? Number(args[buildIndex + 1]) : newestBuild(readNotes(), "minecraft");
  if (!Number.isSafeInteger(build) || build < 1) throw new Error("--build needs a build number (1 or more)");
  const outIndex = args.indexOf("--out");
  const out = resolve(outIndex >= 0 ? args[outIndex + 1] : gameFileName(build));
  const header = await writeGameFile(root, createWriteStream(out), { audio, build });
  const audioCount = header.entries.filter((entry) => entry.area === "audio").length;
  console.log(`wrote ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB, build ${build}, runtime + ${audioCount} audio files)`);
  console.log("This file contains Minecraft built from your own game files. Keep it private; do not share or host it.");
}
