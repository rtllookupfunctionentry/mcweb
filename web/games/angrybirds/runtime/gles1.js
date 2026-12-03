// OpenGL ES 1.1 (fixed function) on WebGL 2 (WebGL 1 fallback). The guest calls these by name;
// client-side arrays are read straight out of the guest (wasm) memory.

const C = {
	TEXTURE_2D: 0x0DE1, BLEND: 0x0BE2, DEPTH_TEST: 0x0B71, CULL_FACE: 0x0B44, SCISSOR_TEST: 0x0C11, STENCIL_TEST: 0x0B90,
	DITHER: 0x0BD0, POLYGON_OFFSET_FILL: 0x8037, ALPHA_TEST: 0x0BC0, LIGHTING: 0x0B50, FOG: 0x0B60, COLOR_MATERIAL: 0x0B57,
	NORMALIZE: 0x0BA1, RESCALE_NORMAL: 0x803A, LIGHT0: 0x4000, POINT_SPRITE: 0x8861, SAMPLE_ALPHA_TO_COVERAGE: 0x809E,
	MODELVIEW: 0x1700, PROJECTION: 0x1701, TEXTURE: 0x1702,
	VERTEX_ARRAY: 0x8074, NORMAL_ARRAY: 0x8075, COLOR_ARRAY: 0x8076, TEXTURE_COORD_ARRAY: 0x8078, POINT_SIZE_ARRAY: 0x8B9C,
	ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893,
	BYTE: 0x1400, UNSIGNED_BYTE: 0x1401, SHORT: 0x1402, UNSIGNED_SHORT: 0x1403, INT: 0x1404, UNSIGNED_INT: 0x1405, FLOAT: 0x1406, FIXED: 0x140C,
	TEXTURE0: 0x84C0, TEXTURE_ENV: 0x2300, TEXTURE_ENV_MODE: 0x2200, TEXTURE_ENV_COLOR: 0x2201,
	MODULATE: 0x2100, REPLACE: 0x1E01, DECAL: 0x2101, ADD: 0x0104, COMBINE: 0x8570,
	GENERATE_MIPMAP: 0x8191,
	RGBA: 0x1908, RGB: 0x1907, ALPHA: 0x1906, LUMINANCE: 0x1909, LUMINANCE_ALPHA: 0x190A, BGRA: 0x80E1,
	US4444: 0x8033, US5551: 0x8034, US565: 0x8363,
	ETC1: 0x8D64,
};

const SIZE_OF = { [C.BYTE]: 1, [C.UNSIGNED_BYTE]: 1, [C.SHORT]: 2, [C.UNSIGNED_SHORT]: 2, [C.INT]: 4, [C.UNSIGNED_INT]: 4, [C.FLOAT]: 4, [C.FIXED]: 4 };

function ident() { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }
function mul(a, b) {
	const o = new Float32Array(16);
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
		let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
	}
	return o;
}
function invert3(m) { // inverse-transpose of the upper 3x3 (normal matrix), column-major 3x3
	const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
	const A = e * i - f * h, B = -(d * i - f * g), Cc = d * h - e * g;
	let det = a * A + b * B + c * Cc; if (!det) det = 1; const r = 1 / det;
	return new Float32Array([A * r, B * r, Cc * r, -(b * i - c * h) * r, (a * i - c * g) * r, -(a * h - b * g) * r, (b * f - c * e) * r, -(a * f - c * d) * r, (a * e - b * d) * r]);
}

class TexUnit {
	constructor() {
		this.enabled = false; this.bound = 0;
		this.env = { mode: C.MODULATE, color: [0, 0, 0, 0], combRGB: C.MODULATE, combA: C.MODULATE,
			src: [0x1702, 0x8578, 0x8576, 0x1702, 0x8578, 0x8576], op: [0x0300, 0x0300, 0x0302, 0x0302, 0x0302, 0x0302], scaleRGB: 1, scaleA: 1 };
		this.array = { on: false, size: 4, type: C.FLOAT, stride: 0, ptr: 0, buf: 0 };
		this.cur = [0, 0, 0, 1];
		this.matrix = [ident()];
	}
}

