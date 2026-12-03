// Flash / Adobe AIR games -> MC-Web game file, played by Ruffle (open-source Flash player in
// WebAssembly, github.com/ruffle-rs/ruffle). Every .swf and the files next to them are packed with
// their folder layout; game.json names the movie to start. tools/henrystickmin/build.mjs is the
// hand-made version (with AIR byte-code patches for Henry Stickmin).
import fs from "node:fs";
import path from "node:path";
import { HOME_BASE, download, exists, fail, say, unzip, walk, warn } from "../util.mjs";

async function ruffle() {
	const dir = path.join(HOME_BASE, "ruffle");
	const marker = path.join(dir, "release.txt");
	let zipFile = exists(marker) ? path.join(dir, fs.readFileSync(marker, "utf8").trim()) : null;
	if (!zipFile || !exists(zipFile)) {
		const res = await fetch("https://api.github.com/repos/ruffle-rs/ruffle/releases?per_page=5", { headers: { "user-agent": "mcweb-porting-toolkit" } });
		if (!res.ok) fail(`GitHub answered ${res.status} for Ruffle's releases`);
		const asset = (await res.json()).flatMap((r) => r.assets).find((a) => /web-selfhosted\.zip$/.test(a.name));
		if (!asset) fail("no Ruffle self-hosted web release found");
		zipFile = path.join(dir, asset.name);
		await download(asset.browser_download_url, zipFile);
		fs.writeFileSync(marker, asset.name);
	}
	say(`player: ${path.basename(zipFile)}`);
	return Object.entries(unzip(fs.readFileSync(zipFile))).filter(([n]) => /\.(js|wasm|map)$/.test(n) && !n.endsWith(".map") && !n.includes("/"));
}

export async function build(cfg, det) {
	const main = cfg.main || det.main;
	if (!main || !exists(main)) fail("no .swf to start");
	const root = path.dirname(main);
	// The movie and everything around it (other SWFs it loads, XML, sounds), minus the desktop player.
	const files = walk(root).filter((f) => !/\.(exe|dll|pdb)$|^(adobe air|meta-inf\/air)\//i.test(f.rel) && fs.statSync(f.full).size < 512 << 20);
	const total = files.reduce((n, f) => n + fs.statSync(f.full).size, 0);
	if (total > 1 << 30) warn(`${(total / 1073741824).toFixed(1)} GB of files next to the movie: pass --main to a folder with just the game`);
	const air = det.engine === "air";
	if (air) warn("AIR game: AIR-only calls (File, NativeWindow, NativeProcess) don't exist in Ruffle; Henry Stickmin needed byte-code patches (tools/henrystickmin/build.mjs). Test every menu.");
	const player = await ruffle();
	const rel = path.relative(root, main).split(path.sep).join("/");
	const game = { main: rel, air, width: cfg.width || null, height: cfg.height || null };
	say(`movie: ${rel}, ${files.length} files, ${(total / 1048576).toFixed(0)} MB`);
	return {
		version: `Flash on Ruffle`,
		entries: [
			{ path: "game.json", data: Buffer.from(JSON.stringify(game)) },
			...player.map(([name, data]) => ({ path: name, data })),
			...files.map((f) => ({ path: `game/${f.rel}`, file: f.full })),
		],
	};
}
