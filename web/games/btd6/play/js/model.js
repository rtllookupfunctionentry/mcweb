// The game's numbers from the pack's model files (see modelpack.mjs): an
// object table per file, a reference written as {"@": index}. Bloons are
// compiled at load; a tower when it is first placed, into flat records the
// tick reads (it never walks the model tree).
export class ModelFile {
	constructor(json) { this.o = json.o; this.r = json.r; }
	get(v) { return v && typeof v === "object" && "@" in v ? this.o[v["@"]] : v; }
	list(v) { const a = this.get(v); return Array.isArray(a) ? a.map((x) => this.get(x)) : []; }
	root(name) { const r = this.r[name]; return typeof r === "number" ? this.o[r] : r; }
}

// Mathf.Round: halves to even
export function roundEven(x) {
	const r = Math.round(x);
	return Math.abs(x % 1) === 0.5 && r % 2 ? r - 1 : r;
}

// BloonProperties
export const LEAD = 1, BLACK = 2, WHITE = 4, PURPLE = 8, FROZEN = 16;

export async function loadModel(pack) {
	const core = new ModelFile(await pack.json("model/core.json"));
	const ix = pack.ix;
	const bloons = core.list(core.root("bloons")).map((b) => {
		const g = ix.displays[b.display] ?? null;
		// a display that is one SpriteRenderer draws in the instanced batch
		const sprite = g === null ? null : ix.graphs[g].sprite ?? null;
		const beh = core.list(b.behaviors), of = (t) => beh.find((x) => x.$ === t);
		const spawn = of("SpawnChildrenModel"), cash = of("DistributeCashModel"), cg = core.get(b.collisionGroup);
		// CollisionGroupModel: circles (offset along the bloon's facing, radius)
		const circles = cg ? core.list(cg.collisionGroup).map((c) => [c.offset.x, c.offset.y, c.radius]) : null;
		const grow = of("GrowModel");
		return {
			id: b.id, speed: b.speed, radius: b.radius, maxHealth: b.maxHealth, leak: b.leakDamage, isMoab: b.isMoab, isBoss: b.isBoss, rotates: b.rotateToFollowPath,
			display: b.display, graph: g, sprite, model: b,
			childIds: spawn ? core.get(spawn.children) || [] : [], children: null,
			props: b.bloonProperties, tags: core.get(b.tags) || [], isCamo: b.isCamo, isFortified: b.isFortified, isGrow: b.isGrow, distribute: b.distributeDamageToChildren,
			cash: cash && !cash.giveNoCash ? cash.cash * cash.multiplier : 0, danger: b.danger, layer: b.layerNumber,
			circles, bound: circles ? Math.max(...circles.map((c) => Math.hypot(c[0], c[1]) + c[2])) : b.radius, totalLeak: 0,
			// GrowModel: regrow to growToId every rate seconds (filled below)
			grow: grow ? { to: grow.growToId, frames: Math.round(grow.rate * 60) } : null, growTo: -1,
			// the bloon with / without camo, regrow, fortified (cleansing swaps the type; filled below)
			base: b.baseId || b.id, plain: -1, noCamo: -1, noRegrow: -1, noFortified: -1,
		};
	});
	const byId = new Map(bloons.map((b, i) => [b.id, i]));
	for (const b of bloons) {
		b.children = b.childIds.map((id) => byId.get(id)).filter((i) => i !== undefined);
		if (b.grow) b.growTo = byId.get(b.grow.to) ?? -1;
	}
	// variant ids: "RedRegrowCamo" -> "RedRegrow" / "RedCamo"; "CeramicFortified" -> "Ceramic"
	const variant = (b, drop) => {
		const want = { camo: b.isCamo && drop !== "camo", grow: b.isGrow && drop !== "grow", fort: b.isFortified && drop !== "fort" };
		const i = bloons.findIndex((x) => x.base === b.base && !!x.isCamo === want.camo && !!x.isGrow === want.grow && !!x.isFortified === want.fort);
		return i;
	};
	for (const b of bloons) {
		b.noCamo = b.isCamo ? variant(b, "camo") : -1;
		b.noRegrow = b.isGrow ? variant(b, "grow") : -1;
		b.noFortified = b.isFortified ? variant(b, "fort") : -1;
	}
	// BloonModel.GetTotalLeakDamage: leakDamageSet if set, else its own
	// leakDamage plus each child's total; times leakDamageMultiplier, rounded
	const memo = new Map();
	const totalLeak = (i) => {
		if (memo.has(i)) return memo.get(i);
		const b = bloons[i], m = b.model;
		let t = m.leakDamageSet > 0 ? m.leakDamageSet : m.leakDamage;
		if (!(m.leakDamageSet > 0)) for (const c of b.children) t += totalLeak(c);
		const v = roundEven(t * m.leakDamageMultiplier);
		memo.set(i, v);
		return v;
	};
	bloons.forEach((b, i) => (b.totalLeak = totalLeak(i)));
	const files = new Map(), towers = new Map(), upgradeLists = new Map();
	// the game's UpgradeModels by name
	const upgradeByName = new Map();
	for (const u of core.list(core.root("upgrades"))) if (u && u.$ === "UpgradeModel") {
		if (!upgradeByName.has(u._name)) upgradeByName.set(u._name, []);
		upgradeByName.get(u._name).push(u);
	}
	const fileOf = async (base) => {
		const entry = core.r.towerFiles[base];
		if (!entry) throw new Error(`no tower ${base}`);
		let f = files.get(base);
		if (!f) { f = new ModelFile(await pack.json(entry.file)); files.set(base, f); }
		return f;
	};
	// a tower's upgrades by path, from its file: [{ name, cost, xpCost, tier, path, icon, locked, tiers }]
	const listsOf = (f, base) => {
		const paths = [[], [], []];
		for (let p = 0; p < 3; p++) {
			const tiers = [0, 0, 0];
			for (let k = 1; k <= 5; k++) {
				const tm = modelOf(f, tiers.join(""));
				if (!tm) break;
				const next = [...tiers]; next[p] = k;
				const up = f.list(tm.upgrades).find((u) => u.tower === `${base}-${next.join("")}`);
				if (!up) break;
				const u = (upgradeByName.get(up.upgrade) || []).find((x) => x.path === p && x.tier === k - 1) || (upgradeByName.get(up.upgrade) || [])[0];
				paths[p].push({ name: up.upgrade, cost: u?.cost ?? 0, xpCost: u?.xpCost ?? 0, tier: k, path: p, icon: u?.icon ?? null, locked: u?.locked ?? 0, tiers: next.join("") });
				tiers[p] = k;
			}
		}
		return paths;
	};
	// each tower's upgrade names and XP prices by path ([[name, xp], …] x3), kept in this
	// browser: the shop's and the Monkeys screen's "upgrade ready" marks need them for every
	// tower, without every tower's file (half a MB each) loaded
	const UPL = "btd6-uplists";
	let upl = null;
	const uplAll = () => { if (!upl) { try { upl = JSON.parse(localStorage.getItem(UPL) || "{}") || {}; } catch { upl = {}; } } return upl; };
	const uplKeep = (base, paths) => {
		const L = uplAll(), v = paths.map((p) => p.map((u) => [u.name, u.xpCost]));
		if (JSON.stringify(L[base]) === JSON.stringify(v)) return;
		L[base] = v;
		try { localStorage.setItem(UPL, JSON.stringify(L)); } catch {}
	};
	const powers = new Map();
	let powersFile = null, geraldo = null;
	const modelOf = (f, tiers) => f.r.towers.map((i) => f.o[i]).find((t) => (f.get(t.tiers) || [0, 0, 0]).join("") === tiers);
	return {
		core, bloons, byId, towerFiles: core.r.towerFiles,
		// the shop's towers in order (ShopTowerDetailsModel): [{ id, index, max: [5, 5, 5] }]
		towerSet: core.list(core.root("towerSet")).map((t) => ({ id: t.towerId, index: t.towerIndex, max: [t.pathOneMax, t.pathTwoMax, t.pathThreeMax] })),
		heroSet: core.list(core.root("heroSet")).map((t) => ({ id: t.towerId, index: t.towerIndex })),
		// an upgrade's XP price by name (0: open from the start, as tier 1s are)
		upgradeXp(name) { return (upgradeByName.get(name) || [])[0]?.xpCost ?? Infinity; },
		// whether the game has a TowerModel for these tiers (the crosspath rule: "520" yes, "530" no)
		hasTiers(base, tiers) { return !!core.r.towerFiles[base]?.tiers.includes(tiers); },
		// a tower's Paragon (UpgradeModel "<base> Paragon", its TowerModel at tiers "600"), or null
		paragon(base) {
			const u = this.hasTiers(base, "600") && (upgradeByName.get(`${base} Paragon`) || [])[0];
			return u ? { name: u._name, cost: u.cost, xpCost: u.xpCost, icon: u.icon ?? null, tier: 6, path: -1, tiers: "600", paragon: true, confirm: u.confirmation || "Paragon" } : null;
		},
		// GameModel.freeplayGroups (FreeplayBloonGroupModel): the groups rounds past the round set
		// are made from (FreeplayRoundManager): [{ bounds: [[lo, hi]…], bloon, start, end, count }]
		freeplayGroups: core.list(core.root("freeplayGroups")).map((g) => {
			const b = core.get(g.group) || {};
			return { bounds: core.list(g.bounds).map((x) => [x.lowerBounds, x.upperBounds]), bloon: b.bloon, start: b.start, end: b.end, count: b.count, score: g.score || 0 };
		}),
		// ParagonDegreeDataModel, with the power each degree takes (degrees[0] = 0)
		paragonDegree: (() => { const d = core.root("paragonDegreeDataModel"); return d ? { ...d, degrees: core.get(d.powerDegreeRequirements) || [0] } : null; })(),
		// a tower's compiled model for its tiers ("000", "320"…)
		async tower(base, tiers = "000") {
			const key = base + "-" + tiers;
			if (towers.has(key)) return towers.get(key);
			const f = await fileOf(base);
			// (the file's root list holds object indexes, not refs)
			const tm = modelOf(f, tiers);
			if (!tm) throw new Error(`no tower ${key}`);
			const t = compileTower(f, tm, pack);
			// it and its sub-towers (sentries, the phoenix…)
			const all = [t];
			for (let i = 0; i < all.length; i++) all.push(...all[i].subTowers);
			await Promise.all(all.flatMap((d) => d.graphs).map((g) => pack.graph(g)));
			// a projectile shown as one sprite (the dart…): that sprite and its node's turn
			for (const d of all) for (const p of d.projectiles) projSprites(p, pack);
			towers.set(key, t);
			return t;
		},
		// a sub-tower by its id ("Sentry", "DarkPhoenix"…): the first TowerModel in its file
		async subTower(base) { return this.tower(base, (core.r.towerFiles[base]?.tiers || ["000"])[0]); },
		// a hero: its 20 levels' compiled models and the XP each next level takes
		// (Hero.CheckForLevelUp: the next level's UpgradeModel.xpCost)
		async hero(base) {
			const entry = core.r.towerFiles[base], f = await fileOf(base);
			const levels = [], xp = [];
			for (const tiers of entry.tiers) levels.push(await this.tower(base, tiers));
			for (let i = 0; i + 1 < entry.tiers.length; i++) {
				const up = f.list(modelOf(f, entry.tiers[i]).upgrades)[0];
				const u = up && (upgradeByName.get(up.upgrade) || [])[0];
				xp.push(u ? u.xpCost : Infinity);
			}
			return { base, levels, xp, xpScale: levels[0].extra.hero?.xpScale ?? 1, costPerXp: levels[0].extra.hero?.costPerXp ?? 1 };
		},
		// the three paths' upgrades, each [{ name, cost, xpCost, tier (1-5), path (0-2), icon, locked }]:
		// followed from the tier-0 model through each path's UpgradePathModels
		async upgrades(base) {
			if (upgradeLists.has(base)) return upgradeLists.get(base);
			const paths = listsOf(await fileOf(base), base);
			upgradeLists.set(base, paths);
			uplKeep(base, paths);
			return paths;
		},
		// [[name, xp], …] x3 from this browser's lists (null till the tower's are known, or
		// when they aren't this pack's)
		upgradeXpPaths(base) {
			const p = uplAll()[base];
			return Array.isArray(p) && p.length === 3 && p.every((path) => path.every(([n]) => upgradeByName.has(n))) ? p : null;
		},
		// (the same, worked out from the tower's file when this browser has none; the file isn't kept)
		async upgradeXpPathsLoad(base) {
			const have = this.upgradeXpPaths(base);
			if (have || !core.r.towerFiles[base]) return have;
			if (upgradeLists.has(base) || files.has(base)) await this.upgrades(base);
			else uplKeep(base, listsOf(new ModelFile(await pack.json(core.r.towerFiles[base].file)), base));
			return this.upgradeXpPaths(base);
		},
		// a power (model/powers.json) by id: { kind: "instant" | "track" | "tower",
		// tower (its compiled TowerModel; for a track item or the Cash Drop's crate
		// one holding just that projectile), proj, beh (the power's own behaviour
		// model) }
		async power(id) {
			if (powers.has(id)) return powers.get(id);
			powersFile ||= new ModelFile(await pack.json("model/powers.json"));
			const f = powersFile, pm = f.r.powers.map((i) => f.o[i]).find((p) => p._name === id);
			if (!pm) throw new Error(`no power ${id}`);
			const beh = f.list(pm.behaviors), main = beh.find((b) => !/^Create(Effect|Sound)OnPowerModel$/.test(b.$)) || null;
			const tm = f.get(pm.tower);
			let out;
			if (tm) out = { kind: "tower", tower: compileTower(f, tm, pack), proj: null, beh: main };
			else if (main?.projectileModel) {
				const tower = compileTower(f, { baseId: id, _name: id, powerProjectile: main.projectileModel }, pack);
				// (CashDrop.Activate: its crate where the player drops it, anywhere on the map)
				out = { kind: main.$ === "CashDropModel" ? "drop" : "track", tower, proj: tower.powerProj, beh: main };
			} else out = { kind: "instant", tower: null, proj: null, beh: main };
			if (out.tower) {
				await Promise.all(out.tower.graphs.map((g) => pack.graph(g)));
				for (const p of out.tower.projectiles) projSprites(p, pack);
			}
			powers.set(id, out);
			return out;
		},
		// a TowerModel by its name ("ShootyTurretTowerV2"): its file's by baseId (the name less
		// Tower and V2 / V3), the tiers whose model has that name
		async towerNamed(name) {
			const base = name.replace(/V\d+$/, "").replace(/Tower$/, "");
			const e = core.r.towerFiles[base] || core.r.towerFiles[name];
			if (!e) return null;
			for (const tiers of e.tiers) { const d = await this.tower(core.r.towerFiles[base] ? base : name, tiers); if (d.name === name) return d; }
			return this.tower(core.r.towerFiles[base] ? base : name, e.tiers[0]);
		},
		// Geraldo's shop (GameModel.geraldoItemModels), in its order: { id, locs, cost, start, max,
		// every (rounds to restock), add, level (unlocked at), tower (its TowerModel name, and
		// ups: [{ level, tower }]), onlyIfNone, block (no buying while that tower is out), banned
		// (modes), between, rangeCircle, icon (+ swaps at iconLevels), kind ("tower", "track",
		// "target", "ground", "instant"), beh (its behaviour model), proj ([{ level, proj }] for a
		// track item), tdef (a compiled holder of those projectiles), effect }
		async geraldoItems() {
			if (geraldo) return geraldo;
			const out = [];
			for (const g of core.list(core.root("geraldoItemModels"))) {
				const beh = core.list(g.behaviorModels), main = beh.find((b) => !/^(CreateSoundOn|CreateEffectOn)GeraldoItemModel$/.test(b.$) && b.$ !== "GeraldoUpgradeTowerModel") || null;
				const it = {
					id: g._name, locs: g.locsId, cost: g.cost, start: g.startingQuantity, max: g.maxQuantity, every: g.roundsToReplenish, add: g.amountToReplenish, level: g.levelUnlockedAt,
					tower: g.towerId || null, ups: beh.filter((b) => b.$ === "GeraldoUpgradeTowerModel").map((b) => ({ level: b.level, tower: b.towerId })).sort((a, b) => a.level - b.level),
					onlyIfNone: !!g.onlyReplenishIfNonePlaced, block: g.blockPurchaseIfTowerPlaced || "", banned: core.get(g.bannedForModesList) || [], between: g.canBeActivatedBetweenRounds !== false,
					maxBuys: g.maxPurchases || 0, rangeCircle: !!g.showGeraldoRangeCircle, icon: g.defaultIcon || null, icons: core.get(g.defaultIconSwaps) || [], iconLevels: core.get(g.iconSwapLevels) || [],
					beh: main, kind: g.towerId ? "tower" : !main ? "instant" : main.$ === "GeraldoCreateProjectileModel" ? "track" : main.$ === "PetRabbitBehaviorModel" ? "ground" : main.$ === "RejuvPotionBehaviorModel" ? "instant" : "target",
					effect: beh.find((b) => b.$ === "CreateEffectOnGeraldoItemModel")?.effectId || null,
					proj: null, tdef: null,
				};
				// (a track item's projectiles, each in a holder the sim registers)
				if (it.kind === "track") {
					const refs = [main.projectileModel, ...(core.get(main.projectileModelUpgrades) || [])], at = [0, ...(core.get(main.projectileModelUpgradeAtLevels) || [])];
					it.proj = refs.map((ref, i) => {
						const tower = compileTower(core, { baseId: "Geraldo" + it.id, _name: it.id + i, powerProjectile: ref }, pack);
						return { level: at[i] ?? 0, proj: tower.powerProj, tower };
					});
					for (const p of it.proj) { await Promise.all(p.tower.graphs.map((x) => pack.graph(x))); for (const q of p.tower.projectiles) projSprites(q, pack); }
				}
				out.push(it);
			}
			return (geraldo = out);
		},
	};
}

