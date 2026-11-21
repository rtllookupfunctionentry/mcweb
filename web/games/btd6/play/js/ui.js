// The game's uGUI screens (ui/<screen>.json from tools/btd6/scripts/ui.mjs)
// drawn over the map: RectTransform layout (anchors, pivots, scale, z
// rotation), Images (simple, sliced, filled), TextMeshPro text in the game's
// SDF fonts with its outline and underlay, RectMask2D/Mask as scissors,
// CanvasGroup alpha, grid layout for children added at run time, and hit
// tests for the game's buttons. The canvas is the game's: 3840×2160
// reference, "expand" match, 10.8 reference pixels per unit.
export const REF_W = 3840, REF_H = 2160, REF_PPU = 10.8;
const GRAY = [5, 0, 0, 0]; // quad params: the grayscale mode
const FLOATS = 20; // per vertex: pos 2, uv 2, color 4, mode/params 4, outline 4, underlay 4

const VS = `
// (p0-p2 ride in the instance attribute slots 8-10, the locations GL binds by name)
in vec2 a_pos; in vec2 a_uv0; in vec4 a_color; in vec4 a_inst0; in vec4 a_inst1; in vec4 a_inst2;
uniform vec2 u_canvas;
out vec2 v_uv; out vec4 v_color; out vec4 v_p0; out vec4 v_p1; out vec4 v_p2;
void main() {
	v_uv = a_uv0; v_color = a_color; v_p0 = a_inst0; v_p1 = a_inst1; v_p2 = a_inst2;
	gl_Position = vec4(a_pos / u_canvas * 2.0 - 1.0, 0.0, 1.0);
}`;
// p0: mode (0 sprite, 1 text face, 2 text underlay, 3 range disc, 4 blur, 5 grayscale, 6 vignette,
// 7 tiled backdrop), scale, bias, outline
// p1: outline colour (premultiplied in the shader) for text; the tiling (xy) for a backdrop
// p2: softness, -, -, -
const FS = `
in vec2 v_uv; in vec4 v_color; in vec4 v_p0; in vec4 v_p1; in vec4 v_p2;
uniform sampler2D u_tex;
out vec4 o;
void main() {
	vec4 t = texture(u_tex, v_uv);
	if (v_p0.x < 0.5) { o = t * v_color; o.rgb *= o.a; return; }
	// the game's VignetteUI material over a plain colour (CommonBackground's themed backdrop):
	// 1 - pow(|uv * 2 - 1|, _Pow) * _mul (p0.y, p0.z), saturated
	// a menu's own backdrop (MenuBackgrounds): its texture repeated p1.xy times across the
	// screen, tinted, under the same vignette
	if (v_p0.x > 6.5) { float f = clamp(1.0 - pow(length(v_uv * 2.0 - 1.0), v_p0.y) * v_p0.z, 0.0, 1.0); o = vec4(texture(u_tex, v_uv * v_p1.xy).rgb * v_color.rgb * f, 1.0); return; }
	if (v_p0.x > 5.5) { float f = clamp(1.0 - pow(length(v_uv * 2.0 - 1.0), v_p0.y) * v_p0.z, 0.0, 1.0); o = vec4(v_color.rgb * f, 1.0); return; }
	// the game's GrayscaleUI material (locked monkeys, upgrades, knowledge)
	if (v_p0.x > 4.5) { o = vec4(vec3(dot(t.rgb, vec3(0.299, 0.587, 0.114))), t.a) * v_color; o.rgb *= o.a; return; }
	float c = t.a, scale = v_p0.y, bias = v_p0.z, outline = v_p0.w, softness = v_p2.x;
	if (v_p0.x > 3.5) {
		// a blurred backdrop: 3x3 taps one texel (p0.yz) apart, 1-2-1 weights
		vec2 px = v_p0.yz * 1.5;
		vec4 s = vec4(0.0);
		for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += texture(u_tex, v_uv + vec2(float(i), float(j)) * px) * float((2 - abs(i)) * (2 - abs(j)));
		o = vec4((s / 16.0).rgb, 1.0) * v_color;
		return;
	}
	if (v_p0.x > 2.5) {
		// a tower's range: a disc in the colour the Range texture holds at
		// u = p0.y (placeable / not), its edge drawn stronger
		vec2 q = v_uv * 2.0 - 1.0;
		float r = length(q), aa = fwidth(r);
		vec4 rc = texture(u_tex, vec2(v_p0.y, 0.5));
		float inside = 1.0 - smoothstep(1.0 - aa, 1.0, r);
		float edge = smoothstep(1.0 - 4.0 * aa, 1.0 - 2.0 * aa, r);
		float a = mix(rc.a, min(1.0, rc.a * 2.5 + 0.2), edge) * v_color.a;
		o = vec4(mix(rc.rgb, vec3(1.0), edge * 0.35) * a, a) * inside;
		return;
	}
	if (v_p0.x > 1.5) {
		// underlay: TMP_SDF's (bScale, bBias)
		float d = c * scale;
		float a = clamp(d - bias, 0.0, 1.0);
		o = vec4(v_color.rgb * v_color.a, v_color.a) * a;
		return;
	}
	float sd = (bias - c) * scale;
	float faceA = 1.0 - clamp((sd - outline * 0.5 + softness * 0.5) / (1.0 + softness), 0.0, 1.0);
	float outA = clamp(sd + outline * 0.5, 0.0, 1.0) * sqrt(min(1.0, outline));
	vec4 face = vec4(v_color.rgb * v_color.a, v_color.a);
	vec4 ol = vec4(v_p1.rgb * v_p1.a, v_p1.a);
	o = mix(face, ol, outA) * faceA;
}`;

