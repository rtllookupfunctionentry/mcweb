// Unlock Manifolds (UnlockManifoldsMinigame): ten numbered buttons in a
// shuffled order; press 1 to 10 in turn. Each right press lights green; a
// wrong one flashes them all red and starts over.
import { Minigame, registerMinigame } from "../minigame.js";

const GREEN = [0, 1, 0, 1], RED = [1, 0, 0, 1], WHITE = [1, 1, 1, 1];
const FLASH = 0.25; // seconds per red / white flash

class UnlockManifoldsMinigame extends Minigame {
	begin() {
		this.buttons = this.nodes(this.f.Buttons);
		// The numbers swap places at random.
		const spots = this.buttons.map((b) => [b.m[4], b.m[5]]);
		for (let i = spots.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[spots[i], spots[j]] = [spots[j], spots[i]];
		}
		this.buttons.forEach((b, i) => { b.local = [b.m[0], b.m[1], b.m[2], b.m[3], spots[i][0], spots[i][1]]; });
		this.next = 0;
		this.flashT = -1;
	}

	grab() { return this.buttons; }

	press(x, y, held) {
		const i = this.buttons.indexOf(held);
		if (i < 0 || this.state !== "open" || this.flashT >= 0) return;
		if (i === this.next) {
			held.color = GREEN;
			this.sound(this.f.PressButtonSound);
			if (++this.next === this.buttons.length) {
				this.nextStep();
				this.closeSoon();
			}
		} else {
			this.sound(this.f.FailSound);
			this.next = 0;
			this.flashT = 0;
		}
	}

	update(dt) {
		if (this.flashT < 0) return;
		this.flashT += dt;
		const k = Math.floor(this.flashT / FLASH);
		const c = k >= 4 ? WHITE : k % 2 === 0 ? RED : WHITE;
		for (const b of this.buttons) b.color = c;
		if (k >= 4) this.flashT = -1;
	}
}

registerMinigame("UnlockManifoldsMinigame", UnlockManifoldsMinigame);
