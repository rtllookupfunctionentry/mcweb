// Empty Garbage / Empty Chute (EmptyGarbageMinigame): the chute is full of
// bags and leaves (and in Storage a few odd things too); pull the lever down
// and hold it, the hatch at the bottom opens and everything falls out. Each
// pull pops the pile up a little and shakes the panel.
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";
import { wallsOf, outOfWall, outOfBox, stopInto } from "./bodies.js";

const GRAVITY = -12; // the game's Physics2D gravity
const R = 0.2938, R_SPECIAL = 0.4; // the bags' and leaves' circle colliders; the odd things, about
const MASS = 25;
const POP_S = 0.1; // how long a pull's pop lasts
const SHAKE = 0.03;
const OPEN_AT = 0.1; // the hatch opens with the lever this near the bottom
const GONE_Y = -3; // fallen out (below the hatch)
const SUB = 1 / 120, ITER = 4;
const MAX_PUSH = 0.02; // how far overlapping things are pushed apart in one go (Box2D's slow position fix)

class EmptyGarbageMinigame extends Minigame {
	static async extras(A, def) {
		const f = def.f, refs = [...f.GarbagePrefabs, ...f.LeafPrefabs, ...f.SpecialObjectPrefabs];
		const screens = await Promise.all(refs.map((r) => A.screen("mg:" + r.screen)));
		return Object.fromEntries(refs.map((r, i) => [r.screen, screens[i]]));
	}

	begin() {
		const f = this.f, ex = this.extras || {};
		const pivot = (this.pivot = this.node(f.VibratePivot));
		this.home = [pivot.m[4], pivot.m[5]];
		this.handle = this.node(f.Handle);
		this.bars = this.node(f.Bars);
		this.range = f.HandleRange;
		this.walls = wallsOf(this.s);
		const b = this.node(f.Blocker).box, e = this.node(f.Popper).box;
		this.blocker = [b[0] - b[2] / 2, b[1] - b[3] / 2, b[0] + b[2] / 2, b[1] + b[3] / 2];
		this.popArea = [e[0] - e[2] / 2, e[1] - e[3] / 2, e[0] + e[2] / 2, e[1] + e[3] / 2];
		// Bags and leaves, and in Storage (the second step) the three odd things.
		const kinds = [...f.GarbagePrefabs, ...f.LeafPrefabs].map((r) => r.screen);
		const specials = (this.task?.step ?? 0) > 0 ? f.SpecialObjectPrefabs.map((r) => r.screen) : [];
		const rnd = (a, b) => a + Math.random() * (b - a);
		this.objects = [];
		for (let i = 0; i < (f.NumObjects || 40); i++) {
			const key = i < specials.length ? specials[i] : kinds[Math.floor(Math.random() * kinds.length)];
			const s = new UiScene(this.app.ui, ex[key]);
			s.root.on = true;
			const c = s.root.circ;
			this.objects.push({
				s,
				r: c ? c[2] : R_SPECIAL,
				off: c ? c[0] : 0, // the collider sits a little off the picture's centre
				pos: [rnd(f.SpawnRange.min.x, f.SpawnRange.max.x), rnd(f.SpawnRange.min.y, f.SpawnRange.max.y)],
				vel: [0, 0],
				rot: rnd(0, 360),
				z: rnd(-0.5, 0.5),
			});
		}
		this.open = false;
		this.popT = 0;
		this.finished = false;
		this.grinding = false;
		this.shaking = null;
	}

	grab() { return [this.handle]; }

	// Pulling the lever: a pop and the panel shaking from where it is (pulls in
	// quick succession start from a shaken spot, so the panel can wander).
	press(x, y, held) {
		if (held !== this.handle || this.state !== "open") return;
		this.sound(this.f.LeverDown);
		this.popT = POP_S;
		this.shaking = [this.pivot.local?.[4] ?? this.home[0], this.pivot.local?.[5] ?? this.home[1]];
	}

	release(x, y, held) {
		if (held !== this.handle) return;
		this.sound(this.f.LeverUp);
		this.stopGrinding();
	}

	stopGrinding() {
		this.open = false;
		this.shaking = null;
		this.place(this.pivot, ...this.home);
		if (this.grinding) {
			this.grinding = false;
			this.stopSound(this.f.GrinderLoop);
			this.sound(this.f.GrinderEnd);
		}
	}

	place(n, x, y) { n.local = [n.m[0], n.m[1], n.m[2], n.m[3], x, y]; }

