// Align Telescope (TelescopeGame): a round view of space with a reticle in
// the middle and, in the circle below, the object to find. Drag the sky
// around; the scanner beeps faster the nearer the object is to the reticle.
// Get it under the reticle and the reticle goes green: done.
import { Minigame, registerMinigame } from "../minigame.js";
import { gradients } from "../cutscenes.js";
import { pack } from "../text.js";

const SKY = 7.5; // how far the sky can be dragged each way (guess: keeps every object reachable)
const FAR = 10; // distance at which the beeps are slowest (guess)
const GREEN = [0, 1, 0, 1];
// StarGen's settings aren't packed: a guess at its look.
const STARS = 260, STAR_R = 0.045;

class TelescopeGame extends Minigame {
	begin() {
		this.sky = this.node(this.f.Background);
		this.items = this.nodes(this.f.Items);
		this.display = this.node(this.f.ItemDisplay);
		this.reticle = this.node(this.f.Reticle);
		this.reticleImg = this.node(this.f.ReticleImage);
		this.field = this.s.get("BlackBg/starfield");
		this.view = this.s.get("AreaMask");
		const ms = this.A.sprite(this.view.mk);
		this.view.box = [0, 0, ms ? ms.w : 5.9, ms ? ms.h : 5.9]; // where a drag starts
		this.target = this.items[Math.floor(Math.random() * this.items.length)];
		this.display.sprite = this.target.sr.s;
		this.pos = [this.sky.m[4], this.sky.m[5]];
		this.place();
		this.found = false;
		this.stars = Array.from({ length: STARS }, () => ({ x: (Math.random() - 0.5) * 20, y: (Math.random() - 0.5) * 20, r: STAR_R * (0.3 + Math.random() * 0.7) }));
		this.start(this.blips());
	}

	place() { const m = this.sky.m; this.sky.local = [m[0], m[1], m[2], m[3], this.pos[0], this.pos[1]]; }

	// The target's offset from the reticle, in panel units.
	gap() {
		const t = this.target, r = this.reticle;
		return [this.pos[0] + t.m[4] + t.box[0] - (r.m[4] + r.box[0]), this.pos[1] + t.m[5] + t.box[1] - (r.m[5] + r.box[1])];
	}

	// RunBlipSound: a beep, then a wait from BlipDelay by how far off it is.
	*blips() {
		const d = this.f.BlipDelay || { min: 0.01, max: 1 };
		while (!this.found) {
			this.sound(this.f.BlipSound);
			const [dx, dy] = this.gap();
			yield d.min + (d.max - d.min) * Math.min(1, Math.hypot(dx, dy) / FAR);
		}
	}

	grab() { return this.found ? [] : [this.view]; }

	press(x, y) { this.from = [x, y, ...this.pos]; }

	drag(x, y) {
		if (!this.from || this.found || this.state !== "open") return;
		const f = this.from;
		this.pos = [clamp(f[2] + x - f[0], -SKY, SKY), clamp(f[3] + y - f[1], -SKY, SKY)];
		this.place();
		// Its collider touching the reticle's.
		const [dx, dy] = this.gap(), t = this.target.box, r = this.reticle.box;
		if (Math.abs(dx) < (t[2] + r[2]) / 2 && Math.abs(dy) < (t[3] + r[3]) / 2) this.find();
	}

	release() { this.from = null; }

	find() {
		this.found = true;
		this.held = null;
		this.sound(this.f.BlipSound);
		this.start(this.blinky());
	}

	// CoBlinky: the reticle flashes green, then it's done (timing guessed).
	*blinky() {
		for (let i = 0; i < 3; i++) {
			this.reticleImg.color = GREEN;
			yield 0.1;
			this.reticleImg.color = null;
			yield 0.1;
		}
		this.reticleImg.color = GREEN;
		this.nextStep();
		this.closeSoon();
	}

	draw() {
		super.draw();
		// StarGen's stars, fixed on the sky (they move with it), inside the view.
		const n = this.field, m = n.world, gfx = this.app.ui.gfx;
		if (!m || this.state === "closed") return;
		const clip = this.s.boundsOf(this.view), dot = gradients(gfx).dot, tint = pack([1, 1, 1, 1]);
		for (const s of this.stars) {
			const x = m[0] * s.x + m[2] * s.y + m[4], y = m[1] * s.x + m[3] * s.y + m[5];
			if (clip && (x < clip[0] - 0.1 || x > clip[2] + 0.1 || y < clip[1] - 0.1 || y > clip[3] + 0.1)) continue;
			gfx.sprite(dot, { hud: true, m: [s.r, 0, 0, s.r, x, y], z: n.wz, tint, clip });
		}
	}
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

registerMinigame("TelescopeGame", TelescopeGame);
