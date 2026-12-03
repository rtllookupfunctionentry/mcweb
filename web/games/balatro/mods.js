// Balatro mods in the browser. On a PC, mods run through Lovely (a native DLL that
// patches the game's Lua as it loads), often with Steamodded on top, or through
// Balamod. This file reads the mods a player added and builds a game.love with
// them in it before the game starts: lovely.js makes Lovely's patches the way
// Lovely would, lua51.js fixes the LuaJIT-only bits PUC Lua 5.1 can't read, and
// lovely-web/*.lua stands in for the native parts while the game runs (the
// `lovely` module, Steamodded's nativefs, Balamod's balalib).
// Kinds of mod: Lovely patch mods, Steamodded (and mods made for it), Balamod
// (and mods made for it). Added mods stay in this browser, per account. They
// come from a file the player picks, or from the site's own list (the Mods
// window, launcher/balatro-mods.js; server/balatromods.js uses inspectMod).

import { assemble, kindsOf, parseToml as tomlParse, applyPattern, applyRegex, SAVE_DIR } from "./lovely.js";

const DB = "balatro-mods";
const STORE = "mods";
export const MAX_MOD_BYTES = 100e6;

// ---- storage (IndexedDB, per account) ----
function open() {
	return new Promise((ok, no) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
		req.onsuccess = () => ok(req.result);
		req.onerror = () => no(req.error);
	});
}
async function tx(mode, run) {
	const db = await open();
	return new Promise((ok, no) => {
		const t = db.transaction(STORE, mode);
		const out = run(t.objectStore(STORE));
		t.oncomplete = () => { db.close(); ok(out?.result); };
		t.onerror = () => { db.close(); no(t.error); };
	});
}
export const listMods = async (account) => ((await tx("readonly", (s) => s.getAll())) || []).filter((m) => m.account === String(account)).map(upgrade).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
export const removeMod = (key) => tx("readwrite", (s) => s.delete(key));
export const setEnabled = async (mod, on) => tx("readwrite", (s) => s.put({ ...mod, enabled: on }));
export const disableAll = async (account) => { for (const m of await listMods(account)) if (m.enabled) await setEnabled(m, false); };
// (loaders first in the list)
const order = (m) => (m.framework ? 0 : 1);
// Mods saved before kinds existed
function upgrade(m) {
	if (m.kinds) return m;
	const kinds = [...kindsOf(m.files || {})];
	return { ...m, kinds, framework: kinds.includes("steamodded") ? "steamodded" : kinds.includes("balamod") ? "balamod" : null, needs: needsOf(kinds) };
}

// ---- zip and tar.gz ----
const u16 = (b, at) => b[at] | (b[at + 1] << 8);
const u32 = (b, at) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;
const inflate = async (bytes, kind = "deflate-raw") => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer());

/** A zip's central directory: [{name, method, crc, size, raw}] (raw = the stored bytes). */
export function readZip(bytes) {
	let end = -1;
	for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) if (u32(bytes, at) === 0x06054b50) { end = at; break; }
	if (end < 0) throw new Error("That isn't a zip file.");
	const out = [];
	let at = u32(bytes, end + 16);
	for (let n = u16(bytes, end + 10); n > 0 && u32(bytes, at) === 0x02014b50; n--) {
		const nameLen = u16(bytes, at + 28), local = u32(bytes, at + 42), packed = u32(bytes, at + 20);
		const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen)).replace(/\\/g, "/");
		const data = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
		out.push({ name, method: u16(bytes, at + 10), crc: u32(bytes, at + 16), size: u32(bytes, at + 24), raw: bytes.subarray(data, data + packed) });
		at += 46 + nameLen + u16(bytes, at + 30) + u16(bytes, at + 32);
	}
	return out;
}
const entryBytes = async (e) => (e.method === 0 ? e.raw : e.method === 8 ? inflate(e.raw) : Promise.reject(new Error(`${e.name} uses a zip method this can't read.`)));

