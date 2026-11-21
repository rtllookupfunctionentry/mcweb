// The game's particle systems (Unity's Shuriken), simulated on the CPU from
// the pack's compact form (tools/btd6/scripts/particles.mjs) and drawn as
// camera-facing quads into one shared vertex buffer a frame. What is kept:
// the main module (start life, speed, size, rotation, colour, gravity),
// emission (rate over time and distance, bursts), the shapes, size /
// rotation / colour / velocity / force over lifetime, limit velocity,
// texture sheet animation and the billboard, stretched and horizontal render
// modes (flat mesh particles draw as billboards, 3D ones as their mesh), noise
// (a cheaper field than Unity's), sub-emitters (at a particle's birth and death)
// and the particles' own trails (PTrails). Collision and lights are left out.
// TrailRenderers (Trail, below) draw into the same buffer.
const TAU = Math.PI * 2;

// a Hermite curve's value at t ([t, v, in, out] keys; a stepped key holds)
function hermite(k, t) {
	const n = k.length;
	if (!n) return 0;
	if (t <= k[0] || n === 4) return k[1];
	if (t >= k[n - 4]) return k[n - 3];
	let i = 0;
	while (i + 4 < n - 4 && k[i + 4] < t) i += 4;
	const t0 = k[i], v0 = k[i + 1], o0 = k[i + 3], t1 = k[i + 4], v1 = k[i + 5], i1 = k[i + 6], dt = t1 - t0;
	if (dt <= 0 || Math.abs(o0) >= 1e8 || Math.abs(i1) >= 1e8) return v0;
	const s = (t - t0) / dt, s2 = s * s, s3 = s2 * s;
	return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * o0 * dt + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * i1 * dt;
}
// a curve (number, [min, max], { k, s }, { k, m, s }) at t, r picking between two
export function curve(c, t, r) {
	if (typeof c === "number") return c;
	if (Array.isArray(c)) return c[0] + (c[1] - c[0]) * r;
	if (!c) return 0;
	const hi = hermite(c.k, t);
	return (c.m ? hermite(c.m, t) + (hi - hermite(c.m, t)) * r : hi) * c.s;
}
// a gradient's colour at t into o[at..at+3]
function grad(g, t, o, at) {
	const c = g.c, a = g.a;
	if (c.length <= 4 || t <= c[0]) { o[at] = c[1]; o[at + 1] = c[2]; o[at + 2] = c[3]; }
	else if (t >= c[c.length - 4]) { o[at] = c[c.length - 3]; o[at + 1] = c[c.length - 2]; o[at + 2] = c[c.length - 1]; }
	else {
		let i = 0;
		while (c[i + 4] < t) i += 4;
		const f = g.step ? 1 : (t - c[i]) / (c[i + 4] - c[i] || 1), j = g.step ? i + 4 : i;
		o[at] = c[j + 1] + (c[i + 5] - c[j + 1]) * f; o[at + 1] = c[j + 2] + (c[i + 6] - c[j + 2]) * f; o[at + 2] = c[j + 3] + (c[i + 7] - c[j + 3]) * f;
	}
	if (a.length <= 2 || t <= a[0]) o[at + 3] = a[1];
	else if (t >= a[a.length - 2]) o[at + 3] = a[a.length - 1];
	else {
		let i = 0;
		while (a[i + 2] < t) i += 2;
		const f = g.step ? 1 : (t - a[i]) / (a[i + 2] - a[i] || 1);
		o[at + 3] = a[i + 1] + (a[i + 3] - a[i + 1]) * f;
	}
}
const tmpA = new Float32Array(4), tmpB = new Float32Array(4);
// a colour ({ c }, { c, c2 }, { g }, { g, g2 }, { g, rnd }) at t into o[at..]
function colour(x, t, r, o, at) {
	if (x.c) {
		const c = x.c, d = x.c2 || c;
		for (let i = 0; i < 4; i++) o[at + i] = c[i] + (d[i] - c[i]) * r;
	} else if (x.g2) {
		grad(x.g, t, tmpA, 0); grad(x.g2, t, tmpB, 0);
		for (let i = 0; i < 4; i++) o[at + i] = tmpA[i] + (tmpB[i] - tmpA[i]) * r;
	} else grad(x.g, x.rnd ? r : t, o, at);
}

