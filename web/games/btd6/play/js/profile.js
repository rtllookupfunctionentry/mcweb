// The player's save, kept in this browser (localStorage): tower XP and the
// upgrades bought with it, Monkey Money, heroes, Monkey Knowledge, medals.
// Starts as a new player does: the Dart Monkey the only tower, every upgrade
// locked, Quincy the only hero.
const KEY = "btd6-profile";
const fresh = () => ({ v: 1, xp: {}, ups: [], mm: 0, rankXp: 0, heroes: ["Quincy"], hero: "Quincy", mk: [], kp: 0, medals: {}, games: 0, ranksDone: 1, powers: {}, insta: {}, instaNew: {}, towers: ["DartMonkey"], picks: [], goal: null, goalPops: 0, seen: [] });
// the towers a rank doesn't give: each unlocked from rank 30 by its pops goal
// (the store settings' towerUnlocks, picked in the Gift Box)
export const GOAL_TOWERS = { DartlingGunner: 3000000, BeastHandler: 3000000, Mermonkey: 3000000, Desperado: 3500000, Skywarden: 3500000 };
export const GOAL_RANK = 30;

// a random Insta Monkey (RandomInstaMonkeyLoot.Convert): one of the towers (ids), at tiers
// from Helpers.GetRandomTowerTiers: the tier on one path, a second path's 0-2 (tier 1: 0 or 1;
// higher: weighted 0 x1, 1 x2, 2 x1 at tier 2 / x2 above), the third 0, shuffled
export function randomInsta(ids, tier, rand = Math.random) {
	let second = 0;
	if (tier === 1) second = Math.floor(rand() * 2);
	else if (tier > 1) { const w = [1, 2, tier !== 2 ? 2 : 1], r = rand() * (w[0] + w[1] + w[2]); second = r < w[0] ? 0 : r < w[0] + w[1] ? 1 : 2; }
	const t = [tier, second, 0];
	for (let i = 0; i < 2; i++) { const j = i + Math.floor(rand() * (3 - i)); [t[i], t[j]] = [t[j], t[i]]; }
	return { base: ids[Math.floor(rand() * ids.length)], tiers: t.join("") };
}