// a projectile shown as one sprite (the dart…): that sprite and its node's
// turn; one by pierce left when it has them (SetSpriteFromPierce)
function projSprites(p, pack) {
	p.sprite = p.graph === null ? null : spriteOf(pack.loaded.get(p.graph));
	if (!p.pierceGraphs?.length) return;
	p.pierceSprites = p.pierceGraphs.map((g) => (g === null ? null : spriteOf(pack.loaded.get(g))));
	if (p.pierceSprites.some((s) => !s)) p.pierceSprites = null;
	else p.sprite ||= p.pierceSprites[p.pierceSprites.length - 1];
}

// a graph that is one SpriteRenderer below empty transforms (a particle
// system besides it left out; one with a TrailRenderer is drawn as a graph,
// trail and all): { sprite, rot (degrees about the sprite's z), scale } for
// the instanced batch
function spriteOf(g) {
	if (!g) return null;
	const srs = g.nodes.filter((n) => n.sr && n.sr.on && n.sr.sprite !== null && !n.off);
	if (srs.length !== 1 || g.nodes.some((n) => (n.mr && n.mr.on) || (n.skin && n.skin.on) || (n.trail && n.trail.on && !n.off))) return null;
	let n = srs[0], rot = 0, sx = 1, sy = 1;
	for (let i = g.nodes.indexOf(n); i >= 0; i = g.nodes[i].parent) {
		const t = g.nodes[i].t; // pos3 rot4 scale3
		rot += (2 * Math.atan2(t[5], t[6]) * 180) / Math.PI;
		sx *= t[7]; sy *= t[8];
	}
	return { sprite: n.sr.sprite, rot, sx, sy, color: n.sr.color };
}

// Types that only show or sound something (the display/sound pass), or that
// change nothing the sim does
const DISPLAY_ONLY = new Set([
	"DisplayModel", "AlternateAnimationModel", "CycleAnimationModel", "CanBuffIndicatorModel", "ShowTextOnHitModel", "SetSpriteFromPierceModel",
	"FadeProjectileModel", "LinkDisplayScaleToTowerRangeModel", "ShowCashIconInsteadModel", "CreateLightningEffectModel", "AlternatingEjectEffectModel",
	"ZeroRotationModel", "ScaleProjectileModel", "HeightOffsetProjectileModel", "ThrowMarkerOffsetModel", "EjectEffectModel", "PlayAnimationIndexModel",
	"AddSoundToShopMenuModel", "CreateTextEffectModel", "FlipFollowPathModel", "BuffIndicatorModel", "TowerBehaviorBuffModel", "SpinModel",
	// (projectiles go through the map's line-of-sight blockers here: no rebound off them, no
	// CreateProjectileOnBlockerCollide burst)
	"ProjectileBlockerCollisionReboundModel", "CreateProjectileOnBlockerCollideModel", "ExpireProjectileAtScreenEdgeModel", "KeepInBoundsModel", "DisplayRotationModel", "DontDestroyOnContinueModel",
	"CircleFootprintModel", "RectangleFootprintModel", "IgnoreTowersBlockerModel", "OverrideCamoDetectionModel", "RotateToTargetAttackOffsetModel",
	"DamageModifierWrapper", "CreateRopeEffectModel", "AnimationChangeModel", "SwitchDisplayModel", "OrbitModel", "SetTriggerOnAirUnitFireModel",
	"FootprintModel", "CheckAirUnitOverTrackModel", "UsePresetTargetModel", "TargetSupplierSupportModel", "PrioritiseRotationModel",
	"HidePlacementAreasModel", "TowerExpireOnParentUpgradedModel", "CreateEffectAfterTimeModel", "SetBlendStateModel", "SavedSubTowerModel",
	"FreezeNearbyWaterModel", "SyncTargetPriorityWithSubTowersModel", "TowerRadiusModel", "ChipMapBasedObjectModel", "AnimateAirUnitOnFireModel",
	"EjectEffectWithOffsetsModel", "ProjectileZeroRotationModel", "DrawSubtowerRangeCircleModel", "BuffIconPerTowerInRangeModel", "JungleVineEffectModel",
	"LineEffectModel", "EjectAnimationModel", "RateBasedAnimationOffsetModel", "KeepTowerZAtTerrainHeightModel", "SubmergeEffectModel",
	"CreateEffectProjectileAfterTimeModel", "RotateToDefaultPositionTowerModel", "LoadAlchemistBrewInfoModel", "WeaponRateAnimationSpeedModel",
	"SwitchTargetSupplierOnUpgradeModel", "DartlingMaintainLastPosModel", "EmissionCamoIfTargetIsCamoModel", "DruidVengeanceEffectModel",
	"BeastHandlerUpgradeLockModel", "PickupModel", "UseAttackRotationModel", "EmissionRotationOffDisplayOnEmitModel",
]);
// Types the sim leaves out on purpose: the game modes they're for aren't in
// (Apopalypse, boss events), they only matter against bosses, they're the
// player's settings, or they only tidy up (see docs/BTD6_REBUILD.md)
const LEFT_OUT = new Set([
	"EndOfRoundClearBypassModel", "ExpireProjectileOnBossSpawnedModel", "CantBeReflectedModel", "RemoveMutatorOnUpgradeModel",
	"FilterOutOffscreenModel", "IgnoreThrowMarkerModel", "FilterOveridingMutatedTargetModel", "FilterBadImmunityModel", "AcidPoolEmissionModel", "AcidPoolModel",
]);
const displayOnly = (t) => DISPLAY_ONLY.has(t) || LEFT_OUT.has(t) ||/^(CreateSoundOn|CreateEffectOn|CreateEffectWhile|CreateEffectFrom|CreateLightningEffect|PlaySound|ShowBuff|Display|Animation|ProjectileDisplay|AddSound)/.test(t);

