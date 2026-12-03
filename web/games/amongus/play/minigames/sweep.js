// Calibrate Distributor (SweepMinigame): three dials spin one at a time;
// press each one's button while its sweeper passes the contact (the contact
// lights up). A miss starts over from the first.
import { Minigame, registerMinigame } from "../minigame.js";

const HIT_DEG = 13; // within this of the contact counts

class SweepMinigame extends Minigame {
	begin() {
		this.spinners = this.nodes(this.f.Spinners);
		this.shadows = this.nodes(this.f.Shadows);
		this.lights = this.nodes(this.f.Lights);
		// Each gauge's mask (its "New Sprite Mask").
		this.gauges = this.nodes(this.f.Gauges).map((g) => g.kids.find((k) => typeof k.mk === "string"));
		this.buttons = ["calibratorButton", "calibratorButton (1)", "calibratorButton (2)"].map((p) => this.s.get(p));
		this.rate = this.f.SpinRate ?? 90;
		this.reset();
	}

	reset() {
		this.idx = 0;
		this.timer = 1 + Math.random() * 49;
		for (const l of this.lights) l.srOff = true;
		this.spinners.forEach((_, i) => this.turn(i, Math.random() * 360));
	}

	// How far the dial being set is from its contact, in degrees.
	off() {
		const a = (((this.timer * this.rate) % 360) + 360) % 360;
		return a <= 180 ? a : 360 - a;
	}

	grab() { return this.buttons; }

	press(x, y, held) {
		const i = this.buttons.indexOf(held);
		if (i !== this.idx || this.state !== "open") return;
		if (this.off() < HIT_DEG) {
			this.sound(this.f.AcceptSound);
			this.turn(i, 0);
			this.lights[i].srOff = false;
			if (++this.idx >= this.spinners.length) {
				this.nextStep();
				this.closeSoon();
			}
		} else {
			this.sound(this.f.RejectSound);
			this.reset();
		}
	}

	turn(i, deg) {
		const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
		for (const n of [this.spinners[i], this.shadows[i]]) if (n) n.local = [c, s, -s, c, n.m[4], n.m[5]];
	}

	update(dt) {
		// Fast at first, easing to its normal speed over half a minute.
		this.timer += dt * Math.min(2, Math.max(1, 2 - this.timer / 30));
		if (this.idx < this.spinners.length && this.state === "open") {
			const near = this.off() < HIT_DEG;
			this.turn(this.idx, this.timer * this.rate);
			this.lights[this.idx].srOff = !near;
		}
		this.gauges.forEach((g, i) => {
			let v = i < this.idx ? 0.95 : i > this.idx ? 0.05 : this.off() < HIT_DEG ? 0.9 : 0.1;
			v += (noise(i, this.t * 51) - 0.5) * 0.025;
			this.gauge(g, v);
		});
	}
}

// Smooth noise in 0..1 along t (one track per row).
function noise(row, t) {
	const h = (n) => { const x = Math.sin(n * 127.1 + row * 311.7) * 43758.5453; return x - Math.floor(x); };
	const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
	return h(i) * (1 - u) + h(i + 1) * u;
}

registerMinigame("SweepMinigame", SweepMinigame);
