// Fill Canisters (FillCanistersGame): a canister slides down into view; drag
// it onto the tank's plug on the left and let go: it plugs in and fills for
// FillTime seconds (the gauge on its side). Full, click it to pull it out and
// it goes away. Two canisters, one step each (a half-filled one starts over
// if the screen is shut).
// Guessed (the positions are private fields set in code): where it waits
// (measured off the wiki's shot), where it plugs in (its nozzle in the
// plug), that a drop more than 1 unit from the plug slides it back with the
// drop sound, that a full one leaves upwards, the slide times.
import { Minigame, registerMinigame } from "../minigame.js";

const START = [-0.76, 1.55], SNAP = [0.15, -0.97], SNAP_R = 1;
const SLIDE_IN = 0.35, SLIDE = 0.15, LEAVE = 0.3;

const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

class FillCanistersGame extends Minigame {
	begin() {
		this.can = this.node(this.f.Canister);
		this.appear = [this.can.m[4], this.can.m[5]];
		this.away = this.appear;
		const bar = this.can.kids.find((k) => k.n === "panel_o2fill_bar");
		this.inner = bar?.kids.find((k) => k.n === "BarInner");
		this.can.dz = -6; // over the tank and its plug
		this.mode = "busy"; // busy (moving), ready (can be dragged), drag, filling, full
		this.start(this.run());
	}

	setPos(x, y) { this.pos = [x, y]; const m = this.can.m; this.can.local = [m[0], m[1], m[2], m[3], x, y]; }

	gaugeTo(v) {
		const n = this.inner;
		if (!n) return;
		const full = n.m[0], left = n.m[4] - full / 2, w = full * Math.min(1, Math.max(0, v));
		n.local = [w, n.m[1], n.m[2], n.m[3], left + w / 2, n.m[5]];
	}

	*slide(from, to, secs) {
		for (let t = 0; t < secs; t += yield) {
			const k = smooth(t / secs);
			this.setPos(from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k);
		}
		this.setPos(to[0], to[1]);
	}

	// A new canister comes down.
	*run() {
		this.mode = "busy";
		this.gaugeTo(0);
		yield* this.slide(this.appear, START, SLIDE_IN);
		this.mode = "ready";
	}

	*fillUp() {
		this.mode = "busy";
		yield* this.slide(this.pos, SNAP, SLIDE);
		this.sound(this.f.PlugInSound);
		this.mode = "filling";
		this.sound(this.f.FillLoop, { loop: true });
		this.filling = true;
		const secs = this.f.FillTime || 2.5;
		for (let t = 0; t < secs; t += yield) this.gaugeTo(t / secs);
		this.gaugeTo(1);
		this.stopSound(this.f.FillLoop);
		this.filling = false;
		this.mode = "full";
	}

	*leave() {
		this.mode = "busy";
		this.sound(this.f.PlugOutSound);
		yield* this.slide(this.pos, this.away, LEAVE);
		if (this.nextStep()) { this.closeSoon(); return; }
		yield 0.2;
		yield* this.run();
	}

	grab() { return [this.can]; }

	press(x, y, held) {
		if (held !== this.can || this.state !== "open") return;
		if (this.mode === "full") { this.start(this.leave()); return; }
		if (this.mode !== "ready") return;
		this.mode = "drag";
		this.sound(this.f.GrabSound);
		const p = this.pointerIn(this.can);
		this.off = p ? [this.pos[0] - p[0], this.pos[1] - p[1]] : [0, 0];
	}

	drag() {
		if (this.mode !== "drag") return;
		const p = this.pointerIn(this.can);
		if (p) this.setPos(p[0] + this.off[0], p[1] + this.off[1]);
	}

	release() {
		if (this.mode !== "drag") return;
		if (Math.hypot(this.pos[0] - SNAP[0], this.pos[1] - SNAP[1]) <= SNAP_R) { this.start(this.fillUp()); return; }
		this.sound(this.f.DropSound);
		this.mode = "busy";
		this.start((function* (g) { yield* g.slide(g.pos, START, SLIDE); g.mode = "ready"; })(this));
	}

	onClose() { if (this.filling) this.stopSound(this.f.FillLoop); }
}

registerMinigame("FillCanistersGame", FillCanistersGame);
