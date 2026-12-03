// Builds a Dome Keeper game file (.dkgame) for MC-Web from the player's own
// copy of Dome Keeper (v4.x, Godot 4.2/4.3). Nothing of the game is hosted.
//
//   node tools/domekeeper/build.mjs [--game DIR] [--out FILE] [--home DIR]
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip, inflateRawSync } from "node:zlib";

const GAME_FILE_BUILD = 1;
const ENGINE = {
	url: "https://github.com/godotengine/godot-builds/releases/download/4.3-stable/Godot_v4.3-stable_export_templates.tpz",
	entry: "templates/web_nothreads_release.zip",
};
const ENGINE_FILES = ["godot.js", "godot.wasm", "godot.audio.worklet.js"];
const DB_FROM = "req=IDBFS.indexedDB().open(name,IDBFS.DB_VERSION)";
const DB_TO = "req=IDBFS.indexedDB().open((globalThis.DOMEKEEPER_DB||\"\")+name,IDBFS.DB_VERSION)";
export const GAME_FILE_MAGIC = "DOMEKPR1";

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "domekeeper"));
const say = (text) => console.log(`domekeeper: ${text}`);
function fail(text) { console.error(`domekeeper: ${text}`); process.exit(1); }

function steamLibraries() {
	const out = new Set();
	for (const root of ["C:\\Program Files (x86)\\Steam", "C:\\Program Files\\Steam"]) {
		const vdf = path.join(root, "steamapps", "libraryfolders.vdf");
		if (!fs.existsSync(vdf)) continue;
		out.add(root);
		for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) out.add(m[1].replace(/\\\\/g, "\\"));
	}
	return [...out];
}
function findGame() {
	const given = value("--game");
	const tries = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "Dome Keeper"));
	for (const dir of tries) if (fs.existsSync(path.join(dir, "domekeeper.pck"))) return dir;
	fail(given ? `no domekeeper.pck in ${given}` : "Dome Keeper wasn't found. Pass --game \"C:\\path\\to\\Dome Keeper\".");
}