// The bloon filters on an attack or a projectile, as one record the sim
// checks (FilterInvisible: camo; FilterMoab; FilterWithTag/FilterOutTag;
// FilterOutBloon; FilterBloonIfDamageType; FilterFrozenBloons; FilterGlueLevel;
// FilterAllExceptTarget; FilterMutatedTarget; FilterOfftrack; FilterWithChance)
function bloonFilter(f, list, unsupported) {
	const r = { ifNoTarget: null, fov: null, camo: true, moab: 0, tagsIn: null, tagsOut: null, tagF: null, tagsOutOff: null, ids: null, cantHit: 0, notFrozen: false, glue: 0, onlyTarget: false, mutated: null, mutatedInverse: false, chance: 1, none: false };
	for (const x of f.list(list)) {
		switch (x.$) {
			// FilterInvisibleSubIntel: camo stays hidden unless the sub has intel (not in)
			case "FilterInvisibleModel": case "FilterInvisibleSubIntelModel": if (x.isActive) r.camo = false; break;
			case "FilterAllModel": r.none = true; break;
			case "FilterOnlyCamoInModel": (r.tagsIn ||= []).push("Camo"); break;
			case "FilterMoabModel": r.moab = x.flip ? -1 : 1; break; // 1: only non-MOAB; -1: only MOABs
			// FilterWithTag(s).FilterBloon: "has" = the bloon has one of the tags (FilterWithTag's flags
			// instead: a MOAB / camo / fortified / regrow bloon); inclusive false lets only those
			// through, inclusive true only the rest (Camo Trap: camo only; Psi: no ceramics or MOABs)
			case "FilterWithTagModel": (r.tagF ||= []).push({ tags: [x.tag], only: !x.inclusive, moab: !!x.moabTag, camo: !!x.camoTag, fort: !!x.fortifiedTag, grow: !!x.growTag }); break;
			case "FilterWithTagsModel": (r.tagF ||= []).push({ tags: f.get(x.tags) || [], only: !x.inclusive, moab: false, camo: false, fort: false, grow: false }); break;
			// disableWhenSupportMutatorIDs: gone on a tower with one of those supports (SupportRemoveFilterOutTag: MIB)
			case "FilterOutTagModel": { const off = f.get(x.disableWhenSupportMutatorIDs); if (Array.isArray(off) && off.length) (r.tagsOutOff ||= []).push({ tag: x.tag, ids: off }); else (r.tagsOut ||= []).push(x.tag); break; }
			case "FilterOutBloonModel": (r.ids ||= []).push(x.bloonId); break;
			case "FilterBloonIfDamageTypeModel": r.cantHit |= x.ifCantHitBloonProperties; break;
			case "FilterFrozenBloonsModel": r.notFrozen = true; break;
			case "FilterGlueLevelModel": r.glue = x.glueLevel; break;
			case "FilterAllExceptTargetModel": r.onlyTarget = true; break;
			// FilterIfAttackHasTarget.FilterBloon: only while the named attack has no target
			case "FilterIfAttackHasTargetModel": r.ifNoTarget = x.attackName; break;
			// FilterTargetAngle: only bloons within fieldOfView of the tower's heading + offset (or the offset alone)
			case "FilterTargetAngleModel": r.fov = { fov: x.fieldOfView, offset: x.baseTowerRotationOffset || 0, fixed: !!x.ignoreTowerRotation }; break;
			case "FilterMutatedTargetModel": r.mutated = f.get(x.mutationIds) || [x.mutationId]; r.mutatedInverse = x.inverse; break;
			case "FilterWithChanceModel": r.chance = x.filterChance; break;
			case "FilterOveridingMutatedTargetModel": case "FilterOutOffscreenModel": case "FilterBadImmunityModel": break; // left out (see LEFT_OUT)
			case "FilterOfftrackModel": case "FilterInSetModel": case "FilterInBaseTowerIdModel": case "FilterTowerByPlaceableAreaModel": break;
			default: unsupported?.add(x.$);
		}
	}
	return r;
}

// a tower-level support: which towers it reaches (FilterInSetModel / FilterInBaseTowerIdModel)
function towerFilter(f, list) {
	const r = { sets: null, bases: null, paragon: false };
	for (const x of f.list(list)) {
		if (x.$ === "FilterInSetModel") r.sets = f.get(x.towerSets) || [x.towerSet];
		else if (x.$ === "FilterInBaseTowerIdModel") r.bases = f.get(x.baseIds) || [];
		else if (x.$ === "FilterParagonModel") r.paragon = true;
	}
	return r;
}

// An emission model -> the record Sim.emit reads
function emissionOf(f, em, unsupported, F) {
	em = f.get(em);
	if (!em) return { k: "single" };
	const r = emissionKind(f, em, unsupported, F);
	// Emission behaviours that set the projectiles' heading: off the tower's (or
	// air unit's, display's) rotation + offset; off the parent projectile's
	// (startingOffset + i x angleInBetween); off the bloon's; zero
	r.rot = null;
	for (const b of f.list(em.behaviors)) {
		switch (b.$) {
			case "EmissionRotationOffTowerDirectionModel": case "EmissionArcRotationOffTowerDirectionModel": case "EmissionRotationOffDisplayModel":
			case "EmissionArcRotationOffDisplayDirectionModel": case "EmissionRotationOffDisplayOnEmitModel":
				r.rot = { k: "tower", offset: b.offsetRotation || 0 }; break;
			case "EmissionRotationOffProjectileDirectionModel": r.rot = { k: "proj", start: b.startingOffset || 0, step: b.angleInBetween || 0, centre: b.alwaysCentre }; break;
			case "EmissionRotationOffBloonDirectionModel": r.rot = { k: "bloon" }; break;
			case "EmissionRotationZeroModel": r.rot = { k: "zero" }; break;
			default: if (!displayOnly(b.$)) unsupported.add(em.$ + " behaviour " + b.$);
		}
	}
	return r;
}
function emissionKind(f, em, unsupported, F) {
	switch (em.$) {
		// RandomTargetSpread: one at a random point within `spread` of the target
		case "RandomTargetSpreadModel": return { k: "spread", spread: em.spread };
		case "SingleEmissionModel": return { k: "single" };
		// GrappleEmission (MOAB Takedown): one hook a target
		case "GrappleEmissionModel": return { k: "single" };
		// WererabbitEmission: its blast where the bloon it leapt at is
		case "WererabbitEmissionModel": return { k: "spread", spread: 0 };
		case "SingleEmmisionTowardsTargetModel": return { k: "towards", offset: em.offset || 0 };
		case "SingleEmissionAtTowerModel": return { k: "atTower" };
		case "InstantDamageEmissionModel": return { k: "instant" };
		// ArcEmissionModel.set_Count: the slice and where the fan starts
		case "ArcEmissionModel": case "RandomArcEmissionModel": {
			const n = em.Count, slice = n === 1 ? 0 : F(em.angle / (Math.abs(em.angle - 360) > 0.01 ? n - 1 : n));
			return {
				k: "arc", count: n, slice: Number.isFinite(slice) ? slice : 0, start: n === 1 ? 0 : F(em.angle * 0.5), offset: em.offset || 0,
				useProjectileRotation: em.useProjectileRotation, air: !!em.useAirUnitRotation, random: em.$ === "RandomArcEmissionModel" ? em.randomAngle || 0 : 0, startOffset: em.startOffset || 0,
			};
		}
		// RandomEmission: count projectiles in a cone of `angle` round the aim, speed x 0.85-1.15…
		case "RandomEmissionModel": return { k: "random", count: em.count, angle: em.angle, startOffset: em.startOffset || 0, speedMin: em.useSpeedMultiplier ? em.speedMultiplierMin : 1, speedMax: em.useSpeedMultiplier ? em.speedMultiplierMax : 1, ejectRandom: em.ejectPointRandomness || 0 };
		// EmissionWithOffsets: from the throw markers (turned with the tower)
		case "EmissionWithOffsetsModel": return { k: "offsets", markers: f.list(em.throwMarkerOffsetModels).map((m) => [m.ejectX, m.ejectY, m.rotation || 0]), count: em.projectileCount, withTower: em.rotateProjectileWithTower, cone: em.randomRotationCone || 0, spread: em.spreadProjectilesAcrossMarkers };
		// ParallelEmission: count side by side across spreadLength
		case "ParallelEmissionModel": return { k: "parallel", count: em.count, spread: em.spreadLength, offsetStart: em.offsetStart || 0, yOffset: em.yOffset || 0 };
		case "EmissionOverTimeModel": return { k: "arc", count: em.count || 1, slice: 0, start: 0, offset: 0, random: 0, startOffset: 0, overTime: em.timeBetween };
		// SendToBank.Emit: no banana; (bonusMultiplier + 1) x maximum goes into the tower's Bank
		case "SendToBankModel": return { k: "bank" };
		// LineProjectileEmission.Emit: from the tower (or the eject point; or the target, emitFromTargetLength
		// long), toward the target (or the tower's heading), 400 long or to the target (easing there
		// lengthPerFrame a frame: useLengthSpeed); the bloons on the line, nearest first, then the end projectile
		case "LineProjectileEmissionModel": return {
			k: "line", towerPos: !em.dontUseTowerPosition, towerRot: !!em.useTowerRotation, toTarget: !!em.useTargetAsEndPoint, perFrame: em.useLengthSpeed ? em.lengthPerFrame : 0,
			fromTarget: em.emitFromTarget ? em.emitFromTargetLength : 0, shares: !!em.endProjectileSharesPierce, endRef: em.projectileAtEndModel || null, endEm: em.emissionAtEndModel || null, atEnd: null,
		};
		case "AlternatingArcEmissionModel": return { k: "arc", count: em.count || 1, slice: F((em.spread || 0) / Math.max(1, (em.count || 1) - 1)), start: F((em.spread || 0) / 2), offset: em.offset || 0, random: 0, startOffset: 0 };
		default: unsupported.add(em.$); return { k: "single" };
	}
}

