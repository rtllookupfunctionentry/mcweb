// Prime Shields (ShieldMinigame): seven hexagons, some red (off); click
// each red one white. With all seven on, the big shield gauge turns white
// and spins.
import { Minigame, registerMinigame } from "../minigame.js";

const ALL = 0x7f;
const ON_CHANCE = 0.7; // each hexagon starts on this often
const SPIN = 45; // the gauge, degrees a second

class ShieldMinigame extends Minigame {
	begin() {
		this.hexes = this.nodes(this.f.Shields);
		this.gaugeNode = this.node(this.f.Gauge);
		this.on = col(this.f.OnColor, [1, 1, 1, 1]);
		this.off = col(this.f.OffColor, [1, 0, 0, 1]);
		const hl = this.node(this.f.selectedButtonHighlight);
		if (hl) hl.on = false;
		const s = this.A.sprite(this.hexes[0]?.sr?.s);
		for (const h of this.hexes) h.hitR = s ? Math.min(s.w, s.h) * 0.48 : 0.6;
		do {
			this.shields = 0;
			for (let i = 0; i < this.hexes.length; i++) if (Math.random() < ON_CHANCE) this.shields |= 1 << i;
		} while (this.shields === ALL);
		this.paint();
		this.angle = 0;
	}

	paint() { this.hexes.forEach((h, i) => { h.color = this.shields & (1 << i) ? this.on : this.off; }); }

	grab() { return this.hexes; }

	press(x, y, held) {
		const i = this.hexes.indexOf(held);
		if (i < 0 || this.state !== "open") return;
		this.shields ^= 1 << i;
		this.sound(this.shields & (1 << i) ? this.f.ShieldOnSound : this.f.ShieldOffSound);
		this.paint();
		if (this.shields === ALL) {
			this.nextStep();
			this.closeSoon();
		}
	}

	update(dt) {
		const g = this.gaugeNode;
		if (!g) return;
		// Not primed: a dim red pulse; primed: white, turning.
		if (this.shields === ALL) {
			this.angle += SPIN * dt;
			g.color = [1, 1, 1, 1];
		} else {
			const k = 0.35 + 0.25 * Math.sin(this.t * 4);
			g.color = [1, k, k, 1];
		}
		const r = (this.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), b = g.m;
		g.local = [c * b[0], s * b[0], -s * b[3], c * b[3], b[4], b[5]];
	}
}

const col = (c, d) => (c ? [c.r ?? 1, c.g ?? 1, c.b ?? 1, c.a ?? 1] : d);

registerMinigame("ShieldMinigame", ShieldMinigame);
