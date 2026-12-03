// Builds Angry Birds Collection game files (.abgame) for the MC-Web page from the
// player's own Android copies of the games (APK files). Nothing of the games is
// downloaded, uploaded or kept anywhere but this PC. A game file is a private copy
// for the person who built it: never publish or host it.
//
//   node tools/angrybirds/build.mjs [--apk FILE]... [--dir DIR] [--game ID] [--out-dir DIR]
//
// --apk      an APK to build from (repeat for several); default: every .apk in --dir
// --dir      where to look for APKs (default: Downloads\Angry Birds Collection, then Downloads)
// --game     only build this game: classic, space, starwars, starwars2, go
// --out-dir  where the game files go (default: Downloads)
//
// The browser runs each game's own compiled ARM code (its native library) on the
// page's ARM emulator; the game's own assets are packed as they are. Each APK is
// recognised by the native library inside it (any copy is accepted). Angry Birds Go!
// also needs its downloaded content: the "Full" APK carries it encrypted in
// assets/data.save (a backup of the game's data folder), which is decrypted here.
//
// Game file layout before gzip (the page's install worker reads the same):
//   "ANGRYBD1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game, title, id, version, build: { number }, lib, entries: [{ path, bytes }] }
// entries: "lib/<name>.so" first, then "assets/..." (and for Go! "files/...") as in the game.
import { createDecipheriv, createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip, inflateRawSync } from "node:zlib";
export const GAME_FILE_MAGIC = "ANGRYBD1";
// Newest build number per game that needs a new game file (patch-notes.json "newGameFile" builds).
export const GAMES = [
	{ id: "classic", game: "angrybirds", title: "Angry Birds", file: "AngryBirds", build: 1, libs: ["lib/armeabi-v7a/libangrybirds.so", "lib/armeabi/libangrybirds.so"] },
	{ id: "space", game: "angrybirdsspace", title: "Angry Birds Space", file: "AngryBirdsSpace", build: 1, libs: ["lib/armeabi-v7a/libAngryBirdsSpace.so"] },
	{ id: "starwars", game: "angrybirdsstarwars", title: "Angry Birds Star Wars", file: "AngryBirdsStarWars", build: 1, libs: ["lib/arm64-v8a/libabsw_arm32.so", "lib/armeabi-v7a/libAngryBirdsStarWars.so"] },
	{ id: "starwars2", game: "angrybirdsstarwars2", title: "Angry Birds Star Wars II", file: "AngryBirdsStarWars2", build: 1, libs: ["lib/arm64-v8a/libabsw2_arm32.so", "lib/armeabi-v7a/libAngryBirdsStarWarsII.so"] },
	{ id: "go", game: "angrybirdsgo", title: "Angry Birds Go!", file: "AngryBirdsGo", build: 1, libs: ["lib/armeabi-v7a/libABK.so"], data: true },
];
// assets/data.save in the "Full" Go! APK: AES-128-CBC, PKCS#5 (key and IV from its own restore code)
const GO_KEY = Buffer.from([-127, -12, -15, -82, -48, 80, -107, -126, -100, -47, -48, -18, -32, 71, -82, -90].map((b) => b & 255));
const GO_IV = Buffer.from([63, -58, -11, -126, 26, 62, 2, -60, 55, 87, 102, -89, -106, -81, -31, -8].map((b) => b & 255));

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const values = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
const say = (text) => console.log(`angrybirds: ${text}`);
function fail(text) {
	console.error(`angrybirds: ${text}`);
	process.exit(1);
}