export class GLES1 {
	constructor(emu, canvas, opts = {}) {
		this.e = emu;
		this.canvas = canvas;
		const attrs = { alpha: false, depth: true, stencil: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance' };
		let gl = canvas.getContext('webgl2', attrs);
		this.v2 = !!gl;
		if (!gl) gl = canvas.getContext('webgl', attrs);
		if (!gl) throw new Error('WebGL is not available');
		this.gl = gl;
		this.extETC1 = gl.getExtension('WEBGL_compressed_texture_etc1');
		this.extUint = this.v2 || gl.getExtension('OES_element_index_uint');
		this.maxUnits = 2;
		this.units = [new TexUnit(), new TexUnit()];
		this.active = 0; this.clientActive = 0;
		this.mode = C.MODELVIEW;
		this.mv = [ident()]; this.proj = [ident()];
		this.caps = new Set([C.DITHER]);
		this.arrays = {
			vertex: { on: false, size: 4, type: C.FLOAT, stride: 0, ptr: 0, buf: 0 },
			color: { on: false, size: 4, type: C.FLOAT, stride: 0, ptr: 0, buf: 0 },
			normal: { on: false, size: 3, type: C.FLOAT, stride: 0, ptr: 0, buf: 0 },
		};
		this.color = [1, 1, 1, 1]; this.normal = [0, 0, 1];
		this.alphaFunc = [0x0207, 0]; // ALWAYS
		this.fog = { mode: 0x0800, density: 1, start: 0, end: 1, color: [0, 0, 0, 0] };
		this.lights = Array.from({ length: 8 }, (_, i) => ({ on: false, amb: [0, 0, 0, 1], dif: i ? [0, 0, 0, 1] : [1, 1, 1, 1], spec: i ? [0, 0, 0, 1] : [1, 1, 1, 1], pos: [0, 0, 1, 0] }));
		this.mat = { amb: [0.2, 0.2, 0.2, 1], dif: [0.8, 0.8, 0.8, 1], spec: [0, 0, 0, 1], emi: [0, 0, 0, 1], shin: 0 };
		this.lightModelAmb = [0.2, 0.2, 0.2, 1];
		this.names = { tex: new Map(), buf: new Map(), fb: new Map(), rb: new Map() };
		this.texInfo = new Map(); // WebGLTexture -> { genMip, w, h }
		this.boundBuf = { [C.ARRAY_BUFFER]: 0, [C.ELEMENT_ARRAY_BUFFER]: 0 };
		this.fbBinding = 0; this.rbBinding = 0;
		this.programs = new Map();
		this.streamV = gl.createBuffer(); this.streamI = gl.createBuffer();
		this.convBufs = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
		this.strings = new Map();
		this.err = 0;
		this.stats = { draws: 0, tris: 0, uploads: 0, bytes: 0 };
		this.unpackAlign = 4;
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
		this.nativeCaps = new Set([C.BLEND, C.DEPTH_TEST, C.CULL_FACE, C.SCISSOR_TEST, C.STENCIL_TEST, C.DITHER, C.POLYGON_OFFSET_FILL, C.SAMPLE_ALPHA_TO_COVERAGE]);
	}

	get u8() { return this.e.u8; }
	view(ctor, p, n) { return new ctor(this.u8.buffer, p, n); }
	f4(p) { const f = this.e.f32, i = p >>> 2; return [f[i], f[i + 1], f[i + 2], f[i + 3]]; }
	stack() { return this.mode === C.PROJECTION ? this.proj : this.mode === C.TEXTURE ? this.units[this.active].matrix : this.mv; }
	top() { const s = this.stack(); return s[s.length - 1]; }
	setTop(m) { const s = this.stack(); s[s.length - 1] = m; }
	name(kind, id, make) {
		const m = this.names[kind];
		if (!id) return null;
		let o = m.get(id);
		if (!o && make) { o = make(); m.set(id, o); }
		return o || null;
	}

	// ---------------------------------------------------------------- registration
	install() {
		const g = this, gl = this.gl, e = this.e;
		const fx = (v) => (v | 0) / 65536;
		const T = {
			glGetError: (a) => { a.ret(g.err); g.err = 0; },
			glGetString: (a) => {
				const s = { 0x1F00: 'Rovio port', 0x1F01: 'WebGL GLES1', 0x1F02: 'OpenGL ES-CM 1.1', 0x1F03: 'GL_OES_framebuffer_object GL_OES_rgb8_rgba8 GL_OES_depth24 GL_OES_packed_depth_stencil GL_OES_compressed_ETC1_RGB8_texture GL_EXT_texture_format_BGRA8888 GL_IMG_texture_format_BGRA8888 GL_OES_element_index_uint GL_OES_texture_npot' }[a.u(0)] || '';
				if (!g.strings.has(s)) g.strings.set(s, e.cstr(s));
				a.ret(g.strings.get(s));
			},
			glGetIntegerv: (a) => g.getv(a.u(0), a.u(1), false),
			glGetFloatv: (a) => g.getv(a.u(0), a.u(1), true),
			glGetBooleanv: (a) => { const t = e.malloc(64); g.getv(a.u(0), t, false); e.u8[a.u(1)] = e.rd32(t) ? 1 : 0; e.free(t); },
			glIsEnabled: (a) => a.ret(g.isEnabled(a.u(0)) ? 1 : 0),
			glEnable: (a) => g.setCap(a.u(0), true),
			glDisable: (a) => g.setCap(a.u(0), false),
			glEnableClientState: (a) => g.clientState(a.u(0), true),
			glDisableClientState: (a) => g.clientState(a.u(0), false),
			glActiveTexture: (a) => { g.active = Math.min(a.u(0) - C.TEXTURE0, g.maxUnits - 1); gl.activeTexture(gl.TEXTURE0 + g.active); },
			glClientActiveTexture: (a) => { g.clientActive = Math.min(a.u(0) - C.TEXTURE0, g.maxUnits - 1); },
			glMatrixMode: (a) => { g.mode = a.u(0); },
			glLoadIdentity: () => g.setTop(ident()),
			glLoadMatrixf: (a) => g.setTop(new Float32Array(e.f32.subarray(a.u(0) >>> 2, (a.u(0) >>> 2) + 16))),
			glLoadMatrixx: (a) => { const m = new Float32Array(16); for (let i = 0; i < 16; i++) m[i] = fx(e.i32[(a.u(0) >>> 2) + i]); g.setTop(m); },
			glMultMatrixf: (a) => g.setTop(mul(g.top(), new Float32Array(e.f32.subarray(a.u(0) >>> 2, (a.u(0) >>> 2) + 16)))),
			glPushMatrix: () => { const s = g.stack(); s.push(new Float32Array(s[s.length - 1])); },
			glPopMatrix: () => { const s = g.stack(); if (s.length > 1) s.pop(); },
			glTranslatef: (a) => { const m = ident(); m[12] = a.f(0); m[13] = a.f(1); m[14] = a.f(2); g.setTop(mul(g.top(), m)); },
			glScalef: (a) => { const m = ident(); m[0] = a.f(0); m[5] = a.f(1); m[10] = a.f(2); g.setTop(mul(g.top(), m)); },
			glRotatef: (a) => g.setTop(mul(g.top(), rotation(a.f(0), a.f(1), a.f(2), a.f(3)))),
			glOrthof: (a) => g.setTop(mul(g.top(), ortho(a.f(0), a.f(1), a.f(2), a.f(3), a.f(4), a.f(5)))),
			glFrustumf: (a) => g.setTop(mul(g.top(), frustum(a.f(0), a.f(1), a.f(2), a.f(3), a.f(4), a.f(5)))),
			glOrthox: (a) => g.setTop(mul(g.top(), ortho(fx(a.u(0)), fx(a.u(1)), fx(a.u(2)), fx(a.u(3)), fx(a.u(4)), fx(a.u(5))))),
			glColor4f: (a) => { g.color = [a.f(0), a.f(1), a.f(2), a.f(3)]; },
			glColor4ub: (a) => { g.color = [(a.u(0) & 255) / 255, (a.u(1) & 255) / 255, (a.u(2) & 255) / 255, (a.u(3) & 255) / 255]; },
			glColor4x: (a) => { g.color = [fx(a.u(0)), fx(a.u(1)), fx(a.u(2)), fx(a.u(3))]; },
			glNormal3f: (a) => { g.normal = [a.f(0), a.f(1), a.f(2)]; },
			glMultiTexCoord4f: (a) => { const u = g.units[Math.min(a.u(0) - C.TEXTURE0, 1)]; u.cur = [a.f(1), a.f(2), a.f(3), a.f(4)]; },
			glVertexPointer: (a) => g.pointer(g.arrays.vertex, a),
			glColorPointer: (a) => g.pointer(g.arrays.color, a),
			glTexCoordPointer: (a) => g.pointer(g.units[g.clientActive].array, a),
			glNormalPointer: (a) => { const ar = g.arrays.normal; ar.size = 3; ar.type = a.u(0); ar.stride = a.u(1); ar.ptr = a.u(2); ar.buf = g.boundBuf[C.ARRAY_BUFFER]; },
			glDrawArrays: (a) => g.draw(a.u(0), a.i(1), a.i(2), 0, 0),
			glDrawElements: (a) => g.draw(a.u(0), 0, a.i(1), a.u(2), a.u(3)),
			glClear: (a) => gl.clear(a.u(0)),
			glClearColor: (a) => gl.clearColor(a.f(0), a.f(1), a.f(2), a.f(3)),
			glClearColorx: (a) => gl.clearColor(fx(a.u(0)), fx(a.u(1)), fx(a.u(2)), fx(a.u(3))),
			glClearDepthf: (a) => gl.clearDepth(a.f(0)),
			glClearStencil: (a) => gl.clearStencil(a.i(0)),
			glViewport: (a) => gl.viewport(a.i(0), a.i(1), a.i(2), a.i(3)),
			glScissor: (a) => gl.scissor(a.i(0), a.i(1), a.i(2), a.i(3)),
			glBlendFunc: (a) => gl.blendFunc(a.u(0), a.u(1)),
			glBlendFuncSeparateOES: (a) => gl.blendFuncSeparate(a.u(0), a.u(1), a.u(2), a.u(3)),
			glBlendEquationOES: (a) => gl.blendEquation(a.u(0)),
			glDepthFunc: (a) => gl.depthFunc(a.u(0)),
			glDepthMask: (a) => gl.depthMask(!!(a.u(0) & 255)),
			glDepthRangef: (a) => gl.depthRange(a.f(0), a.f(1)),
			glColorMask: (a) => gl.colorMask(!!(a.u(0) & 255), !!(a.u(1) & 255), !!(a.u(2) & 255), !!(a.u(3) & 255)),
			glCullFace: (a) => gl.cullFace(a.u(0)),
			glFrontFace: (a) => gl.frontFace(a.u(0)),
			glPolygonOffset: (a) => gl.polygonOffset(a.f(0), a.f(1)),
			glStencilFunc: (a) => gl.stencilFunc(a.u(0), a.i(1), a.u(2)),
			glStencilOp: (a) => gl.stencilOp(a.u(0), a.u(1), a.u(2)),
			glStencilMask: (a) => gl.stencilMask(a.u(0)),
			glLineWidth: (a) => gl.lineWidth(a.f(0)),
			glHint: () => {}, glShadeModel: () => {}, glFlush: () => gl.flush(), glFinish: () => {}, glPointSize: (a) => { g.pointSize = a.f(0); },
			glAlphaFunc: (a) => { g.alphaFunc = [a.u(0), a.f(1)]; },
			glAlphaFuncx: (a) => { g.alphaFunc = [a.u(0), fx(a.u(1))]; },
			glFogf: (a) => g.fogParam(a.u(0), [a.f(1)]),
			glFogfv: (a) => g.fogParam(a.u(0), g.f4(a.u(1))),
			glFogx: (a) => g.fogParam(a.u(0), [a.u(0) === 0x0B65 ? a.u(1) : fx(a.u(1))]),
			glLightfv: (a) => g.lightParam(a.u(0) - C.LIGHT0, a.u(1), g.f4(a.u(2))),
			glLightf: (a) => {},
			glMaterialfv: (a) => g.materialParam(a.u(1), g.f4(a.u(2))),
			glMaterialf: (a) => { if (a.u(1) === 0x1601) g.mat.shin = a.f(2); },
			glLightModelfv: (a) => { if (a.u(0) === 0x0B53) g.lightModelAmb = g.f4(a.u(1)); },
			glTexEnvi: (a) => g.texEnv(a.u(1), a.u(2)),
			glTexEnvf: (a) => g.texEnv(a.u(1), a.f(2)),
			glTexEnvx: (a) => g.texEnv(a.u(1), a.u(1) === 0x8573 || a.u(1) === 0x0D1C ? fx(a.u(2)) : a.u(2)),
			glTexEnvfv: (a) => { if (a.u(1) === C.TEXTURE_ENV_COLOR) g.units[g.active].env.color = g.f4(a.u(2)); else g.texEnv(a.u(1), e.f32[a.u(2) >>> 2]); },
			glPixelStorei: (a) => { if (a.u(0) === 0x0CF5) { g.unpackAlign = a.i(1); gl.pixelStorei(gl.UNPACK_ALIGNMENT, a.i(1)); } },
			glGenTextures: (a) => g.gen('tex', a, () => gl.createTexture()),
			glGenBuffers: (a) => g.gen('buf', a, () => gl.createBuffer()),
			glGenFramebuffersOES: (a) => g.gen('fb', a, () => gl.createFramebuffer()),
			glGenRenderbuffersOES: (a) => g.gen('rb', a, () => gl.createRenderbuffer()),
			glDeleteTextures: (a) => g.del('tex', a, (o) => gl.deleteTexture(o)),
			glDeleteBuffers: (a) => g.del('buf', a, (o) => gl.deleteBuffer(o)),
			glDeleteFramebuffersOES: (a) => g.del('fb', a, (o) => gl.deleteFramebuffer(o)),
			glDeleteRenderbuffersOES: (a) => g.del('rb', a, (o) => gl.deleteRenderbuffer(o)),
			glIsTexture: (a) => a.ret(g.names.tex.has(a.u(0)) ? 1 : 0),
			glBindTexture: (a) => {
				const id = a.u(1); g.units[g.active].bound = id;
				gl.bindTexture(gl.TEXTURE_2D, g.name('tex', id, () => gl.createTexture()));
			},
			glTexParameteri: (a) => g.texParam(a.u(1), a.u(2)),
			glTexParameterf: (a) => g.texParam(a.u(1), a.f(2)),
			glTexParameterx: (a) => g.texParam(a.u(1), a.u(2)),
			glTexImage2D: (a) => g.texImage(a.u(1), a.u(2), a.i(3), a.i(4), a.u(6), a.u(7), a.u(8)),
			glTexSubImage2D: (a) => g.texSubImage(a.u(1), a.i(2), a.i(3), a.i(4), a.i(5), a.u(6), a.u(7), a.u(8)),
			glCompressedTexImage2D: (a) => g.compressedTexImage(a.u(1), a.u(2), a.i(3), a.i(4), a.u(6), a.u(7)),
			glCopyTexImage2D: (a) => gl.copyTexImage2D(gl.TEXTURE_2D, a.u(1), a.u(2), a.i(3), a.i(4), a.i(5), a.i(6), 0),
			glCopyTexSubImage2D: (a) => gl.copyTexSubImage2D(gl.TEXTURE_2D, a.u(1), a.i(2), a.i(3), a.i(4), a.i(5), a.i(6), a.i(7)),
			glReadPixels: (a) => gl.readPixels(a.i(0), a.i(1), a.i(2), a.i(3), a.u(4), a.u(5), g.view(Uint8Array, a.u(6), a.i(2) * a.i(3) * 4)),
			glBindBuffer: (a) => {
				const t = a.u(0), id = a.u(1); g.boundBuf[t] = id;
				gl.bindBuffer(t, g.name('buf', id, () => gl.createBuffer()));
			},
			glBufferData: (a) => {
				const t = a.u(0), n = a.u(1), p = a.u(2);
				if (p) gl.bufferData(t, g.view(Uint8Array, p, n), a.u(3)); else gl.bufferData(t, n, a.u(3));
			},
			glBufferSubData: (a) => gl.bufferSubData(a.u(0), a.u(1), g.view(Uint8Array, a.u(3), a.u(2))),
			glBindFramebufferOES: (a) => { g.fbBinding = a.u(1); gl.bindFramebuffer(gl.FRAMEBUFFER, g.name('fb', a.u(1), () => gl.createFramebuffer())); },
			glBindRenderbufferOES: (a) => { g.rbBinding = a.u(1); gl.bindRenderbuffer(gl.RENDERBUFFER, g.name('rb', a.u(1), () => gl.createRenderbuffer())); },
			glRenderbufferStorageOES: (a) => {
				let f = a.u(1);
				if (!g.v2) f = { 0x8058: 0x8056, 0x81A6: 0x81A5, 0x88F0: 0x84F9 }[f] || f; // RGBA8 -> RGBA4, DEPTH24 -> 16, D24S8 -> DEPTH_STENCIL
				gl.renderbufferStorage(gl.RENDERBUFFER, f, a.i(2), a.i(3));
			},
			glFramebufferRenderbufferOES: (a) => gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a.u(1), gl.RENDERBUFFER, g.name('rb', a.u(3))),
			glFramebufferTexture2DOES: (a) => gl.framebufferTexture2D(gl.FRAMEBUFFER, a.u(1), a.u(2), g.name('tex', a.u(3)), a.i(4)),
			glCheckFramebufferStatusOES: (a) => a.ret(gl.checkFramebufferStatus(gl.FRAMEBUFFER)),
			glGenerateMipmapOES: () => gl.generateMipmap(gl.TEXTURE_2D),
		};
		for (const [k, fn] of Object.entries(T)) e.register(k, fn);
		this.T = T;
	}

