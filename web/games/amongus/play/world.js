// A map ready to play: its sprites (seasonal and freeplay-only ones sorted
// out), walls, shadow lines and the lobby's starfield.
import { Walls } from "./geom.js";

// Seasonal decorations (the game's DateHide): [month, day, hour] start and
// end, yearly or between two years. Local time, like the game.
export function dateShown([m0, d0, h0, m1, d1, h1, yearly, y0, y1], now = new Date()) {
	const key = (y, m, d, h) => ((y * 13 + m) * 32 + d) * 24 + h;
	if (yearly) {
		const here = key(0, now.getMonth() + 1, now.getDate(), now.getHours());
		const a = key(0, m0, d0, h0), b = key(0, m1, d1, h1);
		return a <= b ? here >= a && here < b : here >= a || here < b;
	}
	const here = key(now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours());
	return here >= key(y0, m0, d0, h0) && here < key(y1, m1, d1, h1);
}

// A usable thing in reach (Console.SetOutline): a yellow outline, and the
// one Use would pick also turns yellow (the outline material's add colour).
const YELLOW = 0xff04ebff; // Color.yellow, packed
const OUTLINE_TEXELS = 1;

const tintOf = (c) => (c ? ((Math.round(c[3] * 255) << 24) | (Math.round(c[2] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[0] * 255)) >>> 0 : undefined);

// The frame of an animation at time t (seconds).
export function frameAt(anim, t) {
	return anim.frames[frameIndex(anim, t)];
}

// Which frame of a clip shows at t.
export function frameIndex(anim, t) {
	const local = anim.loop ? t % (anim.length || 1) : Math.min(t, anim.length);
	let k = 0;
	while (k + 1 < anim.times.length && anim.times[k + 1] <= local) k++;
	return k;
}

export class World {
	constructor(A, map, { freeplay = false } = {}) {
		this.A = A;
		this.map = map;
		// Colliders of seasonal decorations count only while they're shown.
		const datedSegs = (shadow) => (map.dated || []).filter((d) => d.shadow === shadow && dateShown(d.when)).flatMap((d) => d.segs);
		this.baseWalls = [...map.walls, ...datedSegs(false)];
		this.baseShadows = [...map.shadows, ...datedSegs(true)];
		this.walls = new Walls(this.baseWalls);
		this.shadows = new Walls(this.baseShadows);
		this.layers = map.layers
			.filter((l) => (!l.when || dateShown(l.when)) && (freeplay || !l.freeplay))
			.map((l) => ({ ...l, tint: tintOf(l.c), sprite: A.sprite(l.s), anim: l.anim && A.manifest.anims[l.anim] }))
			.filter((l) => l.sprite);
		this.meshes = (map.meshes || []).flatMap(meshParts);
		this.stars = map.stars ? makeStars(map.stars) : null;
		this.byPath = new Map(this.layers.filter((l) => l.o).map((l) => [l.o, l]));
		this.lit = new Map(); // layer path -> true for the main target
		this.t = 0;
		// Clips with sound events (the engines' steam and sparks), and steam
		// that puffs again after a pause (SteamBehaviour).
		this.sounding = this.layers.filter((l) => l.anim && (l.sounds || l.replay));
		for (const l of this.sounding) if (l.replay) { l.t0 = 0; l.wait = between(l.replay); }
		this.fired = []; // [layer, event name] this step
	}

	// The things to outline this frame: object path -> whether it's the one Use picks.
	highlight(lit) { this.lit = lit; }

	// The doors shut now (map.doors entries): they keep players out and block
	// sight until they open again.
	setDoors(shut) {
		this.sabShut = shut;
		this.rebuildDoors();
	}
	// Decontamination's doors shut now (doors.js), on top of the sabotaged ones.
	setDeconShut(shut) {
		this.deconShut = shut;
		this.rebuildDoors();
	}
	rebuildDoors() {
		const shut = [...(this.sabShut || []), ...(this.deconShut || [])];
		this.walls = new Walls([...this.baseWalls, ...shut.flatMap((d) => d.segs)]);
		this.shadows = new Walls([...this.baseShadows, ...shut.flatMap((d) => d.shadow || [])]);
	}
	// A sprite not drawn (an open door on MIRA HQ), or drawn again.
	hideLayer(path, hide) {
		for (const l of this.layers) if (l.o === path || l.o?.startsWith(path + "/")) l.hide = hide;
	}

	// A door shutting or opening, a vent opening: the object's sprite plays
	// that clip once and stays on the last frame.
	playLayer(path, key) {
		const l = this.byPath.get(path), anim = this.A.manifest.anims[key];
		if (!l || !anim) return;
		l.anim = anim;
		l.t0 = this.t;
	}

	// Where player k of n starts: the lobby's spawn points, or a ring on a ship
	// (around the meeting table after a meeting) as ShipStatus.SpawnPlayer
	// places it, +0.3636 up. The ring runs right along the cafeteria table's
	// collider, which the game's physics pushes players off; here a spot is
	// moved out from the ring's centre until the player's feet are clear.
	// feet, radius: the player's collider (main.js).
	spawnAt(k, n, { meeting = false, feet = -0.2545, radius = 0.1564 } = {}) {
		const m = this.map;
		if (m.spawns?.length) {
			const s = m.spawns[k % m.spawns.length];
			return [s.x, s.y];
		}
		const c = (meeting && m.meeting) || m.spawn, r = m.spawn.r ?? 1;
		const a = Math.PI / 2 - (k / Math.max(1, n)) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
		let x = c.x + dx * r, y = c.y + dy * r + 0.3636;
		for (let i = 0; i < 40 && this.wallGap(x, y + feet) < radius + 0.04; i++) { x += dx * 0.05; y += dy * 0.05; }
		return [x, y];
	}

	// How far (x, y) is from the nearest wall, up to 1.
	wallGap(x, y) {
		const s = this.walls.segs;
		let best = 1;
		for (const i of this.walls.near(x - 1, y - 1, x + 1, y + 1)) {
			const x1 = s[i], y1 = s[i + 1], ex = s[i + 2] - x1, ey = s[i + 3] - y1;
			const t = Math.max(0, Math.min(1, ((x - x1) * ex + (y - y1) * ey) / (ex * ex + ey * ey || 1)));
			best = Math.min(best, Math.hypot(x - x1 - t * ex, y - y1 - t * ey));
		}
		return best;
	}

	step(dt) {
		const t = this.t;
		this.t += dt;
		if (this.stars) moveStars(this.stars, dt);
		this.fired = [];
		for (const l of this.sounding) {
			const anim = l.anim;
			if (l.replay && this.t - l.t0 >= anim.length + l.wait) { l.t0 = this.t; l.wait = between(l.replay); }
			const a = t - (l.t0 || 0), b = this.t - (l.t0 || 0);
			for (const [et, name] of anim.events || []) {
				const hit = anim.loop ? Math.floor((b - et) / anim.length) > Math.floor((a - et) / anim.length) : a < et && et <= b;
				if (hit) this.fired.push([l, name]);
			}
		}
	}

	draw(gfx) {
		const s = this.stars;
		if (s) {
			const white = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };
			for (let i = 0; i < s.x.length; i++) gfx.sprite(white, { x: s.ox + s.x[i], y: s.oy + s.y[i], z: s.z, scale: s.r[i] * 2, tint: s.tint[i] });
		}
		for (const p of this.meshes) gfx.sprite(p.s, p);
		for (const l of this.layers) {
			if (l.hide) continue;
			if (l.anim) l.sprite = this.A.sprite(frameAt(l.anim, this.t - (l.t0 || 0))) || l.sprite;
			// lit: true / false, or { main, c } in another colour (vents: red).
			const v = l.o && this.lit.get(l.o);
			if (v == null) { gfx.sprite(l.sprite, l); continue; }
			const c = v.c ?? YELLOW, main = v.main ?? v;
			gfx.sprite(l.sprite, { ...l, outline: [OUTLINE_TEXELS, 0, 0, 0], body: c, back: main ? c : 0 });
		}
	}
}

