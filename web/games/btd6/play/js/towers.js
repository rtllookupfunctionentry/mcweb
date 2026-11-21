// Towers' 3D displays: one graph instance per tower, placed as
// UnityDisplayNode does (position (x, 0, -y), rotation AngleAxis(180 - r,
// up)), animated by its MonkeyAnimationController's states when the sim
// asks for them (the weapon's animation, the place animation…). A tower with
// an air unit (the Ace's plane, the heli) has a second instance for it, at
// the air unit's place and turn; an attack's display (a gun, a turret, arms)
// one that turns with the attack, and the tower's other displays (a base, an
// ability's part) ones that turn with the tower.
import { MonkeyAnimator } from "./anim.js";

export class TowerDraw {
	constructor(scene, pack) {
		this.scene = scene; this.pack = pack;
		this.shown = new Map(); // sim tower -> { inst, anim, graph, air, extras, def }
		this.pending = new Set(); // towers whose displays are loading
	}
	async instance(graph) {
		const inst = await this.scene.add(graph);
		let anim = null;
		inst.nodes.forEach((nd, i) => {
			for (const s of nd.scripts || []) if (s.type === "MonkeyAnimationController" && s.on) anim = { node: i, data: s.data };
		});
		if (anim) {
			const ids = new Set(), clips = new Map();
			for (const k of ["animationStates", "placementConfigs", "attackIdleConfigs", "IdleVariants"]) for (const c of anim.data[k] || []) if (c.animationClip?.clip != null) ids.add(c.animationClip.clip);
			await Promise.all([...ids].map(async (id) => clips.set(id, await this.pack.clip(id))));
			anim = new MonkeyAnimator(inst, anim.node, anim.data, clips);
		}
		return { inst, anim };
	}
	async add(t) {
		this.pending.add(t);
		const graph = t.def.graph, airGraph = t.def.air?.graph ?? null;
		const ex = [];
		for (const ad of t.def.attacks || []) for (const x of ad.displays || []) ex.push({ x, ad });
		for (const x of t.def.extra?.displays || []) ex.push({ x, ad: null });
		const [main, air, extras] = await Promise.all([graph === null || graph === undefined ? null : this.instance(graph), airGraph === null ? null : this.instance(airGraph),
			Promise.all(ex.map(async (e) => ({ ...e, ...(await this.instance(e.x.graph)) })))]);
		this.pending.delete(t);
		this.shown.set(t, { inst: main?.inst ?? null, anim: main?.anim ?? null, graph, air, extras, def: t.def });
	}
	drop(inst) {
		if (!inst) return;
		inst.visible = false;
		const L = this.scene.instances, i = L.indexOf(inst);
		if (i >= 0) L.splice(i, 1);
	}
	remove(t) {
		const d = this.shown.get(t);
		if (!d) return;
		this.drop(d.inst);
		this.drop(d.air?.inst);
		for (const e of d.extras) this.drop(e.inst);
		this.shown.delete(t);
	}
	// the sim's towers and the shown ones in step: sub-towers (sentries, the
	// phoenix…) come and go, a hero's level can change its display
	sync(sim) {
		for (const t of sim.towers) {
			if (this.pending.has(t)) continue;
			const d = this.shown.get(t);
			if (!d) this.add(t);
			else if (d.graph !== t.def.graph || d.def !== t.def) { this.remove(t); this.add(t); }
		}
		for (const t of this.shown.keys()) if (!t.ghost && sim.towerByUid[t.uid] !== t) this.remove(t);
	}
	update(dt) {
		for (const [t, d] of this.shown) {
			while (t.anim.length) { const s = t.anim.shift(); if (d.anim) d.anim.play(s); if (d.air?.anim) d.air.anim.play(s); for (const e of d.extras) if (e.anim) e.anim.play(s); }
			if (d.inst) this.put(d.inst, t.x, t.y, t.rot);
			if (d.anim) d.anim.update(dt);
			if (d.inst) d.inst.animate(dt);
			if (d.air && t.air) {
				this.put(d.air.inst, t.air.x, t.air.y, t.air.rot);
				if (d.air.anim) d.air.anim.update(dt);
				d.air.inst.animate(dt);
			}
			for (const e of d.extras) {
				const a = e.ad && t.attacks ? t.attacks.find((s) => s.def === e.ad) : null, o = e.x.off;
				this.put(e.inst, t.x + o[0], t.y + o[1], a && a.rot !== undefined ? a.rot : t.rot, o[2], e.x.scale);
				if (e.anim) e.anim.update(dt);
				e.inst.animate(dt);
			}
		}
	}
	put(inst, x, y, rot, h = 0, k = 1) { putAt(inst, x, y, rot, h, k); }
}

