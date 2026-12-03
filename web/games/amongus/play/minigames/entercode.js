// Enter ID Code (EnterCodeMinigame, MIRA HQ Admin): click the card in the
// wallet and it slides up out of it, showing your ID number; type it on the
// keypad and press the tick. Right: "OK" blinks and it's done; wrong: "BAD"
// blinks and it clears. The X clears what's typed.
// Guessed (the export's code is stubs): the card's slide (0.9 up over 0.25 s),
// a fresh 5-digit number each visit, the keypad taking up to 5 digits, and
// the blink timing (KeypadGame's, 0.1 s).
import { Minigame, registerMinigame } from "../minigame.js";

const S = { bad: 384, ok: 387 };
const MAX_DIGITS = 5;
const WAIT = 0.1;
const CARD_RISE = 0.9, CARD_S = 0.25;

class EnterCodeMinigame extends Minigame {
	begin() {
		const f = this.f;
		this.display = this.node(f.NumberText);
		this.cardText = this.node(f.TargetText);
		this.card = this.node(f.Card);
		this.digits = [];
		for (let i = 1; i <= 10; i++) this.digits.push(this.s.get(`Background/reactorButton${String(i).padStart(2, "0")}`));
		this.clear = this.s.get("Background/admin_keypad_x");
		this.accept = this.s.get("Background/admin_keypad_check");
		for (const n of this.s.nodes) if (n.n === "ControllerHighlight") n.on = false;
		this.targetNumber = Math.floor(Math.random() * 100000);
		this.cardText.text = String(this.targetNumber).padStart(MAX_DIGITS, "0");
		this.typed = "";
		this.number = 0;
		this.display.text = "";
		this.animating = false;
		this.cardOut = false;
		this.finished = false;
	}

	grab() { return [this.card, ...this.digits, this.clear, this.accept]; }

	press(x, y, held) {
		if (held === this.card && !this.cardOut && this.state === "open") this.start(this.showCard());
	}

	// The keys work when they're let go over (ButtonBehavior.OnClick).
	release(x, y, held) {
		if (!held || held === this.card || this.state !== "open" || !this.s.contains(held, x, y + this.y)) return;
		const i = this.digits.indexOf(held);
		if (i >= 0) this.enterDigit((i + 1) % 10);
		else if (held === this.clear) this.clearDigits();
		else if (held === this.accept) this.acceptDigits();
	}

	*showCard() {
		this.cardOut = true;
		this.sound(this.f.WalletOut);
		const c = this.card, y0 = c.m[5], y1 = y0 + CARD_RISE;
		for (let t = 0; t < CARD_S; t += yield) c.local = [c.m[0], c.m[1], c.m[2], c.m[3], c.m[4], smooth(y0, y1, t / CARD_S)];
		c.local = [c.m[0], c.m[1], c.m[2], c.m[3], c.m[4], y1];
	}

	enterDigit(d) {
		if (this.animating || this.finished) return;
		this.sound(this.f.NumberSound);
		if (this.typed.length >= MAX_DIGITS) return;
		this.typed += d;
		this.number = this.number * 10 + d;
		this.display.text = this.typed;
	}

	clearDigits() {
		if (this.animating || this.finished) return;
		this.sound(this.f.NumberSound);
		this.typed = "";
		this.number = 0;
		this.display.text = "";
	}

	acceptDigits() {
		if (this.animating || this.finished) return;
		this.start(this.animate());
	}

	*animate() {
		this.animating = true;
		yield WAIT;
		this.display.text = "";
		yield WAIT;
		const right = this.typed.length > 0 && this.number === this.targetNumber;
		this.sound(right ? this.f.AcceptSound : this.f.RejectSound);
		const word = this.str(right ? S.ok : S.bad);
		for (let k = 0; k < 3; k++) {
			if (k) { this.display.text = ""; yield WAIT; }
			this.display.text = word;
			yield WAIT;
		}
		if (right) {
			this.finished = true;
			this.nextStep();
			this.closeSoon();
		} else {
			this.typed = "";
			this.number = 0;
			this.display.text = "";
		}
		this.animating = false;
	}
}

const smooth = (a, b, t) => { t = Math.min(1, Math.max(0, t)); t = t * t * (3 - 2 * t); return a + (b - a) * t; };

registerMinigame("EnterCodeMinigame", EnterCodeMinigame);
