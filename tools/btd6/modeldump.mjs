// Prints examples of model types from the pack's tower files, refs one level deep.
//   node tools/btd6/modeldump.mjs TypeName[,Type2…] [towerRegex] [count]
import fs from "node:fs";
import path from "node:path";
const PACK = path.join(process.env.USERPROFILE || ".", ".mcweb", "btd6", "pack");
const [types, only = ".", count = "1"] = process.argv.slice(2);
const want = new Set(types.split(","));
const core = JSON.parse(fs.readFileSync(path.join(PACK, "model/core.json"), "utf8"));
const seen = new Map();
for (const [base, e] of Object.entries(core.r.towerFiles)) {
	if (!new RegExp(only).test(base)) continue;
	const f = JSON.parse(fs.readFileSync(path.join(PACK, e.file), "utf8"));
	const show = (v, d) => {
		if (v && typeof v === "object" && "@" in v) { const o = f.o[v["@"]]; return d > 0 ? show(o, d - 1) : (o && o.$) || (Array.isArray(o) ? `[${o.length}]` : o); }
		if (Array.isArray(v)) return v.map((x) => show(x, d));
		if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "isTower").map(([k, x]) => [k, show(x, d)]));
		return v;
	};
	f.o.forEach((o, i) => {
		if (!o || !want.has(o.$)) return;
		const n = seen.get(o.$) || 0;
		if (n >= +count) return;
		seen.set(o.$, n + 1);
		console.log(base, JSON.stringify(show(o, 1)));
	});
}
