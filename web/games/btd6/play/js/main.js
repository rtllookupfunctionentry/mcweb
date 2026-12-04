// BTD6 rebuild: boot, camera and the frame loop. The sim runs at a fixed
// 60 ticks per second (times the game speed); drawing interpolates between
// the last two ticks. Each action that changes the game is a command (play's
// "what the players do"): done at once alone, and in co-op at the tick the
// host gives it, on every player's page alike (coop.js).
import { GL } from "./gl.js";
import { Pack } from "./pack.js";
import { Programs } from "./shaders.js";
import { Scene } from "./scene.js";
import { BloonDraw, STRIDE } from "./bloondraw.js";
import { TowerDraw, ProjDraw, EffectDraw, BeamDraw } from "./towers.js";
import { Sim, TICK, F_HELD } from "./sim.js";
import { fromTRS, invRigid, mul, ortho, mat4 } from "./mat.js";
import { loadModel } from "./model.js";
import { Hud, setOf } from "./hud.js";
import { Profile, randomInsta } from "./profile.js";
import { Menus, mmReward } from "./menus.js";
import { Powers } from "./powers.js";
import { GeraldoShop, AVAILABLE } from "./geraldo.js";
import { Animation } from "./anim.js";
import { Lockstep, hiddenTicker } from "./coop.js";

// towers in the game's tower set that its shop doesn't show (Frontier's Sheriff)
const HIDDEN_TOWERS = new Set(["Sheriff"]);
// the game's default tower hotkeys
const HOTKEYS = {
	KeyQ: "DartMonkey", KeyW: "BoomerangMonkey", KeyE: "BombShooter", KeyR: "TackShooter", KeyT: "IceMonkey", KeyY: "GlueGunner",
	KeyZ: "SniperMonkey", KeyX: "MonkeySub", KeyC: "MonkeyBuccaneer", KeyV: "MonkeyAce", KeyB: "HeliPilot", KeyN: "MortarMonkey", KeyM: "DartlingGunner",
	KeyA: "WizardMonkey", KeyS: "SuperMonkey", KeyD: "NinjaMonkey", KeyF: "Alchemist", KeyG: "Druid",
	KeyH: "BananaFarm", KeyJ: "SpikeFactory", KeyK: "MonkeyVillage", KeyL: "EngineerMonkey",
};

const Q = new URLSearchParams(location.search);
const canvas = document.getElementById("game");
const status = document.getElementById("status");
const dev = document.getElementById("dev");

// the page's address for the menus (no map), keeping ?dev
const menusUrl = () => (Q.has("dev") ? "?dev" : location.pathname);
const achievements = (ids) => {
	if (parent !== self && !Q.has("dev") && !Q.has("bench") && !Q.has("round")) {
		parent.LauncherSocial?.ach?.report("btd6", ids);
	}
};

function reportProfile(profile, maps) {
	const wins = (maps || []).filter((m) => !/tutorial/i.test(m.id) && Object.keys(profile.d.medals[m.id] || {}).length);
	const winsAt = (tier) => wins.filter((m) => m.difficulty === tier);
	const hasMode = (map, mode) => Object.keys(profile.d.medals[map.id]).some((k) => k.endsWith("-" + mode));
	const chimps = wins.filter((m) => hasMode(m, "Clicks")).length;
	const goals = [
		["7", winsAt(0).length >= 1], ["8", winsAt(0).length >= 9],
		["9", winsAt(1).length >= 1], ["10", winsAt(1).length >= 5], ["11", winsAt(2).length >= 1],
		["23", profile.d.mk.length >= 1], ["24", profile.d.mk.length >= 10], ["25", profile.d.mk.length >= 106],
		["36", wins.some((m) => hasMode(m, "Reverse"))],
		["38", winsAt(0).reduce((n, m) => n + Object.keys(profile.d.medals[m.id]).length, 0) >= 36],
		["47", chimps >= 1], ["48", chimps >= 5], ["49", chimps >= 15],
		["89", Object.keys(profile.d.insta).reduce((n, tower) => n + profile.instaTotal(tower), 0) >= 200],
		["148", profile.d.xp.BeastHandler >= 150000], ["149", Object.values(profile.d.xp).some((xp) => xp >= 5368709)],
	];
	achievements(goals.filter(([, met]) => met).map(([id]) => id));
}

// co-op: the build areas of a map's split (its CoopAreaDivisionType) for n players: the
// two-player layout, the four-player one for three or four, else free for all (anyone's)
const coopAreas = (all, division, n) => {
	const d = all?.[division];
	const own = d?.[n === 2 ? 0 : 1], layout = own || d?.[2];
	return layout ? layout.map((a) => ({ player: own ? a.player : -1, polys: a.polys, tag: a.tag })) : null;
};

async function boot() {
	const G = new GL(canvas);
	const pack = await Pack.open(G);
	const scene = new Scene(G, pack, new Programs(G));
	const [data, model] = await Promise.all([pack.json("data.json"), loadModel(pack)]);
	const profile = new Profile(model);
	reportProfile(profile, pack.ix.game?.maps);
	const app = { G, pack, scene, data, model, profile };
	parent.BTD6Host?.started?.();
	// no map: the menus; picking a mode loads the page again with the game (a co-op match's
	// game starts here, on this page, keeping its links to the other players)
	if (!Q.has("map") && !Q.has("bench")) {
		status.textContent = "";
		const start = (map, difficulty, mode) => {
			const q = new URLSearchParams({ map, mode: difficulty });
			if (mode !== "Standard") q.set("modes", mode);
			if (Q.has("dev")) q.set("dev", "");
			location.search = q;
		};
		const startCoop = (session) => {
			const g = session.game;
			menus.stop();
			return play(app, { map: g.map, difficulty: g.difficulty, mode: g.mode, modes: g.mode !== "Standard" ? [g.mode] : [] }, session);
		};
		const menus = new Menus({ ...app, canvas, start, startCoop });
		globalThis.btd6 = { menus, profile, pack, model, G, scene };
		return menus.run();
	}
	return play(app, { map: Q.get("map"), difficulty: Q.get("mode") || "Easy", mode: Q.get("modes") || "Standard", modes: (Q.get("modes") || "").split(",").filter(Boolean), startRound: Q.get("round") ? +Q.get("round") - 1 : undefined });
}