async function range(url, from, to) {
	const res = await fetch(url, { headers: { range: `bytes=${from}-${to}`, "user-agent": "mcweb-domekeeper-build" }, redirect: "follow" });
	if (res.status !== 206) throw new Error(`engine download answered ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}
async function zipEntry(url, name) {
	const head = await fetch(url, { method: "HEAD", headers: { "user-agent": "mcweb-domekeeper-build" }, redirect: "follow" });
	const total = Number(head.headers.get("content-length"));
	const tail = await range(url, total - 65558, total - 1);
	const e = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	const cd = await range(url, tail.readUInt32LE(e + 16), tail.readUInt32LE(e + 16) + tail.readUInt32LE(e + 12) - 1);
	for (let o = 0; o < cd.length;) {
		const m = cd.readUInt16LE(o + 10), cs = cd.readUInt32LE(o + 20);
		const nl = cd.readUInt16LE(o + 28), el = cd.readUInt16LE(o + 30), cl = cd.readUInt16LE(o + 32), lh = cd.readUInt32LE(o + 42);
		if (cd.toString("utf8", o + 46, o + 46 + nl) === name) {
			const loc = await range(url, lh, lh + 29);
			const start = lh + 30 + loc.readUInt16LE(26) + loc.readUInt16LE(28);
			const raw = await range(url, start, start + cs - 1);
			return m === 8 ? inflateRawSync(raw) : raw;
		}
		o += 46 + nl + el + cl;
	}
	throw new Error(`${name} not found`);
}
function unzip(buf) {
	const e = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	const out = {};
	for (let o = buf.readUInt32LE(e + 16), n = buf.readUInt16LE(e + 10); n > 0; n--) {
		const m = buf.readUInt16LE(o + 10), cs = buf.readUInt32LE(o + 20);
		const nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), lh = buf.readUInt32LE(o + 42);
		const name = buf.toString("utf8", o + 46, o + 46 + nl);
		const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
		const data = buf.subarray(start, start + cs);
		out[name] = m === 8 ? inflateRawSync(data) : Buffer.from(data);
		o += 46 + nl + el + cl;
	}
	return out;
}
async function engine() {
	const saved = path.join(HOME, "web_nothreads_release.zip");
	let zip = fs.existsSync(saved) ? fs.readFileSync(saved) : null;
	if (!zip) {
		say("downloading Godot 4.3 single-threaded WebGL 2 engine (~10 MB)...");
		zip = await zipEntry(ENGINE.url, ENGINE.entry);
		fs.mkdirSync(HOME, { recursive: true });
		fs.writeFileSync(saved, zip);
	}
	const files = unzip(zip);
	for (const name of ENGINE_FILES) if (!files[name]) fail(`engine missing ${name}`);
	const js = files["godot.js"].toString("utf8");
	if (js.split(DB_FROM).length !== 2) fail("godot.js IDBFS anchor not found");
	files["godot.js"] = Buffer.from(js.replace(DB_FROM, DB_TO), "utf8");
	return files;
}

// Patch GDPC v2 pack in-place (streaming):
// 1. Replace desktop ModLoader scripts with no-op stubs (ModLoader crashes Godot 4.3 web WASM on boot).
// 2. Patch LandingStage.gd to generate the map synchronously without Thread.new() (single-threaded web).
const STUBS = {
	"res://addons/mod_loader/mod_loader_store.gd": Buffer.from("extends Node\nvar mod_data := {}\nvar ml_options := {}\n"),
	"res://addons/mod_loader/mod_loader.gd": Buffer.from("extends Node\nfunc _init(): pass\nfunc _ready(): pass\n"),
};
const PATCHES = {
	"res://stages/landing/LandingStage.gd": (text) => text.replace(
		/func startGenerationThread\(\):[\s\S]*?generator\.logReportToOutput\(\)/,
		`func startGenerationThread():
	var tileDataGenerator: PackedScene = preload("res://content/map/generation/TileDataGenerator.tscn")
	generator = tileDataGenerator.instantiate()
	generator.init(levelStartData.mapArchetype, Level.levelSeed + generationFailureCounter)
	generator.generate()
	if not generator or not generator.finishedSuccessful:
		retry_generation(generator)
		return
	var tileData = generator.popTileData()
	if tileData.get_mineable_tile_count() < 300:
		retry_generation(generator)
		return
	levelStartData.tileData = tileData
	generationFinished = true`
	),
};

function readPackEdits(pckPath) {
	const fd = fs.openSync(pckPath, "r");
	const read = (p, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, p); return b; };
	const head = read(0, 100);
	if (head.toString("latin1", 0, 4) !== "GDPC" || head.readUInt32LE(4) !== 2) fail("expected Godot 4 GDPC v2 pack");
	const ver = `${head.readUInt32LE(8)}.${head.readUInt32LE(12)}.${head.readUInt32LE(16)}`;
	const base = Number(head.readBigUInt64LE(24)), count = head.readUInt32LE(96);
	const dir = read(100, base - 100);
	const edits = [];
	let p = 0;
	for (let i = 0; i < count; i++) {
		const len = dir.readUInt32LE(p);
		const name = dir.toString("utf8", p + 4, p + 4 + len).replace(/\0+$/, "");
		const off = Number(dir.readBigUInt64LE(p + 4 + len));
		const sz = Number(dir.readBigUInt64LE(p + 12 + len));
		if (STUBS[name] || PATCHES[name]) {
			const stub = STUBS[name] || Buffer.from(PATCHES[name](read(base + off, sz).toString("utf8")), "utf8");
			if (stub.length > sz) fail(`patch for ${name} larger than original (${stub.length} > ${sz})`);
			// Pad with spaces so file size & all offsets stay identical!
			const padded = Buffer.concat([stub, Buffer.alloc(sz - stub.length, 0x20)]);
			const md5 = createHash("md5").update(padded).digest();
			edits.push({ offset: 100 + p + 20 + len, bytes: md5 });
			edits.push({ offset: base + off, bytes: padded });
		}
		p += 4 + len + 36;
	}
	fs.closeSync(fd);
	return { ver, size: fs.statSync(pckPath).size, edits };
}

async function* gameFileBytes(header, engineFiles, pckPath, edits) {
	const json = Buffer.from(JSON.stringify(header));
	const length = Buffer.alloc(4);
	length.writeUInt32LE(json.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), length, json]);
	for (const name of ENGINE_FILES) yield engineFiles[name];
	let pos = 0;
	for await (const chunk of fs.createReadStream(pckPath, { highWaterMark: 1 << 20 })) {
		let out = chunk;
		for (const edit of edits) {
			if (edit.offset < pos + chunk.length && edit.offset + edit.bytes.length > pos) {
				if (out === chunk) out = Buffer.from(chunk);
				for (let i = 0; i < edit.bytes.length; i++) {
					const at = edit.offset + i - pos;
					if (at >= 0 && at < out.length) out[at] = edit.bytes[i];
				}
			}
		}
		yield out;
		pos += chunk.length;
	}
}

async function main() {
	const game = findGame();
	const pck = path.join(game, "domekeeper.pck");
	say(`game: ${game}`);
	const pack = readPackEdits(pck);
	say(`pack: Godot ${pack.ver}, ${(pack.size / 1048576).toFixed(0)} MB (${pack.edits.length / 2} web stubs)`);
	const engineFiles = await engine();
	const entries = [...ENGINE_FILES.map((name) => ({ path: name, bytes: engineFiles[name].length })), { path: "game.pck", bytes: pack.size }];
	const stat = fs.statSync(pck);
	const id = createHash("sha256").update(JSON.stringify({ entries, mtime: stat.mtimeMs, b: GAME_FILE_BUILD }))
		.update(engineFiles["godot.js"]).digest("hex").slice(0, 16);
	const header = { format: 1, game: "domekeeper", id, version: "", build: { number: GAME_FILE_BUILD }, entries };
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `DomeKeeper_${GAME_FILE_BUILD}.dkgame`));
	say(`packing into ${out} ...`);
	await pipeline(gameFileBytes(header, engineFiles, pck, pack.edits), createGzip({ level: 1 }), fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB, id ${id}). Load it on the Dome Keeper page.`);
}

main().catch((e) => fail(e?.message || String(e)));
