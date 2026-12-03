// Clean Vent (VentCleaningMinigame): the vent's grate is shut; click it and
// it swings up, showing the junk inside (pizza slices, tennis balls,
// hairpins). Click each bit to pick it out; a click between two that touch
// takes both. While the screen is up nobody can get into the vent, and
// anyone hiding in it is thrown out (with a shout to the cleaner).
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";

// How many bits: the pool holds 7, the wiki's screenshot has 5 (the count is
// in code that didn't come out of the export).
const MIN_DIRT = 5;
// Cobwebs in two of the four corners (the wiki: "the two corners").
const WEBS = 2;

class VentCleaningMinigame extends Minigame {
	static async extras(A, def) { return { dirt: await A.screen("mg:" + def.pool.Prefab.screen) }; }

	begin() {
		this.vent = this.consoleId;
		this.shut = this.node(this.f.ventLidClosed);
		this.opened = this.node(this.f.ventLidOpened);
		this.shut.on = true;
		this.opened.on = false;
		shuffle(this.nodes(this.f.SpiderWebs)).forEach((n, i) => { if (n) n.on = i < WEBS; });
		this.dirt = [];
		this.app.cleanVent?.(this.vent, true);
	}

	onClose() { this.app.cleanVent?.(this.vent, false); }

	// Someone was hiding in this vent and got thrown out.
	booted(v) { if (v === this.vent && this.busy) this.sound(this.f.ImpostorDiscoveredSound); }

	grab() { return [...this.dirt.map((d) => d.s.root).reverse(), this.shut]; }

	press(x, y, node) {
		if (this.state !== "open" || !node) return;
		if (node === this.shut) return this.openLid();
		// Every bit under the pointer (each is its own button).
		const hx = x, hy = y + this.y;
		const hit = this.dirt.filter((d) => this.s.contains(d.s.root, hx, hy));
		if (!hit.length) return;
		this.dirt = this.dirt.filter((d) => !hit.includes(d));
		this.sound(this.f.CleanedSound);
		if (!this.dirt.length) {
			this.nextStep();
			this.closeSoon();
		}
	}

	openLid() {
		this.shut.on = false;
		this.opened.on = true;
		this.sound(this.f.VentOpenSound);
		const lf = this.A.manifest.values.minigames[this.pool.Prefab.screen]?.f || {};
		const images = lf.DirtImages || [];
		const xs = this.f.XSpan, ys = this.f.YSpan, max = Math.max(MIN_DIRT, this.pool.poolSize || 7);
		const rnd = (a, b) => a + Math.random() * (b - a);
		const n = MIN_DIRT + Math.floor(Math.random() * (max - MIN_DIRT + 1));
		for (let i = 0; i < n; i++) {
			const s = new UiScene(this.app.ui, this.extras.dirt);
			s.root.on = true;
			s.root.sprite = images[Math.floor(Math.random() * images.length)]?.sprite;
			this.dirt.push({ s, x: rnd(xs.min, xs.max), y: rnd(ys.min, ys.max), rot: rnd(0, Math.PI * 2) });
		}
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.dirt?.length) return;
		const m = this.s.root.world, z = this.s.root.wz - 1;
		for (const d of this.dirt) {
			const c = Math.cos(d.rot), s = Math.sin(d.rot);
			d.s.draw({ m: mul(m, [c, s, -s, c, d.x, d.y]), z });
		}
	}
}

function shuffle(a) {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

registerMinigame("VentCleaningMinigame", VentCleaningMinigame);