// ---- zip reading (APKs and the Go! data backup), whole file in memory
export function zipEntries(buf) {
	let e = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
	if (e < 0) throw new Error("not a zip file");
	let count = buf.readUInt16LE(e + 10), o = buf.readUInt32LE(e + 16);
	// zip64 directory (big files): read the counts from the zip64 end record
	if (count === 0xffff || o === 0xffffffff) {
		const loc = e - 20;
		if (buf.readUInt32LE(loc) === 0x07064b50) {
			const z = Number(buf.readBigUInt64LE(loc + 8));
			count = Number(buf.readBigUInt64LE(z + 32)); o = Number(buf.readBigUInt64LE(z + 48));
		}
	}
	const out = [];
	for (let n = 0; n < count; n++) {
		if (buf.readUInt32LE(o) !== 0x02014b50) throw new Error("bad zip directory");
		const method = buf.readUInt16LE(o + 10);
		let csize = buf.readUInt32LE(o + 20), usize = buf.readUInt32LE(o + 24), local = buf.readUInt32LE(o + 42);
		const nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32);
		const name = buf.toString("utf8", o + 46, o + 46 + nl);
		// zip64 extra field
		for (let x = o + 46 + nl; x < o + 46 + nl + el;) {
			const id = buf.readUInt16LE(x), sz = buf.readUInt16LE(x + 2);
			if (id === 1) {
				let p = x + 4;
				if (usize === 0xffffffff) { usize = Number(buf.readBigUInt64LE(p)); p += 8; }
				if (csize === 0xffffffff) { csize = Number(buf.readBigUInt64LE(p)); p += 8; }
				if (local === 0xffffffff) { local = Number(buf.readBigUInt64LE(p)); p += 8; }
			}
			x += 4 + sz;
		}
		out.push({ name, method, csize, usize, local });
		o += 46 + nl + el + cl;
	}
	return out;
}
export function zipRead(buf, ent) {
	const start = ent.local + 30 + buf.readUInt16LE(ent.local + 26) + buf.readUInt16LE(ent.local + 28);
	const raw = buf.subarray(start, start + ent.csize);
	if (ent.method === 0) return raw;
	if (ent.method === 8) return inflateRawSync(raw);
	throw new Error(`${ent.name}: zip method ${ent.method}`);
}

// The APK's versionName from the binary AndroidManifest.xml (string pool + start tag attributes).
function versionName(axml) {
	try {
		if (axml.readUInt16LE(0) !== 3) return "";
		let o = 8;
		let strings = [];
		while (o < axml.length) {
			const type = axml.readUInt16LE(o), hsz = axml.readUInt16LE(o + 2), size = axml.readUInt32LE(o + 4);
			if (type === 1) { // string pool
				const n = axml.readUInt32LE(o + 8), flags = axml.readUInt32LE(o + 16), sStart = axml.readUInt32LE(o + 20);
				const utf8 = (flags & 0x100) !== 0;
				strings = [];
				for (let i = 0; i < n; i++) {
					let p = o + sStart + axml.readUInt32LE(o + hsz + 4 * i);
					if (utf8) {
						p += axml[p] & 0x80 ? 2 : 1; let len = axml[p]; if (len & 0x80) { len = ((len & 0x7f) << 8) | axml[p + 1]; p += 2; } else p += 1;
						strings.push(axml.toString("utf8", p, p + len));
					} else {
						let len = axml.readUInt16LE(p); p += 2; if (len & 0x8000) { len = ((len & 0x7fff) << 16) | axml.readUInt16LE(p); p += 2; }
						strings.push(axml.toString("utf16le", p, p + len * 2));
					}
				}
			} else if (type === 0x102) { // start tag
				const attrStart = axml.readUInt16LE(o + 24), attrSize = axml.readUInt16LE(o + 26), count = axml.readUInt16LE(o + 28);
				for (let i = 0; i < count; i++) {
					const a = o + 16 + attrStart + i * attrSize;
					if (strings[axml.readUInt32LE(a + 4)] === "versionName") { const raw = axml.readInt32LE(a + 8); if (raw >= 0) return strings[raw]; }
				}
				return "";
			}
			o += size;
		}
	} catch { /* unreadable manifest: no version */ }
	return "";
}

function identify(file) {
	const buf = fs.readFileSync(file);
	let entries;
	try { entries = zipEntries(buf); } catch { return null; }
	const names = new Map(entries.map((e) => [e.name, e]));
	for (const g of GAMES) {
		const lib = g.libs.find((l) => names.has(l));
		if (lib) return { g, buf, entries, names, lib };
	}
	return null;
}

function findApks() {
	const given = values("--apk");
	if (given.length) {
		for (const f of given) if (!fs.existsSync(f)) fail(`${f} doesn't exist`);
		return given;
	}
	const dirs = value("--dir") ? [value("--dir")] : [path.join(os.homedir(), "Downloads", "Angry Birds Collection"), path.join(os.homedir(), "Downloads")];
	for (const dir of dirs) {
		if (!fs.existsSync(dir)) continue;
		const apks = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith(".apk")).map((n) => path.join(dir, n));
		if (apks.length) return apks;
	}
	fail(`no APK files found in ${dirs.join(" or ")}. Pass --apk "D:\\path\\to\\game.apk".`);
}

