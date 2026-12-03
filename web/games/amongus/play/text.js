// TextMeshPro text in the game's own SDF fonts: lays a string out in a box
// (alignment, wrapping, auto size, spacing, a little rich text) as glyph
// quads for Gfx (mode 2), sized the way TMP's 3D text is.

// TMP's sizes for a TextMeshPro (3D, not orthographic) component.
const UNIT = 0.1;

export async function loadFonts(A) {
	const fonts = new Map();
	await Promise.all(Object.entries(A.manifest.tmp || {}).map(async ([key, file]) => {
		const f = await A.json(file);
		f.key = key;
		f.tex = A.textures[f.atlas];
		f.glyphs = new Map(Object.entries(f.chars).map(([u, g]) => [Number(u), g]));
		fonts.set(key, f);
	}));
	return fonts;
}

// sdf params for Gfx from a material and boldness.
export function sdfParams(font, mat, bold) {
	const sra = mat?.scaleRatioA ?? 1;
	const wn = mat?.weightNormal ?? 0, wb = mat?.weightBold ?? 0.5;
	const weight = ((bold ? wb : wn) / 4 + (mat?.dilate ?? 0)) * sra * 0.5;
	return [(mat?.outlineWidth ?? 0) * sra, (mat?.softness ?? 0) * sra, weight, mat?.gradientScale ?? font.gradientScale];
}

// Underlay params for Gfx (o.under) and its UV shift, or null without one.
export function underlayParams(font, mat, bold) {
	const u = mat?.underlay;
	if (!u) return null;
	const src = mat.scaleRatioC ?? 1, gs = mat.gradientScale ?? font.gradientScale;
	const weight = sdfParams(font, mat, bold)[2];
	return { under: [u.softness * src, u.dilate * src, weight, gs], du: (-u.x * src * gs) / font.atlasW, dv: (-u.y * src * gs) / font.atlasH, color: u.color };
}

// Splits rich text into runs of { text, color?, bold? }.
function runsOf(text, plain) {
	if (plain) return [{ text }];
	const runs = [], colors = [], bolds = [];
	let at = 0;
	for (const m of text.matchAll(/<(\/?)([a-z-]+)(?:=([^>]*))?>/gi)) {
		if (m.index > at) runs.push({ text: text.slice(at, m.index), color: colors.at(-1), bold: bolds.length > 0 });
		at = m.index + m[0].length;
		const [, close, tag, arg] = m, t = tag.toLowerCase();
		if (t === "color") close ? colors.pop() : colors.push(parseColor(arg));
		else if (t === "b") close ? bolds.pop() : bolds.push(1);
		else if (t === "br") runs.push({ text: "\n" });
	}
	if (at < text.length) runs.push({ text: text.slice(at), color: colors.at(-1), bold: bolds.length > 0 });
	return runs;
}

const NAMED = { red: "#ff0000", white: "#ffffff", black: "#000000", yellow: "#ffff00", green: "#00ff00", blue: "#0000ff", orange: "#ffa500" };
function parseColor(s = "") {
	s = s.replace(/"/g, "").trim();
	if (NAMED[s.toLowerCase()]) s = NAMED[s.toLowerCase()];
	const h = s.replace("#", "");
	const v = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
	if (h.length === 6 || h.length === 8) return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1];
	return null;
}

