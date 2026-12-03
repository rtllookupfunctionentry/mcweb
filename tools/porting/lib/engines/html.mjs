// HTML5 games (Electron, NW.js, Construct 2/3, RPG Maker MV/MZ, plain web games) -> MC-Web game file.
// The game is already a web page; it's packed as it is, with a small shim put in front of it:
// saves are kept per MC-Web account, the site's keys reach the page, and Node/Electron-only calls
// get harmless answers. tools/cookieclicker/build.mjs is the hand-made version of this.
import fs from "node:fs";
import path from "node:path";
import { exists, fail, say, unzip, walk, warn } from "../util.mjs";

export const missingAsarPage = "This Electron package contains no local HTML page. The EXE alone cannot supply a browser build. Use a package that includes the browser UI and its assets.";

export function asarHasLocalPage(file) {
	const fd = fs.openSync(file, "r");
	try {
		const prefix = Buffer.alloc(16);
		if (fs.readSync(fd, prefix, 0, 16, 0) !== 16) return null;
		const size = prefix.readUInt32LE(12);
		if (!size || size > 16 * 1024 * 1024 || size > fs.fstatSync(fd).size - 16) return null;
		const bytes = Buffer.alloc(size);
		if (fs.readSync(fd, bytes, 0, size, 16) !== size) return null;
		const containsPage = (node) => Object.entries(node.files || {}).some(([name, entry]) =>
			entry.files ? containsPage(entry) : !entry.link && /\.html$/i.test(name));
		return containsPage(JSON.parse(bytes.toString("utf8")));
	} finally { fs.closeSync(fd); }
}

/** Files inside an Electron app.asar: [{ rel, data }] */
function readAsar(file) {
	const buf = fs.readFileSync(file);
	const headerSize = buf.readUInt32LE(4);
	const jsonLen = buf.readUInt32LE(12);
	const header = JSON.parse(buf.toString("utf8", 16, 16 + jsonLen));
	const base = 8 + headerSize;
	const out = [];
	const visit = (node, prefix) => {
		for (const [name, ent] of Object.entries(node.files || {})) {
			const rel = prefix ? `${prefix}/${name}` : name;
			if (ent.files) visit(ent, rel);
			else if (ent.unpacked) {
				const p = path.join(file + ".unpacked", ...rel.split("/"));
				if (exists(p)) out.push({ rel, data: fs.readFileSync(p) });
			} else if (!ent.link) out.push({ rel, data: buf.subarray(base + Number(ent.offset), base + Number(ent.offset) + ent.size) });
		}
	};
	visit(header, "");
	return out;
}

const SKIP = /(^|\/)(node_modules\/(electron|greenworks|steamworks\.js|@electron)[^/]*\/|\.git\/)|\.(node|dll|exe|pdb|so|dylib)$|(^|\/)(greenworks|steam_api|sdkencryptedappticket)[^/]*$|(^|\/)greenworks\//i;

function shim(id, host) {
	return `<base href="/games/${id}/play/Build/__DIR__">
<script>
/* MC-Web: saves per account, the site's keys, and quiet answers for desktop-only APIs. */
(function () {
  var host = parent !== self ? parent.${host} : null;
  if (host && host.hookKeys) host.hookKeys(self);
  var prefix = "mcweb-${id}-" + (host && host.account ? host.account : "0") + ":";
  var g = Storage.prototype.getItem, s = Storage.prototype.setItem, r = Storage.prototype.removeItem, k = Storage.prototype.key;
  Storage.prototype.getItem = function (a) { return g.call(this, this === localStorage ? prefix + a : a); };
  Storage.prototype.setItem = function (a, b) { return s.call(this, this === localStorage ? prefix + a : a, b); };
  Storage.prototype.removeItem = function (a) { return r.call(this, this === localStorage ? prefix + a : a); };
  var open = indexedDB.open.bind(indexedDB);
  indexedDB.open = function (name, v) { return v === undefined ? open(prefix + name) : open(prefix + name, v); };
  var noop = new Proxy(function () {}, { get: function (t, p) { return p === "then" ? undefined : noop; }, apply: function () { return noop; } });
  if (!self.require) self.require = function (m) { console.warn("[mcweb] desktop module not available in the browser:", m); return noop; };
  if (!self.process) self.process = { platform: "browser", versions: {}, env: {}, argv: [], cwd: function () { return "/"; }, on: function () {} };
  if (!self.nw) self.nw = noop;
  addEventListener("load", function () { if (host && host.started) host.started(); });
})();
</script>`;
}

