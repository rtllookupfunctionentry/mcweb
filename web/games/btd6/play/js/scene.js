// Display graphs (prefabs, map scenes) drawn with WebGL2 the way the game's
// URP renderer draws them. An Instance holds its nodes' local and world
// matrices (nodes are stored parent first, so a node's subtree is the index
// range up to end[i]: moving one node recomputes only that range). The
// Scene draws every visible renderer's material passes in URP's order:
//   1. opaque (queue <= 2500): by queue, then front to back
//   2. the "Tower Outlines" feature (after opaques): passes with LightMode
//      "Outline", same order
//   3. transparent: by sorting layer, sorting order, queue, back to front
// Each pass sets its own state (cull, depth, blend, colour mask, stencil),
// taken from the shader and the material's values. A material past the
// mesh's submesh count draws the last submesh again, as in Unity.
import { composeAt, mulAt, mat4 } from "./mat.js";
import { PASSES } from "./shaders.js";
import { Animation } from "./anim.js";
import { Emitter, Trail, PTrails, particleLook } from "./particles.js";

const BONE_TEX_W = 1024; // texels per row (256 matrices)
const BONE_RING = 3; // bone textures used in turn: rewriting one the GPU is still reading stalls
const PS_SKIP = new Set(["NinjaKiwi/BTD6/GodRay", "Shader Graphs/Puke"]);
const PS_MAX = 16000; // particle quads a frame (16-bit indices)
const DRAWN = new Set([null, "SRPDefaultUnlit", "UniversalForward", "UniversalForwardOnly"]);
const OPAQUE_MAX = 2500;

// Unity enums -> GL
const CMP = [0x0207, 0x0200, 0x0201, 0x0202, 0x0203, 0x0204, 0x0205, 0x0206, 0x0207]; // Disabled(=Always), Never, Less, Equal, LEqual, Greater, NotEqual, GEqual, Always
const BLEND = [0, 1, 0x0306, 0x0300, 0x0307, 0x0302, 0x0301, 0x0304, 0x0305, 0x0308, 0x0303]; // Zero, One, DstColor, SrcColor, OneMinusDstColor, SrcAlpha, OneMinusSrcColor, DstAlpha, OneMinusDstAlpha, SrcAlphaSaturate, OneMinusSrcAlpha
const SOP = [0x1e00, 0, 0x1e01, 0x1e02, 0x1e03, 0x150a, 0x8507, 0x8508]; // Keep, Zero, Replace, IncrSat, DecrSat, Invert, IncrWrap, DecrWrap

// a pass's render state with the material's values put in for the ones
// that name a property ("_Cull", "_SrcBlend"…)
function passState(p, m) {
	const v = (x, d) => (typeof x === "string" ? m.f?.[x] ?? d : x ?? d);
	const b = p.blend.map((x, i) => v(x, i & 1 ? 0 : 1));
	const st = p.stencil, op = st.op.map((x) => v(x, 0));
	const stencilOn = !((op[0] === 8 || op[0] === 0) && op[1] === 0 && op[2] === 0 && op[3] === 0);
	return {
		cull: v(p.cull, 2), zwrite: v(p.zwrite, 1) ? 1 : 0, ztest: CMP[v(p.ztest, 4)] ?? CMP[4],
		blend: b[0] === 1 && b[1] === 0 && b[2] === 1 && b[3] === 0 ? null : b.map((x) => BLEND[x] ?? 1),
		mask: v(p.mask, 15),
		stencil: stencilOn ? { ref: v(st.ref, 0), read: v(st.read, 255), write: v(st.write, 255), func: CMP[op[0]] ?? CMP[8], pass: SOP[op[1]], fail: SOP[op[2]], zfail: SOP[op[3]] } : null,
		offset: p.offset && (p.offset[0] || p.offset[1]) ? p.offset : null,
	};
}

