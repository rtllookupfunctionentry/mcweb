// Open Waterways (WaterWheelGame): grab the valve wheel and turn it
// anticlockwise; the more it's been turned, the faster the water climbs the
// pipe on the right (turning it back slows it again). The pipe full = this
// valve done; three valves (two in the Boiler Room, one Outside).
// Guessed: the flow rate is how far it's been turned, full after
// WheelScale x 60 degrees (one whole turn with the prefab's 6); at full
// rate the pipe fills in 4 s; FillStart when the water first moves, then
// FillLoop at the rate's volume; WheelTurn every 45 degrees turned; each
// visit starts with an empty pipe.
import { Minigame, registerMinigame } from "../minigame.js";

const FULL_RATE_S = 4, TURN_SOUND_DEG = 45;

class WaterWheelGame extends Minigame {
	begin() {
		this.wheel = this.node(this.f.Wheel);
		this.pipe = this.node(this.f.WaterLevel);
		this.top = this.node(this.f.Watertop);
		this.fill = this.pipe?.kids.find((k) => k.n === "waterfill");
		this.perRate = (this.f.WheelScale || 6) * 60; // degrees for full flow
		this.angle = 0; // the wheel's turn, degrees anticlockwise
		this.rate = 0;
		this.water = 0;
		this.soundDeg = 0;
		this.lastA = null;
		this.finished = false;
		this.level();
	}

	level() {
		const f = this.fill;
		if (!f) return;
		const full = f.m[3], bottom = f.m[5] - full / 2, h = full * this.water;
		f.local = [f.m[0], f.m[1], f.m[2], h, f.m[4], bottom + h / 2];
		// The wavy surface rides on top of the water.
		const t = this.top;
		if (t) t.local = [t.m[0], t.m[1], t.m[2], t.m[3], t.m[4], bottom + h + 0.2];
	}

	grab() { return [this.wheel]; }

	angleAt() {
		const p = this.pointerIn(this.wheel);
		return p ? (Math.atan2(p[1] - this.wheel.m[5], p[0] - this.wheel.m[4]) * 180) / Math.PI : null;
	}

	press(x, y, held) {
		if (held !== this.wheel || this.state !== "open" || this.finished) return;
		this.lastA = this.angleAt();
	}

	drag(x, y, held) {
		if (held !== this.wheel || this.lastA == null || this.finished) return;
		const a = this.angleAt();
		if (a == null) return;
		let d = a - this.lastA;
		if (d > 180) d -= 360;
		if (d < -180) d += 360;
		this.lastA = a;
		// It won't go back past where it started.
		const before = this.angle;
		this.angle = Math.max(0, this.angle + d);
		d = this.angle - before;
		if (!d) return;
		const r = (this.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), m = this.wheel.m;
		this.wheel.local = [c * m[0] - s * m[1], s * m[0] + c * m[1], c * m[2] - s * m[3], s * m[2] + c * m[3], m[4], m[5]];
		this.soundDeg += Math.abs(d);
		if (this.soundDeg >= TURN_SOUND_DEG) { this.soundDeg %= TURN_SOUND_DEG; this.sound(this.f.WheelTurn); }
		this.rate = Math.min(1, this.angle / this.perRate);
	}

	release() { this.lastA = null; }

	update(dt) {
		if (this.finished) return;
		if (this.rate > 0 && !this.flowing) {
			this.flowing = true;
			this.sound(this.f.FillStart);
			this.loop = this.sound(this.f.FillLoop, { loop: true });
		}
		if (this.loop) this.loop.volume = this.rate;
		if (!this.rate) return;
		this.water = Math.min(1, this.water + (this.rate * dt) / FULL_RATE_S);
		this.level();
		if (this.water < 1) return;
		this.finished = true;
		this.stopSound(this.f.FillLoop);
		this.nextStep();
		this.closeSoon();
	}

	onClose() { if (this.flowing) this.stopSound(this.f.FillLoop); }
}

registerMinigame("WaterWheelGame", WaterWheelGame);