export class Profile {
	constructor(model) {
		this.model = model;
		let d = null;
		try { d = JSON.parse(localStorage.getItem(KEY) || "null"); } catch {}
		this.d = d && d.v === 1 ? { ...fresh(), towers: null, ...d } : fresh();
		this.ups = new Set(this.d.ups);
		// HasSeenUpgrade: upgrades whose "ready to unlock" mark has been seen (on the tower's upgrade screen)
		this.seen = new Set(this.d.seen || []);
		// upgrades by name -> { path, tier, xpCost, base }
		this.upInfo = new Map();
	}
	save() {
		this.d.ups = [...this.ups];
		this.d.seen = [...this.seen];
		try { localStorage.setItem(KEY, JSON.stringify(this.d)); } catch {}
	}
	// (a save from before tower unlocks: everything, until applyRanks sorts it out)
	towerUnlocked(id) { return !this.d.towers || this.d.towers.includes(id) || this.d.heroes.includes(id); }
	// a "Tower:<set>" rank's pick (LevelUpTowerUnlockScreen), or a goal tower's pops filled
	unlockTower(id, set) {
		if (this.d.towers.includes(id)) return false;
		this.d.towers.push(id);
		if (set) { const i = this.d.picks.indexOf(set); if (i >= 0) this.d.picks.splice(i, 1); }
		if (this.d.goal === id) { this.d.goal = null; this.d.goalPops = 0; }
		this.save();
		return true;
	}
	// the goal tower the game's pops go to (TowerGiftBoxScreen)
	setGoal(id) { if (this.d.goal !== id) { this.d.goal = id; this.d.goalPops = 0; this.save(); } }
	// a game's pops: toward the goal tower, unlocked when they reach it -> its id
	addGoalPops(n, rank) {
		const id = this.d.goal;
		if (!id || rank < GOAL_RANK || !(n > 0)) return null;
		this.d.goalPops += n;
		if (this.d.goalPops >= (GOAL_TOWERS[id] || Infinity)) { this.d.goalDone = id; this.unlockTower(id); return id; }
		this.save();
		return null;
	}
	towerXp(base) { return this.d.xp[base] || 0; }
	// "upgrade ready" (TowerPurchaseButton.CheckAndShowUpgradeIcon, MonkeyButton.HasNotSeenUpgrade):
	// a path whose next upgrade the tower's XP can buy and whose mark hasn't been seen;
	// paths: [[name, xp], …] x3 (model.upgradeXpPaths) -> how many paths have one
	readyPaths(base, paths) {
		if (!paths || !this.towerUnlocked(base)) return 0;
		let n = 0;
		for (const p of paths) {
			const u = p.find(([name]) => !this.upgradeUnlocked(name));
			if (u && this.towerXp(base) >= u[1] && !this.seen.has(u[0])) n++;
		}
		return n;
	}
	// (IsParagonUpgradeAvailable: the three tier 5s unlocked and the Paragon's XP there)
	paragonReady(base, paths) {
		const u = paths && this.model.paragon?.(base);
		return !!u && !this.paragonUnlocked(base) && paths.every((p) => p[4] && this.upgradeUnlocked(p[4][0])) && this.towerXp(base) >= u.xpCost;
	}
	markSeen(names) {
		let n = 0;
		for (const x of names) if (!this.seen.has(x)) { this.seen.add(x); n++; }
		if (n) this.save();
	}
	upgradeUnlocked(name) { return this.ups.has(name) || this.model.upgradeXp?.(name) === 0; }
	// UpgradeModel order within a path: tier k needs tier k-1 first
	async canUnlock(base, path, tier) {
		const ups = await this.model.upgrades(base), u = ups[path][tier - 1];
		if (!u || this.upgradeUnlocked(u.name)) return false;
		if (tier > 1 && !this.upgradeUnlocked(ups[path][tier - 2].name)) return false;
		return this.towerXp(base) >= u.xpCost;
	}
	async unlock(base, path, tier) {
		if (!(await this.canUnlock(base, path, tier))) return false;
		const u = (await this.model.upgrades(base))[path][tier - 1];
		this.d.xp[base] -= u.xpCost;
		this.ups.add(u.name);
		this.save();
		return true;
	}
	// a Paragon ("<base> Paragon"): open once the tower's three tier 5s are, then unlocked for its XP
	paragonUnlocked(base) { return this.ups.has(`${base} Paragon`); }
	async paragonState(base) {
		const u = this.model.paragon(base);
		if (!u) return null;
		if (this.paragonUnlocked(base)) return "owned";
		const ups = await this.model.upgrades(base);
		if (!ups.every((p) => p[4] && this.upgradeUnlocked(p[4].name))) return "closed";
		return this.towerXp(base) >= u.xpCost ? "avaliable" : "cantAfford";
	}
	async unlockParagon(base) {
		if ((await this.paragonState(base)) !== "avaliable") return false;
		this.d.xp[base] -= this.model.paragon(base).xpCost;
		this.ups.add(`${base} Paragon`);
		this.save();
		return true;
	}
	// a game's XP (sim.xp: base -> XP), added when the game ends or is left
	addXp(xpByBase) {
		let total = 0;
		for (const [base, x] of xpByBase) { this.d.xp[base] = (this.d.xp[base] || 0) + x; total += x; }
		this.d.rankXp += total;
		this.save();
	}
	addMonkeyMoney(n) { this.d.mm += n; this.save(); }
	// the player's rank from the game's rank table ([totalXpNeeded, unlock]):
	// { rank, have (XP into this rank), need (XP this rank takes) }
	rank(ranks) {
		let r = 0;
		while (r < ranks.length && this.d.rankXp >= ranks[r][0]) r++;
		const from = r ? ranks[r - 1][0] : 0, to = ranks[r]?.[0];
		return { rank: Math.max(1, r), have: this.d.rankXp - from, need: to === undefined ? 0 : to - from };
	}
	// each rank reached since last time gives its reward (RankInfo's unlock
	// string): "MM:50" Monkey Money, "Knowledge" a point, "Hero:Gwendolin"
	// that hero, "Tower:Primary" a pick of that set's locked towers (d.picks,
	// chosen in the menus). towerSets: { set: [base ids] } for a save from
	// before tower unlocks, whose picks so far go to the towers it has XP with.
	// -> the ranks just reached, [{ rank, unlock }]
	applyRanks(ranks, towerSets = {}) {
		const { rank } = this.rank(ranks), got = [];
		if (!this.d.towers) {
			this.d.towers = ["DartMonkey"];
			this.d.picks = [];
			for (let r = 2; r <= (this.d.ranksDone || 1); r++) {
				const u = ranks[r - 1]?.[1] || "";
				if (!u.startsWith("Tower:")) continue;
				const set = u.slice(6), used = (towerSets[set] || []).find((id) => !this.d.towers.includes(id) && !(id in GOAL_TOWERS) && this.towerXp(id) > 0);
				if (used) this.d.towers.push(used);
				else this.d.picks.push(set);
			}
			this.save();
		}
		for (let r = (this.d.ranksDone || 1) + 1; r <= rank; r++) {
			const u = ranks[r - 1][1] || "";
			if (u.startsWith("MM:")) this.d.mm += +u.slice(3) || 0;
			else if (u === "Knowledge") this.d.kp++;
			else if (u.startsWith("Hero:") && !this.d.heroes.includes(u.slice(5))) this.d.heroes.push(u.slice(5));
			else if (u.startsWith("Tower:")) this.d.picks.push(u.slice(6));
			got.push({ rank: r, unlock: u });
		}
		if (got.length) { this.d.ranksDone = rank; this.save(); }
		return got;
	}