export class Instance {
	constructor(scene, graphId) {
		const g = scene.pack.loaded.get(graphId);
		this.scene = scene;
		this.graph = graphId;
		this.nodes = g.nodes;
		const n = g.nodes.length;
		this.world = new Float32Array(n * 16);
		this.trs = new Float32Array(n * 10);
		this.active = new Uint8Array(n);
		this.end = new Int32Array(n);
		g.nodes.forEach((nd, i) => {
			this.trs.set(nd.t, i * 10);
			this.active[i] = !nd.off && (nd.parent < 0 || this.active[nd.parent]) ? 1 : 0;
			this.end[i] = i + 1;
		});
		for (let i = n - 1; i >= 0; i--) { const p = g.nodes[i].parent; if (p >= 0) this.end[p] = Math.max(this.end[p], this.end[i]); }
		// world-space TextMeshPros (drawn over the scene: hud.js worldLayer): their nodes, each
		// one's colour (an animation may change it: m_fontColor), the text an effect shows
		const texts = [];
		g.nodes.forEach((nd, i) => { if (nd.tmp?.on && (nd.tmp.t || nd.tmp.loc)) texts.push(i); });
		if (texts.length) { this.texts = texts; this.tcol = new Float32Array(n * 4); for (const i of texts) this.tcol.set(g.nodes[i].tmp.c, i * 4); }
		this.say = null;
		this.root = mat4(); this.root[0] = this.root[5] = this.root[10] = this.root[15] = 1;
		this.visible = true;
		this.renderers = [];
		this.spinners = [];
		g.nodes.forEach((nd, i) => {
			for (const kind of ["mr", "skin", "sr"]) {
				const r = nd[kind];
				if (!r || !r.on || (kind === "sr" ? r.sprite === null : r.mesh === undefined || r.mesh === null)) continue;
				this.renderers.push({ node: i, kind, r, mesh: null, items: [], flip: false });
			}
			// a ParticleSystem whose renderer draws
			if (nd.ps && typeof nd.ps === "object" && nd.psr && nd.psr.on && nd.psr.mat !== null && nd.psr.mat !== undefined) {
				const e = new Emitter(i, nd.ps, nd.psr);
				e.local = this.trs.subarray(i * 10, i * 10 + 10); e.M = new Float32Array(16); e.on = false;
				(this.emitters ||= []).push(e);
				// its particles' trails (their own material)
				if (nd.ps.trail && nd.psr.tmat !== null && nd.psr.tmat !== undefined) this.emitters.push(new PTrails(e));
			} else if (nd.ps && typeof nd.ps === "object" && nd.ps.subs) {
				// one that draws nothing but starts others (sub-emitters): stepped, not drawn
				const e = new Emitter(i, nd.ps, nd.psr || {});
				e.local = this.trs.subarray(i * 10, i * 10 + 10); e.M = new Float32Array(16); e.on = false; e.hidden = true;
				(this.emitters ||= []).push(e);
			}
			// a TrailRenderer that draws (with the particles)
			if (nd.trail && nd.trail.on && nd.trail.mat !== null && nd.trail.mat !== undefined) {
				const e = new Trail(i, nd.trail);
				e.local = this.trs.subarray(i * 10, i * 10 + 10); e.M = new Float32Array(16); e.on = false;
				(this.emitters ||= []).push(e);
			}
			// DigitalClockFaceAnimator (Four Circles' clock): the minutes and seconds since it
			// started, "mm:ss", in its text
			for (const s of nd.scripts || []) if (s.type === "DigitalClockFaceAnimator" && s.on) (this.clocks ||= []).push({ node: s.data.text?.node >= 0 ? s.data.text.node : i, time: 0 });
			// CustomRotationSimple: angle += dt * speed * 360, the target's
			// local rotation = AngleAxis(angle + start, axis)
			for (const s of nd.scripts || []) {
				if (s.type !== "CustomRotationSimple" || !s.on || !s.data.isEnabled) continue;
				const d = s.data, t = d.target?.node >= 0 ? d.target.node : i, a = d.rotationAxis;
				const len = Math.hypot(a.x, a.y, a.z) || 1;
				this.spinners.push({ node: t, axis: [a.x / len, a.y / len, a.z / len], speed: d.speed, angle: 0, start: d.minStartingOffset + Math.random() * (d.maxStartingOffset - d.minStartingOffset) });
			}
		});
		this.update(0, n);
		const an = new Animation(this, scene.clips);
		this.animation = an.players.length || an.rotators.length || an.defaults.length ? an : null;
	}
	// world matrices of nodes [from, to) (to = end of from's subtree)
	update(from = 0, to = this.nodes.length) {
		const { nodes, world, trs, root } = this;
		for (let i = from; i < to; i++) {
			const p = nodes[i].parent;
			if (p < 0) composeAt(world, i * 16, root, 0, trs, i * 10);
			else composeAt(world, i * 16, world, p * 16, trs, i * 10);
		}
	}
	// a node switched on or off (GameObject.SetActive), and what is under it
	setOn(i, on) {
		const off = (this.offs ||= Uint8Array.from(this.nodes, (n) => (n.off ? 1 : 0)));
		off[i] = on ? 0 : 1;
		for (let j = i; j < this.end[i]; j++) { const p = this.nodes[j].parent; this.active[j] = !off[j] && (p < 0 || this.active[p]) ? 1 : 0; }
	}
	// sub-emitters: a system whose particles start another's (following them from
	// their birth, or where they end); the started one emits only so, in world
	// space, and steps first
	linkSubs() {
		if (!this.emitters) return;
		for (const e of this.emitters) if (e instanceof Emitter && e.d.subs) for (const s of e.d.subs) {
			const c = this.emitters.find((x) => x instanceof Emitter && x.node === s.node);
			// (not one that starts this one, however far up: no loops)
			let up = e;
			while (up && up !== c) up = up.parent;
			if (c && !up && c.parent === null) { (e.subs ||= []).push({ e: c, type: s.type, props: s.props, p: s.p, k: 0, kd: 0 }); c.sub = true; c.ws = true; c.parent = e; }
		}
		this.emitters.sort((a, b) => (b.sub ? 1 : 0) - (a.sub ? 1 : 0));
	}
	animate(dt) {
		for (const s of this.spinners) {
			s.angle = (s.angle + dt * s.speed * 360) % 360;
			const h = ((s.angle + s.start) * Math.PI) / 360, sn = Math.sin(h), o = s.node * 10;
			this.trs[o + 3] = s.axis[0] * sn; this.trs[o + 4] = s.axis[1] * sn; this.trs[o + 5] = s.axis[2] * sn; this.trs[o + 6] = Math.cos(h);
			this.update(s.node, this.end[s.node]);
		}
		if (this.animation) this.animation.update(dt);
		if (this.clocks) for (const c of this.clocks) {
			const s = Math.floor((c.time += dt));
			(this.tsay ||= [])[c.node] = String(Math.floor(s / 60) % 60).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
		}
		// particles: a system restarts when its object is switched back on
		// (a display whose particles fault goes on without them)
		if (this.emitters) try {
			for (const e of this.emitters) {
				if (!this.active[e.node]) { if (e.on) { e.on = false; e.n = 0; e.reset(); } continue; }
				e.on = true;
				e.update(dt, this.world, e.node * 16, e.local, e.M);
			}
		} catch (err) { console.warn("btd6: particles off for display", this.graph, err); this.emitters = null; }
	}
	// back to how it was made (its nodes' places, on/off, animations and
	// particles from the start), to play again
	restart() {
		this.nodes.forEach((nd, i) => { this.trs.set(nd.t, i * 10); this.active[i] = !nd.off && (nd.parent < 0 || this.active[nd.parent]) ? 1 : 0; });
		this.offs = null;
		if (this.texts) for (const i of this.texts) this.tcol.set(this.nodes[i].tmp.c, i * 4);
		this.say = null;
		if (this.animation) this.animation = new Animation(this, this.scene.clips);
		if (this.emitters) for (const e of this.emitters) { e.n = 0; e.reset(); e.on = false; }
		this.update();
	}
	// a scene (a map, the menu's world): its particle systems that don't play
	// on awake wait for the scene's scripts (a map's easter eggs), which this
	// port doesn't run, so they are left out
	asScene() {
		// (a sub-emitter, and a system's trails, go with the system that starts them)
		const on = (e) => e instanceof Trail || (e instanceof PTrails ? on(e.e) : e.sub ? on(e.parent) : this.nodes[e.node].ps.wake !== 0);
		if (this.emitters) { this.emitters = this.emitters.filter(on); if (!this.emitters.length) this.emitters = null; }
		return this;
	}
	// stop the particle systems emitting (what is out plays out); true once all are done
	stopParticles() { if (this.emitters) for (const e of this.emitters) e.stop(); }
	get particlesDone() { return !this.emitters || this.emitters.every((e) => e.done); }
}