	// ---------------------------------------------------------------- state
	getv(n, p, asFloat) {
		const e = this.e, gl = this.gl;
		const put = (vals) => vals.forEach((v, i) => { if (asFloat) e.f32[(p >>> 2) + i] = v; else e.i32[(p >>> 2) + i] = Math.round(v); });
		switch (n) {
		case 0x0D33: put([Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE))]); return;
		case 0x84E2: put([this.maxUnits]); return; // MAX_TEXTURE_UNITS
		case 0x0D32: case 0x0D36: case 0x0D38: case 0x0D31: put([n === 0x0D31 ? 8 : n === 0x0D32 ? 8 : n === 0x0D36 ? 32 : 2]); return;
		case 0x0BA2: put(Array.from(gl.getParameter(gl.VIEWPORT))); return;
		case 0x0C10: put(Array.from(gl.getParameter(gl.SCISSOR_BOX))); return;
		case 0x8CA6: put([this.fbBinding]); return; // FRAMEBUFFER_BINDING_OES
		case 0x8CA7: put([this.rbBinding]); return;
		case 0x86A2: put([this.extETC1 || true ? 1 : 0]); return; // NUM_COMPRESSED_TEXTURE_FORMATS
		case 0x86A3: put([C.ETC1]); return;
		case 0x0D50: case 0x0D52: case 0x0D53: case 0x0D54: case 0x0D55: case 0x0D57: put([8]); return;
		case 0x0D56: put([24]); return;
		case 0x0BA0: put([this.mode]); return;
		case 0x0BA6: case 0x0BA7: case 0x0BA8: {
			const m = n === 0x0BA6 ? this.mv[this.mv.length - 1] : n === 0x0BA7 ? this.proj[this.proj.length - 1] : this.units[this.active].matrix.at(-1);
			put(Array.from(m)); return;
		}
		case 0x8069: put([this.units[this.active].bound]); return; // TEXTURE_BINDING_2D
		case 0x84E0: put([C.TEXTURE0 + this.active]); return;
		case 0x8894: put([this.boundBuf[C.ARRAY_BUFFER]]); return;
		case 0x8895: put([this.boundBuf[C.ELEMENT_ARRAY_BUFFER]]); return;
		case 0x0B00: put(this.color); return;
		case 0x0CF5: put([this.unpackAlign]); return;
		case 0x8B9A: put([C.UNSIGNED_BYTE]); return; // IMPLEMENTATION_COLOR_READ_TYPE_OES
		case 0x8B9B: put([C.RGBA]); return;
		default: {
			try { const v = gl.getParameter(n); if (v !== null && v !== undefined) { put(typeof v === 'number' || typeof v === 'boolean' ? [+v] : Array.from(v)); return; } } catch { /* fallthrough */ }
			put([0]);
		}
		}
	}
	isEnabled(c) {
		if (c === C.TEXTURE_2D) return this.units[this.active].enabled;
		if (c === C.VERTEX_ARRAY) return this.arrays.vertex.on;
		if (c === C.COLOR_ARRAY) return this.arrays.color.on;
		if (c === C.NORMAL_ARRAY) return this.arrays.normal.on;
		if (c === C.TEXTURE_COORD_ARRAY) return this.units[this.clientActive].array.on;
		if (c >= C.LIGHT0 && c < C.LIGHT0 + 8) return this.lights[c - C.LIGHT0].on;
		return this.caps.has(c);
	}
	setCap(c, on) {
		if (c === C.TEXTURE_2D) { this.units[this.active].enabled = on; return; }
		if (c >= C.LIGHT0 && c < C.LIGHT0 + 8) { this.lights[c - C.LIGHT0].on = on; return; }
		if (on) this.caps.add(c); else this.caps.delete(c);
		if (this.nativeCaps.has(c)) { if (on) this.gl.enable(c); else this.gl.disable(c); }
	}
	clientState(c, on) {
		if (c === C.VERTEX_ARRAY) this.arrays.vertex.on = on;
		else if (c === C.COLOR_ARRAY) this.arrays.color.on = on;
		else if (c === C.NORMAL_ARRAY) this.arrays.normal.on = on;
		else if (c === C.TEXTURE_COORD_ARRAY) this.units[this.clientActive].array.on = on;
	}
	pointer(ar, a) { ar.size = a.i(0); ar.type = a.u(1); ar.stride = a.i(2); ar.ptr = a.u(3); ar.buf = this.boundBuf[C.ARRAY_BUFFER]; }
	gen(kind, a, make) {
		const n = a.i(0), p = a.u(1), m = this.names[kind];
		this.nextName ||= {};
		let id = this.nextName[kind] || 1;
		for (let i = 0; i < n; i++) { while (m.has(id)) id++; m.set(id, make()); this.e.wr32(p + 4 * i, id); id++; }
		this.nextName[kind] = id;
	}
	del(kind, a, kill) {
		const n = a.i(0), p = a.u(1), m = this.names[kind];
		for (let i = 0; i < n; i++) {
			const id = this.e.rd32(p + 4 * i), o = m.get(id);
			if (o) { kill(o); m.delete(id); this.texInfo.delete(o); }
			if (kind === 'tex') for (const u of this.units) if (u.bound === id) u.bound = 0;
			if (kind === 'buf') for (const t in this.boundBuf) if (this.boundBuf[t] === id) this.boundBuf[t] = 0;
			if (kind === 'fb' && this.fbBinding === id) this.fbBinding = 0;
		}
		if (kind === 'tex' && this.nextName?.tex) this.nextName.tex = 1;
		if (kind === 'buf' && this.nextName?.buf) this.nextName.buf = 1;
	}
	texEnv(p, v) {
		const env = this.units[this.active].env;
		switch (p) {
		case C.TEXTURE_ENV_MODE: env.mode = v; break;
		case 0x8571: env.combRGB = v; break;
		case 0x8572: env.combA = v; break;
		case 0x8573: env.scaleRGB = v; break;
		case 0x0D1C: env.scaleA = v; break;
		default:
			if (p >= 0x8580 && p <= 0x858A) env.src[p - 0x8580 < 3 ? p - 0x8580 : 3 + p - 0x8588] = v;
			else if (p >= 0x8590 && p <= 0x859A) env.op[p - 0x8590 < 3 ? p - 0x8590 : 3 + p - 0x8598] = v;
		}
	}
	fogParam(p, v) {
		const f = this.fog;
		if (p === 0x0B65) f.mode = v[0]; else if (p === 0x0B62) f.density = v[0]; else if (p === 0x0B63) f.start = v[0]; else if (p === 0x0B64) f.end = v[0]; else if (p === 0x0B66) f.color = v;
	}
	lightParam(i, p, v) {
		const L = this.lights[i]; if (!L) return;
		if (p === 0x1200) L.amb = v; else if (p === 0x1201) L.dif = v; else if (p === 0x1202) L.spec = v;
		else if (p === 0x1203) { // position is transformed by the current modelview
			const m = this.mv[this.mv.length - 1];
			L.pos = [0, 1, 2, 3].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]);
		}
	}
	materialParam(p, v) {
		const M = this.mat;
		if (p === 0x1200) M.amb = v; else if (p === 0x1201) M.dif = v; else if (p === 0x1202) M.spec = v; else if (p === 0x1600) M.emi = v;
		else if (p === 0x1602) { M.amb = v; M.dif = v; } else if (p === 0x1601) M.shin = v[0];
	}

	// ---------------------------------------------------------------- textures
	curTex() { return this.names.tex.get(this.units[this.active].bound) || null; }
	texParam(p, v) {
		const gl = this.gl;
		if (p === C.GENERATE_MIPMAP) { const t = this.curTex(); if (t) { const i = this.texInfo.get(t) || {}; i.genMip = !!v; this.texInfo.set(t, i); } return; }
		if (p === 0x84FE) return; // anisotropy: ignore
		gl.texParameteri(gl.TEXTURE_2D, p, v);
	}
	afterUpload(level) {
		const t = this.curTex(); if (!t) return;
		const i = this.texInfo.get(t);
		if (i && i.genMip && level === 0) this.gl.generateMipmap(this.gl.TEXTURE_2D);
	}
	pixels(fmt, type, w, h, p) {
		if (!p) return null;
		const bpp = type === C.UNSIGNED_BYTE ? { [C.RGBA]: 4, [C.BGRA]: 4, [C.RGB]: 3, [C.LUMINANCE_ALPHA]: 2, [C.LUMINANCE]: 1, [C.ALPHA]: 1 }[fmt] : 2;
		const al = this.unpackAlign, row = Math.ceil(w * bpp / al) * al;
		const n = row * (h - 1) + w * bpp;
		this.stats.bytes += n;
		if (fmt === C.BGRA) { // swizzle to RGBA
			const src = this.view(Uint8Array, p, n), out = new Uint8Array(w * h * 4);
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = y * row + x * 4, d = (y * w + x) * 4; out[d] = src[s + 2]; out[d + 1] = src[s + 1]; out[d + 2] = src[s]; out[d + 3] = src[s + 3]; }
			return { fmt: C.RGBA, data: out, realign: true };
		}
		if (type === C.UNSIGNED_BYTE) return { fmt, data: this.view(Uint8Array, p, n) };
		if ((p & 1) === 0) return { fmt, data: this.view(Uint16Array, p, n >> 1) };
		return { fmt, data: new Uint16Array(this.u8.slice(p, p + n).buffer) };
	}
	texImage(level, ifmt, w, h, fmt, type, p) {
		const gl = this.gl;
		this.stats.uploads++;
		const px = this.pixels(fmt, type, w, h, p);
		const f = px ? px.fmt : (fmt === C.BGRA ? C.RGBA : fmt);
		if (px && px.realign) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
		gl.texImage2D(gl.TEXTURE_2D, level, f, w, h, 0, f, type, px ? px.data : null);
		if (px && px.realign) gl.pixelStorei(gl.UNPACK_ALIGNMENT, this.unpackAlign);
		this.afterUpload(level);
	}
	texSubImage(level, x, y, w, h, fmt, type, p) {
		const gl = this.gl;
		this.stats.uploads++;
		const px = this.pixels(fmt, type, w, h, p);
		if (!px) return;
		if (px.realign) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
		gl.texSubImage2D(gl.TEXTURE_2D, level, x, y, w, h, px.fmt, type, px.data);
		if (px.realign) gl.pixelStorei(gl.UNPACK_ALIGNMENT, this.unpackAlign);
		this.afterUpload(level);
	}
	compressedTexImage(level, ifmt, w, h, size, p) {
		const gl = this.gl;
		this.stats.uploads++;
		if (ifmt === C.ETC1) {
			if (this.extETC1) { gl.compressedTexImage2D(gl.TEXTURE_2D, level, ifmt, w, h, 0, this.view(Uint8Array, p, size)); return; }
			const rgb = decodeETC1(this.view(Uint8Array, p, size), w, h);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
			gl.texImage2D(gl.TEXTURE_2D, level, gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, rgb);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, this.unpackAlign);
			this.afterUpload(level);
			return;
		}
		if (!this.warnedFmt) { this.warnedFmt = true; this.e.log(`GL: compressed texture format 0x${ifmt.toString(16)} is not supported`); }
		this.err = 0x0500;
	}

	// ---------------------------------------------------------------- drawing
	programFor(key, st) {
		let p = this.programs.get(key);
		if (p) return p;
		p = buildProgram(this.gl, st, this.v2);
		this.programs.set(key, p);
		return p;
	}
	draw(mode, first, count, itype, iptr) {
		if (count <= 0) return;
		const gl = this.gl, A = this.arrays;
		if (!A.vertex.on) return;
		this.stats.draws++;
		// index range for client arrays
		let minI = first, maxI = first + count - 1, idxData = null;
		if (itype) {
			const ib = this.boundBuf[C.ELEMENT_ARRAY_BUFFER];
			if (ib) {
				if (!this.idxWarned && this.clientArraysUsed()) { this.idxWarned = true; this.e.log('GL: index buffer with client vertex arrays: scanning skipped'); }
				minI = 0; maxI = this.lastMaxIndex || 65535;
			} else {
				idxData = itype === C.UNSIGNED_BYTE ? this.view(Uint8Array, iptr, count) : itype === C.UNSIGNED_INT ? new Uint32Array(this.u8.slice(iptr, iptr + count * 4).buffer) : ((iptr & 1) ? new Uint16Array(this.u8.slice(iptr, iptr + count * 2).buffer) : this.view(Uint16Array, iptr, count));
				let mn = Infinity, mx = 0; for (let i = 0; i < idxData.length; i++) { const v = idxData[i]; if (v > mx) mx = v; if (v < mn) mn = v; }
				minI = 0; maxI = mx;
			}
		}
		const u0 = this.units[0], u1 = this.units[1];
		const tex0 = u0.enabled && u0.bound && this.names.tex.get(u0.bound), tex1 = u1.enabled && u1.bound && this.names.tex.get(u1.bound);
		const lighting = this.caps.has(C.LIGHTING);
		const st = {
			color: A.color.on, tex0: !!tex0, tex1: !!tex1, env0: tex0 ? u0.env : null, env1: tex1 ? u1.env : null,
			alpha: this.caps.has(C.ALPHA_TEST) ? this.alphaFunc[0] : 0, fog: this.caps.has(C.FOG) ? this.fog.mode : 0,
			lights: lighting ? this.lights.map((L, i) => (L.on ? i : -1)).filter(i => i >= 0) : null, colorMat: this.caps.has(C.COLOR_MATERIAL),
			tm0: tex0 && !isIdent(u0.matrix.at(-1)), tm1: tex1 && !isIdent(u1.matrix.at(-1)),
		};
		const key = JSON.stringify(st);
		const prog = this.programFor(key, st);
		gl.useProgram(prog.p);
		// attributes
		const clients = [];
		let attrCount = 0;
		const attr = (loc, ar, size, normFor) => {
			if (loc < 0) return;
			attrCount++;
			gl.enableVertexAttribArray(loc);
			if (ar.buf) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.names.buf.get(ar.buf));
				if (ar.type === C.FIXED) { this.e.log('GL: GL_FIXED data in a buffer object is not supported'); return; }
				gl.vertexAttribPointer(loc, size, ar.type, normFor(ar.type), ar.stride, ar.ptr);
			} else clients.push({ loc, ar, size, norm: normFor(ar.type) });
		};
		const noNorm = () => false, colNorm = (t) => t === C.UNSIGNED_BYTE;
		attr(prog.aPos, A.vertex, A.vertex.size, noNorm);
		if (st.color) attr(prog.aColor, A.color, A.color.size, colNorm); else if (prog.aColor >= 0) { gl.disableVertexAttribArray(prog.aColor); gl.vertexAttrib4fv(prog.aColor, this.color); }
		for (const [i, u, on] of [[0, u0, st.tex0], [1, u1, st.tex1]]) {
			const loc = i ? prog.aTex1 : prog.aTex0;
			if (!on || loc < 0) continue;
			if (u.array.on) attr(loc, u.array, u.array.size, noNorm);
			else { gl.disableVertexAttribArray(loc); gl.vertexAttrib4fv(loc, u.cur); }
		}
		if (prog.aNormal >= 0) { if (A.normal.on) attr(prog.aNormal, A.normal, 3, (t) => t !== C.FLOAT && t !== C.FIXED); else { gl.disableVertexAttribArray(prog.aNormal); gl.vertexAttrib3fv(prog.aNormal, this.normal); } }
		if (clients.length && !itype && clients.length < attrCount) minI = 0; // mixed buffer/client arrays: keep indices absolute
		this.uploadClients(clients, minI, maxI);
		// uniforms
		const mv = this.mv.at(-1), pr = this.proj.at(-1);
		gl.uniformMatrix4fv(prog.uMVP, false, mul(pr, mv));
		if (prog.uMV) gl.uniformMatrix4fv(prog.uMV, false, mv);
		if (prog.uNM) gl.uniformMatrix3fv(prog.uNM, false, invert3(mv));
		if (st.tex0) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex0); gl.uniform1i(prog.uS0, 0); if (prog.uEC0) gl.uniform4fv(prog.uEC0, u0.env.color); if (st.tm0) gl.uniformMatrix4fv(prog.uTM0, false, u0.matrix.at(-1)); }
		if (st.tex1) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex1); gl.uniform1i(prog.uS1, 1); if (prog.uEC1) gl.uniform4fv(prog.uEC1, u1.env.color); if (st.tm1) gl.uniformMatrix4fv(prog.uTM1, false, u1.matrix.at(-1)); }
		gl.activeTexture(gl.TEXTURE0 + this.active);
		const at = this.units[this.active]; gl.bindTexture(gl.TEXTURE_2D, this.names.tex.get(at.bound) || null);
		if (st.alpha) gl.uniform1f(prog.uAlphaRef, this.alphaFunc[1]);
		if (st.fog) { gl.uniform4fv(prog.uFogColor, this.fog.color); gl.uniform3f(prog.uFog, this.fog.density, this.fog.start, this.fog.end); }
		if (st.lights) {
			const M = this.mat;
			gl.uniform4fv(prog.uMatAmb, M.amb); gl.uniform4fv(prog.uMatDif, M.dif); gl.uniform4fv(prog.uMatEmi, M.emi); gl.uniform4fv(prog.uSceneAmb, this.lightModelAmb);
			st.lights.forEach((li, k) => { const L = this.lights[li]; gl.uniform4fv(prog.uL[k].pos, L.pos); gl.uniform4fv(prog.uL[k].amb, L.amb); gl.uniform4fv(prog.uL[k].dif, L.dif); });
		}
		// draw
		if (itype) {
			const ib = this.boundBuf[C.ELEMENT_ARRAY_BUFFER];
			if (ib) gl.drawElements(mode, count, itype, iptr);
			else {
				gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.streamI);
				gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxData, gl.STREAM_DRAW);
				gl.drawElements(mode, count, itype, 0);
				gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
			}
		} else gl.drawArrays(mode, clients.length ? first - minI : first, count);
		// restore the guest's buffer bindings
		gl.bindBuffer(gl.ARRAY_BUFFER, this.names.buf.get(this.boundBuf[C.ARRAY_BUFFER]) || null);
		if (itype && !this.boundBuf[C.ELEMENT_ARRAY_BUFFER]) { /* already unbound */ }
	}
	clientArraysUsed() { return [this.arrays.vertex, this.arrays.color, this.units[0].array].some(a => a.on && !a.buf); }
	uploadClients(clients, minI, maxI) {
		if (!clients.length) return;
		const gl = this.gl;
		const range = (c) => {
			const es = SIZE_OF[c.ar.type] * c.size, stride = c.ar.stride || es;
			return { start: c.ar.ptr + minI * stride, end: c.ar.ptr + maxI * stride + es, stride, es };
		};
		const fixed = clients.filter(c => c.ar.type === C.FIXED), plain = clients.filter(c => c.ar.type !== C.FIXED);
		if (plain.length) {
			const rs = plain.map(range);
			const lo = Math.min(...rs.map(r => r.start)), hi = Math.max(...rs.map(r => r.end));
			const sum = rs.reduce((s, r) => s + r.end - r.start, 0);
			if (hi - lo <= Math.max(sum * 2, 65536)) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.streamV);
				gl.bufferData(gl.ARRAY_BUFFER, this.view(Uint8Array, lo, hi - lo), gl.STREAM_DRAW);
				// offset so vertex index minI lands at its place: data starts at index minI
				// vertex minI sits at offset 0 of the stream; the draw shifts `first` to match
				plain.forEach((c, i) => gl.vertexAttribPointer(c.loc, c.size, c.ar.type, c.norm, rs[i].stride, rs[i].start - lo));
			} else {
				plain.forEach((c, i) => {
					const b = this.convBufs[i % this.convBufs.length];
					gl.bindBuffer(gl.ARRAY_BUFFER, b);
					gl.bufferData(gl.ARRAY_BUFFER, this.view(Uint8Array, rs[i].start, rs[i].end - rs[i].start), gl.STREAM_DRAW);
					gl.vertexAttribPointer(c.loc, c.size, c.ar.type, c.norm, rs[i].stride, 0);
				});
			}
		}
		fixed.forEach((c, i) => {
			const r = range(c), n = maxI - minI + 1, out = new Float32Array(n * c.size);
			for (let v = 0; v < n; v++) for (let k = 0; k < c.size; k++) out[v * c.size + k] = this.e.i32[(r.start + v * r.stride + 4 * k) >>> 2] / 65536;
			const b = this.convBufs[4 - (i % 2)];
			gl.bindBuffer(gl.ARRAY_BUFFER, b);
			gl.bufferData(gl.ARRAY_BUFFER, out, gl.STREAM_DRAW);
			gl.vertexAttribPointer(c.loc, c.size, gl.FLOAT, false, 0, 0);
		});
	}
}

