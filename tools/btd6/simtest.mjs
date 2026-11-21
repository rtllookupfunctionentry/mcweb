// Headless sim runs for the BTD6 rebuild: the play frame's model.js and
// sim.js on the pack's model/map/data files, no drawing.
//   node tools/btd6/simtest.mjs [--mode Easy] [--rounds N] [--towers DartMonkey-000@x,y;…] [--pack DIR]
// Prints cash, lives, pops per round and each tower's pops.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PACK = path.resolve(arg("--pack", path.join(process.env.USERPROFILE || ".", ".mcweb", "btd6", "pack")));
const PLAY = arg("--play") ? path.resolve(arg("--play")) : path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../../web/games/btd6/play/js");
const { loadModel } = await import(pathToFileURL(path.join(PLAY, "model.js")));
const { Sim } = await import(pathToFileURL(path.join(PLAY, "sim.js")));

export function stubPack(dir = PACK) {
	const json = async (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
	// no displays: the sim alone (graphs and sprites stay null)
	const ix = { displays: {}, graphs: [], maps: { tutorial: "map_tutorial.json" } };
	return { ix, json, graph: async () => null, loaded: new Map() };
}

export async function setup({ mode = "Easy", modes = [], map = "tutorial", pack = stubPack() } = {}) {
	const [m, data, model] = await Promise.all([pack.json(pack.ix.maps?.[map] || `map_${map}.json`), pack.json("data.json"), loadModel(pack)]);
	const sim = new Sim(model, m, data, { difficulty: mode, modes });
	// placeable points, the ones that see the most track first
	// (force: any spot off the track, for water towers on a land map)
	const spots = (def, range = Math.min(def.range, 80), force = false) => {
		// (the paths bloons take: active, not a boss path)
		const out = [], Ls = sim.paths.filter((p, i) => p.active && !/boss/i.test(m.paths[i]?.name || "")).map((p) => p.lut);
		for (let x = -140; x <= 140; x += 6) for (let y = -110; y <= 110; y += 6) {
			if (force ? sim.areaAt(x, y) === 0 || !sim.canPlace({ ...def, areas: [sim.areaAt(x, y)] }, x, y) : !sim.canPlace(def, x, y)) continue;
			let n = 0;
			for (const L of Ls) for (let k = 0; k < L.length; k += 8) if (Math.hypot(L[k] - x, L[k + 1] - y) < range) n++;
			if (n) out.push([x, y, n]);
		}
		return out.sort((a, b) => b[2] - a[2]);
	};
	const place = async (base, tiers, x, y, free = true) => {
		const def = await model.tower(base, tiers);
		let force = false;
		if (x === "auto") {
			let s = spots(def)[0];
			if (!s) { s = spots(def, undefined, true)[0]; force = true; }
			if (!s) throw new Error("no spot for " + base);
			[x, y] = s;
		}
		if (!force && !sim.canPlace(def, x, y)) throw new Error(`can't place ${base} at ${x},${y}`);
		if (!free) sim.cash -= sim.price(def.cost);
		sim.registerTower(def);
		return sim.addTower(def, x, y);
	};
	return { sim, model, data, map: m, place, spots };
}

// runs until round `to` (1-based) has ended, or the game is lost
export function runRounds(sim, to, log = null) {
	while (sim.round < to && sim.lives > 0 && !sim.won) {
		if (!sim.roundActive) sim.startRound();
		const r = sim.round;
		let guard = 0;
		while (sim.round === r && sim.lives > 0 && guard++ < 60 * 600) sim.step();
		log?.(sim);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
	const { sim, place } = await setup({ mode: arg("--mode", "Easy"), modes: (arg("--modes", "") || "").split(",").filter(Boolean) });
	for (const s of (arg("--towers", "") || "").split(";").filter(Boolean)) {
		const [id, at = "auto"] = s.split("@"), [base, tiers = "000"] = id.split("-"), [x, y] = at === "auto" ? ["auto"] : at.split(",").map(Number);
		const t = await place(base, tiers, x, y);
		if (t.def.unsupported.length) console.log(`${id}: not done: ${t.def.unsupported.join(", ")}`);
	}
	const t0 = performance.now();
	runRounds(sim, +arg("--rounds", "1"), (s) => console.log(`round ${s.round}: $${Math.floor(s.cash)} lives ${s.lives} pops ${s.pops}`));
	console.log(`${((performance.now() - t0) / 1000).toFixed(2)} s; towers: ${sim.towers.map((t) => `${t.def.base}-${t.def.tiers} ${t.pops ?? "?"}`).join(", ")}`);
}
