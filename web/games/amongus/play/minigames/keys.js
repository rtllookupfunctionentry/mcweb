// Insert Keys (KeyMinigame): one of the fifteen slots is yours (by player
// id). Drag the key off its keychain into that slot, then turn it a quarter
// turn clockwise and it opens.
import { Minigame, registerMinigame } from "../minigame.js";

// KeySlotBehaviour's Highlit / Inserted / Finished sprites aren't in the
// pack: tints stand in for them (guess).
const HIGHLIT = [1, 0.85, 0.3, 1], INSERTED = [0.55, 0.75, 1, 1], FINISHED = INSERTED; // yellow ring, then blue (the wiki)
const TURN = 90; // degrees, either way
const OPEN_AT = 0.95; // of the turn

class KeyMinigame extends Minigame {
	begin() {
		this.slots = this.nodes(this.f.Slots);
		this.keyN = this.node(this.f.key);
		this.target = (Number(this.app.me?.id) || 0) % this.slots.length; // targetSlotId = PlayerId % Slots
		this.slots[this.target].color = HIGHLIT;
		this.keyState = 0; // 0 loose, 1 in its slot, 2 turned
		this.angle = 0;
		this.at = [this.keyN.m[4], this.keyN.m[5]];
		this.placeKey();
	}

	placeKey() {
		const r = (this.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
		this.keyN.local = [c, s, -s, c, this.at[0], this.at[1]];
	}

	// A slot's centre in panel units (slots sit in their panel strips).
	slotAt(n) {
		const p = this.s.nodes[n.p];
		return [p.m[4] + n.m[4], p.m[5] + n.m[5]];
	}

	grab() { return this.keyState < 2 ? [this.keyN] : []; }

	press(x, y, held) {
		if (held !== this.keyN || this.state !== "open") return;
		if (this.keyState === 0) {
			this.sound(this.f.KeyGrab);
			this.off = [this.at[0] - x, this.at[1] - y];
		} else if (this.keyState === 1) {
			this.turn0 = Math.atan2(y - this.at[1], x - this.at[0]);
			this.angle0 = this.angle;
			this.turning = false;
		}
	}

	drag(x, y, held) {
		if (held !== this.keyN) return;
		if (this.keyState === 0) {
			this.at = [clamp(x + this.off[0], -3, 3.2), clamp(y + this.off[1], -2.4, 2.4)];
			this.placeKey();
			// Its collider touching the right slot: in it goes.
			const [sx, sy] = this.slotAt(this.slots[this.target]);
			if (Math.abs(this.at[0] - sx) < (0.82 + 0.89) / 2 * 0.5 && Math.abs(this.at[1] - sy) < (1.92 + 0.89) / 2 * 0.5) this.insert(sx, sy);
		} else if (this.keyState === 1) {
			// Turning it round its middle.
			let d = ((Math.atan2(y - this.at[1], x - this.at[0]) - this.turn0) * 180) / Math.PI;
			d = ((d + 540) % 360) - 180;
			const a = clamp(this.angle0 + d, -TURN, TURN);
			if (!this.turning && Math.abs(a - this.angle) > 1) { this.turning = true; this.sound(this.f.KeyTurn); }
			this.angle = a;
			this.placeKey();
			if (Math.abs(a) >= TURN * OPEN_AT) this.open(Math.sign(a));
		}
	}

	release() { this.turning = false; }

	insert(sx, sy) {
		this.keyState = 1;
		this.sound(this.f.KeyInsert);
		this.keyN.sprite = this.f.insertImage?.sprite;
		this.keyN.box = [0, 0, 0.9, 1.2]; // the key's head, to turn it by
		this.slots[this.target].color = INSERTED;
		this.at = [sx, sy];
		this.held = null; // let go of it in the slot
		this.placeKey();
	}

	open(dir) {
		this.keyState = 2;
		this.angle = TURN * dir;
		this.placeKey();
		this.sound(this.f.KeyOpen);
		this.slots[this.target].color = FINISHED;
		this.nextStep();
		this.closeSoon();
	}

	update(dt) {
		// Let go part way through the turn: it springs back.
		if (this.keyState === 1 && this.held !== this.keyN && this.angle !== 0) {
			this.angle = Math.sign(this.angle) * Math.max(0, Math.abs(this.angle) - dt * 360);
			this.placeKey();
		}
	}
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

registerMinigame("KeyMinigame", KeyMinigame);