// TMP's alignment flags
const H_LEFT = 1, H_CENTER = 2, H_RIGHT = 4, H_JUSTIFIED = 8, H_FLUSH = 16, H_GEO = 32;
const V_TOP = 256, V_MIDDLE = 512, V_BOTTOM = 1024, V_BASELINE = 2048, V_GEO = 4096, V_CAP = 8192;

const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export class Ui {
	constructor(G, pack) {
		this.G = G; this.pack = pack;
		this.prog = G.program(VS, FS, "ui");
		const gl = G.gl;
		this.vao = gl.createVertexArray();
		this.vbo = gl.createBuffer();
		gl.bindVertexArray(this.vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
		const S = FLOATS * 4;
		const at = (loc, n, off) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, S, off * 4); };
		at(0, 2, 0); at(3, 2, 2); at(2, 4, 4); at(8, 4, 8); at(9, 4, 12); at(10, 4, 16);
		gl.bindVertexArray(null);
		this.data = new Float32Array(FLOATS * 6 * 8192);
		this.n = 0; this.tex = null; this.scissor = null;
		this.fonts = new Map(); this.fontTex = new Map();
		this.mats = pack.ix.ui?.mats || [];
		this.screens = [];
		this.w = REF_W; this.h = REF_H; this.scale = 1;
	}
	async font(key) {
		if (!key) return null;
		let f = this.fonts.get(key);
		if (!f) {
			f = this.pack.json(this.pack.ix.ui.fonts[key]).then(async (j) => { j.tex = await this.pack.texture(j.atlas); return j; });
			this.fonts.set(key, f);
		}
		return f;
	}
	// a screen by name: loads its fonts and textures; .root is a full-canvas parent
	async screen(name) {
		const def = await this.pack.json(this.pack.ix.ui.screens[name]);
		const s = new Screen(this, name, def);
		const keys = new Set(def.nodes.filter((n) => n.tx?.f).map((n) => n.tx.f));
		await Promise.all([...keys].map(async (k) => s.fonts.set(k, await this.font(k))));
		return s;
	}
	// the canvas size for a screen of w×h pixels (CanvasScaler: Expand)
	resize(w, h) {
		this.px = [w, h];
		this.scale = Math.min(w / REF_W, h / REF_H);
		this.w = w / this.scale; this.h = h / this.scale;
	}
	// one frame: every visible screen in order
	draw(list) {
		const gl = this.G.gl;
		gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST);
		gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.useProgram(this.prog.p);
		gl.uniform2f(this.prog.u.u_canvas, this.w, this.h);
		gl.bindVertexArray(this.vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
		for (const s of list) if (s.visible) s.draw(this);
		this.flush();
		gl.disable(gl.SCISSOR_TEST);
		this.scissor = null;
		gl.bindVertexArray(null);
	}
	flush() {
		if (!this.n) return;
		const gl = this.G.gl;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.tex.t);
		gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * FLOATS), gl.STREAM_DRAW);
		gl.drawArrays(gl.TRIANGLES, 0, this.n);
		this.n = 0;
	}
	setTex(t) { if (this.tex !== t) { this.flush(); this.tex = t; } }
	// a canvas-space clip rect, or null
	clip(r) {
		const same = (a, b) => a === b || (a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]);
		if (same(this.scissor, r)) return;
		this.flush();
		const gl = this.G.gl;
		this.scissor = r;
		if (!r) { gl.disable(gl.SCISSOR_TEST); return; }
		gl.enable(gl.SCISSOR_TEST);
		const s = this.scale, x0 = Math.floor(r[0] * s), y0 = Math.floor(r[1] * s);
		gl.scissor(x0, y0, Math.max(0, Math.ceil(r[2] * s) - x0), Math.max(0, Math.ceil(r[3] * s) - y0));
	}
	// a quad: corners p (4 × [x, y] in canvas space, BL BR TR TL), uv rect, colour (or one
	// for each corner), params
	quad(p, u0, v0, u1, v1, c, p0 = null, p1 = null, p2 = null) {
		if (this.n + 6 > this.data.length / FLOATS) this.flush();
		const d = this.data, per = typeof c[0] !== "number";
		const put = (q, u, v, k) => {
			let o = this.n++ * FLOATS;
			const cc = per ? c[k] : c;
			d[o++] = q[0]; d[o++] = q[1]; d[o++] = u; d[o++] = v;
			d[o++] = cc[0]; d[o++] = cc[1]; d[o++] = cc[2]; d[o++] = cc[3];
			if (p0) { d[o++] = p0[0]; d[o++] = p0[1]; d[o++] = p0[2]; d[o++] = p0[3]; } else { d[o++] = 0; d[o++] = 0; d[o++] = 0; d[o++] = 0; }
			if (p1) { d[o++] = p1[0]; d[o++] = p1[1]; d[o++] = p1[2]; d[o++] = p1[3]; } else { d[o++] = 0; d[o++] = 0; d[o++] = 0; d[o++] = 0; }
			if (p2) { d[o++] = p2[0]; d[o++] = p2[1]; d[o++] = p2[2]; d[o++] = p2[3]; } else { d[o++] = 0; d[o++] = 0; d[o++] = 0; d[o++] = 0; }
		};
		put(p[0], u0, v0, 0); put(p[1], u1, v0, 1); put(p[2], u1, v1, 2);
		put(p[0], u0, v0, 0); put(p[2], u1, v1, 2); put(p[3], u0, v1, 3);
	}
	// a triangle: corners p (3 × [x, y]), their uvs (3 × [u, v]), colour
	tri(p, uv, c) {
		if (this.n + 3 > this.data.length / FLOATS) this.flush();
		const d = this.data;
		for (let i = 0; i < 3; i++) {
			let o = this.n++ * FLOATS;
			d[o++] = p[i][0]; d[o++] = p[i][1]; d[o++] = uv[i][0]; d[o++] = uv[i][1];
			d[o++] = c[0]; d[o++] = c[1]; d[o++] = c[2]; d[o++] = c[3];
			for (let k = 0; k < 12; k++) d[o++] = 0;
		}
	}
}

