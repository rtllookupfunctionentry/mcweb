// Run Diagnostics (DiagnosticGame, MIRA HQ Launchpad): the space bar on the
// keyboard blinks; press it and a 90 s scan runs on the ship outline (the
// percent counting down, one tick a percent), going on with the panel shut
// and through meetings (the task's timer, as Inspect Sample's). When it's
// over, the nodes show on the outline, one red: pick it to finish. Blue ones
// do nothing. The three bars on the right wobble all the while
// (GaugeRandomizer).
// From the wiki: the percent counts down from 99%, a tick every 0.909 s, 90 s;
// blue nodes have no effect. Screenshots: "Begin Diagnostics" with the space
// bar red, "51%" with the lower half shaded, "Pick Anomaly" with one red node.
// The shade fills up as the percent (time left) counts down: 51% shows 49%
// shaded, the end shows it all shaded.
// Guessed: the blink (red/white every 0.5 s); the bars' noise (smooth value noise, Frequency/4 per second,
// Offset as the seed; height = Range.Lerp(noise), bottom kept in place).
// Testing: ?debug&mg=DiagnosticGame&fast makes the scan 3 s.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { begin: 214, pick: 169 };
const RED = [0.914, 0.19, 0.129, 1], WHITE = [1, 1, 1, 1]; // RED: the blinking space bar, off "Run Diagnostics start.png"
// The nodes' colours (white sprites; goodBarColor and the anomaly's red, read
// off the wiki's "Run Diagnostics end.png").
const NODE_BLUE = [0.576, 0.761, 0.898, 1], NODE_RED = [0.894, 0.31, 0.24, 1];
const BLINK_S = 0.5;
// GaugeRandomizer per bar (from the prefab): Range min/max, Frequency, Offset.
const BARS = { LeftTank: [1.9, 2.1, 2, 1], MidTank: [0.4, 0.6, 9, 5], RightTank: [1.1, 1.3, 5, 10] };
const FAST = typeof location !== "undefined" && /[?&]debug\b/.test(location.search) && /[?&]fast\b/.test(location.search);

const hash = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i) + (hash(i + 1) - hash(i)) * u; };

class DiagnosticGame extends Minigame {
	begin() {
		this.mask = this.node(this.f.Gauge).kids.find((k) => typeof k.mk === "string");
		this.button = this.node(this.f.StartButton);
		this.label = this.node(this.f.Text);
		this.targets = this.nodes(this.f.Targets);
		this.length = FAST ? 3 : this.f.TimePerStep || 90;
		this.bars = Object.entries(BARS).map(([path, r]) => {
			const n = this.s.get(path), s = this.A.sprite(n.sr.s);
			return { n, r, h0: n.sr.size[1], py: s?.py ?? 0.5 };
		});
		this.d = this.task ? (this.task.data ||= { anomaly: Math.floor(Math.random() * this.targets.length) }) : { anomaly: Math.floor(Math.random() * this.targets.length) };
		this.tm = this.task || { timer: null }; // (the task's timer runs on in the match)
		this.lastPercent = -1;
		this.picked = false;
		this.show();
	}

	get phase() {
		const t = this.tm.timer;
		return t == null ? "ready" : t > 0 ? "running" : "pick";
	}

	show() {
		const p = this.phase;
		this.button.color = WHITE;
		this.targets.forEach((n, i) => {
			n.on = p === "pick";
			n.color = i === this.d.anomaly ? NODE_RED : NODE_BLUE;
		});
		if (p === "ready") { this.label.text = this.str(S.begin); this.gauge(this.mask, 0, true); }
		if (p === "pick") { this.label.text = this.str(S.pick); this.gauge(this.mask, 1, true); }
		this.shown = p;
	}

	grab() { return [this.button, ...this.targets]; }

	press(x, y, held) {
		if (this.state !== "open" || !held) return;
		if (held === this.button) {
			if (this.phase !== "ready") return;
			this.tm.timer = this.length;
			this.sound(this.f.StartSound);
			this.show();
			return;
		}
		// PickAnomaly: only the red one counts.
		const i = this.targets.indexOf(held);
		if (i !== this.d.anomaly || this.phase !== "pick" || this.picked) return;
		this.picked = true;
		this.sound(this.f.CorrectSound);
		this.nextStep();
		this.closeSoon();
	}

	update(dt) {
		for (const { n, r: [lo, hi, freq, off], h0, py } of this.bars) {
			const h = lo + (hi - lo) * noise(off * 7.31 + this.t * freq / 4);
			n.size = [n.sr.size[0], h];
			const m = n.m;
			n.local = [m[0], m[1], m[2], m[3], m[4], m[5] + (h - h0) * py];
		}
		if (!this.task && this.tm.timer > 0) this.tm.timer = Math.max(0, this.tm.timer - dt);
		const p = this.phase;
		if (p !== this.shown) this.show();
		if (p === "ready") { this.button.color = Math.floor(this.t / BLINK_S) % 2 ? WHITE : RED; return; }
		if (p !== "running") return;
		const percent = Math.floor((this.tm.timer / this.length) * 100);
		if (percent !== this.lastPercent) {
			if (this.lastPercent >= 0) this.sound(this.f.TickSound);
			this.lastPercent = percent;
			this.label.text = `${percent}%`;
		}
		this.gauge(this.mask, 1 - this.tm.timer / this.length, true);
	}
}

registerMinigame("DiagnosticGame", DiagnosticGame);
