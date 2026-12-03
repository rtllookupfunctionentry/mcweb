// Comms Sabotaged's radio (TuneRadioMinigame): turn the dial until the lower
// line is as clean as the upper one; let go there and comms are back. The
// further off the dial is, the noisier the line and the louder the static
// over the radio.
import { Minigame, registerMinigame } from "../minigame.js";
import { RadioWave } from "./waves.js";

const RED_DIM = [0.35, 0, 0, 1];

class TuneRadioMinigame extends Minigame {
	begin() {
		const f = this.f, N = this.A.manifest.values.minigames[this.key]?.nodes || {};
		this.dial = this.node(f.dial);
		const db = N[f.dial.node].DialBehaviour;
		this.range = db.DialRange;
		this.dialTop = this.s.get(db.DialTrans.node);
		this.dialShadow = this.s.get(db.DialShadTrans.node);
		this.value = db.Value || 0;
		this.engaged = false;
		this.red = this.node(f.redLight);
		this.redColor = this.red.sr.c;
		this.target = this.s.get("TopCurve");
		this.signal = new RadioWave(this.node(f.actualSignal), N[f.actualSignal.node].RadioWaveBehaviour);
		this.clean = new RadioWave(this.target, N.TopCurve.RadioWaveBehaviour);
		// Somewhere on the dial, not where it starts.
		const w = this.range.max - this.range.min;
		do this.goal = this.range.min + Math.random() * w;
		while (this.noiseAt(this.value) <= f.Tolerance * 2);
		this.finished = false;
		this.radio = this.sound(f.RadioSound, { loop: true, volume: 0 });
		this.hiss = this.sound(f.StaticSound, { loop: true, volume: 1 });
		this.turn(this.value);
	}

	get active() { return this.app.sab?.k === "comms"; }

	noiseAt(v) { return Math.min(1, Math.abs((this.goal - v) / (this.range.max - this.range.min)) * 2); }

	grab() { return [this.dial]; }

	// DialBehaviour: dragged, the dial's top turns toward the pointer (degrees
	// from straight up, left positive) within its range.
	drag(x, y, held) {
		if (held !== this.dial || this.finished) return;
		const p = this.pointerIn(this.dial);
		if (!p) return;
		const dx = p[0] - this.dial.m[4], dy = p[1] - this.dial.m[5];
		if (Math.hypot(dx, dy) < 1e-3) return;
		const a = (Math.atan2(-dx, dy) * 180) / Math.PI;
		this.turn(Math.min(this.range.max, Math.max(this.range.min, a)));
		this.engaged = true;
	}

	press(x, y, held) { if (held === this.dial) this.drag(x, y, held); }
	release() { this.engaged = false; }

	turn(deg) {
		this.value = deg;
		const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
		for (const n of [this.dialTop, this.dialShadow]) n.local = [c, s, -s, c, n.m[4], n.m[5]];
	}

	update(dt) {
		this.signal.step(dt);
		this.clean.step(dt);
		if (this.finished) return;
		if (!this.active) { this.finished = true; this.closeSoon(0.75); return; }
		const noise = this.noiseAt(this.value);
		this.signal.noise = noise;
		if (this.radio) this.radio.volume = 1 - noise;
		if (this.hiss) this.hiss.volume = noise;
		if (noise <= this.f.Tolerance) {
			this.red.color = RED_DIM;
			// Tuned, and let go: comms are back.
			if (!this.engaged && this.state === "open") {
				this.finished = true;
				this.app.fix?.({ k: "comms", c: this.consoleId });
				this.closeSoon(0.75);
			}
		} else this.red.color = this.redColor;
	}

	draw() {
		if (this.state !== "closed") {
			const gfx = this.app.ui.gfx;
			this.signal.place(gfx);
			this.clean.place(gfx);
		}
		super.draw();
	}

	onClose() {
		this.stopSound(this.f.RadioSound);
		this.stopSound(this.f.StaticSound);
	}
}

registerMinigame("TuneRadioMinigame", TuneRadioMinigame);
