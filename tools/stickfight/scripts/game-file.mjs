// Stick Fight: The Game game file: the Unity web build of the player's own
// copy, packed into one gzip file that the site's page imports.
//
// Built on a PC from the player's own copy; meant to be carried to a
// Chromebook (USB stick, Drive) and loaded from the page. It is a private copy
// for the person who built it: never publish or host it.
//
//   node game-file.mjs --build DIR [--version V] [--out FILE]
//
// DIR is Unity's output folder (Build/<name>.loader.js and friends).
// Layout before gzip (the page's install worker reads the same format):
//   "SFGAME01" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "stickfight", id, version, build, entries: [{ path, bytes }] }
// Entries: loader.js, framework.js, game.wasm, game.data (Unity).
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

export const GAME_FILE_MAGIC = "SFGAME01";
export const GAME_FILE_FORMAT = 1;
const PARTS = [[".loader.js", "loader.js"], [".framework.js", "framework.js"], [".wasm", "game.wasm"], [".data", "game.data"]];

export function buildFiles(dir) {
	const folder = join(dir, "Build");
	const names = readdirSync(folder);
	return PARTS.map(([ending, path]) => {
		const found = names.filter((name) => name.endsWith(ending) && !name.endsWith(".gz") && !name.endsWith(".br"));
		if (found.length !== 1) throw new Error(`${folder} should have one *${ending} file (found ${found.length}); was the build compressed?`);
		return { path, file: join(folder, found[0]) };
	});
}

export function planGameFile({ build, version = "", buildInfo = {} }) {
	const items = buildFiles(build);
	const entries = items.map((item) => ({ path: item.path, bytes: statSync(item.file).size }));
	// Names the install: the page keeps one install and replaces it when a file
	// with another id is loaded.
	const hash = createHash("sha256").update(JSON.stringify(entries));
	for (const item of items) if (item.path !== "game.data") hash.update(readFileSync(item.file));
	const id = hash.digest("hex").slice(0, 16);
	return { header: { format: GAME_FILE_FORMAT, game: "stickfight", id, version, build: buildInfo, entries }, items };
}

async function* containerBytes(plan) {
	const header = Buffer.from(JSON.stringify(plan.header));
	const length = Buffer.alloc(4);
	length.writeUInt32LE(header.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, header]);
	for (const item of plan.items) yield* createReadStream(item.file, { highWaterMark: 1 << 20 });
}

export async function writeGameFile(plan, destination) {
	// The wasm and the Unity data (uncompressed by Unity: the page keeps the
	// unpacked files) compress well; level 6 is worth the extra seconds.
	await pipeline(containerBytes(plan), createGzip({ level: 6 }), destination);
	return plan.header;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
	const args = process.argv.slice(2);
	const value = (flag) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1]; };
	const build = value("--build");
	if (!build) {
		console.error("usage: node game-file.mjs --build DIR [--version V] [--out FILE]");
		process.exit(2);
	}
	const plan = planGameFile({ build, version: value("--version") || "" });
	// Named Game_Build#, after the newest stickfight build in patch-notes.json (0 if unreadable).
	const number = await import("../../patch-notes.mjs").then((m) => m.newestBuild(m.readNotes(), "stickfight"), () => 0);
	const out = resolve(value("--out") || `StickFight_${number}.sfgame`);
	const total = plan.header.entries.reduce((n, entry) => n + entry.bytes, 0);
	console.log(`packing ${plan.header.entries.length} files (${(total / 1048576).toFixed(0)} MB) into ${out}`);
	await writeGameFile(plan, createWriteStream(out));
	console.log(`done: ${(statSync(out).size / 1048576).toFixed(0)} MB`);
}
