// Oxygen Depleted's keypad (KeypadGame): type the code on the sticky note
// (the same at both keypads) and press the tick. Right: "OK" blinks and it
// closes; wrong: "BAD" blinks and it clears. The X clears what's typed.
// Leading zeroes needn't be typed (it's the number that counts).
import { Minigame, registerMinigame } from "../minigame.js";

const S = { bad: 384, ok: 387 };
const MAX_DIGITS = 5;
const WAIT = 0.1; // between the blinks
const NOTE = "today's code:"; // the sticky note's heading (not one of the game's strings)
const GREY = [0.5, 0.5, 0.5, 1];

class KeypadGame extends Minigame {
	begin() {
		const f = this.f;
		this.note = this.node(f.TargetText);
		this.display = this.node(f.NumberText);
		this.accept = this.node(f.AcceptButton);
		this.clear = this.s.get("admin_keypad_x");
		// reactorButton01..09 are 1..9, 10 is 0.
		this.digits = [];
		for (let i = 1; i <= 10; i++) this.digits.push(this.s.get(`reactorButton${String(i).padStart(2, "0")}`));
		for (const n of this.s.nodes) if (/^ControllerHighlight/.test(n.n)) n.on = false;
		this.typed = "";
		this.number = 0;
		this.animating = false;
		this.display.text = "";
		this.showNote();
	}

	get active() { return this.app.sab?.k === "o2"; }
	get done() { return !!this.app.sab?.pads?.includes(this.consoleId); }

	showNote() {
		const code = this.app.sab?.code;
		this.note.text = code != null ? `${NOTE}\n${String(code).padStart(MAX_DIGITS, "0")}` : "";
	}

	grab() { return [...this.digits, this.clear, this.accept]; }

	// The keys work when they're let go over (PassiveButton.OnClick).
	release(x, y, held) {
		if (!held || this.state !== "open" || !this.s.contains(held, x, y + this.y)) return;
		const i = this.digits.indexOf(held);
		if (i >= 0) this.press1((i + 1) % 10);
		else if (held === this.clear) this.clearEntry();
		else if (held === this.accept) this.enter();
	}

	press1(d) {
		if (this.animating || this.done) return;
		if (this.typed.length >= MAX_DIGITS) { this.start(this.blinkAccept()); return; }
		this.typed += d;
		this.number = this.number * 10 + d;
		this.display.text = this.typed;
	}

	clearEntry() {
		if (this.animating) return;
		this.typed = "";
		this.number = 0;
		this.display.text = "";
	}

	enter() {
		if (this.animating) return;
		this.start(this.animate());
	}

	*blinkAccept() {
		for (let k = 0; k < 3; k++) {
			this.accept.color = GREY;
			yield WAIT;
			this.accept.color = null;
			yield WAIT;
		}
	}

	*animate() {
		this.animating = true;
		yield WAIT;
		this.display.text = "";
		yield WAIT;
		const right = this.done || this.number === this.app.sab?.code;
		const word = this.str(right ? S.ok : S.bad);
		for (let k = 0; k < 3; k++) {
			if (k) { this.display.text = ""; yield WAIT; }
			this.display.text = word;
			yield WAIT;
		}
		if (right) {
			if (!this.done && this.active) this.app.fix?.({ k: "o2", c: this.consoleId, code: this.number });
			this.closeSoon(0.75);
		} else {
			this.typed = "";
			this.number = 0;
			this.display.text = "";
		}
		this.animating = false;
	}

	update() {
		// Fixed some other way (both keypads, or a meeting): it goes.
		if (!this.active && this.state === "open" && !this.animating) this.closeSoon(0.75);
		this.showNote();
	}
}

registerMinigame("KeypadGame", KeypadGame);