export class Scene {
	constructor(G, pack, programs) {
		this.G = G;
		this.pack = pack;
		this.programs = programs;
		this.instances = [];
		this.tmp = mat4();
		this.nmat = new Float32Array(9);
		this.view3 = new Float32Array(9);
		const gl = G.gl;
		this.boneRing = Array.from({ length: BONE_RING }, () => ({ t: gl.createTexture(), rows: 0 }));
		this.boneAt = 0;
		this.boneTex = null;
		this.boneData = new Float32Array(BONE_TEX_W * 4 * 64);
		this.frame = 0;
		this.phases = [[], [], []];
		this.pool = [];
		this.gs = {}; // GL state last set
		this.missing = new Set();
		this.preparing = new Map();
		this.ready = new Map(); // graph id -> its draw items, once loaded
		this.clips = new Map(); // clip id -> Clip, for the graphs' animators
	}
	// a graph's GPU resources and draw items (once per graph, shared by its
	// instances)
	prepare(graphId) {
		let p = this.preparing.get(graphId);
		if (!p) { p = this.build(graphId).then((r) => (this.ready.set(graphId, r), r)); this.preparing.set(graphId, p); }
		return p;
	}
	async build(graphId) {
		const { pack, programs } = this, ix = pack.ix, nodes = (await pack.graph(graphId)).nodes;
		await pack.prepare(graphId);
		for (const n of nodes) for (const s of n.scripts || []) { const id = s.data?.animationClip?.clip; if (id !== undefined && id !== null && !this.clips.has(id)) this.clips.set(id, await pack.clip(id)); }
		for (const n of nodes) { const id = n.leg?.clip; if (id !== undefined && id !== null && !this.clips.has(id)) this.clips.set(id, await pack.clip(id)); }
		const want = new Set();
		for (const n of nodes) for (const l of [...(n.anim?.play || []), ...Object.values(n.anim?.trig || {}).flat()]) for (const x of l) if (x.c != null && !this.clips.has(x.c)) want.add(x.c);
		await Promise.all([...want].map(async (id) => this.clips.set(id, await pack.clip(id))));
		const out = new Map(); // node*4+kind -> { mesh, items }
		for (let i = 0; i < nodes.length; i++) {
			for (const [k, kind] of ["mr", "skin", "sr"].entries()) {
				const r = nodes[i][kind];
				if (!r || !r.on) continue;
				const mesh = kind === "sr" ? null : r.mesh === undefined || r.mesh === null ? null : await pack.mesh(r.mesh);
				if (kind !== "sr" && !mesh) continue;
				const skinned = kind === "skin" && mesh.skinned;
				const items = [], mats = kind === "sr" ? [r.mat] : r.mats;
				for (let mi = 0; mi < mats.length; mi++) {
					const m = ix.materials[mats[mi]], sh = m && ix.shaders[m.shader];
					if (!sh) continue;
					const binds = PASSES[m.shader];
					if (!binds) { this.missing.add(m.shader); continue; }
					for (let pj = 0; pj < sh.passes.length; pj++) {
						const p = sh.passes[pj];
						if (!binds[pj] || !(DRAWN.has(p.lightMode) || p.lightMode === "Outline")) continue;
						const b = binds[pj](m);
						if (!b || (kind === "sr" && b.fs !== "sprite")) continue;
						const vs = kind === "sr" ? "spriteQuad" : b.outline !== undefined ? (skinned ? "outlineSkin" : "outlineStatic") : skinned ? "skin" : "static";
						const queue = m.queue > 0 ? m.queue : sh.queue;
						const t = b.tex && m.tex?.[b.tex];
						items.push({
							sub: kind === "sr" ? 0 : r.sb ? Math.min(r.sb[0] + Math.min(mi, r.sb[1] - 1), mesh.submeshes.length - 1) : Math.min(mi, mesh.submeshes.length - 1), prog: programs.get(vs, b.fs), b, st: b.st && t ? t.st : [1, 1, 0, 0],
							tex: kind === "sr" ? null : await pack.texture(t?.id), tex2: b.tex2 ? await pack.texture(m.tex?.[b.tex2]?.id) : null, tex3: b.tex3 ? await pack.texture(m.tex?.[b.tex3]?.id) : null, state: passState(p, m), queue,
							phase: p.lightMode === "Outline" ? 1 : queue <= OPAQUE_MAX ? 0 : 2,
						});
					}
				}
				out.set(i * 4 + k, { mesh, skinned, items });
			}
			// a particle system's trails (key "pt" + node)
			const ptm = nodes[i].ps?.trail && nodes[i].psr?.on ? nodes[i].psr.tmat : null;
			if (ptm !== null && ptm !== undefined) {
				const m = ix.materials[ptm], sh = m && ix.shaders[m.shader], p = sh && sh.passes.find((x) => DRAWN.has(x.lightMode) && x.blend);
				if (p && !PS_SKIP.has(m.shader)) {
					const look = particleLook(m), queue = m.queue > 0 ? m.queue : sh.queue, st = { ...passState(p, m), cull: 0, zwrite: 0 };
					if (!st.blend) st.blend = [0x0302, 0x0303, 1, 0x0303];
					out.set("pt" + i, { mesh: null, skinned: false, items: [{ sub: 0, prog: programs.get("particle", "particle"), b: { color: look.color }, st: [1, 1, 0, 0], tex: await pack.texture(look.tex?.id), tex2: null, state: st, queue: queue > 0 ? queue : 3000, phase: 2 }] });
				}
			}
			const tr = nodes[i].trail;
			if (tr && tr.on && tr.mat !== null && tr.mat !== undefined) {
				const m = ix.materials[tr.mat], sh = m && ix.shaders[m.shader], p = sh && sh.passes.find((x) => DRAWN.has(x.lightMode) && x.blend);
				if (p && !PS_SKIP.has(m.shader)) {
					const look = particleLook(m), queue = m.queue > 0 ? m.queue : sh.queue, st = { ...passState(p, m), cull: 0, zwrite: 0 };
					if (!st.blend) st.blend = [0x0302, 0x0303, 1, 0x0303];
					// (key -(node + 1): a node can have a particle system too)
					out.set(-(i + 1), { mesh: null, skinned: false, items: [{ sub: 0, prog: programs.get("particle", "particle"), b: { color: look.color }, st: [1, 1, 0, 0], tex: await pack.texture(look.tex?.id), tex2: null, state: st, queue: queue > 0 ? queue : 3000, phase: 2 }] });
				}
			}
			const psr = nodes[i].psr;
			if (psr && psr.on && nodes[i].ps && psr.mat !== null && psr.mat !== undefined) {
				const m = ix.materials[psr.mat], sh = m && ix.shaders[m.shader], p = sh && sh.passes.find((x) => DRAWN.has(x.lightMode) && x.blend);
				// (not drawn: shaders that only shape their noise (god rays, Bloonarius's puke).
				// Particles that are 3D meshes (rocks, rings, spheres) draw as their mesh, flat ones as quads)
				const solid = psr.mode === 4 && psr.mesh !== null && psr.mesh !== undefined && !/plane|quad|disc/i.test(ix.meshes[psr.mesh]?.name || "");
				if (p && !PS_SKIP.has(m.shader)) {
					const look = particleLook(m), queue = m.queue > 0 ? m.queue : sh.queue, st = { ...passState(p, m), cull: 0, zwrite: 0 };
					// (an opaque particle material: its quads blended by alpha, as its alpha clip would cut them)
					if (!st.blend) st.blend = [0x0302, 0x0303, 1, 0x0303];
					// (an opaque mesh writes depth, so a rock hides its own back)
					if (solid && (queue > 0 ? queue : 3000) <= OPAQUE_MAX) st.zwrite = 1;
					const flame = solid ? null : look.flame;
					out.set(i * 4 + 3, { mesh: null, skinned: false, items: [{ sub: 0, prog: programs.get("particle", flame ? "flame" : "particle"), b: flame || { color: look.color }, st: [1, 1, 0, 0], tex: await pack.texture(look.tex?.id), tex2: flame ? await pack.texture(m.tex?._Flame_Movement_Mask?.id) : null, state: flame ? { ...st, blend: null } : st, queue: queue > 0 ? queue : 3000, phase: 2, md: solid ? await pack.meshData(psr.mesh) : null }] });
				}
			}
		}
		return out;
	}
	async add(graphId) {
		await this.prepare(graphId);
		return this.instantiate(graphId);
	}
	// a new instance of a prepared graph (null while it is still loading)
	instantiate(graphId) {
		const prep = this.ready.get(graphId);
		if (!prep) return null;
		const inst = new Instance(this, graphId);
		for (const r of inst.renderers) {
			const p = prep.get(r.node * 4 + ["mr", "skin", "sr"].indexOf(r.kind));
			if (!p) { r.items = []; continue; }
			r.mesh = p.mesh;
			r.items = p.items;
			if (r.kind === "skin" && !p.skinned) r.kind = "mr"; // no bone data: drawn where its node is
		}
		inst.renderers = inst.renderers.filter((r) => r.items.length);
		if (inst.emitters) {
			inst.emitters = inst.emitters.filter((e) => e.hidden || (e.item = prep.get(e instanceof Trail ? -(e.node + 1) : e instanceof PTrails ? "pt" + e.node : e.node * 4 + 3)?.items[0]));
			for (const e of inst.emitters) { e.rend = { node: e.node, kind: "ps", r: e.r, flip: false, first: 0, count: 0 }; e.md = e.item?.md || null; if (e instanceof PTrails) e.e.trails = true; }
			inst.linkSubs();
			// (a hidden one that starts nothing drawn is dropped)
			inst.emitters = inst.emitters.filter((e) => !e.hidden || e.subs);
			if (!inst.emitters.length) inst.emitters = null;
		}
		this.instances.push(inst);
		if (inst.texts) (this.texted ||= []).push(inst);
		return inst;
	}
	// skinned renderers' bone matrices -> one float texture
	uploadBones() {
		let k = 0;
		for (const inst of this.instances) {
			if (!inst.visible) continue;
			for (const r of inst.renderers) {
				if (r.kind !== "skin" || !inst.active[r.node]) continue;
				r.boneBase = k;
				const bones = r.r.bones, bp = r.mesh.bindPoses;
				for (let b = 0; b < bones.length; b++, k++) {
					const bi = bones[b];
					if ((k + 1) * 16 > this.boneData.length) { const d = new Float32Array(this.boneData.length * 2); d.set(this.boneData); this.boneData = d; }
					if (bi < 0) { this.boneData.fill(0, k * 16, k * 16 + 16); continue; }
					mulAt(this.boneData, k * 16, inst.world, bi * 16, bp, b * 16);
				}
			}
		}
		if (!k) return;
		const gl = this.G.gl, rows = Math.max(1, Math.ceil((k * 4) / BONE_TEX_W));
		const bt = this.boneRing[(this.boneAt = (this.boneAt + 1) % BONE_RING)];
		this.boneTex = bt.t;
		gl.bindTexture(gl.TEXTURE_2D, bt.t);
		if (rows > bt.rows) {
			bt.rows = rows;
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, BONE_TEX_W, rows, 0, gl.RGBA, gl.FLOAT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		}
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BONE_TEX_W, rows, gl.RGBA, gl.FLOAT, this.boneData.subarray(0, BONE_TEX_W * 4 * rows));
	}
	// cam: { vp, view, proj, fwd } (fwd: the camera's world forward)
	draw(cam) {
		const gl = this.G.gl;
		this.uploadBones();
		const ph = this.phases, f = cam.fwd;
		ph[0].length = ph[1].length = ph[2].length = 0;
		let used = 0, psQ = 0;
		// the camera's right and up in world space (the view matrix's rows), for particle quads
		const axes = this.psAxes ||= { right: new Float32Array(3), up: new Float32Array(3), fwd: null }, v = cam.view;
		axes.right[0] = v[0]; axes.right[1] = v[4]; axes.right[2] = v[8]; axes.up[0] = v[1]; axes.up[1] = v[5]; axes.up[2] = v[9]; axes.fwd = f;
		if (!this.psBuf) this.particleBuffers();
		for (const inst of this.instances) {
			if (!inst.visible) continue;
			for (const r of inst.renderers) {
				if (!inst.active[r.node]) continue;
				// camera depth of the renderer's centre; mirrored matrices flip
				// the winding (Unity does the same)
				// (a statically batched one: its mesh is in the scene's space)
				const sb = !!r.r.sb, nodeW = r.kind === "skin" && r.r.root >= 0 ? r.r.root : r.node, w = sb ? inst.root : inst.world, o = sb ? 0 : nodeW * 16;
				let cx = 0, cy = 0, cz = 0;
				if (r.mesh) { cx = (r.mesh.min[0] + r.mesh.max[0]) * 0.5; cy = (r.mesh.min[1] + r.mesh.max[1]) * 0.5; cz = (r.mesh.min[2] + r.mesh.max[2]) * 0.5; }
				if (r.kind === "skin") { cx = cy = cz = 0; }
				const x = w[o] * cx + w[o + 4] * cy + w[o + 8] * cz + w[o + 12], y = w[o + 1] * cx + w[o + 5] * cy + w[o + 9] * cz + w[o + 13], z = w[o + 2] * cx + w[o + 6] * cy + w[o + 10] * cz + w[o + 14];
				const depth = x * f[0] + y * f[1] + z * f[2];
				const m = sb ? 0 : r.node * 16;
				r.flip = w[m] * (w[m + 5] * w[m + 10] - w[m + 6] * w[m + 9]) - w[m + 4] * (w[m + 1] * w[m + 10] - w[m + 2] * w[m + 9]) + w[m + 8] * (w[m + 1] * w[m + 6] - w[m + 2] * w[m + 5]) < 0;
				for (let k = 0; k < r.items.length; k++) {
					const it = r.items[k];
					const d = this.pool[used] || (this.pool[used] = {});
					used++;
					d.it = it; d.r = r; d.inst = inst; d.depth = depth; d.k = k;
					ph[it.phase].push(d);
				}
			}
			if (inst.emitters) for (const e of inst.emitters) {
				if (!e.n || e.hidden || !inst.active[e.node]) continue;
				const R = e.rend;
				try { R.first = psQ; R.count = e.write(this.psV, this.psU, psQ, PS_MAX, e.M, axes); } catch (err) { console.warn("btd6: particles off for display", inst.graph, err); inst.emitters = null; break; }
				if (!R.count) continue;
				psQ += R.count;
				const d = this.pool[used] || (this.pool[used] = {});
				used++;
				d.it = e.item; d.r = R; d.inst = inst; d.k = 0; d.depth = e.M[12] * f[0] + e.M[13] * f[1] + e.M[14] * f[2];
				ph[2].push(d);
			}
		}
		if (psQ) {
			gl.bindBuffer(gl.ARRAY_BUFFER, this.psBuf);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.psV, 0, psQ * 24);
			gl.bindBuffer(gl.ARRAY_BUFFER, null);
		}
		const opaque = (a, b) => a.it.queue - b.it.queue || a.depth - b.depth || a.k - b.k;
		ph[0].sort(opaque);
		ph[1].sort(opaque);
		ph[2].sort((a, b) => (a.r.r.layer || 0) - (b.r.r.layer || 0) || (a.r.r.order || 0) - (b.r.r.order || 0) || a.it.queue - b.it.queue || b.depth - a.depth || a.k - b.k);
		gl.enable(gl.DEPTH_TEST);
		gl.frontFace(gl.CW); // Unity's front faces wind clockwise on screen
		this.frame++;
		this.bound = [];
		this.vao = undefined;
		for (const list of ph) for (const d of list) this.drawOne(d, cam);
		gl.bindVertexArray(null);
		this.reset();
	}
	drawOne(d, cam) {
		const gl = this.G.gl, it = d.it, r = d.r, inst = d.inst, b = it.b, P = it.prog, u = P.u;
		this.apply(it.state, r.flip);
		if (this.gs.prog !== P) {
			gl.useProgram(P.p);
			this.gs.prog = P;
			// per-frame values, once per program
			if (P.frame !== this.frame) {
				P.frame = this.frame;
				P.last = {};
				gl.uniformMatrix4fv(u.u_vp, false, cam.vp);
				if (u.u_time) gl.uniform1f(u.u_time, (performance.now() / 1000) % 3600);
				if (u.u_proj) gl.uniform2f(u.u_proj, cam.proj[0], cam.proj[5]);
				if (u.u_view3) { const v = cam.view, o = this.view3; o[0] = v[0]; o[1] = v[1]; o[2] = v[2]; o[3] = v[4]; o[4] = v[5]; o[5] = v[6]; o[6] = v[8]; o[7] = v[9]; o[8] = v[10]; gl.uniformMatrix3fv(u.u_view3, false, o); }
			}
		}
		// material values: uploaded when they differ from this program's last
		const L = P.last, W = r.r.sb ? inst.root : inst.world, mo = r.r.sb ? 0 : r.node * 16;
		if (u.u_model) gl.uniformMatrix4fv(u.u_model, false, W, mo, 16);
		if (u.u_st && L.st !== it.st) { gl.uniform4fv(u.u_st, it.st); L.st = it.st; }
		if (u.u_color) {
			if (r.kind === "sr") { gl.uniform4fv(u.u_color, mulColor(this.colorTmp ||= new Float32Array(4), b.color, r.r.color)); L.color = null; }
			else if (L.color !== b.color) { gl.uniform4fv(u.u_color, b.color); L.color = b.color; }
		}
		if (L.b !== b) {
			L.b = b;
			if (u.u_transparent) gl.uniform1f(u.u_transparent, b.transparent);
			if (u.u_top) { gl.uniform4fv(u.u_top, b.top); gl.uniform4fv(u.u_mid, b.mid); gl.uniform4fv(u.u_bot, b.bot); gl.uniform1f(u.u_middle, b.middle); }
			if (u.u_outline) { gl.uniform1f(u.u_outline, b.outline); gl.uniform1f(u.u_vertexAlpha, b.vertexAlpha); }
			if (u.u_c1) gl.uniform4fv(u.u_c1, b.c1);
			if (u.u_c2) gl.uniform4fv(u.u_c2, b.c2);
			if (u.u_c3) gl.uniform4fv(u.u_c3, b.c3);
			if (u.u_clip) gl.uniform4fv(u.u_clip, b.clip);
			if (u.u_pan) gl.uniform2fv(u.u_pan, b.pan);
		}
		if (u.u_nmat) gl.uniformMatrix3fv(u.u_nmat, false, normalMatrix(this.nmat, cam.view, W, mo));
		if (r.kind === "sr") {
			const sp = this.pack.ix.sprites[r.r.sprite];
			this.bind(u["u_tex#unit"], this.pack.pages[sp.page].t);
			gl.uniform4fv(u.u_quad, sp.quad); gl.uniform4fv(u.u_uvr, sp.uv);
			gl.uniform2f(u.u_flip, r.r.flip?.[0] ? -1 : 1, r.r.flip?.[1] ? -1 : 1);
			if (this.vao !== null) { gl.bindVertexArray(null); this.vao = null; }
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			return;
		}
		if (r.kind === "ps") {
			this.bind(u["u_tex#unit"], it.tex.t);
			if (u.u_tex2) this.bind(u["u_tex2#unit"], it.tex2.t);
			if (this.vao !== this.psVao) { gl.bindVertexArray(this.psVao); this.vao = this.psVao; }
			gl.drawElements(gl.TRIANGLES, r.count * 6, gl.UNSIGNED_SHORT, r.first * 12);
			return;
		}
		if (u.u_tex) this.bind(u["u_tex#unit"], it.tex.t);
		if (u.u_tex2) this.bind(u["u_tex2#unit"], it.tex2.t);
		if (u.u_tex3) this.bind(u["u_tex3#unit"], it.tex3.t);
		if (r.kind === "skin") { this.bind(u["u_bones#unit"], this.boneTex); gl.uniform1i(u.u_boneBase, r.boneBase); }
		const mesh = r.mesh, sub = mesh.submeshes[it.sub];
		if (this.vao !== mesh.vao) { gl.bindVertexArray(mesh.vao); this.vao = mesh.vao; }
		gl.drawElements(gl.TRIANGLES, sub.count, mesh.indexType, sub.first * (mesh.indexType === gl.UNSIGNED_INT ? 4 : 2));
	}
	// the particles' shared quads: x y z u v + RGBA8 a vertex, 4 a quad
	particleBuffers() {
		const gl = this.G.gl;
		const buf = new ArrayBuffer(PS_MAX * 4 * 24);
		this.psV = new Float32Array(buf); this.psU = new Uint32Array(buf);
		this.psBuf = gl.createBuffer();
		this.psVao = gl.createVertexArray();
		gl.bindVertexArray(this.psVao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.psBuf);
		gl.bufferData(gl.ARRAY_BUFFER, buf.byteLength, gl.DYNAMIC_DRAW);
		gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
		gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 24, 12);
		gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 24, 20);
		const idx = new Uint16Array(PS_MAX * 6);
		for (let q = 0; q < PS_MAX; q++) { const o = q * 6, v = q * 4; idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3; }
		const ib = gl.createBuffer();
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
		gl.bindVertexArray(null);
		gl.bindBuffer(gl.ARRAY_BUFFER, null);
	}
	bind(unit, t) {
		if (this.bound[unit] === t) return;
		const gl = this.G.gl;
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, t);
		this.bound[unit] = t;
	}
	// sets only what changed since the last draw
	apply(s, flip) {
		const gl = this.G.gl, g = this.gs;
		const cull = s.cull === 0 ? 0 : (s.cull === 2) !== flip ? gl.BACK : gl.FRONT;
		if (g.cull !== cull) { if (cull) { if (!g.cull) gl.enable(gl.CULL_FACE); gl.cullFace(cull); } else gl.disable(gl.CULL_FACE); g.cull = cull; }
		if (g.zwrite !== s.zwrite) { gl.depthMask(!!s.zwrite); g.zwrite = s.zwrite; }
		if (g.ztest !== s.ztest) { gl.depthFunc(s.ztest); g.ztest = s.ztest; }
		if (g.blend !== s.blend) {
			if (s.blend) { if (!g.blend) gl.enable(gl.BLEND); gl.blendFuncSeparate(s.blend[0], s.blend[1], s.blend[2], s.blend[3]); } else gl.disable(gl.BLEND);
			g.blend = s.blend;
		}
		if (g.mask !== s.mask) { gl.colorMask(!!(s.mask & 8), !!(s.mask & 4), !!(s.mask & 2), !!(s.mask & 1)); g.mask = s.mask; }
		if (g.stencil !== s.stencil) {
			const st = s.stencil;
			if (st) {
				if (!g.stencil) gl.enable(gl.STENCIL_TEST);
				gl.stencilFunc(st.func, st.ref, st.read); gl.stencilOp(st.fail, st.zfail, st.pass); gl.stencilMask(st.write);
			} else gl.disable(gl.STENCIL_TEST);
			g.stencil = st;
		}
		if (g.offset !== s.offset) { if (s.offset) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(s.offset[0], s.offset[1]); } else gl.disable(gl.POLYGON_OFFSET_FILL); g.offset = s.offset; }
	}
	// back to plain state for other drawing (the bloon batch)
	reset() {
		const gl = this.G.gl;
		gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
		gl.colorMask(true, true, true, true); gl.disable(gl.STENCIL_TEST); gl.stencilMask(0xff); gl.disable(gl.POLYGON_OFFSET_FILL);
		this.gs = {};
	}
}