// the shape's local spawn point and direction (Unity's shape types)
function shapePoint(s, out) {
	const rnd = Math.random;
	let x = 0, y = 0, z = 0, dx = 0, dy = 0, dz = 1;
	if (s) {
		const r = s.r, inner = 1 - s.rt;
		switch (s.type) {
			case 0: case 1: case 2: case 3: { // sphere / hemisphere (and shells)
				const u = rnd() * 2 - 1, a = rnd() * TAU, q = Math.sqrt(1 - u * u);
				dx = q * Math.cos(a); dy = q * Math.sin(a); dz = s.type >= 2 ? Math.abs(u) : u;
				const k = r * (s.type === 1 || s.type === 3 ? 1 : inner + (1 - inner) * Math.cbrt(rnd()));
				x = dx * k; y = dy * k; z = dz * k;
				break;
			}
			case 5: case 15: case 16: { // box
				const sc = s.scl;
				x = (rnd() - 0.5) * sc[0]; y = (rnd() - 0.5) * sc[1]; z = (rnd() - 0.5) * sc[2];
				dx = 0; dy = 0; dz = 1;
				break;
			}
			case 10: case 11: case 17: { // circle, its edge, donut
				const a = rnd() * s.arc, k = r * (s.type === 11 ? 1 : inner + (1 - inner) * Math.sqrt(rnd()));
				dx = Math.cos(a); dy = Math.sin(a); dz = 0;
				x = dx * k; y = dy * k;
				break;
			}
			case 12: { // edge: along x, out along y
				x = (rnd() * 2 - 1) * r; dx = 0; dy = 1; dz = 0;
				break;
			}
			case 18: { // rectangle
				x = rnd() - 0.5; y = rnd() - 0.5;
				break;
			}
			default: { // cones (4, 7, 8, 9) and the mesh shapes: from the base disc, out along the angle
				const a = rnd() * s.arc, k = s.type === 7 || s.type === 9 ? 1 : inner + (1 - inner) * Math.sqrt(rnd());
				const cx = Math.cos(a) * k, cy = Math.sin(a) * k, sa = Math.sin(s.angle), ca = Math.cos(s.angle);
				x = cx * r; y = cy * r;
				dx = cx * sa; dy = cy * sa; dz = ca;
				const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
				if (s.type === 8 || s.type === 9) { const h = rnd() * s.len; x += dx * h; y += dy * h; z += dz * h; }
			}
		}
		if (s.sphDir) { const l = Math.hypot(x, y, z) || 1; dx += (x / l - dx) * s.sphDir; dy += (y / l - dy) * s.sphDir; dz += (z / l - dz) * s.sphDir; }
		if (s.rndDir) { const u = rnd() * 2 - 1, a = rnd() * TAU, q = Math.sqrt(1 - u * u); dx += (q * Math.cos(a) - dx) * s.rndDir; dy += (q * Math.sin(a) - dy) * s.rndDir; dz += (u - dz) * s.rndDir; }
		// the shape's own transform: scale (not for boxes, scaled above), rotation (Z, X, Y), position
		if (s.type !== 5 && s.type !== 15 && s.type !== 16) { x *= s.scl[0]; y *= s.scl[1]; z *= s.scl[2]; }
		const [rx, ry, rz] = s.rot;
		if (rx || ry || rz) {
			const rot = (v) => {
				let [a, b, c] = v, t;
				if (rz) { const cz = Math.cos(rz), sz = Math.sin(rz); t = a * cz - b * sz; b = a * sz + b * cz; a = t; }
				if (rx) { const cx = Math.cos(rx), sx = Math.sin(rx); t = b * cx - c * sx; c = b * sx + c * cx; b = t; }
				if (ry) { const cy = Math.cos(ry), sy = Math.sin(ry); t = a * cy + c * sy; c = -a * sy + c * cy; a = t; }
				return [a, b, c];
			};
			[x, y, z] = rot([x, y, z]); [dx, dy, dz] = rot([dx, dy, dz]);
		}
		x += s.pos[0]; y += s.pos[1]; z += s.pos[2];
	}
	out[0] = x; out[1] = y; out[2] = z; out[3] = dx; out[4] = dy; out[5] = dz;
}

const P_FLOATS = 20; // x y z  vx vy vz  age life  sx sy  rot rotSign  r g b a  rnd0 rnd1 rnd2 frame0
const sp = new Float64Array(6);
const fr = new Float32Array(4); // a texture sheet frame: u0 v0 u1 v1
let mv = new Float32Array(3 * 256); // a mesh particle's vertices in the world
const TP = 16; // points a particle's trail keeps
const rp = new Float32Array((TP + 1) * 3), rd = new Float32Array(TP + 1); // a particle trail's points, their distance from the head
const nv = new Float32Array(3), sm = new Float32Array(16);

// the noise field at (x, y, z) at scroll s, each axis in [-1, 1], into nv
// (sums of sines: a cheap stand-in for Unity's noise)
function noise3(x, y, z, s) {
	nv[0] = Math.sin(y * 1.7 + Math.cos(z * 1.3 + s) * 1.5 + s * 0.8) * 0.6 + Math.sin(z * 2.9 - x * 0.7 + s * 1.3) * 0.4;
	nv[1] = Math.sin(z * 1.5 + Math.cos(x * 1.1 - s) * 1.5 + s * 0.9) * 0.6 + Math.sin(x * 2.7 - y * 0.8 - s * 1.1) * 0.4;
	nv[2] = Math.sin(x * 1.9 + Math.cos(y * 1.2 + s * 0.7) * 1.5 - s * 0.6) * 0.6 + Math.sin(y * 2.5 - z * 0.9 + s * 1.2) * 0.4;
}
// a sub-emitter's particles for one start: its bursts (all: at a death) or none;
// at a death with no bursts, its rate over its duration (kept small)
function subCount(c, all) {
	const d = c.d;
	let n = 0;
	for (const b of d.bursts || []) n += Math.round(curve(b[1], 0, Math.random())) * Math.max(1, Math.min(4, b[2] || 1));
	if (!n && all) n = Math.round(curve(d.rate, 0, Math.random()) * (d.dur || 1));
	return Math.min(n, 64);
}
const rgba8 = (r, g, b, a) => (Math.min(255, Math.max(0, a) * 255) << 24) | (Math.min(255, Math.max(0, b) * 255) << 16) | (Math.min(255, Math.max(0, g) * 255) << 8) | Math.min(255, Math.max(0, r) * 255);

// particle o's frame of the texture sheet (uv) at t of its life, into fr
function sheet(uv, p, o, t) {
	fr[0] = 0; fr[1] = 0; fr[2] = 1; fr[3] = 1;
	if (!uv) return;
	const n = uv.tx * uv.ty, rows = uv.row !== null;
	const count = rows ? uv.tx : n;
	let f = uv.time === 1 ? p[o + 6] * uv.fps : curve(uv.frame, (t * uv.cycles) % 1, p[o + 16]) * count;
	f = Math.floor(f + p[o + 19]) % count;
	if (f < 0) f += count;
	let cx = f % uv.tx, cy = Math.floor(f / uv.tx);
	if (rows) cy = uv.row >= 0 ? uv.row : Math.floor(p[o + 18] * uv.ty);
	fr[0] = cx / uv.tx; fr[2] = (cx + 1) / uv.tx;
	fr[3] = 1 - cy / uv.ty; fr[1] = 1 - (cy + 1) / uv.ty;
}

