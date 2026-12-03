// Divert Power. In Electrical (DivertPowerMinigame): eight sliders, one per
// system; push the lit one (the task's system) all the way up. At that
// system (AcceptDivertPowerGame): flip the switch to take the power.
import { Minigame, registerMinigame } from "../minigame.js";

const DIM = [0.5, 0.5, 0.5, 1];
const SCROLL = 3; // the wires' dashes, repeats a second at full power

class DivertPowerMinigame extends Minigame {
	begin() {
		this.sliders = this.nodes(this.f.Sliders);
		this.wires = this.nodes(this.f.Wires);
		this.tanks = this.nodes(this.f.Gauges).map((g) => g.kids.find((k) => typeof k.mk === "string"));
		const order = hexBytes(this.f.SliderOrder || "");
		this.target = order.indexOf(this.task?.def.target ?? order[0]);
		if (this.target < 0) this.target = 0;
		this.sliders.forEach((s, i) => { if (i !== this.target) s.color = DIM; });
		this.range = { min: this.f.SliderY?.min ?? -2, max: this.f.SliderY?.max ?? -0.8 };
		this.offsets = this.wires.map(() => 0);
	}

	frac(i) { const s = this.sliders[i], r = this.range; return ((s.local || s.m)[5] - r.min) / (r.max - r.min); }

	grab() { return [this.sliders[this.target]]; }

	update(dt) {
		const s = this.sliders[this.target];
		if (this.held === s && this.pointer && this.state === "open") {
			const r = this.range, y = Math.min(r.max, Math.max(r.min, this.pointerIn(s)[1]));
			s.local = [s.m[0], s.m[1], s.m[2], s.m[3], s.m[4], y];
		}
		this.sliders.forEach((_, i) => {
			const f = this.frac(i);
			this.gauge(this.tanks[i], f + (noise(i, this.t * 51) - 0.5) * 0.025, true);
			this.offsets[i] -= dt * SCROLL * f;
			if (this.wires[i]) this.wires[i].lnOffset = this.offsets[i];
		});
	}

	release(x, y, held) {
		if (held !== this.sliders[this.target] || this.state !== "open") return;
		if (this.frac(this.target) > 1 - 0.05 / (this.range.max - this.range.min)) {
			this.nextStep();
			this.closeSoon();
		}
	}
}

class AcceptDivertPowerGame extends Minigame {
	begin() {
		this.left = this.node(this.f.LeftWireParent).kids;
		this.right = this.node(this.f.RightWireParent).kids;
		this.sw = this.node(this.f.Switch);
		this.flipT = -1;
		this.offset = 0;
	}

	grab() { return [this.sw]; }

	press(x, y, held) {
		if (held !== this.sw || this.flipT >= 0 || this.state !== "open") return;
		this.sound(this.f.SwitchSound);
		this.flipT = 0;
	}

	update(dt) {
		this.offset -= dt * SCROLL;
		for (const w of this.left) w.lnOffset = this.offset;
		if (this.flipT < 0) return;
		const was = this.flipT;
		this.flipT += dt;
		const k = Math.min(1, this.flipT / 0.25), r = (k * Math.PI) / 2;
		this.sw.local = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), this.sw.m[4], this.sw.m[5]];
		if (k >= 1 && was < 0.25) {
			for (const w of this.right) w.lnOff = false;
			this.nextStep();
			this.closeSoon();
		}
		if (k >= 1) for (const w of this.right) w.lnOffset = this.offset;
	}
}

const hexBytes = (h) => Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));

function noise(row, t) {
	const h = (n) => { const x = Math.sin(n * 127.1 + row * 311.7) * 43758.5453; return x - Math.floor(x); };
	const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
	return h(i) * (1 - u) + h(i + 1) * u;
}

registerMinigame("DivertPowerMinigame", DivertPowerMinigame);
registerMinigame("AcceptDivertPowerGame", AcceptDivertPowerGame);
