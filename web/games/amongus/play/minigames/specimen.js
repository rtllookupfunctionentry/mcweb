// Store Artifacts (SpecimenGame): a skull, a diamond, a leaf and a crystal
// beside an open case; drag each into the hole of its shape (Slots, in the
// same order as Specimens). Dropped near its own hole it drops in with a
// place sound and stays; all four in = done.
// Guessed: "near" = within 0.45 units of the hole; dropped anywhere else it
// stays where it was let go; the place sound picked at random of the two.
import { Minigame, registerMinigame } from "../minigame.js";

const SNAP = 0.45;
const pick = (list) => list?.[Math.floor(Math.random() * list.length)];

class SpecimenGame extends Minigame {
	begin() {
		this.items = this.nodes(this.f.Specimens);
		this.slots = this.nodes(this.f.Slots);
		this.pos = this.items.map((n) => [n.m[4], n.m[5]]);
		this.placed = this.items.map(() => false);
		// Parts without a collider of their own get their picture's box.
		for (const n of this.items) {
			const s = !n.box && this.A.sprite(n.sr?.s);
			if (s) n.box = [(0.5 - s.px) * s.w, (0.5 - s.py) * s.h, s.w, s.h];
		}
		this.active = -1;
		this.finished = false;
	}

	setPos(i, x, y) {
		const n = this.items[i];
		this.pos[i] = [x, y];
		n.local = [n.m[0], n.m[1], n.m[2], n.m[3], x, y];
	}

	// Front first: the one being dragged, then the loose ones.
	grab() {
		const loose = this.items.filter((n, i) => !this.placed[i]);
		// (Same depth: the later one is drawn on top.)
		return loose.sort((a, b) => (a.dz ?? a.z) - (b.dz ?? b.z) || this.items.indexOf(b) - this.items.indexOf(a));
	}

	press(x, y, held) {
		const i = this.items.indexOf(held);
		if (i < 0 || this.placed[i] || this.state !== "open") return;
		this.active = i;
		const p = this.pointerIn(held);
		this.off = p ? [this.pos[i][0] - p[0], this.pos[i][1] - p[1]] : [0, 0];
		// The held one goes on top (and stays there after).
		this.top = (this.top ?? 0) - 0.01;
		held.dz = -1 + this.top;
	}

	drag() {
		const i = this.active;
		if (i < 0) return;
		const p = this.pointerIn(this.items[i]);
		if (p) this.setPos(i, p[0] + this.off[0], p[1] + this.off[1]);
	}

	release() {
		const i = this.active;
		if (i < 0) return;
		this.active = -1;
		const slot = this.slots[i];
		if (!slot) return;
		const [x, y] = this.pos[i];
		if (Math.hypot(x - slot.m[4], y - slot.m[5]) > SNAP) return;
		this.setPos(i, slot.m[4], slot.m[5]);
		this.placed[i] = true;
		this.items[i].dz = this.items[i].z; // into the case
		this.sound(pick(this.f.PlaceSounds));
		if (this.placed.every(Boolean) && !this.finished) {
			this.finished = true;
			this.nextStep();
			this.closeSoon();
		}
	}
}

registerMinigame("SpecimenGame", SpecimenGame);
