// A UI prefab from the game (the meeting screen, a vote row, HUD buttons...)
// drawn on the HUD layer: the builder's node tree (local transforms, sprites,
// text, click boxes, screen-edge anchoring) with what the game changes at
// run time (shown/hidden, words, sprites, colours) set per node.
import { slicedQuads } from "./gfx.js";
import { layout, sdfParams, underlayParams, pack } from "./text.js";
import { frameAt } from "./world.js";

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const at = (x, y, s = 1) => [s, 0, 0, s, x, y];
const WHITE = [1, 1, 1, 1];
const LINE_QUAD = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0, py: 0.5 };
const cmul = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3] * b[3]];

// AspectPosition's edges (EdgeAlignments flags).
const LEFT = 1, RIGHT = 2, BOTTOM = 4, TOP = 8, POINT = 16;

// Hover sounds: the buttons found under the pointer while run() works out
// what it's over (every hit() in it), each sounding as the pointer reaches it.
let probe = null, hovered = new Set();
export function hoverSounds(sound, run) {
	probe = new Set();
	try { run(); } finally {
		for (const n of probe) if (!hovered.has(n) && n.snd?.h) sound?.(n.snd.h);
		hovered = probe;
		probe = null;
	}
}

export class UiScene {
	// ctx: { A, gfx, fonts }; def: { name, nodes } from the manifest's ui.
	constructor(ctx, def) {
		this.ctx = ctx;
		this.t = 0;
		// on: the object is active; srOff/txOff: its sprite or text component is off.
		this.nodes = def.nodes.map((n) => ({ ...n, kids: [], on: !!n.a, srOff: !!n.sr?.off, txOff: !!n.tx?.off }));
		this.byPath = new Map();
		for (const n of this.nodes) {
			if (n.p >= 0) {
				const parent = this.nodes[n.p];
				parent.kids.push(n);
				n.path = parent.path ? parent.path + "/" + n.n : n.n;
			} else n.path = "";
			if (!this.byPath.has(n.path)) this.byPath.set(n.path, n);
			// A button with a click sound (PassiveButton.ClickSound) sounds it
			// whenever its click handler runs.
			if (n.snd?.c) {
				let handler = null;
				Object.defineProperty(n, "click", {
					get: () => handler && ((...args) => { ctx.sound?.(n.snd.c); return handler(...args); }),
					set: (f) => { handler = f; },
					enumerable: true,
				});
			}
		}
		this.root = this.nodes[0];
		// Sprites shown only inside a sprite mask: cut to the nearest mask (the
		// game's masks work by sorting range; here by family).
		const masks = this.nodes.filter((n) => typeof n.mk === "string");
		for (const n of this.nodes) {
			if (n.sr?.mask !== 1 || n.clipTo != null) continue;
			let mask = null;
			for (let a = n.p >= 0 ? this.nodes[n.p] : null; a && !mask; a = a.p >= 0 ? this.nodes[a.p] : null) mask = a.kids.find((k) => typeof k.mk === "string") || (typeof a.mk === "string" ? a : null);
			mask ||= masks[0];
			if (mask) n.clipTo = mask.path;
		}
	}

	// A node by its path under the root ("" = the root), e.g.
	// "MeetingContents/ButtonStuff/TitleText_TMP".
	get(path) {
		const n = this.byPath.get(path);
		if (!n) throw new Error(`${this.root.n}: no ${path}`);
		return n;
	}
	show(path, on = true) { this.get(path).on = on; return this; }
	// Turns a node's sprite and text components on or off (not its children).
	enable(path, on = true) { const n = this.get(path); n.srOff = !on; n.txOff = !on; return n; }
	has(path) { return this.byPath.has(path); }
	text(path, t) { const n = this.get(path); n.text = t; return n; }

