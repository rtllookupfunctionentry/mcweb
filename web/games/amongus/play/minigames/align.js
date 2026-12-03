// Align Engine Output (AlignGame): the engine sits tilted; drag the arrow
// along its curved track to the middle and let go there. The engine and the
// centre line turn from red to green.
import { Minigame, registerMinigame } from "../minigame.js";

const RED = [1, 0, 0, 1], GREEN = [0, 1, 0, 1];
const TILT = 20; // the engine's tilt at either end of the track, degrees
const SNAP = 0.05; // this near the middle counts

class AlignGame extends Minigame {
	begin() {
		this.slider = this.node(this.f.col);
		this.engine = this.node(this.f.engine);
		this.line = this.node(this.f.centerline);
		this.Y = this.f.YRange || { min: -2.13, max: 2.13 };
		// Somewhere off the middle, above or below.
		const v = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.75);
		this.place(v * this.Y.max);
		this.done = false;
		this.paint(RED);
	}

	paint(c) { this.engine.color = c; this.line.color = c; }

	// The arrow at height y (on its curve) and the engine tilted to match.
	place(y) {
		const Y = this.Y, t = (y - Y.min) / (Y.max - Y.min);
		this.yNow = y;
		const s = this.slider;
		s.local = [s.m[0], s.m[1], s.m[2], s.m[3], curve(this.f.curve?.curve, t) ?? s.m[4], y];
		const r = ((TILT - 2 * TILT * t) * Math.PI) / 180, e = this.engine;
		e.local = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), e.m[4], e.m[5]];
	}

	grab() { return [this.slider]; }

	update() {
		if (this.done) return;
		// Not aligned: the red pulses.
		const k = 0.85 + 0.15 * Math.sin(this.t * 6);
		this.paint([RED[0] * k, 0, 0, 1]);
		if (this.held !== this.slider || !this.pointer || this.state !== "open") return;
		this.place(Math.min(this.Y.max, Math.max(this.Y.min, this.pointerIn(this.slider)[1])));
	}

	release(x, y, held) {
		if (held !== this.slider || this.done || this.state !== "open") return;
		if (Math.abs(this.yNow) < SNAP) {
			this.done = true;
			this.place(0);
			this.paint(GREEN);
			this.nextStep();
			this.closeSoon();
		}
	}
}

// Unity's AnimationCurve (Hermite between keys [time, value, inTangent, outTangent]).
function curve(keys, t) {
	if (!keys?.length) return null;
	if (t <= keys[0][0]) return keys[0][1];
	for (let i = 1; i < keys.length; i++) {
		const a = keys[i - 1], b = keys[i];
		if (t > b[0]) continue;
		const dt = b[0] - a[0], u = (t - a[0]) / dt, u2 = u * u, u3 = u2 * u;
		return (2 * u3 - 3 * u2 + 1) * a[1] + (u3 - 2 * u2 + u) * dt * a[3] + (-2 * u3 + 3 * u2) * b[1] + (u3 - u2) * dt * b[2];
	}
	return keys[keys.length - 1][1];
}

registerMinigame("AlignGame", AlignGame);
