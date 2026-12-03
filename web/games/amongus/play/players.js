// Crewmates: who they are, where they are (others' positions arrive over the
// network and are shown a moment behind, smoothed), and how they're drawn.
import { rgba } from "./gfx.js";
import { frameAt } from "./world.js";
import { wear, NO_LOOK } from "./cosmetics.js";

// The game's 18 player colours: [name, body, shadow]. From memory of the
// game's palette; to check side by side with the real game.
export const COLORS = [
	["Red", "#c61111", "#7a0838"], ["Blue", "#132ed2", "#09158e"], ["Green", "#11802d", "#0a4d2e"],
	["Pink", "#ee54bb", "#ac2bae"], ["Orange", "#f07d0d", "#b43e15"], ["Yellow", "#f6f657", "#c38822"],
	["Black", "#3f474e", "#1e1f26"], ["White", "#d7e1f1", "#8495c0"], ["Purple", "#6b2fbc", "#3b177c"],
	["Brown", "#71491e", "#5e2615"], ["Cyan", "#38ffdd", "#24a9bf"], ["Lime", "#50f039", "#15a842"],
	["Maroon", "#5f1d2e", "#410f1a"], ["Rose", "#ecc0d3", "#de92b3"], ["Banana", "#f0e7a8", "#d2bc89"],
	["Gray", "#758593", "#465664"], ["Tan", "#918877", "#51413e"], ["Coral", "#d76464", "#b44362"],
];
// Each colour's name in the game's words (string ids, in COLORS order).
export const COLOR_NAME_IDS = [346, 345, 348, 349, 344, 351, 352, 350, 353, 347, 354, 355, 2143, 2144, 2145, 2146, 2147, 2154];
export const NAME_MAX = 10; // the game's name length limit

// How far behind real time others are shown, so there's always a next
// position to move towards.
const BEHIND_MS = 100;

export class Player {
	constructor(id, name, color, look = NO_LOOK) {
		this.id = id;
		this.name = name;
		this.color = color;
		this.look = look; // { hat, visor, skin } (cosmetics.js)
		this.x = 0; this.y = 0;
		this.flip = false; this.moving = false;
		this.t = 0; // animation clock
		this.hop = 0; // bumps on each teleport, so others snap instead of sliding
		this.snaps = []; // others: [time, x, y, flip, moving]
		this.vent = null; // the vent they're in
		this.ventAnim = null; // { key, t0 (ms) }: jumping into or out of a vent
	}

	// A position from the network (others only).
	heard(now, x, y, flip, moving, hop) {
		if (hop !== this.hop) { this.hop = hop; this.snaps.length = 0; this.x = x; this.y = y; }
		this.snaps.push([now, x, y, flip, moving]);
		if (this.snaps.length > 30) this.snaps.splice(0, this.snaps.length - 30);
	}

	// Others: moves to where they were BEHIND_MS ago.
	follow(now, dt) {
		const s = this.snaps, at = now - BEHIND_MS;
		this.t += dt;
		if (!s.length) return;
		while (s.length > 2 && s[1][0] <= at) s.shift();
		const [a, b] = s.length > 1 && s[0][0] <= at ? [s[0], s[1]] : [s[0], s[0]];
		const k = b[0] > a[0] ? Math.min(1, (at - a[0]) / (b[0] - a[0])) : 1;
		this.x = a[1] + (b[1] - a[1]) * k;
		this.y = a[2] + (b[2] - a[2]) * k;
		const last = k >= 1 ? b : a;
		this.flip = last[3];
		this.moving = last[4] && (s.length > 1 || now - last[0] < 250);
	}
}

// Draws crewmates with the game's recolour, what they wear and a name tag
// above the head.
export class Painter {
	constructor(gfx, A) {
		this.gfx = gfx;
		this.A = A;
		this.V = A.manifest.values || {};
		this.tags = new Map(); // "name|style" -> sprite
	}

	// p.dead: drawn as a ghost (see-through, floating). In a vent: not drawn
	// once they've jumped in (p.ventAnim plays first, and on the way out).
	// as: who they look like ({ name, color, look }: a Shapeshifter's
	// disguise); alpha: how see-through (a vanished Phantom, to those who see it).
	draw(p, { seen = false, nameColor = "#ffffff", as = null, alpha = 1 } = {}) {
		const { gfx, A, V } = this;
		const feet = V.colliderOffsetY ?? -0.2545;
		let key = p.dead ? "ghost" : p.moving ? "walk" : "idle", t = p.t;
		const va = p.ventAnim && A.manifest.anims[p.ventAnim.key];
		const vt = va ? (performance.now() - p.ventAnim.t0) / 1000 : 0;
		if (va && vt < va.length) { key = p.ventAnim.key; t = vt; }
		else if (p.vent != null) return;
		const anim = A.manifest.anims[key];
		const look = as || p, [, body, back] = COLORS[look.color] || COLORS[0];
		const z = (p.y + feet) / 1000 - 0.0005;
		const tint = p.dead || alpha < 1 ? rgba("#ffffff", (p.dead ? 0.5 : 1) * alpha) : undefined;
		const colors = { body: rgba(body), back: rgba(back) }, scale = V.bodyLocalScale ?? 0.35;
		gfx.sprite(A.sprite(frameAt(anim, t)), { x: p.x, y: p.y, z, flip: p.flip, scale, ...colors, seen, tint });
		wear(gfx, A, look.look, { anim, key, t, x: p.x, y: p.y, z, flip: p.flip, scale, colors, seen, tint });
		// NameText_TMP: Liberation Sans Bold, size 2.3 at scale 0.7, white with
		// a dark outline, just above the head.
		gfx.sprite(this.tag(look.name, nameColor), { x: p.x, y: p.y + 0.52, z: z - 0.245, seen, tint });
	}

	tag(name, color) {
		const key = name + "|" + color;
		let s = this.tags.get(key);
		if (s) return s;
		const px = 64, em = 0.161; // canvas pixels per em; em in world units
		const c = document.createElement("canvas"), g = c.getContext("2d");
		const font = `bold ${px}px "Liberation Sans", Arimo, Arial, sans-serif`;
		g.font = font;
		const w = Math.ceil(g.measureText(name).width + px * 0.4), h = Math.ceil(px * 1.35);
		c.width = Math.max(4, w); c.height = h;
		g.font = font;
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.lineJoin = "round";
		g.lineWidth = px * 0.16;
		g.strokeStyle = "rgba(0,0,0,0.9)";
		g.strokeText(name, c.width / 2, h / 2);
		g.fillStyle = color;
		g.fillText(name, c.width / 2, h / 2);
		const tex = this.gfx.texture(c);
		s = { tex, u0: 0, v0: 0, u1: 1, v1: 1, w: (c.width / px) * em, h: (h / px) * em, px: 0.5, py: 0.5 };
		this.tags.set(key, s);
		return s;
	}
}
