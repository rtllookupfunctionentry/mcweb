// Animation the way the game's scripts and Unity play it:
//   Clip: a muscle clip from the pack (see tools/btd6/scripts/anim.mjs),
//     sampled onto the nodes its bindings name (path = CRC32 of the node's
//     path below the Animator)
//   PlayableAnimatorSimple: one clip on game time, speed random in
//     randomSpeedRange, start at a random point of the clip
//   CustomRotationAnimator (a CustomAnimationComponent): elapsed +=
//     dt / duration * speed (speed random 0.8-1.2 when asked); the target's
//     rotation = AngleAxis(curve(elapsed % 1) * rotationsPerDuration * 360 +
//     offset, axis), offset random 0-359 when asked

// CRC-32 (zlib), as Unity hashes binding paths
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(s) {
	const b = new TextEncoder().encode(s);
	let c = 0xffffffff;
	for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

export class Clip {
	constructor(j) {
		this.name = j.name; this.start = j.start; this.stop = j.stop; this.loop = !!j.loop;
		this.bindings = j.bindings.filter((b) => !b.pptr);
		this.curves = j.curves.map((c) => (c.k ? { k: Float32Array.from(c.k) } : c.s ? { s: Float32Array.from(c.s), t0: c.t0, rate: c.rate } : { v: c.v }));
	}
	// curve value at clip time t
	value(ci, t) {
		const c = this.curves[ci];
		if (c.v !== undefined) return c.v;
		if (c.k) {
			// the last key at or before t (keys are few: a linear scan)
			const k = c.k;
			let i = 0;
			while (i + 5 < k.length && k[i + 5] <= t) i += 5;
			const x = t - k[i];
			return ((k[i + 1] * x + k[i + 2]) * x + k[i + 3]) * x + k[i + 4];
		}
		const f = Math.max(0, (t - c.t0) * c.rate), n = c.s.length, i = Math.min(n - 1, f | 0), j = Math.min(n - 1, i + 1);
		return c.s[i] + (c.s[j] - c.s[i]) * (f - i);
	}
	// the clip's time for a playable time (wraps when the clip loops)
	time(t) {
		const len = this.stop - this.start;
		if (len <= 0) return this.start;
		return this.start + (this.loop ? ((t % len) + len) % len : Math.min(Math.max(t, 0), len));
	}
}

// Unity's AnimationCurve.Evaluate (Hermite keys, Loop/PingPong/Clamp ends)
export function evalCurve(curve, t) {
	const k = curve.m_Curve;
	if (!k.length) return 0;
	if (k.length === 1) return k[0].value;
	const t0 = k[0].time, t1 = k[k.length - 1].time, len = t1 - t0;
	const wrap = t < t0 ? curve.m_PreInfinity : t > t1 ? curve.m_PostInfinity : 0;
	if (wrap === 2 && len > 0) t = t0 + ((((t - t0) % len) + len) % len);
	else if (wrap === 4 && len > 0) { const p = (((t - t0) % (2 * len)) + 2 * len) % (2 * len); t = t0 + (p > len ? 2 * len - p : p); }
	else t = Math.min(Math.max(t, t0), t1);
	let i = 0;
	while (i < k.length - 2 && k[i + 1].time <= t) i++;
	const a = k[i], b = k[i + 1], dt = b.time - a.time;
	if (dt <= 0) return b.value;
	if (!Number.isFinite(a.outSlope) || !Number.isFinite(b.inSlope)) return a.value; // stepped
	const s = (t - a.time) / dt, s2 = s * s, s3 = s2 * s;
	return (2 * s3 - 3 * s2 + 1) * a.value + (s3 - 2 * s2 + s) * a.outSlope * dt + (-2 * s3 + 3 * s2) * b.value + (s3 - s2) * b.inSlope * dt;
}

const rand = (lo, hi) => lo + Math.random() * (hi - lo);

// the animated parts of one instance; set up from its nodes' scripts
export class Animation {
	constructor(inst, clips) {
		this.inst = inst;
		this.players = [];
		this.rotators = [];
		this.defaults = [];
		const nodes = inst.nodes;
		let towerAnim = false;
		nodes.forEach((nd, i) => {
			for (const s of nd.scripts || []) {
				if (!s.on) continue;
				const d = s.data;
				if (s.type === "MonkeyAnimationController") towerAnim = true;
				else if (s.type === "PlayableAnimatorSimple") {
					const clip = clips.get(d.animationClip?.clip);
					const at = d.animator?.node >= 0 ? d.animator.node : i;
					if (!clip || !nodes[at].anim || !nodes[at].anim.on) continue;
					this.players.push(this.player(at, clip, d));
				} else if (s.type === "CustomRotationAnimator" && d.isPlaying) {
					const t = d.target?.node >= 0 ? d.target.node : i, ax = [[1, 0, 0], [0, 1, 0], [0, 0, 1]][d.axis] || [0, 1, 0];
					this.rotators.push({
						node: t, axis: ax, curve: d.curve, duration: d.duration, loop: !!d.loop, perDur: d.rotationsPerDuration,
						speed: d.randomizeSpeed ? rand(d.randomSpeedMultiplierRange.min, d.randomSpeedMultiplierRange.max) : d.speedMultiplier,
						offset: d.randomizeAngle ? Math.floor(Math.random() * 360) : 0, elapsed: 0, done: false,
					});
				}
			}
		});
		// a legacy Animation playing automatically: its default clip from the start (once,
		// or looping as the clip's wrap mode says)
		nodes.forEach((nd, i) => {
			const l = nd.leg, clip = l && l.on && l.auto ? clips.get(l.clip) : null;
			if (clip) this.players.push(this.player(i, clip, { playbackSpeed: 1 }));
		});
		// an Animator nothing else drives plays its controller's default
		// states (see packer.mjs controller())
		if (!towerAnim) nodes.forEach((nd, i) => {
			const a = nd.anim;
			if (!a || !a.on || !a.play || this.players.some((p) => p.root === i)) return;
			for (const layer of a.play) {
				const seq = layer.map((x) => ({ clip: clips.get(x.c), speed: x.s })).filter((x) => x.clip);
				if (!seq.length) continue;
				for (const x of seq) { const b = bindClip(inst, i, x.clip); x.fixed = b.fixed; x.binds = b.moving; }
				applyClip(inst.trs, seq[0].clip, seq[0].fixed, seq[0].clip.start);
				// one clip with nothing that moves: set once, done
				if (seq.length === 1 && !seq[0].binds.length) continue;
				this.defaults.push({ root: i, seq, k: 0, time: 0 });
			}
		});
	}
	// Animator.SetTrigger(name) on the Animator at node i: the states from where
	// the trigger goes (packer.mjs controller()) in place of what it played
	trigger(i, name, clips) {
		const layers = this.inst.nodes[i]?.anim?.trig?.[name];
		if (!layers) return false;
		this.defaults = this.defaults.filter((p) => p.root !== i);
		this.players = this.players.filter((p) => p.root !== i);
		for (const layer of layers) {
			const seq = layer.map((x) => ({ clip: clips.get(x.c), speed: x.s })).filter((x) => x.clip);
			if (!seq.length) continue;
			for (const x of seq) { const b = bindClip(this.inst, i, x.clip); x.fixed = b.fixed; x.binds = b.moving; }
			applyClip(this.inst.trs, seq[0].clip, seq[0].fixed, seq[0].clip.start);
			this.defaults.push({ root: i, seq, k: 0, time: 0 });
		}
		return true;
	}
	// a clip bound to the nodes below the Animator at node `root`
	player(root, clip, d) {
		const { fixed, moving } = bindClip(this.inst, root, clip);
		// bindings whose curves are all constants are written once, here
		applyClip(this.inst.trs, clip, fixed, clip.start);
		const speed = (d.randomizeSpeed ? rand(d.randomSpeedRange.min, d.randomSpeedRange.max) : d.playbackSpeed) || 1;
		return { root, clip, binds: moving, speed, time: d.randomStartTime ? Math.random() * (clip.stop - clip.start) : 0 };
	}
	apply(c, binds, t) { applyClip(this.inst.trs, c, binds, t); }
	update(dt) {
		const inst = this.inst, trs = inst.trs;
		for (const p of this.players) {
			if (!inst.active[p.root]) continue; // hidden (seasonal props): nothing to see
			p.time += dt * p.speed;
			this.apply(p.clip, p.binds, p.clip.time(p.time));
			inst.update(p.root, inst.end[p.root]);
		}
		for (const p of this.defaults) {
			if (!inst.active[p.root]) continue;
			let x = p.seq[p.k];
			p.time += dt * x.speed;
			const len = x.clip.stop - x.clip.start;
			// a one-off state done: on to the next (its constant curves set once)
			if (p.k < p.seq.length - 1 && p.time >= len) {
				p.time -= len; p.k++; x = p.seq[p.k];
				applyClip(trs, x.clip, x.fixed, x.clip.start);
			}
			this.apply(x.clip, x.binds, x.clip.time(p.time));
			inst.update(p.root, inst.end[p.root]);
		}
		for (const r of this.rotators) {
			if (r.done || !inst.active[r.node]) continue;
			r.elapsed += (dt / r.duration) * r.speed;
			let t;
			if (!r.loop && r.elapsed > 1) { t = 1; r.done = true; } else t = r.elapsed % 1;
			const a = ((evalCurve(r.curve, t) * r.perDur * 360 + r.offset) * Math.PI) / 360, s = Math.sin(a), o = r.node * 10;
			trs[o + 3] = r.axis[0] * s; trs[o + 4] = r.axis[1] * s; trs[o + 5] = r.axis[2] * s; trs[o + 6] = Math.cos(a);
			inst.update(r.node, inst.end[r.node]);
		}
	}
}

// a clip's bindings onto an instance's nodes below the Animator at `root`
// (path = CRC32 of the node path below it): { fixed: all-constant, moving }.
// Transform curves (attr 1-4), GameObject m_IsActive (attr 0 here) and a TextMeshPro's
// m_fontColor.r/g/b/a (attr 5-8 here: the instance's tcol)
const IS_ACTIVE = crc32("m_IsActive"), FONT_COLOR = ["r", "g", "b", "a"].map((k) => crc32("m_fontColor." + k));
export function bindClip(inst, root, clip) {
	const nodes = inst.nodes, byPath = new Map([[crc32(""), root]]);
	const end = inst.end[root], names = [];
	for (let i = root + 1; i < end; i++) {
		// path of i below root: parents' names joined by "/"
		names.length = 0;
		for (let p = i; p !== root; p = nodes[p].parent) names.push(nodes[p].name);
		byPath.set(crc32(names.reverse().join("/")), i);
	}
	const binds = [];
	for (const b of clip.bindings) {
		const n = byPath.get(b.path);
		if (n === undefined) continue;
		if (b.type === 1 && b.attr === IS_ACTIVE) binds.push({ node: n, attr: 0, curve: b.curve, inst, on: -1 });
		else if (b.type === 4 && b.attr >= 1 && b.attr <= 4) binds.push({ node: n, attr: b.attr, curve: b.curve });
		else if (b.type === 114 && inst.tcol && FONT_COLOR.includes(b.attr)) binds.push({ node: n, attr: 5 + FONT_COLOR.indexOf(b.attr), curve: b.curve, inst });
	}
	const w = (b) => (b.attr === 2 ? 4 : b.attr === 0 || b.attr >= 5 ? 1 : 3), konst = (b) => { for (let k = 0; k < w(b); k++) if (clip.curves[b.curve + k].v === undefined) return false; return true; };
	return { fixed: binds.filter(konst), moving: binds.filter((b) => !konst(b)) };
}

// a clip's values at clip time t into an instance's local TRS columns
export function applyClip(trs, c, binds, t) {
	for (const b of binds) {
		const o = b.node * 10;
		if (b.attr === 0) { const on = c.value(b.curve, t) > 0.5 ? 1 : 0; if (b.on !== on) { b.on = on; b.inst.setOn?.(b.node, !!on); } }
		else if (b.attr === 1) { trs[o] = c.value(b.curve, t); trs[o + 1] = c.value(b.curve + 1, t); trs[o + 2] = c.value(b.curve + 2, t); }
		else if (b.attr === 2) {
			const x = c.value(b.curve, t), y = c.value(b.curve + 1, t), z = c.value(b.curve + 2, t), w = c.value(b.curve + 3, t), l = 1 / (Math.hypot(x, y, z, w) || 1);
			trs[o + 3] = x * l; trs[o + 4] = y * l; trs[o + 5] = z * l; trs[o + 6] = w * l;
		} else if (b.attr === 3) { trs[o + 7] = c.value(b.curve, t); trs[o + 8] = c.value(b.curve + 1, t); trs[o + 9] = c.value(b.curve + 2, t); }
		else if (b.attr >= 5) b.inst.tcol[b.node * 4 + b.attr - 5] = c.value(b.curve, t);
		else euler(trs, o + 3, c.value(b.curve, t), c.value(b.curve + 1, t), c.value(b.curve + 2, t));
	}
}

// MonkeyAnimationController: a tower's states, numbered as the game's
// display gets them: animationStates, then placementConfigs,
// attackIdleConfigs and IdleVariants. The idle loops (now and then one of
// the idle variants, by weight); a one-off state returns to attack-idle
// after an attack and to idle otherwise; a higher-priority state isn't cut
// short by a lower one. (Read from the configs; the switching rules are
// still to be checked against the game's code.)
export class MonkeyAnimator {
	constructor(inst, node, data, clips) {
		this.inst = inst; this.node = node;
		const st = (list, kind) => (list || []).map((c) => ({ kind, clip: clips.get(c.animationClip?.clip) || null, priority: c.priority, interrupt: c.interruptibleBehaviour, loop: !!c.looping, weight: c.variantWeight || 0 }));
		const main = st(data.animationStates, "main"), place = st(data.placementConfigs, "place"), atkIdle = st(data.attackIdleConfigs, "attackIdle"), vars = st(data.IdleVariants, "variant");
		this.states = [...main, ...place, ...atkIdle, ...vars];
		this.attackIdle = atkIdle.length ? main.length + place.length : -1;
		this.variants = vars.map((_, k) => main.length + place.length + atkIdle.length + k);
		for (const s of this.states) if (s.clip) { const b = bindClip(inst, node, s.clip); s.binds = [...b.fixed, ...b.moving]; }
		this.cur = -1; this.time = 0; this.sinceAttack = 1e9;
		this.set(0);
	}
	set(i) { this.cur = i; this.time = 0; }
	// the display asked for state i (UnityDisplayNode.set_AnimationState)
	play(i) {
		const s = this.states[i], c = this.states[this.cur];
		if (!s || !s.clip) return;
		if (c && c.clip && i !== this.cur && c.priority > s.priority && this.time < c.clip.stop - c.clip.start) return;
		if (s.kind === "main" && i !== 0) this.sinceAttack = 0;
		this.set(i);
	}
	update(dt) {
		const s = this.states[this.cur];
		this.sinceAttack += dt;
		if (!s || !s.clip) return;
		this.time += dt;
		const len = s.clip.stop - s.clip.start;
		if (this.time >= len) {
			if (this.cur === 0 || s.kind === "attackIdle") {
				if (s.kind === "attackIdle" && this.sinceAttack > len) this.set(0);
				else {
					this.time %= len || 1;
					// at the end of an idle loop, now and then a variant
					if (this.cur === 0) { let r = Math.random(); for (const v of this.variants) { r -= this.states[v].weight; if (r < 0) { this.set(v); break; } } }
				}
			} else this.set(this.cur < this.states.length && this.attackIdle >= 0 && this.sinceAttack < len + 0.5 && s.kind === "main" ? this.attackIdle : 0);
		}
		const n = this.states[this.cur];
		if (!n.clip) return;
		applyClip(this.inst.trs, n.clip, n.binds, n.clip.start + Math.min(this.time, n.clip.stop - n.clip.start));
		this.inst.update(this.node, this.inst.end[this.node]);
	}
}

// Quaternion.Euler (degrees; z, then x, then y)
function euler(o, at, x, y, z) {
	const k = Math.PI / 360, cx = Math.cos(x * k), sx = Math.sin(x * k), cy = Math.cos(y * k), sy = Math.sin(y * k), cz = Math.cos(z * k), sz = Math.sin(z * k);
	o[at] = cy * sx * cz + sy * cx * sz;
	o[at + 1] = sy * cx * cz - cy * sx * sz;
	o[at + 2] = cy * cx * sz - sy * sx * cz;
	o[at + 3] = cy * cx * cz + sy * sx * sz;
}
