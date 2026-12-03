// Stabilize Steering (NavigationMinigame): the target sits off centre with
// white lines through it; drag (or just click) it to the middle.
import { Minigame, registerMinigame } from "../minigame.js";

const DONE_R = 0.05; // this near the middle counts
const LINE_W = 0.05;
const LINE = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };

class NavigationMinigame extends Minigame {
	begin() {
		this.box = this.node(this.f.hitbox);
		this.target = this.node(this.f.CrossHairImage);
		this.half = [this.box.m[0] / 2, this.box.m[3] / 2];
		const bg = this.s.get("Background"), s = this.A.sprite(bg.mk || bg.sr?.s);
		this.radius = s ? Math.min(s.w, s.h) / 2 : this.half[0];
		// Somewhere well off the middle.
		const a = Math.random() * Math.PI * 2, d = 1 + Math.random() * 0.8;
		this.place(Math.cos(a) * d, Math.sin(a) * d);
		this.done = false;
	}

	place(x, y) {
		this.pos = [x, y];
		const t = this.target;
		t.local = [t.m[0], t.m[1], t.m[2], t.m[3], x, y];
	}

	grab() { return [this.box]; }

	// A plain click counts too: the target jumps to where it was pressed.
	press() { this.follow(); }

	update() { this.follow(); }

	follow() {
		if (this.done || this.held !== this.box || !this.pointer || this.state !== "open") return;
		const [x, y] = this.pointerIn(this.target);
		this.place(Math.max(-this.half[0], Math.min(this.half[0], x)), Math.max(-this.half[1], Math.min(this.half[1], y)));
		if (Math.hypot(x, y) < DONE_R) {
			this.done = true;
			this.place(0, 0);
			this.nextStep();
			this.closeSoon();
		}
	}

	draw() {
		super.draw();
		if (this.done || this.state === "closed" || !this.target.world) return;
		// The lines through the target, across the round screen.
		const { gfx } = this.app.ui, m = this.s.root.world, z = this.target.wz + 0.01, R = this.radius;
		const [x, y] = this.pos;
		const along = (cx, cy, dx, dy, len) => gfx.sprite(LINE, { hud: true, m: mul(m, [dx * len, dy * len, -dy * LINE_W, dx * LINE_W, cx, cy]), z });
		const hx = Math.sqrt(Math.max(0, R * R - y * y)), vy = Math.sqrt(Math.max(0, R * R - x * x));
		along(0, y, 1, 0, hx * 2);
		along(x, 0, 0, 1, vy * 2);
	}
}

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

registerMinigame("NavigationMinigame", NavigationMinigame);
