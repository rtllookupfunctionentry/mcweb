// Swipe Card (CardSlideGame): click the card in the wallet and it moves up
// to the reader; drag it right through the slot, neither too fast nor too
// slow, and the reader accepts it.
import { Minigame, registerMinigame } from "../minigame.js";

const X_MIN = -2.38, X_MAX = 2.38, SLOT_Y = 0.75; // the reader's slot
const WALLET = [-1.11, -1.9]; // where the card goes back to
const MOVE_S = 0.6;
const GREEN = [0, 0.8, 0, 1], RED = [1, 0, 0, 1];
const S = { swipe: 179, badRead: 180, tooFast: 181, tooSlow: 182, accepted: 183 };

class CardSlideGame extends Minigame {
	begin() {
		this.card = this.node(this.f.col);
		this.red = this.node(this.f.redLight);
		this.green = this.node(this.f.greenLight);
		this.status = this.node(this.f.StatusText);
		this.gray = this.red.sr.c || [0.45, 0.45, 0.45, 1];
		this.stage = "before"; // before, moving, inserted, after
		this.dragTime = 0;
		this.moving = false;
		this.place(this.card.m[4], this.card.m[5], this.card.m[0]);
	}

	place(x, y, scale) { this.card.local = [scale, 0, 0, scale, x, y]; }
	get cx() { return this.card.local[4]; }

	// The card moving between the wallet and the slot.
	slide(to, scales, then) {
		this.sound(this.f.WalletOut);
		this.tween = { from: [this.card.local[4], this.card.local[5]], to, scales, t: 0, then };
	}

	grab() { return [this.card]; }

	press(x, y, held) {
		if (held === this.card) this.dragTime = 0;
	}

	release(x, y, held) {
		this.moving = false;
		if (held !== this.card) return;
		if (this.stage === "inserted") this.place(Math.min(X_MAX, Math.max(X_MIN, x)), SLOT_Y, 1); // its last move
		if (this.stage === "before") {
			this.stage = "moving";
			this.status.text = this.str(S.swipe);
			this.slide([X_MIN, SLOT_Y], [0.75, 1], () => { this.stage = "inserted"; });
		} else if (this.stage === "inserted") {
			const [lo, hi] = [this.f.AcceptedTime?.min ?? 0.4, this.f.AcceptedTime?.max ?? 0.6];
			if (X_MAX - this.cx < 0.05) {
				if (this.dragTime >= lo && this.dragTime <= hi) {
					this.sound(this.f.AcceptSound);
					this.stage = "after";
					this.status.text = this.str(S.accepted);
					this.red.color = this.gray;
					this.green.color = GREEN;
					this.nextStep();
					this.slide(WALLET, [1, 0.75], () => this.closeSoon());
				} else this.deny(this.dragTime > hi ? S.tooSlow : S.tooFast);
			} else this.deny(S.badRead);
		}
	}

	deny(text) {
		this.sound(this.f.DenySound);
		this.status.text = this.str(text);
		this.red.color = RED;
		this.green.color = this.gray;
	}

	update(dt) {
		const tw = this.tween;
		if (this.stage === "inserted" && this.held === this.card && this.pointer) {
			// Dragging: the time counts while it moves right.
			const nx = Math.min(X_MAX, Math.max(X_MIN, this.pointer[0]));
			if (nx - this.cx > 0.01) {
				this.dragTime += dt;
				this.red.color = this.gray;
				this.green.color = this.gray;
				if (!this.moving) {
					this.moving = true;
					const all = this.f.CardMove || [];
					this.sound(all[Math.floor(Math.random() * all.length)]);
				}
			}
			this.place(nx, SLOT_Y, 1);
			return;
		}
		if (tw) {
			tw.t += dt;
			const k = Math.min(1, tw.t / MOVE_S);
			this.place(tw.from[0] + (tw.to[0] - tw.from[0]) * k, tw.from[1] + (tw.to[1] - tw.from[1]) * k, tw.scales[0] + (tw.scales[1] - tw.scales[0]) * k);
			if (tw.t > MOVE_S) { this.tween = null; tw.then?.(); }
		} else if (this.stage === "inserted" && this.held !== this.card) {
			// Let go part way: it slides back to the start.
			this.place(this.cx + (X_MIN - this.cx) * Math.min(1, dt * 4), SLOT_Y, 1);
		}
	}
}

registerMinigame("CardSlideGame", CardSlideGame);
