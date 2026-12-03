// WebGL 2 sprite drawing for the Among Us rebuild. Sprites are queued with a
// depth (Unity's z: bigger is further away), sorted, then drawn in batches
// that share a texture. Player sprites use the game's recolour rule: the red
// channel takes the body colour, blue the shadow colour, green the visor.
// Text uses TextMeshPro's distance-field rule (face, outline, weight). The
// HUD layer is drawn last, with its own camera fixed on the screen.

const VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aTint;
layout(location = 3) in vec4 aBody;
layout(location = 4) in vec4 aBack;
layout(location = 5) in float aMode;
layout(location = 6) in vec4 aParam;
uniform vec4 uView; // centre x, centre y, half width, half height (world units)
out vec2 vUv; out vec4 vTint; out vec4 vBody; out vec4 vBack; out float vMode; out vec4 vParam;
void main() {
  gl_Position = vec4((aPos - uView.xy) / uView.zw, 0.0, 1.0);
  vUv = aUv; vTint = aTint; vBody = aBody; vBack = aBack; vMode = aMode; vParam = aParam;
}`;

// Mode 0 plain, 1 player recolour, 3 flat (the sprite's alpha in the tint
// colour: the game's ReplaceColor UI material), 4 a text's underlay, 2 distance-field text: tint = face colour,
// body = outline colour, param = outline width, softness, weight (all times
// the material's ScaleRatioA) and gradient scale, as TextMeshPro's shader;
// 5 outlined (Sprites/Outline: body = outline colour, back = add colour,
// param.x = width in texels), 6 the task bar's fill (BucketShader: tint =
// empty colour, body = full colour, param = buckets, full buckets, divider
// half width in buckets), 7 an ability's cooldown (CooldownShader: the top
// param.x of the sprite greyed; param.yz = its v range in the texture), 8 the
// ship map's MapShader (the texture's red takes the tint, its white stays
// white: rooms in the colour, hallways pale, outlines white), 9 washed out
// (param.x of the way to grey: MIRA's dry plants).
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec3 uVisor;
in vec2 vUv; in vec4 vTint; in vec4 vBody; in vec4 vBack; in float vMode; in vec4 vParam;
out vec4 outColor;
void main() {
  vec4 t = texture(uTex, vUv);
  vec2 tp = vec2(textureSize(uTex, 0));
  vec2 dx = dFdx(vUv * tp), dy = dFdy(vUv * tp);
  // Screen pixels per SDF unit, as TextMeshPro works it out (sqrt(2) x
  // pixels per texel x gradient scale; the derivatives give 1/sqrt(2) x).
  float scale = vParam.w * 2.0 * inversesqrt(max(dot(dx, dx) + dot(dy, dy), 1e-8));
  if (vMode > 8.5) {
    float l = dot(t.rgb, vec3(0.299, 0.587, 0.114));
    outColor = vec4(mix(t.rgb, vec3(l), vParam.x), t.a) * vTint;
  } else if (vMode > 7.5) {
    outColor = vec4(vTint.rgb * (t.r - t.g) + t.g, t.a * vTint.a);
  } else if (vMode > 6.5) {
    vec4 c = t * vTint;
    float fromTop = (vUv.y - (1.0 - vParam.z)) / max(vParam.z - vParam.y, 1e-5);
    if (fromTop < vParam.x) c.rgb = vec3(dot(c.rgb, vec3(0.3, 0.59, 0.11)) * 0.5);
    outColor = c;
  } else if (vMode > 5.5) {
    float x = vUv.x * vParam.x;
    vec4 c = x < vParam.y ? vBody : vTint;
    if (abs(x - floor(x + 0.5)) < vParam.z && x > 0.5 && x < vParam.x - 0.5) c = vec4(0.0, 0.0, 0.0, 1.0);
    outColor = c;
  } else if (vMode > 4.5) {
    // Clear texels next to the sprite's edge (within param.x texels) take
    // the outline colour; the sprite itself gets the add colour.
    vec4 c = t * vTint;
    c.rgb = min(c.rgb + vBack.rgb * vBack.a, 1.0);
    if (c.a < 0.99) {
      vec2 px = 1.0 / tp;
      float n = 0.0;
      for (int i = 1; i <= 8; i++) {
        if (float(i) > vParam.x) break;
        vec2 d = px * float(i);
        n = max(n, max(max(texture(uTex, vUv + vec2(d.x, 0.0)).a, texture(uTex, vUv - vec2(d.x, 0.0)).a), max(texture(uTex, vUv + vec2(0.0, d.y)).a, texture(uTex, vUv - vec2(0.0, d.y)).a)));
      }
      if (n > 0.5) c = mix(vec4(vBody.rgb, vBody.a), c, c.a);
    }
    outColor = c;
  } else if (vMode > 3.5) {
    // A text's underlay (drawn first, under the face): param = softness,
    // dilate (times ScaleRatioC), weight, gradient scale.
    float bScale = scale / (1.0 + vParam.x * scale);
    float bBias = (0.5 - vParam.z) * bScale - 0.5 - vParam.y * 0.5 * bScale;
    outColor = vec4(vTint.rgb, vTint.a * clamp(t.a * bScale - bBias, 0.0, 1.0));
  } else if (vMode > 2.5) {
    // The game's ReplaceColor material: the sprite's shape, solid, in the
    // tint (a half-see-through sprite, like the meeting's glass, comes out
    // opaque; only its soft edge fades).
    outColor = vec4(vTint.rgb, min(1.0, t.a * 8.0) * vTint.a);
  } else if (vMode > 1.5) {
    float bias = 0.5 - vParam.z + 0.5 / scale;
    float sd = (bias - t.a) * scale;
    float outline = vParam.x * scale, soft = vParam.y * scale;
    float faceA = 1.0 - clamp((sd - outline * 0.5 + soft * 0.5) / (1.0 + soft), 0.0, 1.0);
    float outA = clamp(sd + outline * 0.5, 0.0, 1.0) * sqrt(min(1.0, outline));
    vec4 c = mix(vec4(vTint.rgb * vTint.a, vTint.a), vec4(vBody.rgb * vBody.a, vBody.a), outA) * faceA;
    outColor = vec4(c.rgb / max(c.a, 1e-4), c.a);
  } else {
    if (vMode > 0.5) t.rgb = t.r * vBody.rgb + t.b * vBack.rgb + t.g * uVisor;
    outColor = t * vTint;
  }
  if (outColor.a < 0.004) discard;
}`;

