// Terraria game file: the browser build plus the game's Content folder, packed
// into one gzip file that the site's Terraria page imports.
//
// Built on a PC from the player's own copy of Terraria; meant to be carried to
// a Chromebook (USB stick, Drive) and loaded from the page. It is a private
// copy for the person who built it: never publish or host it.
//
//   node game-file.mjs --framework DIR --content DIR [--version V] [--out FILE]
//
// Layout before gzip (the page's install worker reads the same format):
//   "TERRAGF1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "terraria", version, build, entries: [{ area, path, bytes }] }
// area "framework" = a file of the published _framework folder (only the ones
// dotnet.js lists: old fingerprinted copies are left out), "content" = a file
// under Content/. gzip's own checksum covers the whole file.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

export const GAME_FILE_MAGIC = "TERRAGF1";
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

export function contentFiles(dir) {
	const out = [];
	const walk = (folder) => {
		for (const item of readdirSync(folder, { withFileTypes: true })) {
			const file = join(folder, item.name);
			if (item.isDirectory()) walk(file);
			else if (item.isFile()) out.push({ area: "content", path: relative(dir, file).split(sep).join("/"), file });
		}
	};
	walk(dir);
	if (!out.some((item) => item.path === "Wave Bank.xwb")) throw new Error(`${dir} doesn't look like Terraria's Content folder (no Wave Bank.xwb)`);
	return sorted(out);
}

export function planGameFile({ framework, content, version = "", build = {} }) {
	const files = [...frameworkFiles(framework), ...contentFiles(content)];
	const entries = files.map((item) => ({ area: item.area, path: item.path, bytes: statSync(item.file).size }));
	// Names the install: the page keeps one install and replaces it when a file
	// with another id is loaded.
	const id = createHash("sha256").update(JSON.stringify(entries)).update(readFileSync(join(framework, "dotnet.js"))).digest("hex").slice(0, 16);
	return { header: { format: GAME_FILE_FORMAT, game: "terraria", id, version, build, entries }, files: files.map((item) => item.file) };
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
	await pipeline(containerBytes(plan), createGzip({ level: 6 }), destination);
	return plan.header;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
	const args = process.argv.slice(2);
	const value = (flag) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1]; };
	const framework = value("--framework"), content = value("--content");
	if (!framework || !content) {
		console.error("usage: node game-file.mjs --framework DIR --content DIR [--version V] [--out FILE]");
		process.exit(2);
	}
	const version = value("--version") || "";
	const plan = planGameFile({ framework, content, version });
	// Named Game_Build#, after the newest terraria build in patch-notes.json (0 if unreadable).
	const number = await import("../../patch-notes.mjs").then((m) => m.newestBuild(m.readNotes(), "terraria"), () => 0);
	const out = resolve(value("--out") || `Terraria_${number}.tgame`);
	const total = plan.header.entries.reduce((n, entry) => n + entry.bytes, 0);
	console.log(`packing ${plan.header.entries.length} files (${(total / 1048576).toFixed(0)} MB) into ${out}`);
	const started = Date.now();
	await writeGameFile({ framework, content, version }, createWriteStream(out));
	console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)}s: ${(statSync(out).size / 1048576).toFixed(0)} MB`);
}
