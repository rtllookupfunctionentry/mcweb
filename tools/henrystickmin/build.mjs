// Builds a Henry Stickmin Collection game file (.hsgame) for MC-Web from the
// player's own copy (Henry.swf, HenryFtC.swf, HenryCtM.swf, HenryCtM2.swf)
// paired with the open-source Ruffle WebAssembly Flash player.
//
//   node tools/henrystickmin/build.mjs [--game DIR] [--out FILE] [--home DIR]
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip, deflateSync, inflateSync } from "node:zlib";
import { compactShapes } from "./compact-swf.mjs";
import { patchAirFiles, selectChapter } from "./chapters.mjs";
import { trimChapterRoot } from "./trim-chapter-root.mjs";

export const GAME_FILE_MAGIC = "HENRY001";

const args = process.argv.slice(2);
const GAME_FILE_BUILD = 4;
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "henrystickmin"));
const say = (text) => console.log(`henrystickmin: ${text}`);
function fail(text) { console.error(`henrystickmin: ${text}`); process.exit(1); }

function findGame() {
	const given = value("--game");
	const tries = given ? [given] : [
		path.join(os.homedir(), "Downloads", "The Henry Stickmin Collection"),
		"C:\\Program Files (x86)\\Steam\\steamapps\\common\\The Henry Stickmin Collection",
		"C:\\Program Files\\Steam\\steamapps\\common\\The Henry Stickmin Collection",
	];
	for (const dir of tries) if (fs.existsSync(path.join(dir, "Henry.swf"))) return dir;
	fail(given ? `no Henry.swf in ${given}` : "The Henry Stickmin Collection wasn't found. Pass --game \"C:\\path\\to\\The Henry Stickmin Collection\".");
}

function ensureRuffle() {
	const dir = path.join(HOME, "ruffle");
	const mod = path.join(dir, "node_modules", "@ruffle-rs", "ruffle");
	if (!fs.existsSync(path.join(mod, "ruffle.js"))) {
		say("downloading @ruffle-rs/ruffle WebAssembly engine...");
		fs.mkdirSync(dir, { recursive: true });
		execSync("npm install --silent @ruffle-rs/ruffle", { cwd: dir, stdio: "inherit" });
	}
	const out = [];
	for (const name of fs.readdirSync(mod)) {
		if (name === "ruffle.js" || name.endsWith(".wasm") || (name.endsWith(".js") && !name.endsWith(".map"))) {
			out.push({ path: name, full: path.join(mod, name) });
		}
	}
	return out;
}

function patchEpisodeUrls(body, chapter) {
	// Skip the SWF stage rectangle, frame rate, and frame count.
	let at = Math.ceil((5 + 4 * (body[0] >> 3)) / 8) + 4;
	while (at + 2 <= body.length) {
		const tag = body.readUInt16LE(at);
		at += 2;
		let size = tag & 63;
		if (size === 63) {
			size = body.readUInt32LE(at);
			at += 4;
		}
		if (at + size > body.length) break;
		if ((tag >> 6) === 82) {
			const endOfName = body.indexOf(0, at + 4);
			if (endOfName < at + size && body.toString("ascii", at + 4, endOfName) === "com/innersloth/henry/Main") {
				const abc = body.subarray(endOfName + 1, at + size);
				const signature = createHash("sha256").update(abc).digest("hex").slice(0, 24);
				if (signature !== "91ca8153ca615e1b3fbf0d5a") throw new Error("Unsupported Henry.swf startup code");
				// AIR's File.resolvePath(episode).url returns an empty URL in Ruffle.
				// Push the existing episode filename directly. NOP padding preserves
				// the code length and the original jump and exception offsets.
				for (const filenameIndex of [0x45, 0x58, 0x5a]) {
					const sequence = Buffer.from([0x62, 4, 0x2c, filenameIndex, 0x46, 0x29, 1, 0x66, 0x2d]);
					const offset = abc.indexOf(sequence);
					if (offset < 0 || abc.indexOf(sequence, offset + 1) >= 0) throw new Error("Unrecognized episode loader");
					abc.fill(0x02, offset, offset + sequence.length);
					abc[offset] = 0x2c;
					abc[offset + 1] = filenameIndex;
				}
				selectChapter(abc, chapter);
				return;
			}
		}
		at += size;
	}
	throw new Error("Henry.swf is missing its startup code");
}

function prepareMovie(swf, name, chapter, resources, episodeBodies) {
	if (swf.toString("ascii", 0, 3) !== "CWS") throw new Error(`Unsupported ${name} compression`);
	const body = inflateSync(swf.subarray(8));
	if (body.length + 8 !== swf.readUInt32LE(4)) throw new Error(`Incomplete ${name}`);
	if (chapter) patchEpisodeUrls(body, chapter);
	const optimized = compactShapes(patchAirFiles(body, chapter, resources));
	const output = episodeBodies ? trimChapterRoot(optimized.body, episodeBodies) : optimized.body;
	const header = Buffer.from(swf.subarray(0, 8));
	header.writeUInt32LE(output.length + 8, 4);
	say(`${name}: shared ${optimized.removed} duplicate shape definitions`);
	return Buffer.concat([header, deflateSync(output, { level: 1 })]);
}

async function* streamEntries(header, files) {
	const json = Buffer.from(JSON.stringify(header));
	const len = Buffer.alloc(4);
	len.writeUInt32LE(json.length);
	yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), len, json]);
	for (const f of files) {
		if (f.data) yield f.data;
		else for await (const chunk of fs.createReadStream(f.full, { highWaterMark: 1 << 20 })) yield chunk;
	}
}

async function main() {
	const game = findGame();
	say(`game: ${game}`);
	const files = [...ensureRuffle()];
	const resources = fs.readdirSync(game).filter((name) => name.endsWith("_english.txt"))
		.map((name) => [name, fs.readFileSync(path.join(game, name), "utf8")]);
	const main = fs.readFileSync(path.join(game, "Henry.swf"));
	for (const [chapter, name] of [["menu", "Henry.swf"], ["ftc", "Henry-FtC.swf"], ["ctm", "Henry-CtM.swf"]]) {
		const episodeBodies = chapter === "ctm" ? ["HenryCtM.swf", "HenryCtM2.swf"].map((episode) =>
			inflateSync(fs.readFileSync(path.join(game, episode)).subarray(8))) : undefined;
		files.push({ path: name, data: prepareMovie(main, name, chapter, resources, episodeBodies) });
	}
	for (const name of ["HenryFtC.swf", "HenryCtM.swf", "HenryCtM2.swf"]) {
		files.push({ path: name, data: prepareMovie(fs.readFileSync(path.join(game, name)), name) });
	}
	const entries = files.map((f) => ({ path: f.path, bytes: f.data?.length ?? fs.statSync(f.full).size }));
	const hash = createHash("sha256").update(JSON.stringify({ entries, b: GAME_FILE_BUILD }));
	const id = hash.digest("hex").slice(0, 16);
	const header = { format: 1, game: "henrystickmin", id, version: `build ${GAME_FILE_BUILD}`, build: { number: GAME_FILE_BUILD }, entries };
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `HenryStickmin_${GAME_FILE_BUILD}.hsgame`));
	fs.mkdirSync(path.dirname(out), { recursive: true });
	say(`packing ${files.length} files into ${out} ...`);
	await pipeline(streamEntries(header, files), createGzip({ level: 1 }), fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB, id ${id}).`);
}

main().catch((e) => fail(e?.message || String(e)));