	// A whole clip at t seconds (values.clips: position, rotation, scale,
	// sprite, active and alpha curves by node path), over the nodes' own
	// placement: keys in between are eased straight from one to the next.
	// base: the node the clip's paths start from (its Animator's).
	animate(clip, t, base = "") {
		if (!clip) return;
		t = clip.loop ? t % (clip.length || 1) : Math.min(t, clip.length);
		for (const tr of clip.tracks) {
			const n = this.byPath.get(base && tr.path ? base + "/" + tr.path : base || tr.path);
			if (!n || !tr.t.length) continue;
			let i = 0;
			while (i + 1 < tr.t.length && tr.t[i + 1] <= t) i++;
			const stepped = tr.k === "sprite" || tr.k === "on", v0 = tr.v[i], v1 = tr.v[Math.min(i + 1, tr.v.length - 1)];
			const f = stepped || i + 1 >= tr.t.length || t <= tr.t[i] ? 0 : (t - tr.t[i]) / (tr.t[i + 1] - tr.t[i]);
			const mix = (a, b) => (Array.isArray(a) ? a.map((x, j) => x + (b[j] - x) * f) : a + (b - a) * f);
			const v = stepped ? v0 : mix(v0, v1);
			if (tr.k === "sprite") n.sprite = v;
			else if (tr.k === "on") n.on = !!v;
			else if (tr.k === "alpha") { const c = n.color || n.sr?.c || n.tx?.c || WHITE; n.color = [c[0], c[1], c[2], v]; }
			else (n._pose ||= pose(n.m))[tr.k] = v;
		}
		for (const n of this.nodes) if (n._pose) n.local = unpose(n._pose);
	}

	// Plays an animation clip on a node from now.
	play(path, anim) { const n = this.get(path); n.anim = anim; n.t0 = this.t; return n; }

	// Draws the tree under m (HUD units), z offset added to every depth; clip:
	// [x0, y0, x1, y1] on the HUD to show it only inside (a scrolling list).
	draw({ m = IDENTITY, z = 0, clip } = {}) {
		this.drawNode(this.root, m, z, clip);
	}

	place(n) {
		if (!n.edge) return n.m;
		// Kept a set distance in from a screen edge, as AspectPosition does.
		const v = this.ctx.gfx.hudView, [al, dx, dy, ax = 0.5, ay = 0.5] = n.edge;
		if (al & POINT) return [n.m[0], n.m[1], n.m[2], n.m[3], (ax * 2 - 1) * v.halfW + dx, (ay * 2 - 1) * v.halfH + dy];
		const x = al & LEFT ? -v.halfW + dx : al & RIGHT ? v.halfW - dx : dx;
		const y = al & BOTTOM ? -v.halfH + dy : al & TOP ? v.halfH - dy : dy;
		return [n.m[0], n.m[1], n.m[2], n.m[3], x, y];
	}

	drawNode(n, pm, pz, clip) {
		if (!n.on) return;
		const local = n.local || this.place(n);
		const m = mul(pm, local), z = pz + (n.dz ?? n.z);
		n.world = m; n.wz = z;
		// clipTo: this part shows only inside another node's sprite (like the
		// game's sprite masks), e.g. a crewmate inside its vote row (and inside
		// whatever clips the whole scene).
		if (n.clipTo != null) { // ("" is the root)
			const b = this.boundsOf(this.get(n.clipTo));
			if (b) clip = clip ? [Math.max(b[0], clip[0]), Math.max(b[1], clip[1]), Math.min(b[2], clip[2]), Math.min(b[3], clip[3])] : b;
		}
		this.clip = clip;
		if (n.sr && !n.srOff) this.drawSprite(n, m, z);
		if (n.ln && !(n.lnOff ?? n.ln.off)) this.drawLine(n, m, z);
		if (n.tx && !n.txOff) this.drawText(n, m, z);
		for (const k of n.kids) this.drawNode(k, m, z, clip);
	}

	// A node's sprite (or its mask's) as an upright rectangle in HUD units
	// (from the last draw).
	boundsOf(n) {
		const sk = n.sr ? n.sprite ?? n.sr.s : n.mk;
		const s = n.world && typeof sk === "string" && this.ctx.A.sprite(sk);
		if (!s) return null;
		const [w, h] = n.size || n.sr?.size || [s.w, s.h];
		const l = -s.px * w, b = -s.py * h, m = n.world;
		const xs = [l, l + w].flatMap((x) => [m[0] * x + m[2] * b + m[4], m[0] * x + m[2] * (b + h) + m[4]]);
		const ys = [l, l + w].flatMap((x) => [m[1] * x + m[3] * b + m[5], m[1] * x + m[3] * (b + h) + m[5]]);
		const r = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
		const key = r.map((v) => v.toFixed(4)).join();
		if (n._clipKey !== key) { n._clipKey = key; n._clip = r; }
		return n._clip;
	}