// One exported tree (a prefab or a scene) with its run-time state.
export class Screen {
	constructor(ui, name, def) {
		this.ui = ui; this.name = name; this.visible = true;
		this.fonts = new Map();
		this.nodes = def.nodes.map((n, i) => ({ ...n, i, kids: [], on: !!n.a, m: null, rect: null, alpha: 1, text: n.tx?.t ?? null, layoutCache: null }));
		this.refs = def.refs;
		for (const n of this.nodes) if (n.p >= 0) this.nodes[n.p].kids.push(n);
		this.roots = this.nodes.filter((n) => n.p < 0);
		this.byName = new Map();
		for (const n of this.nodes) if (!this.byName.has(n.n)) this.byName.set(n.n, n);
		this.onClick = null;
		this.parent = null; // { rect, m } of what it is placed in
	}
	// a node by "A/B/C" (names under one another, any depth for the first)
	find(path, from = null) {
		const parts = path.split("/");
		let cands = from ? [from] : this.nodes;
		let found = null;
		const first = parts.shift();
		const under = (n, name) => { for (const k of n.kids) { if (k.n === name) return k; const d = under(k, name); if (d) return d; } return null; };
		for (const c of cands) {
			if (from ? false : c.n !== first) continue;
			let cur = from ? under(c, first) : c;
			for (const p of parts) { if (!cur) break; cur = under(cur, p); }
			if (cur) { found = cur; break; }
		}
		return found;
	}
	all(name) { return this.nodes.filter((n) => n.n === name); }
	show(n, on = true) { if (n) n.on = on; }
	setText(n, t) { if (n && n.text !== t) { n.text = t; n.layoutCache = null; } }
	// a copy of a node (and its subtree) under parent, as Instantiate does
	clone(src, parent) {
		const map = new Map(), out = [];
		const copy = (n, p) => {
			const c = { ...n, i: this.nodes.length, kids: [], p: p ? p.i : -1, m: null, rect: null, layoutCache: null, img: n.img ? { ...n.img } : undefined, tx: n.tx ? { ...n.tx } : undefined, r: [...n.r] };
			this.nodes.push(c);
			if (p) p.kids.push(c);
			map.set(n, c); out.push(c);
			for (const k of n.kids) copy(k, c);
			return c;
		};
		return copy(src, parent);
	}
	// lays out every node for the canvas (or the given parent box)
	layout() {
		const U = this.ui;
		const base = this.parent || { m: [1, 0, 0, 1, 0, 0], rect: [0, 0, U.w, U.h] };
		const walk = (n, pm, pr, alpha, clip) => {
			// a scene's root Canvas is the screen (its RectTransform is driven)
			if (n.canvas && n.p < 0) {
				n.alpha = alpha * (n.cg ?? 1); n.clip = n.ownClip = clip;
				n.m = pm; n.rect = pr;
				for (const k of n.kids) if (k.on) walk(k, n.m, n.rect, n.alpha, clip);
				return;
			}
			const r = n.r, pw = pr[2] - pr[0], ph = pr[3] - pr[1];
			const ax0 = pr[0] + r[0] * pw, ay0 = pr[1] + r[1] * ph, ax1 = pr[0] + r[2] * pw, ay1 = pr[1] + r[3] * ph;
			let w = ax1 - ax0 + r[6], h = ay1 - ay0 + r[7];
			// a ContentSizeFitter (preferred size) on a text of its own (a layout group's: lineLayout,
			// gridLayout): its text's size (kept while the text is the same)
			if (n.fit?.[2] && n.tx && !n.lay?.on) {
				if (n.fitText !== n.text) { n.fitText = n.text; n.fitSize = [this.prefSize(n, 0), this.prefSize(n, 1)]; }
				if (n.fit[0] === 2) w = n.fitSize[0];
				if (n.fit[1] === 2) h = n.fitSize[1];
			}
			const px = ax0 + (ax1 - ax0) * r[8] + r[4], py = ay0 + (ay1 - ay0) * r[9] + r[5];
			const rad = (r[12] * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
			n.m = mul(pm, [c * r[10], s * r[10], -s * r[11], c * r[11], px, py]);
			n.rect = [-r[8] * w, -r[9] * h, (1 - r[8]) * w, (1 - r[9]) * h];
			n.alpha = alpha * (n.cg ?? 1);
			n.clip = clip;
			if (n.mask) {
				const a = ap(n.m, n.rect[0], n.rect[1]), b = ap(n.m, n.rect[2], n.rect[3]);
				const mr = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
				n.ownClip = clip ? [Math.max(mr[0], clip[0]), Math.max(mr[1], clip[1]), Math.min(mr[2], clip[2]), Math.min(mr[3], clip[3])] : mr;
			} else n.ownClip = clip;
			if (n.lay?.on) { if (n.lay.k === "G") this.gridLayout(n); else this.lineLayout(n); }
			for (const k of n.kids) if (k.on) walk(k, n.m, n.rect, n.alpha, n.ownClip);
		};
		for (const n of this.roots) if (n.on) walk(n, base.m, base.rect, 1, null);
	}
	// Horizontal/VerticalLayoutGroup: children in a row (or column) from the
	// padding's corner, each its own size (or its LayoutElement's preferred
	// size when the group controls it, expanded to share the rest when it
	// forces expansion), the row placed by the child alignment
	lineLayout(n) {
		const L = n.lay, H = L.k === "H", kids = n.kids.filter((k) => k.on && !(k.le?.on && k.le.ign));
		if (!kids.length) return;
		const W = n.rect[2] - n.rect[0], Ht = n.rect[3] - n.rect[1];
		const [pl, pr, pt, pb] = L.pad, inner = H ? W - pl - pr : Ht - pt - pb, cross = H ? Ht - pt - pb : W - pl - pr;
		const ctrlMain = H ? L.cw : L.ch, ctrlCross = H ? L.ch : L.cw, expMain = H ? L.fw : L.fh, expCross = H ? L.fh : L.fw;
		const ax = H ? 0 : 1;
		const own = (k, a) => (a === 0 ? (k.r[2] - k.r[0]) * W + k.r[6] : (k.r[3] - k.r[1]) * Ht + k.r[7]);
		const pref = (k, a) => {
			const le = k.le?.on ? k.le : null;
			if (le && le.pref[a] >= 0) return le.pref[a];
			// a child sized by its own contents (no size of its own): Unity's preferred size
			if (own(k, a) === 0 && (k.lay?.on || k.tx?.on)) return this.prefSize(k, a);
			if (le && le.min[a] >= 0) return le.min[a];
			return own(k, a);
		};
		const sizes = kids.map((k) => (ctrlMain ? pref(k, ax) : own(k, ax)));
		let total = sizes.reduce((a, b) => a + b, 0) + L.sp * (kids.length - 1);
		// less room than the children want: each between its minimum and preferred
		// size by the same fraction (LayoutGroup.SetChildrenAlongAxis); not in a
		// group a ContentSizeFitter sizes to them
		if (ctrlMain && total > inner && n.fit?.[ax] !== 2) {
			const gaps = L.sp * (kids.length - 1), mins = kids.map((k, i) => Math.min(sizes[i], k.le?.on && k.le.min[ax] >= 0 ? k.le.min[ax] : 0));
			const smin = mins.reduce((a, b) => a + b, 0), spref = total - gaps, t = spref > smin ? Math.max(0, Math.min(1, (inner - gaps - smin) / (spref - smin))) : 0;
			for (let i = 0; i < sizes.length; i++) sizes[i] = mins[i] + (sizes[i] - mins[i]) * t;
			total = sizes.reduce((a, b) => a + b, 0) + gaps;
		}
		// the room left goes to the flexible children (LayoutElement.flexible), each
		// child flexible when the group forces expansion
		const flex = (k, a) => Math.max(k.le?.on && k.le.flex[a] > 0 ? k.le.flex[a] : 0, (a === ax ? expMain : expCross) ? 1 : 0);
		const weights = kids.map((k) => flex(k, ax)), wsum = weights.reduce((a, b) => a + b, 0);
		if (ctrlMain && wsum > 0 && total < inner) { for (let i = 0; i < sizes.length; i++) sizes[i] += ((inner - total) * weights[i]) / wsum; total = inner; }
		const al = L.al ?? 0, fx = (al % 3) / 2, fy = Math.floor(al / 3) / 2;
		let pos = (H ? pl : pt) + (inner - total) * (H ? fx : fy);
		const order = L.rev ? [...kids.keys()].reverse() : [...kids.keys()];
		for (const i of order) {
			const k = kids[i], s = sizes[i];
			const c = ctrlCross ? (flex(k, 1 - ax) > 0 ? cross : Math.min(cross, pref(k, 1 - ax))) : own(k, 1 - ax);
			const off = (H ? pt : pl) + (cross - c) * (H ? fy : fx);
			const w = H ? s : c, h = H ? c : s, x = H ? pos : off, y = H ? off : pos;
			k.r[0] = 0; k.r[1] = 1; k.r[2] = 0; k.r[3] = 1; k.r[6] = w; k.r[7] = h;
			k.r[4] = x + w * k.r[8]; k.r[5] = -(y + h * (1 - k.r[9]));
			pos += s + L.sp;
		}
		// ContentSizeFitter (preferred size) on the main axis: the group's length
		if (n.fit?.[ax] === 2) n.r[6 + ax] += total + (H ? pl + pr : pt + pb) - (H ? W : Ht);
	}
	// LayoutUtility.GetPreferredSize on axis a (0 x, 1 y): a LayoutElement's
	// preferred size, else the largest its Image (sprite size), text (one
	// line at its largest size) or layout group (padding + children) wants,
	// never under the LayoutElement's minimum
	prefSize(k, a) {
		const le = k.le?.on ? k.le : null, min = le && le.min[a] >= 0 ? le.min[a] : 0;
		if (le && le.pref[a] >= 0) return Math.max(min, le.pref[a]);
		let p = 0;
		const sp = k.img?.on && k.img.sp != null ? this.ui.pack.ix.sprites[k.img.sp] : null;
		// (sliced and tiled: the borders; simple and filled: the whole sprite)
		if (sp) p = ((k.img.t === 1 || k.img.t === 2 ? (a ? sp.border[1] + sp.border[3] : sp.border[0] + sp.border[2]) / sp.ppu : sp.size[a]) * REF_PPU) / (k.img.ppm || 1);
		if (k.tx?.on && k.text) {
			const font = this.fonts.get(k.tx.f);
			// (wrapPref: a wrapped text's preferred height at the width it was last laid out at, as
			// TMP's is at its rect's width)
			const ww = a === 1 && k.wrapPref && k.rect ? k.rect[2] - k.rect[0] : 0;
			if (font) { const L = layoutText(font, k.text, { ...k.tx, wrap: ww ? k.tx.wrap : 0, auto: null, sz: k.tx.auto ? k.tx.auto[1] : k.tx.sz }, [0, 0, ww || 1e6, 1e6]); const mg = k.tx.mg || [0, 0, 0, 0]; p = Math.max(p, a ? L.h + mg[1] + mg[3] : L.w + mg[0] + mg[2]); }
		}
		const L = k.lay;
		if (L?.on && L.k !== "G") {
			const kids = k.kids.filter((c) => c.on && !(c.le?.on && c.le.ign)), H = L.k === "H", main = (H ? 0 : 1) === a;
			const ctrl = a ? L.ch : L.cw;
			const sizes = kids.map((c) => (ctrl ? this.prefSize(c, a) : c.r[6 + a]));
			const pad = a ? L.pad[2] + L.pad[3] : L.pad[0] + L.pad[1];
			p = Math.max(p, pad + (main ? sizes.reduce((s, x) => s + x, 0) + L.sp * Math.max(0, kids.length - 1) : Math.max(0, ...sizes)));
		}
		return Math.max(min, p);
	}
	// GridLayoutGroup for children made at run time (start corner upper left,
	// horizontal axis, fixed column count): sets their anchors and positions
	gridLayout(n) {
		const L = n.lay, kids = n.kids.filter((k) => k.on && !(k.le?.ign));
		// constraint: 1 = fixed column count, 2 = fixed row count, else as many columns as fit
		const fitCols = Math.max(1, Math.floor((n.rect[2] - n.rect[0] - L.pad[0] - L.pad[1] + L.sp[0]) / (L.cell[0] + L.sp[0])));
		const cols = L.con === 1 ? L.cc : L.con === 2 ? Math.max(1, Math.ceil(kids.length / Math.max(1, L.cc))) : fitCols;
		const rows = Math.ceil(kids.length / cols);
		// childAlignment (TextAnchor) places the block of cells in the rect
		const usedCols = Math.min(cols, kids.length), cw = usedCols * L.cell[0] + Math.max(0, usedCols - 1) * L.sp[0], ch = rows * L.cell[1] + Math.max(0, rows - 1) * L.sp[1];
		const al = L.al ?? 0, ox = ((n.rect[2] - n.rect[0] - L.pad[0] - L.pad[1] - cw) * (al % 3)) / 2, oy = ((n.rect[3] - n.rect[1] - L.pad[2] - L.pad[3] - ch) * Math.floor(al / 3)) / 2;
		kids.forEach((k, i) => {
			const cx = i % cols, cy = Math.floor(i / cols);
			const x = L.pad[0] + ox + cx * (L.cell[0] + L.sp[0]), y = L.pad[2] + oy + cy * (L.cell[1] + L.sp[1]);
			// anchored to the parent's top left
			k.r[0] = 0; k.r[1] = 1; k.r[2] = 0; k.r[3] = 1; k.r[6] = L.cell[0]; k.r[7] = L.cell[1];
			k.r[4] = x + L.cell[0] * k.r[8]; k.r[5] = -(y + L.cell[1] * (1 - k.r[9]));
		});
		// ContentSizeFitter (preferred size): the grid's own width and height
		if (n.fit?.[0] === 2) n.r[6] += L.pad[0] + L.pad[1] + cols * L.cell[0] + Math.max(0, cols - 1) * L.sp[0] - (n.rect[2] - n.rect[0]);
		// (vertically MinSize too: a grid's min height is its preferred height)
		if (n.fit?.[1] >= 1) n.r[7] += L.pad[2] + L.pad[3] + rows * L.cell[1] + Math.max(0, rows - 1) * L.sp[1] - (n.rect[3] - n.rect[1]);
	}
	draw(U) {
		this.layout();
		const sprites = U.pack.ix.sprites, tops = [];
		// (n.top: drawn over the rest of the screen, as a Canvas with its own sorting is: a dropdown's list)
		const walk = (n, top = false) => {
			if (!n.on || n.alpha <= 0) return;
			if (n.top && !top) { tops.push(n); return; }
			U.clip(n.clip);
			if (n.img && n.img.on && n.img.sp !== null && n.img.sp !== undefined && !n.img.hide) this.image(U, n, sprites[n.img.sp]);
			else if (n.img && n.img.on && (n.img.sp === null || n.img.sp === undefined) && n.img.c[3] > 0 && !n.img.hide && !n.hideMask) this.solid(U, n);
			if (n.tx && n.tx.on && n.text) this.drawText(U, n);
			for (const k of n.kids) walk(k);
		};
		for (const n of this.roots) walk(n);
		for (const n of tops) walk(n, true);
	}
	color(n, c) { return [c[0], c[1], c[2], c[3] * n.alpha]; }
	solid(U, n) {
		U.setTex(U.G.white);
		const [x0, y0, x1, y1] = n.rect, m = n.m;
		U.quad([ap(m, x0, y0), ap(m, x1, y0), ap(m, x1, y1), ap(m, x0, y1)], 0, 0, 1, 1, this.color(n, n.img.c));
	}
	image(U, n, sp) {
		const tex = U.pack.page(sp.page);
		if (!tex) return;
		U.setTex(tex);
		const img = n.img, m = n.m, c = this.color(n, img.c);
		let [x0, y0, x1, y1] = n.rect;
		const [u0, v0, u1, v1] = sp.uv;
		if (img.t === 1 || img.t === 2) {
			// sliced: borders in canvas units (sprite px / (ppu / reference ppu) / multiplier)
			const k = REF_PPU / sp.ppu / (img.ppm || 1);
			const pw = (sp.quad[2] - sp.quad[0]) * sp.ppu, ph = (sp.quad[3] - sp.quad[1]) * sp.ppu; // sprite rect in px
			let [bl, bb, br, bt] = sp.border.map((b) => b * k);
			const w = x1 - x0, h = y1 - y0;
			if (bl + br > w && bl + br > 0) { const f = w / (bl + br); bl *= f; br *= f; }
			if (bb + bt > h && bb + bt > 0) { const f = h / (bb + bt); bb *= f; bt *= f; }
			const du = (u1 - u0) / pw, dv = (v1 - v0) / ph;
			const xs = [x0, x0 + bl, x1 - br, x1], ys = [y0, y0 + bb, y1 - bt, y1];
			const us = [u0, u0 + sp.border[0] * du, u1 - sp.border[2] * du, u1], vs = [v0, v0 + sp.border[1] * dv, v1 - sp.border[3] * dv, v1];
			for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
				if (i === 1 && j === 1 && img.nc) continue;
				if (xs[i + 1] <= xs[i] || ys[j + 1] <= ys[j]) continue;
				U.quad([ap(m, xs[i], ys[j]), ap(m, xs[i + 1], ys[j]), ap(m, xs[i + 1], ys[j + 1]), ap(m, xs[i], ys[j + 1])], us[i], vs[j], us[i + 1], vs[j + 1], c, img.gray ? GRAY : null);
			}
			return;
		}
		// simple: the whole sprite rect; the packed (tight) part is inset by its padding
		const sw = sp.size[0], sh = sp.size[1], pv = sp.pivot || [0.5, 0.5];
		let fx0 = (sp.quad[0] + pv[0] * sw) / sw, fy0 = (sp.quad[1] + pv[1] * sh) / sh, fx1 = (sp.quad[2] + pv[0] * sw) / sw, fy1 = (sp.quad[3] + pv[1] * sh) / sh;
		if (img.pa) {
			const w = x1 - x0, h = y1 - y0, a = sw / sh;
			if (w / h > a) { const nw = h * a; x0 += (w - nw) * (n.r[8]); x1 = x0 + nw; } else { const nh = w / a; y0 += (h - nh) * (n.r[9]); y1 = y0 + nh; }
		}
		const W = x1 - x0, H = y1 - y0;
		let qx0 = x0 + fx0 * W, qy0 = y0 + fy0 * H, qx1 = x0 + fx1 * W, qy1 = y0 + fy1 * H;
		let a0 = u0, b0 = v0, a1 = u1, b1 = v1;
		if (img.t === 3 && img.fa < 1) {
			// filled: horizontal / vertical, radial 360 (other radial fills draw whole for now)
			const f = Math.max(0, img.fa);
			if (img.fm === 0) { if (img.fo === 1) { qx0 = qx1 - (qx1 - qx0) * f; a0 = a1 - (a1 - a0) * f; } else { qx1 = qx0 + (qx1 - qx0) * f; a1 = a0 + (a1 - a0) * f; } }
			else if (img.fm === 1) { if (img.fo === 1) { qy0 = qy1 - (qy1 - qy0) * f; b0 = b1 - (b1 - b0) * f; } else { qy1 = qy0 + (qy1 - qy0) * f; b1 = b0 + (b1 - b0) * f; } }
			else if (img.fm === 4) { if (f > 0) this.radial(U, m, [qx0, qy0, qx1, qy1], [a0, b0, a1, b1], f, img.fo, img.cw, c); return; }
			else if (f <= 0) return;
		}
		U.quad([ap(m, qx0, qy0), ap(m, qx1, qy0), ap(m, qx1, qy1), ap(m, qx0, qy1)], a0, b0, a1, b1, c, img.gray ? GRAY : null);
	}
	// Image.FillMethod.Radial360: a fan from the middle, from the origin (0 bottom,
	// 1 right, 2 top, 3 left) round by amount f, clockwise if cw; the rect's
	// corners are fan points, so its edges stay straight
	radial(U, m, q, uv, f, origin, cw, c) {
		const cx = (q[0] + q[2]) / 2, cy = (q[1] + q[3]) / 2, hw = (q[2] - q[0]) / 2, hh = (q[3] - q[1]) / 2;
		const s = [-90, 0, 90, 180][origin & 3], dir = cw ? -1 : 1, sweep = Math.min(1, f) * 360;
		const pt = (deg) => { const a = (deg * Math.PI) / 180, x = Math.cos(a), y = Math.sin(a), k = 1 / Math.max(Math.abs(x), Math.abs(y)); return [cx + x * k * hw, cy + y * k * hh]; };
		const uvOf = (p) => [uv[0] + ((p[0] - q[0]) / (q[2] - q[0] || 1)) * (uv[2] - uv[0]), uv[1] + ((p[1] - q[1]) / (q[3] - q[1] || 1)) * (uv[3] - uv[1])];
		const ts = [0];
		for (let t = 45; t < sweep; t += 90) ts.push(t);
		ts.push(sweep);
		const C = ap(m, cx, cy), cuv = uvOf([cx, cy]);
		for (let i = 0; i + 1 < ts.length; i++) {
			const a = pt(s + dir * ts[i]), b = pt(s + dir * ts[i + 1]);
			U.tri([C, ap(m, a[0], a[1]), ap(m, b[0], b[1])], [cuv, uvOf(a), uvOf(b)], c);
		}
	}
	// TextMeshProUGUI: lays the text out in the rect (auto size, wrapping,
	// alignment), then draws glyph quads: underlay first, then face+outline
	drawText(U, n) {
		const tx = n.tx, font = this.fonts.get(tx.f);
		if (!font) return;
		const L = n.layoutCache || (n.layoutCache = layoutText(font, n.text, tx, n.rect));
		if (!L.glyphs.length) return;
		const mat = U.mats[tx.m] || font.matData || {};
		U.setTex(font.tex);
		const m = n.m, sx = Math.hypot(m[0], m[1]) * U.scale;
		// screen px per atlas texel x the gradient scale (TMP_SDF's "scale")
		const gs = mat.gradientScale || font.padding + 1;
		const scale = (L.size / font.pointSize) * (font.scale || 1) * sx * gs;
		const bold = (tx.st & 1) !== 0;
		const weight = (((bold ? mat.weightBold ?? 0.5 : mat.weightNormal ?? 0) / 4) + (mat.dilate || 0)) * (mat.scaleRatioA || 1) * 0.5;
		const bias = 0.5 - weight + 0.5 / scale;
		const outline = (mat.outlineWidth || 0) * (mat.scaleRatioA || 1) * scale, softness = (mat.softness || 0) * (mat.scaleRatioA || 1) * scale;
		const face = mat.face || [1, 1, 1, 1];
		const col = [tx.c[0] * face[0], tx.c[1] * face[1], tx.c[2] * face[2], tx.c[3] * face[3] * n.alpha];
		const oc = mat.outline ? [mat.outline[0], mat.outline[1], mat.outline[2], mat.outline[3] * n.alpha] : [0, 0, 0, 0];
		const aw = font.atlasW, ah = font.atlasH;
		const u = mat.underlay;
		if (u) {
			const src = mat.scaleRatioC || 1;
			const bScale = scale / (1 + (u.softness * src) * scale);
			const bBias = (0.5 - weight) * bScale - 0.5 - (u.dilate * src * 0.5 * bScale);
			const du = (-(u.x * src) * gs) / aw, dv = (-(u.y * src) * gs) / ah;
			const uc = [u.color[0], u.color[1], u.color[2], u.color[3] * n.alpha * (tx.c[3])];
			for (const g of L.glyphs) U.quad([ap(m, g[0], g[1]), ap(m, g[2], g[1]), ap(m, g[2], g[3]), ap(m, g[0], g[3])], g[4] + du, g[5] + dv, g[6] + du, g[7] + dv, uc, [2, bScale, bBias, 0]);
		}
		// (the vertex gradient: each glyph's corners, times its colour)
		const grad = (c) => tx.g.map((v) => [v[0] * c[0], v[1] * c[1], v[2] * c[2], v[3] * c[3]]);
		const gcol = tx.g ? grad(col) : col;
		for (const g of L.glyphs) {
			let gc = gcol;
			if (g[8]) { gc = [g[8][0] * face[0], g[8][1] * face[1], g[8][2] * face[2], g[8][3] * n.alpha]; if (tx.g) gc = grad(gc); }
			U.quad([ap(m, g[0], g[1]), ap(m, g[2], g[1]), ap(m, g[2], g[3]), ap(m, g[0], g[3])], g[4], g[5], g[6], g[7], gc, [1, scale, bias, outline], oc, [softness, 0, 0, 0]);
		}
	}
	// the topmost clickable node under canvas point (x, y), or null
	// a ScrollRect under (x, y) scrolled by dy: its content (the first node in
	// it laid out or anchored to its top) moved, kept within its viewport
	scroll(x, y, dy) {
		let sr = null;
		const walk = (n) => {
			if (!n.on || !n.m) return;
			if (n.clip && (x < n.clip[0] || x > n.clip[2] || y < n.clip[1] || y > n.clip[3])) return;
			if (n.s?.includes("ScrollRect") && this.inside(n, x, y)) sr = n;
			for (const k of n.kids) walk(k);
		};
		for (const n of this.roots) walk(n);
		if (!sr) return false;
		// (its content: under its Viewport when it has one, as Unity's ScrollRect is set up)
		const vp = sr.kids.find((k) => k.on && k.n === "Viewport"), q = [...(vp ? vp.kids : sr.kids)];
		let c = null;
		while (q.length && !c) { const n = q.shift(); if (n.on && (n.lay?.on || n.fit || (n.r[1] === 1 && n.r[3] === 1))) c = n; else q.push(...n.kids); }
		const view = c && this.nodes[c.p];
		if (!view?.rect || !c.rect) return false;
		// (a row wider than its view and no taller, as the Store's: across, from its left)
		const wide = c.rect[2] - c.rect[0] - (view.rect[2] - view.rect[0]);
		if (wide > 1 && c.rect[3] - c.rect[1] <= view.rect[3] - view.rect[1] + 1) { c.r[4] = Math.max(-wide, Math.min(0, c.r[4] - dy)); return true; }
		const max = Math.max(0, c.rect[3] - c.rect[1] - (view.rect[3] - view.rect[1]));
		c.r[5] = Math.min(max, Math.max(0, c.r[5] + dy));
		return true;
	}
	inside(n, x, y) {
		const det = n.m[0] * n.m[3] - n.m[1] * n.m[2];
		if (!det) return false;
		const dx = x - n.m[4], dy = y - n.m[5];
		const lx = (n.m[3] * dx - n.m[2] * dy) / det, ly = (-n.m[1] * dx + n.m[0] * dy) / det;
		return lx >= n.rect[0] && lx <= n.rect[2] && ly >= n.rect[1] && ly <= n.rect[3];
	}
	hit(x, y) {
		let best = null;
		const inside = (n) => {
			const det = n.m[0] * n.m[3] - n.m[1] * n.m[2];
			if (!det) return false;
			const dx = x - n.m[4], dy = y - n.m[5];
			const lx = (n.m[3] * dx - n.m[2] * dy) / det, ly = (-n.m[1] * dx + n.m[0] * dy) / det;
			return lx >= n.rect[0] && lx <= n.rect[2] && ly >= n.rect[1] && ly <= n.rect[3];
		};
		const tops = [];
		const walk = (n, top = false) => {
			if (!n.on || !n.m) return;
			if (n.top && !top) { tops.push(n); return; }
			if (n.clip && (x < n.clip[0] || x > n.clip[2] || y < n.clip[1] || y > n.clip[3])) return;
			if ((n.btn?.on || n.hit || n.img?.ray) && inside(n)) best = n;
			for (const k of n.kids) walk(k);
		};
		for (const n of this.roots) walk(n);
		for (const n of tops) walk(n, true);
		return best;
	}
	// the nearest node with a button at or above n
	buttonOf(n) { while (n && !n.btn) n = n.p >= 0 ? this.nodes[n.p] : null; return n; }
}