// UnityDisplayNode's place for a sim object: position (x, h, -y), rotation
// AngleAxis(180 - rot, up), scale k
export function putAt(inst, x, y, rot, h = 0, k = 1) {
	const r = ((180 - rot) * Math.PI) / 180, c = Math.cos(r) * k, s = Math.sin(r) * k, R = inst.root;
	R[0] = c; R[2] = -s; R[5] = k; R[8] = s; R[10] = c; R[12] = x; R[13] = h; R[14] = -y;
	inst.update();
}

// Projectiles shown as a 3D display (a bomb, a missile, a plane…) rather
// than one sprite: instances of the display's graph, a pool per graph, put
// where each live projectile is (between the last two ticks, as the sprites
// are) at a weapon's usual eject height. Each projectile keeps its instance
// while it lives (its trail and particles follow it), then the instance goes
// back to its graph's pool.
const PROJ_H = 8, POOL_MAX = 64;
export class ProjDraw {
	constructor(scene) { this.scene = scene; this.pools = new Map(); this.live = new Map(); this.frame = 0; }
	update(sim, a, dt) {
		const P = sim.projectiles, defs = sim.projDefs, pools = this.pools, live = this.live, frame = ++this.frame;
		for (let p = 0; p < P.n; p++) {
			if (!P.alive[p]) continue;
			const d = defs[P.def[p]];
			if (d.sprite || d.graph === null || d.graph === undefined) continue;
			let e = live.get(P.pid[p]);
			if (!e) {
				let pool = pools.get(d.graph);
				if (!pool) pools.set(d.graph, (pool = { free: [], n: 0, loading: false, dead: false }));
				if (pool.dead) continue;
				let inst = pool.free.pop();
				if (inst) { if (inst.emitters) for (const em of inst.emitters) { em.n = 0; em.reset(); em.on = false; } }
				else {
					if (pool.n >= POOL_MAX) continue;
					if (!this.scene.ready.has(d.graph)) {
						// (a graph that won't load isn't shown)
						if (!pool.loading) { pool.loading = true; this.scene.prepare(d.graph).then(() => (pool.loading = false), (err) => { pool.dead = true; console.warn("btd6: projectile display", d.graph, err); }); }
						continue;
					}
					inst = this.scene.instantiate(d.graph);
					if (!inst) continue;
					pool.n++;
				}
				live.set(P.pid[p], (e = { inst, pool, seen: 0 }));
			}
			e.seen = frame;
			const inst = e.inst;
			inst.visible = true;
			putAt(inst, P.px[p] + (P.x[p] - P.px[p]) * a, P.py[p] + (P.y[p] - P.py[p]) * a, P.rot[p], PROJ_H);
			inst.animate(dt);
		}
		for (const [id, e] of live) if (e.seen !== frame) { e.inst.visible = false; e.pool.free.push(e.inst); live.delete(id); }
	}
}