	drawSprite(n, m, z) {
		const { A, gfx } = this.ctx, sr = n.sr;
		let key = n.sprite !== undefined ? n.sprite : sr.s;
		if (n.anim) key = frameAt(A.manifest.anims[n.anim], this.t - (n.t0 || 0)) || key;
		const s = key && A.sprite(key);
		if (!s) return;
		if (sr.fx || sr.fy) m = mul(m, [sr.fx ? -1 : 1, 0, 0, sr.fy ? -1 : 1, 0, 0]);
		const o = { hud: true, m, z, order: sr.order || 0, tint: pack(n.color || sr.c || WHITE), clip: this.clip };
		if (sr.mode) {
			const [w, h] = n.size || sr.size;
			const ck = s.name + "|" + w + "|" + h;
			if (n._sk !== ck) { n._sk = ck; n._sq = slicedQuads(s, w, h); }
			o.quads = n._sq;
		}
		if (sr.mat === "replace") o.flat = true;
		if (sr.mat === "map") o.mapShade = true;
		if (n.body != null) { o.body = n.body; o.back = n.back; }
		if (n.cool != null) o.cool = n.cool; // CooldownShader's _Percent
		if (n.desat) o.desat = n.desat; // washed out, 0..1
		gfx.sprite(s, o);
	}

	// A LineRenderer: each segment a strip ln.w wide (corners squared off),
	// its texture repeated along it (Tile: rep per unit; Stretch: rep over
	// the whole line), shifted by its offset plus n.lnOffset (scrolling
	// dashes). n.pts replaces its points; n.color its colour.
	drawLine(n, m, z) {
		const ln = n.ln, pts = n.pts || ln.pts;
		if (pts.length < 4) return;
		const { A, gfx } = this.ctx, s = ln.tex && A.sprite(ln.tex);
		const tint = pack(n.color || ln.c || WHITE), w = n.lineW ?? ln.w, hw = w / 2;
		const P = ln.loop ? [...pts, pts[0], pts[1]] : pts;
		let total = 0;
		for (let i = 2; i < P.length; i += 2) total += Math.hypot(P[i] - P[i - 2], P[i + 1] - P[i - 1]);
		const [rep, off0] = ln.tile || [1, 0];
		const k = ln.stretch ? rep / (total || 1) : rep, off = off0 + (n.lnOffset || 0);
		const piece = (ax, ay, dx, dy, t0, t1, u0, u1) => {
			const M = mul(m, [dx * (t1 - t0), dy * (t1 - t0), -dy * w, dx * w, ax + dx * t0, ay + dy * t0]);
			const q = s ? { tex: s.tex, u0: s.u0 + (s.u1 - s.u0) * u0, u1: s.u0 + (s.u1 - s.u0) * u1, v0: s.v0, v1: s.v1, w: 1, h: 1, px: 0, py: 0.5 } : LINE_QUAD;
			gfx.sprite(q, { hud: true, m: M, z, tint, clip: this.clip });
		};
		let dist = 0;
		for (let i = 2; i < P.length; i += 2) {
			const ax = P[i - 2], ay = P[i - 1], len = Math.hypot(P[i] - ax, P[i + 1] - ay);
			if (len < 1e-6) continue;
			const dx = (P[i] - ax) / len, dy = (P[i + 1] - ay) / len;
			// Squared corners: a segment runs on past an inner joint by half the width.
			const a = i > 2 || ln.loop ? -hw : 0, b = i < P.length - 2 || ln.loop ? len + hw : len;
			if (!s) piece(ax, ay, dx, dy, a, b, 0, 1);
			else for (let t = a; t < b - 1e-6;) {
				const u = (dist + t) * k + off, cell = Math.floor(u + 1e-9);
				const t1 = Math.min(b, (cell + 1 - off) / k - dist);
				piece(ax, ay, dx, dy, t, t1, u - cell, (dist + t1) * k + off - cell);
				t = t1;
			}
			dist += len;
		}
	}

