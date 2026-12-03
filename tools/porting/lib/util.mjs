// Shared helpers for the porting toolkit (tools/porting). No npm packages: Node 22+ only.
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { createGzip, inflateRawSync } from "node:zlib";

export const ROOT = path.resolve(process.env.MCWEB_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".."));
export const HOME_BASE = process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb");
export const DOWNLOADS = process.env.MCWEB_DOWNLOADS || path.join(os.homedir(), "Downloads");

// ---- command line ----
export function parseArgs(argv) {
	const out = { _: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith("--")) { out._.push(a); continue; }
		const key = a.slice(2);
		const next = argv[i + 1];
		if (next === undefined || next.startsWith("--")) out[key] = true;
		else { out[key] = next; i++; }
	}
	return out;
}

let tag = "port";
export const setTag = (t) => { tag = t; };
export const events = new EventEmitter();
export const say = (text) => { console.log(`${tag}: ${text}`); events.emit("line", { kind: "say", text }); };
export const warn = (text) => { console.warn(`${tag}: WARNING: ${text}`); events.emit("line", { kind: "warn", text }); };
export class Stop extends Error {}
export const fail = (text) => { throw new Stop(text); };

export const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
export const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

/** Every file under dir: [{ rel: "a/b.png", full }] (rel uses forward slashes). */
export function walk(dir, prefix = "") {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
		if (ent.isDirectory()) out.push(...walk(full, rel));
		else if (ent.isFile()) out.push({ rel, full });
	}
	return out;
}

// ---- names ----
/** "Luck be a Landlord" -> "LuckBeALandlord" */
export const pascal = (name) => name.replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").map((w) => w[0].toUpperCase() + w.slice(1)).join("");
/** a site game id: lowercase letters and digits only, like "landlord" or "domekeeper" */
export const isId = (id) => /^[a-z][a-z0-9]{1,23}$/.test(id);
/** 8-character file magic, e.g. "HOLLOWK1" */
export function magicFor(id) {
	const base = id.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7);
	return (base + "GAME").slice(0, 7) + "1";
}

// ---- Steam ----
export function steamLibraries() {
	const out = new Set();
	for (const root of ["C:\\Program Files (x86)\\Steam", "C:\\Program Files\\Steam"]) {
		const vdf = path.join(root, "steamapps", "libraryfolders.vdf");
		if (!exists(vdf)) continue;
		out.add(root);
		for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) out.add(m[1].replace(/\\\\/g, "\\"));
	}
	return [...out];
}
/** The Steam app id of an installed game folder (from steamapps/appmanifest_*.acf), or null. */
function steamManifests() {
	const games = [];
	for (const lib of steamLibraries()) {
		const apps = path.join(lib, "steamapps");
		if (!exists(apps)) continue;
		for (const f of fs.readdirSync(apps)) {
			if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
			const text = fs.readFileSync(path.join(apps, f), "utf8");
			const dir = text.match(/"installdir"\s+"([^"]+)"/)?.[1];
			if (dir) games.push({ dir: path.join(apps, "common", dir), appid: text.match(/"appid"\s+"(\d+)"/)?.[1], name: text.match(/"name"\s+"([^"]+)"/)?.[1] || dir, buildid: text.match(/"buildid"\s+"(\d+)"/)?.[1] });
		}
	}
	return games;
}
export function steamAppId(gameDir) {
	const folder = path.basename(path.resolve(gameDir)).toLowerCase();
	const games = steamManifests();
	const match = games.find(g => g.dir.toLowerCase() === path.resolve(gameDir).toLowerCase())
		|| games.find(g => path.basename(g.dir).toLowerCase() === folder);
	if (!match) return null;
	const { appid, name, buildid } = match;
	return { appid, name, buildid };
}
export const installedSteamGames = () => steamManifests().filter(g => exists(g.dir)).sort((a, b) => a.name.localeCompare(b.name));
/** Look for a game folder by name in every Steam library and Epic's default folder. */
export function findInstalled(folderName) {
	const tries = [
		...steamLibraries().map((lib) => path.join(lib, "steamapps", "common", folderName)),
		path.join(process.env.ProgramFiles || "C:\\Program Files", "Epic Games", folderName),
	];
	return tries.find(exists) || null;
}

// ---- downloads ----
const UA = { "user-agent": "mcweb-porting-toolkit" };
export async function download(url, file, expectSha) {
	say(`downloading ${url}`);
	const res = await fetch(url, { headers: UA, redirect: "follow" });
	if (!res.ok) fail(`${url} answered ${res.status}`);
	const bytes = Buffer.from(await res.arrayBuffer());
	const hash = sha256(bytes);
	if (expectSha && hash !== expectSha) fail(`${url} isn't the expected file (sha256 ${hash})`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, bytes);
	return { bytes, hash };
}
async function range(url, from, to) {
	const res = await fetch(url, { headers: { ...UA, range: `bytes=${from}-${to}` }, redirect: "follow" });
	if (res.status !== 206) fail(`${url} answered ${res.status} to a range request`);
	return Buffer.from(await res.arrayBuffer());
}
/** One file out of a remote zip, using range requests (Godot's template set is 500+ MB; one entry is ~5-40 MB). */
export async function remoteZipEntry(url, name) {
	const head = await fetch(url, { method: "HEAD", headers: UA, redirect: "follow" });
	if (!head.ok) return null;
	const size = Number(head.headers.get("content-length"));
	if (!size) fail(`${url} has no size`);
	const tail = await range(url, Math.max(0, size - 65558), size - 1);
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
	return null;
}

