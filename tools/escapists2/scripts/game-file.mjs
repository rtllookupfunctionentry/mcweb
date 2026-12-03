// The Escapists 2 game file: the Unity web build of the player's own copy and
// its asset bundles, packed into one gzip file that the site's page imports.
// A private copy for the person who built it: never publish or host it.
//
// Layout before gzip (the page's install worker reads the same format):
//   "E2GAME01" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "escapists2", id, version, build, entries: [{ path, bytes }] }
// Entries: loader.js, framework.js, game.wasm, game.data (Unity), then
// StreamingAssets/Windows/AssetBundles/<bundle> (fetched by the game).
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

export const GAME_FILE_MAGIC = "E2GAME01";
export const GAME_FILE_FORMAT = 1;
const PARTS = [[".loader.js", "loader.js"], [".framework.js", "framework.js"], [".wasm", "game.wasm"], [".data", "game.data"]];
const BUNDLES = "StreamingAssets/Windows/AssetBundles";

export function buildFiles(dir) {
	const folder = join(dir, "Build");
	const names = readdirSync(folder);
	const unity = PARTS.map(([ending, path]) => {
		const found = names.filter((name) => name.endsWith(ending) && !name.endsWith(".gz") && !name.endsWith(".br"));
		if (found.length !== 1) throw new Error(`${folder} should have one *${ending} file (found ${found.length}); was the build compressed?`);
		return { path, file: join(folder, found[0]) };
	});
	const bundleDir = join(dir, ...BUNDLES.split("/"));
	const bundles = readdirSync(bundleDir).filter((n) => !n.endsWith(".manifest")).sort()
		.map((n) => ({ path: `${BUNDLES}/${n}`, file: join(bundleDir, n) }));
	return [...unity, ...bundles];
}

export function planGameFile({ build, version = "", buildInfo = {} }) {
	const items = buildFiles(build);
	const entries = items.map((item) => ({ path: item.path, bytes: statSync(item.file).size }));
	const hash = createHash("sha256").update(JSON.stringify(entries));
	for (const item of items) if (/\.(js|wasm)$/.test(item.path)) hash.update(readFileSync(item.file));
	const id = hash.digest("hex").slice(0, 16);
	return { header: { format: GAME_FILE_FORMAT, game: "escapists2", id, version, build: buildInfo, entries }, items };
}

async function* containerBytes(plan) {
	const header = Buffer.from(JSON.stringify(plan.header));
	const length = Buffer.alloc(4);
	length.writeUInt32LE(header.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, header]);
	for (const item of plan.items) yield* createReadStream(item.file, { highWaterMark: 1 << 20 });
}

export async function writeGameFile(plan, destination) {
	// LZ4 bundles and crunched textures still shrink a little; level 4 is quick.
	await pipeline(containerBytes(plan), createGzip({ level: 4 }), destination);
	return plan.header;
}
