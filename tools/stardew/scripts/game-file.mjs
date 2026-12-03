// Stardew Valley game file: the browser build plus the game's Content folder (its
// wave banks without the music, from xwb.mjs), packed into one gzip file that the
// site's Stardew Valley page imports.
//
// Built on a PC from the player's own copy of Stardew Valley; meant to be carried to
// a Chromebook (USB stick, Drive) and loaded from the page. It is a private copy for
// the person who built it: never publish or host it.
//
// Layout before gzip (the page's install worker reads the same format):
//   "STARDGF1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "stardew", id, version, build, entries: [{ area, path, bytes }] }
// area "framework" = a file of the published _framework folder (only the ones
// dotnet.js lists: old fingerprinted copies are left out), "content" = a file under
// Content/ (from `overrides` when that folder has the same path). gzip's own checksum
// covers the whole file.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

export const GAME_FILE_MAGIC = "STARDGF1";
export const GAME_FILE_FORMAT = 1;

function sorted(list) {
	return list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The files dotnet.js loads, plus dotnet.js itself. */
export function frameworkFiles(dir) {
	const boot = readFileSync(join(dir, "dotnet.js"), "utf8");
	const names = readdirSync(dir).filter((name) => name === "dotnet.js" || (statSync(join(dir, name)).isFile() && boot.includes(`"${name}"`)));
	for (const needed of ["dotnet.runtime.", "dotnet.native."]) {
		if (!names.some((name) => name.startsWith(needed) && name.endsWith(".js"))) throw new Error(`${dir} has no ${needed}*.js listed by dotnet.js`);
	}
	if (!names.some((name) => name.startsWith("dotnet.native.") && name.endsWith(".wasm"))) throw new Error(`${dir} has no dotnet.native wasm listed by dotnet.js`);
	return sorted(names.map((name) => ({ area: "framework", path: name, file: join(dir, name) })));
}

export function contentFiles(dir, overrides) {
	const out = [];
	const walk = (folder) => {
		for (const item of readdirSync(folder, { withFileTypes: true })) {
			const file = join(folder, item.name);
			if (item.isDirectory()) walk(file);
			else if (item.isFile()) {
				const path = relative(dir, file).split(sep).join("/");
				const replaced = overrides && join(overrides, ...path.split("/"));
				out.push({ area: "content", path, file: replaced && existsSync(replaced) ? replaced : file });
			}
		}
	};
	walk(dir);
	if (!out.some((item) => item.path === "XACT/Wave Bank.xwb")) throw new Error(`${dir} doesn't look like Stardew Valley's Content folder (no XACT/Wave Bank.xwb)`);
	return sorted(out);
}

export function planGameFile({ framework, content, overrides, version = "", build = {} }) {
	const files = [...frameworkFiles(framework), ...contentFiles(content, overrides)];
	const entries = files.map((item) => ({ area: item.area, path: item.path, bytes: statSync(item.file).size }));
	// Names the install: the page keeps one install and replaces it when a file with
	// another id is loaded.
	const id = createHash("sha256").update(JSON.stringify(entries)).update(readFileSync(join(framework, "dotnet.js"))).digest("hex").slice(0, 16);
	return { header: { format: GAME_FILE_FORMAT, game: "stardew", id, version, build, entries }, files: files.map((item) => item.file) };
}

async function* containerBytes(plan) {
	const header = Buffer.from(JSON.stringify(plan.header));
	const length = Buffer.alloc(4);
	length.writeUInt32LE(header.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, header]);
	for (const file of plan.files) yield* createReadStream(file, { highWaterMark: 1 << 20 });
}

export async function writeGameFile(options, destination) {
	const plan = planGameFile(options);
	await pipeline(containerBytes(plan), createGzip({ level: 9 }), destination);
	return plan.header;
}