// Plain shapes: the vision fan (into the stencil) and the shadow over the rest.
const SOLID_VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
uniform vec4 uView;
void main() { gl_Position = vec4((aPos - uView.xy) / uView.zw, 0.0, 1.0); }`;
const SOLID_FRAG = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

const STRIDE = 48; // pos 8, uv 8, tint 4, body 4, back 4, mode 4, param 16
const FLOATS = STRIDE / 4;
const MAX_QUADS = 8192;

export class Gfx {
	constructor(canvas) {
		this.canvas = canvas;
		const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, stencil: true, premultipliedAlpha: false, powerPreference: "high-performance" });
		if (!gl) throw new Error("This browser can't run WebGL 2.");
		this.gl = gl;
		this.prog = program(gl, VERT, FRAG);
		this.uView = gl.getUniformLocation(this.prog, "uView");
		this.uVisor = gl.getUniformLocation(this.prog, "uVisor");
		this.buf = new ArrayBuffer(MAX_QUADS * 4 * STRIDE);
		this.f32 = new Float32Array(this.buf);
		this.u32 = new Uint32Array(this.buf);
		this.vbo = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
		gl.bufferData(gl.ARRAY_BUFFER, this.buf.byteLength, gl.DYNAMIC_DRAW);
		const ibo = gl.createBuffer();
		const idx = new Uint16Array(MAX_QUADS * 6);
		for (let i = 0, v = 0; i < idx.length; i += 6, v += 4) idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i);
		this.vao = gl.createVertexArray();
		gl.bindVertexArray(this.vao);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
		const attr = (loc, size, type, norm, off) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, norm, STRIDE, off); };
		attr(0, 2, gl.FLOAT, false, 0);
		attr(1, 2, gl.FLOAT, false, 8);
		attr(2, 4, gl.UNSIGNED_BYTE, true, 16);
		attr(3, 4, gl.UNSIGNED_BYTE, true, 20);
		attr(4, 4, gl.UNSIGNED_BYTE, true, 24);
		attr(5, 1, gl.FLOAT, false, 28);
		attr(6, 4, gl.FLOAT, false, 32);
		gl.bindVertexArray(null);
		this.solid = program(gl, SOLID_VERT, SOLID_FRAG);
		this.sView = gl.getUniformLocation(this.solid, "uView");
		this.sColor = gl.getUniformLocation(this.solid, "uColor");
		this.solidVbo = gl.createBuffer();
		this.solidVao = gl.createVertexArray();
		gl.bindVertexArray(this.solidVao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.solidVbo);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
		gl.bindVertexArray(null);
		this.white = this.texture(new ImageData(new Uint8ClampedArray([255, 255, 255, 255]), 1, 1));
		this.queue = [];
		this.hudQueue = [];
		this.fan = null;
		this.view = { x: 0, y: 0, halfH: 3, halfW: 3 };
		this.hudView = { x: 0, y: 0, halfH: 3, halfW: 3 };
	}

	// The area the player can see this frame (from Walls.vision): sprites
	// queued with seen: true only show inside it, and the rest of the screen
	// gets the shadow colour over it.
	setVision(eyeX, eyeY, ring, shadow = [0, 0, 0, 0.75]) {
		const fan = new Float32Array(ring.length + 4);
		fan[0] = eyeX; fan[1] = eyeY;
		fan.set(ring, 2);
		fan[fan.length - 2] = ring[0]; fan[fan.length - 1] = ring[1];
		this.fan = fan;
		this.shadow = shadow;
	}

	solidDraw(mode, points, color) {
		const gl = this.gl, v = this.view;
		gl.useProgram(this.solid);
		gl.uniform4f(this.sView, v.x, v.y, v.halfW, v.halfH);
		gl.uniform4f(this.sColor, ...color);
		gl.bindVertexArray(this.solidVao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.solidVbo);
		gl.bufferData(gl.ARRAY_BUFFER, points, gl.STREAM_DRAW);
		gl.drawArrays(mode, 0, points.length / 2);
		gl.bindVertexArray(null);
	}

	// A texture from an ImageBitmap/ImageData/canvas; smooth unless pixel art.
	texture(src, { nearest = false } = {}) {
		const gl = this.gl;
		const tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return { tex, w: src.width, h: src.height };
	}

	// Fits the canvas to its box and sets the camera: halfH world units above
	// and below the centre (Among Us' camera shows 3).
	begin(x, y, halfH = 3) {
		const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2);
		const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
		if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
		this.view = { x, y, halfH, halfW: halfH * (w / Math.max(1, h)) };
		this.hudView = { x: 0, y: 0, halfH: 3, halfW: 3 * (w / Math.max(1, h)) };
		this.queue.length = 0;
		this.hudQueue.length = 0;
		this.fan = null;
	}

	// A point on the canvas (CSS pixels from its top left) in HUD units.
	toHud(px, py) {
		const c = this.canvas, v = this.hudView;
		return [(px / Math.max(1, c.clientWidth) * 2 - 1) * v.halfW, (1 - py / Math.max(1, c.clientHeight) * 2) * v.halfH];
	}

	// Queues a sprite: s = { tex, u0, v0, u1, v1 (texture rect, 0..1, v up),
	// w, h (world size), px, py (pivot 0..1) }. o: x, y, z, flip, rot, scale
	// (or m: an affine [a, b, c, d, e, f] in place of them), tint (0xAABBGGRR),
	// body/back (0xAABBGGRR, recolours a player sprite), hud (on the HUD layer),
	// outline ([width in texels, 0, 0, 0]; body = its colour, back = add
	// colour), cool (0..1: that much of the sprite from the top greyed, an
// ability on cooldown), bucket ([buckets, full, divider half width, 0]: the task bar;
	// tint = empty colour, body = full colour),
	// quads (Float32Array of [x, y, u, v] x 4 per quad, local units, in place of
	// the sprite's own shape; tex then comes from o.tex or s), colors (a tint
	// per quad), sdf ([outline, softness, weight, gradient scale]: text), flat
	// (draw the sprite's shape in the tint colour), clip ([x0, y0, x1, y1]:
	// only inside this rectangle; the same array for a batch), under (a text's underlay:
	// [softness, dilate, weight, gradient scale]).
	sprite(s, o) {
		const q = o.hud ? this.hudQueue : this.queue;
		q.push({ s, o, z: o.z ?? 0, order: o.order ?? 0, n: q.length });
	}

	// Draws everything queued, far to near, then the vision overlay if given.
	flush(clear = [0, 0, 0]) {
		const gl = this.gl, v = this.view;
		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		gl.clearColor(clear[0], clear[1], clear[2], 1);
		gl.clearStencil(0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		// The vision area goes into the stencil first (1 inside).
		if (this.fan) {
			gl.enable(gl.STENCIL_TEST);
			gl.colorMask(false, false, false, false);
			gl.stencilFunc(gl.ALWAYS, 1, 0xff);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
			this.solidDraw(gl.TRIANGLE_FAN, this.fan, [1, 1, 1, 1]);
			gl.colorMask(true, true, true, true);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
		}
		gl.useProgram(this.prog);
		gl.uniform4f(this.uView, v.x, v.y, v.halfW, v.halfH);
		gl.uniform3f(this.uVisor, 149 / 255, 202 / 255, 220 / 255);
		gl.bindVertexArray(this.vao);
		// Unity's order for one sorting layer: order in layer, then further
		// first; equal depth keeps queue order.
		this.drawList(this.queue.sort(byDepth), !!this.fan);
		gl.bindVertexArray(null);
		if (this.fan) {
			// Shadow over everything outside the vision area.
			gl.stencilFunc(gl.EQUAL, 0, 0xff);
			const l = v.x - v.halfW, r = v.x + v.halfW, b = v.y - v.halfH, t = v.y + v.halfH;
			this.solidDraw(gl.TRIANGLE_STRIP, new Float32Array([l, b, r, b, l, t, r, t]), this.shadow);
			gl.disable(gl.STENCIL_TEST);
		}
		for (const [segs, color] of this.debugLines || []) this.solidDraw(gl.LINES, segs, color);
		this.debugLines = null;
		if (this.hudQueue.length) {
			const h = this.hudView;
			gl.useProgram(this.prog);
			gl.uniform4f(this.uView, h.x, h.y, h.halfW, h.halfH);
			gl.bindVertexArray(this.vao);
			this.drawList(this.hudQueue.sort(byDepth), false, h);
			gl.bindVertexArray(null);
		}
	}

	// A texture to draw into (a security camera's view), made once per key.
	// As a sprite it's { tex, u0: 0, v0: 1, u1: 1, v1: 0, ... }: its rows
	// run bottom up, the other way from uploaded images.
	target(key, w, h) {
		const t = (this.targets ||= new Map()).get(key);
		if (t) return t;
		const gl = this.gl, tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		const fbo = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		const rt = { tex, w, h, fbo };
		this.targets.set(key, rt);
		return rt;
	}

	// Static (the game's NoiseShader, which didn't come out of the export):
	// random grey texels, repeating, to draw at a new offset each frame.
	noise() {
		if (this.noiseTex) return this.noiseTex;
		const gl = this.gl, N = 128, px = new Uint8Array(N * N * 4);
		for (let i = 0; i < N * N; i++) { const v = (Math.random() * 256) | 0; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; }
		const tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
		this.noiseTex = { tex, w: N, h: N };
		return this.noiseTex;
	}

	// The world sprites fn() queues, drawn now into a target with their own
	// camera (view: { x, y, halfW, halfH }), not into this frame.
	drawInto(rt, view, fn, clear = [0, 0, 0]) {
		const saved = this.queue, savedView = this.view;
		this.queue = [];
		fn();
		const list = this.queue;
		this.queue = saved;
		const gl = this.gl;
		gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
		gl.viewport(0, 0, rt.w, rt.h);
		gl.clearColor(clear[0], clear[1], clear[2], 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		gl.useProgram(this.prog);
		gl.uniform4f(this.uView, view.x, view.y, view.halfW, view.halfH);
		gl.uniform3f(this.uVisor, 149 / 255, 202 / 255, 220 / 255);
		gl.bindVertexArray(this.vao);
		this.view = view;
		this.drawList(list.sort(byDepth), false, view);
		this.view = savedView;
		gl.bindVertexArray(null);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
	}

	// Debug: line segments [x1, y1, x2, y2, ...] drawn on top this frame.
	lines(segs, color) {
		(this.debugLines ||= []).push([segs instanceof Float32Array ? segs : new Float32Array(segs), color]);
	}

	// view: the camera, for clip rectangles (o.clip: [x0, y0, x1, y1] in its units).
	drawList(list, stencil, view = this.view) {
		const gl = this.gl, f = this.f32, u = this.u32;
		let n = 0, tex = null, seen = false, clip = undefined;
		const stencilFor = (only) => {
			if (!stencil) return;
			if (only) gl.stencilFunc(gl.EQUAL, 1, 0xff);
			else gl.stencilFunc(gl.ALWAYS, 0, 0xff);
		};
		stencilFor(false);
		const send = () => {
			if (!n) return;
			gl.bindTexture(gl.TEXTURE_2D, tex.tex);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.f32, 0, n * 4 * FLOATS);
			gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, 0);
			n = 0;
		};
		for (const { s, o } of list) {
			const t = o.tex || s?.tex || this.white;
			const only = !!o.seen;
			// A sprite with its own mesh goes in as one quad per triangle (the
			// last corner repeated).
			const quads = o.quads ? o.quads.length / 16 : s.tris ? s.tris.length / 12 : 1;
			if (t !== tex || n + quads > MAX_QUADS || only !== seen || o.clip !== clip) {
				send();
				tex = t;
				if (only !== seen) { seen = only; stencilFor(only); }
				if (o.clip !== clip) { clip = o.clip; this.scissor(clip, view); }
			}
			let a, b, c, d, e, g;
			if (o.m) [a, b, c, d, e, g] = o.m;
			else {
				const sc = o.scale ?? 1, sx = (o.sx ?? sc) * (o.flip ? -1 : 1), sy = o.sy ?? sc;
				const cs = o.rot ? Math.cos(o.rot) : 1, sn = o.rot ? Math.sin(o.rot) : 0;
				a = cs * sx; b = sn * sx; c = -sn * sy; d = cs * sy; e = o.x; g = o.y;
			}
			let tint = o.tint ?? 0xffffffff;
			const body = o.body ?? 0, back = o.back ?? 0, mode = o.desat != null ? 9 : o.mapShade ? 8 : o.cool != null ? 7 : o.bucket ? 6 : o.outline ? 5 : o.under ? 4 : o.sdf ? 2 : o.flat ? 3 : o.body != null ? 1 : 0;
			const p = o.desat != null ? [o.desat, 0, 0, 0] : o.cool != null ? [o.cool, s.v0, s.v1, 0] : o.bucket || o.outline || o.under || o.sdf || ZERO4, colors = o.colors;
			let at = n * 4 * FLOATS;
			const put = (cx, cy, uu, vv) => {
				f[at] = a * cx + c * cy + e;
				f[at + 1] = b * cx + d * cy + g;
				f[at + 2] = uu;
				f[at + 3] = 1 - vv; // textures are uploaded top row first
				u[at + 4] = tint;
				u[at + 5] = body;
				u[at + 6] = back;
				f[at + 7] = mode;
				f[at + 8] = p[0]; f[at + 9] = p[1]; f[at + 10] = p[2]; f[at + 11] = p[3];
				at += FLOATS;
			};
			if (o.quads) {
				const m = o.quads;
				for (let i = 0, k = 0; i < m.length; i += 16, k++) {
					if (colors) tint = colors[k];
					put(m[i], m[i + 1], m[i + 2], m[i + 3]);
					put(m[i + 4], m[i + 5], m[i + 6], m[i + 7]);
					put(m[i + 8], m[i + 9], m[i + 10], m[i + 11]);
					put(m[i + 12], m[i + 13], m[i + 14], m[i + 15]);
				}
			} else if (s.tris) {
				// s.vcolors: a colour for each corner (a vertex-coloured mesh).
				const m = s.tris, vc = s.vcolors;
				for (let i = 0, k = 0; i < m.length; i += 12, k += 3) {
					if (vc) tint = vc[k];
					put(m[i], m[i + 1], m[i + 2], m[i + 3]);
					if (vc) tint = vc[k + 1];
					put(m[i + 4], m[i + 5], m[i + 6], m[i + 7]);
					if (vc) tint = vc[k + 2];
					put(m[i + 8], m[i + 9], m[i + 10], m[i + 11]);
					put(m[i + 8], m[i + 9], m[i + 10], m[i + 11]);
				}
			} else {
				const l = -s.px * s.w, r = l + s.w, bot = -s.py * s.h, top = bot + s.h;
				put(l, bot, s.u0, s.v0);
				put(r, bot, s.u1, s.v0);
				put(r, top, s.u1, s.v1);
				put(l, top, s.u0, s.v1);
			}
			n += quads;
		}
		send();
		if (clip) this.scissor(null);
	}

	scissor(r, view) {
		const gl = this.gl;
		if (!r) { gl.disable(gl.SCISSOR_TEST); return; }
		const W = this.canvas.width, H = this.canvas.height;
		const px = (x) => ((x - view.x) / view.halfW * 0.5 + 0.5) * W, py = (y) => ((y - view.y) / view.halfH * 0.5 + 0.5) * H;
		const x0 = Math.floor(px(r[0])), y0 = Math.floor(py(r[1])), x1 = Math.ceil(px(r[2])), y1 = Math.ceil(py(r[3]));
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
	}
}

const ZERO4 = [0, 0, 0, 0];
const byDepth = (a, b) => a.order - b.order || b.z - a.z || a.n - b.n;

// A sliced (9-slice) sprite drawn at size w x h (units) as quads around its
// pivot, the way Unity's sliced draw mode does: borders keep their size and
// shrink evenly when the size is smaller than both borders together.
export function slicedQuads(s, w, h) {
	let [bl, bb, br, bt] = (s.border || [0, 0, 0, 0]).map((v) => v / s.ppu);
	// Borders wider than the sprite itself (the scrollbar track's) kept inside it.
	if (bl + br > s.w) { const k = s.w / (bl + br); bl *= k; br *= k; }
	if (bb + bt > s.h) { const k = s.h / (bb + bt); bb *= k; bt *= k; }
	const kx = bl + br > w ? w / (bl + br) : 1, ky = bb + bt > h ? h / (bb + bt) : 1;
	const x0 = -s.px * w, y0 = -s.py * h;
	const xs = [x0, x0 + bl * kx, x0 + w - br * kx, x0 + w], ys = [y0, y0 + bb * ky, y0 + h - bt * ky, y0 + h];
	const du = s.u1 - s.u0, dv = s.v1 - s.v0;
	const us = [s.u0, s.u0 + du * (bl / s.w), s.u1 - du * (br / s.w), s.u1], vs = [s.v0, s.v0 + dv * (bb / s.h), s.v1 - dv * (bt / s.h), s.v1];
	const out = [];
	for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
		if (xs[i + 1] - xs[i] <= 1e-6 || ys[j + 1] - ys[j] <= 1e-6) continue;
		out.push(xs[i], ys[j], us[i], vs[j], xs[i + 1], ys[j], us[i + 1], vs[j], xs[i + 1], ys[j + 1], us[i + 1], vs[j + 1], xs[i], ys[j + 1], us[i], vs[j + 1]);
	}
	return new Float32Array(out);
}

function program(gl, vs, fs) {
	const p = gl.createProgram();
	for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
		const sh = gl.createShader(type);
		gl.shaderSource(sh, src);
		gl.compileShader(sh);
		if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
		gl.attachShader(p, sh);
	}
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
	return p;
}

// 0xAABBGGRR from a hex colour, e.g. rgba("#c51111") — the byte order WebGL
// reads from a little-endian Uint32.
export function rgba(hex, a = 1) {
	const n = parseInt(hex.slice(1), 16);
	return ((Math.round(a * 255) << 24) | ((n & 0xff) << 16) | (n & 0xff00) | ((n >> 16) & 0xff)) >>> 0;
}
