// Security's cameras (SurveillanceMinigame): the four hallway cameras live
// on one screen, each drawn from its own camera into a 256-high picture
// (256 x CamAspect wide) and put on its viewport. With comms down each view
// is static with "[ C O M M S   D I S A B L E D ]" blinking over it. While a
// living player watches, the cameras' red lights blink (the host counts the
// watchers).
import { Minigame, registerMinigame } from "../minigame.js";
import { pack } from "../text.js";

const TEX_H = 256; // SurveillanceMinigame.Begin: RenderTexture (256 x aspect, 256)
const FILL = [0, 0, 0, 0.5]; // FillQuad (GradientMat; its shader didn't export): the room behind, dimmed
const STATIC_A = 0.18; // how strongly the static shows over what's under it
const STATIC_PX = 1; // screen pixels to a speck of static
const WHITE_QUAD = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };

class SurveillanceMinigame extends Minigame {
	begin() {
		const N = this.A.manifest.values.minigames[this.key]?.nodes || {};
		this.ports = this.nodes(this.f.ViewPorts);
		this.sabTexts = (this.f.SabText || []).map((r) => ({ n: this.node(r), blink: N[r.node]?.AlphaBlink }));
		this.fill = this.node(this.f.FillQuad);
		this.noiseNodes = this.s.nodes.filter((n) => n.n === "Noise"); // the side monitors' static
		this.cams = this.app.world?.map.cams || [];
		this.app.camsOn?.(true);
	}

	onClose() { this.app.camsOn?.(false); }

	update() {
		const comms = !!this.app.sab?.comms;
		for (const { n, blink } of this.sabTexts) {
			if (!n) continue;
			n.on = comms;
			if (comms && blink) n.color = [1, 0, 0, (this.t % blink.Period) / blink.Period < blink.Ratio ? blink.AlphaRange.max : blink.AlphaRange.min];
		}
	}

	draw() {
		super.draw();
		if (this.state === "closed") return;
		const gfx = this.app.ui.gfx, comms = !!this.app.sab?.comms;
		if (this.fill?.world) gfx.sprite(WHITE_QUAD, { hud: true, m: this.fill.world, z: this.s.root.wz + 1, tint: pack(FILL) });
		for (let i = 0; i < this.ports.length; i++) {
			const n = this.ports[i], cam = this.cams[i];
			if (!n?.world) continue;
			if (comms || !cam) { this.drawStatic(gfx, n); continue; }
			const w = Math.round(TEX_H * (cam.aspect || 1));
			const rt = gfx.target("cam" + i, w, TEX_H);
			const [vx, vy] = cam.view || [cam.x, cam.y]; // its hallway (see the pack's tasks.mjs)
			const view = { x: vx + cam.offset[0], y: vy + cam.offset[1], halfH: cam.size, halfW: cam.size * (cam.aspect || 1) };
			gfx.drawInto(rt, view, () => this.app.drawWorld?.(gfx));
			gfx.sprite({ tex: rt, u0: 0, v0: 1, u1: 1, v1: 0, w: 1, h: 1, px: 0.5, py: 0.5 }, { hud: true, m: n.world, z: n.wz });
		}
		for (const n of this.noiseNodes) if (n.world) this.drawStatic(gfx, n);
	}

	// A quad of static (NoiseMaterial), moving every frame.
	drawStatic(gfx, n) {
		const tex = gfx.noise(), m = n.world;
		const pxW = Math.hypot(m[0], m[1]) * (gfx.canvas.height / (gfx.hudView.halfH * 2));
		const pxH = Math.hypot(m[2], m[3]) * (gfx.canvas.height / (gfx.hudView.halfH * 2));
		const u = Math.random(), v = Math.random();
		const s = { tex, u0: u, v0: v, u1: u + pxW / STATIC_PX / tex.w, v1: v + pxH / STATIC_PX / tex.h, w: 1, h: 1, px: 0.5, py: 0.5 };
		gfx.sprite(s, { hud: true, m, z: n.wz, tint: pack([1, 1, 1, STATIC_A]) });
	}
}

registerMinigame("SurveillanceMinigame", SurveillanceMinigame);