// bloon mutation ids as small numbers (the sim keeps them in typed columns)
const MUT_IDS = new Map();
export function mutIndex(id) { let k = MUT_IDS.get(id); if (k === undefined) MUT_IDS.set(id, (k = MUT_IDS.size + 1)); return k; }
// TowerModel -> { base, tiers, cost, radius, range, areas, graph, attacks, projectiles, supports, abilities, unsupported }
function compileTower(f, tm, pack) {
	const ix = pack.ix, unsupported = new Set(), projectiles = [], graphs = new Set(), subTowers = [];
	// a sub-tower's model (compiled once per model object)
	pack.subMemo ||= new WeakMap();
	const subTower = (st) => {
		if (!pack.subMemo.has(st)) { const d = compileTower(f, st, pack); d.isSubTower = true; pack.subMemo.set(st, d); }
		const d = pack.subMemo.get(st);
		if (!subTowers.includes(d)) subTowers.push(d);
		for (const u of d.unsupported) unsupported.add(u);
		return d;
	};
	const graphOf = (guid) => { const g = guid ? ix.displays[guid] ?? null : null; if (g !== null) graphs.add(g); return g; };
	// an effect the draw side shows (EffectModel, or the behaviour's own assetId and
	// lifespan): { graph, scale, life (s, at most 6), rotate }; its graph loads when first shown
	const effectOf = (b) => {
		const e = f.get(b.effectModel), guid = e?.assetId || b.assetId, g = guid ? ix.displays[guid] ?? null : null;
		if (g === null) return null;
		const l = b.lifespan > 0 ? b.lifespan : e?.lifespan > 0 ? e.lifespan : 2;
		return { graph: g, scale: e?.scale || 1, life: Math.min(l, 6), rotate: !!(b.rotateToWeapon || b.randomRotation) };
	};
	// a DisplayModel beside the tower's own (an attack's turret or gun, an ability's part, a
	// base or glow): its graph, offset (x, y, height) and scale
	const dispOf = (b, g) => { const o = f.get(b.positionOffset) || {}; return { graph: g, off: [o.x || 0, o.y || 0, o.z || 0], scale: b.scale || 1 }; };
	// Model numbers are floats; the game's per-frame values are float products
	const F = Math.fround, perFrame = (v) => F(v * F(1 / 60));
	const frames = (s) => Math.round(s * 60);
	// the projectile models linked to the tower's range (LinkProjectileRadiusToTowerRange)
	const linked = new Map();
	for (const b of f.list(tm.behaviors)) if (b.$ === "LinkProjectileRadiusToTowerRangeModel") {
		const pm = f.get(b.projectileModel);
		if (pm) linked.set(pm.id + "|" + pm._name, { base: b.baseTowerRange, offset: b.projectileRadiusOffset });
	}
	const seen = new Map();
	const projectile = (pmRef) => {
		const pm = f.get(pmRef);
		if (seen.has(pm)) return seen.get(pm);
		const p = {
			name: pm._name, pid: pm.id, pierce: pm.pierce, maxPierce: pm.maxPierce, radius: pm.radius, ignoreExhaustion: pm.ignorePierceExhaustion,
			graph: graphOf(pm.display), sprite: null, filter: bloonFilter(f, pm.filters, unsupported), camo: true,
			damage: null, travel: null, follow: null, arrive: null, instant: null, track: null, retarget: null, clear: 0, refresh: 0, spin: 0, life: 0x7fffffff,
			lifeRounds: -1, modifiers: pm.hasDamageModifiers ? [] : null, stateMods: null, extraPierce: null, link: linked.get(pm.id + "|" + pm._name) || null,
			// Projectile.CollideBloon runs these in order on each bloon it hits
			onHit: [], onExpire: [], onExhaust: [], exhaustPierce: null, interval: null, cash: null, cashMods: null, emitOnDamage: null, crit: null,
			noCollide: pm.canCollideWithBloons === false, rebound: null, rangeLife: null, withTower: false, brew: null,
		};
		seen.set(pm, p);
		// SetSpriteFromPierce: a display per pierce left, the first for 1 (filled to sprites on load)
		const ssp = f.list(pm.behaviors).find((b) => b.$ === "SetSpriteFromPierceModel");
		if (ssp) p.pierceGraphs = (f.get(ssp.sprites) || []).map((g) => graphOf(g));
		const life = (fr) => (p.life = Math.min(p.life, fr));
		p.id = projectiles.length;
		projectiles.push(p);
		for (const b of f.list(pm.behaviors)) {
			const n0 = p.onHit.length;
			switch (b.$) {
				case "DamageModel": p.damage = { amount: b.damage, max: b.maxDamage, distribute: b.distributeToChildren, immune: b.immuneBloonProperties, pop: b.createPopEffect, ignoreMult: b.ignoreDamageMultipliers, keepOnImmune: b.ignoreImmunityDestroy }; p.onHit.push({ k: "damage" }); break;
				// TravelStraitModel.set_Lifespan: (int)(lifespan * 60 + 0.5)
				case "TravelStraitModel": p.travel = { speed: perFrame(b.speed) }; life(Math.trunc(F(b.lifespan * 60) + 0.5)); break;
				// TravelCurvy: a TravelStrait that swings maxTurnAngle either side of its first heading,
				// turnRatePerFrame a frame, for its lifespan
				// LinearTravel.Process (the grapple hook): straight at its target at speed; within a
				// step of it (less its radius) it snaps onto it and (forceCollisionOnSnap) hits it
				// once; gone when the target is (unless dontDestroyOnTargetLoss)
				case "LinearTravelModel": p.linear = { speed: perFrame(b.speed), snap: !!b.forceCollisionOnSnap, keep: !!b.dontDestroyOnTargetLoss }; life(Math.min(1e7, Math.trunc(F(b.lifespan * 60) + 0.5))); break;
				// TravelTowardsEmitTower.Process: back to where it was emitted at speed (delayedActivation:
				// once it has hit), carrying the grappled MOAB with it
				case "TravelTowardsEmitTowerModel": p.toTower = { speed: perFrame(b.speed), delayed: !!b.delayedActivation, frames: frames(b.lifespan) }; break;
				case "TravelCurvyModel": p.travel = { speed: perFrame(b.speed) }; life(Math.trunc(F(b.lifespan * 60) + 0.5)); p.curvy = { max: b.maxTurnAngle, step: b.turnRatePerFrame || b.turnRate / 60, frames: Math.trunc(F(b.lifespan * 60) + 0.5) }; break;
				// AgeModel.set_Lifespan: Math.Round(lifespan * 60); rounds: gone after that many round ends
				// AgeRandom: a random lifespan between minLifespan and maxLifespan seconds
				case "AgeRandomModel": p.ageRandom = { min: frames(b.minLifespan), max: frames(b.maxLifespan) }; p.lifeRounds = b.rounds; p.roundTime = b.useRoundTime; break;
				case "AgeModel": if (b.lifespan > 0) life(roundEven(F(b.lifespan * 60))); p.lifeRounds = b.rounds; p.roundTime = b.useRoundTime; break;
				// FollowPath: the model's points with x mirrored, walked speedFrames a frame,
				// turned by the throw's rotation (FlipFollowPath's flip is a tower toggle, off)
				case "FollowPathModel": p.follow = { points: f.list(b.path).map((v) => [-v.x, v.y]), speed: perFrame(b.speed), destroyAtEnd: b.destroyAtEndOfPath }; break;
				// Rotate: the display turns rotationFrames a frame
				case "RotateModel": p.spin = perFrame(b.angle); break;
				// ArriveAtTarget: from where it was thrown to the target point in timeToTake,
				// its distance fraction read off the curve
				case "ArriveAtTargetModel": {
					const s = f.get(b.curveSamples) || [];
					p.arrive = { frames: b.timeToTake > 0 ? Math.max(1, frames(b.timeToTake)) : 0, curve: s.length ? Float32Array.from(s) : null, expire: b.expireOnArrival, stop: b.stopOnTargetReached, noCollideMoving: b.filterCollisionWhileMoving, altSpeed: b.altSpeed > 0 ? perFrame(b.altSpeed) : 0 };
					break;
				}
				case "InstantModel": p.instant = { dontFollow: b.dontFollowTarget, destroyIfInvalid: b.destroyIfInvalid }; break;
				// TrackTarget: turns towards its target (turnRate degrees a second)
				case "TrackTargetModel": case "TrackTargetWithinTimeModel": case "AdoraTrackTargetModel":
					p.track = { turn: perFrame(b.turnRate || 360), distance: b.distance || 9999, trackNew: b.trackNewTargets !== false, constant: !!b.constantlyAquireNewTarget, ignoreSeek: b.ignoreSeekAngle !== false, maxSeek: b.maxSeekAngle || 360 };
					break;
				// RetargetOnContact: after a hit, flies at a new bloon within distance
				case "RetargetOnContactModel": p.retarget = { distance: b.distance, min: b.minDistance || 0, delay: frames(b.delay || 0), max: b.maxBounces, expireIfNone: b.expireIfNoTargetFound, mode: f.get(b.targetType)?.id || "Close" }; break;
				// ClearHitBloons: forgets what it hit every interval
				case "ClearHitBloonsModel": p.clear = Math.max(1, frames(b.interval)); break;
				// RefreshPierce: its pierce comes back every interval
				case "RefreshPierceModel": p.refresh = Math.max(1, frames(b.interval)); break;
				case "CreateProjectileOnContactModel": {
					p.onHit.push({ k: "contact", projectile: projectile(b.projectile), emission: emissionOf(f, b.emission, unsupported, F), atBloon: !b.dontCreateAtBloon, passOn: b.passOnCollidedWith, chance: b.useChance ? b.chance : 1 });
					break;
				}
				case "CreateProjectileOnExpireModel": p.onExpire.push({ projectile: projectile(b.projectile), emission: emissionOf(f, b.emission, unsupported, F), useRotation: b.useRotation }); break;
				// CreateProjectileOnExhaustFraction: when its pierce is down to `fraction` or its
				// life to `durationfraction` (1: at the end)
				case "CreateProjectileOnExhaustFractionModel": p.onExhaust.push({ projectile: projectile(b.projectile), emission: emissionOf(f, b.emission, unsupported, F), fraction: b.fraction, duration: b.durationfraction, passOn: b.passOnCollidedWith }); break;
				// CreateProjectileOnExhaustPierce: one every pierceInterval of pierce used
				case "CreateProjectileOnExhaustPierceModel": p.exhaustPierce = { projectile: projectile(b.projectile), emission: emissionOf(f, b.emission, unsupported, F), every: b.pierceInterval || 1, count: b.count, minFrames: b.minimumTimeDifferenceInFrames || 0, destroy: b.destroyProjectile }; break;
				case "CreateProjectileOnIntervalModel": p.interval = { projectile: projectile(b.projectile), emission: emissionOf(f, b.emission, unsupported, F), frames: Math.max(1, frames(b.intervalFrames ? b.intervalFrames / 60 : b.interval || 1)), onlyIfTarget: !!b.onlyIfHasTarget, range: b.range || 0 }; if (b.intervalFrames) p.interval.frames = Math.max(1, b.intervalFrames); break;
				// EmitOnDamage: shrapnel off the bloon it damages
				case "EmitOnDamageModel": p.emitOnDamage = { projectile: projectile(b.projectile), emission: emissionOf(f, b.emission, unsupported, F) }; break;
				// DamageModifierForTagModel.DoesApplyBonus (any-tag form)
				case "DamageModifierForTagModel": (p.modifiers ||= []).push({ tags: f.get(b.tags) || [b.tag], all: b.mustIncludeAllTags, ignore: b.ignoreTag, mult: b.damageMultiplier, add: b.damageAddative, overMax: b.applyOverMaxDamage }); break;
				// the Alchemist's brews: the potion flies to a tower (no bloon hits) and mutates it.
				// AcidicMixture: its projectiles get projBehaviors' tag bonuses for the check's maxCount shots.
				// BerserkerBrew: + damage, + pierce, rate x (1 - rateUp), range + rangeUp for maxCount shots
				// or lifespan s; no rebrew for rebuffBlockTime s; mutatorsToRemove go (Permanent Brew)
				case "AddAcidicMixtureToProjectileModel": case "AddBerserkerBrewToProjectileModel": {
					const chk = f.list(b.towerBehaviors)[0], acid = b.$ === "AddAcidicMixtureToProjectileModel";
					p.brew = { k: acid ? "acid" : "berserk", id: b.mutationId, shots: chk ? chk.maxCount : b.cap, frames: b.lifespan > 0 ? frames(b.lifespan) : -1, block: b.rebuffBlockTime > 0 ? frames(b.rebuffBlockTime) : 0,
						damage: b.damageUp || 0, pierce: b.pierceUp || 0, rate: b.rateUp || 0, range: b.rangeUp || 0, removes: f.get(b.mutatorsToRemoveList) || [], mods: null };
					if (acid) p.brew.mods = f.list(b.projBehaviors).filter((x) => x.$ === "DamageModifierForTagModel").map((x) => ({ tags: f.get(x.tags) || [x.tag], all: x.mustIncludeAllTags, add: x.damageAddative }));
					p.noCollide = true;
					break;
				}
				// DestroyIfTargetLost: the brew's target is a tower (it flies on to where it was)
				case "DestroyIfTargetLostModel": break;
				// AddTagToBloon (the reactor's "ReactorDamage", 0.28 s): keeps the next pulse off a bloon just hit;
				// each pulse is its own projectile, 0.28 s apart, so it changes nothing here
				case "AddTagToBloonModel": break;
				// DamageModifierForBloonState: bonus on a frozen, glued, stunned… bloon
				case "DamageModifierForBloonStateModel": (p.stateMods ||= []).push({ states: f.get(b.bloonStates) || [b.bloonState], mult: b.damageMultiplier, add: b.damageAdditive, overMax: b.applyOverMaxDamage }); break;
				// CollideExtraPierceReduction: a tagged bloon (or any) takes extra pierce
				case "CollideExtraPierceReductionModel": (p.extraPierce ||= []).push({ tag: b.bloonTag || "", amount: b.extraAmount, destroy: b.destroyProjectileIfPierceNotEnough }); break;
				case "ProjectileFilterModel": { const r = bloonFilter(f, b.filters, unsupported); for (const k in r) if (r[k] !== null && r[k] !== bloonFilter(f, null)[k]) p.filter[k] = r[k]; break; }
				case "DisplayModel": if (p.graph === null) p.graph = graphOf(b.display); break;
				// bloon effects (Bloon.AddMutator): slow / stun, freeze, damage over time, knockback, push back, cleanse
				case "SlowModel": p.onHit.push({ k: "slow", id: b.mutationId, glue: b.glueLevel || 0, mult: b.multiplier, frames: frames(b.lifespan), layers: b.layers, moabs: true, tagMods: null, chance: b.chance > 0 ? b.chance : 1 }); break;
				case "SlowModifierForTagModel": { const s = p.onHit.findLast((h) => h.k === "slow"); if (s) (s.tagMods ||= []).push({ tag: b.tag, mult: b.slowMultiplier, life: b.lifespanOverride > 0 ? frames(b.lifespanOverride) : 0, not: b.makeNotTag, prevent: b.preventMutation }); break; }
				case "SlowMaimMoabModel": p.onHit.push({ k: "slow", id: "Maim", mult: 0, frames: frames(b.moabDuration || 0), layers: 9999, moabs: true, onlyMoabs: true, tagMods: [{ tag: "Bfb", mult: 1, life: frames(b.bfbDuration || 0) }, { tag: "Zomg", mult: 1, life: frames(b.zomgDuration || 0) }, { tag: "Ddt", mult: 1, life: frames(b.ddtDuration || 0) }, { tag: "Bad", mult: 1, life: frames(b.badDuration || 0) }], chance: 1 }); break;
				case "FreezeModel": p.onHit.push({ k: "freeze", id: b.mutationId, frames: frames(b.lifespan), layers: b.layers, moabs: b.canFreezeMoabs, speed: b.speed || 0, damage: f.get(b.damageModel) ? { amount: f.get(b.damageModel).damage, immune: f.get(b.damageModel).immuneBloonProperties, distribute: f.get(b.damageModel).distributeToChildren } : null }); break;
				// AddBehaviorToBloon: damage over time; EmitOnPop / EmitOnDestroy (Ice Shards, Relentless
				// Glue, Bloon Liquefier's linger): for lifespan s the bloon throws projectiles when a layer
				// pops (or when it's gone); cascadeMutators: its children keep it
				case "AddBehaviorToBloonModel": {
					for (const x of f.list(b.behaviors)) {
						if (x.$ === "DamageOverTimeModel") p.onHit.push({ k: "dot", id: b.mutationId, mid: mutIndex(b.mutationId), damage: x.damage, interval: Math.max(1, frames(x.interval)), frames: frames(b.lifespan), immune: x.immuneBloonProperties, distribute: x.distributeToChildren, filter: f.get(b.filter) ? bloonFilter(f, [b.filter], unsupported) : null, immediate: x.triggerImmediate, onlyIfDamaged: b.applyOnlyIfDamaged });
						else if (x.$ === "EmitOnPopModel" || x.$ === "EmitOnDestroyModel") p.onHit.push({ k: "popEmit", kind: x.$ === "EmitOnPopModel" ? 1 : 2, cascade: !!b.cascadeMutators, frames: frames(b.lifespan), sub: { projectile: projectile(x.projectile), emission: emissionOf(f, x.emission, unsupported, F) }, filter: f.get(b.filter) ? bloonFilter(f, [b.filter], unsupported) : null });
						else if (!displayOnly(x.$)) unsupported.add("AddBehaviorToBloon:" + x.$);
					}
					break;
				}
				// AddBonusDamagePerHitToBloon (Embrittlement, Super Brittle, Glue Strike): every hit on the bloon + perHit for lifespan s
				case "AddBonusDamagePerHitToBloonModel": p.onHit.push({ k: "brittle", add: b.perHitDamageAddition, frames: frames(b.lifespan) }); break;
				// RemoveDamageTypeModifier: the bloon loses these immunities (17: lead and frozen) for lifespan s
				case "RemoveDamageTypeModifierModel": p.onHit.push({ k: "unprop", mask: b.removeAll ? 255 : b.bloonPropertiesToRemove, frames: frames(b.lifespan) }); break;
				// RemoveMutatorsFromBloon: by key (Glue: the glue; Ice: the freeze) or id (glue dots, brittle)
				case "RemoveMutatorsFromBloonModel": {
					const ids = [...(f.get(b.mutatorIdList) || []), ...(f.get(b.keys) || [])];
					p.onHit.push({ k: "unmutate", glue: ids.some((x) => /Glue/.test(x)), ice: ids.includes("Ice"), brittle: ids.some((x) => /Brittle|Embrilttlement/.test(x)), mids: ids.map(mutIndex) });
					break;
				}
				// FreezeModifierForTags: a tagged bloon's freeze lasts x freezeTimeMultiplier (or can't happen)
				case "FreezeModifierForTagsModel": (p.freezeMods ||= []).push({ tags: f.get(b.tags) || [], mult: b.freezeTimeMultiplier, prevent: b.preventMutation }); break;
				// CreateGreatWhiteEffect (the Beast Handler's sharks): the first bloon it may grab (up to
				// maxGrabBloonName; not a boss) is pulled under, all of it; a MOAB-class one is held
				// for maxMoabGrabTime taking moabDamagePerSecond (at most maxMoabDamagePercentPerSecond of
				// its health a second) while thrashing projectiles go off round it; the shark can't
				// attack again until it lets go and postDragTime has passed (GreatWhiteLimitProjectile)
				case "CreateGreatWhiteEffectModel": p.onHit.push({ k: "greatWhite", max: b.maxGrabBloonName, moabFrames: frames(Math.max(b.maxMoabGrabTime, b.maxMoabGrabTimeMegalodon)), dps: b.moabDamagePerSecond, pct: b.maxMoabDamagePercentPerSecond, post: frames(b.postDragTime), rbe: b.maxPullRbe,
					thrash: f.get(b.thrashingProjectileModel) ? { projectile: projectile(b.thrashingProjectileModel), emission: emissionOf(f, b.emissionModel, unsupported, F) } : null, every: frames(b.thrashingProjectileRate) }); break;
				case "KnockbackModel": p.onHit.push({ k: "knockback", frames: frames(b.lifespan), moab: b.moabMultiplier, heavy: b.heavyMultiplier, light: b.lightMultiplier }); break;
				case "PushBackModel": p.onHit.push({ k: "push", amount: b.pushAmount, tag: b.tag, m: [b.multiplierMOAB, b.multiplierBFB, b.multiplierZOMG, b.multiplierDDT], onlyIfDamaged: b.onlyIfDamaged }); break;
				case "RemoveBloonModifiersModel": p.onHit.push({ k: "cleanse", camo: b.cleanseCamo, regrow: b.cleanseRegen, fortified: b.cleanseFortified, lead: b.cleanseLead, onlyIfDamaged: b.cleanseOnlyIfDamaged }); break;
				// CashModel: a banana (collected at once: auto-collect)
				case "CashModel": p.cash = { min: b.minimum, max: b.maximum, bonus: b.bonusMultiplier }; break;
				// Pickup (a banana, a crate): CollectCashZones pull it in once it is delayFrames old
				case "PickupModel": p.pickup = { delay: b.delayFrames || 0, camo: !!b.isCamoPickup }; break;
				// CreateTextEffectModel (a banana's, a crate's): its CashUp effect and "+$" text where it's picked up
				case "CreateTextEffectModel": p.textFx = effectOf(b); break;
				// ShowTextOnHit (beside a CritMultiplier: Crossbow Master, Robo Monkey, Tech Terror):
				// its CritText where a crit shot hits
				case "ShowTextOnHitModel": p.hitText = effectOf(b); break;
				// MoabTakedown (a grapple): a MOAB-class bloon it hits (not a boss) is pulled to the
				// tower at speed (a second) and, within destroyBloonRadius, taken down whole for its
				// cash x multiplier (+ additive); its IncreaseWorthTextEffect shows the payout
				case "MoabTakedownModel": { const w = f.get(b.increaseWorthTextEffectModel); p.onHit.push({ k: "takedown", speed: perFrame(b.speed), mult: b.multiplier || 1, add: b.additive || 0, radius: b.destroyBloonRadius, text: w ? effectOf(w) : null }); break; }
				// DamageModifierForCashAmount (Merchantman): damage x multiplier (+ additive) while the player has cashThreshold;
				// one per stackId (the highest that applies)
				case "DamageModifierForCashAmountModel": { const c = (p.cashMods ||= []); if (!c.some((x) => x.threshold === b.cashThreshold && x.stack === b.stackId)) c.push({ threshold: b.cashThreshold, mult: b.damageMultiplier, add: b.damageAdditive || 0, stack: b.stackId }); c.sort((x, y) => y.threshold - x.threshold); break; }
				// CritMultiplier: every lower..upper shots a crit for `damage`
				case "CritMultiplierModel": p.crit = { damage: b.damage, lower: b.lower, upper: b.upper }; break;
				// DamageModifierForBloonType: bonus against a bloon (and its variants)
				// DamageModifierWrath.GetDamageAdditive: + (RBE of the bloons out / rbeThreshold) x damage,
				// up to maxDamageBoost (Avatar of Wrath, the Wererabbit)
				case "DamageModifierWrathModel": p.wrath = { per: b.rbeThreshold, damage: b.damage, max: b.maxDamageBoost }; break;
				case "DamageModifierForBloonTypeModel": (p.modifiers ||= []).push({ tags: [], ids: f.get(b.bloonIds) || [b.bloonId], all: false, ignore: false, mult: b.damageMultiplier, add: b.damageAdditive, overMax: false }); break;
				// Wind: a chance to blow a bloon back along the track (MOABs only if affectMoab)
				case "WindModel": p.onHit.push({ k: "wind", min: b.distanceMin, max: b.distanceMax, chance: b.chance, moab: b.affectMoab, tags: (f.get(b.tagFilter) || []).length ? f.get(b.tagFilter) : null, tagIn: b.tagInclusive }); break;
				// MapBorderRebound: bounces off the edges of the map
				case "MapBorderReboundModel": p.rebound = { clear: b.clearCollidedWith }; break;
				// RandomRangeTravelStrait: flies at speed for a random range between min and max
				case "RandomRangeTravelStraitModel": p.travel = { speed: perFrame(b.speed) }; p.rangeLife = { min: b.minRange, max: b.maxRange }; break;
				case "DestroyProjectileIfTowerDestroyedModel": p.withTower = true; break;
				// CreateTower: the projectile becomes a tower where it lands (the sentries)
				case "CreateTowerModel": { const st = f.get(b.tower); if (st) p.createTower = { def: subTower(st), atTarget: b.positionAtTarget }; break; }
				// CollideOnlyWithTarget.FilterCollision: only its target (or the first it meets once that's gone)
				case "CollideOnlyWithTargetModel": p.onlyTarget = { first: !!b.collideWithFirstIfInvalidTarget }; break;
				// Accelerate.Process: the speed changes by acceleration/60/60 a frame up to maxSpeed/60,
				// the turn rate by turnRateChange/60/60 up to maxTurnRate/60
				case "AccelerateModel": p.accel = { acc: F(F(b.acceleration / 60) / 60), max: perFrame(b.maxSpeed), turn: F(F(b.turnRateChange / 60) / 60), maxTurn: perFrame(b.maxTurnRate), decel: !!b.decelerate }; break;
				// TravelStraitSlowdown.Process: slows by slowdownSpeed/60/60 a frame to minSpeed/60, gone at maxDistance
				case "TravelStraitSlowdownModel": p.travel = { speed: perFrame(b.speed) }; life(Math.trunc(F(b.lifespan * 60) + 0.5)); p.slowdown = { dec: F(F(b.slowdownSpeed / 60) / 60), min: perFrame(b.minSpeed), max: b.maxDistance }; break;
				// FallToGround: only its height changes (it lands in timeToTake; expireOnContact: gone then)
				case "FallToGroundModel": if (b.expireOnContact) life(frames(b.timeToTake)); break;
				// Lightning.Process: jumps to up to splits bloons within splitRange (one it goes to, a copy
				// to each other), hitting each, every delay; gone when there's none
				case "LightningModel": p.lightning = { splits: Math.max(1, b.splits), range: b.splitRange, delay: Math.max(1, frames(b.delay)), last: !!b.targetLast }; break;
				// effects (shown only): on a hit, at its end, when its pierce runs out
				case "CreateEffectOnContactModel": (p.fx ||= {}).hit = effectOf(b); break;
				case "CreateEffectOnExpireModel": (p.fx ||= {}).expire = effectOf(b); break;
				case "CreateEffectOnExhaustFractionModel": case "CreateEffectOnExhaustedModel": (p.fx ||= {}).exhaust = effectOf(b); break;
				default: if (!displayOnly(b.$)) unsupported.add(b.$);
			}
			for (let k = n0; k < p.onHit.length; k++) p.onHit[k].pass = b.collisionPass || 0;
		}
		p.camo = p.filter.camo;
		if (p.freezeMods) for (const h of p.onHit) if (h.k === "freeze") h.tagMods = p.freezeMods;
		// Projectile.CollideBloon goes through the collision passes in order
		// (a behaviour whose pass isn't in collisionPasses never runs)
		const passes = f.get(pm.collisionPasses);
		if (Array.isArray(passes) && passes.length) p.onHit = p.onHit.filter((h) => passes.includes(h.pass)).sort((a, b) => passes.indexOf(a.pass) - passes.indexOf(b.pass));
		return p;
	};
	const attacks = [], supports = [], abilities = [], extra = { towerCreate: [], cashPerRound: 0, waterRange: 0, livesPerRound: 0 };
	let air = null;
	// AttackModel -> the attack record (towers' attacks and abilities' ActivateAttack)
	const compileAttack = (b) => {
		const a = { range: b.range, offset: [b.offsetX, b.offsetY, b.offsetZ], camo: true, filter: null, targets: [], rotate: null, weapons: [], point: false, track: false, randomPos: null, noOffsets: false, fireWithoutTarget: b.fireWithoutTarget, spread: 0, air: b.$ === "AttackAirUnitModel", patterns: [], heli: false, fov: null, minRange: 0, name: b._name, trackOffset: 0, friendly: null, trackFallback: false, subMax: null };
		a.filter = bloonFilter(f, null);
		// TargetIndependant (the BADS guns): its inner target type is the one the gun uses, the
		// attack's own copy of it isn't a choice
		const indep = f.list(b.behaviors).some((x) => x.$ === "TargetIndependantModel");
		for (const x of f.list(b.behaviors)) {
			if (x.$ === "AttackFilterModel") { a.filter = bloonFilter(f, x.filters, unsupported); a.camo = a.filter.camo; }
			else if (x.$ === "RotateToTargetModel" || x.$ === "RotateToTargetAirUnitModel") a.rotate = { onlyDuringThrow: x.onlyRotateDuringThrow, add: x.additionalRotation || 0, tower: x.rotateTower !== false };
			// RotateToPointer: turns (SmoothDampAngle, rate degrees a second) to the pointer every frame
			else if (x.$ === "RotateToPointerModel") a.rotate = { add: 0, tower: x.rotateTower, pointer: true, rate: x.rate, ejectZ: x.weaponEjectZ || 0 };
			else if (x.$ === "TargetIndependantModel") { const tp = f.get(x.targetProvider); a.independent = tp ? tp.$.replace(/^Target|Model$/g, "") : "First"; a.targets.push("Independent"); }
			else if (indep && /^Target(First|Last|Close|Strong)Model$/.test(x.$) && x.isSelectable === false) continue;
			else if (/^Target(Desperado)?(First|Last|Close|Strong)(PrioCamo|SharedRange|AirUnit)?Model$/.test(x.$)) a.targets.push(x.$.replace(/^Target(Desperado)?|(PrioCamo|SharedRange|AirUnit)?Model$/g, ""));
			// the Hot Sauce creature's target types (it circles its tower); the Wererabbit's (it
			// leaps at the bloon nearest)
			else if (/^CirclePattern(First|Last|Close|Strong)Model$/.test(x.$)) a.targets.push(x.$.replace(/^CirclePattern|Model$/g, ""));
			else if (x.$ === "TargetWererabbitModel") { if (!a.targets.includes("Close")) a.targets.push("Close"); }
			// the plane's flight patterns (its target types): a circle round the tower, a figure 8 / infinity, an ellipse round the map's middle
			else if (x.$ === "CirclePatternModel") { a.patterns.push({ k: "circle", r: x.radius, reverse: x.reverse }); a.targets.push("Circle"); }
			else if (x.$ === "FigureEightPatternModel") { a.patterns.push({ k: "eight", r: x.radius, rotated: x.rotated }); a.targets.push(x.rotated ? "Infinite" : "Eight"); }
			else if (x.$ === "CenterElipsePatternModel") { a.patterns.push({ k: "ellipse", w: x.widthRadius, h: x.heightRadius, reverse: x.reverse }); a.targets.push("Centered"); }
			// the heli's settings (its target types)
			else if (x.$ === "FollowTouchSettingModel") { a.heli = true; a.targets.push("Follow"); }
			else if (x.$ === "LockInPlaceSettingModel") { a.heli = true; a.targets.push("Lock"); }
			else if (x.$ === "PatrolPointsSettingModel") { a.heli = true; a.targets.push("Patrol"); }
			else if (x.$ === "PursuitSettingModel") { a.heli = true; a.targets.push("Pursuit"); }
			// TargetInFrontOfAirUnit: not a choice; the plane's attack takes the first bloon in range of it
			else if (x.$ === "TargetInFrontOfAirUnitModel") a.front = true;
			// a point the player picks (the game starts it on the track in range)
			// (TargetSelectedPointModel: startWithClosestTrackPoint, lockToInsideTowerRange)
			else if (x.$ === "TargetSelectedPointModel" || x.$ === "TargetPointerModel") {
				a.point = true; a.targets.push(x.$ === "TargetPointerModel" ? "Pointer" : "Point");
				if (x.$ === "TargetSelectedPointModel") a.pointSet = { closest: !!x.startWithClosestTrackPoint, inRange: !!x.lockToInsideTowerRange };
			}
			// TargetTrack: a random point on the track in range (spikes, caltrops)
			else if (x.$ === "TargetTrackModel" || x.$ === "TargetTrackOrDefaultModel") { a.track = true; a.targets.push("Track"); }
			// CloseTargetTrack / SmartTargetTrack / AutoTargetTrack (GetName: CloseTrack, SmartTrack, AutoTrack)
			else if (x.$ === "CloseTargetTrackModel" || x.$ === "SmartTargetTrackModel" || x.$ === "AutoTargetTrackModel") { a.track = true; a.trackOffset = x.maxOffset || 0; a.targets.push(x.$.replace("TargetTrackModel", "Track")); }
			else if (x.$ === "RandomPositionModel" || x.$ === "RandomPositionBasicModel") { a.randomPos = { min: x.minRadius ?? x.minDistance ?? 0, max: x.maxRadius ?? x.maxDistance ?? b.range, border: x.mapBorder || 0, onTrack: x.areaType !== "Land" && x.$ === "RandomPositionModel" }; a.targets.push("Random"); }
			// TargetFriendly (Acidic Mixture Dip) / BrewTargetting (Berserker Brew): the closest tower in
			// range not on the ignore list (with a weapon) and not already under that brew (or a better one)
			else if (x.$ === "TargetFriendlyModel" || x.$ === "BrewTargettingModel") {
				const ig = x.$ === "TargetFriendlyModel" ? String(x.ignoreList || "").split(",") : f.get(x.towerIgnoreList) || [];
				a.friendly = { ignore: ig, weapon: !!x.mustHaveWeapon, id: x.mutationId || "", order: f.get(x.ignoreMutationsByOrder) || null };
				if (!a.targets.includes("Friendly")) a.targets.push("Friendly");
			}
			// FighterPilotPattern (the carrier's planes): the target types the plane flies at (offsetDistance ahead)
			else if (/^FighterPilotPattern(First|Close|Last|Strong)Model$/.test(x.$)) { a.fighter = x.offsetDistance || 0; a.targets.push(x.$.replace(/^FighterPilotPattern|Model$/g, "")); }
			// SubTowerFilter (the carrier): no launch while it has maxNumberOfSubTowers of these
			else if (x.$ === "SubTowerFilterModel") a.subMax = { ids: f.get(x.baseSubTowerIds) || [x.baseSubTowerId], max: x.maxNumberOfSubTowers };
			// SubmergedTarget (Submerge and Support): the "Submerge" target type: the sub dives and uses its submerge attack
			else if (x.$ === "SubmergedTargetModel") a.targets.push("Submerge");
			// TargetTrackOrDefaultAcidPool (Acid Pool): no bloon for its target type -> a point on the track in range
			else if (x.$ === "TargetTrackOrDefaultAcidPoolModel") a.trackFallback = true;
			// TargetMoab.GetTargets (MOAB Assassin / Eliminator): the tower's own target type's
			// visible targets, MOAB-class ones only
			else if (x.$ === "TargetMoabModel") a.moabOnly = true;
			// TargetGrapplable.GetTargets: the bloons in range by BloonDanger, highest first (Strong)
			else if (x.$ === "TargetGrapplableModel") a.grapple = true;
			else if (x.$ === "CheckTargetsWithoutOffsetsModel") a.noOffsets = true;
			else if (x.$ === "RandomTargetSpreadModel") a.spread = x.spread;
			// AttackMinimumRange: nothing closer than minimumRange
			else if (x.$ === "AttackMinimumRangeModel") a.minRange = x.minimumRange;
			// GyrfalconPattern (the Beast Handler's birds): fly at maxSpeed for the target, grab up to
			// grabAmount (pierce: 1 a bloon + its type's penalty) within grabRadius, initialDamage each;
			// hold them (MOABs slowed to moabSpeedScale) with grapplingDamage every grappleDamageRate
			// until they're popped, then cooldown
			else if (x.$ === "GyrfalconPatternModel") {
				const dm = (m) => { const d = f.get(m); return d ? { amount: d.damage, distribute: d.distributeToChildren, immune: d.immuneBloonProperties } : { amount: 0, distribute: true, immune: 0 }; };
				a.gyr = { speed: perFrame(x.maxSpeed), snap: x.snapDistance, cooldown: x.cooldownFrames, rate: x.grappleDamageRateFrames || 60, init: dm(x.initialDamageModel), grip: dm(x.grapplingDamageModel), radius: x.grabRadius, amount: x.grabAmount + (x.extraGrabAmount || 0), moabSpeed: x.moabSpeedScale,
					pen: { lead: x.leadPiercePenalty, ceramic: x.ceramicPiercePenalty, moab: x.moabPiercePenalty, bfb: x.bfbPiercePenalty, zomg: x.zomgPiercePenalty, ddt: x.ddtPiercePenalty } };
			}
			// the attack's own display (the Dartling's gun, a sentry's turret, Robo Monkey's arms): turns with the attack
			else if (x.$ === "DisplayModel") { const g = graphOf(x.display); if (g !== null) (a.displays ||= []).push(dispOf(x, g)); }
			else if (!displayOnly(x.$)) unsupported.add(x.$);
		}
		const tp = f.get(b.targetProvider);
		if (tp && tp.$ === "CloseTargetTrackModel" && !a.targets.includes("CloseTrack")) { a.track = true; a.trackOffset = tp.maxOffset || 0; a.targets.push("CloseTrack"); }
		if (!a.targets.length) a.targets.push("First");
		// the plane's air-unit targets (not selectable) repeat its patterns' names
		if (a.fighter !== undefined) a.targets = [...new Set(a.targets)];
		for (const w of f.list(b.weapons)) {
			const emission = emissionOf(f, w.emission, unsupported, F);
			if (emission.k === "line" && f.get(emission.endRef)) emission.atEnd = { projectile: projectile(emission.endRef), emission: emissionOf(f, emission.endEm, unsupported, F) };
			const wd = {
				name: w._name, rate: w.rate, animation: w.animation, animOffset: Math.round(w.animationOffset * 60), eject: [w.ejectX, w.ejectY, w.ejectZ], emission, startCooldown: w.customStartCooldown, projectile: projectile(w.projectile),
				rateMin: 0, randomRotation: false, perRound: 0, spread: a.spread, crit: null, offsetRand: null, fromAir: false, fireAlt: -1, whenAlt: false, fov: null, burst: null, alt: null, betweenRounds: w.fireBetweenRounds, withoutTarget: w.fireWithoutTarget,
				resetRate: null, lifeRate: null, pierceLives: null, subMax: null,
			};
			for (const x of f.list(w.behaviors)) {
				if (x.$ === "WeaponRateMinModel") wd.rateMin = x.min;
				else if (x.$ === "RandomRotationWeaponBehaviorModel") wd.randomRotation = true;
				else if (x.$ === "EmissionsPerRoundFilterModel") wd.perRound = x.count;
				else if (x.$ === "RandomTargetSpreadModel") wd.spread = x.spread;
				// CritMultiplier: every lower..upper shots one does `damage`
				else if (x.$ === "CritMultiplierModel") wd.crit = { damage: x.damage, lower: x.lower, upper: x.upper };
				// Offset.ProjectilesCreated: each projectile turned by a random -range/2..range/2 + angleOffset
				else if (x.$ === "OffsetModel") wd.offsetRand = { range: x.range, angle: x.angleOffset || 0 };
				// Spin (Blade Maelstrom): the weapon's angle turns rotationPerFrame every frame and each
				// projectile it makes is turned by it (Spin.Process / ProjectilesCreated)
				else if (x.$ === "SpinModel") wd.spin = x.rotationPerFrame ?? x.rotationPerSecond / 60;
				else if (x.$ === "FireFromAirUnitModel") wd.fromAir = true;
				// FireAlternateWeapon: firing sets off weapon weaponId (which waits for it: FireWhenAlternateWeaponIsReady)
				else if (x.$ === "FireAlternateWeaponModel") wd.fireAlt = x.weaponId;
				else if (x.$ === "FireWhenAlternateWeaponIsReadyModel") wd.whenAlt = true;
				// FilterTargetAngleFilter: only bloons within fieldOfView of the tower's rotation + offset
				else if (x.$ === "FilterTargetAngleFilterModel") wd.fov = { fov: x.fieldOfView, offset: x.baseTowerRotationOffset || 0 };
				// BurstWeaponBehavior: count shots intervalFrames apart each reload
				else if (x.$ === "BurstWeaponBehaviorModel") wd.burst = { count: x.count, frames: x.intervalFrames || Math.round(x.interval * 60) };
				// AlternateProjectile: every interval-th shot is this projectile instead
				else if (x.$ === "AlternateProjectileModel") wd.alt = { projectile: projectile(x.projectile), emission: emissionOf(f, x.emissionModel, unsupported, F), interval: x.interval };
				// RandomAngleOffset.ProjectilesCreated: each turned by rand x (max - min) - (max - min)/2
				else if (x.$ === "RandomAngleOffsetModel") wd.offsetRand = { range: x.maxOffset - x.minOffset, angle: 0 };
				// ResetRateOnInitialise: that weapon (by name) is ready at once when this one starts
				else if (x.$ === "ResetRateOnInitialiseModel") wd.resetRate = f.get(x.weaponModel)?._name ?? w._name;
				// LifeBasedAttackSpeed.GetRate: rate / (1 + base + min(lives lost since placed, cap) x ratePerLife)
				else if (x.$ === "LifeBasedAttackSpeedModel") wd.lifeRate = { per: x.ratePerLife, cap: x.lifeCap, base: x.baseRateIncrease };
				// EjectEffect: an effect where it fires (shown only)
				else if (x.$ === "EjectEffectModel") wd.fx = effectOf(x);
				// LineEffect: a beam while it fires (shown only): its display, lineDisplayLength
				// long as made, 400 long if endless (else to the target, easing displayLengthSpeed
				// a second), from the eject point, along the tower's heading; its end / start effects
				else if (x.$ === "LineEffectModel") {
					const g = graphOf(f.get(x.lineDisplayPath)?.assetPath);
					if (g !== null) wd.line = { graph: g, len: x.lineDisplayLength || 1, endless: !!x.isLineDisplayEndless, speed: x.useDisplayLengthSpeed ? x.displayLengthSpeed : 0, eject: !!x.useWeaponEjectForDisplay, towerRot: !x.dontUseTowerRotation, end: effectOf({ effectModel: x.effectAtEnd }), start: effectOf({ effectModel: x.effectAtStart }) };
				}
				// PierceFromLivesGained.ProjectilesCreated: pierce + pierce x min(lives gained since placed, cap) x piercePercentPerLife
				else if (x.$ === "PierceFromLivesGainedModel") wd.pierceLives = { per: x.piercePercentPerLife, cap: x.lifeCap };
				// Standoff.GetRate: rate / (1 + maxRateIncrease less rateDecreasePerBloon per visible bloon after the first)
				else if (x.$ === "StandoffModel") wd.standoff = { max: x.maxRateIncrease, dec: x.rateDecreasePerBloon };
				// BloonDistanceRateBonus.GetRate: rate / (1 + rateBonusPerRange x min(distance to target, rangeMax))
				else if (x.$ === "BloonDistanceRateBonusModel") wd.distRate = { per: x.rateBonusPerRange, max: x.rangeMax };
				// VagrantWeaponBehavior.GetRate: faster with fewer towers in range (and more bloons)
				else if (x.$ === "VagrantWeaponBehaviorModel") wd.vagrant = { bonus: x.noTowersRateBonus, per: x.towerRangeBonusReduction, bloon: x.bloonInRangeAttackSpeedBuff || 0, bloonMax: x.maxBloonAttackSpeedBuff || 0 };
				// CritRollWithDistance: a chance (+ round(distance) x bonusPerDistance) of damage x multiplier + additive
				else if (x.$ === "CritRollWithDistanceModel") wd.critRoll = { chance: x.chance, perDist: x.bonusPerDistance, mult: x.damageMultiplier, add: x.damageAdditive || 0 };
				// AcidicMixture / BerserkerBrew on the brewed weapon: the sim counts the brewed tower's shots
				else if (x.$ === "AcidicMixtureModel" || x.$ === "BerserkerBrewModel") {}
				// SubTowerFilter (the carrier's plane weapon): no launch while it has maxNumberOfSubTowers of these
				else if (x.$ === "SubTowerFilterModel") wd.subMax = { ids: f.get(x.baseSubTowerIds) || [x.baseSubTowerId], max: x.maxNumberOfSubTowers };
				else if (x.$ === "GreatWhiteLimitProjectileModel") wd.grabLimit = true;
				else if (!displayOnly(x.$)) unsupported.add(x.$);
			}
			wd.dyn = !!(wd.lifeRate || wd.standoff || wd.distRate || wd.vagrant);
			a.weapons.push(wd);
		}
		return a;
	};
	// AbilityModel -> { name, id, cooldown (s), frames, icon, startOff, betweenRounds, effects, unsupported }
	// effects: attack (ActivateAttack: attacks for lifespan, or one volley), turbo (rate x mult, extra
	// damage), fanClub (MonkeyFanClub), damageAll (AbilityDamageAll), loan (ImfLoan), callToArms,
	// overclock (a chosen tower), range (IncreaseRange), tower (AbilityCreateTower)
	const compileAbility = (b) => {
		const ab = { name: b.displayName, id: b._name, cooldown: b.cooldown, icon: b.icon, frames: frames(b.cooldown), startOff: !b.startOffCooldown, betweenRounds: !!b.canActivateBetweenRounds, livesCost: b.livesCost || 0, effects: [], unsupported: [] };
		for (const x of f.list(b.behaviors)) {
			switch (x.$) {
				case "CreateEffectOnAbilityModel": ab.fx = effectOf(x); break;
				case "ActivateAttackModel": ab.effects.push({ k: "attack", attacks: f.list(x.attacks).map(compileAttack), frames: frames(x.lifespan), oneShot: x.isOneShot, turnOff: x.turnOffExisting, endOnRoundEnd: x.endOnRoundEnd, cancelNoTarget: !!x.cancelIfNoTargets }); break;
				case "TurboModel": ab.effects.push({ k: "turbo", mult: x.multiplier, frames: frames(x.lifespan), damage: x.extraDamage || 0 }); break;
				case "MonkeyFanClubModel": ab.effects.push({ k: "fanClub", frames: frames(x.lifespan), maxTier: x.maxTier, count: x.towerCount, range: x.range, rate: x.reloadModifier, pierce: x.bonusPierce || 0, damage: x.bonusDamage || 0 }); break;
				case "AbilityDamageAllModel": ab.effects.push({ k: "damageAll", damage: x.damage, tags: f.get(x.tags) || [], inclusive: x.inclusive }); break;
				case "ImfLoanModel": ab.effects.push({ k: "loan", amount: x.amount, rate: x.incomeRecoveryRate }); break;
				case "CallToArmsModel": ab.effects.push({ k: "callToArms", mult: x.multiplier, frames: frames(x.lifespan) }); break;
				case "OverclockModel": ab.effects.push({ k: "overclock", frames: x.lifespanFrames, rate: x.rateModifier }); break;
				case "IncreaseRangeModel": ab.effects.push({ k: "range", frames: x.lifespanFrames, mult: x.multiplier, add: x.addative || 0 }); break;
				// TakeAim: range x rangeModifier for lifespanFrames (its spread change is left out)
				case "TakeAimModel": ab.effects.push({ k: "range", frames: x.lifespanFrames, mult: x.rangeModifier, add: 0 }); break;
				case "AbilityCreateTowerModel": { const st = f.get(x.towerModel); if (st) ab.effects.push({ k: "tower", def: subTower(st), air: x.isAirBasedTower }); break; }
				// the Tech Bot power: link to a chosen tower (its abilities used as soon as they're ready),
				// unlink, and Ambush Tech (only while bloons are within radius of a chosen point)
				case "TechBotLinkModel": ab.effects.push({ k: "techLink" }); break;
				case "TechBotUnlinkModel": ab.effects.push({ k: "techUnlink" }); break;
				case "AmbushTechModel": ab.effects.push({ k: "ambush", radius: x.radius }); break;
				// the ability's display (the Tech Bot's head): shown with the tower
				case "DisplayModel": { const g = graphOf(x.display); if (g !== null) (extra.displays ||= []).push(dispOf(x, g)); break; }
				default: if (!displayOnly(x.$)) { ab.unsupported.push(x.$); unsupported.add("Ability:" + x.$); }
			}
		}
		return ab;
	};
	for (const b of f.list(tm.behaviors)) {
		if (b.$ !== "AttackModel" && b.$ !== "AttackAirUnitModel") {
			switch (b.$) {
				// supports (TowerBehaviors that mutate the towers in range)
				case "RangeSupportModel": supports.push({ k: "range", mult: b.multiplier, add: b.additive, ...supportReach(f, b) }); break;
				case "RateSupportModel": supports.push({ k: "rate", mult: b.multiplier, ...supportReach(f, b) }); break;
				case "PierceSupportModel": supports.push({ k: "pierce", add: b.pierce, ...supportReach(f, b) }); break;
				case "DamageSupportModel": supports.push({ k: "damage", add: b.increase, ...supportReach(f, b) }); break;
				case "VisibilitySupportModel": supports.push({ k: "camo", ...supportReach(f, b) }); break;
				case "DiscountZoneModel": supports.push({ k: "discount", mult: b.discountMultiplier, global: b.isGlobal || b.isGlobalRange, stack: b.stackName, limit: b.stackLimit || 1, self: b.affectSelf, radius: 0, sets: null, bases: (f.get(b.towerBaseIdList) || []).length ? f.get(b.towerBaseIdList) : null }); break;
				case "AbilityModel": abilities.push(compileAbility(b)); break;
				// HeroModel: XP scale (more XP needed) and the cash price of each XP when buying a level
				case "HeroModel": extra.hero = { xpScale: b.xpScale, costPerXp: b.costPerXpToLevel }; break;
				// StartOfRoundRateBuff.OnRoundStartSim: rate x modifier for duration seconds from each round's start
				case "StartOfRoundRateBuffModel": extra.roundRate = { mult: b.modifier, frames: frames(b.duration) }; break;
				// Submerge: dived ("Submerge" target type) the sub's attacks stop and submergeAttackModel runs
				// (decamo / reactor pulses); water towers in range get abilities abilityCooldownSpeedScale x
				// faster (all towers: ...Global)
				case "SubmergeModel": {
					extra.submerge = { attack: compileAttack(f.get(b.submergeAttackModel)) };
					if (b.abilityCooldownSpeedScale > 1) supports.push({ k: "cooldown", scale: b.abilityCooldownSpeedScale, water: true, global: false, radius: 0, self: false, sets: null, bases: null, onlyParagon: false, id: "SubmergeCooldown", unique: true, sub: true });
					if (b.abilityCooldownSpeedScaleGlobal > 1) supports.push({ k: "cooldown", scale: b.abilityCooldownSpeedScaleGlobal, water: false, global: true, radius: 0, self: true, sets: null, bases: null, onlyParagon: false, id: "SubmergeCooldownGlobal", unique: true, sub: true });
					break;
				}
				// FlagshipAttackSpeedIncrease.CanBuff: water (or amphibious) towers and Aces anywhere: rate x attackSpeedIncrease
				case "FlagshipAttackSpeedIncreaseModel": supports.push({ k: "rate", mult: b.attackSpeedIncrease, global: true, radius: 0, self: !b.dontAffectSelf, sets: null, bases: null, onlyParagon: !!b.onlyAffectParagon, id: "Flagship", unique: true, waterOrAce: true }); break;
				// MerchantShip: the merchantman's sailing look (its cash is PerRoundCashBonusTower)
				case "MerchantShipModel": break;
				// SubCommanderSupport: subs in range (and itself) + pierce, + damage, damage x damageScale
				case "SubCommanderSupportModel": supports.push({ k: "commander", pierce: b.pierceIncrease || 0, add: b.damageIncrease || 0, scale: b.damageScale || 1, ...supportReach(f, b) }); break;
				// SlowBloonsZone (Arctic Wind): bloons in range (+ radiusOffset) that pass its filters move x speedScale
				case "SlowBloonsZoneModel": extra.slowZone = { radius: b.zoneRadius, bind: b.bindRadiusToTowerRange, offset: b.radiusOffset || 0, mult: b.speedScale, filter: bloonFilter(f, b.filters, unsupported) }; break;
				// VigilanteTowerBehavior.OnLivesLost: attack speed and range for a while, then a cooldown
				case "VigilanteTowerBehaviorModel": extra.vigilante = { rate: b.loseLifeAttackSpeedBuff, range: b.loseLifeRangeBuff, frames: b.loseLifeBuffDurationFrames, cooldown: b.loseLifeBuffCooldownFrames }; break;
				// (its CashUp text over the tower shows what it paid)
				case "PerRoundCashBonusTowerModel": extra.cashPerRound += b.cashPerRound || 0; extra.cashFx ||= effectOf(b); break;
				// ---- income (Banana Farm, Buccaneer, Village) ----
				// Bank: deposits (SendToBank) up to capacity; PayInterest at each round's end on
				// what it held at the last one; Collect pays it out
				case "BankModel": extra.bank = { capacity: b.capacity, interest: b.interest, auto: !!b.autoCollect, fx: effectOf(b) }; break;
				// BananaCentralBuff (5xx): every other farm at exactly tier 4 on the top path: its CashModels x multiplier
				case "BananaCentralBuffModel": extra.bananaCentral = { mult: b.multiplier }; break;
				// CentralMarketBuff (xx4): Merchantmen (Buccaneer xx3+) get (multiplier - 1) of their
				// per-round cash more for each Central Market, up to maxStackCount
				case "CentralMarketBuffModel": extra.centralMarket = { mult: b.multiplier, max: b.maxStackCount || b.maxStackSize || 10 }; break;
				// TradeEmpireBuff (Buccaneer xx5): each Merchantman (xx3) / Favored Trades (xx4), up to a cap of
				// ships, gets $ per round and + damage (and + vs Ceramic, + vs Moabs)
				case "TradeEmpireBuffModel": extra.tradeEmpire = { per3: b.cashPerRoundPerMechantship, per4: b.cashPerRoundPerFavouredTrades, cap: b.maxMerchantmanCapBonus, damage: b.damageBuff || 0, ceramic: b.ceramicDamageBuff || 0, moab: b.moabDamageBuff || 0 }; break;
				// CashbackZone (Favored Trades): towers in range sell for multiplier more each, up to maxStacks, at most cashbackMaxPercent
				case "CashbackZoneModel": supports.push({ k: "cashback", add: b.cashbackZoneMultiplier, max: b.cashbackMaxPercent, stacks: b.maxStacks || b.maxStackSize || 1, global: !!b.isGlobalRange, radius: 0, self: true, sets: null, bases: (f.get(b.baseIdsArray) || []).length ? f.get(b.baseIdsArray) : null, onlyParagon: false, id: "", unique: false }); break;
				// BonusLivesPerRound (Monkey Wall Street): lives at each round's end
				case "BonusLivesPerRoundModel": extra.livesPerRound += b.amount || 0; extra.livesFx ||= effectOf(b); break;
				// LifeRegen (Benjamin 4+): at each round's end regenAmount lives back, up to the
				// mode's starting lives; overRegenAmount past them
				case "LifeRegenModel": extra.regen = { amount: b.regenAmount || 0, over: b.overRegenAmount || 0, fx: effectOf(b) }; break;
				// CollectCashZone (the Banana Farmer power, a farm's collect upgrades): pulls the
				// player's bananas in range to the tower (their cash is paid as they land, the rebuild's
				// auto-collect; this is their way there)
				case "CollectCashZoneModel": (extra.collect ||= []).push({ attract: b.attractRange, collect: b.collectRange, lerp: b.lerpMultiplier, towerRange: !!b.useTowerRange, camo: !!b.onlyAttractsCamo, wait: b.minEmitWaitTimeFrames || 0 }); break;
				// MonkeyCity: each round a free tower (towerId) for the shop
				case "MonkeyCityModel": extra.freeTower = { id: b.towerId, rounds: Math.max(1, b.roundsTillMultiplier || 1) }; break;
				// MonkeyCityIncomeSupport: income towers in range make incomeModifier x their cash (not stacking)
				case "MonkeyCityIncomeSupportModel": supports.push({ k: "city", mult: b.incomeModifier, ...supportReach(f, b), id: b.uniqueMutatorId || "MonkeyCity", unique: true }); break;
				// CashIncrease on the tower itself: its pops x multiplier + increase
				case "CashIncreaseModel": extra.popCash = { mult: b.multiplier || 1, add: b.increase || 0 }; break;
				// AddBehaviorToTowerSupport: CashIncrease (Monkey Town) on towers in range: their pops x multiplier + increase
				case "AddBehaviorToTowerSupportModel": {
					for (const x of f.list(b.behaviors)) {
						if (x.$ === "CashIncreaseModel") supports.push({ k: "popCash", mult: x.multiplier || 1, add: x.increase || 0, ...supportReach(f, b), id: b.mutationId || "CashUpZone", unique: true });
						else if (!displayOnly(x.$)) unsupported.add("AddBehaviorToTowerSupport:" + x.$);
					}
					break;
				}
				// ---- Village supports ----
				// ProjectileSpeedSupport (Primary Training): projectiles x (1 + multiplier) faster
				case "ProjectileSpeedSupportModel": supports.push({ k: "projSpeed", mult: b.multiplier, ...supportReach(f, b) }); break;
				// DamageTypeSupport (MIB): its towers' damage pops every bloon type (immuneBloonProperties)
				case "DamageTypeSupportModel": supports.push({ k: "allTypes", immune: b.immuneBloonProperties || 0, ...supportReach(f, b) }); break;
				// SupportRemoveFilterOutTag (MIB): filters naming removeScriptWithSupportMutatorId in disableWhenSupportMutatorIDs go
				case "SupportRemoveFilterOutTagModel": supports.push({ k: "unfilter", mut: b.removeScriptWithSupportMutatorId, ...supportReach(f, b), radius: b.isCustomRadius && b.customRadius > 0 ? b.customRadius : 0 }); break;
				// FreeUpgradeSupport (Primary Mentoring / Expertise): upgrades up to tier `upgrade` are free
				case "FreeUpgradeSupportModel": supports.push({ k: "freeUpgrade", tier: b.upgrade, ...supportReach(f, b) }); break;
				// AbilityCooldownScaleSupport: abilities cool down abilityCooldownSpeedScale x faster
				case "AbilityCooldownScaleSupportModel": supports.push({ k: "cooldown", scale: b.abilityCooldownSpeedScale, water: !!b.affectsOnlyWater, ...supportReach(f, b) }); break;
				// AddBehaviorToBloonInZone: GrowBlock (Grow Blocker) on bloons in its zone: no regrow there
				case "AddBehaviorToBloonInZoneModel": {
					const beh = f.list(b.behaviors);
					if (beh.some((x) => x.$ === "GrowBlockModel")) extra.growBlock = { radius: b.zoneRadius, bind: !!b.bindRadiusToTowerRange, offset: b.radiusOffset || 0 };
					for (const x of beh) if (x.$ !== "GrowBlockModel" && !displayOnly(x.$)) unsupported.add("AddBehaviorToBloonInZone:" + x.$);
					break;
				}
				case "LinkProjectileRadiusToTowerRangeModel": break;
				// AirUnit: the plane (PathMovement: speed, turn rate) or the heli (HeliMovement)
				case "AirUnitModel": {
					const mv = f.list(b.behaviors);
					const pm = mv.find((x) => x.$ === "PathMovementModel"), hm = mv.find((x) => x.$ === "HeliMovementModel"), fm = mv.find((x) => x.$ === "FighterMovementModel");
					if (hm) air = { kind: "heli", speed: perFrame(hm.maxSpeed), turn: hm.rotationSpeed, slow: hm.slowdownRadiusMax, pursuit: hm.patrolPursuitRadius, strafe: hm.strafeDistance };
					// FighterMovement (the carrier's planes): at maxSpeed for its pattern's bloon, turning turningSpeed
					// of the way a frame; within minDistanceToTargetBeforeFlyover it flies on distanceOfFlyover first
					else if (fm) air = { kind: "fighter", speed: perFrame(fm.maxSpeed), turn: fm.turningSpeed, minDist: fm.minDistanceToTargetBeforeFlyover, flyover: fm.distanceOfFlyover };
					else if (pm) air = { kind: "path", speed: perFrame(pm.speed || 60), turn: perFrame(pm.rotation || 360) };
					else unsupported.add("AirUnitModel without movement");
					// (its own display: the plane, the heli)
					if (air) air.graph = graphOf(b.display);
					break;
				}
				// TowerExpire: a sub-tower lasts lifespan seconds (or rounds)
				// a display besides the tower's own (the Druid's base, Arctic Wind's snow, a paragon's
				// platform); not Etienne's drone-mode lights (one at a time, by the mode)
				case "DisplayModel": if (b.display !== tm.display && !/Light$/.test(b._name || "")) { const g = graphOf(b.display); if (g !== null) (extra.displays ||= []).push(dispOf(b, g)); } break;
				case "TowerExpireModel": extra.expire = { frames: frames(b.lifespan), rounds: b.rounds, onRoundEnd: b.expireOnRoundComplete }; break;
				case "TowerExpireOnParentDestroyedModel": extra.withParent = true; break;
				// AddMakeshiftArea (Pontoon, Portable Lake): its polygon is newAreaType where it stands
				case "AddMakeshiftAreaModel": extra.makeshift = { type: b.newAreaType, points: f.list(b.points).map((p) => [p.x, p.y]) }; break;
				// the Energizing Totem lasts its rounds
				case "EnergisingTotemBehaviorModel": extra.expire = { frames: 0, rounds: b.rounds, onRoundEnd: false }; break;
				// PlacementAreaTypeRangeBuff: more range when placed on water
				case "PlacementAreaTypeRangeBuffModel": extra.waterRange = b.rangeMultiplier; break;
				// BeastHandlerLeash: the handler's beast (and a second one) as sub-towers, each put down
				// by its PetSpawner attack's RandomPosition: on Water or Land, within maxDistance
				case "BeastHandlerLeashModel": {
					const spot = (am) => { const p = f.get(f.get(am)?.targetProvider); return { area: p?.areaType === "Water" ? 1 : p?.areaType === "Land" ? 2 : 0, min: p?.minDistance || 0, max: p?.maxDistance || tm.range }; };
					const s1 = spot(b.spawnerAttackModel);
					for (const [m, s] of [[b.towerModel, s1], [b.towerModelSecond, f.get(b.spawnerAttackModelSecond) ? spot(b.spawnerAttackModelSecond) : s1]]) {
						const st = f.get(m);
						if (st) (extra.leash ||= []).push({ def: subTower(st), spot: s, second: m === b.towerModelSecond });
					}
					break;
				}
				// BeastHandlerPet: which path's beast it is (a handler's beast per path, kept through upgrades)
				case "BeastHandlerPetModel": extra.pet = { path: b.path, tier: b.tier, canMove: b.canMove }; break;
				case "CreditPopsToParentTowerModel": extra.creditParent = true; break;
				// Geraldo's items' towers. WindyZone (Creepy Idol): a bloon coming into its range may
				// (chance in oneInHowMany) be blown back distanceMin..Max along the track (MOABs only if
				// affectMoab); a MOAB, BFB or ZOMG is stunned for its stunDuration instead
				case "WindyZoneModel": extra.windy = { min: b.distanceMin, max: b.distanceMax, chance: b.chance / Math.max(1, b.oneInHowMany || 1), moab: !!b.affectMoab, stun: [frames(b.stunDurationMoab || 0), frames(b.stunDurationBfb || 0), frames(b.stunDurationZomg || 0)] }; break;
				// CreateProjectileOnTowerDestroy (Creepy Idol V3): its projectile where it was, when it goes
				case "CreateProjectileOnTowerDestroyModel": if (f.get(b.projectileModel)) extra.onDestroy = projectile(b.projectileModel); break;
				// IncreaseTowerWorthOverRounds (Rare Quincy Action Figure): its worth x (1 + bracket %) a
				// round, compounding: bracket 1 to bracket2Round, bracket 2 to bracket3Round, then bracket 3
				case "IncreaseTowerWorthOverRoundsModel": extra.worthGrowth = { p: [b.bracket1PercentPerRound, b.bracket2PercentPerRound, b.bracket3PercentPerRound], r2: b.bracket2Round, r3: b.bracket3Round }; break;
				// ParagonSacrificeBonus (Paragon Power Totem): its bonus to the power of a Paragon made
				case "ParagonSacrificeBonusModel": extra.paragonBonus = b.bonus; break;
				// OrbitingTower (Hot Sauce's creature): round its parent (offset) at radius, degrees a frame
				case "OrbitingTowerModel": extra.orbit = { deg: b.rotationDegreesPerFrame, r: b.radius, off: [b.offset?.x || 0, b.offset?.y || 0] }; break;
				// PetModelSynced (the pet rabbit): it wanders round its parent; PetRabbitMerge: so many
				// of them make the Wererabbit
				case "PetModelSynced": extra.wander = true; break;
				case "PetRabbitMergeModel": extra.merge = { id: b.wererabbitTowerId, need: b.mergeAmountRequired }; break;
				case "IgnoreAllMutatorsTowerModel": extra.noMutators = true; break;
				case "SupportStackCounterModel": case "UseParentVisibilityModel": break;
				// the place / upgrade / sell effects (shown only)
				case "CreateEffectOnPlaceModel": (extra.fx ||= {}).place = effectOf(b); break;
				case "CreateEffectOnUpgradeModel": (extra.fx ||= {}).upgrade = effectOf(b); break;
				case "CreateEffectOnSellModel": (extra.fx ||= {}).sell = effectOf(b); break;
				default: if (!displayOnly(b.$)) unsupported.add(b.$);
			}
			continue;
		}
		attacks.push(compileAttack(b));
	}
	const anim = f.list(tm.behaviors).find((x) => x.$ === "PlayAnimationIndexModel");
	const fp = f.get(tm.footprint);
	// (a power's track item or crate, compiled in a tower of its own: model.power)
	const powerProj = tm.powerProjectile ? projectile(tm.powerProjectile) : null;
	return {
		base: tm.baseId, name: tm._name, tiers: (f.get(tm.tiers) || [0, 0, 0]).join(""), tier: tm.tier, cost: tm.cost, radius: tm.radius, range: tm.range, towerSet: tm.towerSet,
		footprint: fp ? fp.$ === "RectangleFootprintModel" ? { kind: "rect", w: fp.xWidth, h: fp.yWidth, noBlock: fp.doesntBlockTowerPlacement, ignoreOverlap: fp.ignoresTowerOverlap, ignoreCheck: fp.ignoresPlacementCheck } : { kind: "circle", radius: fp.radius, noBlock: fp.doesntBlockTowerPlacement, ignoreOverlap: fp.ignoresTowerOverlap, ignoreCheck: fp.ignoresPlacementCheck } : null,
		areas: f.get(tm.areaTypes) || [], graph: graphOf(tm.display), icon: tm.icon, portrait: tm.portrait,
		placeAnimation: anim ? anim.placeAnimation : -1, attacks, projectiles, supports, abilities, extra, air, subTowers, graphs: [...graphs], unsupported: [...unsupported],
		upgrades: f.list(tm.upgrades).map((u) => ({ tower: u.tower, upgrade: u.upgrade })),
		isSubTower: tm.isSubTower, isParagon: tm.isParagon, powerProj,
	};
}

// a support's reach: global, its own radius or the tower's range; the towers it may buff
function supportReach(f, b) {
	const tf = towerFilter(f, b.filters);
	return { global: !!b.isGlobal, radius: b.isCustomRadius ? b.customRadius : 0, self: !!b.appliesToOwningTower, sets: tf.sets, bases: tf.bases, onlyParagon: !!b.onlyAffectParagon || tf.paragon, id: b.mutatorId, unique: b.isUnique !== false };
}