function isIdent(m) { for (let i = 0; i < 16; i++) if (m[i] !== (i % 5 === 0 ? 1 : 0)) return false; return true; }
function ortho(l, r, b, t, n, f) { const m = ident(); m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n); m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); return m; }
function frustum(l, r, b, t, n, f) { const m = new Float32Array(16); m[0] = 2 * n / (r - l); m[5] = 2 * n / (t - b); m[8] = (r + l) / (r - l); m[9] = (t + b) / (t - b); m[10] = -(f + n) / (f - n); m[11] = -1; m[14] = -2 * f * n / (f - n); return m; }
function rotation(deg, x, y, z) {
	const len = Math.hypot(x, y, z) || 1; x /= len; y /= len; z /= len;
	const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
	return new Float32Array([t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1]);
}

// ---------------------------------------------------------------- shader generation
function envCode(env, i, prev) {
	const t = `t${i}`, ec = `uEC${i}`;
	switch (env.mode) {
	case C.REPLACE: return `c = ${t};`; // GL_RGBA texture: replace both (formats without alpha have a=1 from the sampler)
	case C.MODULATE: return `c = ${prev} * ${t};`;
	case C.DECAL: return `c = vec4(mix(${prev}.rgb, ${t}.rgb, ${t}.a), ${prev}.a);`;
	case C.BLEND_ENV: case 0x0BE2: return `c = vec4(mix(${prev}.rgb, ${ec}.rgb, ${t}.rgb), ${prev}.a * ${t}.a);`;
	case C.ADD: return `c = vec4(${prev}.rgb + ${t}.rgb, ${prev}.a * ${t}.a);`;
	case C.COMBINE: {
		const src = (s, k, alpha) => {
			const base = { 0x1702: t, 0x8576: ec, 0x8577: 'vCol', 0x8578: prev }[s] || (s >= 0x84C0 && s < 0x84C2 ? `t${s - 0x84C0}` : t);
			const op = env.op[alpha ? 3 + k : k];
			if (alpha) return op === 0x0303 ? `(1.0 - ${base}.a)` : `${base}.a`;
			return { 0x0300: `${base}.rgb`, 0x0301: `(vec3(1.0) - ${base}.rgb)`, 0x0302: `vec3(${base}.a)`, 0x0303: `vec3(1.0 - ${base}.a)` }[op] || `${base}.rgb`;
		};
		const fn = (f, alpha) => {
			const a0 = src(env.src[alpha ? 3 : 0], 0, alpha), a1 = src(env.src[alpha ? 4 : 1], 1, alpha), a2 = src(env.src[alpha ? 5 : 2], 2, alpha);
			const one = alpha ? '0.5' : 'vec3(0.5)';
			switch (f) {
			case C.REPLACE: return a0;
			case C.MODULATE: return `${a0} * ${a1}`;
			case C.ADD: return `${a0} + ${a1}`;
			case 0x8574: return `${a0} + ${a1} - ${one}`; // ADD_SIGNED
			case 0x8575: return `mix(${a1}, ${a0}, ${a2})`; // INTERPOLATE
			case 0x84E7: return `${a0} - ${a1}`; // SUBTRACT
			case 0x86AE: case 0x86AF: return alpha ? '1.0' : `vec3(4.0 * dot(${a0} - 0.5, ${a1} - 0.5))`; // DOT3
			default: return `${a0} * ${a1}`;
			}
		};
		return `c = clamp(vec4((${fn(env.combRGB, false)}) * ${(+env.scaleRGB).toFixed(1)}, (${fn(env.combA, true)}) * ${(+env.scaleA).toFixed(1)}), 0.0, 1.0);`;
	}
	default: return `c = ${prev} * ${t};`;
	}
}
C.BLEND_ENV = 0x0BE2;