function mulColor(o, a = [1, 1, 1, 1], b = [1, 1, 1, 1]) { o[0] = a[0] * b[0]; o[1] = a[1] * b[1]; o[2] = a[2] * b[2]; o[3] = a[3] * b[3]; return o; }

// transpose(inverse(mat3(view * model))), column-major: the cofactor
// matrix over the determinant
const A3 = new Float32Array(9);
function normalMatrix(o, v, m, mo) {
	const a = A3;
	for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) a[c * 3 + r] = v[r] * m[mo + c * 4] + v[4 + r] * m[mo + c * 4 + 1] + v[8 + r] * m[mo + c * 4 + 2];
	const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7], a8 = a[8];
	const c00 = a4 * a8 - a5 * a7, c10 = a5 * a6 - a3 * a8, c20 = a3 * a7 - a4 * a6;
	const det = a0 * c00 + a1 * c10 + a2 * c20, k = det ? 1 / det : 0;
	o[0] = c00 * k; o[1] = c10 * k; o[2] = c20 * k;
	o[3] = (a2 * a7 - a1 * a8) * k; o[4] = (a0 * a8 - a2 * a6) * k; o[5] = (a1 * a6 - a0 * a7) * k;
	o[6] = (a1 * a5 - a2 * a4) * k; o[7] = (a2 * a3 - a0 * a5) * k; o[8] = (a0 * a4 - a1 * a3) * k;
	return o;
}
