// The simulation: fixed 60 ticks per second, deterministic, no allocation
// per tick. Bloons and projectiles are columns of typed arrays; a bloon's
// position on the path is a distance looked up in a table (one entry per
// LUT_STEP units). Rules follow the game's code (Spawner, Path, Bloon.Damage,
// BloonDegradeStepper, SpawnChildren, Weapon.Process…); see
// docs/BTD6_REBUILD.md.
import { roundEven, FROZEN } from "./model.js";

export const TICK = 1 / 60;
const LUT_STEP = 0.25;
// Constants.worldXMin..Max / worldZMin..Max: the map's playable rectangle
const WORLD_X = 150, WORLD_Y = 116;
const CACHE_DIST = 0.01; // Path.CacheDistance: the game samples its paths this finely
const DEG = Math.PI / 180;

// A path (sim-space points) as a distance -> (x, y) table, plus where bloons
// come on screen (spawnDist) and leave it (leakDist)
export class Path {
	// edges = false: a projectile's path (no on-screen ends)
	// heights: each point's height (drawing only: the sim is flat)
	constructor(points, edges = true, heights = null) {
		const n = points.length, cum = new Float64Array(n);
		for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
		this.length = cum[n - 1];
		const m = Math.ceil(this.length / LUT_STEP) + 2;
		this.lut = new Float32Array(m * 2);
		const H = heights && heights.some((h) => h !== 0) ? (this.hlut = new Float32Array(m)) : null;
		let seg = 1;
		for (let k = 0; k < m; k++) {
			const d = Math.min(k * LUT_STEP, this.length);
			while (seg < n - 1 && cum[seg] < d) seg++;
			const a = points[seg - 1], b = points[seg], len = cum[seg] - cum[seg - 1], t = len > 0 ? (d - cum[seg - 1]) / len : 0;
			this.lut[k * 2] = a[0] + (b[0] - a[0]) * t;
			this.lut[k * 2 + 1] = a[1] + (b[1] - a[1]) * t;
			if (H) H[k] = heights[seg - 1] + (heights[seg] - heights[seg - 1]) * t;
		}
		if (!edges) return;
		// first and last sample inside the map rectangle
		const p = new Float32Array(2), inside = (d) => (this.exact(points, cum, d, p), Math.abs(p[0]) <= WORLD_X && Math.abs(p[1]) <= WORLD_Y);
		const steps = Math.floor(this.length / CACHE_DIST);
		let i = 0;
		while (i <= steps && !inside(i * CACHE_DIST)) i++;
		this.spawnDist = i * CACHE_DIST;
		let j = steps;
		while (j >= 0 && !inside(j * CACHE_DIST)) j--;
		this.leakDist = j * CACHE_DIST;
	}
	// the polyline's point at distance d (load time only)
	exact(points, cum, d, out) {
		let lo = 1, hi = points.length - 1;
		while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid + 1; else hi = mid; }
		const a = points[lo - 1], b = points[lo], len = cum[lo] - cum[lo - 1], t = len > 0 ? (d - cum[lo - 1]) / len : 0;
		out[0] = a[0] + (b[0] - a[0]) * t;
		out[1] = a[1] + (b[1] - a[1]) * t;
	}
	// writes x, y of distance d into out[o], out[o+1]
	at(d, out, o) {
		const f = Math.min(Math.max(d, 0) / LUT_STEP, this.lut.length / 2 - 2), k = f | 0, t = f - k, l = this.lut;
		out[o] = l[k * 2] + (l[k * 2 + 2] - l[k * 2]) * t;
		out[o + 1] = l[k * 2 + 1] + (l[k * 2 + 3] - l[k * 2 + 1]) * t;
	}
	// the track's height at distance d (0 on a flat path)
	height(d) {
		const H = this.hlut;
		if (!H) return 0;
		const f = Math.min(Math.max(d, 0) / LUT_STEP, H.length - 2), k = f | 0;
		return H[k] + (H[k + 1] - H[k]) * (f - k);
	}
	// the sim's rotation at distance d: degrees from +y towards +x of the
	// direction of travel (Path.CalcPointInfo: Vector2.get_Rotation)
	angle(d) {
		const f = Math.min(Math.max(d, 0) / LUT_STEP, this.lut.length / 2 - 2), k = f | 0, l = this.lut;
		return (Math.atan2(l[k * 2 + 2] - l[k * 2], l[k * 2 + 3] - l[k * 2 + 1]) * 180) / Math.PI;
	}
}

// Bloons: columns; a popped or leaked bloon is marked dead and the columns
// are compacted (in order) at the end of the tick, so indexes hold during it.
// Effects (Bloon mutators) are columns too: a slow, a stun, a freeze, two
// damage-over-time slots (dNMid: their mutation id), a knockback; orig is the type a
// regrow bloon grows back to, growAt when it next grows. brit: + damage per hit (Embrittlement)
// until britT; nop: immunities it has lost until nopT; eop: a projectile it throws when a layer
// pops (eopK 1) or it's gone (2; +4 its children keep it) until eopT, eopOwn the tower's.
const ECOLS = ["slowM", "slowT", "slowL", "stunT", "frzT", "frzL", "knkT", "knkM", "d0Dmg", "d0Int", "d0Nxt", "d0T", "d0Own", "d0Imm", "d0Mid", "d1Dmg", "d1Int", "d1Nxt", "d1T", "d1Own", "d1Imm", "d1Mid", "orig", "glue", "flags",
	"britA", "britT", "nopM", "nopT", "eopP", "eopT", "eopOwn", "eopK"];
const BCOLS = ["dist", "prev", "speed", "type", "health", "path", "id", "rot", "prevRot", "x", "y", "lin", "alive", "round", "growAt", "tsc", ...ECOLS];
const INTS = { type: Uint16Array, path: Uint8Array, id: Uint32Array, lin: Int32Array, alive: Uint8Array, round: Int16Array, health: Int32Array, slowT: Int32Array, slowL: Int32Array, stunT: Int32Array, frzT: Int32Array, frzL: Int32Array, knkT: Int32Array, d0Int: Int32Array, d0Nxt: Int32Array, d0T: Int32Array, d0Own: Int32Array, d0Imm: Int32Array, d0Mid: Int16Array, d1Int: Int32Array, d1Nxt: Int32Array, d1T: Int32Array, d1Own: Int32Array, d1Imm: Int32Array, d1Mid: Int16Array, orig: Int16Array, growAt: Int32Array, glue: Uint8Array, flags: Uint8Array,
	britT: Int32Array, nopM: Uint8Array, nopT: Int32Array, eopP: Int32Array, eopT: Int32Array, eopOwn: Int32Array, eopK: Uint8Array };
export class Bloons {
	constructor(cap = 4096) { this.n = 0; this.dead = 0; this.alloc(cap); }
	alloc(cap) {
		for (const k of BCOLS) { const b = new (INTS[k] || Float32Array)(cap); if (this[k]) b.set(this[k].subarray(0, Math.min(this[k].length, cap))); this[k] = b; }
		this.cap = cap;
	}
	add(type, speed, health, path = 0, dist = 0, rot = 0) {
		if (this.n === this.cap) this.alloc(this.cap * 2);
		const i = this.n++;
		this.type[i] = type; this.speed[i] = speed; this.health[i] = health; this.path[i] = path;
		this.dist[i] = this.prev[i] = dist;
		this.rot[i] = this.prevRot[i] = rot;
		this.id[i] = Bloons.next++;
		this.alive[i] = 1;
		this.lin[i] = -1;
		this.round[i] = 0;
		this.slowM[i] = 1; this.slowT[i] = 0; this.slowL[i] = 0; this.stunT[i] = 0; this.frzT[i] = 0; this.frzL[i] = 0; this.knkT[i] = 0; this.knkM[i] = 0;
		this.d0T[i] = 0; this.d1T[i] = 0; this.orig[i] = type; this.growAt[i] = 0; this.glue[i] = 0; this.flags[i] = 0;
		this.britT[i] = 0; this.nopT[i] = 0; this.eopT[i] = 0; this.tsc[i] = 1;
		return i;
	}
	// a child takes over its parent's effects (they cascade down the layers)
	copyEffects(from, to) {
		for (const k of ECOLS) this[k][to] = this[k][from];
	}
	kill(i) { if (this.alive[i]) { this.alive[i] = 0; this.dead++; } }
	compact() {
		if (!this.dead) return;
		let j = 0;
		for (let i = 0; i < this.n; i++) {
			if (!this.alive[i]) continue;
			if (i !== j) for (const k of BCOLS) this[k][j] = this[k][i];
			j++;
		}
		this.n = j;
		this.dead = 0;
	}
}
Bloons.next = 1;
// bloon flags: camo removed, regrow removed (kept by children)
const F_DECAMO = 1, F_DEGROW = 2, F_HIDE = 4; // F_HIDE: on an invulnerable stretch of track (PathPointInfo)
// F_HELD: pulled off the track (a MoabTakedown): drawn at its x, y
export const F_HELD = 8;
// a path's PointInfo at distance d (Path.DistanceToExtraPointInfoBloon): its nodes are
// [distance, bloon scale, MOAB scale, bloons invulnerable, MOABs invulnerable, speed, no targeting];
// between two nodes the numbers blend and a flag holds only where both have it
const INFO = [0, 1, 1, 0, 0, 1, 0];
const infoAt = (info, d) => {
	let lo = 0, hi = info.length - 1;
	if (d <= info[0][0]) return info[0];
	if (d >= info[hi][0]) return info[hi];
	while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (info[mid][0] <= d) lo = mid; else hi = mid; }
	const a = info[lo], b = info[hi], f = (d - a[0]) / (b[0] - a[0] || 1);
	INFO[1] = a[1] + (b[1] - a[1]) * f; INFO[2] = a[2] + (b[2] - a[2]) * f;
	INFO[3] = a[3] & b[3]; INFO[4] = a[4] & b[4]; INFO[5] = a[5] + (b[5] - a[5]) * f; INFO[6] = a[6] & b[6];
	return INFO;
};

// Bloon.lineage: the ids of a bloon and the bloons it came from. A
// projectile can't hit a bloon whose lineage holds one it already hit
// (Projectile.HaveAlreadyCollidedWithBloonInLineage). One node per bloon
// pointing at its parent's; a node lives while bloons or children hold it.
class Lineage {
	constructor(cap = 8192) { this.id = new Uint32Array(cap); this.parent = new Int32Array(cap); this.refs = new Int32Array(cap); this.free = []; this.n = 0; }
	make(bloonId, parent) {
		let i;
		if (this.free.length) i = this.free.pop();
		else {
			if (this.n === this.id.length) for (const k of ["id", "parent", "refs"]) { const b = new this[k].constructor(this.n * 2); b.set(this[k]); this[k] = b; }
			i = this.n++;
		}
		this.id[i] = bloonId; this.parent[i] = parent; this.refs[i] = 1;
		if (parent >= 0) this.refs[parent]++;
		return i;
	}
	release(i) { while (i >= 0 && --this.refs[i] === 0) { this.free.push(i); i = this.parent[i]; } }
}

// Projectiles: columns, compacted like bloons. Each keeps the ids of the
// bloons it hit (HITS inline, more in a Set on the side)
const HITS = 8;
// sx, sy: where it started (path-following, arriving); dist: how far along; ej: its throw's
// rotation; tx, ty: its target point; tid: its target bloon; own: the tower's uid; rad: its
// radius; dmg: damage added by supports; p0: pierce it started with; used: pierce used (for
// exhaust); nb: bounces; fl: flags (1 exhaust done, 2 arrived, 4 parked)
const PCOLS = ["x", "y", "px", "py", "vx", "vy", "rot", "age", "life", "pierce", "def", "alive", "hitN", "sx", "sy", "dist", "ej", "tx", "ty", "tid", "own", "rad", "dmg", "p0", "used", "nb", "fl", "lastX", "rnd", "arr", "pid"];
const PINTS = { pid: Uint32Array, age: Int32Array, life: Int32Array, def: Int32Array, alive: Uint8Array, hitN: Int32Array, tid: Uint32Array, own: Int32Array, nb: Int32Array, fl: Uint8Array, lastX: Int32Array, rnd: Int16Array };
class Projectiles {
	// (pid: a projectile's own number, for the view; it moves when compact() does)
	constructor(cap = 1024) { this.n = 0; this.dead = 0; this.serial = 0; this.more = new Map(); this.alloc(cap); }
	alloc(cap) {
		for (const k of PCOLS) { const b = new (PINTS[k] || Float32Array)(cap); if (this[k]) b.set(this[k].subarray(0, Math.min(this[k].length, cap))); this[k] = b; }
		const h = new Uint32Array(cap * HITS);
		if (this.hits) h.set(this.hits.subarray(0, Math.min(this.hits.length, h.length)));
		this.hits = h;
		this.cap = cap;
	}
	add(def, x, y, vx, vy, rot, pierce, life) {
		if (this.n === this.cap) this.alloc(this.cap * 2);
		const i = this.n++;
		this.def[i] = def; this.x[i] = this.px[i] = x; this.y[i] = this.py[i] = y; this.vx[i] = vx; this.vy[i] = vy;
		this.rot[i] = this.ej[i] = rot; this.pierce[i] = this.p0[i] = pierce; this.life[i] = life; this.age[i] = 0; this.alive[i] = 1; this.hitN[i] = 0;
		this.sx[i] = x; this.sy[i] = y; this.dist[i] = 0; this.tx[i] = x; this.ty[i] = y; this.tid[i] = 0; this.own[i] = -1; this.rad[i] = 0; this.dmg[i] = 0;
		this.used[i] = 0; this.nb[i] = 0; this.fl[i] = 0; this.lastX[i] = -1e9; this.rnd[i] = 0; this.arr[i] = 1; this.pid[i] = ++this.serial;
		return i;
	}
	hit(i, id) {
		const n = this.hitN[i]++;
		if (n < HITS) this.hits[i * HITS + n] = id;
		else { let s = this.more.get(i); if (!s) this.more.set(i, (s = new Set())); s.add(id); }
	}
	has(i, id) {
		const n = Math.min(this.hitN[i], HITS), o = i * HITS;
		for (let k = 0; k < n; k++) if (this.hits[o + k] === id) return true;
		return this.hitN[i] > HITS && this.more.get(i).has(id);
	}
	clearHits(i) { this.hitN[i] = 0; this.more.delete(i); }
	kill(i) { if (this.alive[i]) { this.alive[i] = 0; this.dead++; } }
	compact() {
		if (!this.dead) return;
		let j = 0;
		for (let i = 0; i < this.n; i++) {
			if (!this.alive[i]) { this.more.delete(i); continue; }
			if (i !== j) {
				for (const k of PCOLS) this[k][j] = this[k][i];
				this.hits.copyWithin(j * HITS, i * HITS, i * HITS + HITS);
				const s = this.more.get(i);
				if (s) { this.more.delete(i); this.more.set(j, s); }
			}
			j++;
		}
		this.n = j;
		this.dead = 0;
	}
}

// Bloons by grid cell, rebuilt each tick (a counting sort, no allocation).
// MOAB-class and other big bloons go in a short list of their own.
const CELL = 16, GX0 = -176, GY0 = -144, GW = 22, GH = 18, SMALL = 12;
class Grid {
	constructor() { this.start = new Int32Array(GW * GH + 1); this.items = new Int32Array(4096); this.big = new Int32Array(256); this.nBig = 0; this.cellOf = new Int32Array(4096); }
	static cx(x) { return Math.min(GW - 1, Math.max(0, Math.floor((x - GX0) / CELL))); }
	static cy(y) { return Math.min(GH - 1, Math.max(0, Math.floor((y - GY0) / CELL))); }
	build(B, bl) {
		if (this.items.length < B.n) { this.items = new Int32Array(B.cap); this.cellOf = new Int32Array(B.cap); }
		const st = this.start;
		st.fill(0);
		this.nBig = 0;
		for (let i = 0; i < B.n; i++) {
			if (B.flags[i] & F_HIDE) { this.cellOf[i] = -1; continue; }
			if (bl[B.type[i]].bound > SMALL) {
				if (this.nBig === this.big.length) { const b = new Int32Array(this.big.length * 2); b.set(this.big); this.big = b; }
				this.big[this.nBig++] = i; this.cellOf[i] = -1; continue;
			}
			const c = Grid.cy(B.y[i]) * GW + Grid.cx(B.x[i]);
			this.cellOf[i] = c;
			st[c + 1]++;
		}
		for (let c = 0; c < GW * GH; c++) st[c + 1] += st[c];
		// fill using a running cursor per cell (start shifted back after)
		for (let i = 0; i < B.n; i++) { const c = this.cellOf[i]; if (c >= 0) this.items[st[c]++] = i; }
		for (let c = GW * GH; c > 0; c--) st[c] = st[c - 1];
		st[0] = 0;
	}
}