// LineEffect beams (a Dartling's Plasma Accelerator, Ray of Doom) while a
// weapon keeps firing: the display put 0.49 of the way along the line and
// stretched along it (lineDisplayLength as made), the end effect at the far
// end and the start effect at the eject point; a pool per graph
export class BeamDraw {
	constructor(scene) { this.scene = scene; this.on = new Map(); this.free = new Map(); }
	take(graph) {
		const l = this.free.get(graph), inst = l && l.pop();
		if (inst) { inst.visible = true; inst.restart(); return inst; }
		if (this.scene.ready.has(graph)) return this.scene.instantiate(graph);
		this.scene.prepare(graph).catch(() => {});
		return null;
	}
	give(inst, graph) {
		if (!inst) return;
		inst.visible = false;
		let l = this.free.get(graph);
		if (!l) this.free.set(graph, (l = []));
		l.push(inst);
	}
	update(sim, dt) {
		const on = this.on, tick = sim.tick;
		for (const b of on.values()) b.seen = false;
		for (const t of sim.towers) for (const a of t.attacks) for (const w of a.weapons) {
			const L = w.def.line;
			if (!L || !(tick - w.lAt <= w.rateFrames + 2)) continue;
			let b = on.get(w);
			if (!b) on.set(w, (b = { L, len: 0, seen: true, beam: null, end: null, start: null }));
			b.seen = true;
			b.beam ||= this.take(L.graph);
			if (L.end && !b.end) b.end = this.take(L.end.graph);
			if (L.start && !b.start) b.start = this.take(L.start.graph);
			const x = L.eject ? w.lx : t.x, y = L.eject ? w.ly : t.y, r = (w.lRot * Math.PI) / 180, ux = Math.sin(r), uy = Math.cos(r);
			const want = L.endless ? 400 : Math.hypot(w.tx - x, w.ty - y);
			b.len = L.speed > 0 ? (b.len < want ? Math.min(want, b.len + L.speed * dt) : Math.max(want, b.len - L.speed * dt)) : want;
			if (b.beam) {
				const k = b.len / L.len, R = b.beam.root;
				putAt(b.beam, x + ux * b.len * 0.49, y + uy * b.len * 0.49, w.lRot, PROJ_H);
				R[8] *= k; R[9] *= k; R[10] *= k;
				b.beam.update();
				b.beam.animate(dt);
			}
			if (b.end) { putAt(b.end, x + ux * b.len, y + uy * b.len, w.lRot, PROJ_H, L.end.scale); b.end.animate(dt); }
			if (b.start) { putAt(b.start, x, y, w.lRot, PROJ_H, L.start.scale); b.start.animate(dt); }
		}
		for (const [w, b] of on) {
			if (b.seen) continue;
			this.give(b.beam, b.L.graph);
			if (b.end) this.give(b.end, b.L.end.graph);
			if (b.start) this.give(b.start, b.L.start.graph);
			on.delete(w);
		}
	}
}

// Effects (EffectModel: an explosion, a muzzle flash, the place and upgrade
// puffs) where the sim says, played for their lifespan; finished ones wait,
// a pool per graph, to play again. A graph's first effect loads it.
const FX_MAX = 160;
export class EffectDraw {
	constructor(scene) { this.scene = scene; this.live = []; this.free = new Map(); }
	// (say: the text its TextMeshPro shows in place of its own: "+$20"; face: a matrix whose
	// rotation it takes in place of rot's, the camera's for a text effect: CashUp's text is
	// made to face the camera)
	spawn(fx, x, y, rot = 0, h = PROJ_H, say = null, face = null) {
		if (!fx || this.live.length >= FX_MAX) return;
		if (!this.scene.ready.has(fx.graph)) { this.scene.prepare(fx.graph).catch(() => {}); return; }
		const list = this.free.get(fx.graph);
		let inst = list && list.pop();
		if (inst) { inst.visible = true; inst.restart(); }
		else if (!(inst = this.scene.instantiate(fx.graph))) return;
		putAt(inst, x, y, rot, h, fx.scale);
		if (face) { const R = inst.root, k = fx.scale; for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) R[i] = face[i] * k; inst.update(); }
		inst.say = say;
		this.live.push({ inst, age: 0, life: fx.life, graph: fx.graph });
	}
	update(dt) {
		const L = this.live;
		for (let i = 0; i < L.length; ) {
			const e = L[i];
			e.age += dt;
			if (e.age >= e.life) {
				e.inst.visible = false;
				let list = this.free.get(e.graph);
				if (!list) this.free.set(e.graph, (list = []));
				list.push(e.inst);
				L[i] = L[L.length - 1]; L.pop();
				continue;
			}
			e.inst.animate(dt);
			i++;
		}
	}
}