	update(dt) {
		const h = this.handle, r = this.range;
		let y = h.local?.[5] ?? h.m[5];
		if (this.held === h && this.pointer && this.state === "open" && !this.finished) {
			y = Math.max(r.min, Math.min(r.max, this.pointerIn(h)[1]));
			const down = (y - r.min) / (r.max - r.min) <= OPEN_AT;
			if (down && !this.open) {
				this.open = true;
				this.grinding = true;
				this.sound(this.f.GrinderStart);
				this.sound(this.f.GrinderLoop, { loop: true, volume: 0.8 });
			}
			if (this.open && this.objects.every((o) => o.pos[1] < GONE_Y)) {
				this.finished = true;
				this.stopGrinding();
				this.nextStep();
				this.closeSoon();
			}
		} else if (y < r.max) y = Math.min(r.max, y + (r.max - y) * Math.min(1, dt * 15) + dt); // springs back up
		this.place(h, h.m[4], y);
		// The bars between the handle and its base flip over as it comes down.
		const b = this.bars, k = (2 * (y - r.min)) / (r.max - r.min) - 1;
		b.local = [b.m[0], b.m[1], b.m[2] * k, b.m[3] * k, b.m[4], b.m[5]];
		if (this.shaking) {
			const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * SHAKE;
			this.place(this.pivot, this.shaking[0] + Math.cos(a) * d, this.shaking[1] + Math.sin(a) * d);
		}
		for (let left = dt; left > 0; left -= SUB) this.physics(Math.min(SUB, left));
		this.popT = Math.max(0, this.popT - dt);
	}

	// Falling and piling up, as Box2D does it: overlaps are pushed apart a
	// little at a time without adding speed, and things that meet stop moving
	// into each other (the default material doesn't bounce).
	physics(h) {
		const objs = this.objects.filter((o) => o.pos[1] > -8);
		for (const o of objs) {
			let ay = GRAVITY;
			// The pop: AreaEffector2D, 1000 up give or take 1000, on each in its box.
			if (this.popT > 0 && inBox(o.pos, this.popArea)) ay += (1000 + (Math.random() * 2 - 1) * 1000) / MASS;
			o.vel[1] += ay * h;
			o.pos[0] += o.vel[0] * h;
			o.pos[1] += o.vel[1] * h;
			o.rot -= ((o.vel[0] * h) / o.r) * (180 / Math.PI); // rolling
		}
		for (let it = 0; it < ITER; it++) {
			for (let i = 0; i < objs.length; i++) {
				const a = objs[i];
				for (let j = i + 1; j < objs.length; j++) {
					const b = objs[j], dx = b.pos[0] - a.pos[0], dy = b.pos[1] - a.pos[1], min = a.r + b.r;
					if (Math.abs(dx) >= min || Math.abs(dy) >= min) continue;
					const d = Math.hypot(dx, dy);
					if (d >= min || d < 1e-9) continue;
					const nx = dx / d, ny = dy / d, push = Math.min(MAX_PUSH, min - d) / 2;
					a.pos[0] -= nx * push;
					a.pos[1] -= ny * push;
					b.pos[0] += nx * push;
					b.pos[1] += ny * push;
					const vn = (b.vel[0] - a.vel[0]) * nx + (b.vel[1] - a.vel[1]) * ny;
					if (vn < 0) {
						a.vel[0] += (vn * nx) / 2;
						a.vel[1] += (vn * ny) / 2;
						b.vel[0] -= (vn * nx) / 2;
						b.vel[1] -= (vn * ny) / 2;
					}
				}
				for (const w of this.walls) stopInto(a.vel, outOfWall(a.pos, a.r, w));
				if (!this.open) stopInto(a.vel, outOfBox(a.pos, a.r, this.blocker));
			}
		}
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.objects) return;
		const root = this.s.root, m = root.world;
		// Shown only inside the chute (the objects' sprite mask).
		const clip = this.s.boundsOf(this.s.get("ShakePivot/Background/Mask"));
		for (const o of this.objects) {
			if (o.pos[1] < -8) continue;
			const a = (o.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
			// The collider's centre is where it sits; the picture is drawn round it.
			const x = o.pos[0] - c * o.off, y = o.pos[1] - s * o.off;
			o.s.draw({ m: mul(m, [c, s, -s, c, x, y]), z: root.wz + o.z, clip });
		}
	}

	onClose() { this.stopGrinding(); }
}

const inBox = (p, b) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

registerMinigame("EmptyGarbageMinigame", EmptyGarbageMinigame);
