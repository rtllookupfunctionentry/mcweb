// Assemble Artifact (CrystalMinigame, MIRA HQ Laboratory): the five pieces of
// the crystal lie shuffled along the tray, bobbing; drag each up to its place
// in the stack over the rings. Dropped in its own place it clicks on
// (AttachSound, a flash); anywhere else it glides back to the tray. Done when
// all five are on: they flash top to bottom.
// Guessed (code is stubs): tray places spread evenly over XRange (matches the
// wiki's start shot); a piece snaps within 0.5 of its CrystalSlot; the bob is
// FloatMag 0.05 at FloatSpeed 0.35 per second, phased by its tray place, and
// none in x; pieces glide at Speed 15 (lerp per second); the flash is a white
// silhouette for 0.1 s, the final cascade 0.1 s apart.
import { Minigame, registerMinigame } from "../minigame.js";

const SPEED = 15, FLOAT_MAG = 0.05, FLOAT_SPEED = 0.35;
const SNAP = 0.5, FLASH_S = 0.1, CASCADE = 0.1;

class CrystalMinigame extends Minigame {
	begin() {
		const f = this.f;
		const slots = this.nodes(f.CrystalSlots);
		this.pieces = this.nodes(f.CrystalPieces).map((n, i) => ({ n, slot: [slots[i].m[4], slots[i].m[5]], placed: false }));
		const order = shuffle([...this.pieces]), w = (f.XRange.max - f.XRange.min) / order.length;
		order.forEach((p, i) => {
			p.idx = i;
			p.tray = [f.XRange.min + (i + 0.5) * w, f.TrayY];
			p.pos = [...p.tray];
		});
		this.holding = null;
		this.finished = false;
		this.place();
	}

	place() {
		for (const p of this.pieces) {
			const m = p.n.m, bob = p.placed || p === this.holding ? 0 : Math.sin((this.t * FLOAT_SPEED + p.idx / 5) * Math.PI * 2) * FLOAT_MAG;
			p.n.local = [m[0], m[1], m[2], m[3], p.pos[0], p.pos[1] + bob];
		}
	}

	grab() { return this.pieces.filter((p) => !p.placed).map((p) => p.n); }

	press(x, y, node) {
		const p = this.pieces.find((q) => q.n === node);
		if (!p || p.placed || this.state !== "open" || this.finished) return;
		this.holding = p;
		const at = this.pointerIn(p.n);
		p.off = [p.pos[0] - at[0], p.pos[1] - at[1]];
		p.n.dz = -1;
		this.sound(pick(this.f.PickUpSounds));
	}

	drag() {
		const p = this.holding;
		if (!p) return;
		const at = this.pointerIn(p.n);
		p.pos = [at[0] + p.off[0], at[1] + p.off[1]];
	}

	release() {
		const p = this.holding;
		if (!p) return;
		this.holding = null;
		p.n.dz = undefined;
		if (Math.hypot(p.pos[0] - p.slot[0], p.pos[1] - p.slot[1]) > SNAP) return; // back to the tray
		p.placed = true;
		p.pos = [...p.slot];
		this.sound(this.f.AttachSound);
		this.start(this.flash(p, 0));
		if (this.pieces.every((q) => q.placed)) {
			this.finished = true;
			this.start(this.done());
		}
	}

	*done() {
		yield FLASH_S;
		this.pieces.forEach((p, i) => this.start(this.flash(p, i * CASCADE)));
		yield this.pieces.length * CASCADE + FLASH_S;
		this.nextStep();
		this.closeSoon();
	}

	// A white flash: the piece drawn as a flat white silhouette for a moment.
	*flash(p, delay) {
		if (delay) yield delay;
		p.flashT = FLASH_S;
	}

	update(dt) {
		const k = Math.min(1, dt * SPEED);
		for (const p of this.pieces) {
			if (p === this.holding || p.placed) continue;
			p.pos = [p.pos[0] + (p.tray[0] - p.pos[0]) * k, p.pos[1] + (p.tray[1] - p.pos[1]) * k];
		}
		for (const p of this.pieces) {
			p.sr0 ||= p.n.sr;
			p.flashT = Math.max(0, (p.flashT || 0) - dt);
			p.n.sr = p.flashT > 0 ? (p.srFlat ||= { ...p.sr0, mat: "replace" }) : p.sr0;
		}
		this.place();
	}
}

const pick = (list) => list?.[Math.floor(Math.random() * list.length)];
function shuffle(a) {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

registerMinigame("CrystalMinigame", CrystalMinigame);