function buildProgram(gl, st, v2) {
	const lights = st.lights || [];
	let vs = `precision highp float;
attribute vec4 aPos; attribute vec4 aColor; attribute vec4 aTex0; attribute vec4 aTex1; attribute vec3 aNormal;
uniform mat4 uMVP; uniform mat4 uMV; uniform mat3 uNM; uniform mat4 uTM0; uniform mat4 uTM1;
varying vec4 vCol; varying vec2 vT0; varying vec2 vT1; varying float vFogZ;
`;
	if (lights.length) {
		vs += `uniform vec4 uMatAmb, uMatDif, uMatEmi, uSceneAmb;\n`;
		lights.forEach((_, k) => { vs += `uniform vec4 uL${k}pos, uL${k}amb, uL${k}dif;\n`; });
	}
	vs += `void main() {
  gl_Position = uMVP * aPos;
`;
	if (lights.length) {
		vs += `  vec3 n = normalize(uNM * aNormal); vec4 ep = uMV * aPos; vec4 base = ${st.colorMat ? 'aColor' : 'uMatDif'};
  vec4 amb = ${st.colorMat ? 'aColor' : 'uMatAmb'};
  vec3 col = uMatEmi.rgb + amb.rgb * uSceneAmb.rgb;
`;
		lights.forEach((_, k) => {
			vs += `  { vec3 L = uL${k}pos.w == 0.0 ? normalize(uL${k}pos.xyz) : normalize(uL${k}pos.xyz - ep.xyz);
    col += amb.rgb * uL${k}amb.rgb + base.rgb * uL${k}dif.rgb * max(dot(n, L), 0.0); }
`;
		});
		vs += `  vCol = vec4(clamp(col, 0.0, 1.0), base.a);\n`;
	} else vs += `  vCol = aColor;\n`;
	if (st.tex0) vs += `  vT0 = ${st.tm0 ? '(uTM0 * aTex0).xy' : 'aTex0.xy'};\n`;
	if (st.tex1) vs += `  vT1 = ${st.tm1 ? '(uTM1 * aTex1).xy' : 'aTex1.xy'};\n`;
	if (st.fog) vs += `  vFogZ = abs((uMV * aPos).z);\n`;
	vs += '}\n';
	let fs = `precision mediump float;
varying vec4 vCol; varying vec2 vT0; varying vec2 vT1; varying float vFogZ;
uniform sampler2D uS0; uniform sampler2D uS1; uniform vec4 uEC0; uniform vec4 uEC1; uniform float uAlphaRef;
uniform vec4 uFogColor; uniform vec3 uFog;
void main() {
  vec4 c = vCol;
`;
	if (st.tex0) fs += `  vec4 t0 = texture2D(uS0, vT0);\n`;
	if (st.tex1) fs += `  vec4 t1 = texture2D(uS1, vT1);\n`;
	if (st.tex0) fs += `  { vec4 p = c; ${envCode(st.env0, 0, 'p')} }\n`;
	if (st.tex1) fs += `  { vec4 p = c; ${envCode(st.env1, 1, 'p')} }\n`;
	if (st.alpha) {
		const cmp = { 0x0200: 'false', 0x0201: 'c.a < uAlphaRef', 0x0202: 'c.a == uAlphaRef', 0x0203: 'c.a <= uAlphaRef', 0x0204: 'c.a > uAlphaRef', 0x0205: 'c.a != uAlphaRef', 0x0206: 'c.a >= uAlphaRef', 0x0207: 'true' }[st.alpha] || 'true';
		fs += `  if (!(${cmp})) discard;\n`;
	}
	if (st.fog) {
		const f = st.fog === 0x2601 ? 'clamp((uFog.z - vFogZ) / (uFog.z - uFog.y), 0.0, 1.0)' : st.fog === 0x0800 ? 'clamp(exp(-uFog.x * vFogZ), 0.0, 1.0)' : 'clamp(exp(-pow(uFog.x * vFogZ, 2.0)), 0.0, 1.0)';
		fs += `  c.rgb = mix(uFogColor.rgb, c.rgb, ${f});\n`;
	}
	fs += '  gl_FragColor = c;\n}\n';
	const sh = (type, src) => {
		const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('GLES1 shader: ' + gl.getShaderInfoLog(s) + '\n' + src);
		return s;
	};
	const p = gl.createProgram();
	gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
	gl.bindAttribLocation(p, 0, 'aPos');
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('GLES1 link: ' + gl.getProgramInfoLog(p));
	const U = (n) => gl.getUniformLocation(p, n), Aa = (n) => gl.getAttribLocation(p, n);
	return {
		p, aPos: Aa('aPos'), aColor: Aa('aColor'), aTex0: Aa('aTex0'), aTex1: Aa('aTex1'), aNormal: lights.length ? Aa('aNormal') : -1,
		uMVP: U('uMVP'), uMV: U('uMV'), uNM: U('uNM'), uTM0: U('uTM0'), uTM1: U('uTM1'), uS0: U('uS0'), uS1: U('uS1'), uEC0: U('uEC0'), uEC1: U('uEC1'),
		uAlphaRef: U('uAlphaRef'), uFogColor: U('uFogColor'), uFog: U('uFog'),
		uMatAmb: U('uMatAmb'), uMatDif: U('uMatDif'), uMatEmi: U('uMatEmi'), uSceneAmb: U('uSceneAmb'),
		uL: lights.map((_, k) => ({ pos: U(`uL${k}pos`), amb: U(`uL${k}amb`), dif: U(`uL${k}dif`) })),
	};
}

