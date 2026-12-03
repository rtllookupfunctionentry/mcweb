// Sort Samples (SortMinigame, MIRA HQ Laboratory): six samples lie along the
// bottom (two animal, two plant, two mineral); drag each into the box with its
// emblem. A held sample lifts off its shadow; dropped, it settles (a drop
// sound if it lands in a box). Done when all six are in their own boxes.
// Guessed (code is stubs): the samples' places shuffled each visit; a sample
// in a box sits behind the box's front; a wrong box just holds it (no
// bounce-out); in-box = the sample's centre inside the box's BoxCollider2D;
// the lift is the image 0.12 up from its shadow (ShadowTime 0.15 s);
// samples kept inside the Boundary.
import { Minigame, registerMinigame } from "../minigame.js";

const SHADOW_S = 0.15, LIFT = 0.12;
const IN_BOX_Z = 1.6; // behind the box front (box z 4 + front -2.5)
const BOUND = [-3.3, -2.8, 3.3, 2.8];

class SortMinigame extends Minigame {
	begin() {
		const f = this.f;
		this.boxes = { animal: this.node(f.AnimalBox), plant: this.node(f.PlantBox), stone: this.node(f.MineralBox) };
		this.items = this.nodes(f.Objects).map((n) => ({ n, img: n.kids[0], kind: /animal|plant|stone/.exec(n.n)[0], lift: 0, inBox: null }));
		const spots = shuffle(this.items.map((it) => [it.n.m[4], it.n.m[5]]));
		this.items.forEach((it, i) => { it.pos = spots[i]; this.place(it); });
		this.s.get("SelectorObject").on = false;
		this.finished = false;
		this.holding = null;
	}

	place(it) {
		const m = it.n.m;
		it.n.local = [m[0], m[1], m[2], m[3], it.pos[0], it.pos[1]];
		it.img.local = [1, 0, 0, 1, 0, it.lift * LIFT / m[3]];
	}

	// Front first.
	grab() { return [...this.items].sort((a, b) => (a.n.dz ?? a.n.z) - (b.n.dz ?? b.n.z)).map((it) => it.n); }

	press(x, y, node) {
		const it = this.items.find((i) => i.n === node);
		if (!it || this.state !== "open" || this.finished) return;
		this.holding = it;
		const p = this.pointerIn(it.n);
		it.off = [it.pos[0] - p[0], it.pos[1] - p[1]];
		it.n.dz = -1; // over the others while held
		this.sound(pick(this.f.PickUpSounds));
	}

	drag() {
		const it = this.holding;
		if (!it) return;
		const p = this.pointerIn(it.n);
		it.pos = [clamp(p[0] + it.off[0], BOUND[0], BOUND[2]), clamp(p[1] + it.off[1], BOUND[1], BOUND[3])];
	}

	release() {
		const it = this.holding;
		if (!it) return;
		this.holding = null;
		it.inBox = Object.entries(this.boxes).find(([, b]) => this.s.contains(b, ...this.hud(it)))?.[0] || null;
		it.n.dz = it.inBox ? IN_BOX_Z : undefined;
		if (it.inBox) this.sound(pick(this.f.DropSounds));
		if (!this.finished && this.items.every((i) => i.inBox === i.kind)) {
			this.finished = true;
			this.nextStep();
			this.closeSoon();
		}
	}

	// A sample's centre in HUD units (for the boxes' contains).
	hud(it) { const m = it.n.world; return [m[4], m[5]]; }

	update(dt) {
		for (const it of this.items) {
			const goal = it === this.holding ? 1 : 0;
			it.lift = goal > it.lift ? Math.min(goal, it.lift + dt / SHADOW_S) : Math.max(goal, it.lift - dt / SHADOW_S);
			this.place(it);
		}
	}
}

const pick = (list) => list?.[Math.floor(Math.random() * list.length)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function shuffle(a) {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

registerMinigame("SortMinigame", SortMinigame);
