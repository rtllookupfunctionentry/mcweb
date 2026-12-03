// Godot 3 and 4 games -> MC-Web game file. The game's own pack (.pck, or the pack glued inside
// the .exe) runs unchanged on the official Godot web engine of the same line, downloaded from
// github.com/godotengine/godot-builds (only the one ~5-40 MB web template is fetched).
// The Brotato / Luck be a Landlord (Godot 3) and Dome Keeper (Godot 4) builders are the
// hand-made versions of this; tools/brotato/build.mjs explains each edit.
import fs from "node:fs";
import path from "node:path";
import { embeddedPck, godotHeader } from "../detect.mjs";
import { HOME_BASE, exists, fail, remoteZipEntry, say, sha256, unzip, warn } from "../util.mjs";

export const FILES = ["godot.js", "godot.wasm", "godot.audio.worklet.js", "game.pck"];
const DB_FROM = "req=IDBFS.indexedDB().open(name,IDBFS.DB_VERSION)";

/** Which official web template to run a pack of this version on, in order of preference. */
function templateChoices(h) {
	if (h.major === 3) {
		const exact = h.patch ? `${h.major}.${h.minor}.${h.patch}` : `${h.major}.${h.minor}`;
		return [...new Set([exact, `${h.major}.${h.minor}`, "3.6", "3.5.3"])].map((v) => ({ v, entry: "templates/webassembly_release.zip" }));
	}
	if (h.major === 4) {
		// Before 4.3 there was no build without threads (threads need cross-origin isolation, which the site doesn't use).
		const list = h.minor < 3 ? ["4.3"] : [h.patch ? `4.${h.minor}.${h.patch}` : `4.${h.minor}`, `4.${h.minor}`];
		return [...new Set(list)].map((v) => ({ v, entry: "templates/web_nothreads_release.zip" }));
	}
	fail(`Godot ${h.version} has no web templates this tool knows`);
}

async function engine(h, dbVar) {
	for (const { v, entry } of templateChoices(h)) {
		const dir = path.join(HOME_BASE, "godot-templates", v);
		const saved = path.join(dir, path.basename(entry));
		let zip = exists(saved) ? fs.readFileSync(saved) : null;
		if (!zip) {
			const url = `https://github.com/godotengine/godot-builds/releases/download/${v}-stable/Godot_v${v}-stable_export_templates.tpz`;
			say(`fetching the Godot ${v} web engine (${path.basename(entry)}) from ${url}`);
			try { zip = await remoteZipEntry(url, entry); } catch (e) { warn(`Godot ${v}: ${e.message}`); zip = null; }
			if (!zip) { warn(`no Godot ${v}-stable web template; trying the next one`); continue; }
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(saved, zip);
			fs.writeFileSync(saved + ".sha256", sha256(zip) + "\n");
		}
		const files = unzip(zip);
		for (const name of FILES.slice(0, 3)) if (!files[name]) fail(`the Godot ${v} template has no ${name}`);
		const js = files["godot.js"].toString("utf8");
		// Saves per MC-Web account: the engine's save database name gets a prefix the page sets.
		if (js.split(DB_FROM).length === 2) files["godot.js"] = Buffer.from(js.replace(DB_FROM, `req=IDBFS.indexedDB().open((globalThis.${dbVar}||"")+name,IDBFS.DB_VERSION)`), "utf8");
		else warn("the engine's save database code isn't where expected: saves will be shared by every account on a device");
		say(`engine: Godot ${v} web (${files["godot.wasm"].length >> 20} MB wasm)`);
		return { version: v, files };
	}
	fail("no Godot web template could be fetched (offline?)");
}

/** The pack's file list, and the byte edit that blanks project.binary's _custom_features. */
function readPack(file, base = 0) {
	const fd = fs.openSync(file, "r");
	const read = (pos, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, base + pos); return b; };
	try {
		const h = godotHeader(read(0, 128));
		if (!h) fail(`${file} isn't a Godot pack`);
		if (h.encrypted) fail("the pack is encrypted; see the guide, Godot > Encrypted packs");
		if (h.format > 2) { warn(`pack format ${h.format} (Godot 4.4+): the store-feature edit is skipped`); return { h, edit: null }; }
		const head = read(0, 128);
		let fileBase = 0, pos, count;
		if (h.format === 1) { count = head.readUInt32LE(84); pos = 88; }
		else { const flags = head.readUInt32LE(20); fileBase = flags & 2 ? Number(head.readBigUInt64LE(24)) : 0; count = head.readUInt32LE(96); pos = 100; }
		let project = null;
		for (let i = 0; i < count; i++) {
			const len = read(pos, 4).readUInt32LE(0);
			const name = read(pos + 4, len).toString("utf8").replace(/\0+$/, "");
			const meta = read(pos + 4 + len, 16);
			if (name === "res://project.binary") project = { offset: fileBase + Number(meta.readBigUInt64LE(0)), size: Number(meta.readBigUInt64LE(8)) };
			pos += 4 + len + 32 + (h.format === 2 ? 4 : 0);
		}
		if (!project) { warn("the pack has no project.binary"); return { h, edit: null }; }
		const settings = read(project.offset, project.size);
		const key = Buffer.from("_custom_features");
		const at = settings.indexOf(key);
		if (at < 0) return { h, edit: null };
		const v = at + key.length + 4;
		if (settings.readUInt32LE(v) !== 4) return { h, edit: null };
		const n = settings.readUInt32LE(v + 4);
		const old = settings.toString("utf8", v + 8, v + 8 + n);
		return { h, edit: { offset: project.offset + v + 8, bytes: Buffer.alloc(n, "x"), old } };
	} finally { fs.closeSync(fd); }
}

export async function build(cfg, det, { keepFeatures = false } = {}) {
	let pck = det.pck;
	if (!pck && det.exe) {
		const emb = embeddedPck(det.exe);
		if (!emb) fail(`${det.exe} has no Godot pack inside`);
		pck = path.join(HOME_BASE, cfg.id, "game.pck");
		fs.mkdirSync(path.dirname(pck), { recursive: true });
		say(`copying the pack out of ${path.basename(det.exe)} (${emb.size >> 20} MB)`);
		const src = fs.openSync(det.exe, "r"), dst = fs.openSync(pck, "w");
		const buf = Buffer.alloc(8 << 20);
		for (let done = 0; done < emb.size;) {
			const n = fs.readSync(src, buf, 0, Math.min(buf.length, emb.size - done), emb.start + done);
			fs.writeSync(dst, buf, 0, n);
			done += n;
		}
		fs.closeSync(src); fs.closeSync(dst);
	}
	if (!pck) fail("no Godot pack found");
	const { h, edit } = readPack(pck);
	say(`pack: Godot ${h.version}, ${fs.statSync(pck).size >> 20} MB`);
	const useEdit = edit && !keepFeatures && /steam|epic|gog|itch|ms|xbox/i.test(edit.old) ? edit : null;
	if (useEdit) say(`store build "${edit.old}" -> none (the game takes its no-store code path)`);
	else if (edit && edit.old) say(`custom features "${edit.old}" kept`);
	const { version, files } = await engine(h, cfg.dbVar);
	return {
		version: `Godot ${h.version} on web ${version}`,
		entries: [
			...FILES.slice(0, 3).map((name) => ({ path: name, data: files[name] })),
			{ path: "game.pck", file: pck, edit: useEdit || undefined },
		],
	};
}