	// ---- heroes (HeroDetailsModel: a Monkey Money price, shown from a rank) ----
	heroOwned(id) { return this.d.heroes.includes(id); }
	buyHero(id, cost) {
		if (this.heroOwned(id) || this.d.mm < cost) return false;
		this.d.mm -= cost;
		this.d.heroes.push(id);
		this.save();
		return true;
	}
	selectHero(id) { if (this.heroOwned(id)) { this.d.hero = id; this.save(); } }

	// ---- Monkey Knowledge: a point each, in tree order ----
	hasKnowledge(id) { return this.d.mk.includes(id); }
	// points spent in a tree (KnowledgeModel.category)
	spent(all, cat) { return all.filter((k) => k.cat === cat && this.d.mk.includes(k.id)).length; }
	// open: the tree has enough points in it and one of the skills before it is
	// learned (or it has none)
	knowledgeOpen(all, k) { return this.spent(all, k.cat) >= k.need && (!k.pre.length || k.pre.some((p) => this.d.mk.includes(p))); }
	canLearn(all, k) { return !this.hasKnowledge(k.id) && this.d.kp >= 1 && this.d.mm >= (k.mm || 0) && this.knowledgeOpen(all, k); }
	learn(all, k) {
		if (!this.canLearn(all, k)) return false;
		this.d.kp--;
		this.d.mm -= k.mm || 0;
		this.d.mk.push(k.id);
		this.save();
		return true;
	}

	// ---- powers: a pack of qty for Monkey Money, one used at a time in a game ----
	powers(id) { return this.d.powers[id] || 0; }
	buyPower(p) {
		if (this.d.mm < p.mm) return false;
		this.d.mm -= p.mm;
		this.d.powers[p.id] = this.powers(p.id) + p.qty;
		this.save();
		return true;
	}
	usePower(id) {
		if (!this.powers(id)) return false;
		this.d.powers[id]--;
		this.save();
		return true;
	}

	// ---- Insta Monkeys (Btd6Player's InstaTowerModels): how many of each tower at each
	// tiers ("203"); a tiers once owned stays at 0 (the collection); new ones until seen ----
	insta(base, tiers) { return this.d.insta[base]?.[tiers] || 0; }
	instaTiers(base) { return Object.keys(this.d.insta[base] || {}); }
	instaTotal(base) { let n = 0; for (const k in this.d.insta[base] || {}) n += this.d.insta[base][k]; return n; }
	instaNew(base, tiers) { return tiers ? !!this.d.instaNew[base]?.[tiers] : !!Object.keys(this.d.instaNew[base] || {}).length; }
	seenInsta(base, tiers) { if (this.d.instaNew[base]?.[tiers]) { delete this.d.instaNew[base][tiers]; this.save(); } }
	addInsta(base, tiers, n = 1) {
		const b = (this.d.insta[base] ||= {});
		b[tiers] = (b[tiers] || 0) + n;
		(this.d.instaNew[base] ||= {})[tiers] = 1;
		this.save();
	}
	useInsta(base, tiers) {
		if (!this.insta(base, tiers)) return false;
		this.d.insta[base][tiers]--;
		this.save();
		return true;
	}

	medal(map, difficulty, mode) { (this.d.medals[map] ||= {})[`${difficulty}-${mode}`] = 1; this.save(); }
	hasMedal(map, difficulty, mode) { return !!this.d.medals[map]?.[`${difficulty}-${mode}`]; }
}
