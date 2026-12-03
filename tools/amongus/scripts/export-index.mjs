// Finds assets in an AssetRipper export by Unity GUID (from the .meta files)
// and loads them, caching parsed YAML.
import { readFileSync, readdirSync, existsSync, writeFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parseUnityFile } from "./unity-yaml.mjs";

export class ExportIndex {
	// assets: the export's Assets folder. cache: a JSON file for the guid list.
	constructor(assets, cache) {
		this.assets = assets;
		this.byGuid = new Map();
		this.parsed = new Map();
		if (cache && existsSync(cache) && statSync(cache).mtimeMs > statSync(assets).mtimeMs) {
			for (const [g, p] of Object.entries(JSON.parse(readFileSync(cache, "utf8")))) this.byGuid.set(g, p);
			return;
		}
		const walk = (dir) => {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				const p = join(dir, e.name);
				if (e.isDirectory()) walk(p);
				else if (e.name.endsWith(".meta")) {
					const head = readFileSync(p, "utf8").slice(0, 200);
					const m = /guid: ([0-9a-f]{32})/.exec(head);
					if (m) this.byGuid.set(m[1], relative(assets, p.slice(0, -5)).replace(/\\/g, "/"));
				}
			}
		};
		walk(assets);
		if (cache) writeFileSync(cache, JSON.stringify(Object.fromEntries(this.byGuid)));
	}
	path(guid) { return this.byGuid.get(guid) || null; }
	// An asset's guid from its path under Assets.
	guid(path) {
		if (!this.byPath) this.byPath = new Map([...this.byGuid].map(([g, p]) => [p, g]));
		return this.byPath.get(path) || null;
	}
	file(guid) { const p = this.path(guid); return p ? join(this.assets, p) : null; }
	// Parsed YAML documents of an asset file (by guid or path).
	docs(guidOrPath) {
		const p = this.byGuid.get(guidOrPath) || guidOrPath;
		if (!this.parsed.has(p)) this.parsed.set(p, parseUnityFile(readFileSync(join(this.assets, p), "utf8")));
		return this.parsed.get(p);
	}
	// The first document of a single-object asset (.asset, .anim...).
	main(guidOrPath) { return [...this.docs(guidOrPath).values()][0] || null; }
}
