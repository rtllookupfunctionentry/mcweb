// Repair Drill (DrillMinigame): four alert signs flash round the drill.
// Tap each one a few times until it goes out; with all four out the status
// reads FINE.
import { Minigame, registerMinigame } from "../minigame.js";

const MAX_STATE = 4; // taps per sign (MaxState; guess)
const S = { bad: 384, fine: 386 };
const GREEN = [0, 1, 0, 1];

class DrillMinigame extends Minigame {
	begin() {
		this.buttons = this.nodes(this.f.Buttons);
		this.status = this.node(this.f.statusText);
		this.states = this.buttons.map(() => 0);
		for (const b of this.buttons) this.s.play(b.path, this.f.BadAnim?.anim || "Bad");
		this.status.text = this.str(S.bad);
		// The tablet's rim in the player's colour (its sprite's player material).
		Object.assign(this.node(this.f.CaseImage), this.playerColors());
	}

	grab() { return this.buttons.filter((b, i) => this.states[i] < MAX_STATE); }

	press(x, y, held) {
		const i = this.buttons.indexOf(held);
		if (i < 0 || this.state !== "open" || this.states[i] >= MAX_STATE) return;
		this.sound(this.f.ButtonSound);
		const st = ++this.states[i];
		// Each tap shrinks the sign; the last puts it out (sizes guessed).
		const k = 1 - st / MAX_STATE * 0.5, m = held.m;
		held.local = [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4], m[5]];
		if (st >= MAX_STATE) { held.anim = null; held.on = false; }
		if (this.states.every((v) => v >= MAX_STATE)) {
			this.status.text = this.str(S.fine);
			this.status.color = GREEN;
			this.nextStep();
			this.closeSoon();
		}
	}
}

registerMinigame("DrillMinigame", DrillMinigame);