/** A .tar.gz (or .tar): [{ name, bytes }] for its files. */
export async function readTarGz(bytes, gz = true) {
	const tar = gz ? await inflate(bytes, "gzip") : bytes;
	const out = [];
	const text = (a, b) => new TextDecoder().decode(tar.subarray(a, b)).replace(/\0.*$/s, "");
	let longName = null;
	for (let at = 0; at + 512 <= tar.length;) {
		if (tar.subarray(at, at + 512).every((b) => b === 0)) break;
		let name = text(at, at + 100);
		const size = parseInt(text(at + 124, at + 136).trim() || "0", 8) || 0;
		const type = String.fromCharCode(tar[at + 156] || 48);
		const prefix = text(at + 345, at + 500);
		if (prefix && !longName) name = `${prefix}/${name}`;
		if (longName) { name = longName; longName = null; }
		const data = tar.subarray(at + 512, at + 512 + size);
		if (type === "L") longName = new TextDecoder().decode(data).replace(/\0.*$/s, "");
		else if (type === "0" || type === "\0" || type === "7") out.push({ name: name.replace(/^\.\//, ""), bytes: data });
		at += 512 + Math.ceil(size / 512) * 512;
	}
	return out;
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Writes a zip. Unchanged entries are copied as they are; new ones are stored. */
export function writeZip(entries) {
	const enc = new TextEncoder();
	const list = entries.map((e) => ({ ...e, nameBytes: enc.encode(e.name) }));
	const size = list.reduce((n, e) => n + 30 + 46 + 2 * e.nameBytes.length + e.raw.length, 22);
	const out = new Uint8Array(size);
	const view = new DataView(out.buffer);
	let at = 0;
	const put32 = (v) => { view.setUint32(at, v >>> 0, true); at += 4; };
	const put16 = (v) => { view.setUint16(at, v, true); at += 2; };
	const put = (b) => { out.set(b, at); at += b.length; };
	for (const e of list) {
		e.offset = at;
		put32(0x04034b50); put16(20); put16(0x800); put16(e.method); put32(0); put32(e.crc); put32(e.raw.length); put32(e.size); put16(e.nameBytes.length); put16(0); put(e.nameBytes); put(e.raw);
	}
	const dir = at;
	for (const e of list) {
		put32(0x02014b50); put16(20); put16(20); put16(0x800); put16(e.method); put32(0); put32(e.crc); put32(e.raw.length); put32(e.size); put16(e.nameBytes.length);
		put16(0); put16(0); put16(0); put16(0); put32(0); put32(e.offset); put(e.nameBytes);
	}
	const dirSize = at - dir;
	put32(0x06054b50); put16(0); put16(0); put16(list.length); put16(list.length); put32(dirSize); put32(dir); put16(0);
	return out.subarray(0, at);
}
const stored = (name, bytes) => ({ name, method: 0, crc: crc32(bytes), size: bytes.length, raw: bytes });

// (kept for anything that used the old names)
export const parseToml = tomlParse;
export const patchPattern = (text, p) => applyPattern(text, p);
export const patchRegex = (text, p) => applyRegex(text, p);

// ---- reading a mod's file ----
/** The mod's own folder inside the archive: the shortest path that holds a marker file. */
function modRoot(paths) {
	const marks = paths.filter((p) => /(^|\/)(lovely\.toml|lovely\/[^/]+\.toml|manifest\.json|balamod\.lua|[^/]+\.lua|[^/]+\.json)$/i.test(p) && !/(^|\/)(localization|assets)\//i.test(p));
	if (!marks.length) return null;
	const dirs = marks.map((p) => p.replace(/(lovely\/)?[^/]+$/i, ""));
	return dirs.sort((a, b) => a.length - b.length)[0];
}
const needsOf = (kinds) => (kinds.includes("steamodded") || kinds.includes("balamod") ? null : kinds.includes("smods") ? "steamodded" : kinds.includes("balamod-mod") ? "balamod" : null);

/** What's in a mod's file (.zip, .tar.gz or one lovely.toml), without saving anything. */
export async function inspectMod(fileName, bytes) {
	if (bytes.length > MAX_MOD_BYTES) throw new Error("That mod is over 100 MB.");
	const files = {};
	let paths = [fileName];
	let entries;
	if (/\.zip$/i.test(fileName)) {
		const zip = readZip(bytes).filter((e) => !e.name.endsWith("/") && !e.name.split("/").includes("..") && !e.name.startsWith("__MACOSX/"));
		entries = zip.map((e) => ({ name: e.name, size: e.size, read: () => entryBytes(e) }));
	} else if (/\.(tar\.gz|tgz|tar)$/i.test(fileName)) {
		const tar = (await readTarGz(bytes, !/\.tar$/i.test(fileName))).filter((e) => !e.name.split("/").includes(".."));
		entries = tar.map((e) => ({ name: e.name, size: e.bytes.length, read: async () => e.bytes }));
	} else if (/\.toml$/i.test(fileName)) files["lovely.toml"] = bytes;
	else throw new Error("Pick a mod's .zip or .tar.gz file (or a lovely.toml).");
	if (entries) {
		paths = entries.map((e) => e.name);
		const root = modRoot(paths);
		if (root === null) throw new Error("That file has no Lua files or Lovely patches, so it isn't a mod this can load.");
		let total = 0;
		for (const e of entries) {
			if (!e.name.startsWith(root)) continue;
			total += e.size;
			if (total > MAX_MOD_BYTES) throw new Error("That mod is over 100 MB unpacked.");
			const data = new Uint8Array(await e.read());
			// (the sizes a zip claims can lie, so what really came out is counted too)
			total += Math.max(0, data.length - e.size);
			if (total > MAX_MOD_BYTES) throw new Error("That mod is over 100 MB unpacked.");
			files[e.name.slice(root.length)] = data;
		}
	}
	const kinds = [...kindsOf(files)];
	const framework = kinds.includes("steamodded") ? "steamodded" : kinds.includes("balamod") ? "balamod" : null;
	let name = fileName.replace(/\.(zip|toml|tar\.gz|tgz|tar)$/i, "").replace(/-(main|master)$/i, "").slice(0, 60);
	if (framework === "steamodded") name = "Steamodded";
	if (framework === "balamod") name = "Balamod";
	if (kinds.includes("balamod-mod") && !kinds.includes("lovely") && !kinds.includes("smods")) {
		try { const id = JSON.parse(new TextDecoder().decode(files["manifest.json"])).id; if (/^[\w.-]{1,60}$/.test(id)) name = id; } catch {}
	}
	name = name.replace(/[\\/:*?"<>|]/g, "_");
	const patches = Object.keys(files).filter((p) => /(^|\/)lovely\.toml$|^lovely\/.*\.toml$/i.test(p)).length;
	if (!kinds.length) throw new Error("That file has Lua in it, but not a mod this can load.");
	const needs = needsOf(kinds);
	return { name, files, paths, kinds, framework, needs, patches, needsSteamodded: needs === "steamodded" };
}

/**
 * Reads a mod's file and saves it. listed = { id, version } for one from the site's
 * list; adding it again (an update) keeps it on or off as the player had it.
 */
export async function addMod(account, file, listed = null) {
	if (file.size > MAX_MOD_BYTES) throw new Error("That mod is over 100 MB.");
	const info = await inspectMod(file.name, new Uint8Array(await file.arrayBuffer()));
	const mine = await listMods(account);
	const was = (listed && mine.find((m) => m.listed?.id === listed.id)) || (info.framework && mine.find((m) => m.framework === info.framework));
	const mod = {
		key: `${account}:${info.name}`, account: String(account), name: info.name, files: info.files,
		enabled: was ? was.enabled : true, kinds: info.kinds, framework: info.framework, needs: info.needs,
		patches: info.patches, needsSteamodded: info.needsSteamodded, listed,
	};
	if (was && was.key !== mod.key) await removeMod(was.key);
	await tx("readwrite", (s) => s.put(mod));
	return mod;
}

// ---- the save folder (love.js keeps it in IndexedDB), read before the game starts ----
/** { blacklist, ignored, vars } from the save folder: what Steamodded's mod menu turned off. */
export async function readSaveState(dbPrefix) {
	const out = { blacklist: new Set(), ignored: new Set(), vars: {} };
	let db;
	try {
		db = await new Promise((ok, no) => {
			const req = indexedDB.open(`${dbPrefix}/home/web_user/love`);
			req.onupgradeneeded = () => { req.transaction.abort(); no(new Error("no saves yet")); };
			req.onsuccess = () => ok(req.result);
			req.onerror = () => no(req.error);
		});
	} catch { return out; }
	try {
		if (!db.objectStoreNames.contains("FILE_DATA")) return out;
		const keys = await new Promise((ok, no) => { const r = db.transaction("FILE_DATA").objectStore("FILE_DATA").getAllKeys(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
		const get = (k) => new Promise((ok) => { const r = db.transaction("FILE_DATA").objectStore("FILE_DATA").get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
		const text = async (k) => { const v = await get(k); return v?.contents ? new TextDecoder().decode(v.contents) : ""; };
		const base = `${SAVE_DIR}/Mods/`;
		const list = (s) => s.split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
		let next = null;
		if (keys.includes(`${SAVE_DIR}/lovely-web/next.json`)) { try { next = JSON.parse(await text(`${SAVE_DIR}/lovely-web/next.json`)); } catch {} }
		if (next) {
			for (const d of next.blacklist || []) out.blacklist.add(d);
			for (const d of next.ignored || []) out.ignored.add(d);
			Object.assign(out.vars, next.vars || {});
			return out;
		}
		if (keys.includes(`${base}lovely/blacklist.txt`)) for (const d of list(await text(`${base}lovely/blacklist.txt`))) out.blacklist.add(d);
		for (const k of keys) {
			const m = /^(.+)\/\.lovelyignore$/.exec(String(k));
			if (m && m[1].startsWith(base) && !m[1].slice(base.length).includes("/")) out.ignored.add(m[1].slice(base.length));
		}
	} finally { db.close(); }
	return out;
}

// ---- building the modded game ----
const runtimeFiles = ["runtime", "nativefs", "balalib"];
async function fetchRuntime() {
	const out = {};
	await Promise.all(runtimeFiles.map(async (n) => {
		// (the site has them as .lua.txt; the source folder, served as-is, as .lua)
		let res = await fetch(new URL(`./lovely-web/${n}.lua.txt`, import.meta.url));
		if (!res.ok) res = await fetch(new URL(`./lovely-web/${n}.lua`, import.meta.url));
		if (!res.ok) throw new Error(`The mod loader's ${n}.lua didn't load (${res.status}).`);
		out[n] = await res.text();
	}));
	return out;
}

/**
 * game.love with the enabled mods in it. Returns { bytes, applied, problems, skipped }.
 * A patch that matches nothing is reported, and the rest still apply. opts.save =
 * readSaveState's result; opts.runtime = the lovely-web Lua files (fetched if left out).
 */
export async function applyMods(loveBytes, mods, opts = {}) {
	const all = mods.map(upgrade);
	const on = all.filter((m) => m.enabled);
	if (!on.length) return { bytes: loveBytes, applied: [], problems: [], skipped: [] };
	const hasSmods = on.some((m) => m.framework === "steamodded");
	const balamod = on.find((m) => m.framework === "balamod") || null;
	const skipped = [];
	const problems = [];
	const ready = on.filter((m) => {
		if (m.needs === "steamodded" && !hasSmods) { skipped.push(m.name); problems.push(`${m.name} needs Steamodded. Add Steamodded and turn it on.`); return false; }
		if (m.needs === "balamod" && !balamod) { skipped.push(m.name); problems.push(`${m.name} needs Balamod. Add Balamod and turn it on.`); return false; }
		return true;
	});
	const entries = new Map(readZip(loveBytes).map((e) => [e.name, e]));
	const dec = new TextDecoder();
	const cache = new Map();
	const game = {
		paths: [...entries.keys()].filter((p) => !p.endsWith("/")),
		text: async (p) => {
			if (!cache.has(p)) { const e = entries.get(p); cache.set(p, e ? dec.decode(await entryBytes(e)) : null); }
			return cache.get(p);
		},
	};
	const lovelyMods = ready.filter((m) => m.framework !== "balamod" && !(m.kinds.includes("balamod-mod") && !m.kinds.includes("lovely") && !m.kinds.includes("smods"))).map((m) => ({ dir: m.name, files: m.files, kinds: new Set(m.kinds) }));
	const balamodMods = ready.filter((m) => m.kinds.includes("balamod-mod") && !m.kinds.includes("lovely") && !m.kinds.includes("smods") && m.framework !== "balamod").map((m) => ({ dir: m.name, files: m.files }));
	const save = opts.save || { blacklist: new Set(), ignored: new Set(), vars: {} };
	const runtime = opts.runtime || (await fetchRuntime());
	const out = await assemble(game, {
		lovelyMods, balamodMods, runtime,
		balamod: balamod && { dir: "balamod", files: balamod.files },
		blacklist: save.blacklist, ignored: save.ignored, vars: save.vars,
	});
	problems.push(...out.problems);
	const enc = new TextEncoder();
	for (const [path, data] of out.files) entries.set(path, stored(path, typeof data === "string" ? enc.encode(data) : data));
	return { bytes: writeZip([...entries.values()]), applied: ready.map((m) => m.name), problems, misses: out.misses, skipped, counts: out.counts };
}