// Go!: assets/data.save -> zip of the game's data folder; its files/data/... is the downloaded content.
// Decrypted in 16 MB steps into one buffer (no second whole-size copy); entries are inflated when read.
function goData(found) {
	const ent = found.names.get("assets/data.save");
	if (!ent) fail("this Angry Birds Go! APK has no assets/data.save, so its downloaded content (about 480 MB) is missing. Use the \"Full\" APK.");
	const enc = zipRead(found.buf, ent);
	const d = createDecipheriv("aes-128-cbc", GO_KEY, GO_IV);
	const plain = Buffer.allocUnsafe(enc.length + 16);
	let n = 0;
	for (let at = 0; at < enc.length; at += 16 << 20) n += d.update(enc.subarray(at, at + (16 << 20))).copy(plain, n);
	n += d.final().copy(plain, n);
	const zip = plain.subarray(0, n);
	const out = [];
	for (const e of zipEntries(zip)) {
		if (e.name.endsWith("/")) continue;
		// keep the game's content (files/data/...) and its index (cache_assets.xal, assets.xal_remote), never the backed-up profile or settings
		const m = /(?:^|\/)files\/(data\/.+|cache_assets\.xal|assets\.xal_remote)$/.exec(e.name);
		if (m) out.push({ path: "files/" + m[1], bytes: e.usize, read: () => zipRead(zip, e) });
	}
	if (!out.length) fail("assets/data.save holds no files/data content");
	return out;
}

// Entries are inflated one at a time, twice (once for the id hash, once while writing), so a big game
// (Go!: ~700 MB) never has all its files in memory at once.
async function buildOne(found, outDir) {
	const { g, buf, entries, lib } = found;
	const fromApk = (name, e) => ({ path: name, bytes: e.usize, read: () => zipRead(buf, e) });
	const list = [fromApk("lib/" + path.basename(lib), found.names.get(lib))];
	for (const e of entries) {
		if (!e.name.startsWith("assets/") || e.name.endsWith("/")) continue;
		if (g.data && e.name === "assets/data.save") continue;
		list.push(fromApk(e.name, e));
	}
	if (g.data) list.push(...goData(found));
	const read = (f) => {
		const data = f.read();
		if (data.length !== f.bytes) fail(`${f.path}: unpacked to ${data.length} bytes, the zip says ${f.bytes}`);
		return data;
	};
	const version = found.names.has("AndroidManifest.xml") ? versionName(zipRead(buf, found.names.get("AndroidManifest.xml"))) : "";
	const hash = createHash("sha256");
	for (const f of list) hash.update(f.path).update(read(f));
	const id = hash.update(String(g.build)).digest("hex").slice(0, 16);
	const header = { format: 1, game: g.game, title: g.title, id, version, build: { number: g.build }, lib: list[0].path, entries: list.map((f) => ({ path: f.path, bytes: f.bytes })) };
	const out = path.join(outDir, `${g.file}_${g.build}.abgame`);
	const total = list.reduce((s, f) => s + f.bytes, 0);
	say(`${g.title}${version ? " " + version : ""}: ${list.length} files, ${(total / 1048576).toFixed(0)} MB -> ${out}`);
	async function* bytes() {
		const json = Buffer.from(JSON.stringify(header));
		const len = Buffer.alloc(4); len.writeUInt32LE(json.length);
		yield Buffer.concat([Buffer.from(GAME_FILE_MAGIC, "latin1"), len, json]);
		for (const f of list) yield read(f);
	}
	// written next to the output first, so a build that stops halfway never leaves a cut-short game file
	const part = out + ".part";
	await pipeline(bytes(), createGzip({ level: 6 }), fs.createWriteStream(part));
	fs.renameSync(part, out);
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on the Angry Birds page with LOAD GAME FILE.`);
	return out;
}

async function main() {
	const only = value("--game");
	if (only && !GAMES.some((g) => g.id === only)) fail(`--game must be one of ${GAMES.map((g) => g.id).join(", ")}`);
	const outDir = path.resolve(value("--out-dir") || path.join(os.homedir(), "Downloads"));
	const built = new Set();
	for (const apk of findApks()) {
		const found = identify(apk);
		if (!found) { say(`skipped ${path.basename(apk)}: not one of the five games`); continue; }
		if (only && found.g.id !== only) continue;
		if (built.has(found.g.id)) { say(`skipped ${path.basename(apk)}: ${found.g.title} was already built from another APK`); continue; }
		say(`${path.basename(apk)}: ${found.g.title} (${found.lib})`);
		await buildOne(found, outDir);
		built.add(found.g.id);
	}
	if (!built.size) fail(only ? `no APK of ${only} found` : "none of the APKs is an Angry Birds game this page runs");
}

main().catch((error) => fail(error?.message || String(error)));