// TMP layout of `text` in rect: { size, glyphs: [x0, y0, x1, y1, u0, v0, u1, v1, color|null] }
export function layoutText(font, text, tx, rect) {
	const runs = parseRich(String(text), tx.plain);
	const mg = tx.mg || [0, 0, 0, 0];
	const bx0 = rect[0] + mg[0], by1 = rect[3] - mg[1], bx1 = rect[2] - mg[2], by0 = rect[1] + mg[3];
	const bw = bx1 - bx0, bh = by1 - by0;
	const fit = (size) => {
		const k = (size / font.pointSize) * (font.scale || 1);
		const lineH = (font.ascent - font.descent) * k + (tx.ls || 0) * k * 0.01 * font.pointSize;
		const spacing = (tx.cs || 0) * k * 0.01 * font.pointSize;
		const lines = [[]];
		let x = 0, lastSpace = -1, prevG = -1;
		for (const run of runs) {
			for (const ch of run.text) {
				const cp = ch.codePointAt(0);
				if (ch === "\n") { lines.push([]); x = 0; lastSpace = -1; prevG = -1; continue; }
				const g = font.chars[cp] || font.chars[63];
				if (!g) continue;
				const gi = font.gi[cp];
				if (prevG >= 0) x += (font.kern[`${prevG},${gi}`] || 0) * k;
				const line = lines[lines.length - 1];
				const adv = g[6] * k + spacing + (cp === 32 ? (tx.wsp || 0) * k * 0.01 * font.pointSize : 0);
				if (tx.wrap && cp !== 32 && x + g[6] * k > bw && line.length) {
					// wrap at the last space on this line
					if (lastSpace >= 0) {
						const moved = line.splice(lastSpace + 1);
						line.pop();
						// (nothing after the space: this glyph starts the new line)
						const shift = moved.length ? moved[0].x : x;
						lines.push(moved.map((q) => ({ ...q, x: q.x - shift })));
						x -= shift;
					} else { lines.push([]); x = 0; }
					lastSpace = -1;
				}
				const cur = lines[lines.length - 1];
				if (cp === 32) lastSpace = cur.length;
				cur.push({ g, x, k, color: run.color });
				x += adv;
				prevG = gi;
			}
		}
		const widths = lines.map((l) => (l.length ? l[l.length - 1].x + l[l.length - 1].g[6] * l[l.length - 1].k : 0));
		return { k, lineH, lines, widths, w: Math.max(0, ...widths), h: lines.length * lineH };
	};
	let size = tx.auto ? tx.auto[1] : tx.sz, L = fit(size);
	if (tx.auto) {
		while (size > tx.auto[0] && (L.w > bw + 0.01 || L.h > bh + 0.01)) { size = Math.max(tx.auto[0], size - Math.max(0.5, size * 0.05)); L = fit(size); }
	}
	const h = tx.h, v = tx.v, k = L.k;
	const asc = font.ascent * k, desc = font.descent * k;
	const total = (L.lines.length - 1) * L.lineH + (asc - desc);
	let top;
	if (v & V_TOP) top = by1;
	else if (v & V_BOTTOM) top = by0 + total;
	else if (v & V_BASELINE) top = (by0 + by1) / 2 + asc;
	else if (v & V_CAP) top = (by0 + by1) / 2 + (font.cap * k) / 2 + (asc - font.cap * k);
	else top = (by0 + by1) / 2 + total / 2; // middle / geometry
	const out = [];
	L.lines.forEach((line, li) => {
		const base = top - asc - li * L.lineH, lw = L.widths[li];
		let x0 = bx0;
		if (h & (H_CENTER | H_GEO)) x0 = bx0 + (bw - lw) / 2;
		else if (h & H_RIGHT) x0 = bx1 - lw;
		for (const q of line) {
			const g = q.g;
			if (!g[2] || !g[3]) continue;
			const pad = font.padding, sc = q.k;
			const gx0 = x0 + q.x + (g[4] - pad) * sc, gy1 = base + (g[5] + pad) * sc;
			const gx1 = gx0 + (g[7] + 2 * pad) * sc, gy0 = gy1 - (g[8] + 2 * pad) * sc;
			const u0 = (g[0] - pad) / font.atlasW, v0 = (g[1] - pad) / font.atlasH, u1 = (g[0] + g[2] + pad) / font.atlasW, v1 = (g[1] + g[3] + pad) / font.atlasH;
			out.push([gx0, gy0, gx1, gy1, u0, v0, u1, v1, q.color || null]);
		}
	});
	return { size, glyphs: out, w: L.w, h: total };
}

function parseRich(text, plain) {
	if (plain) return [{ text }];
	const runs = [], colors = [];
	let at = 0;
	for (const m of text.matchAll(/<(\/?)([a-z-]+)(?:=([^>]*))?>/gi)) {
		if (m.index > at) runs.push({ text: text.slice(at, m.index), color: colors.at(-1) });
		at = m.index + m[0].length;
		const [, close, tag, arg] = m;
		if (tag.toLowerCase() === "color") close ? colors.pop() : colors.push(hex(arg));
		else if (tag.toLowerCase() === "br") runs.push({ text: "\n" });
	}
	if (at < text.length) runs.push({ text: text.slice(at), color: colors.at(-1) });
	return runs;
}
function hex(s = "") {
	const h = s.replace(/["#]/g, "").trim();
	const v = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
	return h.length >= 6 ? [v(0), v(2), v(4), h.length === 8 ? v(6) : 1] : null;
}
