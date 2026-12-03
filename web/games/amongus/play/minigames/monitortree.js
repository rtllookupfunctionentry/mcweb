// Monitor Tree (MonitorOxyMinigame): four coloured bars (CO2, NUTRI, RAD,
// WATER), each with a dotted target line set at random inside its
// RandomRanges entry; drag each bar's slider (within YRange) onto its line.
// A line turns green while its slider is on it; all four on = done.
// Guessed: the sliders start at random away from their lines; "on it" is
// within 0.1 units; it's checked when a slider is let go; each bar's drag
// sound loops while it is dragged.
import { Minigame, registerMinigame } from "../minigame.js";

const NEAR = 0.1, START_AWAY = 0.45;
const GREEN = [0, 1, 0, 1];
const rnd = (a, b) => a + Math.random() * (b - a);

class MonitorOxyMinigame extends Minigame {
	begin() {
		this.targets = this.nodes(this.f.Targets);
		this.sliders = this.nodes(this.f.Sliders);
		this.fills = this.nodes(this.f.Fills);
		const yr = this.f.YRange || { min: -1.1, max: 1.3 };
		this.ymin = yr.min;
		this.ymax = yr.max;
		this.targetY = this.targets.map((t, i) => {
			const r = this.f.RandomRanges?.[i] || yr;
			const y = rnd(r.min, r.max);
			t.local = [t.m[0], t.m[1], t.m[2], t.m[3], t.m[4], y];
			return y;
		});
		this.sliderY = this.targetY.map((ty) => {
			let y;
			do y = rnd(this.ymin, this.ymax); while (Math.abs(y - ty) < START_AWAY);
			return y;
		});
		this.active = -1;
		this.finished = false;
		this.place();
	}

	place() {
		this.sliders.forEach((s, i) => {
			const y = this.sliderY[i];
			s.local = [s.m[0], s.m[1], s.m[2], s.m[3], s.m[4], y];
			// The bar fills from its bottom up to the slider (VerticalSpriteGauge).
			const f = this.fills[i];
			if (f) {
				const full = f.m[3], bottom = f.m[5] - full / 2;
				const h = Math.min(full, Math.max(0, y - bottom));
				f.local = [f.m[0], f.m[1], f.m[2], h, f.m[4], bottom + h / 2];
			}
			const on = Math.abs(y - this.targetY[i]) < NEAR;
			if (this.targets[i]) this.targets[i].color = on ? GREEN : null;
		});
	}

	grab() { return this.sliders; }

	press(x, y, held) {
		const i = this.sliders.indexOf(held);
		if (i < 0 || this.state !== "open" || this.finished) return;
		this.active = i;
		const p = this.pointerIn(held);
		this.grabOff = p ? this.sliderY[i] - p[1] : 0;
		this.loop = this.sound(this.f.DragSounds?.[i], { loop: true });
	}

	drag() {
		const i = this.active;
		if (i < 0) return;
		const p = this.pointerIn(this.sliders[i]);
		if (!p) return;
		this.sliderY[i] = Math.min(this.ymax, Math.max(this.ymin, p[1] + this.grabOff));
		this.place();
	}

	release() {
		const i = this.active;
		if (i < 0) return;
		this.active = -1;
		this.stopSound(this.f.DragSounds?.[i]);
		if (this.sliderY.every((y, k) => Math.abs(y - this.targetY[k]) < NEAR)) {
			this.finished = true;
			this.nextStep();
			this.closeSoon();
		}
	}

	onClose() { if (this.active >= 0) this.stopSound(this.f.DragSounds?.[this.active]); }
}

registerMinigame("MonitorOxyMinigame", MonitorOxyMinigame);
