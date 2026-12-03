// Clean O2 Filter (LeafMinigame): leaves drift and spin inside the filter,
// bouncing off its walls (they pass over each other: the game's UI layer
// doesn't collide with itself); drag each one out through the
// opening on the left and let go, and the vent sucks it away.
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";
import { wallsOf, outOfWall } from "./bodies.js";

const R = 0.3; // a leaf as a ball, for bumping into the walls
const DRAG = 1; // Rigidbody2D linear drag
const SPIN_DRAG = 0.005; // and angular drag
const GONE_X = -2.5; // let go past this and it's sucked out
const MAX_PULL = 3; // a held leaf heads for the pointer at up to this speed
const SUB = 1 / 120; // physics step

// The leaf pictures come round in a shuffled bag (RandomFill), shared by every visit.
let bag = [];

class LeafMinigame extends Minigame {
	static async extras(A, def) { return { leaf: await A.screen("mg:" + def.f.LeafPrefab.screen) }; }

	begin() {
		const lf = this.A.manifest.values.minigames[this.f.LeafPrefab.screen]?.f || {};
		const area = this.f.ValidArea, spin = lf.SpinSpeed || { min: -45, max: 45 }, vel = lf.StartVel;
		const rnd = (a, b) => a + Math.random() * (b - a);
		const n = this.task ? this.task.def.steps - this.task.step : 6;
		this.leaves = [];
		for (let i = 0; i < n; i++) {
			if (!bag.length) bag = shuffle([...(lf.Images || [])]);
			const s = new UiScene(this.app.ui, this.extras.leaf);
			s.root.on = true;
			s.root.sprite = bag.pop()?.sprite;
			this.leaves.push({
				s,
				pos: [rnd(area.min.x, area.max.x), rnd(area.min.y, area.max.y)],
				vel: vel ? [rnd(vel.min.x, vel.max.x), rnd(vel.min.y, vel.max.y)] : [0, 0],
				rot: 0,
				spin: rnd(spin.min, spin.max),
			});
		}
		this.walls = wallsOf(this.s);
		this.arrows = this.f.Arrows.map((r) => r.node);
		this.held = null;
	}

	// Front first: the last drawn is on top.
	grab() { return this.leaves.map((l) => l.s.root).reverse(); }

	leafOf(node) { return this.leaves.find((l) => l.s.root === node); }

	press(x, y, node) {
		if (!this.leafOf(node) || this.state !== "open") return;
		this.sound(pick(this.f.LeaveSounds));
		this.arrows.forEach((p, j) => this.s.play(p, this.f.Active[j]?.anim));
	}

	release(x, y, node) {
		if (!this.leafOf(node)) return;
		this.arrows.forEach((p, j) => { this.s.play(p, this.f.Inactive[j]?.anim || null).sprite = null; });
	}

	update(dt) {
		const held = this.leafOf(this.held);
		if (held && this.pointer && this.state === "open") {
			// The pointer in the panel's own units (where the leaves are).
			const [px, py] = this.s.toParent(this.s.get("Background"), this.pointer[0], this.pointer[1] + this.y);
			const dx = px - held.pos[0], dy = py - held.pos[1], d = Math.hypot(dx, dy);
			const v = d > 1e-6 ? Math.min(MAX_PULL, d * MAX_PULL) / d : 0;
			held.vel = [dx * v, dy * v];
		}
		for (let left = dt; left > 0; left -= SUB) this.physics(Math.min(SUB, left));
		for (const l of [...this.leaves]) {
			if (l === held || l.pos[0] >= GONE_X) continue;
			this.leaves.splice(this.leaves.indexOf(l), 1);
			this.sound(pick(this.f.SuckSounds));
			if (this.nextStep()) {
				this.sound(pick(this.f.SuckSounds));
				this.arrows.forEach((p, j) => this.s.play(p, this.f.Complete[j]?.anim));
				this.closeSoon();
			}
		}
	}

	physics(h) {
		const k = 1 / (1 + DRAG * h);
		for (const l of this.leaves) {
			l.vel[0] *= k;
			l.vel[1] *= k;
			l.pos[0] += l.vel[0] * h;
			l.pos[1] += l.vel[1] * h;
			l.spin /= 1 + SPIN_DRAG * h;
			l.rot += l.spin * h;
			// Off the walls, bouncing straight back (the "Bouncy" material).
			for (const w of this.walls) {
				const n = outOfWall(l.pos, R, w);
				if (!n) continue;
				const [nx, ny] = n, vn = l.vel[0] * nx + l.vel[1] * ny;
				if (vn < 0) l.vel = [l.vel[0] - 2 * vn * nx, l.vel[1] - 2 * vn * ny];
			}
		}
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.leaves) return;
		const root = this.s.root, m = root.world, z = root.wz - 1;
		// Shown only inside the filter's background (the leaves' sprite mask).
		const clip = this.s.boundsOf(this.s.get("Background"));
		for (const l of this.leaves) {
			const r = (l.rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
			l.s.draw({ m: mul(m, [c, s, -s, c, l.pos[0], l.pos[1]]), z, clip });
		}
	}
}

const pick = (list) => list?.[Math.floor(Math.random() * list.length)];

function shuffle(a) {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

registerMinigame("LeafMinigame", LeafMinigame);