// ---------------------------------------------------------------- ETC1 -> RGB565
const ETC_MOD = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
export function decodeETC1(src, w, h) {
	const out = new Uint16Array(w * h);
	const bw = (w + 3) >> 2, bh = (h + 3) >> 2;
	const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
	const ext4 = (v) => (v << 4) | v, ext5 = (v) => (v << 3) | (v >> 2);
	let o = 0;
	for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++, o += 8) {
		if (o + 8 > src.length) return out;
		const hi = (src[o] << 24 | src[o + 1] << 16 | src[o + 2] << 8 | src[o + 3]) >>> 0;
		const lo = (src[o + 4] << 24 | src[o + 5] << 16 | src[o + 6] << 8 | src[o + 7]) >>> 0;
		const diff = (hi >> 1) & 1, flip = hi & 1;
		let c1, c2;
		if (diff) {
			const r = (hi >>> 27) & 31, g = (hi >>> 19) & 31, b = (hi >>> 11) & 31;
			const dr = ((hi >>> 24) & 7) << 29 >> 29, dg = ((hi >>> 16) & 7) << 29 >> 29, db = ((hi >>> 8) & 7) << 29 >> 29;
			c1 = [ext5(r), ext5(g), ext5(b)]; c2 = [ext5((r + dr) & 31), ext5((g + dg) & 31), ext5((b + db) & 31)];
		} else {
			c1 = [ext4((hi >>> 28) & 15), ext4((hi >>> 20) & 15), ext4((hi >>> 12) & 15)];
			c2 = [ext4((hi >>> 24) & 15), ext4((hi >>> 16) & 15), ext4((hi >>> 8) & 15)];
		}
		const t1 = (hi >>> 5) & 7, t2 = (hi >>> 2) & 7;
		for (let i = 0; i < 16; i++) {
			const x = i >> 2, y = i & 3; // pixel index runs down columns
			const sub = flip ? (y >= 2) : (x >= 2);
			const base = sub ? c2 : c1, tab = ETC_MOD[sub ? t2 : t1];
			const msb = (lo >>> (16 + i)) & 1, lsb = (lo >>> i) & 1;
			const m = msb ? -tab[lsb] : tab[lsb];
			const px = bx * 4 + x, py = by * 4 + y;
			if (px >= w || py >= h) continue;
			const r = clamp(base[0] + m), g = clamp(base[1] + m), b = clamp(base[2] + m);
			out[py * w + px] = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
		}
	}
	return out;
}
