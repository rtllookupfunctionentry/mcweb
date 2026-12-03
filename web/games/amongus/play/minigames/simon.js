// Start Reactor (SimonSaysGame): the left screen flashes a sequence on its
// 3x3 grid, one longer each round; press the same squares on the right. Five
// in a row starts the reactor; a wrong press flashes red and starts over.
// The sequence is kept between visits.
import { Minigame, registerMinigame } from "../minigame.js";

const GRAY = [141 / 255, 141 / 255, 141 / 255, 1], BLUE = [68 / 255, 168 / 255, 1, 1];
const RED = [1, 0, 0, 1], GREEN = [0, 1, 0, 1], WHITE = [1, 1, 1, 1], CLEAR = [1, 1, 1, 0];
const FLASH = 0.25, PRESS_FLASH = 0.175;
const ANIMATE = "new", REANIMATE = "again", FAIL = "fail";

class SimonSaysGame extends Minigame {
	begin() {
		this.left = this.nodes(this.f.LeftSide);
		this.buttons = this.nodes(this.f.Buttons);
		this.leftLights = this.nodes(this.f.LeftLights);
		this.rightLights = this.nodes(this.f.RightLights);
		for (const n of this.left) n.color = CLEAR;
		// The task's data: the sequence so far (the game's Data bytes).
		this.seq = this.task ? (this.task.data ||= []) : [];
		this.active = false;
		this.ops = [this.seq.length ? REANIMATE : ANIMATE];
		this.start(this.run());
	}

	get pressed() { return this.task?.step ?? 0; }

	grab() { return this.active ? this.buttons : []; }

	// ButtonBehavior OnUp: a button counts when it's let go.
	release(x, y, held) {
		const i = this.buttons.indexOf(held);
		if (i < 0 || !this.task || !this.active || this.state !== "open" || this.task.done || this.pressed >= this.seq.length) return;
		if (this.seq[this.pressed] !== i) {
			this.seq.length = 0;
			this.ops.push(FAIL, ANIMATE);
			return;
		}
		const finished = this.nextStep();
		this.lights(this.rightLights, this.pressed);
		if (finished) {
			this.lights(this.leftLights, this.leftLights.length);
			for (const b of this.buttons) { b.color = GRAY; this.start(this.flash(-1, b, FLASH)); }
			this.closeSoon();
			return;
		}
		this.ops.push(i);
		if (this.pressed >= this.seq.length) this.ops.push(ANIMATE);
	}

	*run() {
		for (;;) {
			const op = this.ops.shift();
			if (op == null) yield;
			else if (typeof op === "number") yield* this.flash(op, this.buttons[op], PRESS_FLASH);
			else if (op === ANIMATE) yield* this.animateNew();
			else if (op === REANIMATE) yield* this.animateOld();
			else if (op === FAIL) {
				this.sound(this.f.FailSound);
				this.allColor(RED);
				yield FLASH;
				this.allColor(WHITE);
				yield FLASH;
				this.allColor(RED);
				yield FLASH;
				this.allColor(WHITE);
				yield FLASH / 2;
			}
		}
	}

	// A new round: one more square on the end, then the whole sequence shown.
	*animateNew() {
		this.setActive(false);
		for (const n of this.left) n.color = CLEAR;
		if (this.task) this.task.step = 0;
		this.lights(this.rightLights, 0);
		this.lights(this.leftLights, this.seq.length);
		yield 1;
		this.seq.push(Math.floor(Math.random() * this.buttons.length));
		this.lights(this.leftLights, this.seq.length);
		yield* this.showSequence();
	}

	// Back at it: the sequence so far shown again.
	*animateOld() {
		this.lights(this.rightLights, this.pressed);
		yield 1;
		this.lights(this.leftLights, this.seq.length);
		yield* this.showSequence();
	}

	*showSequence() {
		for (const i of this.seq) {
			yield* this.flash(i, this.left[i], FLASH);
			yield 0.1;
		}
		this.setActive(true);
	}

	*flash(id, node, time) {
		if (id > -1) this.sound(this.f.ButtonPressSound, { pitch: 0.5 + id / 9 });
		const c = node.color;
		node.color = BLUE;
		yield time;
		node.color = c;
	}

	lights(list, n) { list.forEach((l, i) => { l.color = i < n ? GREEN : GRAY; }); }

	allColor(c) { for (const n of [...this.buttons, ...this.rightLights]) n.color = c; }

	setActive(on) {
		this.active = on;
		for (const b of this.buttons) b.color = on ? WHITE : GRAY;
	}
}

registerMinigame("SimonSaysGame", SimonSaysGame);
