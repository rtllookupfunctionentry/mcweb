// Fix Lights (SwitchMinigame): five switches; each one's light is green when
// it's the way it should be. Flip them all right and the lights come back.
// The top line is noisier the more are wrong, the bottom line rises as they
// come right, and the middle bar shows how bright the lights are.
import { Minigame, registerMinigame } from "../minigame.js";
import { RadioWave, FlatWave } from "./waves.js";

const BOTTOM_TOP = 0.47; // the bottom line's height with every switch right
const FLICKER = 0.04; // the bar's jitter (Perlin noise at 51 a second)

class SwitchMinigame extends Minigame {
	begin() {
		const f = this.f, N = this.A.manifest.values.minigames[this.key]?.nodes || {};
		this.switches = this.nodes(f.switches);
		this.lights = this.nodes(f.lights);
		for (const n of this.switches) n.sr = { ...n.sr }; // flipped per switch
		this.on = rgba(f.OnColor);
		this.off = rgba(f.OffColor);
		this.top = new RadioWave(this.node(f.top), N[f.top.node].RadioWaveBehaviour);
		this.bottom = new FlatWave(this.node(f.bottom), N[f.bottom.node].FlatWaveBehaviour);
		this.middle = this.node(f.middle);
		this.mask = this.s.get(N[f.middle.node].HorizontalGauge.Mask.node);
		this.node(f.selectorHighlight).on = false; // a controller's
		this.clock = 0;
		this.show();
	}

	get active() { return this.app.sab?.k === "lights"; }

	grab() { return this.switches; }

	// A switch flips when it's pressed (ButtonBehavior OnDown).
	press(x, y, node) {
		const i = this.switches.indexOf(node);
		if (i < 0 || this.state !== "open" || !this.active) return;
		this.sound(this.f.FlipSound);
		const sab = this.app.sab;
		sab.sw ^= 1 << i; // shown at once; the host's word follows
		this.app.fix?.({ k: "lights", c: this.consoleId, i });
	}

	// The switches, their lights and the lines (SwitchMinigame.FixedUpdate).
	show() {
		const sab = this.app.sab || { sw: 0, ex: 0, level: 1 };
		let right = 0;
		for (let i = 0; i < this.switches.length; i++) {
			const b = 1 << i, on = sab.sw & b;
			const ok = on === (sab.ex & b);
			if (ok) right++;
			this.lights[i].color = ok ? this.on : this.off;
			this.switches[i].sr.fy = !on;
		}
		const k = right / this.switches.length;
		this.bottom.center = BOTTOM_TOP * k;
		this.top.noise = 1 - k;
		this.gauge(this.mask, sab.level + (noise(this.clock * 51) - 0.5) * FLICKER);
		return right === this.switches.length;
	}

	update(dt) {
		this.clock += dt;
		this.top.step(dt);
		this.bottom.step(dt);
		const all = this.show();
		if (this.state === "open" && (all || !this.active)) this.closeSoon(0.5);
	}

	draw() {
		if (this.state !== "closed") {
			const gfx = this.app.ui.gfx;
			this.top.place(gfx);
			this.bottom.place(gfx);
		}
		super.draw();
	}
}

const rgba = (c) => [c.r, c.g, c.b, c.a];

// Smooth noise 0..1 (in place of Unity's Mathf.PerlinNoise along a line).
function noise(t) {
	const i = Math.floor(t), f = t - i, h = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
	const u = f * f * (3 - 2 * f);
	return h(i) + (h(i + 1) - h(i)) * u;
}

registerMinigame("SwitchMinigame", SwitchMinigame);