export async function build(cfg, det) {
	let files = [];
	if (det.asar) { files = readAsar(det.asar); say(`read ${files.length} files from app.asar`); }
	else if (det.nw) { files = Object.entries(unzip(fs.readFileSync(det.nw))).map(([rel, data]) => ({ rel, data })); say(`read ${files.length} files from package.nw`); }
	else if (det.web) { files = walk(det.web).map((f) => ({ rel: f.rel, data: fs.readFileSync(f.full) })); say(`read ${files.length} files from ${det.web}`); }
	else fail("no web files found");
	files = files.filter((f) => !SKIP.test(f.rel));

	// The page the game opens with.
	const pkg = files.find((f) => f.rel === "package.json");
	let mainHtml = null;
	const desktopSide = new Set(); // Electron's own start scripts: they never run on the site
	if (pkg) {
		try {
			const p = JSON.parse(pkg.data.toString("utf8"));
			if (typeof p.main === "string" && p.main.endsWith(".html")) mainHtml = p.main.replace(/^\.\//, "");
			else if (typeof p.main === "string") {
				// Electron: the main script opens a window with loadFile("x.html") / loadURL(`file://.../x.html`).
				const js = files.find((f) => f.rel === p.main.replace(/^\.\//, ""));
				if (js) desktopSide.add(js.rel);
				for (const m of js?.data.toString("utf8").matchAll(/preload[^\n]*?["'`]([\w./-]+\.js)["'`]/g) || []) desktopSide.add(m[1].replace(/^\.?\//, ""));
				mainHtml = js?.data.toString("utf8").match(/load(?:File|URL)\(\s*[^)]*?["'`]([^"'`]*?\.html)/)?.[1]?.replace(/^.*?(?=[\w-]+\/[\w./-]*\.html$|[\w.-]+\.html$)/, "") || null;
			}
		} catch { /* not JSON */ }
	}
	if (!mainHtml || !files.some((f) => f.rel === mainHtml)) mainHtml = ["index.html", "www/index.html", "src/index.html", "app/index.html"].find((n) => files.some((f) => f.rel === n)) || files.find((f) => f.rel.endsWith(".html"))?.rel;
	if (!mainHtml) fail(det.asar ? missingAsarPage : "No local HTML entry page found. Choose a package that contains the browser UI.");
	say(`start page: ${mainHtml}`);

	// Desktop-only code the shim can only quiet down, not replace.
	const flagged = new Set();
	for (const f of files) {
		if (!/\.(js|html)$/.test(f.rel) || f.data.length > 8 << 20 || desktopSide.has(f.rel) || /(^|\/)node_modules\//.test(f.rel)) continue;
		const t = f.data.toString("utf8");
		for (const m of t.matchAll(/require\(\s*["'`](fs|path|child_process|electron|greenworks|steamworks\.js|os|nw\.gui)["'`]\s*\)/g)) flagged.add(`${m[1]} (${f.rel})`);
	}
	if (desktopSide.size) say(`Electron start/preload scripts (not used on the site): ${[...desktopSide].join(", ")}. Anything a preload script handed the page (often Steam or file saving) is missing on the site; search the game's code for what it used.`);
	for (const x of [...flagged].slice(0, 20)) warn(`desktop-only code: require(${x}). The shim answers it with a do-nothing object; if saves or loading use it, patch that file (see the guide, HTML5 > Desktop-only code).`);

	const dir = mainHtml.includes("/") ? mainHtml.slice(0, mainHtml.lastIndexOf("/") + 1) : "";
	const page = files.find((f) => f.rel === mainHtml);
	let html = page.data.toString("utf8");
	const inject = shim(cfg.id, cfg.host).replace("__DIR__", dir);
	html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}\n${inject}`) : inject + html;
	// The page the site opens is always Build/index.html.
	const rootPage = files.find((f) => f.rel === "index.html");
	if (rootPage) rootPage.data = Buffer.from(html, "utf8");
	else files.push({ rel: "index.html", data: Buffer.from(html, "utf8") });
	const total = files.reduce((n, f) => n + f.data.length, 0);
	say(`${files.length} files, ${(total / 1048576).toFixed(0)} MB`);
	return { version: "HTML5", entries: files.map((f) => ({ path: f.rel, data: f.data })) };
}