// One ParticleSystem on a node of a scene instance
export class Emitter {
	constructor(node, ps, psr) {
		this.node = node; this.d = ps; this.r = psr;
		this.cap = Math.max(1, Math.min(ps.max || 1000, 600));
		// (made on its first particle: most of a map's systems never emit)
		this.p = null;
		this.n = 0;
		// ws: its particles are kept in world space (its own setting, or as another's
		// sub-emitter); sub: it emits only when its parent's particles start it;
		// subs: the ones its own start; trails: its particles keep trails (th)
		this.ws = !!ps.world; this.sub = false; this.parent = null; this.subs = null; this.trails = false; this.th = null; this.nt = 0;
		this.reset();
	}
	// (re)start, as Play() does
	reset() {
		const d = this.d;
		this.time = -curve(d.delay, 0, Math.random());
		this.acc = 0; this.distAcc = 0; this.last = null; this.stopped = false;
		this.bursts = (d.bursts || []).map((b) => ({ at: b[0], left: b[2] || 1 }));
	}
	// stop emitting; the live particles play out
	stop() { this.stopped = true; }
	get done() { return this.n === 0 && (this.sub ? !this.parent || this.parent.done : this.stopped || (!this.d.loop && this.time > this.d.dur)); }
	// the emitter's matrix by its scaling mode: world (Hierarchy), world
	// place and turn with its own scale (Local), unscaled (Shape)
	matrix(W, o, local, out) {
		for (let i = 0; i < 16; i++) out[i] = W[o + i];
		const mode = this.d.scaling;
		if (mode === 0) return out;
		for (let c = 0; c < 3; c++) {
			const l = Math.hypot(out[c * 4], out[c * 4 + 1], out[c * 4 + 2]) || 1, k = (mode === 1 ? local[7 + c] : 1) / l;
			out[c * 4] *= k; out[c * 4 + 1] *= k; out[c * 4 + 2] *= k;
		}
		return out;
	}
	emit(count, M, systemT) {
		const d = this.d, p = (this.p ||= new Float32Array(this.cap * P_FLOATS));
		if (this.trails && !this.th) { this.th = new Float32Array(this.cap * TP * 4); this.tn = new Uint8Array(this.cap); this.tl = new Float32Array(this.cap); this.tk = new Uint8Array(this.cap); }
		for (let k = 0; k < count && this.n < this.cap; k++) {
			const i = this.n++, o = i * P_FLOATS, r0 = Math.random(), r1 = Math.random(), r2 = Math.random();
			shapePoint(d.shape, sp);
			const v = curve(d.v, systemT, Math.random());
			let x = sp[0], y = sp[1], z = sp[2], vx = sp[3] * v, vy = sp[4] * v, vz = sp[5] * v;
			if (this.ws) {
				const wx = M[0] * x + M[4] * y + M[8] * z + M[12], wy = M[1] * x + M[5] * y + M[9] * z + M[13], wz = M[2] * x + M[6] * y + M[10] * z + M[14];
				const ux = M[0] * vx + M[4] * vy + M[8] * vz, uy = M[1] * vx + M[5] * vy + M[9] * vz, uz = M[2] * vx + M[6] * vy + M[10] * vz;
				x = wx; y = wy; z = wz; vx = ux; vy = uy; vz = uz;
			}
			p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = vx; p[o + 4] = vy; p[o + 5] = vz;
			p[o + 6] = 0; p[o + 7] = Math.max(0.01, curve(d.life, systemT, Math.random()));
			const s = curve(d.size, systemT, r0);
			p[o + 8] = s; p[o + 9] = d.sizeY !== undefined ? curve(d.sizeY, systemT, r0) : s;
			p[o + 10] = curve(d.rot, systemT, Math.random()); p[o + 11] = d.flipRot && Math.random() < d.flipRot ? -1 : 1;
			colour(d.color, systemT, Math.random(), p, o + 12);
			p[o + 16] = r0; p[o + 17] = r1; p[o + 18] = r2;
			p[o + 19] = d.uv ? curve(d.uv.start, 0, Math.random()) : 0;
			if (this.th) { const t = d.trail; this.tn[i] = 0; this.tk[i] = Math.random() < t.ratio ? 1 : 0; this.tl[i] = Math.max(0.01, curve(t.life, systemT, Math.random()) * p[o + 7]); }
			// (a birth sub-emitter's bursts go off as the particle starts)
			if (this.subs) for (const s of this.subs) if (s.type === 0) this.spawn(s, o, subCount(s.e, false));
		}
	}
	// sub-emitter s: count new particles where this system's particle (at
	// float o) is, taking its colour (props 1), size (2) and turn (4)
	spawn(s, o, count) {
		if (count <= 0 || (s.p < 1 && Math.random() > s.p)) return;
		const c = s.e, p = this.p, M = this.M, C = c.M;
		let x = p[o], y = p[o + 1], z = p[o + 2];
		if (!this.ws) { const a = x, b = y, cc = z; x = M[0] * a + M[4] * b + M[8] * cc + M[12]; y = M[1] * a + M[5] * b + M[9] * cc + M[13]; z = M[2] * a + M[6] * b + M[10] * cc + M[14]; }
		// (the sub-emitter's own turn and scale, at the particle; unit before its first step)
		if (C[0] || C[5] || C[10]) for (let k = 0; k < 12; k++) sm[k] = C[k];
		else { sm.fill(0); sm[0] = sm[5] = sm[10] = 1; }
		sm[12] = x; sm[13] = y; sm[14] = z; sm[15] = 1;
		const n0 = c.n;
		c.emit(count, sm, 0);
		const props = s.props, cp = c.p;
		if (props) for (let j = n0; j < c.n; j++) {
			const q = j * P_FLOATS;
			if (props & 1) { cp[q + 12] *= p[o + 12]; cp[q + 13] *= p[o + 13]; cp[q + 14] *= p[o + 14]; cp[q + 15] *= p[o + 15]; }
			if (props & 2) { cp[q + 8] *= p[o + 8]; cp[q + 9] *= p[o + 9]; }
			if (props & 4) cp[q + 10] += p[o + 10];
		}
	}
	// a step of dt seconds; W/o: the node's world matrix, local: its TRS
	update(dt, W, o, local, M) {
		const d = this.d;
		dt *= d.speed;
		this.matrix(W, o, local, M);
		// emission
		if (!this.stopped && !this.sub) {
			const t0 = this.time;
			this.time += dt;
			// (the part of this step after the start delay)
			const span = t0 < 0 ? Math.max(0, this.time) : dt;
			if (this.time >= 0) {
				if (this.time > d.dur && d.loop && d.dur > 0) {
					this.time %= d.dur;
					for (let i = 0; i < this.bursts.length; i++) { this.bursts[i].at = d.bursts[i][0]; this.bursts[i].left = d.bursts[i][2] || 1; }
				}
				const live = d.loop || this.time <= d.dur;
				const st = d.dur > 0 ? Math.min(1, this.time / d.dur) : 0;
				if (live) {
					this.acc += curve(d.rate, st, Math.random()) * span;
					if (d.rateDist) {
						const x = M[12], y = M[13], z = M[14];
						if (this.last) this.distAcc += Math.hypot(x - this.last[0], y - this.last[1], z - this.last[2]) * curve(d.rateDist, st, Math.random());
						(this.last ||= [0, 0, 0]).splice(0, 3, x, y, z);
					}
					let n = Math.floor(this.acc) + Math.floor(this.distAcc);
					this.acc -= Math.floor(this.acc); this.distAcc -= Math.floor(this.distAcc);
					for (let i = 0; i < this.bursts.length; i++) {
						const b = this.bursts[i], bd = d.bursts[i];
						while (b.left > 0 && this.time >= b.at) {
							if (Math.random() <= bd[4]) n += Math.round(curve(bd[1], st, Math.random()));
							b.left--; b.at += Math.max(0.01, bd[3]);
						}
					}
					if (n > 0) this.emit(n, M, st);
				}
			}
		}
		// the particles
		const p = this.p, g = curve(d.grav, 0, 0.5) * 9.81 * dt, vol = d.vol, force = d.force, lim = d.lim, nz = d.noise, subs = this.subs;
		if (nz) this.nt += dt * curve(nz.scroll, 0, 0.5);
		if (subs) for (const s of subs) if (s.type === 0) { const cd = s.e.d; s.k = curve(cd.rate, 0, Math.random()) * dt; s.kd = cd.rateDist ? curve(cd.rateDist, 0, Math.random()) * dt : 0; }
		for (let i = 0; i < this.n; ) {
			const o = i * P_FLOATS;
			p[o + 6] += dt;
			if (p[o + 6] >= p[o + 7]) {
				// (a death sub-emitter goes off where the particle ends)
				if (subs) for (const s of subs) if (s.type === 2) this.spawn(s, o, subCount(s.e, true));
				this.n--;
				if (i < this.n) {
					p.copyWithin(o, this.n * P_FLOATS, this.n * P_FLOATS + P_FLOATS);
					if (this.th) { const a = this.n * TP * 4; this.th.copyWithin(i * TP * 4, a, a + TP * 4); this.tn[i] = this.tn[this.n]; this.tl[i] = this.tl[this.n]; this.tk[i] = this.tk[this.n]; }
				}
				continue;
			}
			const t = p[o + 6] / p[o + 7];
			if (g) p[o + 4] -= g;
			if (force) { p[o + 3] += curve(force.x, t, p[o + 16]) * dt; p[o + 4] += curve(force.y, t, p[o + 17]) * dt; p[o + 5] += curve(force.z, t, p[o + 18]) * dt; }
			if (lim) {
				const m = curve(lim.mag, t, p[o + 16]), sp2 = Math.hypot(p[o + 3], p[o + 4], p[o + 5]);
				if (sp2 > m && sp2 > 0) { const k = 1 - ((sp2 - m) / sp2) * Math.min(1, lim.damp * dt * 30); p[o + 3] *= k; p[o + 4] *= k; p[o + 5] *= k; }
				const dr = curve(lim.drag, t, p[o + 17]);
				if (dr) { const k = Math.max(0, 1 - dr * dt); p[o + 3] *= k; p[o + 4] *= k; p[o + 5] *= k; }
			}
			let vx = p[o + 3], vy = p[o + 4], vz = p[o + 5];
			if (vol) {
				const mod = vol.mod === 1 ? 1 : curve(vol.mod, t, p[o + 16]);
				vx = (vx + curve(vol.x, t, p[o + 16])) * mod; vy = (vy + curve(vol.y, t, p[o + 17])) * mod; vz = (vz + curve(vol.z, t, p[o + 18])) * mod;
				const rad = curve(vol.radial, t, p[o + 16]);
				if (rad) { const l = Math.hypot(p[o], p[o + 1], p[o + 2]) || 1; vx += (p[o] / l) * rad; vy += (p[o + 1] / l) * rad; vz += (p[o + 2] / l) * rad; }
			}
			if (nz) {
				noise3(p[o] * nz.f, p[o + 1] * nz.f, p[o + 2] * nz.f, this.nt);
				const sc = (nz.damp ? 1 / Math.max(0.01, nz.f) : 1) * curve(nz.pos, t, p[o + 16]), k = curve(nz.s, t, p[o + 16]) * sc;
				vx += nv[0] * k; vy += nv[1] * (nz.sy !== undefined ? curve(nz.sy, t, p[o + 16]) * sc : k); vz += nv[2] * (nz.sz !== undefined ? curve(nz.sz, t, p[o + 16]) * sc : k);
			}
			p[o] += vx * dt; p[o + 1] += vy * dt; p[o + 2] += vz * dt;
			if (d.rol) p[o + 10] += curve(d.rol, t, p[o + 17]) * dt * p[o + 11];
			if (this.th && this.tk[i]) this.trailStep(i, o, dt);
			// (a birth sub-emitter follows the particle, by its rate and the distance it goes)
			if (subs) for (const s of subs) if (s.type === 0) { const n = Math.floor(s.k + s.kd * Math.hypot(vx, vy, vz) + Math.random()); if (n > 0) this.spawn(s, o, n); }
			i++;
		}
	}
	// particle i's trail: its points age (dropped after its trail's lifetime),
	// and a new one where it is once it has moved minDist
	trailStep(i, o, dt) {
		const th = this.th, b = i * TP * 4, life = this.tl[i], p = this.p;
		let n = this.tn[i], drop = 0;
		for (let k = 0; k < n; k++) if ((th[b + k * 4 + 3] += dt) >= life) drop = k + 1;
		if (drop) { th.copyWithin(b, b + drop * 4, b + n * 4); n -= drop; }
		const x = p[o], y = p[o + 1], z = p[o + 2], l = b + (n - 1) * 4;
		if (!n || Math.hypot(x - th[l], y - th[l + 1], z - th[l + 2]) >= Math.max(this.d.trail.minDist, 0.01)) {
			if (n === TP) { th.copyWithin(b, b + 4, b + n * 4); n--; }
			const k = b + n * 4;
			th[k] = x; th[k + 1] = y; th[k + 2] = z; th[k + 3] = 0; n++;
		}
		this.tn[i] = n;
	}
	// the particles' trails as ribbons facing the camera (PTrails draws them):
	// width (widthOverTrail, x the particle's size) and colour (colorOverTrail)
	// from the particle (0) to the trail's end (1), x colorOverLifetime
	writeTrails(V, U32, q, maxQ, M, cam) {
		const d = this.d, tr = d.trail, p = this.p, th = this.th, f = cam.fwd, ks = Math.hypot(M[0], M[1], M[2]) || 1;
		let w = 0;
		for (let i = 0; i < this.n && q + w < maxQ; i++) {
			const n = this.tn[i];
			if (!this.tk[i] || !n) continue;
			const o = i * P_FLOATS, t = p[o + 6] / p[o + 7], b = i * TP * 4;
			// the particle, then its trail's points newest first
			rp[0] = p[o]; rp[1] = p[o + 1]; rp[2] = p[o + 2];
			let m = 1;
			for (let k = n - 1; k >= 0; k--, m++) { rp[m * 3] = th[b + k * 4]; rp[m * 3 + 1] = th[b + k * 4 + 1]; rp[m * 3 + 2] = th[b + k * 4 + 2]; }
			if (!this.ws) for (let k = 0; k < m; k++) { const x = rp[k * 3], y = rp[k * 3 + 1], z = rp[k * 3 + 2]; rp[k * 3] = M[0] * x + M[4] * y + M[8] * z + M[12]; rp[k * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; rp[k * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14]; }
			rd[0] = 0;
			for (let k = 1; k < m; k++) rd[k] = rd[k - 1] + Math.hypot(rp[k * 3] - rp[k * 3 - 3], rp[k * 3 + 1] - rp[k * 3 - 2], rp[k * 3 + 2] - rp[k * 3 - 1]);
			const len = rd[m - 1];
			if (m < 2 || len < 1e-4) continue;
			let cr = 1, cg = 1, cb = 1, ca = 1;
			if (tr.inherit) { cr = p[o + 12]; cg = p[o + 13]; cb = p[o + 14]; ca = p[o + 15]; if (d.col) { colour(d.col, t, p[o + 17], tmpA, 0); cr *= tmpA[0]; cg *= tmpA[1]; cb *= tmpA[2]; ca *= tmpA[3]; } }
			colour(tr.col, t, p[o + 18], tmpA, 0); cr *= tmpA[0]; cg *= tmpA[1]; cb *= tmpA[2]; ca *= tmpA[3];
			if (ca <= 0.002) continue;
			let size = 1;
			if (tr.sizeW) { size = p[o + 8] * ks; if (d.sol) size *= curve(d.sol, t, p[o + 16]); }
			let sx0 = 0, sy0 = 0, sz0 = 0, w0 = 0, c0 = 0, u0 = 0;
			for (let k = 0; k < m && q + w < maxQ; k++) {
				const a = Math.max(0, k - 1) * 3, e = Math.min(m - 1, k + 1) * 3;
				const dx = rp[a] - rp[e], dy = rp[a + 1] - rp[e + 1], dz = rp[a + 2] - rp[e + 2];
				let sx = dy * f[2] - dz * f[1], sy = dz * f[0] - dx * f[2], sz = dx * f[1] - dy * f[0];
				const sl = Math.hypot(sx, sy, sz);
				if (sl < 1e-6) { sx = sx0; sy = sy0; sz = sz0; } else { sx /= sl; sy /= sl; sz /= sl; }
				const u = rd[k] / len, half = curve(tr.w, u, p[o + 16]) * size * 0.5;
				colour(tr.colT, u, p[o + 17], tmpB, 0);
				const col = rgba8(cr * tmpB[0], cg * tmpB[1], cb * tmpB[2], ca * tmpB[3]);
				const tu = tr.texMode === 1 ? rd[k] : u;
				if (k > 0) {
					const s = (q + w) * 24, x0 = rp[k * 3 - 3], y0 = rp[k * 3 - 2], z0 = rp[k * 3 - 1], x1 = rp[k * 3], y1 = rp[k * 3 + 1], z1 = rp[k * 3 + 2];
					V[s] = x0 - sx0 * w0; V[s + 1] = y0 - sy0 * w0; V[s + 2] = z0 - sz0 * w0; V[s + 3] = u0; V[s + 4] = 0; U32[s + 5] = c0;
					V[s + 6] = x1 - sx * half; V[s + 7] = y1 - sy * half; V[s + 8] = z1 - sz * half; V[s + 9] = tu; V[s + 10] = 0; U32[s + 11] = col;
					V[s + 12] = x0 + sx0 * w0; V[s + 13] = y0 + sy0 * w0; V[s + 14] = z0 + sz0 * w0; V[s + 15] = u0; V[s + 16] = 1; U32[s + 17] = c0;
					V[s + 18] = x1 + sx * half; V[s + 19] = y1 + sy * half; V[s + 20] = z1 + sz * half; V[s + 21] = tu; V[s + 22] = 1; U32[s + 23] = col;
					w++;
				}
				sx0 = sx; sy0 = sy; sz0 = sz; w0 = half; c0 = col; u0 = tu;
			}
		}
		return w;
	}
	// the quads into V (floats: x y z u v, then the colour as 4 bytes in
	// U32), from quad q; returns the quads written. cam: { right, up, fwd }
	write(V, U32, q, maxQ, M, cam) {
		if (this.md) return this.writeMesh(V, U32, q, maxQ, M, cam);
		const d = this.d, r = this.r, p = this.p, uv = d.uv;
		const R = cam.right, Up = cam.up;
		// world scale of the particles' size (the emitter matrix's x axis)
		const ks = Math.hypot(M[0], M[1], M[2]) || 1;
		let w = 0;
		for (let i = 0; i < this.n && q + w < maxQ; i++) {
			const o = i * P_FLOATS, t = p[o + 6] / p[o + 7];
			let x = p[o], y = p[o + 1], z = p[o + 2];
			if (!this.ws) { const a = x, b = y, c = z; x = M[0] * a + M[4] * b + M[8] * c + M[12]; y = M[1] * a + M[5] * b + M[9] * c + M[13]; z = M[2] * a + M[6] * b + M[10] * c + M[14]; }
			let sx = p[o + 8], sy = p[o + 9];
			if (d.sol) { const k = curve(d.sol, t, p[o + 16]); sx *= k; sy *= d.solY !== undefined ? curve(d.solY, t, p[o + 16]) : k; }
			sx *= ks * 0.5; sy *= ks * 0.5;
			if (sx <= 0 && sy <= 0) continue;
			// colour
			let cr = p[o + 12], cg = p[o + 13], cb = p[o + 14], ca = p[o + 15];
			if (d.col) { colour(d.col, t, p[o + 17], tmpA, 0); cr *= tmpA[0]; cg *= tmpA[1]; cb *= tmpA[2]; ca *= tmpA[3]; }
			if (ca <= 0.002) continue;
			const col = (Math.min(255, ca * 255) << 24) | (Math.min(255, cb * 255) << 16) | (Math.min(255, cg * 255) << 8) | Math.min(255, cr * 255);
			// texture sheet frame
			sheet(uv, p, o, t);
			const u0 = fr[0], v0 = fr[1], u1 = fr[2], v1 = fr[3];
			// the quad's axes
			let ax, ay, az, bx, by, bz;
			if (r.mode === 2) { ax = 1; ay = 0; az = 0; bx = 0; by = 0; bz = -1; } // horizontal: flat on the ground
			else { ax = R[0]; ay = R[1]; az = R[2]; bx = Up[0]; by = Up[1]; bz = Up[2]; }
			if (r.mode === 1) {
				// stretched along the velocity seen on screen
				let vx = p[o + 3], vy = p[o + 4], vz = p[o + 5];
				if (!this.ws) { const a = vx, b = vy, c = vz; vx = M[0] * a + M[4] * b + M[8] * c; vy = M[1] * a + M[5] * b + M[9] * c; vz = M[2] * a + M[6] * b + M[10] * c; }
				const f = cam.fwd, dp = vx * f[0] + vy * f[1] + vz * f[2];
				vx -= dp * f[0]; vy -= dp * f[1]; vz -= dp * f[2];
				const sl = Math.hypot(vx, vy, vz);
				if (sl > 1e-5) {
					bx = vx / sl; by = vy / sl; bz = vz / sl;
					ax = by * f[2] - bz * f[1]; ay = bz * f[0] - bx * f[2]; az = bx * f[1] - by * f[0];
					sy = sx * r.len + sl * r.vel * 0.5;
				}
			} else {
				const rot = p[o + 10];
				if (rot) {
					const c = Math.cos(rot), s = Math.sin(rot);
					const nax = ax * c + bx * s, nay = ay * c + by * s, naz = az * c + bz * s;
					bx = bx * c - ax * s; by = by * c - ay * s; bz = bz * c - az * s;
					ax = nax; ay = nay; az = naz;
				}
			}
			ax *= sx; ay *= sx; az *= sx; bx *= sy; by *= sy; bz *= sy;
			const k = (q + w) * 24;
			V[k] = x - ax - bx; V[k + 1] = y - ay - by; V[k + 2] = z - az - bz; V[k + 3] = u0; V[k + 4] = v0; U32[k + 5] = col;
			V[k + 6] = x + ax - bx; V[k + 7] = y + ay - by; V[k + 8] = z + az - bz; V[k + 9] = u1; V[k + 10] = v0; U32[k + 11] = col;
			V[k + 12] = x - ax + bx; V[k + 13] = y - ay + by; V[k + 14] = z - az + bz; V[k + 15] = u0; V[k + 16] = v1; U32[k + 17] = col;
			V[k + 18] = x + ax + bx; V[k + 19] = y + ay + by; V[k + 20] = z + az + bz; V[k + 21] = u1; V[k + 22] = v1; U32[k + 23] = col;
			w++;
		}
		return w;
	}
	// 3D mesh particles (rocks, rings, spheres): each its mesh (md: the first
	// submesh's vertices), sized, turned about its z and tinted, along the
	// camera's axes (View), the world's (World) or the emitter's (Local); a
	// triangle a quad (its 4th corner repeats the 3rd)
	writeMesh(V, U32, q, maxQ, M, cam) {
		const d = this.d, p = this.p, md = this.md, pos = md.pos, muv = md.uv, vc = md.col, tri = md.tri, nt = tri.length / 3, nv = pos.length / 3;
		const ks = Math.hypot(M[0], M[1], M[2]) || 1, align = this.r.align;
		let Xx, Xy, Xz, Yx, Yy, Yz, Zx, Zy, Zz;
		if (align === 1) { Xx = 1; Xy = 0; Xz = 0; Yx = 0; Yy = 1; Yz = 0; Zx = 0; Zy = 0; Zz = 1; }
		else if (align === 2) {
			const ly = Math.hypot(M[4], M[5], M[6]) || 1, lz = Math.hypot(M[8], M[9], M[10]) || 1;
			Xx = M[0] / ks; Xy = M[1] / ks; Xz = M[2] / ks; Yx = M[4] / ly; Yy = M[5] / ly; Yz = M[6] / ly; Zx = M[8] / lz; Zy = M[9] / lz; Zz = M[10] / lz;
		} else { const R = cam.right, U = cam.up, F = cam.fwd; Xx = R[0]; Xy = R[1]; Xz = R[2]; Yx = U[0]; Yy = U[1]; Yz = U[2]; Zx = F[0]; Zy = F[1]; Zz = F[2]; }
		if (mv.length < nv * 3) mv = new Float32Array(nv * 3);
		let w = 0;
		for (let i = 0; i < this.n && q + w + nt <= maxQ; i++) {
			const o = i * P_FLOATS, t = p[o + 6] / p[o + 7];
			let x = p[o], y = p[o + 1], z = p[o + 2];
			if (!this.ws) { const a = x, b = y, c = z; x = M[0] * a + M[4] * b + M[8] * c + M[12]; y = M[1] * a + M[5] * b + M[9] * c + M[13]; z = M[2] * a + M[6] * b + M[10] * c + M[14]; }
			let sx = p[o + 8], sy = p[o + 9], sz = d.sizeZ !== undefined ? curve(d.sizeZ, 0, p[o + 16]) : sx;
			if (d.sol) { const k = curve(d.sol, t, p[o + 16]); sx *= k; sy *= d.solY !== undefined ? curve(d.solY, t, p[o + 16]) : k; sz *= d.solZ !== undefined ? curve(d.solZ, t, p[o + 16]) : k; }
			sx *= ks; sy *= ks; sz *= ks;
			if (sx <= 0 && sy <= 0) continue;
			let cr = p[o + 12], cg = p[o + 13], cb = p[o + 14], ca = p[o + 15];
			if (d.col) { colour(d.col, t, p[o + 17], tmpA, 0); cr *= tmpA[0]; cg *= tmpA[1]; cb *= tmpA[2]; ca *= tmpA[3]; }
			if (ca <= 0.002) continue;
			const col = (Math.min(255, ca * 255) << 24) | (Math.min(255, cb * 255) << 16) | (Math.min(255, cg * 255) << 8) | Math.min(255, cr * 255);
			sheet(d.uv, p, o, t);
			const u0 = fr[0], v0 = fr[1], du = fr[2] - u0, dv = fr[3] - v0;
			// the particle's axes: x and y turned by its rotation, then scaled
			const rot = p[o + 10], c = Math.cos(rot), s = Math.sin(rot);
			const ax = (Xx * c + Yx * s) * sx, ay = (Xy * c + Yy * s) * sx, az = (Xz * c + Yz * s) * sx;
			const bx = (Yx * c - Xx * s) * sy, by = (Yy * c - Xy * s) * sy, bz = (Yz * c - Xz * s) * sy;
			const zx = Zx * sz, zy = Zy * sz, zz = Zz * sz;
			for (let v = 0; v < nv; v++) {
				const mx = pos[v * 3], my = pos[v * 3 + 1], mz = pos[v * 3 + 2];
				mv[v * 3] = x + ax * mx + bx * my + zx * mz; mv[v * 3 + 1] = y + ay * mx + by * my + zy * mz; mv[v * 3 + 2] = z + az * mx + bz * my + zz * mz;
			}
			for (let k = 0; k < nt; k++, w++) {
				const b = (q + w) * 24;
				for (let e = 0; e < 4; e++) {
					const vi = tri[k * 3 + (e < 3 ? e : 2)], s6 = b + e * 6;
					V[s6] = mv[vi * 3]; V[s6 + 1] = mv[vi * 3 + 1]; V[s6 + 2] = mv[vi * 3 + 2];
					V[s6 + 3] = u0 + muv[vi * 2] * du; V[s6 + 4] = v0 + muv[vi * 2 + 1] * dv;
					U32[s6 + 5] = vc ? (((vc[vi * 4 + 3] * ca) | 0) << 24) | (((vc[vi * 4 + 2] * Math.min(1, cb)) | 0) << 16) | (((vc[vi * 4 + 1] * Math.min(1, cg)) | 0) << 8) | ((vc[vi * 4] * Math.min(1, cr)) | 0) : col;
				}
			}
		}
		return w;
	}
}

// an Emitter's particles' trails, drawn with their own material (the
// renderer's second); the Emitter keeps and steps them
export class PTrails {
	constructor(e) { this.e = e; this.node = e.node; this.r = e.r; this.M = e.M; this.local = e.local; this.on = false; }
	get n() { return this.e.th ? this.e.n : 0; }
	set n(v) {}
	reset() {}
	stop() {}
	get done() { return true; }
	update() {}
	write(V, U32, q, maxQ, M, cam) { return this.e.writeTrails(V, U32, q, maxQ, this.e.M, cam); }
}

const TRAIL_CAP = 64; // points a trail keeps
const tc = new Float32Array(4);

// One TrailRenderer on a node: the points the node leaves behind (one each
// time it has moved minDist, each kept for `time` seconds) and the node
// itself at the head, drawn as a ribbon facing the camera; its width (curve x
// w) and colour (gradient) go from the head (0) to the tail (1) by length.
// It has an Emitter's shape, so a scene draws it as one.
export class Trail {
	constructor(node, tr) {
		this.node = node; this.t = tr; this.r = tr;
		this.pts = new Float32Array(TRAIL_CAP * 4); // x y z age, oldest first
		this.dist = new Float32Array(TRAIL_CAP + 1);
		this.n = 0;
		this.reset();
	}
	reset() { this.n = 0; this.stopped = !this.t.emit; this.hx = this.hy = this.hz = 0; }
	stop() { this.stopped = true; }
	get done() { return this.n === 0 && this.stopped; }
	update(dt, W, o, local, M) {
		for (let i = 0; i < 16; i++) M[i] = W[o + i];
		const pts = this.pts, life = this.t.time;
		let drop = 0;
		for (let i = 0; i < this.n; i++) if ((pts[i * 4 + 3] += dt) >= life) drop = i + 1;
		if (drop) { pts.copyWithin(0, drop * 4, this.n * 4); this.n -= drop; }
		if (this.stopped) return;
		const x = M[12], y = M[13], z = M[14];
		this.hx = x; this.hy = y; this.hz = z;
		const l = (this.n - 1) * 4;
		if (this.n && Math.hypot(x - pts[l], y - pts[l + 1], z - pts[l + 2]) < Math.max(this.t.minDist, 0.01)) return;
		if (this.n === TRAIL_CAP) { pts.copyWithin(0, 4, this.n * 4); this.n--; }
		const k = this.n++ * 4;
		pts[k] = x; pts[k + 1] = y; pts[k + 2] = z; pts[k + 3] = 0;
	}
	// point i of the ribbon: 0 the head, then the kept points newest first
	px(i) { return i === 0 ? this.hx : this.pts[(this.n - i) * 4]; }
	py(i) { return i === 0 ? this.hy : this.pts[(this.n - i) * 4 + 1]; }
	pz(i) { return i === 0 ? this.hz : this.pts[(this.n - i) * 4 + 2]; }
	write(V, U32, q, maxQ, M, cam) {
		const t = this.t, m = this.stopped ? this.n : this.n + 1, f = cam.fwd, dist = this.dist;
		// (stopped: the head is the newest kept point)
		const off = this.stopped ? 1 : 0;
		if (m < 2) return 0;
		dist[0] = 0;
		for (let i = 1; i < m; i++) dist[i] = dist[i - 1] + Math.hypot(this.px(i + off) - this.px(i - 1 + off), this.py(i + off) - this.py(i - 1 + off), this.pz(i + off) - this.pz(i - 1 + off));
		const len = dist[m - 1];
		if (len < 1e-4) return 0;
		let w = 0, sx0 = 0, sy0 = 0, sz0 = 0, w0 = 0, c0 = 0, u0 = 0;
		for (let i = 0; i < m && q + w < maxQ; i++) {
			const a = Math.max(0, i - 1), b = Math.min(m - 1, i + 1);
			// across the ribbon: the way it runs x the camera's forward
			let dx = this.px(a + off) - this.px(b + off), dy = this.py(a + off) - this.py(b + off), dz = this.pz(a + off) - this.pz(b + off);
			let sx = dy * f[2] - dz * f[1], sy = dz * f[0] - dx * f[2], sz = dx * f[1] - dy * f[0];
			const sl = Math.hypot(sx, sy, sz);
			if (sl < 1e-6) { sx = sx0; sy = sy0; sz = sz0; } else { sx /= sl; sy /= sl; sz /= sl; }
			const u = dist[i] / len, half = t.w * hermite(t.wk, u) * 0.5;
			grad(t.g, u, tc, 0);
			const col = (Math.min(255, Math.max(0, tc[3]) * 255) << 24) | (Math.min(255, tc[2] * 255) << 16) | (Math.min(255, tc[1] * 255) << 8) | Math.min(255, tc[0] * 255);
			const tu = t.texMode === 1 ? dist[i] * (t.texScale || 1) : u;
			if (i > 0) {
				const k = (q + w) * 24, x0 = this.px(i - 1 + off), y0 = this.py(i - 1 + off), z0 = this.pz(i - 1 + off), x1 = this.px(i + off), y1 = this.py(i + off), z1 = this.pz(i + off);
				V[k] = x0 - sx0 * w0; V[k + 1] = y0 - sy0 * w0; V[k + 2] = z0 - sz0 * w0; V[k + 3] = u0; V[k + 4] = 0; U32[k + 5] = c0;
				V[k + 6] = x1 - sx * half; V[k + 7] = y1 - sy * half; V[k + 8] = z1 - sz * half; V[k + 9] = tu; V[k + 10] = 0; U32[k + 11] = col;
				V[k + 12] = x0 + sx0 * w0; V[k + 13] = y0 + sy0 * w0; V[k + 14] = z0 + sz0 * w0; V[k + 15] = u0; V[k + 16] = 1; U32[k + 17] = c0;
				V[k + 18] = x1 + sx * half; V[k + 19] = y1 + sy * half; V[k + 20] = z1 + sz * half; V[k + 21] = tu; V[k + 22] = 1; U32[k + 23] = col;
				w++;
			}
			sx0 = sx; sy0 = sy; sz0 = sz; w0 = half; c0 = col; u0 = tu;
		}
		return w;
	}
}

// the material's look for particles: its main texture and tint (the legacy
// particle shaders' _TintColor counts double)
export function particleLook(m) {
	const sh = m.shader || "", urp = sh.startsWith("Universal Render Pipeline") || sh.startsWith("Particles/");
	const tex = (urp && m.tex?._BaseMap) || m.tex?._MainTex || m.tex?._BaseMap || m.tex?._MainTexture || m.tex?._Texture || Object.values(m.tex || {})[0] || null;
	let color = [1, 1, 1, 1];
	if (urp && m.c?._BaseColor) color = m.c._BaseColor;
	else if (m.c?._TintColor) color = m.c._TintColor.map((x) => Math.min(4, x * 2));
	else if (m.c?._BaseColor) color = m.c._BaseColor;
	else if (m.c?._Color) color = m.c._Color;
	// Molotov flames: the shape texture, banded by its clips
	if (sh === "Shader Graphs/Molotov") {
		const c = m.c || {}, f = m.f || {}, w = [1, 1, 1, 1];
		const flame = { c1: c._Inner_Flame_Colour || w, c2: c._Flame_Light_Colour || w, c3: c._Flame_Dark_Colour || w, pan: (c._Flame_Movement_Tiling || [1, 1]).slice(0, 2),
			clip: [f._OuterClip ?? 0.3, f._MiddleClip ?? 0.4, f._InnerClip ?? 0.5, 0] };
		return { tex: m.tex?._MainTexture || tex, color, flame };
	}
	return { tex, color };
}