// a game: opts { map, difficulty, mode, modes, startRound }; coop: the match (coop.js
// CoopSession), started
async function play(app, opts, coop = null) {
	const { G, pack, scene, data, model, profile } = app;
	const mapName = Object.keys(pack.ix.maps).find((k) => k.toLowerCase() === (opts.map || "tutorial").toLowerCase()) || Object.keys(pack.ix.maps)[0];
	const map = await pack.json(pack.ix.maps[mapName]);
	const mapInst = (await scene.add(map.graph)).asScene();
	const bloonDraw = new BloonDraw(G, pack);
	const mapInfo = pack.ix.game?.maps?.find((m) => m.id === mapName);
	// co-op: the players (slot order), each with their hero; the host's Monkey Knowledge for all
	const players = coop ? coop.game.players : null, me = coop ? coop.me : 0;
	const sim = new Sim(model, map, data, {
		difficulty: opts.difficulty, modes: opts.modes, startRound: opts.startRound, knowledge: coop ? coop.game.mk : profile.d.mk,
		seed: coop?.game.seed, coop: coop ? { players: players.length, areas: coopAreas(pack.ix.coop, mapInfo?.coop ?? 0, players.length) } : null,
	});
	// (the sim acts as this page's player, but while it steps and for others' actions)
	sim.actor = me;
	const towerDraw = new TowerDraw(scene, pack), projDraw = new ProjDraw(scene), fxDraw = new EffectDraw(scene), beamDraw = new BeamDraw(scene);
	// the sim's effects to show: [effect, x, y, rotation, ...]
	sim.fxOut = [];
	// text effects (cash picked up, a farm's income, lives, a crit): [effect, x, y, its text or
	// null (its own), tick it shows] (sim.textOut), waiting in texts
	sim.textOut = [];
	const texts = [];
	const towerFx = (t, k) => { const e = t.def.extra?.fx?.[k]; if (e) fxDraw.spawn(e, t.x, t.y, 0, 0); };
	status.textContent = "";

	// camera: the game's own (ortho, tilted), as Unity builds it
	const cam = pack.ix.camera, camWorld = mat4(), view = mat4(), proj = mat4(), vp = mat4();
	fromTRS(camWorld, [...cam.pos, ...cam.rot, 1, 1, 1]);
	invRigid(view, camWorld);
	for (const i of [2, 6, 10, 14]) view[i] = -view[i]; // Unity's view space looks down -z
	const right = [camWorld[0], camWorld[1], camWorld[2]], up = [camWorld[4], camWorld[5], camWorld[6]], fwd = [camWorld[8], camWorld[9], camWorld[10]];
	const camera = { vp, view, proj, fwd };
	const moabs = new MoabDraw(scene, model, sim);
	moabs.preload();

	const game = {
		sim, model, pack, towerDraw, profile, map: mapName, difficulty: opts.difficulty, mode: opts.mode, coop, me, players,
		home: () => { coop?.leave(); location.href = menusUrl(); }, restart: coop ? null : () => location.reload(),
		towerCost: (id) => model.towerFiles[id]?.cost ?? 0, speed: () => (coop ? (ffOn[me] ? 3 : 1) : speed), autoStart: false,
	};
	game.powers = pack.ix.game?.powers?.length && model.power ? new Powers(sim, model, profile, pack.ix.game.powers) : null;
	const hud = new Hud(G, game);
	hud.world = { scene, vp }; // (its world texts: hud.js worldLayer)
	// the shop: the mode's towers (Primary Only… lock sets, CHIMPS locks the
	// farm), then the player's chosen hero first
	const R = sim.rules, heroOk = (id) => (model.towerFiles[id] && model.heroSet.some((h) => h.id === id) ? id : null);
	const heroes = coop ? players.map((p) => heroOk(p.hero)) : [heroOk(profile.d.hero)], heroId = heroes[me];
	const shopIds = model.towerSet.map((t) => t.id).filter((id) => model.towerFiles[id] && !HIDDEN_TOWERS.has(id) && !R.lockedTowers.includes(id) && !R.lockedSets.includes(setOf(model, id)));
	// (the towers there can be Insta Monkeys of: the shop's, whatever the mode locks)
	game.instaTowers = model.towerSet.map((t) => t.id).filter((id) => model.towerFiles[id] && !HIDDEN_TOWERS.has(id));
	// Geraldo's shop for each player with him as their hero (the HUD shows this page's)
	const shops = [];
	for (let p = 0; p < heroes.length; p++) if (heroes[p] === "Geraldo" && model.geraldoItems) { shops[p] = new GeraldoShop(game, p); await shops[p].load(); }
	game.geraldo = shops[me] || null;
	await hud.load(shopIds, heroId);
	hud.updateUpgradeMarks();
	// the lazy UI pages (portraits, icons) start loading now, not on first draw
	pack.ix.spritePages.forEach((pg, i) => { if (pg.lazy && pg.w === 2048) pack.page(i); });
	// the heroes' 20 levels, loaded once (after the first frames)
	const heroInfo = new Map();
	const heroModel = (id) => { if (!heroInfo.has(id)) heroInfo.set(id, model.hero(id)); return heroInfo.get(id); };
	for (const h of new Set(heroes)) if (h) setTimeout(() => heroModel(h), 1500);

	// the map shows left of the shop: the view's left edge is set so the
	// map's middle is the middle of that part of the screen
	let aspect = 1, viewL = -1, viewR = 1;
	const resize = () => {
		const scale = +Q.get("scale") || Math.min(devicePixelRatio || 1, 1.5);
		canvas.width = Math.round(canvas.clientWidth * scale);
		canvas.height = Math.round(canvas.clientHeight * scale);
		aspect = canvas.width / canvas.height;
		hud.resize(canvas.width, canvas.height);
		const h = cam.size, W = 2 * h * aspect, f = hud.mapArea().w / canvas.width;
		viewL = (-W * f) / 2; viewR = viewL + W;
		ortho(proj, viewL, viewR, -h, h, cam.near, cam.far);
		mul(vp, proj, view);
	};
	addEventListener("resize", resize);
	resize();
	// a point on the screen -> the sim's (x, y): the camera ray onto the ground
	const toSim = (cx, cy) => {
		const rc = canvas.getBoundingClientRect(), fx = (cx - rc.left) / rc.width, ny = 1 - ((cy - rc.top) / rc.height) * 2;
		const h = cam.size, ox = viewL + fx * (viewR - viewL), oy = ny * h;
		const p = [cam.pos[0] + right[0] * ox + up[0] * oy, cam.pos[1] + right[1] * ox + up[1] * oy, cam.pos[2] + right[2] * ox + up[2] * oy];
		const t = -p[1] / fwd[1];
		return [p[0] + fwd[0] * t, -(p[2] + fwd[2] * t)];
	};

	// placing a tower from the shop: its display follows the pointer with its
	// range; a click on the map places it, Escape / right click drops it
	let placing = null, ghost = null, mouse = [0, 0], over = [0, 0], placingPower = null, picking = null, placingInsta = null, placingItem = -1;
	const dropGhost = () => { if (ghost) towerDraw.remove(ghost); ghost = null; placing = null; hud.placing = null; placingPower = null; hud.placingPower = null; picking = null; hud.picking = null; placingInsta = null; hud.placingInsta = null; placingItem = -1; hud.placingItem = -1; };
	let paused = false, speed = 1, acc = 0, ended = false, freeplay = false;
	// co-op: who has fast forward on (the game goes fast once all who are there do)
	const ffOn = coop ? players.map(() => false) : null;

	// ---- what the players do ----
	// Each action is a command { k, p: the player, … }: what it needs loaded first (prep),
	// then done (run, as that player: sim.actor). Alone it's done at once; in co-op it goes
	// to the host, which gives it its tick, and every page does it then (Lockstep).
	const ready = new Map();
	const need = async (key, f) => { if (!ready.has(key)) ready.set(key, await f()); return ready.get(key); };
	const towerKey = (base, tiers) => `t:${base}:${tiers || ""}`;
	const prep = async (c) => {
		switch (c.k) {
			case "place": return c.base === heroes[c.p] ? need("h:" + c.base, () => heroModel(c.base)) : need(towerKey(c.base), () => model.tower(c.base));
			case "insta": await need("u:" + c.base, () => model.upgrades(c.base)); return need(towerKey(c.base, c.tiers), () => model.tower(c.base, c.tiers));
			case "up": return need(towerKey(c.base, c.u.tiers), () => model.tower(c.base, c.u.tiers));
			case "power": return game.powers?.def(c.id);
		}
	};
	const heroOut = (p) => sim.towers.some((t) => t.hero && t.owner === p);
	// (in co-op a player works only their own towers; alone, every one)
	const own = (c) => { const t = sim.towerByUid[c.uid]; return t && (!coop || t.owner === c.p) ? t : null; };
	const mine = (c) => c.p === me;
	const run = {
		// a tower from the shop (free: the ?towers= ones), or the player's hero
		place(c) {
			const hero = c.base === heroes[c.p] ? ready.get("h:" + c.base) : null;
			if (hero && heroOut(c.p)) return null;
			const def = hero ? hero.levels[0] : ready.get(towerKey(c.base));
			if (!def || !sim.canPlace(def, c.x, c.y)) return null;
			const free = c.free && !coop, set = setOf(model, c.base), price = sim.shopPrice(c.base, def.cost, set);
			if (!free && sim.cash < price) return null;
			if (!free) sim.cash -= price;
			sim.registerTower(def);
			const t = sim.addTower(def, c.x, c.y, hero);
			if (!free) { t.spent = price; sim.bought(c.base, set, price); }
			// Empowered Heroes (Monkey Knowledge): heroes start at level 3
			if (hero && sim.mk.has("EmpoweredHeroes")) while (t.hero.level < 3) sim.heroLevelUp(t);
			if (hero) shops[c.p]?.sync();
			if (def.unsupported.length) console.warn(c.base, "not done yet:", def.unsupported.join(", "));
			towerDraw.add(t);
			towerFx(t, "place");
			if (mine(c) && placing === c.base) { dropGhost(); hud.select(t); }
			return t;
		},
		// an Insta Monkey placed (InstaTower): the tower at its tiers, free (one from the player's
		// stock, taken on their page); it's worth what its tiers cost at the mode's prices (it sells
		// as one bought)
		insta(c) {
			const def = ready.get(towerKey(c.base, c.tiers)), ups = ready.get("u:" + c.base);
			if (!def || !sim.canPlace(def, c.x, c.y)) { if (mine(c)) profile.addInsta(c.base, c.tiers); return null; }
			sim.registerTower(def);
			const t = sim.addTower(def, c.x, c.y, null);
			let worth = sim.price(def.cost);
			c.tiers.split("").forEach((k, p) => { for (let i = 0; i < +k; i++) worth += sim.price(ups[p][i]?.cost || 0); });
			t.spent = worth;
			towerDraw.add(t);
			towerFx(t, "place");
			if (mine(c)) { hud.instasChanged?.(); if (placingInsta?.base === c.base && placingInsta.tiers === c.tiers) dropGhost(); hud.select(t); }
			return t;
		},
		// an upgrade (u: its tiers, name, tier, cost; a Paragon's with the cash put in, extra)
		up(c) {
			const t = own(c), def = ready.get(towerKey(c.base, c.u.tiers)), u = c.u;
			if (!t || !def || t.def.base !== c.base) return null;
			// (one path one tier up from what the tower is now, or its Paragon)
			const was = t.def.tiers.split("").map(Number), to = c.u.tiers.split("").map(Number);
			if (!u.paragon && (to.some((k, p) => k < was[p]) || to.reduce((n, k, p) => n + (k - was[p]), 0) !== 1)) return null;
			if (u.paragon) {
				// (the Paragon absorbs the rest of its kind)
				const gone = sim.upgradeParagon(t, def, u.cost, c.extra || 0);
				if (!gone) return null;
				for (const o of gone) { towerDraw.remove(o); if (hud.selected === o) hud.select(null); }
			} else if (!sim.upgradeTower(t, def, sim.upgradeCost(t, u))) return null;
			towerDraw.remove(t);
			towerDraw.add(t);
			towerFx(t, "upgrade");
			if (hud.selected === t) hud.select(t);
			return t;
		},
		sell(c) {
			const t = own(c);
			if (!t || sim.rules.noSell) return;
			towerFx(t, "sell"); sim.sellTower(t); towerDraw.remove(t);
			if (hud.selected === t) hud.select(null);
		},
		target(c) { const t = own(c); if (t) sim.setTargetMode(t, t.target + c.d); },
		// the player's pointer on the map (what a heli on Follow and a Dartling Gunner go for)
		aim(c) { sim.setPointer(c.p, c.x, c.y); },
		// Set Target: a tower's point (Mortar, a Dartling Gunner's Locked, a heli's Lock),
		// or a heli's two patrol points
		pt(c) {
			const t = own(c);
			if (!t) return;
			if (c.patrol) { t.patrol = c.patrol.slice(0, 2); t.patrolAt = 0; }
			else if (sim.pointAllowed(t, c.x, c.y)) t.targetPoint = [c.x, c.y];
		},
		lvl(c) { const t = own(c); if (t?.hero) sim.buyHeroLevel(t); },
		// Go: the next round (fast forward is ff)
		go() { if (!sim.roundActive) sim.startRound(); },
		ff(c) { ffOn[c.p] = !!c.on; speed = players.every((x, i) => ffOn[i] || !sim.present[i]) ? 3 : 1; },
		// an ability: the first of the listed [tower uid, ability] that goes; o: the tower picked
		// for it (the Tech Bot's Link), at: the spot (Ambush Tech)
		ab(c) {
			for (const [uid, k] of c.list) {
				const t = own({ uid, p: c.p });
				if (t && sim.activateAbility(t, k, c.o >= 0 ? sim.towerByUid[c.o] || null : null, c.at || undefined)) return true;
			}
			return false;
		},
		// a power (from the player's stock, taken on their page): instant, or at (x, y)
		power(c) {
			const t = game.powers?.apply(c.id, c.x, c.y) ?? null;
			if (t && t !== true) towerDraw.add(t);
			if (mine(c) && t && placingPower?.id === c.id) dropGhost();
			return t;
		},
		// an item from Geraldo's shop (his owner's), then back to the shop (as EndPlacement does)
		item(c) {
			const S = shops[c.p], r = S?.buy(c.i, c.x, c.y);
			if (!r) return null;
			const fx = r.fx && S.fxOf(r.fx[0]);
			if (fx) fxDraw.spawn(fx, r.fx[1], r.fx[2], 0);
			if (r.gone && hud.selected === r.gone) hud.select(mine(c) ? r.tower : null);
			if (mine(c) && placingItem === c.i) dropGhost();
			return r;
		},
		// an obstacle removed, for its price
		rem(c) { const r = sim.removables[c.i]; if (!sim.sellRemovable(r)) return false; if (hud.removable === r) hud.selectRemovable(null); return true; },
		// co-op: cash given to another player (CoopManager's slider)
		give(c) {
			const v = Math.floor(c.v);
			if (!(v > 0) || c.to === c.p || !sim.present[c.to] || sim.purse[c.p] < v) return false;
			sim.purse[c.p] -= v; sim.purse[c.to] += v;
			hud.coopGiven?.(c.p, c.to, v);
			return true;
		},
		// co-op: a player gone (Simulation.RemovePlayer)
		left(c) {
			sim.playerLeft(c.p);
			if (ffOn) run.ff({ p: c.p, on: false });
			hud.coopLeft?.(c.p);
			if (hud.selected && !sim.towers.includes(hud.selected)) hud.select(null);
		},
	};
	const exec = (c) => {
		const f = run[c.k];
		if (!f) return null;
		const a = sim.actor;
		sim.actor = c.p;
		try { return f(c); } finally { sim.actor = a; }
	};
	const lockstep = (game.lockstep = coop ? new Lockstep(coop, sim, prep, exec) : null);
	// (the host gone, or this player sent away: the game's message, then back to the menus)
	if (coop) coop.hooks.onEnd = (why) => { if (ended) return; hud.coopHud?.say(hud.str(why, "Disconnected")); paused = true; setTimeout(() => game.home(), 4000); };
	// this page's player does c: alone, done now (its result); in co-op, sent (null)
	const act = async (c) => {
		c.p = me;
		await prep(c);
		if (lockstep) { lockstep.send(c); return null; }
		return exec(c);
	};

	// towers: ?towers=DartMonkey@x,y;… places them at the start (alone)
	const place = (base, x, y, free = false) => act({ k: "place", base, x, y, free });
	if (!coop) for (const s of (Q.get("towers") || "").split(";").filter(Boolean)) {
		const [base, at] = s.split("@"), [x, y] = at.split(",").map(Number);
		await place(base, x, y, true);
	}
	// Insta Monkeys (StandardInstaTowerButton.IsAvailable): one in stock, in a mode with powers,
	// of a tower the mode allows
	game.instaUsable = (base, tiers) => !!game.powers?.allowed && profile.insta(base, tiers) > 0 && !sim.isLocked({ base, towerSet: setOf(model, base) });
	game.useInsta = async (base, tiers) => {
		const again = placingInsta?.base === base && placingInsta.tiers === tiers;
		dropGhost();
		hud.select(null);
		if (again || !game.instaUsable(base, tiers)) return;
		const def = await model.tower(base, tiers);
		if (!def) return;
		placingInsta = { base, tiers }; hud.placingInsta = base + tiers;
		const g = { def, x: over[0], y: over[1], rot: 0, anim: [], ghost: true };
		ghost = g;
		await towerDraw.add(g);
		if (ghost !== g) towerDraw.remove(g);
	};
	// (one from the stock once it fits there; given back if it doesn't by its tick)
	const placeInsta = async ({ base, tiers }, x, y) => {
		const def = await model.tower(base, tiers);
		if (!def || !game.instaUsable(base, tiers) || !sim.canPlace(def, x, y) || !profile.useInsta(base, tiers)) return null;
		return act({ k: "insta", base, tiers, x, y });
	};
	// (a press turned into a scroll of the shop: whatever it started is dropped)
	let placeSeq = 0;
	game.cancelPlacing = () => { placeSeq++; dropGhost(); };
	game.startPlacing = async (id) => {
		if (placing === id) { dropGhost(); return; }
		dropGhost();
		hud.select(null);
		if (id === heroId && heroOut(me)) return;
		// (a tower not unlocked yet: its button shows the lock)
		if (id !== heroId && !profile.towerUnlocked(id)) return;
		const seq = ++placeSeq;
		const def = id === heroId ? (await heroModel(id)).levels[0] : await model.tower(id);
		if (seq !== placeSeq) return;
		placing = id; hud.placing = id;
		const g = { def, x: over[0], y: over[1], rot: 0, anim: [], ghost: true };
		ghost = g;
		await towerDraw.add(g);
		if (ghost !== g) towerDraw.remove(g);
	};
	// a power from the PowersMenu: the instant ones at once, a tower power
	// placed like a tower (its display follows the pointer), a track item on the track
	const usePowerAt = async (p, x, y) => {
		const P = game.powers;
		if (!P?.usable(p)) return null;
		await P.def(p.id);
		if (!P.fits(p.id, x, y) || !profile.usePower(p.id)) return null;
		return act({ k: "power", id: p.id, x, y });
	};
	game.usePower = async (p) => {
		const P = game.powers;
		if (!P?.usable(p)) return;
		const d = await P.def(p.id);
		if (d.kind === "instant") { await usePowerAt(p); return; }
		const again = placingPower === p;
		dropGhost();
		hud.select(null);
		if (again) return;
		placingPower = p; hud.placingPower = p.id;
		if (d.kind !== "tower") return;
		const g = { def: d.tower, x: over[0], y: over[1], rot: 0, anim: [], ghost: true };
		ghost = g;
		await towerDraw.add(g);
		if (ghost !== g) towerDraw.remove(g);
	};
	// an item from Geraldo's shop (GeraldoShopMenuItemUi.OnPointerDown, InputManager.PrimeTowerShopItem):
	// a tower item placed like a tower (its model at his level), the rest where the next click is
	game.useItem = async (i) => {
		const S = game.geraldo;
		if (!S || S.state(i) !== AVAILABLE) return;
		const again = placingItem === i;
		dropGhost();
		if (again) return;
		placingItem = i; hud.placingItem = i;
		const it = S.items[i];
		if (it.kind !== "tower") return;
		const g = { def: S.towerDef(it), x: over[0], y: over[1], rot: 0, anim: [], ghost: true };
		ghost = g;
		await towerDraw.add(g);
		if (ghost !== g) towerDraw.remove(g);
	};
	// an ability that needs a tower or a spot picked first (the Tech Bot's Link, Ambush Tech): the next click
	game.pickFor = (t, k, kind) => { dropGhost(); picking = { t, k, kind }; };
	// Set Target (the selected tower's target box, on a mode that takes a point): the next
	// click is its point; a heli on Patrol takes two
	game.setTarget = (t) => { dropGhost(); picking = { t, kind: sim.targetModes(t)[t.target] === "Patrol" ? "patrol" : "point", pts: [] }; hud.picking = picking; };
	game.pickingFor = (t) => (picking && picking.t === t && (picking.kind === "point" || picking.kind === "patrol") ? picking : null);
	// (a tower of this player's that goes for the pointer: its place a few times a second)
	let aimAt = 0;
	const followsPointer = () => sim.towers.some((t) => (!coop || t.owner === me) && ["Follow", "Pointer"].includes(sim.targetModes(t)[t.target]));
	const sendAim = () => {
		const now = performance.now();
		if (now - aimAt < 100 || !followsPointer()) return;
		aimAt = now;
		act({ k: "aim", x: over[0], y: over[1] });
	};
	// the abilities bar's button: uses, its [tower, ability]s (the first that goes)
	game.ability = (uses) => act({ k: "ab", list: uses.map(([t, k]) => [t.uid, k]) });
	// (a Paragon's: its confirm popup first, the game paused (InGame.StopClock; not in co-op);
	// confirmed, with the cash put in: extra)
	game.upgrade = async (t, u, extra = 0, confirmed = false) => {
		if (u.paragon && !confirmed) {
			const price = sim.price(u.cost);
			if (hud.modal || sim.cash < price || !sim.paragonReady(t)) return;
			if (!coop) paused = true;
			dropGhost();
			hud.showConfirm(t, u, price);
			return;
		}
		// (the tower's tiers with this path one up: an upgrade list's tiers are its path's alone)
		const tiers = u.paragon ? u.tiers : t.def.tiers.split("").map((k, p) => (p === u.path ? String(u.tier) : k)).join("");
		return act({ k: "up", uid: t.uid, base: t.def.base, u: { tiers, name: u.name, tier: u.tier, cost: u.cost, paragon: !!u.paragon }, extra });
	};
	// the shop's Upgrades button (InGame.ShowUpgradeTree): the selected tower's UpgradeScreen
	// (else the shop's first tower's) over the game, which waits while it's up (not in co-op);
	// its Back comes back. A locked upgrade's arrow opens it on that upgrade (sel)
	let upScreen = null, upOpen = false, upPaused = false;
	// a rank reached in the game (as each round ends and at its end): the game's own level-up screens
	// over it (LevelUpUI, its Monkey Money, Knowledge points, a tower pick: Menus.rankUpInGame), the
	// game held while they're up (not in co-op). A picked tower is in the shop at once (the HUD's
	// lock marks follow the profile); a pick left unclaimed stays owed for the main menu
	let popMenus = null, rankOpen = false, rankBusy = false, rankPaused = false;
	const rankCheck = async () => {
		if (rankBusy || rankOpen) return;
		rankBusy = true;
		try {
			popMenus ||= new Menus({ ...app, canvas });
			if (await popMenus.rankUpInGame()) { rankPaused = !coop && !paused; rankOpen = true; game.hold(); }
		} catch (e) { console.error("btd6: rank up", e); } finally { rankBusy = false; }
	};
	game.rankCheck = rankCheck;
	game.closeRank = () => { rankOpen = false; if (rankPaused && !upOpen) paused = false; rankPaused = false; hud.updateUpgradeMarks(); };
	game.openUpgrades = async (base = null, sel = null) => {
		if (upOpen || rankOpen || hud.modal || (ended && !freeplay)) return;
		const t = hud.selected;
		const id = base || (t && !t.hero && model.towerFiles[t.def.base] ? t.def.base : hud.buttons.find((b) => !b.hero && profile.towerUnlocked(b.id))?.id);
		if (!id) return;
		dropGhost();
		upOpen = true;
		upPaused = !coop && !paused;
		if (upPaused) paused = true;
		upScreen ||= new Menus({ ...app, canvas });
		upScreen.onLeave = game.closeUpgrades;
		try { await upScreen.openInGame(id, sel); } catch (e) { console.error("btd6: upgrades", e); game.closeUpgrades(); }
	};
	game.closeUpgrades = () => {
		upOpen = false;
		if (upPaused) paused = false;
		upPaused = false;
		hud.updateUpgradeMarks();
	};
	game.sell = (t) => { if (t && !sim.rules.noSell) act({ k: "sell", uid: t.uid }); };
	game.cycleTarget = (t, d) => { if (t) act({ k: "target", uid: t.uid, d }); };
	game.buyHeroLevel = (t) => { if (t?.hero) act({ k: "lvl", uid: t.uid }); };
	game.sellRemovable = (r) => { act({ k: "rem", i: sim.removables.indexOf(r) }); return true; };
	game.giveCash = (to, v) => act({ k: "give", to, v });
	// Go: starts the next round; during one it toggles fast forward
	game.go = () => {
		if (ended && !freeplay) return;
		if (!sim.roundActive) act({ k: "go" });
		else if (coop) act({ k: "ff", on: !ffOn[me] });
		else speed = speed === 1 ? 3 : 1;
	};
	// the pause menu; the end of the game (victory once the mode's last round
	// is done, defeat at 0 lives) and its rewards (co-op: the game goes on behind it)
	const names = () => `${hud.str(mapName)} - ${hud.str(game.difficulty)} - ${hud.str("Mode " + game.mode, game.mode)}`;
	game.pauseMenu = () => { if (hud.modal) return; if (!coop) paused = true; dropGhost(); hud.showPause(names()); };
	game.resume = () => { hud.closeOverlay(); paused = false; };
	// (the game held for a screen of the HUD's own: a reward)
	game.hold = () => { if (!coop) paused = true; dropGhost(); };
	game.freeplay = () => { freeplay = true; paused = false; };
	// tower XP goes to the save as each round ends (as the game does), and the player's rank with it
	// (co-op: this page's player's towers)
	const xpGiven = new Map();
	let popsGiven = 0;
	const giveXp = () => {
		if (game.mode === "Sandbox") return;
		const add = new Map();
		for (const [base, x] of sim.xp) { const d = x - (xpGiven.get(base) || 0); if (d > 0) { add.set(base, d); xpGiven.set(base, x); } }
		if (add.size) profile.addXp(add);
		// (the game's pops: toward the goal tower picked in the Gift Box)
		const dp = sim.pops - popsGiven;
		popsGiven = sim.pops;
		profile.addGoalPops(dp, profile.rank(pack.ix.game?.ranks || []).rank);
		rankCheck();
	};
	// InGame.CheckAndGiftInsta: each 100th round done (not in Sandbox) gives a random Insta
	// Monkey of the mode's tower set (Primary/Military/Magic Only), its tier by the map's
	// difficulty at round 100 (Beginner 0-1, Intermediate 1-2, Advanced 4 at 20 % else 3 at
	// 62.5 % else 2, Expert 4 at 30 % else 3), at 200 on 4 at 35 % else 3
	const gifted = new Set();
	const giftInsta = (done) => {
		if (game.mode === "Sandbox" || (done + 1) % 100 || gifted.has(done)) return;
		gifted.add(done);
		const r = Math.random, md = mapInfo?.difficulty ?? 0;
		let tier;
		if (done < 101) tier = md === 1 ? 1 + Math.floor(r() * 2) : md === 2 ? (r() >= 0.8 ? 4 : r() >= 0.375 ? 3 : 2) : md === 3 ? (r() >= 0.7 ? 4 : 3) : Math.floor(r() * 2);
		else tier = r() >= 0.65 ? 4 : 3;
		const set = { MagicOnly: 4, PrimaryOnly: 1, MilitaryOnly: 2 }[game.mode] || 0;
		const ids = model.towerSet.map((t) => t.id).filter((id) => model.towerFiles[id] && !HIDDEN_TOWERS.has(id) && (!set || setOf(model, id) === set));
		if (!ids.length) return;
		let g = null;
		for (let i = 0; i < 50 && !g; i++) { const x = randomInsta(ids, tier); if (model.hasTiers(x.base, x.tiers)) g = x; }
		if (!g) return;
		g.isNew = !profile.instaTiers(g.base).includes(g.tiers);
		profile.addInsta(g.base, g.tiers);
		hud.gifts.push(g);
	};
	// (Auto Start: the next round once one ends; in co-op the host's)
	const prevEvent = sim.onEvent;
	sim.onEvent = (kind, a, b) => {
		if (prevEvent) prevEvent(kind, a, b);
		if (kind === "roundEnd") {
			for (const S of shops) S?.roundEnd();
			giveXp(); giftInsta(a);
			hud.updateUpgradeMarks();
			if (game.autoStart && !(sim.won && !freeplay) && (!coop || coop.isHost)) setTimeout(() => { if (!sim.roundActive && !paused) act({ k: "go" }); }, 0);
		}
	};
	// a hero's level: its upgrade effect (HeroUpgradeEffect, "Level Up!"), Geraldo's stock
	const gameEvent = sim.onEvent;
	sim.onEvent = (kind, a, b) => {
		gameEvent(kind, a, b);
		if (kind === "heroLevel") { for (const S of shops) S?.sync(); const t = sim.towerByUid[a]; if (t) towerFx(t, "upgrade"); }
	};
	const finish = (won) => {
		ended = true;
		dropGhost();
		hud.select(null);
		giveXp();
		if (!won) { if (!coop) paused = true; hud.showDefeat({ round: sim.round + 1 }); return; }
		// Monkey Money by the map's difficulty and the mode's, a fifth of it for a
		// map won before (or co-op); Sandbox gives none
		const repeat = !!coop || profile.hasMedal(mapName, game.difficulty, game.mode);
		// (Mo' Monkey Money, Monkey Knowledge: 10 % more)
		const mo = coop ? !sim.rules.noKnowledge && [...(profile.d.mk || [])].includes("MoMonkeyMoney") : sim.mk.has("MoMonkeyMoney");
		const mm = game.mode === "Sandbox" ? 0 : Math.floor(mmReward(mapInfo?.difficulty ?? 0, game.difficulty, game.mode, repeat) * (mo ? 1.1 : 1));
		if (mm) profile.addMonkeyMoney(mm);
		if (game.mode !== "Sandbox") profile.medal(mapName, game.difficulty, game.mode);
		if (game.mode !== "Sandbox" && !/tutorial/i.test(mapName)) {
			reportProfile(profile, pack.ix.game?.maps);
			if (coop) achievements(["51", ...(players?.length === 4 ? ["52"] : players?.length === 3 ? ["53"] : [])]);
		}
		const on = game.mode === "Standard" ? hud.str(game.difficulty) : hud.str("Mode " + game.mode, game.mode);
		const body = hud.str("Victory Body", "Congratulations! You completed this track on: {0}").replace("{0}", on);
		hud.showVictory({ body, mm, freeplay: true }); // freeplay never runs out (Sim.freeplayRound)
	};
	const towerAt = (x, y) => {
		let best = null, bd = Infinity;
		for (const t of sim.towers) { const d = Math.hypot(t.x - x, t.y - y); if (d < Math.max(6, t.def.radius) + 2 && d < bd) { bd = d; best = t; } }
		return best;
	};
	const pixel = (e) => { const rc = canvas.getBoundingClientRect(); return [((e.clientX - rc.left) / rc.width) * canvas.width, ((e.clientY - rc.top) / rc.height) * canvas.height]; };
	canvas.addEventListener("contextmenu", (e) => e.preventDefault());
	canvas.addEventListener("pointermove", (e) => {
		if (upOpen || rankOpen) return;
		mouse = pixel(e);
		over = toSim(e.clientX, e.clientY);
		if (ghost) { ghost.x = over[0]; ghost.y = over[1]; }
		sendAim();
		hud.hoverAt(mouse[0], mouse[1]);
		if (e.buttons & 1) hud.drag(mouse[0], mouse[1]);
	});
	canvas.addEventListener("pointerdown", (e) => {
		canvas.focus();
		const px = pixel(e);
		if (rankOpen) { if (e.button === 0 && popMenus.popup) popMenus.click(px[0], px[1]); return; }
		if (upOpen) { if (e.button === 0 && upScreen?.cur) upScreen.click(px[0], px[1]); return; }
		if (e.button === 2) { dropGhost(); hud.select(null); return; }
		if (hud.click(px[0], px[1])) return;
		if (hud.overPanel(px[0], px[1])) return;
		const [x, y] = toSim(e.clientX, e.clientY);
		if (placingInsta) { const pi = placingInsta; placeInsta(pi, x, y).then((t) => { if (t && placingInsta === pi) { dropGhost(); hud.select(t); } }); return; }
		// (Geraldo's item: bought there or nothing)
		if (placingItem >= 0) {
			const S = game.geraldo, i = placingItem;
			if (S && S.state(i) === AVAILABLE && S.check(i, x, y)) act({ k: "item", i, x, y });
			return;
		}
		if (placing) { const id = placing; place(id, x, y).then((t) => { if (t && placing === id) { dropGhost(); hud.select(t); } }); return; }
		if (picking && (picking.kind === "point" || picking.kind === "patrol")) {
			const P = picking;
			if (P.kind === "patrol") P.pts.push([x, y]);
			if (P.kind === "point") act({ k: "pt", uid: P.t.uid, x, y });
			else if (P.pts.length >= 2) act({ k: "pt", uid: P.t.uid, patrol: P.pts });
			else return;
			picking = null; hud.picking = null;
			return;
		}
		if (picking) {
			const { t, k, kind } = picking;
			picking = null;
			if (kind === "tower") { const o = towerAt(x, y); if (o) act({ k: "ab", list: [[t.uid, k]], o: o.uid }); }
			else act({ k: "ab", list: [[t.uid, k]], o: -1, at: [x, y] });
			return;
		}
		if (placingPower) {
			const p = placingPower;
			usePowerAt(p, x, y).then((t) => { if (t && placingPower === p) dropGhost(); });
			return;
		}
		const t = towerAt(x, y);
		hud.select(t);
		// an obstacle there: its RemovablePanel (remove it, for its price)
		hud.selectRemovable(t ? null : sim.removableAt(x, y));
	});
	canvas.addEventListener("pointerup", () => { hud.press = null; });
	canvas.addEventListener("wheel", (e) => { if (upOpen) return; const px = pixel(e); if (hud.wheel(px[0], px[1], e.deltaY * 2)) e.preventDefault(); }, { passive: false });

	// ?bench=N: N bloons of every kind spread along the on-screen path, no leaks
	// (?moabs=N adds N MOAB-class bloons, every kind but bosses, in turn)
	const bench = coop ? 0 : +Q.get("bench") || 0, benchMoabs = coop ? 0 : +Q.get("moabs") || 0;
	if (bench || benchMoabs) {
		const only = Q.get("only") && new RegExp(`^(${Q.get("only")})$`);
		const ok = (b) => !b.id.startsWith("Test") && !b.isBoss && (!only || only.test(b.id));
		const types = model.bloons.map((b, i) => i).filter((i) => model.bloons[i].sprite !== null && ok(model.bloons[i]));
		const big = model.bloons.map((b, i) => i).filter((i) => model.bloons[i].sprite === null && model.bloons[i].graph !== null && ok(model.bloons[i]));
		const p = sim.paths[0], span = p.leakDist - p.spawnDist;
		const add = (t, d) => { const i = sim.bloons.add(t, model.bloons[t].speed / 60, model.bloons[t].maxHealth, 0, d, model.bloons[t].rotates ? 0 : 180); sim.bloons.lin[i] = sim.lineage.make(sim.bloons.id[i], -1); sim.place(i); };
		for (let k = 0; k < bench && types.length; k++) add(types[k % types.length], p.spawnDist + (k / bench) * span);
		for (let k = 0; k < benchMoabs && big.length; k++) add(big[k % big.length], p.spawnDist + (k / benchMoabs) * span);
		sim.lives = Infinity;
	} else if (Q.has("autostart") && !coop) sim.startRound();

	let last = performance.now(), frames = 0, fpsT = last, fps = 0, simMs = 0, cpuMs = 0;
	addEventListener("keydown", (e) => {
		if (e.target instanceof HTMLInputElement) return;
		if (rankOpen) return;
		if (upOpen) { if (e.code === "Escape" || e.code === "Backspace") upScreen?.back(); return; }
		// the game's default hotkeys: Space plays / fast-forwards, , . / buy
		// the three paths' upgrades, Tab changes targeting, Backspace sells
		const t = hud.selected;
		// Escape: drops what is being placed or selected, else opens (or closes) the pause menu
		if (e.code === "Escape") {
			if (hud.modal) { if (hud.modal === hud.overlays?.PauseScreenUI) game.resume(); return; }
			if (placing || placingPower || picking || t) { dropGhost(); hud.select(null); return; }
			game.pauseMenu();
			return;
		}
		if (hud.modal) return;
		if (e.code === "Space") { e.preventDefault(); game.go(); return; }
		// 1-9, 0: the abilities bar's buttons
		const dig = /^Digit(\d)$/.exec(e.code);
		if (dig) { hud.useAbility((+dig[1] + 9) % 10); return; }
		if (e.code === "KeyU" && heroId) { game.startPlacing(heroId); return; }
		if (t?.hero && e.code === "Comma") { game.buyHeroLevel(t); return; }
		if (t && !t.hero && ["Comma", "Period", "Slash"].includes(e.code)) { const r = hud.rows[["Comma", "Period", "Slash"].indexOf(e.code)]; if (r?.nextDef) game.upgrade(t, r.nextDef); return; }
		if (t && e.code === "Tab") { e.preventDefault(); game.cycleTarget(t, e.shiftKey ? -1 : 1); return; }
		if (t && (e.code === "Backspace" || e.code === "Delete")) { game.sell(t); return; }
		const id = HOTKEYS[e.code];
		if (id && hud.buttons.some((b) => b.id === id)) game.startPlacing(id);
	});
	// 2D displays on one sorting layer and order draw back to front by
	// camera depth (Unity's orthographic transparency sort): further up the
	// screen first. A counting sort on depth in 1/16-unit steps keeps it O(n).
	const DEPTH_BINS = 4096, binOf = (z) => Math.min(DEPTH_BINS - 1, Math.max(0, ((128 - z) * 16) | 0));
	const count = new Uint32Array(DEPTH_BINS + 1);
	let order = new Uint32Array(4096), bin = new Uint16Array(4096), xs = new Float32Array(4096 * 2);
	const fill = (out) => {
		const B = sim.bloons, P = sim.projectiles, a = acc / TICK, nb = B.n, total = nb + P.n;
		if (total > order.length) { const c = Math.max(total, order.length * 2); order = new Uint32Array(c); bin = new Uint16Array(c); xs = new Float32Array(c * 2); }
		count.fill(0);
		for (let i = 0; i < nb; i++) {
			if (!B.alive[i] || model.bloons[B.type[i]].sprite === null) { bin[i] = 0xffff; continue; }
			sim.paths[B.path[i]].at(B.prev[i] + (B.dist[i] - B.prev[i]) * a, xs, i * 2);
			const b = (bin[i] = binOf(-xs[i * 2 + 1])); // world z
			count[b + 1]++;
		}
		for (let p = 0; p < P.n; p++) {
			const k = nb + p, d = sim.projDefs[P.def[p]];
			if (!P.alive[p] || !d.sprite) { bin[k] = 0xffff; continue; }
			xs[k * 2] = P.px[p] + (P.x[p] - P.px[p]) * a; xs[k * 2 + 1] = P.py[p] + (P.y[p] - P.py[p]) * a;
			const b = (bin[k] = binOf(-xs[k * 2 + 1]));
			count[b + 1]++;
		}
		for (let b = 0; b < DEPTH_BINS; b++) count[b + 1] += count[b];
		for (let i = 0; i < total; i++) if (bin[i] !== 0xffff) order[count[bin[i]]++] = i;
		const n = count[DEPTH_BINS - 1];
		for (let k = 0; k < n; k++) {
			const i = order[k], o = k * STRIDE;
			out[o] = xs[i * 2]; out[o + 2] = -xs[i * 2 + 1];
			out[o + 1] = i < nb ? sim.paths[B.path[i]].height(B.prev[i] + (B.dist[i] - B.prev[i]) * a) : 0;
			out[o + 4] = 1; out[o + 5] = 1; out[o + 6] = 1; out[o + 7] = 1;
			// (tsc: the track's scale there, PathPointInfo)
			if (i < nb) { out[o + 3] = model.bloons[B.type[i]].sprite; out[o + 8] = 0; out[o + 9] = B.tsc[i]; out[o + 10] = B.tsc[i]; }
			else {
				const p = i - nb, d = sim.projDefs[P.def[p]], ps = d.pierceSprites;
				const s = ps ? ps[Math.max(0, Math.min(ps.length - 1, Math.ceil(P.pierce[p]) - 1))] : d.sprite;
				// sim rotation r heads (sin r, cos r) and the sim's +y is down the
				// screen, so a sprite drawn pointing up turns 180 + r on screen
				out[o + 3] = s.sprite; out[o + 8] = s.rot + 180 + P.rot[p]; out[o + 9] = s.sx; out[o + 10] = s.sy;
			}
		}
		return n;
	};
	// what the map shows when an obstacle goes (sim.mapFx): objects switched
	// on or off, Animator triggers, the removal animations
	let mapT = 0;
	const timed = [], spins = [];
	const later = (s, fn) => (s > 0 ? timed.push([mapT + s, fn]) : fn());
	const animator = () => (mapInst.animation ||= new Animation(mapInst, scene.clips));
	// (the Animator at or below node i that has the trigger: PlayAnimationOnRemoveableSold.FindAnimator)
	// (then the post label once its first state has played: PlayAnimationAction's postTriggerLabel)
	const trigger = (i, name, post = "") => {
		for (let j = i; j >= 0 && j < mapInst.end[i]; j++) {
			const t = mapInst.nodes[j].anim?.trig;
			if (!t?.[name]) continue;
			animator().trigger(j, name, scene.clips);
			const c = scene.clips.get(t[name][0]?.[0]?.c);
			if (post && t[post]) later(c ? (c.stop - c.start) / (t[name][0][0].s || 1) : 0, () => animator().trigger(j, post, scene.clips));
			return;
		}
	};
	const showAt = (i, on) => { if (i >= 0) mapInst.setOn(i, on); };
	const mapFx = (dt) => {
		for (const e of sim.mapFx.splice(0)) {
			switch (e[0]) {
				case "hide": later(e[2], () => showAt(e[1], false)); break;
				case "show": if (Array.isArray(e[1])) later(e[3], () => e[1].forEach((i) => showAt(i, !!e[2]))); else later(e[2], () => showAt(e[1], true)); break;
				case "trigger": trigger(e[1], e[2], e[3]); break;
				// (RotateModelAction: a model turns about its own axis with the area, x its speedOffset)
				case "spin": for (const [n, k, ax] of e[1].models) if (n >= 0) spins.push({ n, k, ax, R: e[1], base: Array.from(mapInst.trs.subarray(n * 10 + 3, n * 10 + 7)) }); break;
				case "anim": {
					const [, at, id, pf, pos, rot, len] = e;
					if (pf < 0) { if (at >= 0 && id) trigger(at, id); break; }
					// (the game makes a copy of the prefab there; here the scene's own one is moved there for the clip's length)
					if (pos) placeNode(pf, pos, rot);
					for (let p = pf; p >= 0; p = mapInst.nodes[p].parent) if (!mapInst.active[p]) mapInst.setOn(p, true);
					if (id) trigger(at >= 0 ? at : pf, id);
					later(len, () => showAt(pf, false));
					break;
				}
			}
		}
		for (let k = spins.length - 1; k >= 0; k--) {
			const { n, k: m, ax, R, base } = spins[k], h = (R.deg * m * Math.min(1, R.p) * Math.PI) / 360, sn = Math.sin(h);
			const [bx, by, bz, bw] = base, [qx, qy, qz, qw] = [ax[0] * sn, ax[1] * sn, ax[2] * sn, Math.cos(h)];
			mapInst.trs.set([bw * qx + bx * qw + by * qz - bz * qy, bw * qy - bx * qz + by * qw + bz * qx, bw * qz + bx * qy - by * qx + bz * qw, bw * qw - bx * qx - by * qy - bz * qz], n * 10 + 3);
			mapInst.update(n, mapInst.end[n]);
			if (R.p >= 1) spins.splice(k, 1);
		}
		mapT += dt;
		for (let k = timed.length - 1; k >= 0; k--) if (timed[k][0] <= mapT) { const fn = timed[k][1]; timed.splice(k, 1); fn(); }
	};
	// node i's local position and rotation for a world position and Euler
	// rotation (Unity's Z, X, Y order), under its parent (rigid)
	const placeNode = (i, pos, rot) => {
		const p = mapInst.nodes[i].parent, W = mapInst.world, o = i * 10;
		const r = rot.map((a) => (a * Math.PI) / 360), [sx, sy, sz] = r.map(Math.sin), [cx, cy, cz] = r.map(Math.cos);
		// q = qy * qx * qz
		let q = [cy * sx * cz + sy * cx * sz, sy * cx * cz - cy * sx * sz, cy * cx * sz - sy * sx * cz, cy * cx * cz + sy * sx * sz];
		let v = pos;
		if (p >= 0) {
			const b = p * 16, d = [pos[0] - W[b + 12], pos[1] - W[b + 13], pos[2] - W[b + 14]];
			// (the parent's rotation columns, unscaled)
			const c = [0, 4, 8].map((k) => { const x = [W[b + k], W[b + k + 1], W[b + k + 2]], l = Math.hypot(...x) || 1; return [x[0] / l, x[1] / l, x[2] / l, l]; });
			v = c.map((x) => (x[0] * d[0] + x[1] * d[1] + x[2] * d[2]) / x[3]);
			const m = [c[0][0], c[1][0], c[2][0], c[0][1], c[1][1], c[2][1], c[0][2], c[1][2], c[2][2]];
			const pw = Math.sqrt(Math.max(0, 1 + m[0] + m[4] + m[8])) / 2, f = 1 / (4 * pw || 1);
			const pq = [(m[7] - m[5]) * f, (m[2] - m[6]) * f, (m[3] - m[1]) * f, pw];
			// local = inverse(parent) * q
			const [ax, ay, az, aw] = [-pq[0], -pq[1], -pq[2], pq[3]], [bx, by, bz, bw] = q;
			q = [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
		}
		mapInst.trs.set([...v, ...q], o);
		mapInst.update(i, mapInst.end[i]);
	};
	// the clock: alone, the ticks the time since the last frame makes; in co-op the lockstep's
	// (the host's page sets the pace, the others keep up with it), going on while the page is
	// hidden (its effects dropped: nothing shows them)
	const advance = (dt) => {
		if (!lockstep) { if (!paused) acc += dt * speed; while (acc >= TICK) { sim.step(); acc -= TICK; } return; }
		acc += dt * speed;
		acc = Math.max(0, acc - lockstep.advance(Math.floor(acc / TICK)) * TICK);
		if (lockstep.waiting) acc = Math.min(acc, TICK);
	};
	if (coop) coop.ticker = hiddenTicker((dt) => { advance(dt); sim.fxOut.length = 0; sim.textOut.length = 0; });
	const gl = G.gl;
	let fxFault = false;
	const frame = (now) => {
		coop?.ticker?.frame();
		const f0 = performance.now();
		const dt = Math.min(0.1, (now - last) / 1000);
		last = now;
		const t0 = performance.now();
		advance(dt);
		if (!ended && !bench && sim.lives <= 0) finish(false);
		else if (!ended && sim.won && !sim.roundActive) finish(true);
		towerDraw.sync(sim);
		if (bench) { const p = sim.paths[0]; for (let i = 0; i < sim.bloons.n; i++) if (sim.bloons.dist[i] > p.leakDist - 30) sim.bloons.dist[i] = sim.bloons.prev[i] = p.spawnDist; }
		simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		// (the Upgrades screen: its backdrop covers the game, which isn't drawn)
		if (upOpen && upScreen?.cur && upScreen.menuBg(upScreen.cur.name)) {
			sim.fxOut.length = 0; sim.textOut.length = 0;
			upScreen.drawOver();
			requestAnimationFrame(frame);
			return;
		}
		mapFx(dt);
		mapInst.animate(dt);
		moabs.update(acc / TICK, dt);
		towerDraw.update(dt * speed);
		// (shown only: a fault here leaves the game and the rest of the frame going)
		try {
			projDraw.update(sim, acc / TICK, dt * speed);
			const fo = sim.fxOut;
			for (let i = 0; i < fo.length; i += 4) fxDraw.spawn(fo[i], fo[i + 1], fo[i + 2], fo[i + 3]);
			// text effects once due (a banana's "+$" once it's picked up): the effect with its text
			const to = sim.textOut;
			for (let i = 0; i < to.length; i += 5) texts.push(to.slice(i, i + 5));
			to.length = 0;
			for (let i = 0; i < texts.length; ) {
				const c = texts[i];
				if (c[4] > sim.tick) { i++; continue; }
				fxDraw.spawn(c[0], c[1], c[2], 0, undefined, c[3], camWorld);
				texts[i] = texts[texts.length - 1]; texts.pop();
			}
			fxDraw.update(dt * speed);
			beamDraw.update(sim, dt * speed);
		} catch (e) {
			if (!fxFault) { fxFault = true; console.error("btd6: effects", e); }
		}
		sim.fxOut.length = 0;
		scene.draw(camera);
		bloonDraw.draw(vp, right, up, sim.bloons.n + sim.projectiles.n, fill);
		hud.update();
		const rangeOf = ghost || hud.selected;
		hud.range = rangeOf ? { x: rangeOf.x, y: rangeOf.y, r: rangeOf.ghost ? rangeOf.def.range : sim.rangeOf(rangeOf, rangeOf.def.range), bad: !!ghost && (placingItem >= 0 ? !game.geraldo.check(placingItem, ghost.x, ghost.y) : !sim.canPlace(ghost.def, ghost.x, ghost.y)), vp } : null;
		hud.draw();
		if (upOpen && upScreen?.cur) upScreen.drawOver();
		if (rankOpen) { if (popMenus.popup) popMenus.drawPopup(); else game.closeRank(); }
		cpuMs = cpuMs * 0.9 + (performance.now() - f0) * 0.1;
		frames++;
		if (now - fpsT > 500) { fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now; }
		if (Q.has("dev")) dev.textContent = `${fps.toFixed(0)} fps  cpu ${cpuMs.toFixed(2)} ms  sim ${simMs.toFixed(2)} ms  bloons ${sim.bloons.n}  darts ${sim.projectiles.n}  round ${sim.round + 1}  lives ${sim.lives}  $${Math.floor(sim.cash)}  pops ${sim.pops}  x${speed}${sim.won ? "  WON" : sim.lives <= 0 ? "  LOST" : ""}`;
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
	globalThis.btd6 = { sim, scene, pack, model, G, camera, hud, game, mapInst, moabs, towerDraw, place, toSim, pause: (v = !paused) => (paused = v), coop, lockstep, act, exec };
}

// MOAB-class bloons: their 3D displays as graph instances (one per bloon,
// reused when it pops or leaks), placed as UnityDisplayNode does:
// position (x, 0, -y), rotation AngleAxis(180 - r, up)
class MoabDraw {
	constructor(scene, model, sim) {
		this.scene = scene; this.model = model; this.sim = sim;
		this.live = new Map(); // bloon id -> instance
		this.free = new Map(); // graph -> idle instances
		this.frame = 0;
		this.xy = new Float32Array(2);
	}
	// the regular MOAB classes load up front, bosses when they first appear
	preload() { for (const b of this.model.bloons) if (b.isMoab && !b.isBoss && b.graph !== null) this.scene.prepare(b.graph); }
	take(graph) {
		const f = this.free.get(graph);
		if (f && f.length) { const i = f.pop(); i.visible = true; return i; }
		if (!this.scene.ready.has(graph)) { this.scene.prepare(graph); return null; }
		return this.scene.instantiate(graph);
	}
	give(inst) {
		inst.visible = false;
		const list = this.free.get(inst.graph) || [];
		list.push(inst);
		this.free.set(inst.graph, list);
	}
	update(a, dt) {
		const B = this.sim.bloons, bl = this.model.bloons, f = ++this.frame, xy = this.xy;
		for (let i = 0; i < B.n; i++) {
			const m = bl[B.type[i]];
			if (!B.alive[i] || m.sprite !== null || m.graph === null) continue;
			const id = B.id[i];
			let inst = this.live.get(id);
			// a BFB that popped into a MOAB keeps its id: swap the display
			if (inst && inst.graph !== m.graph) { this.give(inst); this.live.delete(id); inst = null; }
			if (!inst) { inst = this.take(m.graph); if (!inst) continue; this.live.set(id, inst); }
			inst.seen = f;
			const P = this.sim.paths[B.path[i]], dd = B.prev[i] + (B.dist[i] - B.prev[i]) * a;
			P.at(dd, xy, 0);
			if (B.flags[i] & F_HELD) { xy[0] = B.x[i]; xy[1] = B.y[i]; } // (a grapple pulling it in)
			let d = (B.rot[i] - B.prevRot[i]) % 360;
			if (d > 180) d -= 360; else if (d < -180) d += 360;
			const r = ((180 - (B.prevRot[i] + d * a)) * Math.PI) / 180, k = B.tsc[i], c = Math.cos(r) * k, s = Math.sin(r) * k, R = inst.root;
			R[0] = c; R[2] = -s; R[5] = k; R[8] = s; R[10] = c; R[12] = xy[0]; R[13] = P.height(dd); R[14] = -xy[1];
			inst.update();
			inst.animate(dt);
		}
		for (const [id, inst] of this.live) {
			if (inst.seen === f) continue;
			this.give(inst);
			this.live.delete(id);
		}
	}
}

boot().catch((e) => { console.error(e); status.textContent = `Couldn't start: ${e.message}`; });
