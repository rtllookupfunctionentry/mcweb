// Builds a Brotato game file (.btgame) for the MC-Web page from the player's
// own copy of the game (Epic Games or Steam, Windows). Nothing of the game is
// downloaded, uploaded or kept anywhere but this PC. The game file is a
// private copy for the person who built it: never publish or host it.
//
//   node tools/brotato/build.mjs [--game DIR] [--out FILE] [--home DIR]
//
// --game   the game folder, the one with Brotato.pck (default: found from Epic Games or Steam)
// --out    where the game file goes (default: Downloads\Brotato_<build>.btgame)
// --home   where the engine download is kept (default: %USERPROFILE%\.mcweb\brotato)
//
// Brotato is a Godot 3 game: Brotato.pck holds all of it (scenes, the game's
// own compiled GDScript, art, sound). The browser runs that same pack on the
// official Godot 3.7-dev1 web engine (godotengine/godot-builds, checked by
// SHA-256), the engine line the game itself was exported with. Two edits:
//   - the pack's "_custom_features" setting ("epic" or "steam") is blanked
//     byte for byte, so the game's own platform code picks its LocalPlatform
//     (no store login) instead of loading the Epic or Steam native plugin,
//     which can't run in a browser. Every other byte of the pack is the game's.
//   - the engine's save database gets a per-account name prefix
//     (globalThis.BROTATO_DB, set by the page), so each MC-Web account on a
//     device has its own saves.
//
// Game file layout before gzip (the page's install worker reads the same):
//   "BROTATO1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "brotato", id, version, build: { number }, entries: [{ path, bytes }] }
// entries: godot.js, godot.wasm, godot.audio.worklet.js, game.pck
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip, inflateRawSync } from "node:zlib";

// The newest Brotato build in patch-notes.json that needs a new game file.
const GAME_FILE_BUILD = 1;
const ENGINE = {
	url: "https://github.com/godotengine/godot-builds/releases/download/3.7-dev1/Godot_v3.7-dev1_export_templates.tpz",
	entry: "templates/webassembly_release.zip",
	sha256: "aa040065701367716638f080e903dd6747cfd31dedc830167bd614aad386a155",
};
const ENGINE_FILES = ["godot.js", "godot.wasm", "godot.audio.worklet.js"];
const DB_FROM = "req=IDBFS.indexedDB().open(name,IDBFS.DB_VERSION)";
const DB_TO = "req=IDBFS.indexedDB().open((globalThis.BROTATO_DB||\"\")+name,IDBFS.DB_VERSION)";
export const GAME_FILE_MAGIC = "BROTATO1";

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "brotato"));
const say = (text) => console.log(`brotato: ${text}`);
function fail(text) {
	console.error(`brotato: ${text}`);
	process.exit(1);
}

// ---- the game ----
function steamLibraries() {
	const roots = ["C:\\Program Files (x86)\\Steam", "C:\\Program Files\\Steam"];
	const out = new Set();
	for (const root of roots) {
		const vdf = path.join(root, "steamapps", "libraryfolders.vdf");
		if (!fs.existsSync(vdf)) continue;
		out.add(root);
		for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) out.add(m[1].replace(/\\\\/g, "\\"));
	}
	return [...out];
}
function findGame() {
	const given = value("--game");
	const tries = given ? [given] : [
		path.join(process.env.ProgramFiles || "C:\\Program Files", "Epic Games", "Brotato"),
		...steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "Brotato")),
	];
	for (const dir of tries) if (fs.existsSync(path.join(dir, "Brotato.pck"))) return dir;
	fail(given ? `no Brotato.pck in ${given}` : "Brotato wasn't found in Epic Games or Steam. Install it, or pass --game \"D:\\path\\to\\Brotato\".");
}

// Godot 3 pack (format 1): the file list, and where project.binary's
// _custom_features value sits in it.
function readPack(file) {
	const fd = fs.openSync(file, "r");
	const read = (pos, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, pos); return b; };
	const head = read(0, 88);
	if (head.toString("latin1", 0, 4) !== "GDPC") fail(`${file} isn't a Godot pack`);
	const [format, major, minor, patch] = [0, 1, 2, 3].map((i) => head.readUInt32LE(4 + 4 * i));
	if (format !== 1 || major !== 3) fail(`${file} is a Godot ${major}.${minor} pack (format ${format}); this builder knows Godot 3 packs`);
	const count = head.readUInt32LE(84);
	let pos = 88;
	let project = null;
	for (let i = 0; i < count; i++) {
		const len = read(pos, 4).readUInt32LE(0);
		const name = read(pos + 4, len).toString("utf8").replace(/\0+$/, "");
		const meta = read(pos + 4 + len, 16);
		if (name === "res://project.binary") project = { offset: Number(meta.readBigUInt64LE(0)), size: Number(meta.readBigUInt64LE(8)) };
		pos += 4 + len + 32;
	}
	if (!project) fail("the pack has no project.binary");
	const settings = read(project.offset, project.size);
	const key = Buffer.from("_custom_features");
	const at = settings.indexOf(key);
	let edit = null;
	if (at >= 0) {
		// u32 key length | key | u32 value length | Variant: u32 type (4 = String) | u32 length | bytes
		const v = at + key.length + 4;
		if (settings.readUInt32LE(v) !== 4) fail("the pack's _custom_features isn't a string");
		const n = settings.readUInt32LE(v + 4);
		const old = settings.toString("utf8", v + 8, v + 8 + n);
		edit = { offset: project.offset + v + 8, bytes: Buffer.alloc(n, "x"), old };
	}
	fs.closeSync(fd);
	return { version: `${major}.${minor}.${patch}`, size: fs.statSync(file).size, edit };
}