// in an area: in an odd number of its polygons (the inner ones are holes)
const isPrime = (n) => { if (n < 2) return false; for (let k = 2; k * k <= n; k++) if (n % k === 0) return false; return true; };
function inArea(ar, x, y) {
	let n = 0;
	for (const poly of ar.polygons) if (pointInPoly(poly, x, y)) n++;
	return (n & 1) === 1;
}
function pointInPoly(p, x, y) {
	let inside = false;
	for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
		const [xi, yi] = p[i], [xj, yj] = p[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}
function edgeDist(p, x, y) {
	let best = Infinity;
	for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
		const [ax, ay] = p[j], [bx, by] = p[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
		const t = l > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
		best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
	}
	return best;
}

// Math.LerpAngle: the shortest way round
function lerpAngle(a, b, t) {
	let d = (b - a) % 360;
	if (d > 180) d -= 360; else if (d < -180) d += 360;
	return a + d * Math.min(1, Math.max(0, t));
}
// BloonGroupModel.GetEmissions (in float): count bloons from start to end (frames), one in the middle
// ProgressiveDifficultyManager.GetHealthMultiplier / GetSpeedMultiplier (round n, 1-based):
// 1 + each ramp step's value for every round from its key up to the next key (or n), capped at
// 99999; speed adds a one-off bonus at each of its steps' rounds
const HEALTH_RAMP = [[0, 0], [81, 0.02], [101, 0.05], [125, 0.15], [151, 0.35], [251, 1], [301, 1.5], [401, 2.5], [501, 5]];
const SPEED_RAMP = [[0, 0], [81, 0.02]], SPEED_STEPS = [[101, 0.18], [151, 0.4], [201, 0.5], [252, 0.48]];
function rampSum(ramp, n) {
	let s = 0;
	for (let k = 0; k < ramp.length; k++) {
		const [key, v] = ramp[k];
		if (!v || n < key) continue;
		s += (k + 1 < ramp.length ? Math.min(ramp[k + 1][0] - key - 1, n - key) : n - key) * v + v;
	}
	return Math.min(99999, s);
}
const rampHealth = (n) => 1 + rampSum(HEALTH_RAMP, n);
const rampSpeed = (n) => { let s = 1 + rampSum(SPEED_RAMP, n); for (const [key, v] of SPEED_STEPS) if (n >= key) s += v; return s; };
// Math.SmoothDampAngle (Unity's): the shortest way round to target, then SmoothDamp
function smoothDampAngle(cur, target, vel, smoothTime, maxSpeed, dt) {
	let d = target - cur;
	d -= Math.floor(d / 360) * 360;
	if (d > 180) d -= 360;
	target = cur + d;
	smoothTime = Math.max(0.0001, smoothTime);
	const omega = 2 / smoothTime, x = omega * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
	let change = cur - target;
	const orig = target, maxChange = maxSpeed * smoothTime;
	change = Math.max(-maxChange, Math.min(maxChange, change));
	target = cur - change;
	const temp = (vel[0] + omega * change) * dt;
	vel[0] = (vel[0] - omega * temp) * e;
	let out = target + (change + temp) * e;
	if (orig - cur > 0 === out > orig) { out = orig; vel[0] = (out - orig) / dt; }
	return out;
}
function groupTimes(g) {
	const f = Math.fround, c = g.count, out = [];
	if (!(c >= 1)) return out;
	const span = f(g.end - g.start), step = f(span / (c === 1 ? 1 : c - 1)), half = c === 1 ? f(span * 0.5) : 0;
	for (let i = 0; i < c; i++) out.push(f(f(f(i * step) + g.start) + half));
	return out;
}
const angleDiff = (a, b) => { let d = (b - a) % 360; if (d > 180) d -= 360; else if (d < -180) d += 360; return d; };

// Weapon.CalcRateFrames: rate in seconds -> frames (Mathf.Round, at least 1);
// under 0.1 s the game rounds up and makes up the difference later
function rateFrames(rate) {
	rate = Math.max(rate, 1 / 120);
	return Math.max(1, rate > 0.1 ? roundEven(rate * 60) : Math.ceil(rate * 60));
}

// footprint shapes: circle (r) or rectangle (half widths), for placement
const fpOf = (def) => {
	const f = def.footprint;
	if (f && f.kind === "rect") return { rect: true, hw: f.w / 2, hh: f.h / 2, r: Math.hypot(f.w, f.h) / 2, f };
	return { rect: false, r: f ? f.radius : def.radius, f };
};
function fpOverlap(a, ax, ay, b, bx, by) {
	if (!a.rect && !b.rect) return Math.hypot(ax - bx, ay - by) < a.r + b.r;
	if (a.rect && b.rect) return Math.abs(ax - bx) < a.hw + b.hw && Math.abs(ay - by) < a.hh + b.hh;
	const [r, rx, ry, c, cx, cy] = a.rect ? [a, ax, ay, b, bx, by] : [b, bx, by, a, ax, ay];
	const dx = Math.max(Math.abs(cx - rx) - r.hw, 0), dy = Math.max(Math.abs(cy - ry) - r.hh, 0);
	return dx * dx + dy * dy < c.r * c.r;
}

// Damage outcomes
export const MISS = 0, HIT = 1, BLOCKED = 2;
// XP for the round just ended (Simulation.DistributeXp; r = the round's 0-based index):
// 20 (r + 2) + 20 max(0, r - 19) + 50 max(0, r - 49)
export const roundXp = (r) => (Math.max(0, r - 49) * 50 + (Math.max(0, r - 19) + 2 + r) * 20);

// Monkey Knowledge's upgrade price cuts: upgrade -> [skill, cut]
const MK_UPGRADE_CUTS = { "Cluster Bombs": ["BudgetClusters", 100], "Bloon Liquefier": ["CheaperSolution", 1000], "Maim MOAB": ["CheaperMaiming", 1000], "Artillery Battery": ["BudgetBattery", 600], "Guided Magic": ["MagicTricks", 25], "Intense Magic": ["MagicTricks", 25], "Double Shot": ["CheaperDoubles", 100], "Heart of Oak": ["WarmOak", 100], "Spiked Mines": ["HiValueMines", 1500] };

// how far up the bloons a tag set reaches, for CreateGreatWhiteEffect's maxGrabBloonName
const GRAB_RANKS = ["Ceramic", "Moab", "Bfb", "Zomg", "Ddt", "Bad"];
const grabRank = (tags) => { let r = 0; for (const tag of tags) { const k = GRAB_RANKS.indexOf(tag) + 1; if (k > r) r = k; } return r; };

export class Sim {
	// model: loadModel(); map: the map file; data: data.json; opts: { difficulty, modes, startRound, lives, seed, knowledge }
	constructor(model, map, data, opts = {}) {
		// its own view of the model: freeplay's ramp swaps in changed bloon models (applyRamp)
		this.model = Object.create(model);
		this.baseBloons = model.bloons;
		this.rampAt = -1;
		// spawning and routing: the map's splitters (with Rout's counters) and its PathSpawner's two
		this.splitters = (map.splitters || []).map((x) => ({ ...x, next: 0, nextA: 0, nextB: 0, on: 0, act: null }));
		this.spawner = map.spawner || null;
		this.buildPaths(map, false);
		this.areas = map.areas;
		this.mapAreas = map.areas;
		// BaseArea: the type where no area is (land; water on Lotus Island, unplaceable on Sanctuary…)
		this.baseArea = map.map?.base ?? 2;
		// removables (obstacles to pay to clear) and what their display does when one goes (mapFx)
		this.removables = (map.removables || []).map((r) => ({ ...r, on: !!r.active, sold: false }));
		this.mapFx = [];
		// powers' effects (powerEffect): towers' rate, bloons' speed, cash x
		this.powerFx = []; this.powerRate = 1; this.powerSpeed = 1; this.powerCash = 1;
		// Tech Bots (the power): their linked tower (techLink uid) and Ambush Tech area
		this.techBots = [];
		this.grabs = []; // the sharks' held MOABs (see greatWhite)
		this.takedowns = []; // MOABs being pulled in by a grapple (see takedown)
		this.cashMul = 1; // pop cash x this (a takedown's multiplier)
		this.bloons = new Bloons();
		this.lineage = new Lineage();
		this.projectiles = new Projectiles();
		this.grid = new Grid();
		this.towers = [];
		this.towerByUid = [];
		this.nextUid = 0;
		this.tick = 0;
		this.emissions = []; // [frame, bloonType] of the round, in order
		this.emitAt = 0;
		this.roundStart = 0;
		this.roundActive = false;
		this.pops = 0;
		this.popOwner = -1; // the tower whose damage is being dealt (for its pop count)
		this.xp = new Map(); // tower base -> XP earned this game
		this.onEvent = null; // (kind, a, b): "pop" (bloon type, tower uid), "leak" (bloon type, lives), "roundEnd" (round, xp), "cash" (amount, tower uid)
		this.seed = (opts.seed ?? 12345) >>> 0 || 1;
		this.xpMult = (opts.xpRating ?? 1) * (opts.mapXp ?? 1);
		this.leaf = { type: new Int32Array(4096), health: new Int32Array(4096), n: 0 };
		this.trackCache = new Map(); // tower uid -> path distances in its range
		this.buffsDirty = true;
		// the emission being made: the emitter's rotation, the tower's, the parent
		// projectile's, the bloon's (EmissionRotationOff… behaviours), a crit's extra damage
		// co-op (opts.coop: { players, areas }): each player's cash (purse) and ImfLoan debt (what
		// is still owed: a share of their income goes to it), who is still there, the player acting
		// (cash and debt are theirs; 0 while the sim steps), all cash earned (takedowns' texts) and
		// the build areas (canPlace)
		const co = opts.coop, np = co ? co.players : 1;
		this.players = np;
		this.purse = new Array(np).fill(0); this.debtOf = new Array(np).fill(0); this.rateOf = new Array(np).fill(0);
		this.present = new Array(np).fill(true);
		this.actor = 0; this.earned = 0;
		// each player's pointer on the map (a heli on Follow, TargetPointer: the Dartling Gunner)
		this.pointer = new Array(np).fill(null);
		this.coopAreas = co?.areas || null;
		this.eRot = 0; this.eTRot = 0; this.eProjRot = 0; this.eBloonRot = 0; this.eCrit = 0; this.spawnOwner = -1;
		// the mode's rules: the difficulty's mods, then each mode's
		const r = (this.rules = { cash: 650, lives: 200, maxLives: 0, sell: 0.7, cost: 1, speed: 1, bonusBase: 0, bonusPerRound: 0, startRound: 1, endRound: 0, cashMult: 1, roundSet: "DefaultRoundSet", healthFor: [], healthTag: [], unsupported: [], lockedSets: [], lockedTowers: [], noSell: false, noContinue: false, noKnowledge: false, chimps: false, deflation: false, reverse: false, impoppable: false });
		// (co-op's starting cash, by the player count: before the modes (Half Cash halves it), but
		// Deflation's own after Deflation)
		const modes = opts.modes || [], defl = modes.includes("Deflation"), coopCash = np > 1 ? [`Coop${defl ? "Deflation" : "Standard"}Cash${Math.min(4, np)}`] : [];
		for (const name of [opts.difficulty || "Easy", ...(defl ? [] : coopCash), ...modes, ...(defl ? coopCash : [])]) for (const m of data.modes[name] || []) this.mod(m);
		// Reverse: the bloons come along every path from its other end
		if (r.reverse) this.buildPaths(map, true);
		// Apopalypse (the mode itself, no mod): each round follows once the last has sent everything
		r.apopalypse = (opts.modes || []).includes("Apopalypse");
		const rs = data.roundSets[r.roundSet] || data.roundSets.DefaultRoundSet;
		this.rounds = rs.rounds;
		this.roundScale = rs.scale || 1;
		this.income = data.incomeSets.DefaultIncomeSet;
		this.round = opts.startRound ?? r.startRound - 1;
		this.lives = opts.lives ?? r.lives;
		// (co-op: split evenly, the odd dollars to the first players)
		for (let p = 0; p < np; p++) this.purse[p] = Math.floor(r.cash / np) + (p < r.cash % np ? 1 : 0);
		// Monkey Knowledge: the player's learned skills (opts.knowledge), none in
		// modes that disable it (CHIMPS); the one-per-game discounts used so far
		this.mk = new Set(r.noKnowledge ? [] : opts.knowledge || []);
		this.mkUsed = new Set();
		// the EmitOnPop / EmitOnDestroy projectiles bloons carry (Bloons.eopP indexes them)
		this.popSubs = []; this.popSubIndex = new Map();
		// Arctic Wind zones: [x, y, r², speed x] and their filters and towers
		this.slowZones = null; this.slowZoneDefs = null;
		// free towers for the shop (MonkeyCity: base -> count); a full bank pays out at once
		// until the HUD gets the game's Collect button (then: false, and collectBank on a click)
		this.freeTowers = new Map();
		this.bankAutoCollect = true;
		this.empireCash = 0; this.empireTower = null;
		this.growBlocks = null;
		if (this.mk.has("MoreCash")) for (let p = 0; p < np; p++) this.purse[p] += 200;
		if (this.mk.has("BetterSellDeals")) r.sell += 0.05;
		// the map's events (MapEvent with round, start, Reverse or bloon-spawn triggers); from a later
		// start round the rounds before it set nothing off (AfterRoundTrigger.CheckIfTriggered only marks
		// them), and a triggerOnceIfRoundMissed one goes at the first round end past it
		this.startIndex = this.round;
		this.events = (map.events || []).map((e) => ({ acts: e.acts, trig: e.on, once: e.once, live: !e.off, done: false, missed: false }));
		this.cycles = new Map();
		this.rotations = [];
		this.fireEvents("start");
		if (r.reverse) this.fireEvents("reverse");
		this.ships = map.ships ? map.ships.map((x) => ({ ...x, here: false, planks: false })) : null;
		if (this.ships) this.updateShips(this.round, true);
	}
	// Ship Capture (ShipCaptureController): each side ship is 1 arriving, 2 docked with its
	// planks out and its paths open, or 3 gone, on a 10-round cycle and from round 39 a
	// 15-round one (ShipCaptureControllerModel.GetLeftShipStatus, GetRightShipStatus)
	shipStatus(k, r) {
		if (r > 38) {
			let i = r - (k ? 40 : 30);
			if (i < 0) i = r - (k ? 25 : 15);
			i %= 15;
			return i <= 8 || i === 14 ? 2 : i <= 12 ? 3 : 1;
		}
		const i = (r + (k ? 0 : 5)) % 10;
		return i <= 3 || i === 9 ? 2 : i <= 7 ? 3 : 1;
	}
	// at a round's start (UpdateShips): the ships and planks animate in or snap away, and the
	// paths over the planks open or close (snap: the game's start, all set at once)
	updateShips(r, snap) {
		const on = [], off = [];
		this.ships.forEach((sh, k) => {
			const st = this.shipStatus(k, r), here = st === 1 || st === 2, planks = st === 2;
			if (snap || here !== sh.here) this.mapFx.push(["trigger", sh.ship, here ? (snap || st === 2 ? "SnapToArrival" : "Arriving") : "SnapToLeaving", ""]);
			if (snap || planks !== sh.planks) this.mapFx.push(["trigger", sh.planks, planks ? (snap ? "SnapToArrival" : "Arriving") : "SnapToLeaving", ""]);
			sh.here = here; sh.planks = planks;
			(planks ? on : off).push(...sh.paths);
		});
		this.mapAction(["paths", on, off]);
	}
	// the events a trigger of this kind sets off: "start", "reverse", "round" (a round's start, r =
	// its index), "after" (its end), "spawn" (before bloon model m spawns)
	fireEvents(kind, r = 0, m = null) {
		for (const e of this.events) {
			if (!e.live || e.done) continue;
			let go = false;
			for (const t of e.trig) {
				if (t[0] !== kind) continue;
				if (kind === "spawn") go = !t[1] || !!m?.tags?.includes(t[1]);
				else if (kind === "round" || kind === "after") {
					// (TriggerCond: that round, every nth past it, or the prime ones; triggerOnceIfRoundMissed:
					// the first at or past it. StartRoundTrigger counts from 1, from the start round if countFromStartRound)
					const [, n, nth, prime, flag] = t, d = kind === "round" ? r + 1 - (flag ? this.startIndex : 0) : r;
					if (kind === "after" && flag) { go = d >= n && !e.missed; if (go) e.missed = true; }
					else go = prime ? isPrime(d) : d === n || (nth > 0 && d > n && (d - n) % nth === 0);
				} else go = true;
				if (go) break;
			}
			if (!go) continue;
			if (e.once) e.done = true;
			for (const a of e.acts) this.mapAction(a, r);
		}
	}
	// a deterministic random number in [0, 1) (xorshift32)
	rand() {
		let x = this.seed;
		x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
		this.seed = x || 1;
		return (x >>> 0) / 4294967296;
	}
	// one GameModeModel mod onto this.rules
	mod(m) {
		const r = this.rules, k = m.$class.slice(m.$class.lastIndexOf(".") + 1);
		switch (k) {
			case "StartingCashModModel": r.cash = (m.changeBase > 0 ? m.changeBase : r.cash) * (m.multiplier || 1) + m.addition; break;
			case "StartingHealthModModel": r.lives = (m.multiplier ? r.lives * m.multiplier : 0) + m.addition; break;
			case "MaxHealthModModel": if (m.set) r.lives = r.maxLives = m.set; else r.maxLives = r.lives * m.multiplier + m.addition; break;
			case "SellMultiplierModModel": r.sell = (m.multiplier ? r.sell * m.multiplier : 0) + m.addition; break;
			case "GlobalCostModModel": r.cost *= m.multiplier; break;
			case "GlobalSpeedModModel": r.speed = r.speed * m.multiplier + m.addition; break;
			case "BonusCashPerRoundModModel": r.bonusBase = m.baseCash; r.bonusPerRound = m.roundMultiple; break;
			case "StartingRoundModModel": r.startRound = m.round; break;
			case "EndRoundModModel": r.endRound = m.round; break;
			case "ModifyAllCashModModel": r.cashMult *= m.multiplier; break;
			case "RoundSetModModel": r.roundSet = m.roundsetName; break;
			case "SetHealthForBloonModModel": r.healthFor.push({ round: m.round, bloon: this.model.byId.get(m.bloonId), mult: m.healthMultiplier }); break;
			case "BloonHealthModel": r.healthTag.push({ tag: m.bloonTag, mult: m.healthMod }); break;
			case "ChimpsModModel": r.bonusBase = r.bonusPerRound = 0; r.chimps = true; break; // no income but pops
			case "MonkeyMoneyModModel": break; // monkey money: the meta game
			case "LockTowerSetModModel": r.lockedSets.push(m.towerSetToLock ?? m.towerSet); break;
			case "LockTowerModModel": r.lockedTowers.push(m.towerToLock); break;
			case "DisableSellTowerModModel": r.noSell = true; break;
			case "DisableContinueModModel": r.noContinue = true; break;
			case "DisableMonkeyKnowledgeModModel": r.noKnowledge = true; break;
			case "DeflationModel": r.deflation = true; break;
			case "ReverseModel": r.reverse = true; break;
			case "ImpoppableModel": r.impoppable = true; break;
			case "RemoveManaShieldModModel": break;
			default: r.unsupported.push(k);
		}
	}
	// a tower's price on this mode: rounded to 5 like the game's
	price(cost) { return Math.round((cost * this.rules.cost) / 5) * 5; }
	// IncomeSet: the cash multiplier for bloons from round r (1-based)
	incomeFor(r) {
		for (const t of this.income.thresholds.items) if (r <= t.threshold) return t.multiplier;
		return this.income.finalMultiplier;
	}
	// a bloon's health when spawned on round r (0-based): the mode's changes
	healthOf(t, r) {
		const m = this.model.bloons[t];
		let h = m.maxHealth;
		for (const x of this.rules.healthTag) if (m.tags.includes(x.tag)) h *= x.mult;
		for (const x of this.rules.healthFor) if (x.bloon === t && x.round === r + 1) h *= x.mult;
		return Math.max(1, roundEven(h));
	}
	// RoundData.GetRoundDef + BloonGroupModel.GetEmissions: frames from the
	// round's start; one bloon sits in the middle of its group's window
	startRound() {
		if (this.lives <= 0 || this.roundActive) return;
		const r = this.rounds[this.round];
		this.applyRamp(this.round);
		// (each with its index in group order, Spawner.AddEmissions: the splitters use it)
		let list = [];
		// past the round set's last round: FreeplayRoundManager makes each round (Spawner.CheckRoundManager)
		if (!r) list = this.freeplayRound(this.round);
		else {
			const s = 60 * this.roundScale;
			let e = 0;
			for (const g of r.bloonGroups) {
				const t = this.model.byId.get(g.bloon);
				if (g.count <= 0) continue;
				if (t === undefined) { e += g.count; continue; }
				const start = g.start * s, end = (g.start + g.duration) * s, span = end - start;
				if (g.count === 1) list.push([start + span * 0.5, t, e++]);
				else for (let i = 0; i < g.count; i++) list.push([start + (span / (g.count - 1)) * i, t, e++]);
			}
		}
		list.sort((a, b) => a[0] - b[0]);
		this.emissions = list;
		this.emitAt = 0;
		this.roundStart = this.tick;
		this.roundActive = true;
		this.fireEvents("round", this.round);
		if (this.ships) this.updateShips(this.round, false);
		for (const t of this.towers) {
			for (const a of t.attacks) for (const w of a.weapons) w.shots = 0;
			const rr = t.def.extra.roundRate;
			if (rr) { t.temp.push({ until: this.tick + rr.frames, rate: rr.mult }); this.buffsDirty = true; }
		}
	}
	// FreeplayRoundManager.GetRoundEmissions (round index ri, round n = ri + 1): SeededRandom
	// (Park-Miller, seed initialSeed 0 + n) shuffles GameModel.freeplayGroups (ShuffleInPlace:
	// swap i with Range(i, count)), its first NextFloat m sets the budget
	//   n <= 50: ((n^7.7 * 5e-11 + n^1.75 + 20) / 160) * (400 - 3n) * (1 + 0.01n) * 0.6
	//   n > 50:  n^7.7 * 5e-11 + n^1.75 + 20;  n > 100: 4000n - 225000;  then budget -= (m - 0.5) * budget
	// and each group in that order whose bounds hold n and whose CalculateScore fits what is
	// left is added (its emissions after the last one so far) and its score taken off.
	// -> [[frame, bloon type, emission index]]
	freeplayRound(ri) {
		const n = ri + 1, f = Math.fround, groups = this.model.freeplayGroups || [];
		let state = n;
		const next = () => { state = (state * 16807) % 2147483647; return state; };
		const order = groups.slice();
		for (let i = 0; i < order.length; i++) { const j = i + (next() % (order.length - i)); const x = order[i]; order[i] = order[j]; order[j] = x; }
		const m = f(f(next()) * f(4.656613e-10));
		const pw = (e) => f(Math.pow(f(n), e));
		let budget;
		if (n > 100) budget = f(n * 4000 - 225000);
		else if (n > 50) budget = f(f(f(pw(7.7) * f(5e-11)) + pw(1.75)) + 20);
		else budget = f(f(f(f(f(f(f(pw(7.7) * f(5e-11)) + pw(1.75)) + 20) / 160) * f(n * -3 + 400)) * f(f(n) * f(0.01) + 1)) * f(0.6));
		if (n > 1) budget = f(budget - f(f(m - 0.5) * budget));
		const list = [];
		let at = 0, e = 0;
		for (const g of order) {
			if (!g.bounds.some(([lo, hi]) => lo <= n && n <= hi)) continue;
			const score = this.freeplayScore(g);
			if (score > budget) continue;
			const t = this.model.byId.get(g.bloon), times = groupTimes(g);
			let last = at;
			for (const tm of times) { last = f(at + tm); if (t !== undefined) list.push([last, t, e]); e++; }
			at = last;
			budget = f(budget - score);
		}
		return list;
	}
	// FreeplayBloonGroupModel.CalculateScore: each bloon's GetTotalLeakDamage x (1 + 0.1 if it
	// has the Grow tag + 0.1 if Camo), summed; with more than one bloon, by the seconds between
	// them (last emission / 60 / count): >= 1 x0.8, >= 0.5 x1, >= 0.1 x1.1, >= 0.08 x1.4, else x1.8
	// ProgressiveDifficultyManager.UpdateDifficulty (CheckRound: from round index 80, not in the
	// sandbox): from the original bloon models, ChangeCeramicsAndChildren (each non-MOAB bloon
	// spawns only its first child; a Ceramic is a Super Ceramic: 6x health, +86 x its cash, the
	// same total leak), then ChangeSpeedAndHealth for round n (not bosses: speed x the speed
	// multiplier; MOAB-class, not Test: health x the health multiplier, rounded), then each
	// bloon's total leak again
	applyRamp(ri) {
		const key = ri >= 80 ? ri : -1;
		if (key === this.rampAt) return;
		this.rampAt = key;
		this.rbeMemo = null;
		const base = this.baseBloons;
		if (key < 0) { this.model.bloons = base; return; }
		const n = ri + 1, hm = Math.fround(rampHealth(n)), sm = Math.fround(rampSpeed(n));
		const out = base.map((b) => ({ ...b }));
		for (const b of out) {
			const fixed = !!b.model.isFixedMaxHealth;
			if (!b.tags.includes("Moabs") && !fixed) {
				if (b.children.length >= 2) b.children = [b.children[0]];
				if (b.tags.includes("Ceramic")) { b.maxHealth = b.maxHealth * 6; b.tags = [...b.tags, "Super"]; b.cash = b.cash + 86 * b.cash; b.superCeramic = true; }
			}
			if (b.isBoss || b.tags.includes("Boss") || fixed) continue;
			b.speed = Math.fround(b.speed * sm);
			if (b.isMoab && !b.tags.includes("Test")) b.maxHealth = Math.trunc(roundEven(Math.fround(b.maxHealth * hm)));
		}
		// BloonModel.GetTotalLeakDamage again (a Super Ceramic keeps its old total)
		const memo = new Map();
		const leakOf = (i) => {
			if (memo.has(i)) return memo.get(i);
			const b = out[i], m = b.model;
			let t;
			if (b.superCeramic) t = base[i].totalLeak;
			else {
				t = m.leakDamageSet > 0 ? m.leakDamageSet : m.leakDamage;
				if (!(m.leakDamageSet > 0)) for (const c of b.children) t += leakOf(c);
				t = roundEven(t * m.leakDamageMultiplier);
			}
			memo.set(i, t);
			return t;
		};
		out.forEach((b, i) => (b.totalLeak = leakOf(i)));
		this.model.bloons = out;
	}
	freeplayScore(g) {
		if (g.score > 0) return g.score;
		const f = Math.fround, t = this.model.byId.get(g.bloon), b = t === undefined ? null : this.model.bloons[t];
		if (!b) return 0;
		let mult = 1;
		for (const tag of b.tags) if (tag === "Grow" || tag === "Camo") mult = f(mult + f(0.1));
		const times = groupTimes(g), per = f(b.totalLeak * mult);
		let score = 0, maxT = 0;
		for (const tm of times) { score = f(score + per); if (tm > maxT) maxT = tm; }
		if (times.length > 1) {
			const d = f(f(maxT * f(1 / 60)) / times.length);
			score = f(score * f(d >= 1 ? 0.8 : d >= 0.5 ? 1 : d >= 0.1 ? 1.1 : d >= 0.08 ? 1.4 : 1.8));
		}
		return score;
	}
	// every path of the map, active or not (map events switch them), reversed
	// in Reverse; an end a splitter routes has no on-screen point (Path.InitEntryExits)
	buildPaths(map, rev) {
		this.paths = map.paths.map((q) => {
			const P = new Path(rev ? [...q.points].reverse() : q.points, true, q.heights && (rev ? [...q.heights].reverse() : q.heights));
			P.active = !!q.active;
			P.hidden = !!q.hidden;
			P.entry = (rev ? q.exit : q.entry) ?? -1;
			P.exit = (rev ? q.entry : q.exit) ?? -1;
			if (P.entry >= 0) P.spawnDist = -1;
			if (P.exit >= 0) P.leakDist = -1;
			const info = q.info || [], L = P.length;
			if (!rev) P.info = info;
			else {
				// the same nodes from the other end
				P.info = info.map((x) => [Math.max(0, L - x[0]), ...x.slice(1)]).reverse();
			}
			return P;
		});
		this.pathsChanged();
	}
	// after a path is switched on or off: the splitters' lists again
	pathsChanged() {
		for (const s of this.splitters) s.act = null;
		this.trackCache?.clear();
		this.livePaths = this.paths.filter((p) => p.active);
		this.spawnAll = this.paths.map((p, i) => i).filter((i) => this.paths[i].active && this.paths[i].entry < 0);
	}
	// a splitter's active paths, and the tag / MOAB / group lists made from them (UpdateActivePaths)
	act(s) {
		if (s.act) return s.act;
		const A = (s.act = s.paths.filter((i) => i >= 0 && this.paths[i]?.active));
		if (s.tags) { s.tagP = []; s.nonP = []; s.tagsFor = []; A.forEach((i, k) => { const tg = s.tags[k]; if (tg) { s.tagP.push(i); s.tagsFor.push(tg); } else s.nonP.push(i); }); }
		if (s.moab) { s.moabP = []; s.bloonP = []; A.forEach((i, k) => (s.moab[k] ? s.moabP : s.bloonP).push(i)); }
		if (s.groups) { s.grp = []; let o = 0; for (const n of s.groups) { s.grp.push(s.paths.slice(o, o + n).filter((i) => i >= 0 && this.paths[i]?.active)); o += n; } }
		return A;
	}
	// Splitter.SpawnRout: the path of the round's e-th emission
	spawnRout(s, e, m) {
		const A = this.act(s), r = this.round;
		let L = A;
		switch (s.k) {
			case "AlternateRoundSplitter": { if (!A.length) return -1; const k = Math.floor(((s.off || 0) + r) / Math.max(1, s.per || 0)); return A[s.noLoop ? Math.min(k, A.length - 1) : k % A.length]; }
			case "AlternateRoundMultiPathSplitter": if (s.grp.length) L = s.grp[r % s.grp.length]; break;
			case "BloonTagOnlySplitter": if (!s.tagsFor.length) L = s.tagP; else L = m.tags.includes(s.tagsFor[e % s.tagsFor.length]) ? s.tagP : s.nonP; break;
			case "MoabOnlySplitter": L = m.isMoab ? s.moabP : s.bloonP; break;
			case "ToggleSplitter": return s.paths[s.on ? 1 : 0] ?? -1;
			case "RuleSplitter":
				for (let i = 0; i < s.rules.length; i++) if (this.splitRule(s.rules[i], m) && s.paths[i] >= 0) return s.paths[i];
				return A.length ? A[A.length - 1] : -1;
		}
		if (!L.length) L = A;
		return L.length ? L[e % L.length] : -1;
	}
	// RuleBossBloon, RulePrimeNumberRound (the round shown, 1-based)
	splitRule(name, m) {
		if (name === "RuleBossBloon") return m.isBoss;
		if (name === "RulePrimeNumberRound") { const n = this.round + 1; if (n < 2) return false; for (let k = 2; k * k <= n; k++) if (n % k === 0) return false; return true; }
		return false;
	}
	// Splitter.Rout: where a bloon goes on at a path's end, each path in turn
	rout(s, m) {
		const A = this.act(s);
		const pick = (L, c) => { if (s[c] >= L.length) s[c] = 0; return L[s[c]++]; };
		if (s.k === "ToggleSplitter") return s.paths[s.on ? 1 : 0] ?? -1;
		if (s.moab) { const L = m.isMoab ? s.moabP : s.bloonP; if (L.length) return pick(L, m.isMoab ? "nextA" : "nextB"); }
		if (s.tags) { const L = s.tagsFor.some((tg) => m.tags.includes(tg)) ? s.tagP : s.nonP; if (L.length) return pick(L, L === s.tagP ? "nextA" : "nextB"); }
		return A.length ? pick(A, "next") : -1;
	}
	// Spawner.Emit: the splitter picks the path (with no PathSpawner: every
	// path no splitter leads into, in turn); a bloon starts just behind where
	// the path comes on screen (boss bloons 40 units in)
	emit(t, e = 0) {
		const m = this.model.bloons[t], B = this.bloons;
		// (PreBloonSpawnTrigger: the MOAB ramps that open for the first MOAB)
		if (this.events.length) this.fireEvents("spawn", this.round, m);
		const sk = this.spawner ? (this.rules.reverse && this.spawner.rev >= 0 ? this.spawner.rev : this.spawner.fwd) : -1;
		const pathIndex = sk >= 0 ? this.spawnRout(this.splitters[sk], e, m) : this.spawnAll.length ? this.spawnAll[e % this.spawnAll.length] : -1;
		if (pathIndex < 0) return;
		const p = this.paths[pathIndex];
		const d = p.spawnDist < 0 ? 0 : m.isBoss ? p.spawnDist + 40 : Math.max(0, p.spawnDist - m.radius * 1.25);
		const i = B.add(t, this.speedOf(t), this.healthOf(t, this.round), pathIndex, d, m.rotates ? 0 : 180);
		B.lin[i] = this.lineage.make(B.id[i], -1);
		B.round[i] = this.round;
		if (m.grow) B.growAt[i] = this.tick + m.grow.frames;
		this.place(i);
		if (this.onEvent) this.onEvent("spawn", t, i);
		return i;
	}
	speedOf(t) { return (this.model.bloons[t].speed * this.rules.speed) / 60; }
	place(i) {
		const B = this.bloons, xy = Sim.xy;
		this.paths[B.path[i]].at(B.dist[i], xy, 0);
		B.x[i] = xy[0]; B.y[i] = xy[1];
	}
	// is bloon i (type m) camo right now (camo not removed)?
	isCamo(i, m) { return m.isCamo && !(this.bloons.flags[i] & F_DECAMO); }

	// ---- damage (Bloon.Damage -> BloonDegradeStepper.UpdateDamageResult ->
	// Bloon.Degrade -> SpawnChildren.CreatedChildren) ----
	// Bloon i takes `amount`. A bloon whose layer health is above it keeps
	// the rest; otherwise the layer pops (cash for it) and, when the damage
	// and the bloon pass damage on, each child takes what is left, all the
	// way down. The bloon becomes the first of what remains; the others are
	// new bloons spaced behind it along the path.
	damage(i, amount, distribute, immune) {
		const B = this.bloons, bl = this.model.bloons, m = bl[B.type[i]];
		if (!B.alive[i] || amount <= 0 || B.flags[i] & F_HIDE) return MISS;
		// a frozen bloon is immune to what can't hit frozen (less what RemoveDamageTypeModifier took)
		const now = this.tick;
		let props = m.props | (B.frzT[i] > now ? FROZEN : 0);
		if (B.nopT[i] > now) props &= ~B.nopM[i];
		if (props & immune) return BLOCKED;
		if (B.britT[i] > now) amount += B.britA[i];
		const h = B.health[i];
		if (h > amount) { B.health[i] = h - amount; return HIT; }
		const L = this.leaf, cash = this.incomeFor(B.round[i] + 1) * this.rules.cashMult;
		L.n = 0;
		this.layerPopped(m, cash, B.type[i]);
		const over = amount - h, pass = distribute && m.distribute;
		for (const c of m.children) this.leaves(c, pass ? over : 0, cash, B.round[i]);
		const n = L.n;
		// EmitOnPop (a layer pops) / EmitOnDestroy (it's gone); children keep it only if it cascades
		if (B.eopT[i] > now && ((B.eopK[i] & 3) === 1 || n === 0)) { this.popEmit(i); if (!(B.eopK[i] & 4)) B.eopT[i] = 0; }
		if (n === 0) { this.remove(i); return HIT; }
		// effects carried by a layer count down (layers); the freeze/slow's last layer goes
		if (B.frzL[i] > 0 && --B.frzL[i] === 0) B.frzT[i] = 0;
		if (B.slowL[i] > 0 && --B.slowL[i] === 0) { B.slowT[i] = 0; B.slowM[i] = 1; }
		// SpawnChildren.CreatedChildren: spacing min(26.7 / count, 8.6)
		const spacing = Math.min(26.7 / n, 8.6), d0 = B.dist[i], rot = B.rot[i], prev = B.prev[i];
		for (let k = 0; k < n; k++) {
			let t = L.type[k];
			// a cleansed bloon's children keep it cleansed (camo, regrow)
			if (B.flags[i] & F_DECAMO && bl[t].noCamo >= 0) t = bl[t].noCamo;
			if (B.flags[i] & F_DEGROW && bl[t].noRegrow >= 0) t = bl[t].noRegrow;
			const cm = bl[t];
			let j = i;
			if (k > 0) {
				j = B.add(t, 0, 0, B.path[i], 0, 0);
				B.lin[j] = this.lineage.make(B.id[j], B.lin[i]);
				B.round[j] = B.round[i];
				B.copyEffects(i, j);
			}
			B.type[j] = t; B.health[j] = L.health[k]; B.speed[j] = this.speedOf(t);
			B.dist[j] = Math.max(0, d0 - k * spacing); B.prev[j] = Math.max(0, prev - k * spacing);
			B.rot[j] = B.prevRot[j] = cm.rotates ? rot : 180;
			if (cm.grow) B.growAt[j] = this.tick + cm.grow.frames;
			if (k > 0) this.place(j);
		}
		return HIT;
	}
	// a child of full health taking `over`: what is left of it (into this.leaf)
	leaves(t, over, cash, round) {
		const m = this.model.bloons[t], L = this.leaf, full = this.healthOf(t, round);
		if (over < full) {
			if (L.n === L.type.length) { for (const k of ["type", "health"]) { const b = new Int32Array(L.n * 2); b.set(L[k]); L[k] = b; } }
			L.type[L.n] = t; L.health[L.n++] = full - over;
			return;
		}
		this.layerPopped(m, cash, t);
		for (const c of m.children) this.leaves(c, m.distribute ? over - full : 0, cash, round);
	}
	// the acting player's cash and ImfLoan debt (one player: the game's)
	get cash() { return this.purse[this.actor]; }
	set cash(v) { this.purse[this.actor] = v; }
	get debt() { return this.debtOf[this.actor]; }
	set debt(v) { this.debtOf[this.actor] = v; }
	get debtRate() { return this.rateOf[this.actor]; }
	set debtRate(v) { this.rateOf[this.actor] = v; }
	// cash earned (pops, the round bonus, bananas) by the acting player: ImfLoan takes its share while owed
	earn(v, plain = false) {
		if (!plain && this.powerCash !== 1) v *= this.powerCash; // (Thrive: not the round's bonus)
		const a = this.actor;
		if (this.debtOf[a] > 0 && v > 0) { const pay = Math.min(this.debtOf[a], v * this.rateOf[a]); this.debtOf[a] -= pay; v -= pay; }
		this.purse[a] += v;
		this.earned += v;
		return v;
	}
	// co-op: a tower's income to its owner (one who left: shared); the rest (pops, the round's
	// bonus) shared evenly by the players there (AddSharedCash)
	earnFor(t, v, plain = false) {
		const o = t ? t.owner : -1;
		if (this.players === 1 || o === this.actor) return this.earn(v, plain);
		if (o < 0 || !this.present[o]) return this.shareEarn(v, plain);
		const a = this.actor;
		this.actor = o; v = this.earn(v, plain); this.actor = a;
		return v;
	}
	shareEarn(v, plain = false) {
		if (this.players === 1) return this.earn(v, plain);
		const a = this.actor;
		let n = 0, got = 0;
		for (let p = 0; p < this.players; p++) if (this.present[p]) n++;
		for (let p = 0; p < this.players; p++) if (this.present[p]) { this.actor = p; got += this.earn(v / n, plain); }
		this.actor = a;
		return got;
	}
	// the cash of a tower's owner (Merchantman's DamageModifierForCashAmount)
	cashOf(uid) { const t = uid >= 0 ? this.towerByUid[uid] : null; return this.purse[t && t.owner >= 0 ? t.owner : this.actor]; }
	// a CashModel's bonusMultiplier (Valuable Bananas), with MoreValuableBananas' extra 5 %
	cashBonus(t, c) {
		return c.bonus + (c.bonus > 0 && t && t.def.base === "BananaFarm" && this.mk.has("MoreValuableBananas") ? 0.05 : 0);
	}
	// Bank.DepositCash: up to its capacity (BiggerBanks: + 2500)
	deposit(t, v) {
		const bk = t.def.extra.bank;
		if (!bk) return;
		const B = (t.bank ||= { cash: 0, deposited: 0, from: 0 }), before = B.cash;
		B.cash = Math.min(B.cash + v, this.bankCapacity(t));
		B.deposited += B.cash - before;
	}
	bankCapacity(t) { return t.def.extra.bank.capacity + (this.mk.has("BiggerBanks") ? 2500 : 0); }
	// Bank.PayInterest (each round's end): interest on what it held at the last payment,
	// up to capacity; a full bank pays out when it auto-collects (the HUD has no Collect
	// button yet, so bankAutoCollect stands in for the player)
	payInterest(t) {
		const B = t.bank, bk = t.def.extra.bank;
		if (!B) return;
		B.cash = Math.min(B.cash + B.from * bk.interest, this.bankCapacity(t));
		B.from = B.cash;
		if (B.cash >= this.bankCapacity(t) && (bk.auto || this.bankAutoCollect)) this.collectBank(t);
	}
	// Bank.Collect: the player takes it all
	collectBank(t) {
		const B = t.bank;
		if (!B || B.cash <= 0) return 0;
		const v = this.earnFor(t, B.cash * this.rules.cashMult);
		t.cashEarned += v;
		B.cash = B.deposited = B.from = 0;
		this.text(t.def.extra.bank.fx, t.x, t.y, "+$" + Math.floor(v));
		if (this.onEvent) this.onEvent("cash", v, t.uid);
		return v;
	}
	// a text effect (CashUp, LivesUp…) at x, y now, showing s (as the game makes it: "+$" +
	// cash, "+" + lives; null: its own text, "Crit!")
	text(fx, x, y, s) { if (fx && this.textOut) this.textOut.push(fx, x, y, s, this.tick); }
	layerPopped(m, cash, type) {
		const t = this.popOwner >= 0 ? this.towerByUid[this.popOwner] : null;
		// CashIncrease (Monkey Town) on the popping tower: x multiplier + increase
		this.shareEarn((t && (t.buffs.popCash !== 1 || t.buffs.popAdd) ? m.cash * cash * t.buffs.popCash + t.buffs.popAdd : m.cash * cash) * this.cashMul);
		this.pops++;
		if (t) {
			t.pops++;
			// CreditPopsToParentTowerModel: a pet's or a sentry's pops are its maker's too
			if (t.def.extra.creditParent && t.parent >= 0) { const o = this.towerByUid[t.parent]; if (o) o.pops++; }
		}
		if (this.onEvent) this.onEvent("pop", type, this.popOwner);
	}
	remove(i) {
		const B = this.bloons;
		this.lineage.release(B.lin[i]);
		B.kill(i);
	}
	// Bloon.Leaked: lives lost = the bloon's total leak damage
	leak(i) {
		const t = this.bloons.type[i], lost = this.model.bloons[t].totalLeak;
		this.lives = Math.max(0, this.lives - lost);
		// VigilanteTowerBehavior.OnLivesLost: the buff, unless it's cooling down
		if (lost > 0) for (const o of this.towers) {
			const vg = o.def.extra.vigilante;
			if (!vg || this.tick < (o.vigAt || 0)) continue;
			o.temp.push({ until: this.tick + vg.frames, rate: 1 / (1 + vg.rate), rangeAdd: vg.range });
			o.vigAt = this.tick + vg.cooldown;
			this.buffsDirty = true;
		}
		if (this.onEvent) this.onEvent("leak", t, lost);
		this.remove(i);
	}

	// ---- towers ----
	// Map.CanPlace (as read so far): the footprint inside the map rectangle,
	// clear of other towers' footprints, and on an area type the tower allows
	// (the map's base area wherever no area is; a track or unplaceable area under any
	// part of the footprint stops it)
	canPlace(def, x, y) {
		const a = fpOf(def), r = a.r;
		if (a.rect ? Math.abs(x) + a.hw > WORLD_X || Math.abs(y) + a.hh > WORLD_Y : Math.abs(x) + r > WORLD_X || Math.abs(y) + r > WORLD_Y) return false;
		// (co-op: in the acting player's build area: GetValidPlacementAreasForPlayer)
		if (this.coopAreas && !this.inCoopArea(x, y, this.actor)) return false;
		if (!a.f?.ignoreOverlap) for (const t of this.towers) {
			const b = fpOf(t.def);
			if (b.f?.noBlock || t.def.extra.makeshift) continue;
			if (fpOverlap(a, x, y, b, t.x, t.y)) return false;
		}
		if (a.f?.ignoreCheck) return true;
		// the area under it (the highest there: a platform over the cliff it stands on), and
		// no track or unplaceable area as high or higher within its footprint
		const top = this.topArea(x, y), h = top ? top.height || 0 : -Infinity;
		if (!def.areas.includes(top ? top.type : this.baseArea)) return false;
		for (const ar of this.areas) {
			if (ar.disabled || ar.blocker || (ar.type !== 0 && ar.type !== 3) || (ar.height || 0) < h) continue;
			if (inArea(ar, x, y)) return false;
			for (const poly of ar.polygons) if (edgeDist(poly, x, y) < r) return false;
		}
		return true;
	}
	// the area at a point: of the ones it's in, the highest (the later of equals); null: the
	// map's base. (Blockers only block sight: towers go on the corn, the logs; an area's
	// polygons inside its others are holes: the islands in Logs' river)
	topArea(x, y) {
		let top = null;
		for (const ar of this.areas) if (!ar.disabled && !ar.blocker && (!top || (ar.height || 0) >= (top.height || 0)) && inArea(ar, x, y)) top = ar;
		return top;
	}
	// is this tower locked by the mode (Primary Only, CHIMPS' locks…)?
	isLocked(def) {
		const r = this.rules;
		return r.lockedTowers.includes(def.base) || (r.lockedSets.length > 0 && r.lockedSets.includes(def.towerSet));
	}
	// ---- Monkey Knowledge (the skills whose numbers its descriptions give) ----
	// a tower's price in the shop: its base cost less the knowledge's cuts, at the
	// mode's price; the free tower and the first-of-a-kind cuts once a game
	shopPrice(base, cost, set) {
		const k = this.mk, u = this.mkUsed;
		if (this.freeTowers.size && this.freeTowers.get(base) > 0) return 0;
		if (!k.size) return this.price(cost);
		if (!u.has("free") && ((k.has("BonusMonkey") && base === "DartMonkey") || (k.has("BonusGlueGunner") && base === "GlueGunner"))) return 0;
		let c = cost;
		if (k.has("CheapRangs") && base === "BoomerangMonkey") c -= 50;
		if (k.has("AdvancedLogistics") && set === 2) c *= 0.95;
		if (k.has("HeroFavors") && set === 16) c *= 0.9;
		if (k.has("FlatPackBuildings") && (base === "BananaFarm" || base === "MonkeyVillage")) c *= 0.98;
		if (k.has("FarmSubsidy") && base === "BananaFarm" && !u.has(base)) c -= 100;
		if (k.has("FirstLastLineOfDefense") && base === "SpikeFactory" && !u.has(base)) c -= 150;
		if (k.has("MilitaryConscription") && set === 2 && !u.has("military")) c *= 2 / 3;
		return this.price(Math.max(0, c));
	}
	// a tower bought from the shop (after shopPrice): the one-per-game cuts it used
	bought(base, set, price) {
		const k = this.mk, n = this.freeTowers.get(base);
		// MonkeyCity's free tower goes first (shopPrice checks it first)
		if (price === 0 && n > 0) { this.freeTowers.set(base, n - 1); return; }
		if (!k.size) return;
		if (price === 0) this.mkUsed.add("free");
		if (base === "BananaFarm" || base === "SpikeFactory") this.mkUsed.add(base);
		if (set === 2) this.mkUsed.add("military");
	}
	// an upgrade's base cost less the knowledge's cuts (u: { name, cost, tier })
	upgradeCost(t, u) {
		const k = this.mk;
		if (!k.size) return u.cost;
		let c = u.cost;
		const cut = MK_UPGRADE_CUTS[u.name];
		if (cut && k.has(cut[0])) c -= cut[1];
		if (k.has("AeronauticSubsidy") && t.def.base === "MonkeyAce" && u.tier === 5) c *= 0.9;
		return Math.max(0, c);
	}
	// attack speed and pierce: the knowledge's lasting buffs on a tower
	mkBuffs(t) {
		const k = this.mk, b = t.buffs, base = t.def.base, tiers = t.def.tiers || "000";
		if (k.has("VeteranMonkeyTraining")) b.rate *= 0.97;
		if (k.has("FastTackAttacks") && base === "TackShooter") b.rate *= 0.92;
		if (k.has("FastGlue") && base === "GlueGunner") b.rate *= 0.9;
		if (k.has("GunCoolant") && base === "MonkeyAce") b.rate *= 0.9;
		if (k.has("SpeedyBrewing") && base === "Alchemist") b.rate *= 0.95;
		if (k.has("QuickHands") && t.hero) b.rate *= 0.96;
		if (k.has("ExtraDartPops") && base === "DartMonkey") b.pierce += 1;
		if (k.has("NavalUpgrades") && (base === "MonkeyBuccaneer" || base === "MonkeySub")) b.pierce += 1;
		if (k.has("AirforceUpgrades") && (base === "MonkeyAce" || base === "HeliPilot") && (t.def.tier ?? 0) >= 3) b.pierce += 1;
		if (k.has("PoppyBlades") && base === "TackShooter" && +tiers[1] >= 3) b.pierce += 2;
	}
	// a tower's XP for a round x the knowledge's XP rates
	mkXp(t) {
		const k = this.mk;
		return (k.has("MonkeyEducation") ? 1.08 : 1) * (k.has("EliteMilitaryTraining") && t.def.towerSet === 2 ? 1.05 : 1);
	}

	// what a tower costs to place at (x, y): the mode's price, less discount zones there
	placePrice(def, x, y) { return this.discounted(this.price(def.cost), def.base, x, y, def.tier ?? 0); }
	discounted(price, base, x, y, tier = 0) {
		// FreeUpgradeSupport (Primary Mentoring): the tower there gets upgrades up to its tier free
		if (tier > 0) for (const s of this.towers) if (s.x === x && s.y === y && s.def.base === base) { if (tier <= s.buffs.freeTier) return 0; break; }
		let mult = 0;
		const stacks = new Map();
		for (const s of this.towers) for (const sp of s.def.supports) {
			if (sp.k !== "discount") continue;
			if (sp.bases && !sp.bases.includes(base)) continue;
			if (!sp.global && Math.hypot(s.x - x, s.y - y) > this.rangeOf(s, s.def.range)) continue;
			const n = stacks.get(sp.stack) || 0;
			if (n >= sp.limit) continue;
			stacks.set(sp.stack, n + 1);
			mult += sp.mult;
		}
		return mult > 0 ? Math.round((price * Math.max(0, 1 - mult)) / 5) * 5 : price;
	}
	// a tower placed at (x, y) from its compiled model (model.tower()); a hero
	// with its model.hero() record
	addTower(def, x, y, hero = null) {
		const t = {
			def, x, y, rot: 0, target: 0, spent: this.price(def.cost), anim: [], placedAt: this.tick, uid: this.nextUid++, pops: 0, cashEarned: 0, damage: 0, owner: this.actor,
			targetPoint: null, buffs: { range: 1, rangeAdd: 0, rate: 1, pierce: 0, damage: 0, camo: false, ids: null }, attacks: null, abilities: null,
			// PlacementAreaTypeRangeBuff: on water
			rangeBase: def.extra.waterRange && this.areaAt(x, y) === 1 ? def.extra.waterRange : 1,
			// the plane / heli (AirUnit): where it is, its heading, how far along its pattern
			air: def.air ? { x, y, rot: 0, s: 0, vx: 0, vy: 0, over: 0 } : null,
			// timed effects on it (abilities: turbo, call to arms, overclock, fan club, range) and ability attacks
			temp: [], abAttacks: [],
			// the Alchemist's brews on it ({ k, id, shots left, until, def }) and when it may be rebrewed
			brews: null, brewBlock: 0,
			// the sub's submerged attack's states
			subAtt: null,
			hero: hero ? { info: hero, level: 1, xp: 0 } : null,
			parent: -1, expireAt: def.extra.expire && def.extra.expire.frames > 0 ? this.tick + def.extra.expire.frames : -1, expireRounds: def.extra.expire ? def.extra.expire.rounds : 0,
		};
		t.attacks = this.attackStates(t, def, null);
		t.abilities = def.abilities.map((a) => ({ def: a, readyAt: this.tick + (a.startOff ? a.frames : 0), activeUntil: -1 }));
		if (def.placeAnimation >= 0) t.anim.push(def.placeAnimation);
		this.towers.push(t);
		this.towerByUid[t.uid] = t;
		this.buffsDirty = true;
		this.trackCache.delete(t.uid);
		this.makeshift(t, true);
		if (def.abilities.some((a) => a.effects.some((e) => e.k === "techLink"))) { t.techLink = -1; t.techAmbush = null; this.techBots.push(t); }
		if (def.extra.leash) this.syncLeash(t);
		// (Geraldo's items' towers: the wind, orbit and wandering that run each frame)
		if (def.extra.windy || def.extra.orbit || def.extra.wander) this.itemsOn = true;
		return t;
	}
	// the map's area type at (x, y): 2 land unless an area is there (0 track, 1 water, 3 unplaceable…)
	areaAt(x, y) {
		const top = this.topArea(x, y);
		return top ? top.type : this.baseArea;
	}

	// ---- removables ----
	// the one at (x, y): an active one not yet sold, by its areas
	removableAt(x, y) {
		for (const r of this.removables) if (r.on && !r.sold && r.areas.some((i) => { const a = this.mapAreas[i]; return a && !a.disabled && inArea(a, x, y); })) return r;
		return null;
	}
	// Map.SellRemoveable: its price (cash enough, else nothing), then
	// DestroyRemoveable: its areas go (or turn to its terrain type) and the
	// map events on its sale run
	sellRemovable(r, free = false) {
		if (!r || r.sold || (!free && (!r.on || this.cash < r.cost))) return false;
		if (!free) this.cash -= r.cost;
		r.sold = true;
		for (const i of r.areas) { const a = this.mapAreas[i]; if (!a) continue; if (r.destroy) a.disabled = 1; else a.type = r.type; this.areaChanged(a); }
		for (const f of r.fx) this.mapFx.push(f);
		for (const e of r.ev || []) this.mapAction(e);
		return true;
	}
	// Map.DestroyArea / RemoveTowersOnArea: the towers on an area that went (or changed type) that
	// can't stand on what is there now are sold (a new area leaves the ones under it: CreateArea)
	areaChanged(a) {
		for (const t of [...this.towers]) if (!fpOf(t.def).f?.ignoreCheck && !t.def.extra.makeshift && inArea(a, t.x, t.y) && !t.def.areas.includes(this.areaAt(t.x, t.y))) this.sellTower(t, true);
	}
	// a map event's action: areas, paths and removables here; the rest (objects shown or
	// hidden, animations) for the display
	mapAction(e, round = this.round) {
		switch (e[0]) {
			case "area": { const a = this.mapAreas[e[1]]; if (a && a.disabled !== (e[2] ? 0 : 1)) { a.disabled = e[2] ? 0 : 1; if (!e[2]) this.areaChanged(a); } break; }
			case "evActive": { const x = this.events[e[1]]; if (x) x.live = !!e[2]; break; }
			// RotateAreaAction: the area and the towers on it turn about its pivot over duration
			// (the display turns its models by the same, mapFx "spin")
			case "rotate": {
				const [, ai, deg, dur, pv, models] = e, a = this.mapAreas[ai];
				if (!a) break;
				const frames = Math.max(1, Math.round(dur * 60)), R = { a, pv, deg, models, step: (deg * Math.PI) / 180 / frames, f: 0, frames, p: 0, towers: this.towers.filter((t) => this.topArea(t.x, t.y) === a) };
				this.rotations.push(R);
				this.mapFx.push(["spin", R]);
				break;
			}
			// CycleAreasAction: step = round / roundsPerRotate; on a new step its areas from that
			// one on: the first there and the rest gone (invert: the other way round)
			case "cycle": {
				const [, list, invert, fromStart, per] = e, step = Math.floor((fromStart ? round - this.startIndex : round) / per);
				if (step === (this.cycles.get(e) ?? 0)) break;
				this.cycles.set(e, step);
				for (let i = 0; i < list.length; i++) { const a = this.mapAreas[list[(i + step) % list.length]], off = (i === 0 ? invert : !invert) ? 1 : 0; if (a && a.disabled !== off) { a.disabled = off; if (off) this.areaChanged(a); } }
				break;
			}
			case "paths":
				for (const i of e[1]) if (this.paths[i]) this.paths[i].active = true;
				for (const i of e[2]) if (this.paths[i]) this.paths[i].active = false;
				this.pathsChanged();
				break;
			case "remActive": { const r = this.removables[e[1]]; if (r) r.on = !!e[2]; break; }
			case "sell": this.sellRemovable(this.removables[e[1]], true); break;
			default: this.mapFx.push(e);
		}
	}
	// the attack and weapon states of a tower model, keeping what an older one had
	// (Weapon.UpdatedModel keeps lastEmission: a reload carries over an upgrade)
	attackStates(t, def, old) {
		// ResetRateOnInitialise: the named weapons start ready (when the behaviour is new)
		let reset = null;
		for (const a of def.attacks) for (const w of a.weapons) if (w.resetRate) (reset ||= new Set()).add(w.resetRate);
		const lives = Math.min(this.lives, this.rules.maxLives || Infinity);
		return def.attacks.map((a, ai) => ({
			def: a,
			weapons: a.weapons.map((w, wi) => {
				const o = old?.[ai]?.weapons[wi];
				const st = {
					def: w, ad: a, rateFrames: rateFrames(w.rate), last: o ? o.last : w.startCooldown > 0 ? this.tick - rateFrames(w.rate) + Math.round(w.startCooldown * 60) : -1e9, animAt: -1, tx: 0, ty: 0, tid: 0, shots: o ? o.shots : 0, marker: 0,
					crit: o ? o.crit : w.crit ? w.crit.lower + Math.floor(this.rand() * (w.crit.upper - w.crit.lower + 1)) : 0, trigger: false, burstLeft: 0, burstAt: 0, fired: o ? o.fired : 0, friend: 0,
					// LineProjectileEmission's length (easing toward lineTo, as of lineAt)
					lineLen: 0, lineTo: 0, lineAt: 0,
					// LifeBasedAttackSpeed / PierceFromLivesGained.Attatched: the lives when it started
					lifeBase: o && (o.def.lifeRate || o.def.pierceLives) ? o.lifeBase : lives, pfrac: o ? o.pfrac : 0,
				};
				if (reset && reset.has(w.name) && !(o && o.def.resetRate)) st.last = -1e9;
				return st;
			}),
		}));
	}
	// TowerManager.UpgradeTower: pays the upgrade's price (the mode's, less
	// discount zones) and swaps in the new tier's TowerModel (Tower.UpdatedModel)
	// (fixed: cost is the price already)
	upgradeTower(t, def, cost, fixed = false) {
		let tier = 0;
		for (let i = 0; i < 3; i++) if (def.tiers[i] !== t.def.tiers[i]) tier = +def.tiers[i];
		const price = fixed ? cost : this.discounted(this.price(cost), t.def.base, t.x, t.y, tier);
		if (this.cash < price) return false;
		this.cash -= price;
		t.spent += price;
		this.registerTower(def);
		t.attacks = this.attackStates(t, def, t.attacks);
		const oldAb = t.abilities || [];
		t.abilities = def.abilities.map((a) => ({ def: a, readyAt: oldAb.find((o) => o.def.id === a.id)?.readyAt ?? this.tick + (a.startOff ? a.frames : 0) }));
		t.def = def;
		const n = this.targetModes(t).length;
		if (t.target >= n) t.target = 0;
		this.buffsDirty = true;
		this.trackCache.delete(t.uid);
		if (def.extra.leash) this.syncLeash(t);
		if (this.onEvent) this.onEvent("upgrade", t.uid, price);
		return true;
	}
	// a Paragon can be bought: a tier 5 whose kind has all three paths' tier 5s
	// on the map, and no Paragon of its own yet
	paragonReady(t) {
		if (t.hero || t.def.isParagon || !t.def.tiers.includes("5")) return false;
		const mine = this.towers.filter((o) => o.def.base === t.def.base);
		if (mine.some((o) => o.def.isParagon)) return false;
		return [0, 1, 2].every((p) => mine.some((o) => o.def.tiers[p] === "5"));
	}
	// ParagonTower.StartSacrifice (as the game's code has it): the towers the Paragon
	// absorbs: every other tower of its kind (not a hero), and every Paragon Power Totem
	paragonAbsorbs(t) { return this.towers.filter((o) => o !== t && !o.hero && (o.def.base === t.def.base || o.def.base === "ParagonPowerTotem")); }
	// its power (ParagonDegreeDataModel; GetTowerInvestment, CombineInvestments) from it and
	// what it absorbs, each part to its cap: pops = (damage dealt + cash earned x
	// cashEarnedContributionModifier) / popsOverX; money (towers below tier 5 only) = worth x
	// moneySpentOverX / the Paragon's price; tier 5s (it counts): tier5TowersMultByX for each
	// past the third; a totem's bonus (uncapped). Cash paid in at the upgrade (extra) adds
	// ceil(extra / (price / moneySpentOverX) / (1 + paidContributionPenalty)) of money, within
	// its cap. -> { power, degree }: the degree = how many powerDegreeRequirements it reaches
	paragonPower(t, price, extra = 0) {
		const dd = this.model.paragonDegree;
		if (!dd) return { power: 0, degree: 1 };
		let pops = 0, money = 0, t5 = 0, bonus = 0;
		for (const o of [t, ...this.paragonAbsorbs(t)]) {
			if (o.def.base === "ParagonPowerTotem") { bonus += o.def.extra.paragonBonus || 0; continue; }
			pops += ((o.damage || 0) + (o.cashEarned || 0) * dd.cashEarnedContributionModifier) / dd.popsOverX;
			if (o.def.tiers.includes("5")) t5++;
			else money += (o.spent * dd.moneySpentOverX) / Math.max(1, price);
		}
		money = Math.min(money, dd.maxPowerFromMoneySpent);
		if (extra > 0) money = Math.min(dd.maxPowerFromMoneySpent, money + Math.ceil(extra / (price / dd.moneySpentOverX) / (1 + dd.paidContributionPenalty)));
		const power = Math.min(pops, dd.maxPowerFromPops) + money + Math.min(Math.max(0, t5 - 3) * dd.tier5TowersMultByX, dd.maxPowerFromTier5Count) + bonus;
		let degree = 0;
		while (degree < dd.degrees.length && power >= dd.degrees[degree]) degree++;
		return { power, degree: Math.max(1, Math.min(dd.degreeCount || 100, degree)) };
	}
	// the most cash the Paragon's confirm popup lets go in (ParagonConfirmationPopup): what
	// fills the money cap, ceil(maxPowerFromMoneySpent x price / moneySpentOverX x (1 +
	// paidContributionPenalty)), up to the cash left after the price
	paragonMaxExtra(price) {
		const dd = this.model.paragonDegree;
		if (!dd) return 0;
		return Math.max(0, Math.min(this.cash - price, Math.ceil(((dd.maxPowerFromMoneySpent * price) / dd.moneySpentOverX) * (1 + dd.paidContributionPenalty))));
	}
	// the Paragon upgrade (TowerManager.UpgradeTower): pays its price (the mode's; no
	// discounts) and the cash put in, absorbs the rest (no cash back) and becomes the
	// Paragon of the degree its power reaches; its worth grows by the price only.
	// -> the towers absorbed, or null
	upgradeParagon(t, def, cost, extra = 0) {
		const price = this.price(cost);
		extra = Math.max(0, Math.min(Math.floor(extra), this.paragonMaxExtra(price)));
		if (!this.paragonReady(t) || this.cash < price + extra) return null;
		const { degree } = this.paragonPower(t, price, extra), gone = this.paragonAbsorbs(t);
		for (const o of gone) this.sellTower(o, true, true);
		this.upgradeTower(t, def, price, true);
		this.cash -= extra;
		t.degree = degree;
		return gone;
	}
	// Tower.SaleValue: worth x the sell rate (at most 95 %) in float32, rounded down ($170 -> $119)
	sellValue(t) {
		// CashbackZone (Monkey Commerce): +sellAdd in its range
		const rate = Math.min(this.rules.sell + (t.buffs.sellAdd || 0) + (this.mk.has("FlatPackBuildings") && (t.def.base === "BananaFarm" || t.def.base === "MonkeyVillage") ? 0.02 : 0), 0.95);
		return Math.floor(Math.fround(t.spent * Math.fround(rate)));
	}
	// TowerManager.SellTower: the cash back, then the tower goes (and the
	// projectiles that go with it: DestroyProjectileIfTowerDestroyed)
	// (absorbed: into a Paragon, for nothing)
	sellTower(t, forced = false, absorbed = false) {
		if (this.rules.noSell && !forced) return 0;
		const i = this.towers.indexOf(t);
		if (i < 0) return 0;
		const v = absorbed ? 0 : this.sellValue(t);
		this.purse[t.owner >= 0 && this.present[t.owner] ? t.owner : this.actor] += v;
		this.towers.splice(i, 1);
		this.towerByUid[t.uid] = undefined;
		this.makeshift(t, false);
		if (this.techBots.length) this.techBots = this.techBots.filter((b) => b !== t);
		const P = this.projectiles;
		for (let p = 0; p < P.n; p++) if (P.own[p] === t.uid && this.projDefs[P.def[p]].withTower) P.kill(p);
		P.compact();
		this.buffsDirty = true;
		if (this.onEvent) this.onEvent("sell", t.uid, v);
		return v;
	}
	// the tower's target types (First, Last, Close, Strong, Point…), from its first attack
	targetModes(t) { return t.def.attacks[0]?.targets || []; }
	// TargetMoab: the tower's current First / Last / Close / Strong (else First)
	moabMode(t) { const m = this.targetModes(t)[t.target]; return m === "Last" || m === "Close" || m === "Strong" ? m : "First"; }
	setTargetMode(t, k) {
		const n = this.targetModes(t).length;
		if (n) t.target = ((k % n) + n) % n;
		if (t.def.extra.submerge) this.buffsDirty = true;
		// (a heli put on Lock stays where it is, till Set Target moves it)
		const mode = this.targetModes(t)[t.target];
		if (t.air && t.def.air?.kind !== "path" && mode === "Lock") t.targetPoint = [t.air.x, t.air.y];
		// TargetSelectedPoint.OnSwitchedTo: a Dartling Gunner (or the green sentry paragon) put on
		// Locked locks where its gun aims now (its TargetPointer's point)
		if (mode === "Point" && (t.def.base === "DartlingGunner" || t.def.base === "SentryParagonGreen")) {
			const p = this.pointer[t.owner >= 0 ? t.owner : 0];
			if (p) t.targetPoint = [p[0], p[1]];
		}
	}
	// Submerge: the sub is dived while its target type is "Submerge"
	submerged(t) { return !!t.def.extra.submerge && this.targetModes(t)[t.target] === "Submerge"; }
	// the tower's attack range with its supports' buffs
	rangeOf(t, range) { return range * t.buffs.range + t.buffs.rangeAdd; }

	// Supports (RangeSupport, RateSupport, PierceSupport, DamageSupport,
	// VisibilitySupport): each tower's buffs from the towers that reach it;
	// a support with the same mutator id counts once
	updateBuffs() {
		this.buffsDirty = false;
		for (const t of this.towers) {
			const b = t.buffs;
			b.range = t.rangeBase; b.rangeAdd = 0; b.rate = this.powerRate; b.pierce = 0; b.damage = 0; b.camo = false; b.ids = null;
			// income: CashModel x cash (Banana Central, Monkey City), per-round cash x roundCash (Central
			// Market, Monkey City), pops x popCash + popAdd (Monkey Town); sell + sellAdd (Favored Trades)
			const pc = t.def.extra.popCash;
			b.cash = 1; b.roundCash = 1; b.popCash = pc ? pc.mult : 1; b.popAdd = pc ? pc.add : 0; b.sellAdd = 0; b.sellStacks = 0;
			// Village: damage immunity cleared (MIB), support mutator ids that drop filters, projectile
			// speed, free upgrades up to a tier, ability cooldown speed
			b.immuneOff = false; b.mut = null; b.projSpeed = 1; b.freeTier = 0; b.cooldown = 1; b.dmgScale = 1; b.paraPierce = 0;
		}
		if (this.mk.size) for (const t of this.towers) this.mkBuffs(t);
		for (const s of this.towers) for (const sp of s.def.supports) {
			if (sp.k === "discount" || sp.onlyParagon) continue;
			// the sub's submerge supports work while it's dived
			if (sp.sub && !this.submerged(s)) continue;
			const reach = sp.radius || s.def.range;
			for (const t of this.towers) {
				if (t === s && !sp.self) continue;
				if (!sp.global && Math.hypot(s.x - t.x, s.y - t.y) > reach + (t.def.radius || 0)) continue;
				if (sp.sets && !sp.sets.includes(t.def.towerSet)) continue;
				if (sp.bases && !sp.bases.includes(t.def.base)) continue;
				if (sp.waterOrAce && !(t.def.areas.includes(1) || t.def.base === "MonkeyAce")) continue;
				const b = t.buffs;
				if (sp.unique && sp.id) { b.ids ||= new Set(); if (b.ids.has(sp.id)) continue; b.ids.add(sp.id); }
				switch (sp.k) {
					case "range": b.range += sp.mult; b.rangeAdd += sp.add || 0; break;
					case "rate": b.rate *= sp.mult; break;
					case "pierce": b.pierce += sp.add; break;
					case "damage": b.damage += sp.add; break;
					case "camo": b.camo = true; break;
					case "projSpeed": b.projSpeed += sp.mult; break;
					case "commander": b.pierce += sp.pierce; b.damage += sp.add; b.dmgScale *= sp.scale; break;
					case "allTypes": b.immuneOff = true; break;
					case "unfilter": (b.mut ||= new Set()).add(sp.mut); break;
					case "freeUpgrade": b.freeTier = Math.max(b.freeTier, sp.tier); break;
					case "cooldown": if (!sp.water || t.def.areas.includes(1)) b.cooldown = Math.max(b.cooldown, sp.scale); break;
					case "city": b.cash *= sp.mult; b.roundCash *= sp.mult; break;
					case "popCash": b.popCash *= sp.mult; b.popAdd += sp.add; break;
					case "cashback": if (b.sellStacks < sp.stacks) { b.sellStacks++; b.sellAdd = Math.min(b.sellAdd + sp.add, Math.max(0, sp.max - this.rules.sell)); } break;
				}
			}
		}
		// the global income buffs: Banana Central on tier-4 top-path farms, Central Market
		// (one stack each, up to its cap) and Trade Empire on Merchantmen
		let central = null, markets = 0, marketMax = 10, marketAdd = 0.1, empire = null, ships3 = 0, ships4 = 0;
		for (const t of this.towers) {
			const x = t.def.extra;
			if (x.bananaCentral) central = x.bananaCentral;
			if (x.centralMarket) { markets++; marketMax = x.centralMarket.max; marketAdd = x.centralMarket.mult - 1; }
			if (x.tradeEmpire) { empire = x.tradeEmpire; this.empireTower = t; }
		}
		for (const t of this.towers) {
			const b = t.buffs, tiers = t.def.tiers;
			b.empireTag = 0;
			if (central && t.def.base === "BananaFarm" && tiers[0] === "4") b.cash *= central.mult;
			if (t.def.base === "MonkeyBuccaneer") {
				const p3 = +tiers[2];
				if (markets && p3 >= 3) b.roundCash += Math.min(markets, marketMax) * marketAdd;
				// Trade Empire: Merchantmen (exactly xx3) and Favored Trades (xx4), the first cap of them,
				// get $ per round and + damage (and + vs Ceramic and Moabs)
				if (empire && (p3 === 3 || p3 === 4) && ships3 + ships4 < empire.cap) {
					if (p3 === 3) ships3++; else ships4++;
					b.damage += empire.damage; b.empireTag = empire.ceramic;
				}
			}
		}
		this.empireCash = empire ? ships3 * empire.per3 + ships4 * empire.per4 : 0;
		// Grow Blocker zones (AddBehaviorToBloonInZone GrowBlock): [x, y, r²] for regrow to test;
		// Arctic Wind (SlowBloonsZone): [x, y, r², speed x] with their filters and towers
		this.growBlocks = null; this.slowZones = null; this.slowZoneDefs = null;
		for (const t of this.towers) {
			const g = t.def.extra.growBlock, z = t.def.extra.slowZone;
			if (g) { const r = (g.bind ? this.rangeOf(t, t.def.range) : g.radius) + g.offset; (this.growBlocks ||= []).push(t.x, t.y, r * r); }
			if (z) { const r = (z.bind ? this.rangeOf(t, t.def.range) : z.radius) + z.offset; (this.slowZones ||= []).push(t.x, t.y, r * r, z.mult); (this.slowZoneDefs ||= []).push(z.filter, t); }
		}
		// timed effects (abilities): rate x mult, a set rate (fan club), range, pierce, damage;
		// brews: the acid's tag bonuses, Berserker Brew's damage, pierce, rate x (1 - rateUp), range
		for (const t of this.towers) {
			const b = t.buffs;
			b.pierceMult = 1; b.rateSet = 0; b.acid = null;
			if (t.brews) for (const e of t.brews) { const d = e.def; if (d.k === "acid") b.acid = d.mods; else { b.damage += d.damage; b.pierce += d.pierce; b.rate *= 1 - d.rate; b.range += d.range; } }
			// Geraldo's items on it, for their rounds: Jar of Pickles (damage +1, attacks / 0.75 as
			// fast; V3 +1 vs Fortified), See Invisibility Potion (camo; V2 range x 1.2; V3 +1 vs
			// Camo), Sharpening Stone (pierce + 1, Greater + 2), Fertilizer (bananas x 1.2)
			b.itemTag = null; b.camoAdd = 0;
			const it = t.items;
			if (it) {
				const jp = it.JarOfPickles, si = it.SeeInvisibilityPotion, ss = it.SharpeningStone, fz = it.Fertilizer;
				if (jp) { b.damage += jp.damage; b.rate /= jp.scale; if (jp.fort) b.itemTag = [{ tags: ["Fortified"], add: jp.fort, all: false }]; }
				if (si) { b.camo = true; if (si.v >= 1) b.range *= si.range; if (si.v >= 2) b.camoAdd = si.camo; }
				if (ss) b.pierce += ss.pierce;
				if (fz) { b.cash *= fz.scale; b.roundCash *= fz.scale; }
			}
			for (const e of t.temp) {
				if (e.rate) b.rate *= e.rate;
				if (e.rateSet) b.rateSet = e.rateSet;
				if (e.range) { b.range *= e.range; b.rangeAdd += e.rangeAdd || 0; } else if (e.rangeAdd) b.rangeAdd += e.rangeAdd;
				if (e.pierce) b.pierce += e.pierce;
				if (e.pierceMult) b.pierceMult *= e.pierceMult;
				if (e.damage) b.damage += e.damage;
			}
			// a Paragon's Degree (PowerDegreeMutator, as the game's code has it), D = degree - 1:
			// attack rate and ability cooldowns / (1 + RoundHalfEven(sqrt(attackCooldownReductionX x
			// D) x 10) / 1000); pierce + trunc(pierce x D %) + pierceIncreasePerDegree x D; damage x
			// (1 + D %) + trunc(D / damageIncreaseForDegrees). At the top degree the pierce and damage
			// % and the extra pierce take D + 1, the extra damage trunc(D / 10 + 1)
			const dd = t.degree > 1 && this.model.paragonDegree;
			if (dd) {
				const D = t.degree - 1, top = t.degree >= (dd.degreeCount || 100), E = top ? D + 1 : D;
				const pct = roundEven(Math.sqrt(dd.attackCooldownReductionX * D) * 10) / 10;
				b.rate /= 1 + pct / 100;
				b.cooldown *= 1 + pct / 100;
				b.paraPierce = (dd.piercePercentPerDegree * E) / 100;
				b.pierce += dd.pierceIncreasePerDegree * E;
				b.dmgScale *= 1 + (dd.damagePercentPerDegree * E) / 100;
				b.damage += Math.trunc(D / dd.damageIncreaseForDegrees + (top ? 1 : 0)) * dd.damageIncreasePerDegree;
			}
		}
		for (const t of this.towers) for (const list of [t.attacks, ...t.abAttacks.map((x) => x.attacks)]) for (const a of list) for (const w of a.weapons) w.rateFrames = this.weaponRate(t, w);
		this.trackCache.clear();
	}

	// Weapon.Rate: the model's rate x the buffs (or a set rate), then the rate modifiers, in frames
	weaponRate(t, w) {
		const wd = w.def;
		let rate = t.buffs.rateSet || wd.rate * t.buffs.rate;
		const lr = wd.lifeRate;
		if (lr) rate /= 1 + lr.base + (this.lives < w.lifeBase ? Math.min(w.lifeBase - this.lives, lr.cap) * lr.per : 0);
		if (wd.standoff || wd.vagrant || wd.distRate) {
			const B = this.bloons, bl = this.model.bloons, range = this.rangeOf(t, w.ad.range), seeCamo = w.ad.camo || t.buffs.camo;
			let n = 0;
			if (wd.standoff || (wd.vagrant && wd.vagrant.bloon)) for (let i = 0; i < B.n; i++) {
				if (!B.alive[i]) continue;
				const mm = bl[B.type[i]], dx = B.x[i] - t.x, dy = B.y[i] - t.y, r = range + mm.radius;
				if (dx * dx + dy * dy <= r * r && Math.abs(B.x[i]) <= WORLD_X && Math.abs(B.y[i]) <= WORLD_Y && (seeCamo || !this.isCamo(i, mm))) n++;
			}
			const so = wd.standoff;
			if (so) rate /= 1 + Math.max(0, so.max - Math.max(0, n - 1) * so.dec);
			const dr = wd.distRate;
			if (dr) { const b = w.tid ? this.indexOfBloon(w.tid) : -1; rate /= 1 + dr.per * (b >= 0 ? Math.min(Math.hypot(B.x[b] - t.x, B.y[b] - t.y), dr.max) : dr.max); }
			const vg = wd.vagrant;
			if (vg) {
				let k = 0;
				for (const o of this.towers) if (o !== t && Math.hypot(o.x - t.x, o.y - t.y) <= range) k++;
				rate /= 1 + Math.max(0, vg.bonus - k * vg.per);
				if (vg.bloon) rate /= 1 + Math.min(n * vg.bloon, vg.bloonMax);
			}
		}
		let fr = rateFrames(rate);
		if (wd.rateMin) fr = Math.max(fr, Math.round(wd.rateMin * 60));
		return fr;
	}
	// does bloon i (type m) pass the filter f (as seen by a tower with camo sight `seeCamo`)?
	// (mut: the tower's support mutator ids; FilterOutTag's disableWhenSupportMutatorIDs drop it: MIB on the Ddt filter)
	passes(f, i, m, seeCamo, mut = null) {
		const B = this.bloons;
		if (!seeCamo && !f.camo && this.isCamo(i, m)) return false;
		if (f.moab === 1 && m.isMoab) return false;
		if (f.moab === -1 && !m.isMoab) return false;
		if (f.tagsOut) for (const tag of f.tagsOut) if (m.tags.includes(tag) || tag === m.base) return false;
		if (f.tagsOutOff) for (const o of f.tagsOutOff) {
			if (!(m.tags.includes(o.tag) || o.tag === m.base)) continue;
			let off = false;
			if (mut) for (const id of o.ids) if (mut.has(id)) { off = true; break; }
			if (!off) return false;
		}
		if (f.tagsIn) { let ok = false; for (const tag of f.tagsIn) if (m.tags.includes(tag) || tag === m.base) { ok = true; break; } if (!ok) return false; }
		// FilterWithTag(s): through when "has" the tag (or the flag's kind) equals only
		if (f.tagF) for (const g of f.tagF) {
			let has = (g.moab && m.isMoab) || (g.camo && this.isCamo(i, m)) || (g.fort && !!m.isFortified);
			if (!has) { if (g.grow) has = !!m.isGrow; else for (const tag of g.tags) if (m.tags.includes(tag) || tag === m.base) { has = true; break; } }
			if (has !== g.only) return false;
		}
		if (f.ids && (f.ids.includes(m.id) || f.ids.includes(m.base))) return false;
		if (f.cantHit && m.props & f.cantHit) return false;
		if (f.notFrozen && B.frzT[i] > this.tick) return false;
		if (f.glue && B.glue[i] >= f.glue && B.slowT[i] > this.tick) return false;
		return true;
	}
	// Attack.FindTarget: a visible bloon in range, by the tower's target type;
	// fovDir >= -360: only within fovHalf degrees of that heading (FilterTargetAngleFilter)
	findTarget(t, a, ax, ay, range, mode, fovDir = -999, fovHalf = 180) {
		const B = this.bloons, bl = this.model.bloons, seeCamo = a.def.camo || t.buffs.camo, f = a.def.filter, min2 = a.def.minRange * a.def.minRange;
		let best = -1, bestV = 0;
		if (f.ifNoTarget) for (const o of t.attacks) if (o.def.name === f.ifNoTarget && o.hasTarget) return -1;
		for (let i = 0; i < B.n; i++) {
			if (!B.alive[i] || B.flags[i] & F_HIDE) continue;
			const m = bl[B.type[i]];
			if (a.def.moabOnly && !m.isMoab) continue;
			// TargetGrapplable.FilterBloon: MOAB-class, not already hooked
			if (a.def.grapple && (!m.isMoab || B.flags[i] & F_HELD)) continue;
			const dx = B.x[i] - ax, dy = B.y[i] - ay, r = range + m.radius, d2 = dx * dx + dy * dy;
			if (d2 > r * r || d2 < min2) continue;
			// off screen (not yet on the map) can't be seen
			if (Math.abs(B.x[i]) > WORLD_X || Math.abs(B.y[i]) > WORLD_Y) continue;
			if (!seeCamo && this.isCamo(i, m)) continue;
			if (!this.passes(f, i, m, seeCamo, t.buffs.mut)) continue;
			if (fovDir > -360 && Math.abs(angleDiff(fovDir, (Math.atan2(dx, dy) * 180) / Math.PI)) > fovHalf) continue;
			let v;
			switch (mode) {
				case "Last": v = -B.dist[i]; break;
				case "Close": v = -d2; break;
				case "Strong": v = m.danger * 1e6 + B.dist[i]; break;
				default: v = B.dist[i];
			}
			if (best < 0 || v > bestV) { best = i; bestV = v; }
		}
		return best;
	}
	// any bloon on the map (point-targeting towers fire while there is one)
	anyBloon() {
		const B = this.bloons;
		for (let i = 0; i < B.n; i++) if (B.alive[i] && Math.abs(B.x[i]) <= WORLD_X && Math.abs(B.y[i]) <= WORLD_Y) return true;
		return false;
	}
	// RotateToPointer.Process: each frame the tower (or, not rotateTower, its attack) turns to
	// the pointer (Locked: its point), raised by weaponEjectZ in camera space (y + z / tan 60°),
	// not while the pointer is off the map or on the tower: Math.SmoothDampAngle with smooth
	// time |angle left| / rate, a 1/60 s frame
	turnToPointer(t, a) {
		const r = a.def.rotate, mode = this.targetModes(t)[t.target];
		// (TargetIndependant.Process: its target's position overrides the pointer)
		let p = mode === "Point" ? t.targetPoint : mode === "Pointer" ? this.pointer[t.owner >= 0 ? t.owner : 0] : mode === "Independent" ? a.indPt : null;
		if (!p || Math.abs(p[0]) > WORLD_X || Math.abs(p[1]) > WORLD_Y) return;
		if ((p[0] - t.x) ** 2 + (p[1] - t.y) ** 2 < t.def.radius * t.def.radius) return;
		const f = Math.fround, px = p[0], py = r.ejectZ > 0 ? f(p[1] + f(r.ejectZ / Math.tan(60 * DEG))) : p[1];
		const cur = r.tower ? t.rot : (a.rot ?? t.rot), want = (Math.atan2(px - t.x, py - t.y) * 180) / Math.PI;
		const left = Math.abs(angleDiff(cur, want)), v = (a.yVel ||= [0]);
		const out = smoothDampAngle(cur, want, v, left / r.rate, Infinity, 1 / 60);
		if (!Number.isFinite(out)) return;
		const ang = ((((out + 180) % 360) + 360) % 360) - 180;
		if (r.tower) t.rot = ang;
		a.rot = ang;
	}
	// TargetPointer: the owner's pointer (till it moves, as TargetSelectedPoint)
	aimOf(t, range) { return this.pointer[t.owner >= 0 ? t.owner : 0] || this.pointOf(t, range); }
	setPointer(p, x, y) { this.pointer[p] = [Math.max(-WORLD_X, Math.min(WORLD_X, x)), Math.max(-WORLD_Y, Math.min(WORLD_Y, y))]; }
	// TargetSelectedPoint: the player's point (t.targetPoint); until one is set (Initialise):
	// a Mortar's is on the track 40 in from its start (Map.GetTrackStartPoint(40): the first
	// path with no entry router, from its spawn distance); startWithClosestTrackPoint, the
	// track point on the map closest to the tower; else where the tower aims (a Dartling
	// Gunner's pointer), the tower itself without one
	pointOf(t, range) {
		if (t.targetPoint) return t.targetPoint;
		const ps = t.def.attacks.find((a) => a.pointSet)?.pointSet;
		if (t.def.base === "MortarMonkey") {
			const p = this.paths.find((q) => !(q.hidden && !q.active) && q.entry < 0) || this.livePaths[0];
			if (p) { const o = [0, 0]; p.at(p.spawnDist + 40, o, 0); return (t.targetPoint = o); }
		}
		if (ps && !ps.closest) { const p = this.pointer[t.owner >= 0 ? t.owner : 0]; if (p) return (t.targetPoint = [p[0], p[1]]); }
		let best = -1, bd = Infinity, L = null;
		for (const p of this.livePaths) for (let k = 0; k < p.lut.length; k += 2) {
			const x = p.lut[k], y = p.lut[k + 1];
			if (Math.abs(x) > WORLD_X || Math.abs(y) > WORLD_Y) continue;
			const d = Math.hypot(x - t.x, y - t.y);
			if (d < bd) { bd = d; best = k; L = p.lut; }
		}
		t.targetPoint = L ? [L[best], L[best + 1]] : [t.x, t.y];
		return t.targetPoint;
	}
	// TargetSelectedPoint.SetTargetPosition: lockToInsideTowerRange takes only a point in range
	pointAllowed(t, x, y) {
		const a = t.def.attacks.find((q) => q.pointSet);
		return !a || !a.pointSet.inRange || Math.hypot(x - t.x, y - t.y) <= this.rangeOf(t, a.range);
	}
	// the track on the map inside a tower's range: points (x, y), and per path (x, y, distance);
	// the point closest to the tower
	trackInfo(t, range) {
		let c = this.trackCache.get(t.uid);
		if (!c) {
			const arr = [], paths = [];
			let bd = Infinity;
			c = { xy: null, paths, cx: 0, cy: 0 };
			for (const p of this.paths) {
				const L = p.lut, pts = [];
				if (!p.active) { paths.push(new Float32Array(0)); continue; }
				for (let k = 0; k < L.length; k += 4) {
					const x = L[k], y = L[k + 1], d = Math.hypot(x - t.x, y - t.y);
					if (Math.abs(x) <= WORLD_X && Math.abs(y) <= WORLD_Y && d <= range) {
						arr.push(x, y); pts.push(x, y, (k / 2) * LUT_STEP);
						if (d < bd) { bd = d; c.cx = x; c.cy = y; }
					}
				}
				paths.push(Float32Array.from(pts));
			}
			c.xy = Float32Array.from(arr);
			this.trackCache.set(t.uid, c);
		}
		return c;
	}
	// CloseTargetTrack: the closest point; SmartTargetTrack: on the first bloon's path, the first
	// point in range ahead of it; AutoTargetTrack: the first bloon in range, else as Smart.
	// Each jittered +-maxOffset/2 (ConvertToTargetWithRandomOffset); else a random point
	trackTarget(t, a, range, mode, out) {
		const c = this.trackInfo(t, range), B = this.bloons, off = a.def.trackOffset;
		if (!c.xy.length) return false;
		let ok = false;
		if (mode === "CloseTrack") { out[0] = c.cx; out[1] = c.cy; ok = true; }
		else {
			let first = -1, inRange = -1;
			for (let i = 0; i < B.n; i++) {
				if (!B.alive[i] || Math.abs(B.x[i]) > WORLD_X || Math.abs(B.y[i]) > WORLD_Y) continue;
				if (first < 0 || B.dist[i] > B.dist[first]) first = i;
				if (mode === "AutoTrack" && Math.hypot(B.x[i] - t.x, B.y[i] - t.y) <= range && (inRange < 0 || B.dist[i] > B.dist[inRange])) inRange = i;
			}
			if (inRange >= 0) { out[0] = B.x[inRange]; out[1] = B.y[inRange]; ok = true; }
			else if (first >= 0) {
				const pts = c.paths[B.path[first]], d0 = B.dist[first];
				let best = -1;
				for (let k = 0; k < pts.length; k += 3) if (pts[k + 2] >= d0 && (best < 0 || pts[k + 2] < pts[best + 2])) best = k;
				if (best >= 0) { out[0] = pts[best]; out[1] = pts[best + 1]; ok = true; }
			}
		}
		if (!ok) return this.trackPoint(t, range, out);
		if (off) { out[0] += this.rand() * off - off * 0.5; out[1] += this.rand() * off - off * 0.5; }
		return true;
	}
	// TargetTrack: a random point of the track (on the map) inside the range
	trackPoint(t, range, out) {
		const list = this.trackInfo(t, range).xy;
		if (!list.length) return false;
		const k = Math.floor(this.rand() * (list.length / 2)) * 2;
		out[0] = list[k]; out[1] = list[k + 1];
		return true;
	}
	// Weapon.Process: when the reload is done and there's a target, the
	// throw animation starts; the projectile leaves animationOffset frames on.
	// Air units' weapons fire from the plane / heli (FireFromAirUnit).
	processWeapon(t, a, w) {
		const now = this.tick, B = this.bloons, ad = a.def, wd = w.def;
		// rates that change as the game goes (lives)
		if (wd.dyn) w.rateFrames = this.weaponRate(t, w);
		// Spin.Process: the weapon's angle (kept under 360)
		if (wd.spin) { w.spinA = (w.spinA || 0) + wd.spin; if (w.spinA >= 360) w.spinA -= 360; }
		// BurstWeaponBehavior: the rest of the burst
		if (w.burstLeft > 0 && w.burstAt <= now) { w.burstLeft--; w.burstAt = now + wd.burst.frames; this.emitProjectile(t, a, w); }
		if (w.last + w.rateFrames > now) return this.pendingEmit(t, a, w);
		if (wd.perRound && (w.shots >= wd.perRound || !this.roundActive)) return this.pendingEmit(t, a, w);
		// FireWhenAlternateWeaponIsReady: only when the other weapon set it off
		if (wd.whenAlt && !w.trigger) return this.pendingEmit(t, a, w);
		// SubTowerFilter: the carrier has its planes
		const sm = wd.subMax || ad.subMax;
		if (sm && this.subCount(t, sm.ids) >= sm.max) return this.pendingEmit(t, a, w);
		// GreatWhiteLimitProjectile: not while the shark holds a bloon (or just let one go)
		if (wd.grabLimit && t.grabUntil > now) return this.pendingEmit(t, a, w);
		w.trigger = false;
		const o = (ad.air || wd.fromAir) && t.air ? t.air : t;
		const range = this.rangeOf(t, ad.range);
		// patterns and heli settings are how the air unit moves; its attacks take the first bloon
		let mode = ad.targets[t.target] || ad.targets[0];
		if (ad.patterns.length || ad.heli) mode = "First";
		// TargetIndependant: the gun's own target type
		if (mode === "Independent") mode = ad.independent || "First";
		// TargetMoab: the tower's target type
		if (ad.moabOnly) mode = this.moabMode(t);
		if (ad.grapple) mode = "Strong";
		const ax =ad.noOffsets || o !== t ? o.x : t.x + ad.offset[0], ay = ad.noOffsets || o !== t ? o.y : t.y + ad.offset[1];
		let fire = false, tid = 0, tx = 0, ty = 0;
		if (mode === "Point" || mode === "Pointer") {
			if (this.anyBloon()) { const pt = mode === "Pointer" ? this.aimOf(t, range) : this.pointOf(t, range); tx = pt[0]; ty = pt[1]; fire = true; }
		} else if (mode === "Track") {
			if (this.roundActive && this.trackPoint(t, range, Sim.xy)) { tx = Sim.xy[0]; ty = Sim.xy[1]; fire = true; }
		} else if (mode === "CloseTrack" || mode === "SmartTrack" || mode === "AutoTrack") {
			if (this.roundActive && this.trackTarget(t, a, range, mode, Sim.xy)) { tx = Sim.xy[0]; ty = Sim.xy[1]; fire = true; }
		} else if (mode === "Friendly") {
			const ft = this.roundActive ? this.friendTarget(t, ad, range) : null;
			if (ft) { w.friend = ft.uid; tx = ft.x; ty = ft.y; fire = true; }
		} else if (mode === "Random") {
			if (this.roundActive) {
				const rp = ad.randomPos, ang = this.rand() * 2 * Math.PI, d = rp.min + this.rand() * (Math.max(rp.min, rp.max) - rp.min);
				tx = Math.max(-WORLD_X + rp.border, Math.min(WORLD_X - rp.border, t.x + Math.sin(ang) * d)); ty = Math.max(-WORLD_Y + rp.border, Math.min(WORLD_Y - rp.border, t.y + Math.cos(ang) * d)); fire = true;
			}
		} else {
			const fv = wd.fov || ad.fov || ad.filter.fov;
			const b = fv ? this.findTarget(t, a, ax, ay, range, mode, (fv.fixed ? 0 : o.rot) + fv.offset, fv.fov / 2) : this.findTarget(t, a, ax, ay, range, mode);
			a.hasTarget = b >= 0;
			if (b >= 0) { tid = B.id[b]; tx = B.x[b]; ty = B.y[b]; fire = true; if (ad.independent) a.indPt = [tx, ty]; }
			else if (ad.trackFallback && this.roundActive && this.trackPoint(t, range, Sim.xy)) { tx = Sim.xy[0]; ty = Sim.xy[1]; fire = true; }
			else if ((ad.fireWithoutTarget || wd.withoutTarget) && (this.roundActive || wd.betweenRounds) && this.anyBloon()) { tx = o.x + Math.sin(o.rot * DEG) * range; ty = o.y + Math.cos(o.rot * DEG) * range; fire = true; }
		}
		if (!fire) return this.pendingEmit(t, a, w);
		if (w.animAt !== -1) this.emitProjectile(t, a, w);
		w.tid = tid; w.tx = tx; w.ty = ty;
		const r = ad.rotate;
		if (r && r.tower && !r.pointer && (tid || mode === "Point" || mode === "Pointer")) o.rot = (Math.atan2(w.tx - o.x, w.ty - o.y) * 180) / Math.PI + r.add;
		t.anim.push(wd.animation);
		w.animAt = now; w.last = now;
		w.shots++;
		if (wd.fireAlt >= 0 && a.weapons[wd.fireAlt]) a.weapons[wd.fireAlt].trigger = true;
		this.pendingEmit(t, a, w);
	}
	pendingEmit(t, a, w) {
		if (w.animAt > -1 && w.animAt + w.def.animOffset <= this.tick) {
			w.animAt = -1;
			this.emitProjectile(t, a, w);
			if (w.def.burst && w.def.burst.count > 1) { w.burstLeft = w.def.burst.count - 1; w.burstAt = this.tick + w.def.burst.frames; }
		}
	}
	// Weapon.SpawnDart -> the emission, from the eject point (turned with the
	// tower or its air unit), aimed at the target (or the point it was at)
	emitProjectile(t, a, w) {
		const B = this.bloons, wd = w.def, P = this.projectiles;
		const o = (a.def.air || wd.fromAir) && t.air ? t.air : t;
		// AlternateProjectile: every interval-th shot
		w.fired++;
		const alt = wd.alt && w.fired % wd.alt.interval === 0 ? wd.alt : null;
		const p = alt ? alt.projectile : wd.projectile, em = alt ? alt.emission : wd.emission;
		// a brewed tower's shot uses one of each brew's; a brew potion mutates its tower as it's thrown
		if (t.brews) this.useBrewShot(t);
		if (p.brew && w.friend) { const ft = this.towerByUid[w.friend]; if (ft) this.applyBrew(ft, p.brew); }
		// the target where it is now if it's still there, else where it was
		let tb = -1;
		if (w.tid) for (let i = 0; i < B.n; i++) if (B.id[i] === w.tid && B.alive[i]) { w.tx = B.x[i]; w.ty = B.y[i]; tb = i; break; }
		// RotateToTarget without rotateTower (the Sun Temple): the attack turns to the target, not the tower
		const rt = a.def.rotate, aRot = rt && rt.pointer && !rt.tower ? (a.rot ?? o.rot) : rt && !rt.tower && w.tid ? (Math.atan2(w.tx - o.x, w.ty - o.y) * 180) / Math.PI + rt.add : o.rot;
		const r = aRot * DEG, c = Math.cos(r), s = Math.sin(r), ex = wd.eject[0], ey = wd.eject[1];
		const x = o.x + ex * c + ey * s, y = o.y - ex * s + ey * c;
		let tx = w.tx, ty = w.ty;
		// RandomTargetSpread: the point moves by up to `spread`
		if (wd.spread > 0) { const ang = this.rand() * 2 * Math.PI, d = Math.sqrt(this.rand()) * wd.spread; tx += Math.sin(ang) * d; ty += Math.cos(ang) * d; }
		let aim = (Math.atan2(tx - x, ty - y) * 180) / Math.PI;
		if (wd.randomRotation) aim = this.rand() * 360;
		// CritMultiplier: every lower..upper shots the damage is crit.damage
		this.eCrit = 0;
		if (wd.crit && --w.crit <= 0) { w.crit = wd.crit.lower + Math.floor(this.rand() * (wd.crit.upper - wd.crit.lower + 1)); this.eCrit = wd.crit.damage - (p.damage ? p.damage.amount : 0); }
		const cr = wd.critRoll;
		if (cr) { const dd = tb >= 0 ? Math.hypot(B.x[tb] - t.x, B.y[tb] - t.y) : 0; if (this.rand() < cr.chance + roundEven(dd) * cr.perDist) this.eCrit = (p.damage ? p.damage.amount : 0) * (cr.mult - 1) + cr.add; }
		a.rot = aRot; // (the attack's display turns with it)
		this.eRot = aRot; this.eTRot = o.rot; this.eProjRot = aim; this.eBloonRot = tb >= 0 ? B.rot[tb] : aim;
		const n0 = P.n;
		this.emitWith(em, p, x, y, aim, t, w.tid, tx, ty, tb, w);
		// EjectEffect (shown)
		if (wd.fx && this.fxOut) this.fxOut.push(wd.fx, x, y, wd.fx.rotate ? aim : 0);
		// LineEffect (shown): where and when it last fired
		if (wd.line && this.fxOut) { w.lx = x; w.ly = y; w.lRot = aRot; w.lAt = this.tick; }
		const pl = wd.pierceLives;
		if (pl && this.lives > w.lifeBase) {
			const k = Math.min(this.lives - w.lifeBase, pl.cap) * pl.per;
			for (let q = n0; q < P.n; q++) {
				const v = P.pierce[q] * k + w.pfrac, add = Math.trunc(v);
				w.pfrac = v - add;
				P.pierce[q] += add;
				if (p.maxPierce > 0) P.pierce[q] = Math.min(P.pierce[q], p.maxPierce);
				P.p0[q] = P.pierce[q];
			}
		}
		// Spin.ProjectilesCreated: each turned by the weapon's angle (the game's angles run the
		// other way round)
		if (wd.spin && w.spinA) {
			const d = -w.spinA, rr = d * DEG, cc = Math.cos(rr), ss = Math.sin(rr);
			for (let q = n0; q < P.n; q++) { const vx = P.vx[q], vy = P.vy[q]; P.vx[q] = vx * cc + vy * ss; P.vy[q] = vy * cc - vx * ss; P.rot[q] += d; }
		}
		// Offset.ProjectilesCreated: each turned by a random amount
		const off = wd.offsetRand;
		if (off) for (let q = n0; q < P.n; q++) {
			const d = this.rand() * off.range - off.range * 0.5 + off.angle, rr = d * DEG, cc = Math.cos(rr), ss = Math.sin(rr), vx = P.vx[q], vy = P.vy[q];
			P.vx[q] = vx * cc + vy * ss; P.vy[q] = vy * cc - vx * ss; P.rot[q] += d;
		}
		this.eCrit = 0;
	}
	// Emission.Emit: the emission's projectiles from (x, y), aimed `aim` (degrees,
	// (sin, cos)); this.eRot the emitter's rotation (arcs); target (tid, tx, ty, bloon tb)
	emitWith(em, p, x, y, aim, t, tid, tx, ty, tb = -1, w = null) {
		const er = em.rot;
		let base = this.eRot, step = 0;
		// EmissionRotationOff…: the heading from the tower's, the parent projectile's, the bloon's
		if (er) switch (er.k) {
			case "tower": base = aim = this.eTRot + er.offset; break;
			case "proj": base = aim = this.eProjRot + er.start; step = er.step; break;
			case "bloon": base = aim = this.eBloonRot; break;
			case "zero": base = aim = 0; break;
		}
		switch (em.k) {
			case "arc": {
				if (er && er.k === "proj") {
					const b0 = er.centre ? this.eProjRot - ((em.count - 1) * step) / 2 : this.eProjRot + er.start;
					for (let i = 0; i < em.count; i++) this.spawn(p, x, y, b0 + i * step, t, tid, tx, ty);
					return;
				}
				const b0 = em.useProjectileRotation ? aim : base;
				for (let i = 0; i < em.count; i++) {
					let r = b0 - em.start + em.offset + i * em.slice;
					if (em.random) r += (this.rand() * 2 - 1) * em.random;
					this.spawn(p, x, y, r, t, tid, tx, ty);
				}
				return;
			}
			case "random":
				for (let i = 0; i < em.count; i++) {
					const r = aim + em.startOffset + (this.rand() - 0.5) * em.angle, ej = em.ejectRandom;
					const q = this.spawn(p, x + (ej ? (this.rand() * 2 - 1) * ej : 0), y + (ej ? (this.rand() * 2 - 1) * ej : 0), r, t, tid, tx, ty);
					if (em.speedMin !== 1 || em.speedMax !== 1) { const k = em.speedMin + this.rand() * (em.speedMax - em.speedMin), P = this.projectiles; P.vx[q] *= k; P.vy[q] *= k; }
				}
				return;
			case "offsets": {
				const r = this.eRot * DEG, c = Math.cos(r), s = Math.sin(r), M = em.markers, o = t && t.air && w && (w.def.fromAir) ? t.air : t;
				const shoot = (mk) => {
					const ox = o ? o.x + mk[0] * c + mk[1] * s : x, oy = o ? o.y - mk[0] * s + mk[1] * c : y;
					let rr = em.withTower && o ? this.eRot + mk[2] : (Math.atan2(tx - ox, ty - oy) * 180) / Math.PI;
					if (er) rr = aim + mk[2];
					if (em.cone) rr += (this.rand() * 2 - 1) * em.cone;
					this.spawn(p, ox, oy, rr, t, tid, tx, ty);
				};
				if (!M.length) { this.spawn(p, x, y, aim, t, tid, tx, ty); return; }
				if (em.spread && w) for (let i = 0; i < em.count; i++) shoot(M[w.marker++ % M.length]);
				else for (const mk of M) for (let i = 0; i < em.count; i++) shoot(mk);
				return;
			}
			case "parallel": {
				const r = aim * DEG, px = Math.cos(r), py = -Math.sin(r);
				for (let i = 0; i < em.count; i++) {
					const o = em.offsetStart + (em.count > 1 ? (i * em.spread) / (em.count - 1) : 0);
					this.spawn(p, x + px * o, y + py * o, aim, t, tid, tx, ty);
				}
				return;
			}
			case "towards": this.spawn(p, x, y, aim + em.offset, t, tid, tx, ty); return;
			// RandomTargetSpread: at a random point within spread of the target
			case "spread": {
				const ang = this.rand() * 2 * Math.PI, d = Math.sqrt(this.rand()) * em.spread, px = tx + Math.sin(ang) * d, py = ty + Math.cos(ang) * d;
				this.spawn(p, x, y, er ? aim : (Math.atan2(px - x, py - y) * 180) / Math.PI, t, 0, px, py);
				return;
			}
			// InstantDamageEmission: at the target, hitting it there and then
			case "instant": {
				const q = this.spawn(p, tb >= 0 ? this.bloons.x[tb] : tx, tb >= 0 ? this.bloons.y[tb] : ty, aim, t, tid, tx, ty);
				if (tb >= 0 && this.bloons.alive[tb]) this.collide(q, p, tb, this.model.bloons[this.bloons.type[tb]]);
				return;
			}
			case "atTower": this.spawn(p, t ? t.x : x, t ? t.y : y, aim, t, tid, tx, ty); return;
			case "line": this.emitLine(em, p, x, y, t, tid, tx, ty, w); return;
			// SendToBank.Emit: (bonusMultiplier + 1) x maximum into the tower's bank, no banana
			case "bank": if (t && p.cash) this.deposit(t, (1 + this.cashBonus(t, p.cash)) * p.cash.max * t.buffs.cash); return;
			default: this.spawn(p, x, y, aim, t, tid, tx, ty);
		}
	}
	// LineProjectileEmission.Emit: the projectile at the line's start, colliding at once with the
	// bloons on the line (CollisionGrid.GetInLine: within its radius, nearest first), then the
	// end projectile at the far end (with what pierce is left, if it shares)
	emitLine(em, p, x, y, t, tid, tx, ty, w) {
		const P = this.projectiles, B = this.bloons, bl = this.model.bloons;
		let sx = em.towerPos && t ? t.x : x, sy = em.towerPos && t ? t.y : y;
		let ang = em.towerRot && t ? (t.air ? t.air.rot : t.rot) : (Math.atan2(tx - sx, ty - sy) * 180) / Math.PI, len = 400;
		if (em.toTarget) {
			len = Math.hypot(tx - sx, ty - sy);
			// Process: the length moves lengthPerFrame a frame toward the last target's distance
			if (em.perFrame > 0 && w) {
				const step = (this.tick - w.lineAt) * em.perFrame, cur = w.lineLen < w.lineTo ? Math.min(w.lineTo, w.lineLen + step) : Math.max(w.lineTo, w.lineLen - step);
				w.lineTo = len; w.lineAt = this.tick; w.lineLen = cur; len = cur;
			}
		}
		if (em.fromTarget) { sx = tx; sy = ty; len = em.fromTarget; }
		const r = ang * DEG, ux = Math.sin(r), uy = Math.cos(r), q = this.spawn(p, sx, sy, ang, t, tid, tx, ty);
		// the bloons on the segment, by distance along it (insertion sort into scratch columns)
		const I = (this.lineI ||= new Int32Array(256)), D = (this.lineD ||= new Float32Array(256)), pr = P.rad[q];
		let n = 0;
		for (let i = 0; i < B.n && n < I.length; i++) {
			if (!B.alive[i]) continue;
			const m = bl[B.type[i]], dx = B.x[i] - sx, dy = B.y[i] - sy, along = dx * ux + dy * uy, rr = pr + m.radius;
			if (along < -rr || along > len + rr) continue;
			const off = dx * uy - dy * ux;
			if (off > rr || off < -rr) continue;
			let k = n++;
			while (k > 0 && D[k - 1] > along) { D[k] = D[k - 1]; I[k] = I[k - 1]; k--; }
			D[k] = along; I[k] = i;
		}
		for (let k = 0; k < n && P.alive[q]; k++) { const b = I[k]; if (B.alive[b]) this.collide(q, p, b, bl[B.type[b]]); }
		const end = em.atEnd;
		if (end && (!em.shares || P.alive[q])) {
			const ex = sx + ux * len, ey = sy + uy * len, n0 = P.n, left = P.alive[q] ? P.pierce[q] : 0;
			this.emitWith(end.emission, end.projectile, ex, ey, ang, t, tid, ex, ey, -1, null);
			if (em.shares) for (let k = n0; k < P.n; k++) { P.pierce[k] = Math.min(P.pierce[k], left); P.p0[k] = P.pierce[k]; }
		}
	}
	// BrewTargetting.GetTarget (TowerManager.GetClosestTowerInRange): the closest tower in range
	// not on the ignore list (with a weapon if it must) not under this brew, a better one, or its blocker
	friendTarget(t, ad, range) {
		const fr = ad.friendly, br = ad.weapons[0] ? ad.weapons[0].projectile.brew : null, now = this.tick;
		let best = null, bd = range * range;
		for (const o of this.towers) {
			if (o === t || fr.ignore.includes(o.def.base) || (fr.weapon && !o.def.attacks.length)) continue;
			const dx = o.x - t.x, dy = o.y - t.y, d = dx * dx + dy * dy;
			if (d > bd) continue;
			if (br && o.brews && !this.brewTakes(o, br, fr)) continue;
			if (br && br.block && o.brewBlock > now) continue;
			best = o; bd = d;
		}
		return best;
	}
	// may the brew go on o? not if o has it, or (ignoreMutationsByOrder) one as good; a lasting acid beats a counted one
	brewTakes(o, br, fr) {
		const r = this.brewRank(br.id, br, fr);
		for (const e of o.brews) if (e.k === br.k && (e.id === br.id || this.brewRank(e.id, e.def, fr) >= r)) return false;
		return true;
	}
	brewRank(id, b, fr) { return fr.order ? fr.order.indexOf(id) : b.shots >= 1e6 ? 1 : 0; }
	applyBrew(o, br) {
		const L = (o.brews ||= []);
		for (let i = L.length - 1; i >= 0; i--) if (L[i].k === br.k && (L[i].id === br.id || br.removes.includes(L[i].id))) L.splice(i, 1);
		L.push({ k: br.k, id: br.id, shots: br.shots, until: br.frames > 0 ? this.tick + br.frames : -1, def: br });
		if (br.block) o.brewBlock = this.tick + br.block;
		this.buffsDirty = true;
	}
	// AcidicMixtureCheck / BerserkerBrewCheck.Use: each emission uses one shot of each brew
	useBrewShot(t) {
		const L = t.brews;
		for (let i = L.length - 1; i >= 0; i--) if (--L[i].shots <= 0) { L.splice(i, 1); this.buffsDirty = true; }
	}
	// a set of DamageModifierForTag adds (the acid) on bloon type m
	tagAdd(mods, m) {
		let v = 0;
		for (const x of mods) {
			let hit = x.all;
			for (const tag of x.tags) { const on = m.tags.includes(tag); if (x.all && !on) { hit = false; break; } if (!x.all && on) { hit = true; break; } }
			if (hit) v += x.add;
		}
		return v;
	}
	// one projectile heading rot (degrees, (sin, cos)) from (x, y): Emission.BaseEmit
	spawn(p, x, y, rot, t = null, tid = 0, tx = x, ty = y) {
		// ProjectileSpeedSupport: TravelStrait speed + speed x multiplier (the lifespan stays)
		const r = rot * DEG, sp = p.travel ? p.travel.speed * (t ? t.buffs.projSpeed : 1) : 0, P = this.projectiles;
		const q = P.add(p.abs, x, y, Math.sin(r) * sp, Math.cos(r) * sp, rot, t ? (p.pierce + t.buffs.pierce + (t.buffs.paraPierce ? Math.trunc(p.pierce * t.buffs.paraPierce) : 0)) * t.buffs.pierceMult : p.pierce, p.life);
		P.tid[q] = tid; P.tx[q] = tx; P.ty[q] = ty;
		P.own[q] = t ? t.uid : this.spawnOwner;
		// SubCommander: damage x dmgScale (as a bonus on top of the projectile's own)
		P.dmg[q] = (t ? t.buffs.damage + (t.buffs.dmgScale !== 1 && p.damage ? p.damage.amount * (t.buffs.dmgScale - 1) : 0) : 0) + this.eCrit;
		if (this.eCrit > 0) P.fl[q] |= 8; // (a crit: its ShowTextOnHit shows)
		// LinkProjectileRadiusToTowerRange: the radius follows the tower's range
		P.rad[q] = p.link && t ? this.rangeOf(t, t.def.range) + p.link.offset : p.radius;
		if (p.instant && !p.arrive) { P.x[q] = P.px[q] = tx; P.y[q] = P.py[q] = ty; }
		P.rnd[q] = p.lifeRounds;
		if (p.ageRandom) P.life[q] = Math.min(P.life[q], Math.round(p.ageRandom.min + this.rand() * (p.ageRandom.max - p.ageRandom.min)));
		P.p0[q] = P.pierce[q];
		// RandomRangeTravelStrait: a random range at its speed
		if (p.rangeLife && sp > 0) P.life[q] = Math.round((p.rangeLife.min + this.rand() * (p.rangeLife.max - p.rangeLife.min)) / sp);
		// ArriveAtTarget: timeToTake, or at altSpeed when that's 0
		const ar = p.arrive;
		if (ar) P.arr[q] = ar.frames > 0 ? ar.frames : ar.altSpeed > 0 ? Math.max(1, Math.round(Math.hypot(tx - x, ty - y) / ar.altSpeed)) : 1;
		// CashModel (a banana, a crate): collected at once (auto-collect); Cash.RollAmount:
		// (bonusMultiplier + 1) x min..max, x the tower's income buffs
		if (p.cash) {
			const tw = this.towerByUid[P.own[q]], c = p.cash, k = (1 + this.cashBonus(tw, c)) * (tw ? tw.buffs.cash : 1);
			const v = this.earnFor(tw, (c.min === c.max ? c.max * k : (c.min + this.rand() * (c.max - c.min)) * k) * this.rules.cashMult);
			if (tw) tw.cashEarned += v;
			if (this.onEvent) this.onEvent("cash", v, P.own[q]);
			P.life[q] = Math.min(P.life[q], (ar ? P.arr[q] : 0) + 30);
			// (its CashUp text, the amount, where it lands and as it goes: textOut [effect, x, y, amount, tick])
			if (p.textFx && this.textOut) this.textOut.push(p.textFx, ar ? tx : x, ar ? ty : y, "+$" + Math.floor(v), this.tick + P.life[q]);
		}
		return q;
	}
	// a popped bloon's EmitOnPop / EmitOnDestroy: its projectiles from where it is, the tower's
	// (with its buffs), not hitting what came of that bloon
	popEmit(i) {
		const B = this.bloons, P = this.projectiles, sub = this.popSubs[B.eopP[i]], own = B.eopOwn[i], t = this.towerByUid[own] || null, n0 = P.n, x = B.x[i], y = B.y[i];
		this.spawnOwner = own;
		this.eRot = this.eTRot = this.eProjRot = this.eBloonRot = B.rot[i];
		this.emitWith(sub.emission, sub.projectile, x, y, B.rot[i], null, 0, x, y, -1, null);
		for (let k = n0; k < P.n; k++) {
			P.own[k] = own;
			P.hit(k, B.id[i]);
			if (t) { P.dmg[k] += t.buffs.damage; P.pierce[k] += t.buffs.pierce + (t.buffs.paraPierce ? Math.trunc(sub.projectile.pierce * t.buffs.paraPierce) : 0); P.p0[k] = P.pierce[k]; }
		}
		this.spawnOwner = -1;
	}
	// a sub-projectile (on contact, on expire, on exhaust…) from projectile q at (x, y)
	subEmit(sub, q, x, y, passOn, b = -1) {
		const P = this.projectiles, t = this.towerByUid[P.own[q]] || null, n0 = P.n;
		this.spawnOwner = P.own[q];
		this.eRot = sub.useRotation ? P.rot[q] : 0; this.eTRot = t ? (t.air ? t.air.rot : t.rot) : P.rot[q]; this.eProjRot = P.rot[q];
		this.eBloonRot = b >= 0 ? this.bloons.rot[b] : P.rot[q];
		this.emitWith(sub.emission, sub.projectile, x, y, P.rot[q], null, P.tid[q], P.tx[q], P.ty[q], -1, null);
		for (let k = n0; k < P.n; k++) {
			P.own[k] = P.own[q];
			if (t) { P.dmg[k] += t.buffs.damage + (t.buffs.dmgScale !== 1 && sub.projectile.damage ? sub.projectile.damage.amount * (t.buffs.dmgScale - 1) : 0); P.pierce[k] += t.buffs.pierce + (t.buffs.paraPierce ? Math.trunc(sub.projectile.pierce * t.buffs.paraPierce) : 0); P.p0[k] = P.pierce[k]; if (t.buffs.projSpeed !== 1) { P.vx[k] *= t.buffs.projSpeed; P.vy[k] *= t.buffs.projSpeed; } if (sub.projectile.link) P.rad[k] = this.rangeOf(t, t.def.range) + sub.projectile.link.offset; }
			if (passOn) { for (let j = 0, n = Math.min(P.hitN[q], HITS); j < n; j++) P.hit(k, P.hits[q * HITS + j]); for (const id of P.more.get(q) || []) P.hit(k, id); }
		}
		this.spawnOwner = -1;
	}

	// ---- projectiles ----
	// moves, ages, then hits what it overlaps until its pierce is used up
	// (ones made during this pass, like a bomb's explosion, start next tick)
	processProjectiles() {
		const P = this.projectiles, B = this.bloons, bl = this.model.bloons, G = this.grid, defs = this.projDefs, xy = Sim.xy;
		for (let p = 0, n = P.n; p < n; p++) {
			if (!P.alive[p]) continue;
			const d = defs[P.def[p]];
			P.px[p] = P.x[p]; P.py[p] = P.y[p];
			// TravelStrait / Age: expired once its age reaches its lifespan (useRoundTime: ages only in rounds)
			if (P.age[p] >= P.life[p]) { this.expire(p, d); continue; }
			if (!d.roundTime || this.roundActive) P.age[p]++;
			const age = P.age[p];
			// CreateProjectileOnExhaustFraction by time: once durationfraction of its life is gone
			if (d.onExhaust.length && !(P.fl[p] & 1) && P.life[p] < 0x7fffffff) for (const ex of d.onExhaust) if (ex.duration > 0 && ex.duration < 1 && age >= P.life[p] * ex.duration) { P.fl[p] |= 1; this.subEmit(ex, p, P.x[p], P.y[p], ex.passOn); }
			if (d.clear && age % d.clear === 0) P.clearHits(p);
			if (d.refresh && age % d.refresh === 0) P.pierce[p] = P.p0[p];
			if (d.interval && age % d.interval.frames === 0) this.subEmit(d.interval, p, P.x[p], P.y[p], false);
			if (d.lightning) { this.lightning(p, d); continue; }
			if (!this.move(p, d, xy)) continue;
			P.rot[p] += d.spin;
			// MapBorderRebound: off the map's edges
			if (d.rebound) {
				let hit = false;
				if (Math.abs(P.x[p]) > WORLD_X) { P.vx[p] = -P.vx[p]; P.x[p] = Math.sign(P.x[p]) * WORLD_X; hit = true; }
				if (Math.abs(P.y[p]) > WORLD_Y) { P.vy[p] = -P.vy[p]; P.y[p] = Math.sign(P.y[p]) * WORLD_Y; hit = true; }
				if (hit) { P.rot[p] = (Math.atan2(P.vx[p], P.vy[p]) * 180) / Math.PI; if (d.rebound.clear) P.clearHits(p); }
			}
			// canCollideWithBloons off, FilterAll: it hits nothing (a mortar shell in the air)
			if (d.noCollide || d.filter.none) continue;
			// ArriveAtTarget with filterCollisionWhileMoving: no hits until it gets there
			if (d.arrive && d.arrive.noCollideMoving && !(P.fl[p] & 2)) continue;
			const x = P.x[p], y = P.y[p], pr = P.rad[p];
			// small bloons: the grid cells the projectile can touch
			const q = pr + SMALL, c0 = Grid.cx(x - q), c1 = Grid.cx(x + q), r0 = Grid.cy(y - q), r1 = Grid.cy(y + q);
			for (let cy = r0; cy <= r1 && P.alive[p]; cy++) {
				for (let cx = c0; cx <= c1 && P.alive[p]; cx++) {
					const cell = cy * GW + cx;
					for (let k = G.start[cell], e = G.start[cell + 1]; k < e; k++) {
						const b = G.items[k];
						if (!B.alive[b]) continue;
						const m = bl[B.type[b]], dx = B.x[b] - x, dy = B.y[b] - y, rr = pr + m.radius;
						if (dx * dx + dy * dy > rr * rr) continue;
						if (this.collide(p, d, b, m) && !P.alive[p]) break;
					}
				}
			}
			// big bloons: their collision circles, turned with them
			for (let k = 0; k < G.nBig && P.alive[p]; k++) {
				const b = G.big[k];
				if (!B.alive[b]) continue;
				const m = bl[B.type[b]];
				if (!this.overlapsBig(B, b, m, x, y, pr)) continue;
				this.collide(p, d, b, m);
			}
		}
	}
	// CollectCashZone.Process (each collecting tower, each frame): a pickup of the tower's player,
	// pickup.delay frames old (minEmitWaitTimeFrames for a zone that waits), camo pickups only to
	// camo zones, in its attract range (the tower's range with useTowerRange): collected within
	// collectRange, else its FollowPath / ArriveAtTarget stop and it moves lerpMultiplier of the
	// way to the tower. 1: collected, 2: pulled, 0: not
	pickupPull(p, d) {
		const P = this.projectiles, now = P.age[p];
		if (this.czTick !== this.tick) { this.czTick = this.tick; this.cz = this.towers.filter((t) => t.def.extra.collect && !t.sold); }
		if (!this.cz.length) return 0;
		const own = this.towerByUid[P.own[p]], pl = own ? own.owner : -1;
		for (const t of this.cz) {
			if (own && t.owner !== pl) continue;
			for (const z of t.def.extra.collect) {
				if (z.camo !== d.pickup.camo || now < Math.max(d.pickup.delay, z.wait)) continue;
				const dx = t.x - P.x[p], dy = t.y - P.y[p], dist = Math.hypot(dx, dy);
				if (dist < z.collect) { P.kill(p); return 1; }
				if (dist >= (z.towerRange ? this.rangeOf(t, t.def.range) : z.attract)) continue;
				P.fl[p] |= 2 | 32;
				P.x[p] += dx * z.lerp; P.y[p] += dy * z.lerp;
				P.life[p] = Math.max(P.life[p], now + 2);
				return 2;
			}
		}
		return 0;
	}
	// a projectile's move this tick; false if it ended
	move(p, d, xy) {
		const P = this.projectiles, B = this.bloons;
		if (d.pickup && d.cash) { const k = this.pickupPull(p, d); if (k === 1) return false; if (k === 2) return true; }
		const fp = d.follow;
		if (fp) {
			// FollowPath.ProcessFrame
			const dist = (P.dist[p] += fp.speed);
			if (dist > fp.path.length) { if (fp.destroyAtEnd) { this.expire(p, d); return false; } }
			else {
				fp.path.at(dist, xy, 0);
				// Vector2.Rotate(v, ej): (sin, cos) headings, clockwise
				const r = P.ej[p] * DEG, c = Math.cos(r), s = Math.sin(r);
				P.x[p] = P.sx[p] + xy[0] * c + xy[1] * s; P.y[p] = P.sy[p] + xy[1] * c - xy[0] * s;
			}
			return true;
		}
		const ar = d.arrive;
		if (ar && !(P.fl[p] & 2)) {
			// ArriveAtTarget: the curve's distance fraction (time fraction in, 60 samples)
			const f = Math.min(1, P.age[p] / P.arr[p]);
			let k = f;
			if (ar.curve) { const s = f * (ar.curve.length - 1), i = Math.min(ar.curve.length - 2, s | 0), u = s - i; k = ar.curve[i] + (ar.curve[i + 1] - ar.curve[i]) * u; }
			P.x[p] = P.sx[p] + (P.tx[p] - P.sx[p]) * k; P.y[p] = P.sy[p] + (P.ty[p] - P.sy[p]) * k;
			if (f >= 1) {
				P.fl[p] |= 2;
				if (ar.expire) { this.expire(p, d); return false; }
			}
			return true;
		}
		if (d.instant && !d.instant.dontFollow && P.tid[p]) {
			// InstantModel: stays on its target
			let i = 0;
			while (i < B.n && B.id[i] !== P.tid[p]) i++;
			if (i < B.n && B.alive[i]) { P.x[p] = B.x[i]; P.y[p] = B.y[i]; }
			// destroyIfInvalid: gone with its target
			else if (d.instant.destroyIfInvalid) { this.expire(p, d); return false; }
			return true;
		}
		// TravelTowardsEmitTower (bit 64: on): to its emit point at speed, gone there
		const tt = d.toTower;
		if (tt && (P.fl[p] & 64 || !tt.delayed)) {
			const dx = P.sx[p] - P.x[p], dy = P.sy[p] - P.y[p], dd = Math.hypot(dx, dy);
			if (dd <= tt.speed || P.age[p] - P.arr[p] >= tt.frames) { this.expire(p, d); return false; }
			P.x[p] += (dx / dd) * tt.speed; P.y[p] += (dy / dd) * tt.speed;
			return true;
		}
		const ln = d.linear;
		if (ln) {
			// LinearTravel.Process: at its target (less the target's radius) at speed, else onto it
			let i = P.tid[p] ? this.indexOfBloon(P.tid[p]) : -1;
			if (i >= 0 && !B.alive[i]) i = -1;
			if (i < 0) { if (ln.keep) { P.x[p] += P.vx[p]; P.y[p] += P.vy[p]; return true; } this.expire(p, d); return false; }
			const m = this.model.bloons[B.type[i]], dx = B.x[i] - P.x[p], dy = B.y[i] - P.y[p], d2 = dx * dx + dy * dy;
			if (ln.speed * ln.speed < d2 - m.radius * m.radius) {
				const dd = Math.sqrt(d2);
				P.vx[p] = (dx / dd) * ln.speed; P.vy[p] = (dy / dd) * ln.speed; P.rot[p] = (Math.atan2(dx, dy) * 180) / Math.PI;
				P.x[p] += P.vx[p]; P.y[p] += P.vy[p];
			} else {
				P.x[p] = B.x[i]; P.y[p] = B.y[i];
				// forceCollisionOnSnap: hits it the first time it gets there
				if (ln.snap && !(P.fl[p] & 128)) { P.fl[p] |= 128; this.collide(p, d, i, m); }
				// (then the hook comes back: TravelTowardsEmitTower activated, from now: arr)
				if (tt && P.alive[p]) { P.fl[p] |= 64; P.arr[p] = P.age[p]; }
			}
			return true;
		}
		const tr = d.track, ac = d.accel;
		// Accelerate: faster (or slower) each frame
		if (ac) {
			const sp = Math.hypot(P.vx[p], P.vy[p]), ns = ac.decel ? Math.max(0, sp - ac.acc) : Math.min(ac.max, sp + ac.acc);
			if (sp > 0) { P.vx[p] *= ns / sp; P.vy[p] *= ns / sp; }
		}
		const sd = d.slowdown;
		if (sd) {
			const sp = Math.hypot(P.vx[p], P.vy[p]), ns = Math.max(sd.min, sp - sd.dec);
			if (sp > 0) { P.vx[p] *= ns / sp; P.vy[p] *= ns / sp; }
			P.dist[p] += ns;
			if (P.dist[p] >= sd.max) { this.expire(p, d); return false; }
		}
		if (tr) this.steer(p, d, tr);
		// TravelCurvy.Process (not while it tracks a target): from its first heading (ej) it turns
		// one way till it would pass maxTurnAngle, then back to the other side and again (the game
		// counts angles the other way round: its "down" is this "up"); bit 16: the way back
		const cv = d.curvy;
		if (cv && !tr && P.age[p] < cv.frames) {
			const lo = P.ej[p] - cv.max, hi = P.ej[p] + cv.max, r = P.rot[p];
			let nr;
			if (!(P.fl[p] & 16)) { if (r + cv.step > hi) { P.fl[p] |= 16; nr = r; } else nr = r + cv.step; }
			else if (r - cv.step < lo) { P.fl[p] &= ~16; nr = lo - (r - lo); }
			else nr = r - cv.step;
			const sp = Math.hypot(P.vx[p], P.vy[p]);
			P.rot[p] = nr; P.vx[p] = Math.sin(nr * DEG) * sp; P.vy[p] = Math.cos(nr * DEG) * sp;
		}
		P.x[p] += P.vx[p]; P.y[p] += P.vy[p];
		return true;
	}
	// Lightning: every delay frames, to the next bloons in reach (the first it goes to and hits,
	// a copy of it to each of the others), sharing what it has hit; gone when there's none
	lightning(p, d) {
		const P = this.projectiles, B = this.bloons, bl = this.model.bloons, L = this.lineage, lt = d.lightning, T = this.lt ||= new Int32Array(64);
		if (--P.arr[p] > 0) return;
		const x = P.x[p], y = P.y[p], r2 = lt.range * lt.range, owner = this.towerByUid[P.own[p]], seeCamo = owner ? owner.buffs.camo : false;
		let n = 0;
		for (let i = 0; i < B.n; i++) {
			if (!B.alive[i]) continue;
			const m = bl[B.type[i]], dx = B.x[i] - x, dy = B.y[i] - y;
			if (dx * dx + dy * dy > r2 || Math.abs(B.x[i]) > WORLD_X || Math.abs(B.y[i]) > WORLD_Y) continue;
			if (!this.passes(d.filter, i, m, seeCamo, owner ? owner.buffs.mut : null)) continue;
			let hit = false;
			for (let k = B.lin[i]; k >= 0 && !hit; k = L.parent[k]) hit = P.has(p, L.id[k]);
			if (hit) continue;
			// the first (or last) along the track first
			let j = Math.min(n, lt.splits);
			while (j > 0 && (lt.last ? B.dist[T[j - 1]] > B.dist[i] : B.dist[T[j - 1]] < B.dist[i])) { if (j < lt.splits) T[j] = T[j - 1]; j--; }
			if (j < lt.splits) { T[j] = i; if (n < lt.splits) n++; }
		}
		if (n === 0) { this.expire(p, d); return; }
		// the copies first (they share what it has hit so far), then it goes to the first
		for (let k = 1; k < n && P.alive[p]; k++) {
			const b = T[k], q = P.add(P.def[p], B.x[b], B.y[b], 0, 0, P.rot[p], P.pierce[p], P.life[p] - P.age[p]);
			P.own[q] = P.own[p]; P.dmg[q] = P.dmg[p]; P.rad[q] = P.rad[p]; P.rnd[q] = P.rnd[p]; P.p0[q] = P.p0[p];
			for (let j = 0, c = Math.min(P.hitN[p], HITS); j < c; j++) P.hit(q, P.hits[p * HITS + j]);
			for (const id of P.more.get(p) || []) P.hit(q, id);
			P.arr[q] = lt.delay;
			this.collide(q, d, b, bl[B.type[b]]);
		}
		const b = T[0];
		P.x[p] = B.x[b]; P.y[p] = B.y[b];
		P.arr[p] = lt.delay;
		this.collide(p, d, b, bl[B.type[b]]);
	}
	// TrackTarget: turns its heading towards the target bloon by up to turnRate a frame
	// (a new target, the closest, when the old one is gone)
	steer(p, d, tr) {
		const P = this.projectiles, B = this.bloons, bl = this.model.bloons;
		let b = -1;
		if (P.tid[p]) for (let i = 0; i < B.n; i++) if (B.id[i] === P.tid[p]) { if (B.alive[i]) b = i; break; }
		if ((b < 0 && tr.trackNew) || tr.constant) {
			let bd = tr.distance * tr.distance;
			b = -1;
			for (let i = 0; i < B.n; i++) {
				if (!B.alive[i]) continue;
				const m = bl[B.type[i]];
				if (this.isCamo(i, m) && !d.camo) continue;
				if (P.has(p, B.id[i])) continue;
				const dx = B.x[i] - P.x[p], dy = B.y[i] - P.y[p], d2 = dx * dx + dy * dy;
				if (d2 < bd && Math.abs(B.x[i]) <= WORLD_X && Math.abs(B.y[i]) <= WORLD_Y) { bd = d2; b = i; }
			}
			P.tid[p] = b >= 0 ? B.id[b] : 0;
		}
		if (b < 0) return;
		const want = (Math.atan2(B.x[b] - P.x[p], B.y[b] - P.y[p]) * 180) / Math.PI;
		const ac = d.accel, tmax = ac ? Math.min(ac.maxTurn, tr.turn + ac.turn * P.age[p]) : tr.turn;
		const diff = angleDiff(P.rot[p] - d.spin * 0, want), turn = Math.max(-tmax, Math.min(tmax, diff));
		const nr = P.rot[p] + turn, sp = Math.hypot(P.vx[p], P.vy[p]);
		P.rot[p] = nr; P.vx[p] = Math.sin(nr * DEG) * sp; P.vy[p] = Math.cos(nr * DEG) * sp;
	}
	// the projectile's end: CreateProjectileOnExpire, and CreateProjectileOnExhaustFraction
	// if it hasn't gone off (an exhausted projectile is one that ends)
	expire(p, d) {
		const P = this.projectiles;
		if (!P.alive[p]) return;
		if (d.createTower) this.addSubTower(d.createTower.def, d.createTower.atTarget ? P.tx[p] : P.x[p], d.createTower.atTarget ? P.ty[p] : P.y[p], this.towerByUid[P.own[p]]);
		if (d.fx && this.fxOut) { const e = d.fx.expire || d.fx.exhaust; if (e) this.fxOut.push(e, P.x[p], P.y[p], e.rotate ? P.rot[p] : 0); }
		for (const ex of d.onExpire) this.subEmit(ex, p, P.x[p], P.y[p], false);
		if (!(P.fl[p] & 1) && d.onExhaust.length) { P.fl[p] |= 1; for (const ex of d.onExhaust) this.subEmit(ex, p, P.x[p], P.y[p], ex.passOn); }
		P.kill(p);
	}
	overlapsBig(B, b, m, x, y, pr) {
		const bx = B.x[b], by = B.y[b];
		if (!m.circles) { const dx = bx - x, dy = by - y, rr = pr + m.radius; return dx * dx + dy * dy <= rr * rr; }
		const r = B.rot[b] * DEG, c = Math.cos(r), s = Math.sin(r);
		for (const [ox, oy, cr] of m.circles) {
			const dx = bx + ox * c + oy * s - x, dy = by - ox * s + oy * c - y, rr = pr + cr;
			if (dx * dx + dy * dy <= rr * rr) return true;
		}
		return false;
	}
	// Projectile.CollideBloon: filters, lineage, then its on-hit behaviours in
	// order (damage, a projectile on contact, effects…), then a pierce; true if it hit
	collide(p, d, b, m) {
		const P = this.projectiles, B = this.bloons, L = this.lineage;
		const owner = this.towerByUid[P.own[p]];
		if (!this.passes(d.filter, b, m, owner ? owner.buffs.camo : false, owner ? owner.buffs.mut : null)) return false;
		if (d.filter.onlyTarget && P.tid[p] && B.id[b] !== P.tid[p]) return false;
		// CollideOnlyWithTarget: its target; once that's gone, the first it meets (if it may)
		if (d.onlyTarget && B.id[b] !== P.tid[p]) {
			if (!d.onlyTarget.first || (P.tid[p] && this.indexOfBloon(P.tid[p]) >= 0)) return false;
			P.tid[p] = B.id[b];
		}
		for (let n = B.lin[b]; n >= 0; n = L.parent[n]) if (P.has(p, L.id[n])) return false;
		// CollideExtraPierceReduction: not enough pierce left for this bloon
		let extra = 0;
		if (d.extraPierce) for (const x of d.extraPierce) if (!x.tag || m.tags.includes(x.tag)) { if (x.destroy && P.pierce[p] < 1 + x.amount) { P.kill(p); return true; } extra += x.amount; }
		P.hit(p, B.id[b]);
		if (d.fx?.hit && this.fxOut) this.fxOut.push(d.fx.hit, P.x[p], P.y[p], 0);
		// a crit's text where it first hits
		if (P.fl[p] & 8 && d.hitText) { P.fl[p] &= ~8; this.text(d.hitText, P.x[p], P.y[p], null); }
		this.popOwner = P.own[p];
		const healthBefore = B.health[b], typeBefore = B.type[b], idBefore = B.id[b];
		let damaged = false;
		for (const h of d.onHit) {
			switch (h.k) {
				case "damage": {
					const dm = d.damage;
					let amt = d.modifiers || d.stateMods || d.cashMods ? this.modified(d, m, b) : dm.max > 0 ? Math.min(dm.amount, dm.max) : dm.amount;
					amt += P.dmg[p];
					if (owner && owner.buffs.empireTag && (m.isMoab || m.tags.includes("Ceramic"))) amt += owner.buffs.empireTag;
					// Acidic Mixture Dip: + vs Ceramic, Moabs, fortified Lead
					if (owner && owner.buffs.acid) amt += this.tagAdd(owner.buffs.acid, m);
					// (Geraldo's pickles vs Fortified, his potion vs Camo)
					if (owner && owner.buffs.itemTag) amt += this.tagAdd(owner.buffs.itemTag, m);
					if (owner && owner.buffs.camoAdd && this.isCamo(b, m)) amt += owner.buffs.camoAdd;
					if (d.wrath) amt += this.wrathAdd(d.wrath);
					const res = this.damage(b, amt, dm.distribute, owner && owner.buffs.immuneOff ? 0 : dm.immune);
					// a bloon the damage can't touch (lead vs sharp) stops the projectile
					if (res === BLOCKED && !dm.keepOnImmune) { P.kill(p); this.popOwner = -1; return true; }
					if (res === HIT) {
						damaged = true;
						if (owner) owner.damage += amt;
						if (d.emitOnDamage) this.subEmit(d.emitOnDamage, p, P.x[p], P.y[p], false);
					}
					break;
				}
				case "contact": {
					if (h.chance < 1 && this.rand() >= h.chance) break;
					// CreateProjectileOnContact.Collide: at the bloon (unless it's gone)
					const at = h.atBloon && B.alive[b], x = at ? B.x[b] : P.x[p], y = at ? B.y[b] : P.y[p];
					this.subEmit(h, p, x, y, h.passOn, at ? b : -1);
					break;
				}
				default: this.effect(h, b, p, damaged || B.health[b] !== healthBefore || B.type[b] !== typeBefore || B.id[b] !== idBefore);
			}
		}
		this.popOwner = -1;
		// pierce is a float: spent below 1 unless the model ignores it
		P.pierce[p] -= 1 + extra;
		P.used[p] += 1 + extra;
		// CreateProjectileOnExhaustPierce: one every `every` pierce used
		const xp = d.exhaustPierce;
		if (xp && P.used[p] >= xp.every * (P.nb[p] + 1) && this.tick - P.lastX[p] >= xp.minFrames && P.nb[p] < xp.count) {
			P.nb[p]++; P.lastX[p] = this.tick;
			this.subEmit(xp, p, B.alive[b] ? B.x[b] : P.x[p], B.alive[b] ? B.y[b] : P.y[p], false);
		}
		// CreateProjectileOnExhaustFraction by pierce
		if (d.onExhaust.length && !(P.fl[p] & 1)) for (const ex of d.onExhaust) if (ex.fraction > 0 && (P.pierce[p] <= P.p0[p] * (1 - ex.fraction) || P.pierce[p] < 1)) { P.fl[p] |= 1; this.subEmit(ex, p, P.x[p], P.y[p], ex.passOn); break; }
		if (P.pierce[p] < 1 && !d.ignoreExhaustion) {
			if (d.fx?.exhaust && this.fxOut) this.fxOut.push(d.fx.exhaust, P.x[p], P.y[p], d.fx.exhaust.rotate ? P.rot[p] : 0);
			P.kill(p);
			return true;
		}
		// RetargetOnContact: off to a new bloon in reach
		if (d.retarget && P.alive[p]) this.retarget(p, d, b);
		return true;
	}
	// the live bloon with this id, or -1
	indexOfBloon(id) {
		const B = this.bloons;
		for (let i = 0; i < B.n; i++) if (B.id[i] === id) return B.alive[i] ? i : -1;
		return -1;
	}
	retarget(p, d, b) {
		const P = this.projectiles, B = this.bloons, bl = this.model.bloons, rt = d.retarget;
		if (P.nb[p] >= rt.max) return;
		let best = -1, bd = rt.distance * rt.distance;
		const x = P.x[p], y = P.y[p], min2 = rt.min * rt.min;
		for (let i = 0; i < B.n; i++) {
			if (!B.alive[i] || i === b) continue;
			const m = bl[B.type[i]];
			if (this.isCamo(i, m) && !d.camo) continue;
			if (P.has(p, B.id[i])) continue;
			const dx = B.x[i] - x, dy = B.y[i] - y, d2 = dx * dx + dy * dy;
			if (d2 < bd && d2 >= min2) { bd = d2; best = i; }
		}
		if (best < 0) { if (rt.expireIfNone) this.expire(p, d); return; }
		P.nb[p]++;
		P.tid[p] = B.id[best];
		const r = Math.atan2(B.x[best] - x, B.y[best] - y), sp = Math.hypot(P.vx[p], P.vy[p]) || (d.travel ? d.travel.speed : 0);
		P.rot[p] = (r * 180) / Math.PI; P.vx[p] = Math.sin(r) * sp; P.vy[p] = Math.cos(r) * sp;
		// a fresh flight: its age and an arriving one's start point restart
		P.sx[p] = x; P.sy[p] = y; P.tx[p] = B.x[best]; P.ty[p] = B.y[best];
		if (d.arrive) { P.age[p] = 0; P.fl[p] &= ~2; }
	}
	// Bloon mutators from a hit: slow/stun, freeze, damage over time, knockback,
	// push back, cleanse (Bloon.AddMutator; refreshes the same mutator's time)
	effect(h, b, p, damaged) {
		const B = this.bloons, bl = this.model.bloons, m = bl[B.type[b]], now = this.tick, P = this.projectiles;
		if (!B.alive[b]) return;
		switch (h.k) {
			case "slow": {
				if (h.onlyMoabs && !m.isMoab) break;
				if (h.chance < 1 && this.rand() >= h.chance) break;
				let mult = h.mult, life = h.frames;
				if (h.tagMods) for (const tm of h.tagMods) if (m.tags.includes(tm.tag) !== !!tm.not) { mult = tm.mult; if (tm.life) life = tm.life; }
				if (m.isBoss) break;
				if (mult <= 0) { B.stunT[b] = Math.max(B.stunT[b], now + life); break; }
				if (B.slowT[b] <= now || mult <= B.slowM[b]) { B.slowM[b] = mult; B.slowT[b] = now + life; B.slowL[b] = h.layers >= 9999 ? 0 : h.layers; if (h.glue) B.glue[b] = h.glue; }
				break;
			}
			case "freeze": {
				if (m.isMoab && !h.moabs) break;
				if (m.isBoss) break;
				let life = h.frames;
				if (h.tagMods) for (const tm of h.tagMods) for (const tag of tm.tags) if (m.tags.includes(tag)) { if (tm.prevent) return; life = Math.round(life * tm.mult); break; }
				B.frzT[b] = now + life; B.frzL[b] = h.layers >= 9999 ? 0 : h.layers;
				break;
			}
			// Wind: blown back along the track a random distance (a chance; MOABs only if it may)
			case "wind": {
				if (m.isMoab && !h.moab) break;
				if (h.tags && h.tags.some((tag) => m.tags.includes(tag)) !== h.tagIn) break;
				if (h.chance < 1 && this.rand() >= h.chance) break;
				B.dist[b] = Math.max(0, B.dist[b] - (h.min + this.rand() * (h.max - h.min)));
				this.place(b);
				break;
			}
			case "dot": {
				if (h.filter && !this.passes(h.filter, b, m, true)) break;
				if (h.onlyIfDamaged && !damaged) break;
				// the same slot is refreshed; else the free one (or the older)
				const slot = B.d0T[b] > now && B.d1T[b] <= now ? 1 : 0;
				if (slot === 0) { B.d0Dmg[b] = h.damage; B.d0Int[b] = h.interval; B.d0Nxt[b] = now + (h.immediate ? 0 : h.interval); B.d0T[b] = now + h.frames; B.d0Own[b] = P.own[p]; B.d0Imm[b] = this.towerByUid[P.own[p]]?.buffs.immuneOff ? 0 : h.immune; B.d0Mid[b] = h.mid; }
				else { B.d1Dmg[b] = h.damage; B.d1Int[b] = h.interval; B.d1Nxt[b] = now + (h.immediate ? 0 : h.interval); B.d1T[b] = now + h.frames; B.d1Own[b] = P.own[p]; B.d1Imm[b] = this.towerByUid[P.own[p]]?.buffs.immuneOff ? 0 : h.immune; B.d1Mid[b] = h.mid; }
				break;
			}
			// AddBonusDamagePerHit: the bigger bonus holds (the same one refreshes its time)
			case "brittle":
				if (B.britT[b] <= now || h.add > B.britA[b]) { B.britA[b] = h.add; B.britT[b] = now + h.frames; }
				else if (h.add === B.britA[b]) B.britT[b] = Math.max(B.britT[b], now + h.frames);
				break;
			// RemoveDamageTypeModifier: immunities lost for a while
			case "unprop":
				B.nopM[b] = B.nopT[b] > now ? B.nopM[b] | h.mask : h.mask;
				B.nopT[b] = Math.max(B.nopT[b], now + h.frames);
				break;
			// RemoveMutatorsFromBloon: the glue (slow and its dots), the freeze, the brittleness; not
			// the hitting tower's own dots (Bloon Solver takes the lesser glues' off for its own)
			case "unmutate":
				if (h.glue && B.glue[b]) { B.glue[b] = 0; B.slowT[b] = 0; B.slowM[b] = 1; }
				if (h.ice) { B.frzT[b] = 0; B.frzL[b] = 0; }
				if (h.brittle) B.britT[b] = 0;
				if (B.d0T[b] > now && B.d0Own[b] !== P.own[p] && h.mids.includes(B.d0Mid[b])) B.d0T[b] = 0;
				if (B.d1T[b] > now && B.d1Own[b] !== P.own[p] && h.mids.includes(B.d1Mid[b])) B.d1T[b] = 0;
				break;
			// EmitOnPop / EmitOnDestroy on the bloon for a while (Bloons.eop*)
			case "popEmit": {
				if (h.filter && !this.passes(h.filter, b, m, true)) break;
				let k = this.popSubIndex.get(h.sub);
				if (k === undefined) { k = this.popSubs.length; this.popSubs.push(h.sub); this.popSubIndex.set(h.sub, k); }
				B.eopP[b] = k; B.eopT[b] = now + h.frames; B.eopOwn[b] = P.own[p]; B.eopK[b] = h.kind | (h.cascade ? 4 : 0);
				break;
			}
			// MoabTakedown: a MOAB-class bloon (not a boss) held and pulled in (runTakedowns)
			case "takedown": {
				const t = this.towerByUid[P.own[p]];
				if (!t || !m.isMoab || m.isBoss || B.flags[b] & F_HELD) break;
				this.takedowns.push({ id: B.id[b], type: B.type[b], t: t.uid, h, x: B.x[b], y: B.y[b] });
				B.flags[b] |= F_HELD;
				B.stunT[b] = Math.max(B.stunT[b], now + 1);
				break;
			}
			case "greatWhite": {
				const t = this.towerByUid[P.own[p]];
				if (!t || t.grabUntil > now || m.isBoss || grabRank(m.tags) > grabRank([h.max])) break;
				if (m.isMoab) {
					if (h.moabFrames <= 0) break;
					t.grabUntil = Infinity;
					this.grabs.push({ id: B.id[b], type: B.type[b], t: t.uid, end: now + h.moabFrames, h, next: now, acc: 0 });
					B.stunT[b] = Math.max(B.stunT[b], now + 1);
				} else {
					// pulled under: the whole bloon (its children with it)
					t.grabUntil = now + h.post;
					this.damage(b, h.rbe, true, 0);
				}
				break;
			}
			case "knockback": {
				const mult = m.isMoab ? h.moab : m.tags.includes("Ceramic") || m.tags.includes("Lead") ? h.heavy : h.light;
				if (mult > 0) { B.knkT[b] = now + h.frames; B.knkM[b] = -mult; }
				break;
			}
			case "push": {
				if (h.onlyIfDamaged && !damaged) break;
				if (h.tag && !m.tags.includes(h.tag)) break;
				const k = m.tags.includes("Bfb") ? h.m[1] : m.tags.includes("Zomg") ? h.m[2] : m.tags.includes("Ddt") ? h.m[3] : h.m[0];
				B.dist[b] = Math.max(0, B.dist[b] - h.amount * (k ?? 1));
				this.place(b);
				break;
			}
			case "cleanse": {
				if (h.onlyIfDamaged && !damaged) break;
				let t = B.type[b];
				if (h.camo && bl[t].noCamo >= 0) { t = bl[t].noCamo; B.flags[b] |= F_DECAMO; }
				if (h.regrow && bl[t].noRegrow >= 0) { t = bl[t].noRegrow; B.flags[b] |= F_DEGROW; }
				if (h.fortified && bl[t].noFortified >= 0) { const ratio = B.health[b] / Math.max(1, this.healthOf(t, B.round[b])); t = bl[t].noFortified; B.health[b] = Math.max(1, Math.round(ratio * this.healthOf(t, B.round[b]))); }
				if (t !== B.type[b]) { B.type[b] = t; B.speed[b] = this.speedOf(t); B.health[b] = Math.min(B.health[b], this.healthOf(t, B.round[b])); }
				break;
			}
		}
	}
	// Damage.Collide with damage modifiers: (damage + additive) x multiplier,
	// capped, plus multiplier x what applies over the cap; each rounded half to even
	modified(d, m, b) {
		const dm = d.damage, B = this.bloons, now = this.tick;
		let add = 0, over = 0, mult = 1;
		if (d.modifiers) for (const x of d.modifiers) {
			// DamageModifierForTagModel.DoesApplyBonus (any tag; "Camo" also by the bloon being camo)
			// (mustIncludeAllTags: every tag, as fortified Lead)
			let hit = x.ignore;
			if (x.all && x.tags.length > 1) { let every = true; for (const tag of x.tags) if (!m.tags.includes(tag)) { every = false; break; } if (every) hit = !x.ignore; }
			else for (const tag of x.tags) if (m.tags.includes(tag) || (tag === "Camo" && this.isCamo(b, m))) { hit = !x.ignore; break; }
			if (x.ids && (x.ids.includes(m.base) || x.ids.includes(m.id))) hit = true;
			if (!hit) continue;
			if (x.overMax) over += x.add; else add += x.add;
			if (!dm.ignoreMult) mult *= x.mult;
		}
		// DamageModifierForBloonState: a frozen ("Ice"), glued, stunned bloon
		if (d.stateMods) for (const x of d.stateMods) {
			let on = false;
			for (const s of x.states) {
				if ((s === "Ice" || s === "Frozen") && B.frzT[b] > now) on = true;
				else if (s === "Glue" && B.glue[b] && B.slowT[b] > now) on = true;
				else if (s === "Stun" && B.stunT[b] > now) on = true;
				else if ((s === "Slow" || s === "Sticky") && B.slowT[b] > now) on = true;
			}
			if (!on) continue;
			if (x.overMax) over += x.add; else add += x.add;
			if (!dm.ignoreMult) mult *= x.mult;
		}
		// DamageModifierForCashAmount (Merchantman's line): per stack id, the highest threshold
		// the cash is at (sorted high to low)
		const cm = d.cashMods, cash = cm ? this.cashOf(this.popOwner) : 0;
		if (cm) for (let k = 0; k < cm.length; k++) {
			const x = cm[k];
			if (cash < x.threshold) continue;
			let taken = false;
			for (let j = 0; j < k; j++) if (cm[j].stack === x.stack && cash >= cm[j].threshold) { taken = true; break; }
			if (taken) continue;
			add += x.add;
			if (!dm.ignoreMult) mult *= x.mult;
		}
		const base = dm.ignoreMult ? 0 : dm.amount, capped = roundEven(Math.fround((base + add) * mult));
		return (dm.max > 0 ? Math.min(capped, dm.max) : capped) + roundEven(Math.fround(mult * over));
	}

	// MOABs a grapple has: kept still on the track and pulled to the tower at the hook's speed;
	// within its radius taken down, all of it (its children with it), for its cash x the
	// multiplier (+ additive), shown in its text; let go if it pops first or the tower is gone
	runTakedowns() {
		const B = this.bloons, now = this.tick;
		this.takedowns = this.takedowns.filter((g) => {
			const i = this.indexOfBloon(g.id), t = this.towerByUid[g.t], h = g.h;
			if (i < 0 || B.type[i] !== g.type || !t) { if (i >= 0) B.flags[i] &= ~F_HELD; return false; }
			B.stunT[i] = Math.max(B.stunT[i], now + 1);
			const dx = t.x - g.x, dy = t.y - g.y, d = Math.hypot(dx, dy);
			if (d > h.radius + h.speed) { g.x += (dx / d) * h.speed; g.y += (dy / d) * h.speed; B.x[i] = g.x; B.y[i] = g.y; return true; }
			const c0 = this.earned;
			this.popOwner = g.t; this.cashMul = h.mult;
			this.damage(i, Infinity, true, 0);
			this.cashMul = 1; this.popOwner = -1;
			if (h.add) this.earnFor(t, h.add);
			const v = this.earned - c0;
			t.cashEarned += v;
			this.text(h.text, g.x, g.y, "+$" + Math.floor(v));
			return false;
		});
	}
	// the sharks' held MOABs: kept still, damaged each tick, thrashing projectiles round
	// them; let go when the time is up, it pops, or the shark is gone
	runGrabs() {
		const B = this.bloons, P = this.projectiles, now = this.tick;
		this.grabs = this.grabs.filter((g) => {
			const i = this.indexOfBloon(g.id), t = this.towerByUid[g.t];
			if (i < 0 || !t || B.type[i] !== g.type || now >= g.end) { if (t) t.grabUntil = now + g.h.post; return false; }
			B.stunT[i] = Math.max(B.stunT[i], now + 1);
			const h = g.h, per = h.pct > 0 ? Math.min(h.dps, h.pct * this.healthOf(B.type[i], B.round[i])) : h.dps;
			g.acc += per / 60;
			if (g.acc >= 1) { const d = Math.floor(g.acc); g.acc -= d; this.popOwner = g.t; this.damage(i, d, true, 0); this.popOwner = -1; }
			if (h.thrash && now >= g.next && B.alive[i]) {
				g.next = now + h.every;
				const n0 = P.n;
				this.spawnOwner = g.t; this.eRot = 0; this.eTRot = t.rot; this.eProjRot = 0; this.eBloonRot = B.rot[i];
				this.emitWith(h.thrash.emission, h.thrash.projectile, B.x[i], B.y[i], 0, null, 0, B.x[i], B.y[i], -1, null);
				for (let k = n0; k < P.n; k++) P.own[k] = g.t;
				this.spawnOwner = -1;
			}
			return true;
		});
	}
	// bloon effects each tick: damage over time, regrow
	processEffects() {
		const B = this.bloons, now = this.tick, bl = this.model.bloons;
		for (let i = 0; i < B.n; i++) {
			if (!B.alive[i]) continue;
			if (B.d0T[i] > now && B.d0Nxt[i] <= now) { B.d0Nxt[i] = now + B.d0Int[i]; this.popOwner = B.d0Own[i]; this.damage(i, B.d0Dmg[i], true, B.d0Imm[i]); }
			if (B.alive[i] && B.d1T[i] > now && B.d1Nxt[i] <= now) { B.d1Nxt[i] = now + B.d1Int[i]; this.popOwner = B.d1Own[i]; this.damage(i, B.d1Dmg[i], true, B.d1Imm[i]); }
			// Grow: a regrow bloon grows a layer back every rate seconds, up to what it was
			const m = bl[B.type[i]];
			if (B.alive[i] && m.grow && !(B.flags[i] & F_DEGROW) && B.growAt[i] <= now && B.type[i] !== B.orig[i] && m.growTo >= 0 && !(this.growBlocks && this.inGrowBlock(i))) {
				const t = m.growTo;
				B.type[i] = t; B.health[i] = this.healthOf(t, B.round[i]); B.speed[i] = this.speedOf(t);
				B.growAt[i] = now + (bl[t].grow ? bl[t].grow.frames : 0);
			}
		}
		this.popOwner = -1;
	}

	// SlowBloonsZone: the strongest zone bloon i is in that its filters let through (x 1 if none)
	zoneSlow(i, m) {
		const Z = this.slowZones, D = this.slowZoneDefs, x = this.bloons.x[i], y = this.bloons.y[i];
		let v = 1;
		for (let k = 0, j = 0; k < Z.length; k += 4, j += 2) {
			const dx = x - Z[k], dy = y - Z[k + 1];
			if (dx * dx + dy * dy > Z[k + 2] || Z[k + 3] >= v) continue;
			if (this.passes(D[j], i, m, D[j + 1].buffs.camo, null)) v = Z[k + 3];
		}
		return v;
	}
	// Grow Blocker (GrowBlock on bloons in a Village's zone): no regrow while in one
	inGrowBlock(i) {
		const G = this.growBlocks, x = this.bloons.x[i], y = this.bloons.y[i];
		for (let k = 0; k < G.length; k += 3) { const dx = x - G[k], dy = y - G[k + 1]; if (dx * dx + dy * dy <= G[k + 2]) return true; }
		return false;
	}

	// a power's effect (powers.js): every tower's rate x v ("rate"), every bloon's
	// speed x v ("speed"), pops and tower income x v ("cash"), for `frames` ticks
	// or `rounds` round ends
	powerEffect(kind, v, frames, rounds = 0) {
		this.powerFx.push({ kind, v, end: frames ? this.tick + frames : Infinity, rounds });
		this.applyPowerFx();
	}
	applyPowerFx() {
		const f = { rate: 1, speed: 1, cash: 1 };
		for (const e of this.powerFx) f[e.kind] *= e.v;
		this.powerRate = f.rate; this.powerSpeed = f.speed; this.powerCash = f.cash;
		this.buffsDirty = true;
	}
	// the turning areas (RotateAreaAction) a frame on: their polygons and towers about the pivot
	turnAreas() {
		for (const R of this.rotations) {
			const c = Math.cos(R.step), s = Math.sin(R.step), [px, py] = R.pv;
			for (const poly of R.a.polygons) for (const q of poly) { const x = q[0] - px, y = q[1] - py; q[0] = px + x * c - y * s; q[1] = py + x * s + y * c; }
			for (const t of R.towers) {
				if (this.towerByUid[t.uid] !== t) continue;
				const x = t.x - px, y = t.y - py;
				t.x = px + x * c - y * s; t.y = py + x * s + y * c;
				// (rot: clockwise from +y; the turn is anticlockwise in sim space)
				t.rot -= (R.step * 180) / Math.PI;
				this.trackCache.delete(t.uid);
			}
			R.p = ++R.f / R.frames;
		}
		if (this.rotations.some((R) => R.f >= R.frames)) { this.rotations = this.rotations.filter((R) => R.f < R.frames); this.buffsDirty = true; }
	}
	// AddMakeshiftArea (Pontoon, Portable Lake): its polygon at the tower, while it stands
	makeshift(t, on) {
		const ms = t.def.extra.makeshift;
		if (!ms) return;
		if (this.areas === this.mapAreas) this.areas = [...this.areas];
		if (on) this.areas.push({ type: ms.type, height: 1e6, polygons: [ms.points.map(([x, y]) => [t.x + x, t.y + y])], tower: t.uid }); // (over whatever it is put on)
		else this.areas = this.areas.filter((a) => a.tower !== t.uid);
	}
	// one tick (co-op: the same on every player's machine, so as no one acting: player 0)
	step() {
		const a = this.actor;
		this.actor = 0;
		this.stepTick();
		this.actor = a;
	}
	stepTick() {
		if (this.rotations.length) this.turnAreas();
		if (this.powerFx.length && this.powerFx.some((e) => e.end <= this.tick)) { this.powerFx = this.powerFx.filter((e) => e.end > this.tick); this.applyPowerFx(); }
		if (this.techBots.length) this.runTechBots();
		if (this.buffsDirty) this.updateBuffs();
		const B = this.bloons, elapsed = this.tick - this.roundStart, now = this.tick;
		while (this.emitAt < this.emissions.length && this.emissions[this.emitAt][0] <= elapsed) { const em = this.emissions[this.emitAt++]; this.emit(em[1], em[2]); }
		const bl = this.model.bloons, xy = Sim.xy;
		for (let i = 0; i < B.n; i++) {
			let p = this.paths[B.path[i]];
			const m = bl[B.type[i]];
			B.prev[i] = B.dist[i];
			B.prevRot[i] = B.rot[i];
			// speed x its effects: stopped (stun, freeze), slowed, knocked back
			let v = B.speed[i] * this.powerSpeed;
			if (B.stunT[i] > now || B.frzT[i] > now) v = 0;
			else {
				// a slow and an Arctic Wind zone: the stronger of them
				const z = this.slowZones ? this.zoneSlow(i, m) : 1;
				if (B.slowT[i] > now) v *= Math.min(B.slowM[i], z); else v *= z;
				if (B.knkT[i] > now) v *= B.knkM[i];
			}
			// (PathPointInfo: the track's speed there)
			if (p.info.length) v *= infoAt(p.info, B.dist[i])[5];
			let d = B.dist[i] + v;
			// Bloon.UpdatePositionAlongTrack: leaks once its back edge passes leakDist
			if (p.leakDist >= 0 && d - m.radius >= p.leakDist) { this.leak(i); continue; }
			// Path.DistanceToPath: past an end, on through its splitter (else it leaks)
			if (d >= p.length || d < 0) {
				let k = B.path[i];
				while (d >= p.length && p.exit >= 0) { const n = this.rout(this.splitters[p.exit], m); if (n < 0) break; d -= p.length; k = n; p = this.paths[n]; }
				while (d < 0 && p.entry >= 0) { const n = this.rout(this.splitters[p.entry], m); if (n < 0) break; k = n; p = this.paths[n]; d += p.length; }
				if (d >= p.length) { this.leak(i); continue; }
				if (d < 0) d = 0;
				if (k !== B.path[i]) { B.path[i] = k; B.prev[i] = Math.max(0, d - v); }
			}
			if (p.spawnDist >= 0) { const minD = p.spawnDist - m.radius * 1.25; if (minD >= d) d = minD; }
			if (p.info.length) {
				const f = infoAt(p.info, d);
				if (m.isMoab ? f[4] : f[3]) B.flags[i] |= F_HIDE; else B.flags[i] &= ~F_HIDE;
				B.tsc[i] = m.isMoab ? f[2] : f[1];
			} else if (B.flags[i] & F_HIDE) { B.flags[i] &= ~F_HIDE; B.tsc[i] = 1; }
			B.dist[i] = d;
			p.at(d, xy, 0);
			B.x[i] = xy[0]; B.y[i] = xy[1];
			if (m.rotates) B.rot[i] = lerpAngle(B.rot[i], p.angle(d), B.speed[i] * 0.5);
		}
		B.compact();
		this.processEffects();
		if (this.grabs.length) this.runGrabs();
		if (this.takedowns.length) this.runTakedowns();
		B.compact();
		this.grid.build(B, bl);
		this.processTowers();
		if (this.itemsOn) this.processItems();
		for (const t of this.towers) if (t.air) this.moveAir(t);
		if (this.lives > 0) for (const t of this.towers) {
			// an ability's attacks (ActivateAttack); turnOffExisting stops the tower's own meanwhile
			let off = false;
			for (const x of t.abAttacks) { off ||= x.turnOff; for (const a of x.attacks) for (const w of a.weapons) this.processWeapon(t, a, w); }
			if (off) continue;
			if (t.def.extra.submerge && this.submerged(t)) {
				if (!t.subAtt || t.subAtt[0].def !== t.def.extra.submerge.attack) t.subAtt = this.attackStates(t, { attacks: [t.def.extra.submerge.attack] }, null);
				for (const a of t.subAtt) for (const w of a.weapons) this.processWeapon(t, a, w);
				continue;
			}
			for (const a of t.attacks) {
				if (a.def.rotate?.pointer) this.turnToPointer(t, a);
				for (const w of a.weapons) this.processWeapon(t, a, w);
			}
		}
		this.processProjectiles();
		B.compact();
		this.projectiles.compact();
		// the round ends when it has sent everything and nothing is left
		if (this.roundActive && this.emitAt >= this.emissions.length) {
			if (B.n === 0) this.endRound();
			else if (this.rules.apopalypse && this.round + 1 < (this.rules.endRound || this.rounds.length)) { this.endRound(); this.startRound(); }
		}
		this.tick++;
	}
	// the round's end: the bonus, XP to the towers by their share of what was
	// spent (InputManager.DistributeXp), banana farms' per-round cash, projectiles
	// that last a number of rounds
	endRound() {
		this.roundActive = false;
		// (a power's effect for some rounds: Thrive)
		for (const e of this.powerFx) if (e.rounds > 0 && --e.rounds === 0) e.end = this.tick;
		const done = this.round;
		this.round++;
		this.fireEvents("after", done);
		// BonusCashPerRoundModModel: base + round x roundMultiple
		this.shareEarn((this.rules.bonusBase + this.round * this.rules.bonusPerRound) * this.rules.cashMult, true);
		// PerRoundCashBonusTower x MonkeyCity's income, + Central Market's; TradeAgreements
		// (+$20 a Merchantman); TradeEmpire's ship count; banks pay interest; BonusLivesPerRound
		// and HealthyBananas (Simulation.AddHealth, to the mode's cap); MonkeyCity's free towers
		const mk = this.mk, trade = mk.has("TradeAgreements"), healthy = mk.has("HealthyBananas"), cap = this.rules.maxLives || Infinity;
		// (each shows what it gave: its CashUp / LivesUp text over the tower)
		for (const t of this.towers) {
			const x = t.def.extra;
			let got = 0;
			if (x.cashPerRound || t.buffs.roundCash > 1) got += this.earnFor(t, x.cashPerRound * (t.buffs.roundCash || 1));
			if (trade && t.def.base === "MonkeyBuccaneer" && +t.def.tiers[2] >= 3) got += this.earnFor(t, 20);
			t.cashEarned += got;
			if (got > 0) this.text(x.cashFx, t.x, t.y, "+$" + Math.floor(got));
			if (x.bank) this.payInterest(t);
			let lives = x.livesPerRound;
			if (healthy && t.def.base === "BananaFarm" && +t.def.tiers[2] >= 3) lives += +t.def.tiers[2] === 3 ? 1 : 3;
			const l0 = this.lives;
			if (lives > 0 && this.lives < cap) this.lives = Math.min(cap, this.lives + lives);
			if (x.regen) this.lives = Math.min(cap, this.lives < this.rules.lives ? Math.min(this.rules.lives, this.lives + x.regen.amount) : this.lives + x.regen.over);
			if (this.lives > l0) this.text(x.livesFx || x.regen?.fx, t.x, t.y, "+" + Math.floor(this.lives - l0));
			if (x.freeTower && (done % x.freeTower.rounds === 0)) this.freeTowers.set(x.freeTower.id, (this.freeTowers.get(x.freeTower.id) || 0) + 1);
		}
		if (this.empireCash) this.earnFor(this.empireTower, this.empireCash);
		// sub-towers that last rounds, or to the round's end
		for (const t of this.towers) if (t.def.extra.expire && ((t.def.extra.expire.onRoundEnd) || (t.expireRounds > 0 && --t.expireRounds === 0))) t.expireAt = this.tick;
		// Geraldo's items on towers (Mutable.UpdateRoundMutators: a round off each at a round's end,
		// gone below 1); the Rare Quincy Action Figure's worth (IncreaseTowerWorthOverRounds)
		for (const t of this.towers) {
			if (t.items) for (const k in t.items) if (--t.items[k].rounds < 1) { delete t.items[k]; this.buffsDirty = true; }
			const w = t.def.extra.worthGrowth;
			if (w && t.worthBase) t.spent = Math.round(t.worthBase * this.worthMult(w, this.round, t.worthFrom));
		}
		for (const t of this.towers) for (let i = t.abAttacks.length - 1; i >= 0; i--) if (t.abAttacks[i].endOnRoundEnd) t.abAttacks.splice(i, 1);
		// x the difficulty's rating and the map difficulty's (opts.xpRating, opts.mapXp: not read from the game yet, 1)
		const xp = roundXp(done) * this.xpMult;
		// towers get less past the mode's last round: x 0.3, from round 100 x 0.1 (at most 3000)
		const txp = this.rules.endRound && done > this.rules.endRound ? (done < 100 ? xp * 0.3 : Math.min(3000, xp * 0.1)) : xp;
		// Simulation.DistributeXpToHeroes: the round's XP (not cut past the last round) to each hero
		const heroes = this.towers.filter((t) => t.hero);
		for (const t of heroes) this.addHeroXp(t, (xp / heroes.length) * (this.mk.has("SelfTaughtHeroes") ? 1.1 : 1));
		let total = 0;
		for (const t of this.towers) if (!t.def.isSubTower && !t.hero) total += t.spent;
		if (total > 0) for (const t of this.towers) if (!t.def.isSubTower && !t.hero) this.xp.set(t.def.base, (this.xp.get(t.def.base) || 0) + ((txp * t.spent) / total) * this.mkXp(t));
		// Projectile.RoundEnd clears what it hit; Age.OnRoundPassed: gone once its rounds
		// are used up (rounds 1 lives through one round end), no Age: it stays
		const P = this.projectiles;
		for (let p = 0; p < P.n; p++) {
			if (!P.alive[p]) continue;
			P.clearHits(p);
			if (P.rnd[p] >= 0) { if (P.rnd[p] < 1) this.expire(p, this.projDefs[P.def[p]]); else P.rnd[p]--; }
		}
		P.compact();
		if (this.rules.endRound && this.round >= this.rules.endRound) this.won = true;
		if (this.onEvent) this.onEvent("roundEnd", done, xp);
	}
	// AirUnit movement. The plane (PathMovement) flies its pattern (the target
	// type: a circle round the tower, a figure 8 / infinity through it, an
	// ellipse round the map's middle) at its speed. The heli (HeliMovement)
	// flies to where its setting says: the pointer point (Follow), its locked
	// point (Lock), its patrol points, or the first bloon (Pursuit), slowing
	// near it
	// GyrfalconPattern: the bird holds what it grabbed (over the first of them) and damages it
	// every grappleDamageRate; free and off cooldown, it flies for its target (in range of the
	// handler) and grabs what is round it; else it goes back over the handler
	moveBird(t, g) {
		const A = t.air, B = this.bloons, bl = this.model.bloons, now = this.tick, home = this.towerByUid[t.parent] || t;
		const st = t.bird || (t.bird = { held: [], next: 0, tid: 0, hit: 0 });
		let gx = home.x, gy = home.y;
		if (st.held.length) {
			let lead = -1;
			st.held = st.held.filter((id) => {
				const i = this.indexOfBloon(id);
				if (i < 0) return false;
				if (bl[B.type[i]].isMoab) { B.slowM[i] = B.slowT[i] > now ? Math.min(B.slowM[i], g.moabSpeed) : g.moabSpeed; B.slowT[i] = now + 2; }
				else B.stunT[i] = Math.max(B.stunT[i], now + 2);
				if (lead < 0) lead = i;
				return true;
			});
			if (st.held.length && now >= st.hit) {
				st.hit = now + g.rate;
				this.popOwner = t.uid;
				for (const id of st.held) { const i = this.indexOfBloon(id); if (i >= 0) this.damage(i, g.grip.amount, g.grip.distribute, g.grip.immune); }
				this.popOwner = -1;
			}
			if (!st.held.length) st.next = now + g.cooldown;
			else if (lead >= 0 && B.alive[lead]) { gx = B.x[lead]; gy = B.y[lead]; }
		} else if (now >= st.next && this.roundActive && t.attacks[0]) {
			const a = t.attacks[0], mode = a.def.targets[t.target] || a.def.targets[0] || "First";
			let b = st.tid ? this.indexOfBloon(st.tid) : -1;
			if (b < 0) { b = this.findTarget(t, a, home.x, home.y, this.rangeOf(t, t.def.range), mode); st.tid = b >= 0 ? B.id[b] : 0; }
			if (b >= 0) {
				gx = B.x[b]; gy = B.y[b];
				if (Math.hypot(gx - A.x, gy - A.y) <= g.snap + g.speed) this.birdGrab(t, g, gx, gy);
			}
		}
		const dx = gx - A.x, dy = gy - A.y, d = Math.hypot(dx, dy);
		if (d > 0.01) { const s = Math.min(d, g.speed); A.x += (dx / d) * s; A.y += (dy / d) * s; A.rot = (Math.atan2(dx, dy) * 180) / Math.PI; }
	}
	birdGrab(t, g, x, y) {
		const B = this.bloons, bl = this.model.bloons, a = t.attacks[0], st = t.bird, near = [];
		for (let i = 0; i < B.n; i++) {
			if (!B.alive[i]) continue;
			const m = bl[B.type[i]], d = Math.hypot(B.x[i] - x, B.y[i] - y);
			if (d <= g.radius + m.radius && this.passes(a.def.filter, i, m, t.buffs.camo, t.buffs.mut)) near.push([d, i]);
		}
		near.sort((p, q) => p[0] - q[0]);
		let left = g.amount;
		this.popOwner = t.uid;
		for (const [, i] of near) {
			const m = bl[B.type[i]], T = m.tags, p = g.pen;
			const cost = m.isBoss || T.includes("Bad") ? Infinity : 1 + (T.includes("Ddt") ? p.ddt : T.includes("Zomg") ? p.zomg : T.includes("Bfb") ? p.bfb : T.includes("Moab") ? p.moab : T.includes("Ceramic") ? p.ceramic : T.includes("Lead") ? p.lead : 0);
			if (cost > left || !B.alive[i]) continue;
			left -= cost;
			const id = B.id[i];
			this.damage(i, g.init.amount, g.init.distribute, g.init.immune);
			if (this.indexOfBloon(id) >= 0) st.held.push(id);
			if (left <= 0) break;
		}
		this.popOwner = -1;
		st.tid = 0; st.hit = this.tick + g.rate;
		if (!st.held.length) st.next = this.tick + g.cooldown;
	}
	moveAir(t) {
		const A = t.air, air = t.def.air, a0 = t.attacks[0]?.def;
		if (a0 && a0.gyr) return this.moveBird(t, a0.gyr);
		const ox = A.x, oy = A.y;
		if (air.kind === "path") {
			const pats = a0 ? a0.patterns : null;
			const pat = pats && pats.length ? pats[Math.min(t.target, pats.length - 1)] : { k: "circle", r: 80 };
			A.s += air.speed;
			if (pat.k === "circle") {
				const th = ((pat.reverse ? -1 : 1) * A.s) / pat.r;
				A.x = t.x + pat.r * Math.sin(th); A.y = t.y + pat.r * Math.cos(th);
			} else if (pat.k === "eight") {
				// two loops of radius r that meet at the tower: one clockwise, one back the other way
				const L = 2 * Math.PI * pat.r, u = A.s % (2 * L), first = u < L, th = first ? Math.PI + u / pat.r : -(u - L) / pat.r;
				let dx = pat.r * Math.sin(th), dy = pat.r * Math.cos(th) + (first ? pat.r : -pat.r);
				if (pat.rotated) { const k = dx; dx = dy; dy = -k; }
				A.x = t.x + dx; A.y = t.y + dy;
			} else {
				const th = ((pat.reverse ? -1 : 1) * A.s) / ((pat.w + pat.h) / 2);
				A.x = pat.w * Math.sin(th); A.y = pat.h * Math.cos(th);
			}
		} else if (air.kind === "fighter") {
			// FighterMovement: for the bloon its pattern picks (offsetDistance ahead of it along its
			// heading), else back over the carrier; close in, it flies over and on, then turns back
			const B = this.bloons, mode = a0 ? a0.targets[t.target] || a0.targets[0] : "First", home = this.towerByUid[t.parent] || t;
			if (A.over > 0) A.over -= air.speed;
			else {
				const b = t.attacks[0] ? this.findTarget(t, t.attacks[0], A.x, A.y, 4000, mode) : -1;
				let gx = home.x, gy = home.y;
				if (b >= 0) { const r = B.rot[b] * DEG, off = a0.fighter || 0; gx = B.x[b] + Math.sin(r) * off; gy = B.y[b] + Math.cos(r) * off; }
				const dx = gx - A.x, dy = gy - A.y;
				if (dx * dx + dy * dy < air.minDist * air.minDist) A.over = air.flyover;
				else A.rot += angleDiff(A.rot, (Math.atan2(dx, dy) * 180) / Math.PI) * air.turn;
			}
			A.x += Math.sin(A.rot * DEG) * air.speed; A.y += Math.cos(A.rot * DEG) * air.speed;
		} else {
			const mode = a0 ? a0.targets[t.target] || a0.targets[0] : "Lock";
			let dx = t.x, dy = t.y;
			if (mode === "Pursuit") {
				const B = this.bloons;
				let best = -1;
				for (let i = 0; i < B.n; i++) if (B.alive[i] && Math.abs(B.x[i]) <= WORLD_X && Math.abs(B.y[i]) <= WORLD_Y && (best < 0 || B.dist[i] > B.dist[best])) best = i;
				if (best >= 0) { dx = B.x[best]; dy = B.y[best]; }
			} else if (mode === "Patrol" && t.patrol && t.patrol.length) {
				const pt = t.patrol[(t.patrolAt || 0) % t.patrol.length];
				if (Math.hypot(pt[0] - A.x, pt[1] - A.y) < 5) t.patrolAt = (t.patrolAt || 0) + 1;
				dx = pt[0]; dy = pt[1];
			} else if (mode === "Follow") {
				const pt = this.pointer[t.owner >= 0 ? t.owner : 0];
				if (pt) { dx = pt[0]; dy = pt[1]; }
			} else if (t.targetPoint) { dx = t.targetPoint[0]; dy = t.targetPoint[1]; }
			const vx = dx - A.x, vy = dy - A.y, d = Math.hypot(vx, vy);
			if (d > 0.01) {
				const sp = Math.min(d, air.speed * (d < air.slow ? Math.max(0.05, d / air.slow) : 1));
				A.x += (vx / d) * sp; A.y += (vy / d) * sp;
			}
		}
		// the plane faces where it flies (the heli turns to its target when it fires)
		if (air.kind === "path" && (A.x !== ox || A.y !== oy)) A.rot = (Math.atan2(A.x - ox, A.y - oy) * 180) / Math.PI;
	}
	// towers' timed things: effects ending, one-shot ability attacks done, sub-towers expiring
	processTowers() {
		const now = this.tick;
		for (let i = this.towers.length - 1; i >= 0; i--) {
			const t = this.towers[i];
			if (t.temp.length) for (let k = t.temp.length - 1; k >= 0; k--) if (t.temp[k].until <= now) { t.temp.splice(k, 1); this.buffsDirty = true; }
			if (t.brews) for (let k = t.brews.length - 1; k >= 0; k--) { const u = t.brews[k].until; if (u >= 0 && u <= now) { t.brews.splice(k, 1); this.buffsDirty = true; } }
			if (t.abAttacks.length) for (let k = t.abAttacks.length - 1; k >= 0; k--) {
				const x = t.abAttacks[k];
				// a one-shot attack ends once it has thrown; a timed one at its lifespan
				const done = x.oneShot ? x.attacks.every((a) => a.weapons.every((w) => w.shots > 0 && w.animAt === -1)) : x.until <= now;
				if (done) t.abAttacks.splice(k, 1);
			}
			if ((t.expireAt >= 0 && t.expireAt <= now) || (t.def.extra.withParent && t.parent >= 0 && !this.towerByUid[t.parent])) this.removeTower(t);
		}
		if (this.buffsDirty) this.updateBuffs();
	}
	// IncreaseTowerWorthOverRoundsModel.GetWorthMultiplier: x (1 + p) a round from round
	// `from` to `cur`, at bracket 1's p to r2, bracket 2's to r3, bracket 3's past it
	worthMult(w, cur, from) {
		if (cur - from < 1) return 1;
		const seg = (a, b) => Math.max(0, Math.min(cur, b) - Math.max(from, a));
		return Math.pow(1 + w.p[0], seg(-Infinity, w.r2)) * Math.pow(1 + w.p[1], seg(w.r2, w.r3)) * Math.pow(1 + w.p[2], seg(w.r3, Infinity));
	}
	// BloonManager.GetTotalRbeOfActiveBloons: every bloon out's health left and its children's
	// (worked out once a frame)
	rbeOut() {
		if (this.rbeAt === this.tick) return this.rbeTotal;
		const B = this.bloons;
		let s = 0;
		for (let i = 0; i < B.n; i++) if (B.alive[i]) s += B.health[i] + this.childRbe(B.type[i], B.round[i]);
		this.rbeAt = this.tick;
		return (this.rbeTotal = s);
	}
	childRbe(type, round) {
		const key = type * 4096 + Math.min(4095, Math.max(0, round)), memo = (this.rbeMemo ||= new Map());
		let v = memo.get(key);
		if (v === undefined) { v = 0; for (const c of this.model.bloons[type].children) v += this.healthOf(c, round) + this.childRbe(c, round); memo.set(key, v); }
		return v;
	}
	// DamageModifierWrath: + (RBE out / rbeThreshold) x damage, up to maxDamageBoost
	wrathAdd(w) { return Math.floor(Math.min(w.max, Math.max(0, (this.rbeOut() / w.per) * w.damage))); }
	// Geraldo's items' towers, each frame: the Creepy Idol's wind (WindyZone: each bloon that
	// comes into its range, once: a chance it's blown back, a MOAB, BFB or ZOMG stunned), the
	// Hot Sauce creature round its tower (OrbitingTower), the pet rabbits hopping round Geraldo
	// and, four of them, merging into the Wererabbit (PetRabbitMerge: the rest go to the newest)
	processItems() {
		const B = this.bloons, bl = this.model.bloons, now = this.tick;
		let any = false;
		const rabbits = [];
		for (const t of this.towers) {
			const x = t.def.extra;
			if (x.windy) {
				any = true;
				const w = x.windy, r = this.rangeOf(t, t.def.range), r2 = r * r, seen = (t.windSeen ||= new Set());
				for (let i = 0; i < B.n; i++) {
					if (!B.alive[i]) continue;
					const dx = B.x[i] - t.x, dy = B.y[i] - t.y;
					if (dx * dx + dy * dy > r2 || seen.has(B.id[i])) continue;
					seen.add(B.id[i]);
					if (this.rand() >= w.chance) continue;
					const m = bl[B.type[i]];
					if (m.isMoab) {
						const k = m.id.startsWith("Moab") ? 0 : m.id.startsWith("Bfb") ? 1 : m.id.startsWith("Zomg") ? 2 : -1;
						if (k >= 0 && w.stun[k] > 0) B.stunT[i] = Math.max(B.stunT[i], now + w.stun[k]);
						if (!w.moab) continue;
					}
					B.dist[i] = Math.max(0, B.dist[i] - (w.min + this.rand() * (w.max - w.min)));
					this.place(i);
				}
			}
			if (x.orbit) {
				const o = this.towerByUid[t.parent];
				if (o) {
					any = true;
					t.orbitA = ((t.orbitA ?? this.rand() * 360) + x.orbit.deg) % 360;
					const a = t.orbitA * DEG;
					t.x = o.x + x.orbit.off[0] + Math.cos(a) * x.orbit.r; t.y = o.y + x.orbit.off[1] + Math.sin(a) * x.orbit.r;
				}
			}
			if (x.wander) { any = true; rabbits.push(t); }
		}
		if (rabbits.length) {
			for (const t of rabbits) {
				const g = this.towerByUid[t.parent];
				if (!g) continue;
				let goal = null;
				if (t.mergeTo) { const o = this.towerByUid[t.mergeTo]; if (o) goal = [o.x, o.y]; }
				else if (!t.merging) {
					if (!t.goal || now >= t.goalAt) {
						const r = this.rangeOf(g, g.def.range) * Math.sqrt(this.rand()), a = this.rand() * Math.PI * 2;
						t.goal = [g.x + Math.cos(a) * r, g.y + Math.sin(a) * r];
						t.goalAt = now + 120 + Math.floor(this.rand() * 180);
					}
					goal = t.goal;
				}
				if (!goal) continue;
				const dx = goal[0] - t.x, dy = goal[1] - t.y, d = Math.hypot(dx, dy), sp = t.mergeTo ? 1 : 0.5;
				if (d > 0.01) { const s = Math.min(d, sp); t.x += (dx / d) * s; t.y += (dy / d) * s; t.rot = (Math.atan2(dx, dy) * 180) / Math.PI; }
				if (t.mergeTo && d < 2) this.removeTower(t);
			}
			const free = rabbits.filter((t) => !t.merging && this.towerByUid[t.uid]), need = free[0]?.def.extra.merge?.need || 4;
			if (free.length >= need) {
				const to = free.reduce((a, b) => (b.placedAt > a.placedAt ? b : a));
				for (const r of free) { r.merging = true; if (r !== to) r.mergeTo = to.uid; }
				to.mergeHost = true;
			}
			for (const to of rabbits) {
				if (!to.mergeHost || !this.towerByUid[to.uid] || this.towers.some((r) => r.mergeTo === to.uid)) continue;
				const def = this.itemDefs?.[to.def.extra.merge?.id], g = this.towerByUid[to.parent];
				if (def && g) this.addSubTower(def, to.x, to.y, g);
				this.removeTower(to);
			}
		}
		if (!any) this.itemsOn = false;
	}
	// a tower gone without a sale (a sub-tower expiring)
	removeTower(t) {
		const i = this.towers.indexOf(t);
		if (i < 0) return;
		// CreateProjectileOnTowerDestroy (Creepy Idol V3): its projectile where it stood
		if (t.def.extra.onDestroy) this.spawn(t.def.extra.onDestroy, t.x, t.y, 0, t);
		this.towers.splice(i, 1);
		this.towerByUid[t.uid] = undefined;
		this.makeshift(t, false);
		if (this.techBots.length) this.techBots = this.techBots.filter((b) => b !== t);
		this.buffsDirty = true;
		if (this.onEvent) this.onEvent("towerGone", t.uid, 0);
	}
	// BeastHandlerLeash: the handler's beasts, one per path (and a second where the
	// tier has one); an upgrade upgrades the beast where it stands
	syncLeash(t) {
		const pets = this.towers.filter((o) => o.parent === t.uid && o.def.extra.pet);
		for (const l of t.def.extra.leash) {
			const key = (l.def.extra.pet?.path ?? 0) * 2 + (l.second ? 1 : 0);
			const o = pets.find((p) => p.petKey === key);
			if (o) { if (o.def !== l.def) this.setDef(o, l.def); continue; }
			const at = this.petSpot(t, l.def, l.spot);
			if (!at) continue;
			this.addSubTower(l.def, at[0], at[1], t).petKey = key;
		}
	}
	// where a beast goes: on its area type (Water, Land; a bird anywhere, at the handler), within
	// maxDistance of the handler, where the most track is in its reach, then nearest the handler
	petSpot(t, def, s) {
		if (!s.area) return [t.x, t.y];
		const rr = (def.range || 30) ** 2;
		let best = null, bs = -Infinity;
		for (let dx = -s.max; dx <= s.max; dx += 4) for (let dy = -s.max; dy <= s.max; dy += 4) {
			const d = Math.hypot(dx, dy), x = t.x + dx, y = t.y + dy;
			if (d > s.max || d < s.min || Math.abs(x) > WORLD_X - 4 || Math.abs(y) > WORLD_Y - 4 || this.areaAt(x, y) !== s.area) continue;
			let n = 0;
			for (const p of this.livePaths) { const L = p.lut; for (let k = 0; k < L.length; k += 8) { const ex = L[k] - x, ey = L[k + 1] - y; if (ex * ex + ey * ey < rr) n++; } }
			if (n * 1000 - d > bs) { bs = n * 1000 - d; best = [x, y]; }
		}
		return best;
	}
	// a tower's model swapped in place (a beast's upgrade)
	setDef(o, def) {
		this.registerTower(def);
		o.attacks = this.attackStates(o, def, o.attacks);
		const old = o.abilities || [];
		o.abilities = def.abilities.map((a) => ({ def: a, readyAt: old.find((x) => x.def.id === a.id)?.readyAt ?? this.tick + (a.startOff ? a.frames : 0), activeUntil: -1 }));
		o.def = def;
		this.buffsDirty = true;
		this.trackCache.delete(o.uid);
		if (this.onEvent) this.onEvent("upgrade", o.uid, 0);
	}
	// a sub-tower (a sentry, the phoenix) made by tower `parent` at (x, y)
	subCount(t, ids) {
		let n = 0;
		for (const o of this.towers) if (o.parent === t.uid && ids.includes(o.def.base)) n++;
		return n;
	}
	addSubTower(def, x, y, parent) {
		this.registerTower(def);
		const t = this.addTower(def, x, y);
		t.spent = 0; t.parent = parent ? parent.uid : -1;
		if (parent) { t.target = Math.min(parent.target, Math.max(0, this.targetModes(t).length - 1)); t.owner = parent.owner; }
		return t;
	}
	// ---- co-op ----
	// Simulation.RemovePlayer: a player gone; their cash split evenly by the rest, their towers
	// (RedistributeTowers) to the others, the most worth first, each to whoever has the least
	// (a hero to one with none, if any); their area anyone's (see canPlace)
	playerLeft(p) {
		if (!this.present[p]) return;
		this.present[p] = false;
		const rest = [];
		for (let q = 0; q < this.players; q++) if (this.present[q]) rest.push(q);
		if (!rest.length) return;
		for (const q of rest) this.purse[q] += this.purse[p] / rest.length;
		this.purse[p] = 0; this.debtOf[p] = 0;
		const worth = new Map(rest.map((q) => [q, 0])), mine = [];
		for (const t of this.towers) if (t.owner === p && t.parent < 0) mine.push(t); else if (worth.has(t.owner)) worth.set(t.owner, worth.get(t.owner) + t.spent);
		mine.sort((a, b) => b.spent - a.spent || a.uid - b.uid);
		const give = (t, q) => {
			worth.set(q, worth.get(q) + t.spent);
			for (const o of this.towers) if (o === t || (o.owner === p && o.parent === t.uid)) o.owner = q;
		};
		for (const t of mine) {
			let to = -1;
			if (t.hero) to = rest.find((q) => !this.towers.some((o) => o.hero && o.owner === q)) ?? -1;
			if (to < 0) for (const q of rest) if (to < 0 || worth.get(q) < worth.get(to)) to = q;
			give(t, to);
		}
		// (sub-towers whose parent went: to the first left)
		for (const t of this.towers) if (t.owner === p) t.owner = rest[0];
	}
	// the build areas: a player builds in their own (CoopArea.player) and in any that is no
	// one's (free for all; a player gone)
	inCoopArea(x, y, p) {
		for (const a of this.coopAreas) {
			if (a.player !== p && a.player >= 0 && this.present[a.player]) continue;
			for (const poly of a.polys) if (pointInPoly(poly, x, y)) return true;
		}
		return false;
	}
	// AbilityModel: the player uses ability k of tower t. False while it cools
	// down or between rounds (unless it may). target: the tower an Overclock buffs
	// Tech Bots: the linked tower's abilities as soon as they're ready (with
	// Ambush Tech, only while a bloon is inside its circle)
	runTechBots() {
		const B = this.bloons;
		for (const bot of this.techBots) {
			const o = this.towerByUid[bot.techLink];
			if (!o) { bot.techLink = -1; continue; }
			const am = bot.techAmbush;
			if (am) {
				let inside = false;
				for (let i = 0; i < B.n && !inside; i++) if (B.alive[i]) { const dx = B.x[i] - am.x, dy = B.y[i] - am.y; inside = dx * dx + dy * dy <= am.r * am.r; }
				if (!inside) continue;
			}
			for (let k = 0; k < o.abilities.length; k++) if (this.tick >= o.abilities[k].readyAt) this.activateAbility(o, k);
		}
	}
	// whether an ability's attack has a bloon to fire at now (its target type's; a point, track
	// or random spot: any bloon on the map)
	abilityHasTarget(t, ad) {
		let mode = ad.grapple ? "Strong" : ad.moabOnly ? this.moabMode(t) : ad.targets[t.target] || ad.targets[0];
		if (ad.patterns.length || ad.heli) mode = "First";
		if (mode === "Independent") mode = ad.independent || "First";
		if (mode !== "First" && mode !== "Last" && mode !== "Close" && mode !== "Strong") return this.anyBloon();
		const o = ad.air && t.air ? t.air : t, ax = ad.noOffsets || o !== t ? o.x : t.x + ad.offset[0], ay = ad.noOffsets || o !== t ? o.y : t.y + ad.offset[1];
		return this.findTarget(t, { def: ad }, ax, ay, this.rangeOf(t, ad.range), mode) >= 0;
	}
	// whether ability k of t needs the player to pick a tower ("tower") or a point ("point") first
	abilityPick(t, k) {
		const e = t.abilities[k]?.def.effects;
		return e?.some((x) => x.k === "techLink") ? "tower" : e?.some((x) => x.k === "ambush") ? "point" : null;
	}
	activateAbility(t, k, target = null, point = null) {
		const ab = t.abilities[k];
		if (!ab) return false;
		const d = ab.def, now = this.tick;
		if (now < ab.readyAt || (!this.roundActive && !d.betweenRounds)) return false;
		// ActivateAttack cancelIfNoTargets (MOAB Assassin): nothing to fire at -> not used, no cooldown
		if (d.effects.some((e) => e.k === "attack" && e.cancelNoTarget && !e.attacks.some((ad) => this.abilityHasTarget(t, ad)))) return false;
		// AbilityCooldownScaleSupport (a Village or Mermonkey in range): cools x scale faster
		ab.readyAt = now + Math.round((d.frames * (this.mk.has("GlobalAbilityCooldowns") ? 0.97 : 1)) / (t.buffs.cooldown || 1));
		if (d.livesCost) this.lives = Math.max(1, this.lives - d.livesCost);
		if (d.fx && this.fxOut) this.fxOut.push(d.fx, t.x, t.y, 0);
		for (const e of d.effects) {
			switch (e.k) {
				// ActivateAttack: its attacks, fired at once (processOnActivate), for lifespan or one volley
				case "attack": {
					const atk = this.attackStates(t, { attacks: e.attacks }, null);
					for (const a of atk) for (const w of a.weapons) { w.last = -1e9; w.rateFrames = rateFrames(w.def.rate * t.buffs.rate); }
					t.abAttacks.push({ attacks: atk, until: now + Math.max(1, e.frames), oneShot: e.oneShot || e.frames <= 0, turnOff: e.turnOff, endOnRoundEnd: e.endOnRoundEnd });
					for (const a of e.attacks) for (const w of a.weapons) this.registerProjectiles(t.def, w.projectile);
					break;
				}
				// Turbo: attack rate x multiplier and extra damage, for lifespan
				case "turbo": t.temp.push({ until: now + e.frames, rate: e.mult, damage: e.damage }); break;
				// IncreaseRange
				case "range": t.temp.push({ until: now + e.frames, range: e.mult !== 1 ? e.mult : 0, rangeAdd: e.add }); break;
				// MonkeyFanClub: up to count Dart Monkeys (tier <= maxTier) in range, this one first, fire at reloadModifier
				case "fanClub": {
					const fans = this.towers.filter((o) => o.def.base === t.def.base && Math.max(...o.def.tiers.split("").map(Number)) <= e.maxTier && Math.hypot(o.x - t.x, o.y - t.y) <= e.range).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
					for (const o of [t, ...fans.filter((o) => o !== t)].slice(0, e.count + 1)) o.temp.push({ until: now + e.frames, rateSet: e.rate, pierce: e.pierce, damage: e.damage });
					break;
				}
				// AbilityDamageAll: every bloon on the map with (or without) the tags takes damage
				case "damageAll": {
					const B = this.bloons, bl = this.model.bloons;
					this.popOwner = t.uid;
					for (let i = 0, n = B.n; i < n; i++) {
						if (!B.alive[i] || Math.abs(B.x[i]) > WORLD_X || Math.abs(B.y[i]) > WORLD_Y) continue;
						const m = bl[B.type[i]], has = e.tags.some((tag) => m.tags.includes(tag));
						if (has === e.inclusive) this.damage(i, e.damage, true, 0);
					}
					this.popOwner = -1;
					break;
				}
				// ImfLoan: cash now, paid back from incomeRecoveryRate of income
				case "loan": this.cash += e.amount; this.debt += e.amount; this.debtRate = e.rate; break;
				// CallToArms: towers in range attack x multiplier faster with x multiplier pierce
				case "callToArms":
					for (const o of this.towers) if (Math.hypot(o.x - t.x, o.y - t.y) <= this.rangeOf(t, t.def.range) + o.def.radius) o.temp.push({ until: now + e.frames, rate: 1 / e.mult, pierceMult: e.mult });
					break;
				// Overclock: the chosen tower (else the nearest) attacks faster
				case "overclock": {
					let o = target;
					if (!o) { let bd = Infinity; for (const x of this.towers) { const dd = Math.hypot(x.x - t.x, x.y - t.y); if (x !== t && !x.def.isSubTower && dd < bd) { bd = dd; o = x; } } }
					if (o) o.temp.push({ until: now + e.frames, rate: e.rate });
					break;
				}
				// AbilityCreateTower: the phoenix
				case "tower": this.addSubTower(e.def, t.x, t.y, t); break;
				// the Tech Bot: link to the chosen tower with abilities (one at a time), unlink, the ambush circle
				case "techLink": if (target && target !== t && target.abilities.length && !this.techBots.includes(target)) t.techLink = target.uid; break;
				case "techUnlink": t.techLink = -1; t.techAmbush = null; break;
				case "ambush": t.techAmbush = point ? { x: point[0], y: point[1], r: e.radius } : null; break;
			}
		}
		this.buffsDirty = true;
		if (this.onEvent) this.onEvent("ability", t.uid, k);
		return true;
	}
	// ---- heroes ----
	heroLevel(t) { return t.hero ? t.hero.level : 0; }
	// XP still needed for the next level (Hero.GetXPToLevel), Infinity at the top
	heroXpToLevel(t) { const h = t.hero; return h && h.level < h.info.levels.length ? h.info.xp[h.level - 1] - h.xp : Infinity; }
	// Hero.AddXp: x xpScale, then every level it reaches (CheckForLevelUp)
	addHeroXp(t, xp) {
		const h = t.hero;
		if (!h || xp <= 0) return;
		h.xp += xp * h.info.xpScale;
		while (h.level < h.info.levels.length && h.xp >= h.info.xp[h.level - 1]) { h.xp -= h.info.xp[h.level - 1]; this.heroLevelUp(t); }
		if (h.level >= h.info.levels.length) h.xp = 0;
	}
	heroLevelUp(t) {
		const h = t.hero, def = h.info.levels[h.level];
		h.level++;
		this.registerTower(def);
		t.attacks = this.attackStates(t, def, t.attacks);
		const old = t.abilities;
		t.abilities = def.abilities.map((a) => ({ def: a, readyAt: old.find((o) => o.def.id === a.id)?.readyAt ?? this.tick + (a.startOff ? a.frames : 0), activeUntil: -1 }));
		t.def = def;
		this.buffsDirty = true;
		this.trackCache.delete(t.uid);
		if (this.onEvent) this.onEvent("heroLevel", t.uid, h.level);
	}
	// Hero.GetCostToLevelUp: the XP left x costPerXpToLevel, at least 11
	heroLevelCost(t) { const x = this.heroXpToLevel(t); return x === Infinity ? Infinity : Math.round(Math.max(11, x * t.hero.info.costPerXp) * this.rules.cost * (this.mk.has("Scholarships") ? 0.9 : 1)); }
	buyHeroLevel(t) {
		const c = this.heroLevelCost(t);
		if (c === Infinity || this.cash < c) return false;
		this.cash -= c;
		t.spent += c;
		t.hero.xp = 0;
		this.heroLevelUp(t);
		return true;
	}
	// projectile models of every tower placed so far, in one table (sub-towers' too)
	registerTower(def) {
		if (def.projectileBase !== undefined) return;
		this.projDefs ||= [];
		def.projectileBase = this.projDefs.length;
		for (const p of def.projectiles) {
			p.abs = def.projectileBase + p.id;
			if (p.follow && !p.follow.path) p.follow.path = new Path(p.follow.points, false);
		}
		this.projDefs.push(...def.projectiles);
		for (const st of def.subTowers || []) this.registerTower(st);
	}
	// (ability projectiles are compiled into the tower's own table already)
	registerProjectiles(def, p) { if (p.abs === undefined) this.registerTower(def); }
}
Sim.xy = new Float32Array(2);
