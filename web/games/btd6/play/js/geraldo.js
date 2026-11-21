// Geraldo's shop in a game (GameModel.geraldoItemModels; Simulation.geraldoShopInventories,
// GeraldoPurchaseManager): the stock of each item (one for the player, kept if he's sold),
// unlocked at Geraldo's levels, restocked every so many rounds and all of it at level 20, the
// price (the difficulty's, rounded to 5; the action figure's grows with the rounds), and what
// each item does when it's bought: a tower beside him, a track item, a buff on a tower, a
// pet rabbit, lives.
// how near the track a track item must go (as the powers' track items)
const ON_TRACK = 9;
// GeraldoShopMenuItemUi.ButtonAnimationState
export const EMPTY = 0, AVAILABLE = 1, CANT_AFFORD = 2, UNAVAILABLE = 3, MAX_USED = 4, RESTRICTED = 5;
// the towers no buff item takes (pets, the dungeon statue, spirits)
const NO_BUFF = new Set(["DungeonStatue", "SpiritTower", "Spirit-Tower", "PetRabbitBase", "WererabbitTower", "HotSauceCreature"]);

export class GeraldoShop {
	// game: { sim, model, pack, mode }; owner: the player whose Geraldo it is (co-op: each has their own)
	constructor(game, owner = 0) {
		this.game = game;
		this.owner = owner;
		this.sim = game.sim;
		this.model = game.model;
		this.items = [];
		this.stock = [];
		this.defs = {}; // the compiled towers the items make, by TowerModel name
		this.lvl20 = false;
	}
	async load() {
		const M = this.model;
		this.items = await M.geraldoItems();
		// (ResetStock: startingQuantity each, locked)
		this.stock = this.items.map((it) => ({ remaining: it.start, used: 0, from: -1, at: -1 }));
		const names = new Set(["HotSauceCreatureTower", "HotSauceCreatureTowerV2", "PetRabbitBase", "WererabbitTower"]);
		for (const it of this.items) if (it.tower) { names.add(it.tower); for (const u of it.ups) names.add(u.tower); }
		for (const n of names) { const d = await M.towerNamed(n).catch(() => null); if (d) this.defs[n] = d; }
		this.defs.SuperMonkey = await M.tower("SuperMonkey", "000").catch(() => null);
		this.sim.itemDefs = this.defs;
	}
	// the player's Geraldo and his level (0: none out)
	geraldo() { return this.sim.towers.find((t) => t.hero && t.def.base === "Geraldo" && t.owner === this.owner) || null; }
	level() { return this.geraldo()?.hero.level || 0; }
	// GeraldoShopInventory.OnTowerCreated / OnTowerUpgraded: what his level reaches unlocks, its
	// restock counted from this round; level 20 (RestockGeraldoInventoryOnUpgrade) fills every
	// item once a game (the figure not while one's out)
	sync() {
		const L = this.level(), r = this.sim.round;
		if (!this.geraldo()) return;
		this.items.forEach((it, i) => { const s = this.stock[i]; if (s.from === -1 && it.level <= L) s.from = s.at = r; });
		if (L >= 20 && !this.lvl20) {
			this.lvl20 = true;
			this.items.forEach((it, i) => {
				if (it.onlyIfNone && this.placed(it.tower)) return;
				const s = this.stock[i];
				s.remaining = it.max; s.from = r;
			});
		}
	}
	// GeraldoShopInventory.OnRoundEnd: each unlocked item +amountToReplenish once its rounds are
	// up (the figure only while none is out); a full one's count starts again
	roundEnd() {
		const r = this.sim.round;
		this.items.forEach((it, i) => {
			const s = this.stock[i];
			if (s.from === -1) return;
			if (s.remaining >= it.max) { s.from = r; return; }
			if (r < s.from + it.every) return;
			if (it.tower && it.onlyIfNone && this.placedAny(it)) { s.from = r; return; }
			s.remaining = Math.min(s.remaining + it.add, it.max); s.from = r;
		});
	}
	placed(name) { return !!name && this.sim.towers.some((t) => t.def.name === name); }
	placedAny(it) { return [it.tower, ...it.ups.map((u) => u.tower)].some((n) => this.placed(n)); }
	// GetModifiedCost: the model's (the action figure's x its worth growth since it unlocked),
	// at the difficulty, to the nearest 5
	cost(i) {
		const it = this.items[i], s = this.stock[i];
		let c = it.cost;
		const w = it.tower && this.defs[it.tower]?.extra.worthGrowth;
		if (w && s.at >= 0) c *= this.sim.worthMult(w, this.sim.round, s.at);
		return this.sim.price(Math.min(1e7, c));
	}
	// GeraldoShopMenuItemUi.UpdateButtonState
	state(i) {
		const it = this.items[i], s = this.stock[i], sim = this.sim, L = this.level();
		if (L < it.level) return EMPTY;
		if ((!it.between && !sim.roundActive) || this.banned(it)) return RESTRICTED;
		if ((it.maxBuys > 0 && s.used >= it.maxBuys) || (it.id === "WornHerosCape" && this.superLocked())) return MAX_USED;
		if (s.remaining <= 0) return UNAVAILABLE;
		if (sim.cash < this.cost(i)) return CANT_AFFORD;
		return AVAILABLE;
	}
	// ModeDisabled: the modes it's banned in (CHIMPS is "Clicks"), the figure with no selling, the
	// cape with no Super Monkeys
	banned(it) {
		if (it.banned.includes(this.game.mode)) return true;
		if (it.id === "RareQuincyActionFigure" && this.sim.rules.noSell) return true;
		return false;
	}
	superLocked() { const d = this.defs.SuperMonkey; return !d || this.sim.isLocked(d); }
	// the tower an item makes at his level now (GetGeraldoItemTowerModel: its top upgrade reached)
	towerDef(it) {
		const L = this.level();
		let name = it.tower;
		for (const u of it.ups) if (u.level <= L) name = u.tower;
		return this.defs[name] || this.defs[it.tower] || null;
	}
	// a track item's projectile at his level (projectileModelUpgradeAtLevels)
	projOf(it) {
		const L = this.level();
		let p = it.proj[0];
		for (const q of it.proj) if (q.level <= L) p = q;
		return p;
	}
	onTrack(x, y) {
		for (const p of this.sim.livePaths) {
			const L = p.lut;
			for (let k = 0; k < L.length; k += 2) { const dx = x - L[k], dy = y - L[k + 1]; if (dx * dx + dy * dy <= ON_TRACK * ON_TRACK) return true; }
		}
		return false;
	}
	// Map.GetSelection(point, 20): the tower there
	towerAt(x, y) {
		let best = null, bd = 20;
		for (const t of this.sim.towers) { if (t.def.isParagon || t.def.extra.wander || t.def.extra.orbit) continue; const d = Math.hypot(t.x - x, t.y - y); if (d <= bd) { bd = d; best = t; } }
		return best;
	}
	// the version of a buff item at his level
	version(it) {
		const b = it.beh, L = this.level();
		switch (it.id) {
			case "JarOfPickles": return L >= b.bonusFortDamageAtV2 ? 2 : L >= b.bonusFortDamageAt ? 1 : 0;
			case "SeeInvisibilityPotion": return L >= b.upgradeV3At ? 2 : L >= b.upgradeV2At ? 1 : 0;
			case "SharpeningStone": return L >= (b.bonusPierceAtLevel ?? b.bonusPierceAt ?? 15) ? 1 : 0;
			case "BottleHotSauce": return L >= b.v2At ? 1 : 0;
			default: return 0;
		}
	}
	// GeraldoPurchaseManager.CheckLocation (each behaviour's): where it may go. -> the tower it's
	// for (a buff item), true, or false
	check(i, x, y) {
		const it = this.items[i], sim = this.sim, g = this.geraldo();
		if (!g) return false;
		if (it.block && this.placed(it.block)) return false;
		switch (it.kind) {
			case "tower": { const d = this.towerDef(it); return !!d && sim.canPlace(d, x, y); }
			case "track": return this.onTrack(x, y);
			case "instant": return true;
			case "ground": {
				const d = this.defs.PetRabbitBase;
				if (!d || Math.hypot(x - g.x, y - g.y) > sim.rangeOf(g, g.def.range)) return false;
				if (sim.towers.some((t) => t.def.extra.wander && t.merging)) return false;
				return sim.canPlace(d, x, y);
			}
		}
		const t = this.towerAt(x, y);
		if (!t || NO_BUFF.has(t.def.base)) return false;
		const v = this.version(it), have = t.items?.[it.id], b = t.def.base;
		const armed = t.def.attacks.length > 0 || !!t.def.extra.leash;
		switch (it.id) {
			case "JarOfPickles": return armed && b !== "BananaFarm" && !(have && have.v >= v) && t;
			case "SeeInvisibilityPotion": {
				if (!armed || (have && have.v >= v)) return false;
				// (the first version only on a tower that can't see camo)
				if (v === 0 && (t.buffs.camo || t.def.attacks.every((a) => a.camo))) return false;
				return t;
			}
			case "SharpeningStone": return !t.def.extra.noMutators && t.def.projectiles.some((p) => p.damage && p.damage.immune === 17) && !(have && have.v >= v) && t;
			case "BottleHotSauce": return (b === "TechBot" || b === "GenieBottle" || (b !== "TranceTotem" && !t.def.extra.noMutators)) && !have && t;
			case "Fertilizer": return b === "BananaFarm" && !t.def.extra.noMutators && !have && t;
			case "WornHerosCape": { const k = it.beh; return b === (k.targetTowerBaseId || "DartMonkey") && !this.superLocked() && t.def.tiers.split("").every((n, p) => +n <= [k.path1TierMax, k.path2TierMax, k.path3TierMax][p]) && t; }
		}
		return false;
	}
	// GeraldoPurchaseManager.Activate: pays, takes one from the stock, adds the price to
	// Geraldo's worth, and the item does its thing. -> { tower (one made), gone (one replaced),
	// fx: [effect id, x, y] } or null
	buy(i, x, y) {
		const it = this.items[i], s = this.stock[i], sim = this.sim, g = this.geraldo();
		if (this.state(i) !== AVAILABLE) return null;
		const on = this.check(i, x, y);
		if (!on) return null;
		const cost = this.cost(i), L = this.level(), out = { tower: null, gone: null, fx: it.effect ? [it.effect, x, y] : null };
		sim.cash -= cost;
		// (DeductStock: from a full stack, its restock count starts now)
		if (s.remaining >= it.max) s.from = sim.round;
		s.remaining--; s.used++;
		if (it.id !== "RareQuincyActionFigure") g.spent += cost;
		const b = it.beh;
		switch (it.kind) {
			case "tower": {
				const t = (out.tower = sim.addSubTower(this.towerDef(it), x, y, g));
				// (the figure: its own worth, growing a round)
				if (t.def.extra.worthGrowth) { t.worthBase = t.spent = cost; t.worthFrom = sim.round; }
				break;
			}
			case "track": {
				const p = this.projOf(it), own = sim.spawnOwner;
				sim.registerProjectiles(p.tower, p.proj);
				// (Geraldo threw it: his pops)
				sim.spawnOwner = g.uid;
				sim.spawn(p.proj, x, y, b.randomRotation ? Math.floor(sim.rand() * 360) : 0);
				sim.spawnOwner = own;
				break;
			}
			case "ground": out.tower = sim.addSubTower(this.defs.PetRabbitBase, x, y, g); break;
			case "instant": {
				// RejuvPotion: lives up to the start's (the cash goes even at full)
				const l0 = sim.lives;
				if (sim.lives < sim.rules.lives) sim.lives = Math.min(sim.lives + b.livesGained, sim.rules.lives);
				const fx = this.fxOf(b.textEffectId, b.textEffectLifespan);
				if (fx) sim.text(fx, x, y, "+" + Math.floor(sim.lives - l0));
				break;
			}
			default: this.buff(it, on, L, cost, out);
		}
		sim.buffsDirty = true;
		return out;
	}
	// the buff items on tower t (each a mutator for its rounds, a version up replacing a lower)
	buff(it, t, L, cost, out) {
		const b = it.beh, v = this.version(it), sim = this.sim;
		t.items ||= {};
		out.fx = it.effect ? [it.effect, t.x, t.y] : null;
		switch (it.id) {
			case "JarOfPickles": t.items.JarOfPickles = { v, rounds: b.rounds, damage: b.damageIncrease, scale: b.attackSpeedScale, fort: v === 2 ? b.bonusFortDamageV2 : v === 1 ? b.bonusFortDamage : 0 }; break;
			case "SeeInvisibilityPotion": t.items.SeeInvisibilityPotion = { v, rounds: v ? b.roundsUpgradedTo : b.rounds, range: b.upgradedRangeScale, camo: b.bonusCamoDamage }; break;
			case "SharpeningStone": t.items.SharpeningStone = { v, rounds: b.rounds || 10, pierce: b.pierceIncrease + (v ? b.bonusPierce ?? 1 : 0) }; break;
			case "Fertilizer": t.items.Fertilizer = { v, rounds: b.rounds, scale: b.cashScale }; break;
			case "BottleHotSauce": {
				const d = this.defs[v ? "HotSauceCreatureTowerV2" : "HotSauceCreatureTower"];
				if (!d) break;
				const c = sim.addSubTower(d, t.x, t.y, t);
				c.target = Math.min(t.target, Math.max(0, sim.targetModes(c).length - 1));
				t.items.BottleHotSauce = { v, rounds: d.extra.expire?.rounds || 5 };
				break;
			}
			// GeraldoChangeTowerBehavior: a 0-0-0 Super Monkey in the Dart Monkey's place, with what
			// it did and its worth (+ the cape), no further than 3-3-3
			case "WornHerosCape": {
				const n = sim.addTower(this.defs.SuperMonkey, t.x, t.y);
				n.damage = t.damage; n.cashEarned = t.cashEarned; n.pops = t.pops; n.spent = t.spent + cost; n.capTier = 3; n.owner = t.owner;
				n.target = Math.min(t.target, Math.max(0, sim.targetModes(n).length - 1));
				if (t.items) { n.items = { ...t.items }; delete n.items.BottleHotSauce; }
				sim.removeTower(t);
				out.tower = n; out.gone = t;
				break;
			}
		}
	}
	// an effect by its asset id, as the draw side takes it
	fxOf(guid, life = 2) {
		const g = guid ? this.game.pack.ix.displays[guid] ?? null : null;
		return g === null ? null : { graph: g, scale: 1, life: Math.min(life || 2, 9), rotate: false };
	}
}
