// Reboot Wifi (WifiGame): the router is on, its lights flickering. Pull the
// lever down: the lights go out and it asks you to come back in 60 s (the
// task's timer runs on with the panel shut). Come back, push the lever up,
// the lights come on one by one: reboot complete.
import { Minigame, registerMinigame } from "../minigame.js";

const WAIT_S = 60; // WifiGame.WaitDuration
const S = { required: 256, powerOn: 257, wait: 258, returnIn: 259, complete: 260 };
// The lever's travel in panel_wifi_bg (SlideBar.Range isn't packed: read off
// the track in the art; guess).
const LEVER = { min: -2.75, max: 0.4 };
const OFF_BELOW = 0.1, ON_ABOVE = 0.9; // of its travel
const MARQUEE = 1.2; // units a second the status scrolls when it doesn't fit (TextMarquee; guess)

class WifiGame extends Minigame {
	begin() {
		this.lever = this.node(this.f.Slider);
		this.status = this.node(this.f.StatusText);
		this.lights = this.nodes(this.f.Lights);
		this.mask = this.s.get("panel_wifi_bg/TextMask");
		this.status.clipTo = this.mask.path;
		this.d = this.task ? (this.task.data ||= { off: false }) : { off: false };
		this.lit = this.lights.map(() => false);
		this.scroll = 0;
		if (!this.d.off) this.turnOn(true);
		else this.turnOff(true);
	}

	setLever(v) {
		this.value = Math.min(1, Math.max(0, v));
		const n = this.lever;
		n.local = [n.m[0], n.m[1], n.m[2], n.m[3], n.m[4], LEVER.min + (LEVER.max - LEVER.min) * this.value];
	}

	light(i, on) { this.lit[i] = on; this.lights[i].sprite = (on ? this.f.LightOn : this.f.LightOff)?.sprite; }

	setText(t) { if (this.status.text !== t) { if (!this.status.text?.startsWith(t.slice(0, 8))) this.scroll = 0; this.status.text = t; } }

	// first: as it opens (no sound, nothing finished).
	turnOn(first) {
		this.setLever(1);
		if (first) {
			this.d.off = false;
			this.setText(this.str(S.required));
			this.lights.forEach((_, i) => this.light(i, true));
			this.lightsGo = this.runLights(false);
			this.start(this.lightsGo);
		} else {
			this.booting = true; // (shut before it's back up: power it on again next time)
			this.setText(this.str(S.wait));
			this.start(this.runLights(true));
		}
	}

	turnOff(first) {
		this.d.off = true;
		this.setLever(0);
		this.lights.forEach((_, i) => this.light(i, false));
		this.lightsGo = null;
		if (!first && this.task) this.task.timer = WAIT_S;
		this.showWait();
	}

	showWait() {
		const left = this.task?.timer ?? 0;
		this.setText(left > 0 ? this.str(S.returnIn, String(Math.ceil(left))) : this.str(S.powerOn));
	}

	// The lights: flickering at random while it runs; coming on in turn as it
	// finishes rebooting (RunLights / CoBlinkLight; timings guessed).
	*runLights(finishing) {
		const me = finishing ? null : this.lightsGo;
		if (finishing) {
			// About 2.5 s to come back up (the wiki), then done.
			for (let i = 0; i < this.lights.length; i++) { yield 2.5 / this.lights.length; this.light(i, true); }
			this.d.off = false;
			this.setText(this.str(S.complete));
			this.nextStep();
			this.closeSoon();
			return;
		}
		while (this.lightsGo === me && !this.d.off) {
			const i = Math.floor(Math.random() * this.lights.length);
			this.light(i, !this.lit[i]);
			if (!this.lit[i]) this.start(this.blinkBack(i, 0.05 + Math.random() * 0.15));
			yield 0.03 + Math.random() * 0.12;
		}
	}

	*blinkBack(i, delay) { yield delay; if (!this.d.off) this.light(i, true); }

	grab() { return [this.lever]; }

	press(x, y, held) {
		if (held !== this.lever) return;
		const p = this.pointerIn(this.lever);
		this.grabOff = this.lever.local[5] - p[1];
	}

	drag(x, y, held) {
		if (held !== this.lever || this.state !== "open" || this.booting) return;
		const p = this.pointerIn(this.lever);
		const was = this.value;
		this.setLever((p[1] + this.grabOff - LEVER.min) / (LEVER.max - LEVER.min));
		if (!this.d.off && this.value < OFF_BELOW && was >= OFF_BELOW && !this.task?.done) {
			this.sound(this.f.SliderClick);
			this.turnOff(false);
			this.held = null;
		} else if (this.d.off && this.value > ON_ABOVE && !(this.task?.timer > 0) && !this.task?.done) {
			this.sound(this.f.SliderClick);
			this.held = null;
			this.turnOn(false);
		}
	}

	release(x, y, held) {
		if (held !== this.lever || this.booting) return;
		// Not far enough: it drops back where it was.
		this.setLever(this.d.off ? 0 : 1);
	}

	update(dt) {
		if (this.d.off && !this.booting && !this.task?.done) this.showWait();
		// TextMarquee: words wider than the window scroll through it, starting
		// at its left edge and coming back round from the right.
		const n = this.status, lay = n._lay, sx = n.m[0], win = this.mask.m[0];
		if (lay && lay.w * sx > win) {
			this.scroll += dt * MARQUEE;
			const span = lay.w * sx + win, winL = this.mask.m[4] - win / 2;
			const left = winL + win - ((this.scroll + win) % span);
			n.local = [n.m[0], n.m[1], n.m[2], n.m[3], left - lay.quads[0] * sx, n.m[5]];
		} else n.local = null;
	}
}

registerMinigame("WifiGame", WifiGame);
