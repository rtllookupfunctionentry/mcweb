// Re-exports the maps' data (paths, areas, splitters, events…) into an existing pack, keeping its
// graphs, so a change to scripts/map.mjs can be checked without the 7-minute pack build. The next
// full build-pack gives the same files. Writes the pack's map_*.json in place: copy the pack first.
//   node tools/btd6/repack-maps.mjs --pack DIR [--maps Tutorial,FourCircles] [--game DIR] [--variant Half]
import fs from "node:fs";
import path from "node:path";
import { Assets } from "./scripts/assets.mjs";
import { exportMap } from "./scripts/map.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const GAME = arg("--game", "C:/Program Files (x86)/Steam/steamapps/common/BloonsTD6");
const PACK = path.resolve(arg("--pack", path.join(process.env.USERPROFILE || ".", ".mcweb", "btd6", "pack")));
const ONLY = arg("--maps", "all");
const A = new Assets(GAME, arg("--variant", "Half"));
const dir = path.join(GAME, "BloonsTD6_Data", "StreamingAssets", "aa", "StandaloneWindows64", "Full");
const ix = JSON.parse(fs.readFileSync(path.join(PACK, "index.json"), "utf8"));
for (const [id, file] of Object.entries(ix.maps)) {
	if (ONLY !== "all" && !ONLY.split(",").includes(id)) continue;
	const f = path.join(PACK, file), old = JSON.parse(fs.readFileSync(f, "utf8"));
	const name = id.toLowerCase().replace(/#/g, "-");
	const bundle = fs.readdirSync(dir).find((n) => n.startsWith(`map_${name}_scenes_all_`));
	const md = exportMap(A, null, bundle, { graph: old.graph });
	const same = JSON.stringify(md) === JSON.stringify(old);
	fs.writeFileSync(f, JSON.stringify(md));
	console.log(`${id}: ${same ? "same" : "changed"} (${old.paths.map((p) => p.points.length).join("+")} -> ${md.paths.map((p) => p.points.length).join("+")} points)`);
}
