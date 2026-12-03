// Reactor Meltdown's hand scanner (ReactorMinigame): hold your hand on it.
// It says "Hold to stop meltdown"; held, "Waiting for second user" with a
// white bar sweeping up and down; once someone holds the other scanner at
// the same time the meltdown stops: the hand turns blue, "Reactor Nominal",
// and it closes.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { hold: 184, waiting: 185, nominal: 186, seismicHold: 247, seismicOk: 248 };
const BAD = [1, 0.16078432, 0, 1]; // ReactorMinigame.bad
const GOOD = [0.3019608, 0.8862745, 0.8352941, 1]; // .good
const Y_SWEEP = [-2.15, 1.7]; // the sweeper's range (YSweep)

class ReactorMinigame extends Minigame {
	begin() {
		this.text = this.node(this.f.statusText);
		this.hand = this.node(this.f.hand);
		this.sweeper = this.node(this.f.sweeper);
		this.hand.color = BAD;
		this.holding = false;
		this.nominal = false;
		this.clock = 0;
		this.seismic = !!this.app.sab?.seismic; // Polus: the seismic stabilizers
	}

	get active() { return this.app.sab?.k === "reactor"; }

	grab() { return [this.hand]; }

	// The hand goes down (ButtonBehavior OnDown) and comes up (OnUp).
	press(x, y, node) {
		if (node !== this.hand || this.state !== "open" || !this.active || this.holding) return;
		this.holding = true;
		this.sound(this.f.HandSound, { loop: true });
		this.app.fix?.({ k: "reactor", c: this.consoleId, on: true });
	}

	release() { this.letGo(); }

	letGo() {
		if (!this.holding) return;
		this.holding = false;
		this.stopSound(this.f.HandSound);
		if (this.active) this.app.fix?.({ k: "reactor", c: this.consoleId, on: false });
	}

	update(dt) {
		this.clock += dt;
		if (this.nominal) return;
		if (!this.active) {
			this.nominal = true;
			this.hand.color = GOOD;
			this.text.text = this.str(this.seismic ? S.seismicOk : S.nominal);
			this.sweeper.srOff = true;
			this.holding = false;
			this.stopSound(this.f.HandSound);
			this.closeSoon(0.75);
			return;
		}
		if (!this.holding) {
			this.text.text = this.str(this.seismic ? S.seismicHold : S.hold);
			this.sweeper.srOff = true;
			return;
		}
		this.text.text = this.str(S.waiting);
		const m = this.sweeper.m, k = Math.sin(this.clock) * 0.5 + 0.5;
		this.sweeper.local = [m[0], m[1], m[2], m[3], m[4], Y_SWEEP[0] + (Y_SWEEP[1] - Y_SWEEP[0]) * k];
		this.sweeper.srOff = false;
	}

	onClose() { this.letGo(); }
}

registerMinigame("ReactorMinigame", ReactorMinigame);
