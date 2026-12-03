// Buy Beverage (VendingMinigame, MIRA HQ Balcony): the machine holds one of
// each of the six drinks in random slots (the rest stand empty); the paper
// slip has a drawing of the one to buy. Type its slot (a letter A-C for the
// row, a number 1-4 for the column) and press the tick: the slot's glass
// slides up, the drink shakes and drops, "VENDING" blinks, and it's done.
// A wrong or incomplete code buzzes (Error) and clears.
// Guessed (code is stubs): one of each drink, the target always one of them;
// a letter then a number in either order; more than 2 keys blinks the tick
// grey (BlinkAccept) instead; the slide (SlideDuration 0.75 s) moves the
// glass up its own height; the drink shakes 0.05 (SlideVibrateIntensity) for
// 0.4 s and falls at -12 gravity out of the panel, the panel thunking 0.4
// (DrunkThunkVibrateIntensity) as it lands; "VENDING" blinks 3 times at 0.15 s.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { vending: 326 };
const LETTERS = ["A", "B", "C"];
const SLIDE_S = 0.75, SLIDE_SHAKE = 0.05, THUNK = 0.4;
const GRAVITY = 12, FALL_TO = -4;
const GREY = [0.5, 0.5, 0.5, 1];

class VendingMinigame extends Minigame {
	begin() {
		const f = this.f;
		this.display = this.node(f.NumberText);
		this.target = this.node(f.TargetImage);
		this.accept = this.node(f.AcceptButton);
		this.clearKey = this.s.get("admin_keypad_x");
		this.keys = new Map();
		for (const l of LETTERS) this.keys.set(this.s.get("vending_button" + l), l);
		for (let i = 1; i <= 4; i++) this.keys.set(this.s.get("vending_button" + i), String(i));
		for (const n of this.s.nodes) if (n.n === "ControllerHighlight") n.on = false;
		this.slots = this.nodes(f.Slots).map((n) => ({ n, drink: n.kids.find((k) => k.n === "DrinkImage"), glass: n.kids.find((k) => k.n === "vending_glass"), sprite: null }));
		for (const s of this.slots) s.drink.srOff = true;
		// One of each drink in a random empty slot (PickARandomSlot).
		f.Drinks.forEach((d) => {
			const empty = this.slots.filter((s) => !s.sprite);
			const s = empty[Math.floor(Math.random() * empty.length)];
			s.sprite = d.sprite;
			s.drink.sprite = d.sprite;
			s.drink.srOff = false;
		});
		this.want = Math.floor(Math.random() * f.Drinks.length);
		this.target.sprite = f.DrawnDrinks[this.want].sprite;
		this.code = "";
		this.display.text = "";
		this.animating = false;
		this.finished = false;
		this.shake = 0;
		this.sound(f.Ambience, { loop: true });
	}

	onClose() { this.stopSound(this.f.Ambience); }

	grab() { return [...this.keys.keys(), this.clearKey, this.accept]; }

	release(x, y, held) {
		if (!held || this.state !== "open" || !this.s.contains(held, x, y + this.y)) return;
		if (this.keys.has(held)) this.enterDigit(this.keys.get(held));
		else if (held === this.clearKey) this.clearDigits();
		else if (held === this.accept) this.acceptDigits();
	}

	enterDigit(c) {
		if (this.animating || this.finished) return;
		this.sound(this.f.Button);
		if (this.code.length >= 2) { this.start(this.blinkAccept()); return; }
		this.code += c;
		this.display.text = this.code;
	}

	clearDigits() {
		if (this.animating || this.finished) return;
		this.sound(this.f.Button);
		this.code = "";
		this.display.text = "";
	}

	acceptDigits() {
		if (this.animating || this.finished) return;
		this.sound(this.f.Button);
		const id = slotId(this.code), slot = this.slots[id];
		if (!slot || slot.sprite !== this.f.Drinks[this.want].sprite) {
			this.sound(this.f.Error);
			this.code = "";
			this.display.text = "";
			return;
		}
		this.start(this.animate(slot));
	}

	*blinkAccept() {
		for (let k = 0; k < 3; k++) {
			this.accept.color = GREY;
			yield 0.1;
			this.accept.color = null;
			yield 0.1;
		}
	}

	*animate(slot) {
		this.animating = true;
		this.finished = true;
		this.start(this.blinkVend());
		// VendingSlot.CoBuy: the glass slides up, the drink shakes, then drops.
		const g = slot.glass, gy = g.m[5], h = 1.7;
		this.sound(this.f.SliderOpen);
		for (let t = 0; t < SLIDE_S; t += yield) {
			g.local = [g.m[0], g.m[1], g.m[2], g.m[3], g.m[4], gy + h * (t / SLIDE_S)];
			this.shake = SLIDE_SHAKE;
		}
		g.local = [g.m[0], g.m[1], g.m[2], g.m[3], g.m[4], gy + h];
		this.shake = 0;
		const d = slot.drink, dx = d.m[4], dy = d.m[5];
		d.clipTo = "Background"; // not below the machine
		this.sound(this.f.DrinkShake);
		for (let t = 0; t < 0.4; t += yield) d.local = [d.m[0], d.m[1], d.m[2], d.m[3], dx + (Math.random() * 2 - 1) * SLIDE_SHAKE, dy];
		let y = dy, v = 0;
		const bottom = FALL_TO - slot.n.m[5];
		while (y > bottom) {
			const dt = yield;
			v -= GRAVITY * dt;
			y += v * dt;
			d.local = [d.m[0], d.m[1], d.m[2], d.m[3], dx, y];
		}
		d.srOff = true;
		this.sound(this.f.DrinkLand);
		for (let t = 0; t < 0.25; t += yield) this.shake = THUNK * (1 - t / 0.25);
		this.shake = 0;
		// CloseSlider: the glass comes back down.
		this.sound(this.f.SliderOpen);
		for (let t = 0; t < SLIDE_S; t += yield) g.local = [g.m[0], g.m[1], g.m[2], g.m[3], g.m[4], gy + h * (1 - t / SLIDE_S)];
		g.local = null;
		this.nextStep();
		this.closeSoon();
		this.animating = false;
	}

	*blinkVend() {
		const word = this.str(S.vending);
		for (let k = 0; k < 3; k++) {
			this.display.text = word;
			yield 0.15;
			this.display.text = "";
			yield 0.15;
		}
		this.display.text = word;
	}

	update() {
		const r = this.s.root;
		r.local = this.shake ? [1, 0, 0, 1, (Math.random() * 2 - 1) * this.shake * 0.2, (Math.random() * 2 - 1) * this.shake * 0.2] : null;
	}
}

// "A1".."C4" (either order) -> 0..11, row by row; -1 if not a slot.
function slotId(code) {
	if (code.length !== 2) return -1;
	const l = [...code].find((c) => LETTERS.includes(c)), n = [...code].find((c) => /[1-4]/.test(c));
	if (!l || !n) return -1;
	return LETTERS.indexOf(l) * 4 + (+n - 1);
}

registerMinigame("VendingMinigame", VendingMinigame);
