// Among Us game file: the pack (build-pack.mjs's output: art, maps, screens,
// sounds and text read from the player's own copy) in one gzip file that the
// site's page imports.
//
// Built on a PC from the player's own copy; meant to be carried to a
// Chromebook (USB stick, Drive) and loaded from the page. It is a private copy
// for the person who built it: never publish or host it.
//
//   node game-file.mjs --pack DIR [--version V] [--out FILE]
//
// Layout before gzip (the page's install worker reads the same format):
//   "AMONGUS1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "amongus", id, version, build, entries: [{ path, bytes }] }
// Entries: every file in the pack, by its path in the pack (manifest.json,
// textures/, maps/, screens/, sounds/, fonts/, text/, tmp/). The page serves
// them to the game frame at /games/amongus/play/files/<path>.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

export const GAME_FILE_MAGIC = "AMONGUS1";
export const GAME_FILE_FORMAT = 1;
// What a pack's paths look like (the install worker checks the same).
export const ENTRY_PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_. -]+)*\.(json|png|webp|ogg|wav|ttf)$/;

export function packFiles(pack) {
	const out = [];
	const walk = (dir) => {
		for (const item of readdirSync(dir, { withFileTypes: true })) {
			const file = join(dir, item.name);
			if (item.isDirectory()) walk(file);
			else if (item.isFile()) out.push({ path: relative(pack, file).split(sep).join("/"), file });
		}
	};
	walk(pack);
	if (!out.some((item) => item.path === "manifest.json")) throw new Error(`no manifest.json in ${pack}; run the pack step first`);
	for (const item of out) if (!ENTRY_PATH.test(item.path) || item.path.includes("..")) throw new Error(`unexpected file in the pack: ${item.path}`);
	return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function planGameFile({ pack, version = "", buildInfo = {} }) {
	const items = packFiles(pack);
	const entries = items.map((item) => ({ path: item.path, bytes: statSync(item.file).size }));
	// Names the install: the page keeps one install and replaces it when a file
	// with another id is loaded.
	const hash = createHash("sha256").update(JSON.stringify(entries));
	for (const item of items) hash.update(readFileSync(item.file));
	const id = hash.digest("hex").slice(0, 16);
	return { header: { format: GAME_FILE_FORMAT, game: "amongus", id, version, build: buildInfo, entries }, items };
}

async function* containerBytes(plan) {
	const header = Buffer.from(JSON.stringify(plan.header));
	const length = Buffer.alloc(4);
	length.writeUInt32LE(header.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, header]);
	for (const item of plan.items) yield* createReadStream(item.file, { highWaterMark: 1 << 20 });
}

export async function writeGameFile(plan, destination) {
	// PNG, WebP and Ogg barely compress: a light level is as small and much faster.
	await pipeline(containerBytes(plan), createGzip({ level: 4 }), destination);
	return plan.header;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
	const args = process.argv.slice(2);
	const value = (flag) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1]; };
	const pack = value("--pack");
	if (!pack) {
		console.error("usage: node game-file.mjs --pack DIR [--version V] [--out FILE]");
		process.exit(2);
	}
	const plan = planGameFile({ pack, version: value("--version") || "" });
	// Named Game_Build#, after the newest amongus build in patch-notes.json (0 if unreadable).
	const number = await import("../../patch-notes.mjs").then((m) => m.newestBuild(m.readNotes(), "amongus"), () => 0);
	const out = resolve(value("--out") || `AmongUs_${number}.augame`);
	const total = plan.header.entries.reduce((n, entry) => n + entry.bytes, 0);
	console.log(`packing ${plan.header.entries.length} files (${(total / 1048576).toFixed(0)} MB) into ${out}`);
	await writeGameFile(plan, createWriteStream(out));
	console.log(`done: ${(statSync(out).size / 1048576).toFixed(0)} MB`);
}
