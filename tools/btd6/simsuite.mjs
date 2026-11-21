// Every tier model of the towers, one at a time, headless: placed free on
// the map, run for some rounds with its abilities used when ready. Reports
// crashes, pops, the most projectiles at once and the time per round.
//   node tools/btd6/simsuite.mjs [towerRegex] [--rounds N] [--start R] [--tiers 000,500,…] [--all]
// (default tiers: 000 and each path's 1-5 alone; --all: every tier model)
import { setup } from "./simtest.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const only = new RegExp(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : ".");
const rounds = +arg("--rounds", "12"), start = +arg("--start", "0");
const PRIMARY = ["DartMonkey", "BoomerangMonkey", "BombShooter", "TackShooter", "IceMonkey", "GlueGunner", "SniperMonkey", "MonkeySub", "MonkeyBuccaneer", "MonkeyAce", "HeliPilot", "MortarMonkey", "DartlingGunner", "WizardMonkey", "SuperMonkey", "NinjaMonkey", "Alchemist", "Druid", "Mermonkey", "BananaFarm", "SpikeFactory", "MonkeyVillage", "EngineerMonkey", "BeastHandler", "Desperado"];
const base = await setup();
const tierList = (b) => {
	if (arg("--tiers")) return arg("--tiers").split(",");
	const all = base.model.towerFiles[b].tiers;
	if (process.argv.includes("--all")) return all;
	const out = ["000"];
	for (let p = 0; p < 3; p++) for (let k = 1; k <= 5; k++) { const t = [0, 0, 0]; t[p] = k; out.push(t.join("")); }
	return out.filter((t) => all.includes(t));
};
let fails = 0;
for (const b of PRIMARY) {
	if (!only.test(b)) continue;
	for (const tiers of tierList(b)) {
		const { sim, place } = await setup();
		sim.round = start;
		let t, maxP = 0, err = null, abilities = 0;
		const t0 = performance.now();
		try {
			t = await place(b, tiers, "auto");
			while (sim.round < start + rounds && sim.lives > 0) {
				if (!sim.roundActive) sim.startRound();
				const r = sim.round;
				for (let g = 0; sim.round === r && sim.lives > 0 && g < 60 * 300; g++) {
					sim.step();
					if (sim.projectiles.n > maxP) maxP = sim.projectiles.n;
					for (let k = 0; k < t.abilities.length; k++) if (sim.activateAbility(t, k)) abilities++;
				}
			}
		} catch (e) { err = e; fails++; }
		const ms = (performance.now() - t0) / Math.max(1, sim.round - start);
		const miss = t ? t.def.unsupported.length : 0;
		console.log(`${b}-${tiers}`.padEnd(22), err ? `CRASH ${String(err.stack).split("\n").slice(0, 3).join(" | ")}` : `r${sim.round} lives ${sim.lives} pops ${t.pops} maxProj ${maxP} ab ${abilities} ${ms.toFixed(1)} ms/round${miss ? " missing " + miss : ""}`);
	}
}
console.log(fails ? `${fails} crashed` : "no crashes");