	drawText(n, m, z) {
		const { gfx, fonts } = this.ctx, tx = n.tx;
		const font = fonts.get(tx.f);
		if (!font) return;
		const words = n.text ?? tx.t;
		if (!words) return;
		const color = cmul(n.color || tx.c, tx.mat?.face || WHITE);
		const ck = words + "|" + color.join();
		if (n._tk !== ck) { n._tk = ck; n._lay = layout(font, tx, words, color); }
		if (!n._lay.quads.length) return;
		drawWords(gfx, font, tx, n._lay, m, z, color[3], true, this.clip);
	}

	// The clickable node under a HUD point (nearest first), among those given
	// a click handler; null if none. Uses the transforms from the last draw.
	hit(x, y) {
		let best = null;
		for (const n of this.nodes) {
			if (!n.click || !n.world || !this.visible(n)) continue;
			const shape = n.box || n.circ;
			if (!shape) continue;
			const [lx, ly] = invert(n.world, x, y);
			const inside = n.box
				? Math.abs(lx - n.box[0]) <= n.box[2] / 2 && Math.abs(ly - n.box[1]) <= n.box[3] / 2
				: Math.hypot(lx - n.circ[0], ly - n.circ[1]) <= n.circ[2];
			if (inside && (!best || n.wz < best.wz)) best = n;
		}
		if (best) probe?.add(best);
		return best;
	}

	visible(n) {
		for (let k = n; k; k = k.p >= 0 ? this.nodes[k.p] : null) if (!k.on) return false;
		return true;
	}

	// Whether a HUD point is inside a node's click shape (box or circle; or
	// the given circle radius), from the last draw.
	contains(n, x, y, r) {
		if (!n.world) return false;
		const [lx, ly] = invert(n.world, x, y);
		if (r != null) return Math.hypot(lx, ly) <= r;
		if (n.box) return Math.abs(lx - n.box[0]) <= n.box[2] / 2 && Math.abs(ly - n.box[1]) <= n.box[3] / 2;
		if (n.circ) return Math.hypot(lx - n.circ[0], ly - n.circ[1]) <= n.circ[2];
		return false;
	}

	// A HUD point in a node's parent's units (where its local transform sits).
	toParent(n, x, y) {
		const p = n.p >= 0 ? this.nodes[n.p] : null;
		return p?.world ? invert(p.world, x, y) : [x, y];
	}
}

// Laid-out words (text.js layout) in a text node's material: the underlay
// first if it has one, then the face and outline.
export function drawWords(gfx, font, tx, lay, m, z, alpha = 1, hud = true, clip = undefined) {
	const mat = tx.mat, bold = (tx.st || 0) & 1, outline = mat?.outline || [0, 0, 0, 1];
	const u = underlayParams(font, mat, bold);
	if (u) {
		const q = (lay.under ||= shifted(lay.quads, u.du, u.dv));
		gfx.sprite(null, { hud, m, z, tex: font.tex, quads: q, clip, under: u.under, tint: pack([u.color[0], u.color[1], u.color[2], u.color[3] * alpha]) });
	}
	gfx.sprite(null, { hud, m, z, tex: font.tex, quads: lay.quads, clip, colors: lay.colors, sdf: sdfParams(font, mat, bold), body: pack([outline[0], outline[1], outline[2], outline[3] * alpha]) });
}

function shifted(quads, du, dv) {
	const q = new Float32Array(quads);
	for (let i = 0; i < q.length; i += 4) { q[i + 2] += du; q[i + 3] += dv; }
	return q;
}

// A transform as position, rotation (degrees) and scale, and back.
function pose(m) {
	const sx = Math.hypot(m[0], m[1]) || 1e-9, rot = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
	return { pos: [m[4], m[5]], rot, scale: [sx, (m[0] * m[3] - m[1] * m[2]) / sx] };
}
function unpose({ pos, rot, scale }) {
	const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
	return [c * scale[0], s * scale[0], -s * scale[1], c * scale[1], pos[0], pos[1]];
}

function invert(m, x, y) {
	const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
	const dx = x - m[4], dy = y - m[5];
	return [(m[3] * dx - m[2] * dy) / det, (-m[1] * dx + m[0] * dy) / det];
}