// 0xAABBGGRR from [r, g, b, a] 0..1.
export const pack = (c) => ((Math.round(c[3] * 255) << 24) | (Math.round(c[2] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[0] * 255)) >>> 0;

// Lays tx (from the builder's UI node: size, box, alignment...) out with its
// words, or the given ones. Returns { quads, colors, w, h, size } in the
// node's own units, around its pivot.
export function layout(font, tx, text = tx.t, color = tx.c) {
	const style = tx.st || 0;
	if (style & 16 || style & 32) text = text.toUpperCase();
	else if (style & 8) text = text.toLowerCase();
	const runs = runsOf(text, tx.plain);
	const boxW = tx.w || 0, boxH = tx.h || 0;
	const mg = tx.mg || [0, 0, 0, 0]; // left, top, right, bottom
	const left = -tx.pv[0] * boxW + mg[0], right = left + boxW - mg[0] - mg[2];
	const top = (1 - tx.pv[1]) * boxH - mg[1], bottom = top - boxH + mg[1] + mg[3];
	const wrap = !tx.nowrap && boxW > 0;
	let size = tx.size, lines;
	if (tx.auto) {
		// The biggest size between min and max that fits the box.
		let lo = tx.auto[0], hi = tx.auto[1];
		const fits = (sz) => {
			const ls = breakLines(font, runs, sz, tx, wrap ? right - left : Infinity, style);
			return ls.every((l) => l.width <= right - left + 1e-4) && blockHeight(font, sz, tx, ls.length) <= top - bottom + 1e-4;
		};
		if (fits(hi)) size = hi;
		else {
			for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
			size = lo;
		}
	}
	lines = breakLines(font, runs, size, tx, wrap ? right - left : Infinity, style);
	const k = (size / font.pointSize) * (font.scale || 1) * UNIT;
	const lineH = lineStep(font, size, tx);
	const blockH = blockHeight(font, size, tx, lines.length);
	const va = tx.va || 256;
	let base;
	if (va & 256) base = top - font.ascent * k;
	else if (va & 1024) base = bottom - font.descent * k + (lines.length - 1) * lineH;
	else base = (top + bottom) / 2 + blockH / 2 - font.ascent * k;
	const ha = tx.ha || 1;
	const pad = font.padding;
	const quads = [], colors = [];
	const W = font.atlasW, H = font.atlasH;
	let minX = Infinity, maxX = -Infinity;
	for (const line of lines) {
		let x = ha & 2 || ha & 32 ? (left + right) / 2 - line.width / 2 : ha & 4 ? right - line.width : left;
		for (const ch of line.chars) {
			const g = ch.g;
			if (g && g[2] > 0 && g[3] > 0) {
				const [gx, gy, gw, gh, bx, by, , mw, mh] = g;
				const x0 = x + (bx - pad) * k, y1 = base + (by + pad) * k;
				const x1 = x0 + (mw + pad * 2) * k, y0 = y1 - (mh + pad * 2) * k;
				const u0 = (gx - pad) / W, v0 = (gy - pad) / H, u1 = (gx + gw + pad) / W, v1 = (gy + gh + pad) / H;
				quads.push(x0, y0, u0, v0, x1, y0, u1, v0, x1, y1, u1, v1, x0, y1, u0, v1);
				colors.push(ch.color ? pack(mul(color, ch.color)) : pack(color));
				minX = Math.min(minX, x0); maxX = Math.max(maxX, x1);
			}
			x += ch.adv;
		}
		base -= lineH;
	}
	return { quads: new Float32Array(quads), colors: new Uint32Array(colors), size, w: maxX > minX ? maxX - minX : 0, h: blockH, lines: lines.length };
}

const mul = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3] * b[3]];

function lineStep(font, size, tx) {
	const k = (size / font.pointSize) * (font.scale || 1) * UNIT;
	return font.lineHeight * k + (tx.ls || 0) * size * 0.01 * UNIT;
}

function blockHeight(font, size, tx, n) {
	const k = (size / font.pointSize) * (font.scale || 1) * UNIT;
	return (font.ascent - font.descent) * k + Math.max(0, n - 1) * lineStep(font, size, tx);
}

// Characters with their advances, in lines no wider than maxW (at spaces).
function breakLines(font, runs, size, tx, maxW, style) {
	const k = (size / font.pointSize) * (font.scale || 1) * UNIT;
	const em = size * 0.01 * UNIT;
	const lines = [];
	let line = { chars: [], width: 0 }, lastSpace = -1;
	const finish = (l) => {
		// Trailing spaces don't count toward the width.
		let w = 0, end = l.chars.length;
		while (end > 0 && l.chars[end - 1].space) end--;
		for (let i = 0; i < end; i++) w += l.chars[i].adv;
		l.width = w;
		lines.push(l);
	};
	const space = font.glyphs.get(32);
	for (const run of runs) {
		const bold = run.bold || style & 1;
		for (const c of run.text) {
			if (c === "\n") { finish(line); line = { chars: [], width: 0 }; lastSpace = -1; continue; }
			const code = c.codePointAt(0);
			const g = font.glyphs.get(code) || font.glyphs.get(63) || space;
			const adv = (g ? g[6] : 0) * k + ((tx.cs || 0) + (bold ? font.boldSpacing : 0)) * em;
			const ch = { g: code === 32 ? null : g, adv, color: run.color, space: code === 32 };
			line.chars.push(ch);
			line.width += adv;
			if (ch.space) lastSpace = line.chars.length - 1;
			else if (line.width > maxW + 1e-4 && lastSpace > 0) {
				// Move the last word down a line.
				const rest = line.chars.splice(lastSpace + 1);
				finish(line);
				line = { chars: rest, width: rest.reduce((s, r) => s + r.adv, 0) };
				lastSpace = -1;
			}
		}
	}
	finish(line);
	return lines;
}