const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

// A vertex-coloured mesh (map.meshes: the Skeld's hull) as sprites of its
// triangles, a few thousand to each, in its own colours.
const MESH_PART = 2048;
function meshParts(h) {
	const parts = [], n = h.idx.length / 3;
	const cols = h.pal.map(([r, g, b, a]) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0);
	for (let t0 = 0; t0 < n; t0 += MESH_PART) {
		const t1 = Math.min(n, t0 + MESH_PART), tris = new Float32Array((t1 - t0) * 12), vcolors = new Uint32Array((t1 - t0) * 3);
		for (let t = t0, k = 0; t < t1; t++) {
			for (let j = 0; j < 3; j++, k++) {
				const v = h.idx[t * 3 + j];
				tris[k * 4] = h.pts[v * 2];
				tris[k * 4 + 1] = h.pts[v * 2 + 1];
				vcolors[k] = cols[h.ci[v]];
			}
		}
		parts.push({ s: { tex: null, tris, vcolors }, m: h.m, z: h.z });
	}
	return parts;
}

// The lobby's starfield (StarGen): stars of random size drift along Direction
// at their own rate and wrap around a Width x Length box.
function makeStars(d) {
	const n = d.n || 0, rnd = Math.random;
	const s = { ox: d.x, oy: d.y, z: d.z, w: d.width, l: d.length, dir: d.dir, x: new Float32Array(n), y: new Float32Array(n), r: new Float32Array(n), rate: new Float32Array(n), tint: new Uint32Array(n) };
	for (let i = 0; i < n; i++) {
		s.x[i] = (rnd() - 0.5) * d.width;
		s.y[i] = (rnd() - 0.5) * d.length;
		s.r[i] = (0.25 + rnd() * 0.75) * d.maxR;
		s.rate[i] = d.rates[0] + rnd() * (d.rates[1] - d.rates[0]);
		s.tint[i] = ((Math.round(80 + 175 * (s.rate[i] / d.rates[1])) << 24) | 0xffffff) >>> 0;
	}
	return s;
}

// Speed per unit of rate, in units a second: Direction's length is in the
// game's own units, so this is tuned by eye (TODO: check against the game).
const STAR_SPEED = 1 / 30;

function moveStars(s, dt) {
	const [dx, dy] = s.dir, hw = s.w / 2, hl = s.l / 2;
	for (let i = 0; i < s.x.length; i++) {
		s.x[i] += dx * s.rate[i] * STAR_SPEED * dt;
		s.y[i] += dy * s.rate[i] * STAR_SPEED * dt;
		if (s.y[i] < -hl) s.y[i] += s.l; else if (s.y[i] > hl) s.y[i] -= s.l;
		if (s.x[i] < -hw) s.x[i] += s.w; else if (s.x[i] > hw) s.x[i] -= s.w;
	}
}