// ---- the engine ----
async function range(url, from, to) {
	const res = await fetch(url, { headers: { range: `bytes=${from}-${to}`, "user-agent": "mcweb-brotato-build" }, redirect: "follow" });
	if (res.status !== 206) throw new Error(`the engine download answered ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}
// One entry of a remote zip, fetched with range requests (the whole template set is 500 MB; this is 5 MB).
async function zipEntry(url, name) {
	const head = await fetch(url, { method: "HEAD", redirect: "follow", headers: { "user-agent": "mcweb-brotato-build" } });
	const size = Number(head.headers.get("content-length"));
	if (!size) throw new Error("the engine download has no size");
	const tail = await range(url, size - 65558, size - 1);
	const e = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	const cdSize = tail.readUInt32LE(e + 12), cdOfs = tail.readUInt32LE(e + 16);
	const cd = await range(url, cdOfs, cdOfs + cdSize - 1);
	for (let o = 0; o < cd.length;) {
		const method = cd.readUInt16LE(o + 10), csize = cd.readUInt32LE(o + 20);
		const nl = cd.readUInt16LE(o + 28), el = cd.readUInt16LE(o + 30), cl = cd.readUInt16LE(o + 32), local = cd.readUInt32LE(o + 42);
		if (cd.toString("utf8", o + 46, o + 46 + nl) === name) {
			const lh = await range(url, local, local + 29);
			const start = local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
			const data = await range(url, start, start + csize - 1);
			return method === 8 ? inflateRawSync(data) : data;
		}
		o += 46 + nl + el + cl;
	}
	throw new Error(`${name} isn't in the engine download`);
}
// Files of a zip held in memory.
function unzip(buf) {
	const e = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	const out = {};
	for (let o = buf.readUInt32LE(e + 16), n = buf.readUInt16LE(e + 10); n > 0; n--) {
		const method = buf.readUInt16LE(o + 10), csize = buf.readUInt32LE(o + 20);
		const nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), local = buf.readUInt32LE(o + 42);
		const name = buf.toString("utf8", o + 46, o + 46 + nl);
		const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		const data = buf.subarray(start, start + csize);
		out[name] = method === 8 ? inflateRawSync(data) : Buffer.from(data);
		o += 46 + nl + el + cl;
	}
	return out;
}
async function engine() {
	const saved = path.join(HOME, "webassembly_release.zip");
	let zip = fs.existsSync(saved) ? fs.readFileSync(saved) : null;
	const sha = (b) => createHash("sha256").update(b).digest("hex");
	if (!zip || sha(zip) !== ENGINE.sha256) {
		say("downloading the Godot 3.7-dev1 web engine (about 5 MB of the official template set)...");
		zip = await zipEntry(ENGINE.url, ENGINE.entry);
		if (sha(zip) !== ENGINE.sha256) fail("the engine download didn't match its SHA-256; run the build again");
		fs.mkdirSync(HOME, { recursive: true });
		fs.writeFileSync(saved, zip);
	}
	const files = unzip(zip);
	for (const name of ENGINE_FILES) if (!files[name]) fail(`the engine has no ${name}`);
	const js = files["godot.js"].toString("utf8");
	if (js.split(DB_FROM).length !== 2) fail("the engine's save database code isn't where the builder expects it");
	files["godot.js"] = Buffer.from(js.replace(DB_FROM, DB_TO), "utf8");
	return files;
}

// ---- the game file ----
async function* gameFileBytes(header, engineFiles, pck, edit) {
	const json = Buffer.from(JSON.stringify(header));
	const length = Buffer.alloc(4);
	length.writeUInt32LE(json.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, json]);
	for (const name of ENGINE_FILES) yield engineFiles[name];
	// The pack as it is, with the one edit laid over its bytes.
	let pos = 0;
	for await (const chunk of fs.createReadStream(pck, { highWaterMark: 1 << 20 })) {
		if (edit && edit.offset < pos + chunk.length && edit.offset + edit.bytes.length > pos) {
			const copy = Buffer.from(chunk);
			for (let i = 0; i < edit.bytes.length; i++) {
				const at = edit.offset + i - pos;
				if (at >= 0 && at < copy.length) copy[at] = edit.bytes[i];
			}
			yield copy;
		} else yield chunk;
		pos += chunk.length;
	}
}

async function main() {
	const game = findGame();
	const pck = path.join(game, "Brotato.pck");
	say(`game: ${game}`);
	const pack = readPack(pck);
	say(`pack: Godot ${pack.version}, ${(pack.size / 1048576).toFixed(0)} MB${pack.edit ? `, store "${pack.edit.old}" -> none` : ""}`);
	const engineFiles = await engine();
	const entries = [...ENGINE_FILES.map((name) => ({ path: name, bytes: engineFiles[name].length })), { path: "game.pck", bytes: pack.size }];
	// Names the install: the page keeps one install and replaces it when a file with another id is loaded.
	const stat = fs.statSync(pck);
	const id = createHash("sha256").update(JSON.stringify({ entries, mtime: stat.mtimeMs, b: GAME_FILE_BUILD }))
		.update(engineFiles["godot.js"]).digest("hex").slice(0, 16);
	const header = { format: 1, game: "brotato", id, version: "", build: { number: GAME_FILE_BUILD }, entries };
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `Brotato_${GAME_FILE_BUILD}.btgame`));
	say(`packing into ${out} ...`);
	await pipeline(gameFileBytes(header, engineFiles, pck, pack.edit), createGzip({ level: 6 }), fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on the Brotato page with LOAD GAME FILE.`);
}

main().catch((error) => fail(error?.message || String(error)));
