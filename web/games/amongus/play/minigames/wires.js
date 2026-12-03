// Fix Wiring (WireMinigame): four coloured wires on the left, the same four
// colours in another order on the right; drag each wire's end to its colour.
// A wire can be plugged into the wrong colour; the panel's done when all
// four match.
import { Minigame, registerMinigame } from "../minigame.js";

// WireMinigame.colors: red, blue, yellow, magenta (Unity's).
const COLORS = [[1, 0, 0, 1], [0, 0, 1, 1], [1, 0.92, 0.016, 1], [1, 0, 1, 1]];
const OFF = [0.2, 0.2, 0.2, 1];
const TIP_BACK = 0.075; // the tip stops this short of where it points

class WireMinigame extends Minigame {
	begin() {
		for (const r of [...(this.f.selectingWireGlyphs || []), ...(this.f.movingWireGlyphs || []), this.f.selectedWireUI]) {
			const n = this.node(r);
			if (n) n.on = false;
		}
		const symbols = (this.f.Symbols || []).map((x) => x.sprite);
		this.left = this.nodes(this.f.LeftNodes).map((n) => ({
			n, tip: this.s.get(n.path + "/Head"), liner: this.s.get(n.path + "/Wire"),
			parts: [this.s.get(n.path + "/electricity_wiresConnectBase"), this.s.get(n.path + "/Head/electricity_wiresBase1"), this.s.get(n.path + "/Wire")],
			symbol: this.s.get(n.path + "/BaseSymbol"),
		}));
		this.right = this.nodes(this.f.RightNodes).map((n) => ({
			n, parts: [this.s.get(n.path + "/electricity_wiresBase1"), this.s.get(n.path + "/electricity_wiresConnectBase")], symbol: this.s.get(n.path + "/BaseSymbol"),
		}));
		this.leftLights = this.nodes(this.f.LeftLights);
		this.rightLights = this.nodes(this.f.RightLights);
		// Which colour each left wire is (a shuffle); right node i is colour i.
		this.expected = shuffle([0, 1, 2, 3].slice(0, this.left.length));
		this.actual = this.left.map(() => -1);
		this.left.forEach((w, i) => {
			const c = this.expected[i];
			for (const p of w.parts) p.color = COLORS[c];
			w.symbol.sprite = symbols[c];
			this.resetLine(w);
		});
		this.right.forEach((w, i) => {
			for (const p of w.parts) p.color = COLORS[i];
			w.symbol.sprite = symbols[i];
		});
		this.lights();
	}

	// The wire's base on the panel (its node's place).
	baseOf(w) { return [w.n.m[4] + this.s.get("LeftWires").m[4], w.n.m[5] + this.s.get("LeftWires").m[5]]; }
	centerOf(r) { const p = this.s.get("RightWires").m; return [r.n.m[4] + p[4], r.n.m[5] + p[5]]; }

	// The wire stretched from its base to a point (Wire.ResetLine); back in
	// its socket when there's none.
	resetLine(w, to) {
		if (!to) {
			w.liner.local = [0, 0, 0, 0, 0, 0];
			w.tip.local = [1, 0, 0, 1, 0, 0];
			return;
		}
		const [bx, by] = this.baseOf(w);
		const vx = to[0] - bx, vy = to[1] - by, len = Math.hypot(vx, vy) || 1e-6;
		const c = vx / len, s = vy / len;
		w.tip.local = [c, s, -s, c, vx - c * TIP_BACK, vy - s * TIP_BACK];
		w.liner.local = [c * len, s * len, -s, c, vx / 2, vy / 2];
	}

	grab() { return this.left.map((w) => w.tip); }

	update() {
		const i = this.left.findIndex((w) => w.tip === this.held);
		if (i >= 0 && this.pointer && this.state === "open") {
			// Over a right socket the wire snaps into it.
			const w = this.left[i];
			const r = this.right.findIndex((x) => Math.hypot(this.pointer[0] - this.centerOf(x)[0], this.pointer[1] - this.centerOf(x)[1]) <= (x.n.circ?.[2] ?? 0.45));
			this.actual[i] = r;
			this.resetLine(w, r >= 0 ? this.centerOf(this.right[r]) : this.pointer);
		}
		this.lights();
	}

	release(x, y, held) {
		const i = this.left.findIndex((w) => w.tip === held);
		if (i < 0 || this.state !== "open") return;
		if (this.actual[i] === -1) this.resetLine(this.left[i]);
		else {
			const all = this.f.WireSounds || [];
			this.sound(all[Math.floor(Math.random() * all.length)]);
		}
		if (this.actual.every((a, k) => a === this.expected[k])) {
			this.nextStep();
			this.closeSoon();
		}
	}

	// Left lights always lit; a right light when a wire's plugged in there.
	// Both flicker a little (Perlin noise in the game).
	lights() {
		const t = this.t;
		this.leftLights.forEach((l, i) => {
			const k = 1 - noise(i, t * 35) * 0.3;
			const on = [1 * k, 0.92 * k, 0.016 * k, 1];
			l.color = on;
			if (this.rightLights[i]) this.rightLights[i].color = this.actual.includes(i) ? on : OFF;
		});
	}
}

function shuffle(a) {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

// Smooth noise in 0..1 along t, one track per row.
function noise(row, t) {
	const h = (n) => { const x = Math.sin(n * 127.1 + row * 311.7) * 43758.5453; return x - Math.floor(x); };
	const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
	return h(i) * (1 - u) + h(i + 1) * u;
}

registerMinigame("WireMinigame", WireMinigame);
