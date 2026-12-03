// Builds a Cookie Clicker game file (.ccgame) for MC-Web from the player's own
// Steam copy of Cookie Clicker. Nothing of the game is hosted on MC-Web.
//
//   node tools/cookieclicker/build.mjs [--game DIR] [--out FILE]
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

const GAME_FILE_BUILD = 2;
export const GAME_FILE_MAGIC = "COOKIE01";

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const say = (text) => console.log(`cookieclicker: ${text}`);
function fail(text) { console.error(`cookieclicker: ${text}`); process.exit(1); }

function findGame() {
	const given = value("--game");
	const tries = given ? [given] : [
		"C:\\Program Files (x86)\\Steam\\steamapps\\common\\Cookie Clicker",
		"C:\\Program Files\\Steam\\steamapps\\common\\Cookie Clicker",
	];
	for (const dir of tries) {
		if (fs.existsSync(path.join(dir, "resources", "app", "src", "index.html"))) return dir;
	}
	fail(given ? `no resources/app/src/index.html in ${given}` : "Cookie Clicker wasn't found in Steam. Pass --game \"C:\\path\\to\\Cookie Clicker\".");
}

function walk(dir, prefix = "") {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
		if (ent.isDirectory()) out.push(...walk(full, rel));
		else out.push({ rel, full });
	}
	return out;
}

const HOST_SHIM = `<base href="/games/cookieclicker/play/Build/">
<script>
(function(){
  var host = parent !== self ? parent.CookieClickerHost : null;
  if (host && host.hookKeys) host.hookKeys(self);
  var prefix = "mcweb-cc-" + (host && host.account ? host.account : "0") + ":";
  var origGet = Storage.prototype.getItem, origSet = Storage.prototype.setItem, origRem = Storage.prototype.removeItem;
  Storage.prototype.getItem = function(k){ return origGet.call(this, this === localStorage ? prefix + k : k); };
  Storage.prototype.setItem = function(k, v){ return origSet.call(this, this === localStorage ? prefix + k : k, v); };
  Storage.prototype.removeItem = function(k){ return origRem.call(this, this === localStorage ? prefix + k : k); };
  addEventListener("load", function(){ if (host && host.started) host.started(); });
})();
</script>`;

const FRAME_CHECK = /if\s*\(top\s*!=\s*self\)\s*Game\.ErrorFrame\(\);/;
const LAUNCHER_FRAME_CHECK = "if (top != self && !(window.frameElement && parent.CookieClickerHost && location.pathname.startsWith('/games/cookieclicker/play/a/'))) Game.ErrorFrame();";

async function main() {
	const game = findGame();
	const appDir = path.join(game, "resources", "app");
	const srcDir = path.join(appDir, "src");
	const steamDir = path.join(appDir, "steam");
	say(`game: ${game}`);

	const files = [];
	for (const { rel, full } of walk(srcDir)) {
		let data = fs.readFileSync(full);
		if (rel === "index.html") {
			let html = data.toString("utf8");
			html = html.replace(/<script[^>]*steam\.js[^>]*><\/script>/gi, "");
			html = html.replace(/\.\.\/steam\//g, "steam/");
			html = html.replace(/<head>/i, `<head>\n${HOST_SHIM}`);
			data = Buffer.from(html, "utf8");
		} else if (rel === "main.js") {
			// Bundle the launcher compatibility fix for sites using the previous worker.
			const script = data.toString("utf8");
			if (!FRAME_CHECK.test(script)) fail("This Steam build has an unrecognized browser launch check.");
			data = Buffer.from(script.replace(FRAME_CHECK, LAUNCHER_FRAME_CHECK), "utf8");
		}
		files.push({ path: rel, data });
	}
	if (fs.existsSync(steamDir)) {
		for (const { rel, full } of walk(steamDir, "steam")) {
			if (rel.endsWith(".js")) continue;
			files.push({ path: rel, data: fs.readFileSync(full) });
		}
	}

	const hash = createHash("sha256");
	for (const f of files) hash.update(f.path).update("\0").update(f.data);
	const id = hash.digest("hex").slice(0, 16);
	const header = {
		format: 1,
		game: "cookieclicker",
		id,
		version: `build ${GAME_FILE_BUILD}`,
		build: { number: GAME_FILE_BUILD },
		entries: files.map((f) => ({ path: f.path, bytes: f.data.length })),
	};
	const headerJson = Buffer.from(JSON.stringify(header));
	const lenBuf = Buffer.alloc(4);
	lenBuf.writeUInt32LE(headerJson.length);

	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `CookieClicker_${GAME_FILE_BUILD}.ccgame`));
	fs.mkdirSync(path.dirname(out), { recursive: true });
	const gz = createGzip({ level: 6 });
	const done = pipeline(gz, fs.createWriteStream(out));
	gz.write(Buffer.from(GAME_FILE_MAGIC, "latin1"));
	gz.write(lenBuf);
	gz.write(headerJson);
	for (const f of files) gz.write(f.data);
	gz.end();
	await done;
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB, ${files.length} files, id ${id}).`);
}

main().catch((e) => fail(e?.message || String(e)));