// ---- zips in memory ----
/** Reads a zip held in memory (also one appended to an .exe). Returns { name: Buffer }. */
export function unzip(buf) {
	const e = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	if (e < 0) fail("not a zip file");
	const cdSize = buf.readUInt32LE(e + 12), cdOfs = buf.readUInt32LE(e + 16);
	// A zip glued onto the end of an .exe keeps offsets counted from the zip's own start.
	const base = e - cdSize - cdOfs;
	const out = {};
	for (let o = base + cdOfs, n = buf.readUInt16LE(e + 10); n > 0; n--) {
		const method = buf.readUInt16LE(o + 10), csize = buf.readUInt32LE(o + 20);
		const nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), local = base + buf.readUInt32LE(o + 42);
		const name = buf.toString("utf8", o + 46, o + 46 + nl);
		const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		const data = buf.subarray(start, start + csize);
		if (!name.endsWith("/")) out[name] = method === 8 ? inflateRawSync(data) : Buffer.from(data);
		o += 46 + nl + el + cl;
	}
	return out;
}
/** Where a zip glued to the end of a file starts, or -1. */
export function zipStart(buf) {
	const e = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	if (e < 0) return -1;
	return e - buf.readUInt32LE(e + 12) - buf.readUInt32LE(e + 16);
}

// ---- the game file ----
// Every MC-Web game file has the same shape before gzip:
//   MAGIC (8 ASCII bytes) | u32 LE header length | header JSON | each entry's bytes, in order
//   header = { format: 1, game: "<site id>", id: "<16 hex>", version, build: { number }, entries: [{ path, bytes }] }
// The game page's install-worker.js reads exactly this (see web/games/<id>/install-worker.js).
// entries: [{ path, data: Buffer } | { path, file: "C:\\full\\path", edit?: { offset, bytes } }]
export async function writeGameFile({ out, magic, game, build, version = "", entries }) {
	if (Buffer.byteLength(magic, "latin1") !== 8) fail(`the file magic must be 8 characters (got "${magic}")`);
	const list = entries.map((e) => ({ path: e.path, bytes: e.data ? e.data.length : fs.statSync(e.file).size }));
	const h = createHash("sha256").update(JSON.stringify({ list, build }));
	for (const e of entries) if (e.data && e.data.length < 64 << 20) h.update(e.data);
	const id = h.digest("hex").slice(0, 16);
	const header = { format: 1, game, id, version, build: { number: build }, entries: list };
	async function* bytes() {
		const json = Buffer.from(JSON.stringify(header));
		const len = Buffer.alloc(4);
		len.writeUInt32LE(json.length);
		yield Buffer.concat([Buffer.from(magic, "latin1"), len, json]);
		for (const e of entries) {
			if (e.data) { yield e.data; continue; }
			let pos = 0;
			for await (const chunk of fs.createReadStream(e.file, { highWaterMark: 1 << 20 })) {
				const ed = e.edit;
				if (ed && ed.offset < pos + chunk.length && ed.offset + ed.bytes.length > pos) {
					const copy = Buffer.from(chunk);
					for (let i = 0; i < ed.bytes.length; i++) { const at = ed.offset + i - pos; if (at >= 0 && at < copy.length) copy[at] = ed.bytes[i]; }
					yield copy;
				} else yield chunk;
				pos += chunk.length;
			}
		}
	}
	fs.mkdirSync(path.dirname(out), { recursive: true });
	await pipeline(bytes(), createGzip({ level: 6 }), fs.createWriteStream(out));
	return { header, size: fs.statSync(out).size };
}

// ---- patch notes ----
export const NOTES_FILE = path.join(ROOT, "patch-notes.json");
export const readNotes = () => JSON.parse(fs.readFileSync(NOTES_FILE, "utf8"));
/** The newest build of a game whose note says a new game file is needed (true/optional/recommended), else the newest build, else 1. */
export function gameFileBuild(id) {
	const list = readNotes().games?.[id] || [];
	const withFile = list.filter((n) => n.newGameFile && n.newGameFile !== false);
	const pick = withFile.length ? withFile : list;
	return pick.length ? Math.max(...pick.map((n) => n.build)) : 1;
}

// ---- per-game settings (tools/<id>/port.json) ----
export const configPath = (id) => path.join(ROOT, "tools", id, "port.json");
export function readConfig(id) {
	const p = configPath(id);
	if (!exists(p)) fail(`no ${p}. Make the game first: node tools/porting/port.mjs new "<game folder>" --id ${id} --name "<Name>"`);
	try { return JSON.parse(fs.readFileSync(p, "utf8")); }
	catch (e) { fail(`${p} isn't valid JSON (${e.message}). In JSON, a Windows path needs double backslashes (C:\\Games) or forward slashes (C:/Games).`); }
}
export const writeConfig = (cfg) => { fs.mkdirSync(path.dirname(configPath(cfg.id)), { recursive: true }); fs.writeFileSync(configPath(cfg.id), JSON.stringify(cfg, null, "\t") + "\n"); };
/** Write patch-notes.json keeping its own line endings (CRLF on Windows), so a diff shows only the new note. */
export function writeNotes(notes) {
	const crlf = fs.readFileSync(NOTES_FILE, "utf8").includes("\r\n");
	const text = JSON.stringify(notes, null, 2) + "\n";
	fs.writeFileSync(NOTES_FILE, crlf ? text.replace(/\n/g, "\r\n") : text);
}
