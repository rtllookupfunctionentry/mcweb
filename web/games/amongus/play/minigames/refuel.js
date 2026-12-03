// Fuel Engines (MultistageMinigame with two RefuelStages): hold the button
// to fill the gas can in Storage, then hold it at an engine to pour the can
// in; then Storage again and the other engine. Letting go keeps what's in
// for the next time it's opened.
import { Minigame, registerMinigame } from "../minigame.js";

const DARK_RED = [90 / 255, 0, 0, 1], RED = [1, 58 / 255, 0, 1], GREEN = [0, 1, 0, 1];

class MultistageMinigame extends Minigame {
	begin() {
		// Which trip this is picks the stage: can, engine, can, engine.
		const refs = this.f.Stages || [];
		const ref = refs[(this.task?.stage ?? 0) % refs.length];
		this.stage = this.node(ref);
		this.stage.on = true;
		const f = (this.sf = this.parts[ref.node]?.f || {});
		this.red = this.node(f.redLight);
		this.green = this.node(f.greenLight);
		const mask = (g) => g?.kids.find((k) => typeof k.mk === "string");
		this.dest = mask(this.node(f.destGauge));
		this.src = mask(this.node(f.srcGauge));
		this.button = this.findIn(this.stage, "engineFuel_Button");
		this.duration = f.RefuelDuration || 3;
		this.timer = typeof this.task?.data === "number" ? this.task.data : 0;
		this.pumping = false;
		this.complete = false;
		this.fill();
	}

	findIn(n, name) {
		if (!n) return null;
		if (n.n === name) return n;
		for (const k of n.kids) { const f = this.findIn(k, name); if (f) return f; }
		return null;
	}

	fill() {
		this.gauge(this.dest, this.timer, true);
		if (this.src) this.gauge(this.src, 1 - this.timer, true);
	}

	grab() { return [this.button]; }

	// The button works on press and on release (ButtonBehavior OnDown + OnUp).
	press(x, y, held) { if (held === this.button) this.refuel(); }
	release(x, y, held) { if (held === this.button) this.refuel(); }

	refuel() {
		if (this.complete) { if (this.state === "open" || this.state === "waiting") this.close(); return; }
		if (this.state !== "open") return;
		this.pumping = !this.pumping;
		this.red.color = this.pumping ? RED : DARK_RED;
		if (this.pumping) this.sound(this.sf.RefuelSound, { loop: true });
		else this.stopSound(this.sf.RefuelSound);
	}

	update(dt) {
		if (this.complete || !this.pumping || this.timer >= 1) return;
		this.timer = Math.min(1, this.timer + dt / this.duration);
		if (this.task) this.task.data = this.timer;
		this.fill();
		if (this.timer < 1) return;
		this.complete = true;
		this.pumping = false;
		this.stopSound(this.sf.RefuelSound);
		this.green.color = GREEN;
		this.red.color = DARK_RED;
		if (this.task) this.task.data = 0;
		this.nextStep();
		this.closeSoon();
	}

	onClose() { if (this.pumping) this.stopSound(this.sf.RefuelSound); }
}

registerMinigame("MultistageMinigame", MultistageMinigame);
