// OpenGL ES 2.0 on WebGL 2: the shared GLES2 layer (Angry Birds Space, Star Wars, Star Wars II; Go! adds
// GLES3 on top later). The guest calls these by name (Emu.register) with its own integer object names, which
// map to WebGL objects here. Client-side vertex / index arrays are streamed out of the guest (wasm) memory
// at draw time. GLSL ES 1.00 shaders compile as written when WebGL takes them, otherwise as GLSL ES 3.00
// translations; programs whose uniform precisions differ between the stages link with flattened precision.
// (WebGL is stricter about both than the phones' drivers were.)
import { decodeETC1 } from './gles1.js';

// ---------------------------------------------------------------- enums
const ARRAY_BUFFER = 0x8892, ELEMENT_ARRAY_BUFFER = 0x8893, COPY_READ_BUFFER = 0x8F36, STREAM_DRAW = 0x88E0, STATIC_DRAW = 0x88E4;
const BYTE = 0x1400, UNSIGNED_BYTE = 0x1401, SHORT = 0x1402, UNSIGNED_SHORT = 0x1403, UNSIGNED_INT = 0x1405, FLOAT = 0x1406;
const HALF_FLOAT = 0x140B, FIXED = 0x140C, HALF_FLOAT_OES = 0x8D61;
const US565 = 0x8363, US4444 = 0x8033, US5551 = 0x8034, UI248 = 0x84FA;
const TEXTURE_2D = 0x0DE1, TEXTURE_CUBE_MAP = 0x8513, TEXTURE0 = 0x84C0;
const RGBA = 0x1908, RGB = 0x1907, ALPHA = 0x1906, LUMINANCE = 0x1909, LUMINANCE_ALPHA = 0x190A, BGRA = 0x80E1, RED = 0x1903, RG = 0x8227;
const DEPTH_COMPONENT = 0x1902, DEPTH_STENCIL = 0x84F9, DEPTH24_STENCIL8 = 0x88F0, RGB565 = 0x8D62;
const ETC1 = 0x8D64, ETC2_RGB8 = 0x9274;
const FRAMEBUFFER = 0x8D40, READ_FRAMEBUFFER = 0x8CA8, DRAW_FRAMEBUFFER = 0x8CA9, RENDERBUFFER = 0x8D41;
const DEPTH_ATTACHMENT = 0x8D00, STENCIL_ATTACHMENT = 0x8D20, DEPTH_STENCIL_ATTACHMENT = 0x821A;
const VERTEX_SHADER = 0x8B31, FRAGMENT_SHADER = 0x8B30;
const UNPACK_ALIGNMENT = 0x0CF5, PACK_ALIGNMENT = 0x0D05;
const INVALID_ENUM = 0x0500, INVALID_VALUE = 0x0501, INVALID_OPERATION = 0x0502;

// What glGetString(GL_EXTENSIONS) says by default (opts.extensions replaces it, opts.extraExtensions adds).
// Only what this file really does: ETC1 is decoded in software when the GPU can't take it, BGRA is
// swizzled on upload, VAOs are WebGL 2's own, standard derivatives work through the ES 3.00 translation.
export const GLES2_EXTENSIONS = [
	'GL_OES_compressed_ETC1_RGB8_texture', 'GL_OES_texture_npot', 'GL_OES_vertex_buffer_object', 'GL_OES_vertex_array_object',
	'GL_OES_depth24', 'GL_OES_packed_depth_stencil', 'GL_OES_rgb8_rgba8', 'GL_EXT_texture_format_BGRA8888', 'GL_OES_element_index_uint',
	'GL_OES_standard_derivatives', 'GL_EXT_blend_minmax', 'GL_EXT_discard_framebuffer',
];

const SIZED = new Set([0x8058, 0x8051, RGB565, 0x8056, 0x8057, 0x8229, 0x822B, 0x8C43, 0x8C41, 0x881A, 0x881B, 0x8814, 0x8815, 0x822D,
	0x822F, 0x822E, 0x8230, 0x8C3A, 0x8C3D, 0x8059, 0x81A5, 0x81A6, 0x8CAC, DEPTH24_STENCIL8, 0x8CAD]);
// renderbuffer formats GLES2 games ask for -> WebGL 2's
const RB_FMT = { [DEPTH_STENCIL]: DEPTH24_STENCIL8, [DEPTH_COMPONENT]: 0x81A5, 0x81A7: 0x81A6, [RGBA]: 0x8058, [RGB]: 0x8051 };

function typeSize(t) {
	switch (t) {
	case BYTE: case UNSIGNED_BYTE: return 1;
	case SHORT: case UNSIGNED_SHORT: case HALF_FLOAT: case HALF_FLOAT_OES: return 2;
	default: return 4;
	}
}

const EMPTY = [];

class Attr {
	constructor() { this.on = false; this.size = 4; this.type = FLOAT; this.norm = false; this.stride = 0; this.ptr = 0; this.buf = 0; this.glHasBuf = false; }
}
class VAO {
	constructor(id, obj, n) {
		this.id = id; this.obj = obj; this.a = [];
		for (let i = 0; i < n; i++) this.a.push(new Attr());
		this.elem = 0; this.elemRec = null; this.glElem = null;
		this.enabled = 0; this.client = 0; this.fixedBuf = 0; // bit masks over attribute indices
	}
}

export class GLES2 {
	constructor(emu, canvas, opts = {}) {
		this.e = emu; this.M = emu.M; this.canvas = canvas; this.opts = opts;
		const attrs = { alpha: !!opts.alpha, depth: true, stencil: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance' };
		this.alpha = attrs.alpha;
		const gl = opts.gl || canvas.getContext('webgl2', attrs);
		if (!gl) throw new Error('WebGL 2 is not available');
		this.gl = gl;
		this.version = opts.version || 2;
		this.extETC1 = gl.getExtension('WEBGL_compressed_texture_etc1');
		this.extETC = gl.getExtension('WEBGL_compressed_texture_etc');
		this.extAniso = gl.getExtension('EXT_texture_filter_anisotropic');
		gl.getExtension('EXT_color_buffer_float'); gl.getExtension('OES_texture_float_linear');
		const P = (n, d) => { try { const v = gl.getParameter(n); return v ?? d; } catch { return d; } };
		this.maxAttr = Math.min(16, P(0x8869, 16));
		this.nUnits = Math.min(32, P(0x8B4D, 32));
		this.lim = {
			0x0D33: Math.min(4096, P(0x0D33, 4096)), 0x8869: this.maxAttr, 0x8DFB: P(0x8DFB, 256), 0x8DFC: P(0x8DFC, 15), 0x8DFD: P(0x8DFD, 224),
			0x8872: P(0x8872, 16), 0x8B4C: P(0x8B4C, 16), 0x8B4D: this.nUnits, 0x851C: Math.min(4096, P(0x851C, 4096)), 0x84E8: Math.min(4096, P(0x84E8, 4096)),
			0x0D3A: Array.from(P(0x0D3A, [4096, 4096])), 0x846D: Array.from(P(0x846D, [1, 1])), 0x846E: Array.from(P(0x846E, [1, 1])),
		};
		if (this.extAniso) this.lim[0x84FF] = P(0x84FF, 1);
		const ext = (opts.extensions || GLES2_EXTENSIONS).slice();
		if (!opts.extensions && this.extAniso) ext.push('GL_EXT_texture_filter_anisotropic');
		if (opts.extraExtensions) ext.push(...opts.extraExtensions);
		this.text = { 0x1F00: 'Rovio port', 0x1F01: 'WebGL GLES2', 0x1F02: this.version >= 3 ? 'OpenGL ES 3.0 (WebGL 2)' : 'OpenGL ES 2.0 (WebGL 2)', 0x8B8C: this.version >= 3 ? 'OpenGL ES GLSL ES 3.00' : 'OpenGL ES GLSL ES 1.00', 0x1F03: ext.join(' ') };

		// object names: the guest's integers -> records holding the WebGL objects
		this.names = { tex: new Map(), buf: new Map(), fb: new Map(), rb: new Map(), vao: new Map() };
		this.next = { tex: 1, buf: 1, fb: 1, rb: 1, vao: 1 };
		this.objs = new Map(); this.nextObj = 1; // shaders + programs (one name space, as in GL)
		// bindings
		this.active = 0;
		this.tb = { [TEXTURE_2D]: new Array(this.nUnits).fill(null), [TEXTURE_CUBE_MAP]: new Array(this.nUnits).fill(null) };
		this.tb2d = this.tb[TEXTURE_2D]; this.tbCube = this.tb[TEXTURE_CUBE_MAP];
		this.arrayBuf = 0; this.arrayRec = null; this.glArray = null; // glArray: what WebGL really has bound (bound lazily)
		this.defVao = new VAO(0, null, this.maxAttr); this.vao = this.defVao;
		this.fb = 0; this.fbRec = null; this.readFb = 0; this.readFbRec = null; this.rb = 0; this.rbRec = null;
		this.prog = null; this.ul = EMPTY; // ul: the current program's uniform locations by GLES int location
		this.caps = { 0x0BE2: 0, 0x0B44: 0, 0x0B71: 0, 0x0BD0: 1, 0x8037: 0, 0x809E: 0, 0x80A0: 0, 0x0C11: 0, 0x0B90: 0, 0x8C89: 0 };
		this.vp = new Int32Array([0, 0, canvas ? canvas.width : 0, canvas ? canvas.height : 0]);
		this.sc = new Int32Array(this.vp);
		this.unpackAlign = 4; this.packAlign = 4;
		this.err = 0;
		this.strings = new Map();
		this.warned = new Set();
		this.stats = { draws: 0, tris: 0, uploads: 0, bytes: 0, streamed: 0 };
		// streaming buffers and scratch space (reused: the draw path allocates nothing)
		this.streamV = gl.createBuffer(); this.streamI = gl.createBuffer(); this.cb = [];
		this.dummy = gl.createBuffer();
		gl.bindBuffer(ARRAY_BUFFER, this.dummy); gl.bufferData(ARRAY_BUFFER, 64, STATIC_DRAW); gl.bindBuffer(ARRAY_BUFFER, null);
		this.rs = new Float64Array(32); this.re = new Float64Array(32); this.rst = new Int32Array(32);
		this.gvb = new Float64Array(16);
		this.sF = new Float32Array(1024); this.sB = new Uint8Array(4096); this.sI8 = new Uint8Array(256); this.sI16 = new Uint16Array(1024); this.sI32 = new Uint32Array(256);
		this.imin = 0; this.imax = 0;
		this.tf = { ifmt: 0, fmt: 0, type: 0, bpp: 0, es: 1, swz: false };
		this.enc = new TextEncoder(); this.dec = new TextDecoder();
	}

	setErr(e) { if (!this.err) this.err = e; }
	warn(key, msg) { if (this.warned.has(key)) return; this.warned.add(key); this.e.log('GLES2: ' + msg); }
	takeError() {
		let e = this.err; this.err = 0;
		if (this.opts.realErrors) { const r = this.gl.getError(); if (!e) e = r; }
		return e;
	}

	// ---------------------------------------------------------------- registration
	install() {
		const g = this, gl = this.gl, e = this.e, M = this.M;
		const b8 = (v) => !!(v & 255);
		const T = {
			// ---- errors, strings, queries
			glGetError: (a) => a.ret(g.takeError()),
			glGetString: (a) => a.ret(g.string(a.u(0))),
			glGetIntegerv: (a) => g.getv(a.u(0), a.u(1), 0),
			glGetFloatv: (a) => g.getv(a.u(0), a.u(1), 1),
			glGetBooleanv: (a) => g.getv(a.u(0), a.u(1), 2),
			glIsEnabled: (a) => { const v = g.caps[a.u(0)]; if (v === undefined) { g.setErr(INVALID_ENUM); a.ret(0); } else a.ret(v); },
			glEnable: (a) => g.cap(a.u(0), 1),
			glDisable: (a) => g.cap(a.u(0), 0),
			glHint: (a) => { const t = a.u(0); if (t === 0x8192 || t === 0x8B8B) gl.hint(t, a.u(1)); else g.setErr(INVALID_ENUM); },
			glFlush: () => gl.flush(),
			glFinish: () => gl.flush(),
			glPixelStorei: (a) => g.pixelStore(a.u(0), a.i(1)),
			glGetShaderPrecisionFormat: (a) => {
				const f = gl.getShaderPrecisionFormat(a.u(0), a.u(1));
				if (!f) { g.setErr(INVALID_ENUM); return; }
				const r = a.u(2), p = a.u(3);
				if (r) { e.wr32(r, f.rangeMin); e.wr32(r + 4, f.rangeMax); }
				if (p) e.wr32(p, f.precision);
			},
			glReleaseShaderCompiler: () => {},
			glShaderBinary: () => g.setErr(INVALID_ENUM),

			// ---- fixed-function state (straight through)
			glViewport: (a) => { const v = g.vp; v[0] = a.i(0); v[1] = a.i(1); v[2] = a.i(2); v[3] = a.i(3); gl.viewport(v[0], v[1], v[2], v[3]); },
			glScissor: (a) => { const v = g.sc; v[0] = a.i(0); v[1] = a.i(1); v[2] = a.i(2); v[3] = a.i(3); gl.scissor(v[0], v[1], v[2], v[3]); },
			glClear: (a) => gl.clear(a.u(0)),
			glClearColor: (a) => gl.clearColor(a.f(0), a.f(1), a.f(2), a.f(3)),
			glClearDepthf: (a) => gl.clearDepth(a.f(0)),
			glClearStencil: (a) => gl.clearStencil(a.i(0)),
			glColorMask: (a) => gl.colorMask(b8(a.u(0)), b8(a.u(1)), b8(a.u(2)), b8(a.u(3))),
			glDepthMask: (a) => gl.depthMask(b8(a.u(0))),
			glDepthFunc: (a) => gl.depthFunc(a.u(0)),
			glDepthRangef: (a) => gl.depthRange(a.f(0), a.f(1)),
			glCullFace: (a) => gl.cullFace(a.u(0)),
			glFrontFace: (a) => gl.frontFace(a.u(0)),
			glLineWidth: (a) => gl.lineWidth(a.f(0)),
			glPolygonOffset: (a) => gl.polygonOffset(a.f(0), a.f(1)),
			glSampleCoverage: (a) => gl.sampleCoverage(a.f(0), b8(a.u(1))),
			glBlendFunc: (a) => gl.blendFunc(a.u(0), a.u(1)),
			glBlendFuncSeparate: (a) => gl.blendFuncSeparate(a.u(0), a.u(1), a.u(2), a.u(3)),
			glBlendEquation: (a) => gl.blendEquation(a.u(0)),
			glBlendEquationSeparate: (a) => gl.blendEquationSeparate(a.u(0), a.u(1)),
			glBlendColor: (a) => gl.blendColor(a.f(0), a.f(1), a.f(2), a.f(3)),
			glStencilFunc: (a) => gl.stencilFunc(a.u(0), a.i(1), a.u(2)),
			glStencilFuncSeparate: (a) => gl.stencilFuncSeparate(a.u(0), a.u(1), a.i(2), a.u(3)),
			glStencilMask: (a) => gl.stencilMask(a.u(0)),
			glStencilMaskSeparate: (a) => gl.stencilMaskSeparate(a.u(0), a.u(1)),
			glStencilOp: (a) => gl.stencilOp(a.u(0), a.u(1), a.u(2)),
			glStencilOpSeparate: (a) => gl.stencilOpSeparate(a.u(0), a.u(1), a.u(2), a.u(3)),

			// ---- textures
			glActiveTexture: (a) => {
				const i = a.u(0) - TEXTURE0;
				if (i < 0 || i >= g.nUnits) { g.setErr(INVALID_ENUM); return; }
				if (i !== g.active) { g.active = i; gl.activeTexture(TEXTURE0 + i); }
			},
			glGenTextures: (a) => g.gen('tex', a.i(0), a.u(1), (id) => g.newTex(id)),
			glDeleteTextures: (a) => g.del('tex', a.i(0), a.u(1)),
			glIsTexture: (a) => { const r = g.names.tex.get(a.u(0)); a.ret(r && r.target ? 1 : 0); },
			glBindTexture: (a) => g.bindTexture(a.u(0), a.u(1)),
			glTexParameteri: (a) => g.texParam(a.u(0), a.u(1), a.i(2), false),
			glTexParameterf: (a) => g.texParam(a.u(0), a.u(1), a.f(2), true),
			glTexParameteriv: (a) => g.texParam(a.u(0), a.u(1), M.HEAP32[a.u(2) >>> 2], false),
			glTexParameterfv: (a) => g.texParam(a.u(0), a.u(1), M.HEAPF32[a.u(2) >>> 2], true),
			glGetTexParameteriv: (a) => g.putVal(a.u(2), gl.getTexParameter(a.u(0), a.u(1)), 0),
			glGetTexParameterfv: (a) => g.putVal(a.u(2), gl.getTexParameter(a.u(0), a.u(1)), 1),
			glTexImage2D: (a) => g.texImage(a.u(0), a.i(1), a.u(2), a.i(3), a.i(4), a.u(6), a.u(7), a.u(8)),
			glTexSubImage2D: (a) => g.texSubImage(a.u(0), a.i(1), a.i(2), a.i(3), a.i(4), a.i(5), a.u(6), a.u(7), a.u(8)),
			glCompressedTexImage2D: (a) => g.compressedTexImage(a.u(0), a.i(1), a.u(2), a.i(3), a.i(4), a.i(6), a.u(7)),
			glCompressedTexSubImage2D: (a) => g.compressedTexSubImage(a.u(0), a.i(1), a.i(2), a.i(3), a.i(4), a.i(5), a.u(6), a.i(7), a.u(8)),
			glCopyTexImage2D: (a) => g.copyTexImage(a.u(0), a.i(1), a.u(2), a.i(3), a.i(4), a.i(5), a.i(6)),
			glCopyTexSubImage2D: (a) => gl.copyTexSubImage2D(a.u(0), a.i(1), a.i(2), a.i(3), a.i(4), a.i(5), a.i(6), a.i(7)),
			glGenerateMipmap: (a) => gl.generateMipmap(a.u(0)),
			glReadPixels: (a) => g.readPixels(a.i(0), a.i(1), a.i(2), a.i(3), a.u(4), a.u(5), a.u(6)),

			// ---- buffers
			glGenBuffers: (a) => g.gen('buf', a.i(0), a.u(1), (id) => g.newBuf(id)),
			glDeleteBuffers: (a) => g.del('buf', a.i(0), a.u(1)),
			glIsBuffer: (a) => { const r = g.names.buf.get(a.u(0)); a.ret(r && r.kind ? 1 : 0); },
			glBindBuffer: (a) => g.bindBuffer(a.u(0), a.u(1)),
			glBufferData: (a) => g.bufferData(a.u(0), a.u(1), a.u(2), a.u(3)),
			glBufferSubData: (a) => g.bufferSubData(a.u(0), a.u(1), a.u(2), a.u(3)),
			glGetBufferParameteriv: (a) => {
				const r = g.bufFor(a.u(0)), pn = a.u(1), p = a.u(2);
				if (!r) { g.setErr(INVALID_OPERATION); return; }
				if (p) e.wr32(p, pn === 0x8764 ? r.size : pn === 0x8765 ? r.usage : 0);
			},

			// ---- vertex attributes
			glVertexAttribPointer: (a) => g.attribPointer(a.u(0), a.i(1), a.u(2), b8(a.u(3)), a.i(4), a.u(5)),
			glEnableVertexAttribArray: (a) => g.attribArray(a.u(0), true),
			glDisableVertexAttribArray: (a) => g.attribArray(a.u(0), false),
			glVertexAttrib1f: (a) => gl.vertexAttrib1f(a.u(0), a.f(1)),
			glVertexAttrib2f: (a) => gl.vertexAttrib2f(a.u(0), a.f(1), a.f(2)),
			glVertexAttrib3f: (a) => gl.vertexAttrib3f(a.u(0), a.f(1), a.f(2), a.f(3)),
			glVertexAttrib4f: (a) => gl.vertexAttrib4f(a.u(0), a.f(1), a.f(2), a.f(3), a.f(4)),
			glVertexAttrib1fv: (a) => { const p = a.u(1); gl.vertexAttrib1f(a.u(0), g.fl(p)); },
			glVertexAttrib2fv: (a) => { const p = a.u(1); gl.vertexAttrib2f(a.u(0), g.fl(p), g.fl(p + 4)); },
			glVertexAttrib3fv: (a) => { const p = a.u(1); gl.vertexAttrib3f(a.u(0), g.fl(p), g.fl(p + 4), g.fl(p + 8)); },
			glVertexAttrib4fv: (a) => { const p = a.u(1); gl.vertexAttrib4f(a.u(0), g.fl(p), g.fl(p + 4), g.fl(p + 8), g.fl(p + 12)); },
			glGetVertexAttribiv: (a) => g.getAttrib(a.u(0), a.u(1), a.u(2), 0),
			glGetVertexAttribfv: (a) => g.getAttrib(a.u(0), a.u(1), a.u(2), 1),
			glGetVertexAttribPointerv: (a) => { const at = g.vao.a[a.u(0)], p = a.u(2); if (!at) { g.setErr(INVALID_VALUE); return; } if (p) e.wr32(p, at.ptr); },

			// ---- drawing
			glDrawArrays: (a) => g.drawArrays(a.u(0), a.i(1), a.i(2)),
			glDrawElements: (a) => g.drawElements(a.u(0), a.i(1), a.u(2), a.u(3)),

			// ---- framebuffers
			glGenFramebuffers: (a) => g.gen('fb', a.i(0), a.u(1), (id) => g.newFb(id)),
			glDeleteFramebuffers: (a) => g.del('fb', a.i(0), a.u(1)),
			glIsFramebuffer: (a) => { const r = g.names.fb.get(a.u(0)); a.ret(r && r.bound ? 1 : 0); },
			glBindFramebuffer: (a) => g.bindFramebuffer(a.u(0), a.u(1)),
			glGenRenderbuffers: (a) => g.gen('rb', a.i(0), a.u(1), (id) => g.newRb(id)),
			glDeleteRenderbuffers: (a) => g.del('rb', a.i(0), a.u(1)),
			glIsRenderbuffer: (a) => { const r = g.names.rb.get(a.u(0)); a.ret(r && r.bound ? 1 : 0); },
			glBindRenderbuffer: (a) => g.bindRenderbuffer(a.u(1)),
			glRenderbufferStorage: (a) => g.renderbufferStorage(a.u(1), a.i(2), a.i(3)),
			glFramebufferTexture2D: (a) => g.attach(a.u(0), a.u(1), true, a.u(3), a.u(2), a.i(4)),
			glFramebufferRenderbuffer: (a) => g.attach(a.u(0), a.u(1), false, a.u(3), 0, 0),
			glCheckFramebufferStatus: (a) => a.ret(g.checkFramebuffer(a.u(0))),
			glGetFramebufferAttachmentParameteriv: (a) => g.getAttachment(a.u(0), a.u(1), a.u(2), a.u(3)),
			glGetRenderbufferParameteriv: (a) => {
				const r = g.rbRec, pn = a.u(1), p = a.u(2);
				if (!r) { g.setErr(INVALID_OPERATION); return; }
				if (pn === 0x8D42) e.wr32(p, r.w); else if (pn === 0x8D43) e.wr32(p, r.h); else if (pn === 0x8D44) e.wr32(p, r.ifmt);
				else g.putVal(p, gl.getRenderbufferParameter(RENDERBUFFER, pn), 0);
			},
			glDiscardFramebufferEXT: (a) => g.discard(a.u(0), a.i(1), a.u(2)),

			// ---- shaders and programs
			glCreateShader: (a) => a.ret(g.createShader(a.u(0))),
			glShaderSource: (a) => g.shaderSource(a.u(0), a.i(1), a.u(2), a.u(3)),
			glCompileShader: (a) => g.compileShader(a.u(0)),
			glGetShaderiv: (a) => g.getShaderiv(a.u(0), a.u(1), a.u(2)),
			glGetShaderInfoLog: (a) => { const s = g.shader(a.u(0)); if (s) g.writeStr(a.u(3), a.i(1), s.log, a.u(2)); },
			glGetShaderSource: (a) => { const s = g.shader(a.u(0)); if (s) g.writeStr(a.u(3), a.i(1), s.src, a.u(2)); },
			glDeleteShader: (a) => g.deleteShader(a.u(0)),
			glIsShader: (a) => { const o = g.objs.get(a.u(0)); a.ret(o && !o.isProg ? 1 : 0); },
			glCreateProgram: (a) => a.ret(g.createProgram()),
			glAttachShader: (a) => g.attachShader(a.u(0), a.u(1)),
			glDetachShader: (a) => g.detachShader(a.u(0), a.u(1)),
			glLinkProgram: (a) => g.linkProgram(a.u(0)),
			glValidateProgram: (a) => { const p = g.program(a.u(0)); if (p) gl.validateProgram(p.p); },
			glUseProgram: (a) => g.useProgram(a.u(0)),
			glDeleteProgram: (a) => g.deleteProgram(a.u(0)),
			glIsProgram: (a) => { const o = g.objs.get(a.u(0)); a.ret(o && o.isProg ? 1 : 0); },
			glGetProgramiv: (a) => g.getProgramiv(a.u(0), a.u(1), a.u(2)),
			glGetProgramInfoLog: (a) => { const p = g.program(a.u(0)); if (p) g.writeStr(a.u(3), a.i(1), p.log, a.u(2)); },
			glGetAttachedShaders: (a) => {
				const p = g.program(a.u(0)); if (!p) return;
				const max = a.i(1), cp = a.u(2), sp = a.u(3);
				let n = 0;
				for (const s of p.shaders) { if (n >= max) break; e.wr32(sp + 4 * n, s.id); n++; }
				if (cp) e.wr32(cp, n);
			},
			glBindAttribLocation: (a) => { const p = g.program(a.u(0)); if (p) p.binds.set(e.str(a.u(2)), a.u(1)); },
			glGetAttribLocation: (a) => a.ret(g.attribLocation(a.u(0), a.u(1))),
			glGetUniformLocation: (a) => a.ret(g.uniformLocation(a.u(0), a.u(1))),
			glGetActiveUniform: (a) => g.getActive(false, a.u(0), a.u(1), a.i(2), a.u(3), a.u(4), a.u(5), a.u(6)),
			glGetActiveAttrib: (a) => g.getActive(true, a.u(0), a.u(1), a.i(2), a.u(3), a.u(4), a.u(5), a.u(6)),
			glGetUniformfv: (a) => g.getUniform(a.u(0), a.i(1), a.u(2), 1),
			glGetUniformiv: (a) => g.getUniform(a.u(0), a.i(1), a.u(2), 0),

			// ---- uniforms (hot: no allocation; vectors read straight out of the guest heap)
			glUniform1f: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform1f(L, a.f(1)); },
			glUniform2f: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform2f(L, a.f(1), a.f(2)); },
			glUniform3f: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform3f(L, a.f(1), a.f(2), a.f(3)); },
			glUniform4f: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform4f(L, a.f(1), a.f(2), a.f(3), a.f(4)); },
			glUniform1i: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform1i(L, a.i(1)); },
			glUniform2i: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform2i(L, a.i(1), a.i(2)); },
			glUniform3i: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform3i(L, a.i(1), a.i(2), a.i(3)); },
			glUniform4i: (a) => { const L = g.ul[a.i(0)]; if (L) gl.uniform4i(L, a.i(1), a.i(2), a.i(3), a.i(4)); },
			glUniform1fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1), p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform1fv(L, g.copyF(p, n)); else gl.uniform1fv(L, M.HEAPF32, p >>> 2, n); } },
			glUniform2fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 2, p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform2fv(L, g.copyF(p, n)); else gl.uniform2fv(L, M.HEAPF32, p >>> 2, n); } },
			glUniform3fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 3, p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform3fv(L, g.copyF(p, n)); else gl.uniform3fv(L, M.HEAPF32, p >>> 2, n); } },
			glUniform4fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 4, p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform4fv(L, g.copyF(p, n)); else gl.uniform4fv(L, M.HEAPF32, p >>> 2, n); } },
			glUniform1iv: (a) => { const L = g.ul[a.i(0)], n = a.i(1), p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform1iv(L, g.copyI(p, n)); else gl.uniform1iv(L, M.HEAP32, p >>> 2, n); } },
			glUniform2iv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 2, p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform2iv(L, g.copyI(p, n)); else gl.uniform2iv(L, M.HEAP32, p >>> 2, n); } },
			glUniform3iv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 3, p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform3iv(L, g.copyI(p, n)); else gl.uniform3iv(L, M.HEAP32, p >>> 2, n); } },
			glUniform4iv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 4, p = a.u(2); if (L && n > 0) { if (p & 3) gl.uniform4iv(L, g.copyI(p, n)); else gl.uniform4iv(L, M.HEAP32, p >>> 2, n); } },
			glUniformMatrix2fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 4, t = b8(a.u(2)), p = a.u(3); if (L && n > 0) { if (p & 3) gl.uniformMatrix2fv(L, t, g.copyF(p, n)); else gl.uniformMatrix2fv(L, t, M.HEAPF32, p >>> 2, n); } },
			glUniformMatrix3fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 9, t = b8(a.u(2)), p = a.u(3); if (L && n > 0) { if (p & 3) gl.uniformMatrix3fv(L, t, g.copyF(p, n)); else gl.uniformMatrix3fv(L, t, M.HEAPF32, p >>> 2, n); } },
			glUniformMatrix4fv: (a) => { const L = g.ul[a.i(0)], n = a.i(1) * 16, t = b8(a.u(2)), p = a.u(3); if (L && n > 0) { if (p & 3) gl.uniformMatrix4fv(L, t, g.copyF(p, n)); else gl.uniformMatrix4fv(L, t, M.HEAPF32, p >>> 2, n); } },

			// ---- OES_vertex_array_object (also GLES3's names)
			glGenVertexArraysOES: (a) => g.gen('vao', a.i(0), a.u(1), (id) => new VAO(id, gl.createVertexArray(), g.maxAttr)),
			glDeleteVertexArraysOES: (a) => g.del('vao', a.i(0), a.u(1)),
			glBindVertexArrayOES: (a) => g.bindVertexArray(a.u(0)),
			glIsVertexArrayOES: (a) => { const r = g.names.vao.get(a.u(0)); a.ret(r && r.bound ? 1 : 0); },
		};
		T.glGenVertexArrays = T.glGenVertexArraysOES; T.glDeleteVertexArrays = T.glDeleteVertexArraysOES;
		T.glBindVertexArray = T.glBindVertexArrayOES; T.glIsVertexArray = T.glIsVertexArrayOES;
		T.glInvalidateFramebuffer = T.glDiscardFramebufferEXT;
		for (const [k, fn] of Object.entries(T)) e.register(k, fn);
		this.T = T;
	}

	// ---------------------------------------------------------------- small helpers
	fl(p) { return (p & 3) ? new DataView(this.M.HEAPU8.buffer).getFloat32(p, true) : this.M.HEAPF32[p >>> 2]; }
	copyF(p, n) { return new Float32Array(this.M.HEAPU8.slice(p, p + 4 * n).buffer); }
	copyI(p, n) { return new Int32Array(this.M.HEAPU8.slice(p, p + 4 * n).buffer); }
	writeStr(dst, bufSize, s, lenP) {
		const b = this.enc.encode(s || '');
		const n = bufSize > 0 ? Math.min(b.length, bufSize - 1) : 0;
		if (dst && bufSize > 0) { this.M.HEAPU8.set(b.subarray(0, n), dst); this.M.HEAPU8[dst + n] = 0; }
		if (lenP) this.e.wr32(lenP, n);
	}
	string(n) {
		const s = this.text[n];
		if (s === undefined) { this.setErr(INVALID_ENUM); return 0; }
		let p = this.strings.get(n);
		if (!p) { p = this.e.cstr(s); this.strings.set(n, p); }
		return p;
	}
	cap(c, on) {
		const v = this.caps[c];
		if (v === undefined) { this.setErr(INVALID_ENUM); this.warn('cap' + c, `glEnable/glDisable(0x${c.toString(16)}) is not a GLES2 capability; ignored`); return; }
		if (v === on) return;
		this.caps[c] = on;
		if (on) this.gl.enable(c); else this.gl.disable(c);
	}
	pixelStore(pn, v) {
		if (pn === UNPACK_ALIGNMENT) this.unpackAlign = v;
		else if (pn === PACK_ALIGNMENT) this.packAlign = v;
		else if (this.version < 3) { this.setErr(INVALID_ENUM); return; }
		this.gl.pixelStorei(pn, v);
	}

	// glGet*: values go through gvb (doubles), then out as GLint / GLfloat / GLboolean
	getv(n, p, kind) {
		const c = this.gvals(n);
		if (c < 0) { this.setErr(INVALID_ENUM); this.warn('get' + n, `glGet(0x${n.toString(16)}) is not known; nothing written`); return; }
		this.putN(p, c, kind);
	}
	putN(p, c, kind) {
		if (!p) return;
		const o = this.gvb, M = this.M;
		for (let i = 0; i < c; i++) {
			const v = o[i];
			if (kind === 0) M.HEAP32[(p >>> 2) + i] = Math.round(v);
			else if (kind === 1) M.HEAPF32[(p >>> 2) + i] = v;
			else M.HEAPU8[p + i] = v ? 1 : 0;
		}
	}
	putVal(p, v, kind) {
		const o = this.gvb;
		let c;
		if (v === null || v === undefined) c = 0;
		else if (typeof v === 'number' || typeof v === 'boolean') { o[0] = +v; c = 1; }
		else if (v.length !== undefined) { c = Math.min(v.length, 16); for (let i = 0; i < c; i++) o[i] = +v[i]; }
		else { o[0] = 0; c = 1; } // a WebGL object
		this.putN(p, c, kind);
	}
	gvals(n) {
		const o = this.gvb;
		const L = this.lim[n];
		if (L !== undefined) {
			if (typeof L === 'number') { o[0] = L; return 1; }
			for (let i = 0; i < L.length; i++) o[i] = L[i];
			return L.length;
		}
		switch (n) {
		case 0x8894: o[0] = this.arrayBuf; return 1; // ARRAY_BUFFER_BINDING
		case 0x8895: o[0] = this.vao.elem; return 1; // ELEMENT_ARRAY_BUFFER_BINDING
		case 0x8069: { const r = this.tb2d[this.active]; o[0] = r ? r.id : 0; return 1; }
		case 0x8514: { const r = this.tbCube[this.active]; o[0] = r ? r.id : 0; return 1; }
		case 0x84E0: o[0] = TEXTURE0 + this.active; return 1;
		case 0x8B8D: o[0] = this.prog ? this.prog.id : 0; return 1; // CURRENT_PROGRAM
		case 0x8CA6: o[0] = this.fb; return 1; // FRAMEBUFFER_BINDING
		case 0x8CAA: o[0] = this.readFb; return 1;
		case 0x8CA7: o[0] = this.rb; return 1;
		case 0x85B5: o[0] = this.vao.id; return 1; // VERTEX_ARRAY_BINDING_OES
		case 0x0BA2: for (let i = 0; i < 4; i++) o[i] = this.vp[i]; return 4;
		case 0x0C10: for (let i = 0; i < 4; i++) o[i] = this.sc[i]; return 4;
		case 0x86A2: o[0] = 1; return 1; // NUM_COMPRESSED_TEXTURE_FORMATS
		case 0x86A3: o[0] = ETC1; return 1;
		case 0x8DF9: o[0] = 0; return 1; // NUM_SHADER_BINARY_FORMATS
		case 0x8DF8: return 0;
		case 0x8DFA: o[0] = 1; return 1; // SHADER_COMPILER
		case 0x8B9A: o[0] = UNSIGNED_BYTE; return 1; // IMPLEMENTATION_COLOR_READ_TYPE
		case 0x8B9B: o[0] = RGBA; return 1;
		case UNPACK_ALIGNMENT: o[0] = this.unpackAlign; return 1;
		case PACK_ALIGNMENT: o[0] = this.packAlign; return 1;
		case 0x821B: case 0x821C: if (this.version < 3) return -1; o[0] = n === 0x821B ? 3 : 0; return 1; // MAJOR/MINOR_VERSION
		}
		const c = this.caps[n];
		if (c !== undefined) { o[0] = c; return 1; }
		let v;
		try { v = this.gl.getParameter(n); } catch { v = null; }
		if (v === null || v === undefined) return -1;
		if (typeof v === 'number' || typeof v === 'boolean') { o[0] = +v; return 1; }
		if (v.length !== undefined) { const k = Math.min(v.length, 16); for (let i = 0; i < k; i++) o[i] = +v[i]; return k; }
		o[0] = 0; return 1;
	}

	// ---------------------------------------------------------------- names
	gen(kind, n, p, make) {
		const m = this.names[kind];
		let id = this.next[kind];
		for (let i = 0; i < n; i++) {
			while (m.has(id)) id++;
			m.set(id, make(id));
			this.e.wr32(p + 4 * i, id);
			id++;
		}
		this.next[kind] = id; // names only go up: a stale name never aliases a new object
	}
	del(kind, n, p) {
		const m = this.names[kind], gl = this.gl;
		for (let i = 0; i < n; i++) {
			const id = this.e.rd32(p + 4 * i), r = m.get(id);
			if (!r) continue;
			m.delete(id);
			if (kind === 'tex') {
				for (const t in this.tb) { const arr = this.tb[t]; for (let u = 0; u < arr.length; u++) if (arr[u] === r) arr[u] = null; }
				this.forgetAttachment(true, id);
				gl.deleteTexture(r.obj);
			} else if (kind === 'buf') {
				if (this.arrayRec === r) { this.arrayBuf = 0; this.arrayRec = null; }
				if (this.glArray === r.obj) this.glArray = null;
				const v = this.vao;
				if (v.elemRec === r) { v.elem = 0; v.elemRec = null; }
				if (v.glElem === r.obj) v.glElem = null;
				for (let k = 0; k < v.a.length; k++) if (v.a[k].buf === id) { v.a[k].buf = 0; v.a[k].glHasBuf = false; this.attrMask(v, k); }
				gl.deleteBuffer(r.obj);
			} else if (kind === 'fb') {
				if (this.fbRec === r) { this.fb = 0; this.fbRec = null; }
				if (this.readFbRec === r) { this.readFb = 0; this.readFbRec = null; }
				gl.deleteFramebuffer(r.obj);
			} else if (kind === 'rb') {
				if (this.rbRec === r) { this.rb = 0; this.rbRec = null; }
				this.forgetAttachment(false, id);
				gl.deleteRenderbuffer(r.obj);
			} else if (kind === 'vao') {
				if (this.vao === r) { this.vao = this.defVao; gl.bindVertexArray(null); }
				gl.deleteVertexArray(r.obj);
			}
		}
	}
	newTex(id) { return { id, obj: this.gl.createTexture(), target: 0, ifmt: 0, w: 0, h: 0, etc: 0 }; }
	newBuf(id) { return { id, obj: this.gl.createBuffer(), kind: 0, size: 0, usage: STATIC_DRAW, shadow: null }; }
	newFb(id) { return { id, obj: this.gl.createFramebuffer(), att: new Map(), bound: false }; }
	newRb(id) { return { id, obj: this.gl.createRenderbuffer(), ifmt: 0, real: 0, w: 0, h: 0, bound: false, forcePacked: false }; }

	// ---------------------------------------------------------------- buffers
	// WebGL binds the guest's buffers lazily: glArray / vao.glElem say what WebGL really has bound
	// (the draw path binds its stream buffers in between).
	ensureArray() { const w = this.arrayRec ? this.arrayRec.obj : null; if (this.glArray !== w) { this.gl.bindBuffer(ARRAY_BUFFER, w); this.glArray = w; } }
	ensureElem() { const v = this.vao, w = v.elemRec ? v.elemRec.obj : null; if (v.glElem !== w) { this.gl.bindBuffer(ELEMENT_ARRAY_BUFFER, w); v.glElem = w; } }
	bufFor(t) { return t === ARRAY_BUFFER ? this.arrayRec : t === ELEMENT_ARRAY_BUFFER ? this.vao.elemRec : (this.other && this.other[t]) || null; }
	bindBuffer(t, id) {
		let r = null;
		if (id) {
			r = this.names.buf.get(id);
			if (!r) { r = this.newBuf(id); this.names.buf.set(id, r); }
			this.kindCheck(r, t === ELEMENT_ARRAY_BUFFER ? 2 : 1);
		}
		if (t === ARRAY_BUFFER) { this.arrayBuf = id; this.arrayRec = r; } else if (t === ELEMENT_ARRAY_BUFFER) { this.vao.elem = id; this.vao.elemRec = r; } else {
			(this.other ||= {})[t] = r;
			this.gl.bindBuffer(t, r ? r.obj : null);
		}
	}
	// WebGL: a buffer that held indices can never hold anything else (and the other way round).
	kindCheck(r, kind) {
		if (r.kind === kind) return;
		if (r.kind) {
			this.warn('retarget', 'a buffer moved between ARRAY_BUFFER and ELEMENT_ARRAY_BUFFER (WebGL forbids it); it is copied into a new WebGL buffer');
			const gl = this.gl;
			let data = r.shadow;
			if (!data && r.size) { data = new Uint8Array(r.size); gl.bindBuffer(COPY_READ_BUFFER, r.obj); gl.getBufferSubData(COPY_READ_BUFFER, 0, data); gl.bindBuffer(COPY_READ_BUFFER, null); }
			r.obj = gl.createBuffer(); // the old one stays alive: attribute pointers may still use it
			if (data) {
				if (kind === 2) { gl.bindBuffer(ELEMENT_ARRAY_BUFFER, r.obj); this.vao.glElem = r.obj; gl.bufferData(ELEMENT_ARRAY_BUFFER, data, r.usage); r.shadow = data; } else { gl.bindBuffer(ARRAY_BUFFER, r.obj); this.glArray = r.obj; gl.bufferData(ARRAY_BUFFER, data, r.usage); r.shadow = null; }
			}
		}
		r.kind = kind;
	}
	bufferData(t, size, p, usage) {
		const r = this.bufFor(t);
		if (!r) { this.setErr(INVALID_OPERATION); return; }
		if (t === ARRAY_BUFFER) this.ensureArray(); else if (t === ELEMENT_ARRAY_BUFFER) this.ensureElem();
		const gl = this.gl, H8 = this.M.HEAPU8;
		if (p && size > 0) gl.bufferData(t, H8, usage, p, size); else gl.bufferData(t, size, usage);
		r.size = size; r.usage = usage;
		this.stats.bytes += size;
		if (t === ELEMENT_ARRAY_BUFFER) { // a copy, so draws with client vertex arrays can find the index range
			if (!r.shadow || r.shadow.length !== size) r.shadow = new Uint8Array(size);
			if (p && size > 0) r.shadow.set(H8.subarray(p, p + size)); else r.shadow.fill(0);
		}
	}
	bufferSubData(t, off, size, p) {
		const r = this.bufFor(t);
		if (!r) { this.setErr(INVALID_OPERATION); return; }
		if (size <= 0) return;
		if (t === ARRAY_BUFFER) this.ensureArray(); else if (t === ELEMENT_ARRAY_BUFFER) this.ensureElem();
		const H8 = this.M.HEAPU8;
		this.gl.bufferSubData(t, off, H8, p, size);
		this.stats.bytes += size;
		if (r.shadow && off + size <= r.shadow.length) r.shadow.set(H8.subarray(p, p + size), off);
	}

	// ---------------------------------------------------------------- vertex attributes
	attrMask(v, i) {
		const at = v.a[i], bit = 1 << i;
		if (at.on) v.enabled |= bit; else v.enabled &= ~bit;
		if (at.on && !at.buf) v.client |= bit; else v.client &= ~bit;
		if (at.on && at.buf && at.type === FIXED) v.fixedBuf |= bit; else v.fixedBuf &= ~bit;
	}
	attribPointer(i, size, type, norm, stride, ptr) {
		const v = this.vao, at = v.a[i];
		if (!at) { this.setErr(INVALID_VALUE); return; }
		if (type === HALF_FLOAT_OES) type = HALF_FLOAT;
		at.size = size; at.type = type; at.norm = norm; at.stride = stride; at.ptr = ptr; at.buf = this.arrayBuf;
		if (at.buf) {
			if (type === FIXED) this.warn('fixedvbo', 'GL_FIXED vertex data in a buffer object is not supported');
			else {
				const ts = typeSize(type);
				if ((ptr % ts) || (stride % ts)) this.warn('vboalign', `vertex attribute ${i}: offset ${ptr} / stride ${stride} not a multiple of the type size (WebGL refuses it)`);
				this.ensureArray();
				this.gl.vertexAttribPointer(i, size, type, norm, stride, ptr);
				at.glHasBuf = true;
			}
		}
		this.attrMask(v, i);
	}
	attribArray(i, on) {
		const v = this.vao, at = v.a[i];
		if (!at) { this.setErr(INVALID_VALUE); return; }
		if (at.on === on) return;
		at.on = on;
		if (on) this.gl.enableVertexAttribArray(i); else this.gl.disableVertexAttribArray(i);
		this.attrMask(v, i);
	}
	getAttrib(i, pn, p, kind) {
		const at = this.vao.a[i];
		if (!at) { this.setErr(INVALID_VALUE); return; }
		const o = this.gvb;
		switch (pn) {
		case 0x8622: o[0] = at.on ? 1 : 0; break;
		case 0x8623: o[0] = at.size; break;
		case 0x8624: o[0] = at.stride; break;
		case 0x8625: o[0] = at.type; break;
		case 0x886A: o[0] = at.norm ? 1 : 0; break;
		case 0x889F: o[0] = at.buf; break;
		case 0x8626: this.putVal(p, this.gl.getVertexAttrib(i, 0x8626), kind); return;
		default: this.setErr(INVALID_ENUM); return;
		}
		this.putN(p, 1, kind);
	}
	bindVertexArray(id) {
		const r = id ? this.names.vao.get(id) : this.defVao;
		if (!r) { this.setErr(INVALID_OPERATION); return; }
		if (r === this.vao) return;
		r.bound = true;
		this.vao = r;
		this.gl.bindVertexArray(r.obj);
	}

	// ---------------------------------------------------------------- drawing
	drawArrays(mode, first, count) {
		if (count <= 0) return;
		const pr = this.prog;
		if (!pr || !pr.linked) { this.setErr(INVALID_OPERATION); return; }
		this.stats.draws++;
		const v = this.vao;
		if (v.fixedBuf & pr.amask) return;
		if (v.client) {
			const base = this.streamClients(first, first + count - 1, true);
			this.gl.drawArrays(mode, first - base, count);
		} else this.gl.drawArrays(mode, first, count);
	}
	drawElements(mode, count, type, off) {
		if (count <= 0) return;
		const pr = this.prog;
		if (!pr || !pr.linked) { this.setErr(INVALID_OPERATION); return; }
		this.stats.draws++;
		const gl = this.gl, v = this.vao, eb = v.elemRec;
		if (v.fixedBuf & pr.amask) return;
		const isz = type === UNSIGNED_BYTE ? 1 : type === UNSIGNED_SHORT ? 2 : 4;
		if (!v.client) { // everything in buffer objects: straight through
			if (eb) { this.ensureElem(); gl.drawElements(mode, count, type, off); } else { this.streamIndices(off, count * isz); gl.drawElements(mode, count, type, 0); }
			return;
		}
		// client vertex arrays: the indices say which vertices to stream
		const src = eb ? eb.shadow : this.M.HEAPU8;
		if (!src) return;
		this.scanIndices(src, off, count, type);
		const mn = this.imin, mx = this.imax;
		if (mn > 0 && !(v.enabled & ~v.client & pr.amask)) { // stream only vertices mn..mx, with the indices shifted down
			const idx = this.rebaseIndices(src, off, count, type, mn);
			gl.bindBuffer(ELEMENT_ARRAY_BUFFER, this.streamI); v.glElem = this.streamI;
			gl.bufferData(ELEMENT_ARRAY_BUFFER, idx, STREAM_DRAW, 0, count);
			this.streamClients(mn, mx, true);
			gl.drawElements(mode, count, type, 0);
		} else {
			this.streamClients(0, mx, false);
			if (eb) { this.ensureElem(); gl.drawElements(mode, count, type, off); } else { this.streamIndices(off, count * isz); gl.drawElements(mode, count, type, 0); }
		}
	}
	streamIndices(p, n) {
		const gl = this.gl;
		gl.bindBuffer(ELEMENT_ARRAY_BUFFER, this.streamI); this.vao.glElem = this.streamI;
		gl.bufferData(ELEMENT_ARRAY_BUFFER, this.M.HEAPU8, STREAM_DRAW, p, n);
		this.stats.streamed += n;
	}
	scanIndices(src, so, count, type) {
		let mn = 0xFFFFFFFF, mx = 0;
		if (type === UNSIGNED_BYTE) {
			for (let i = so, e = so + count; i < e; i++) { const x = src[i]; if (x < mn) mn = x; if (x > mx) mx = x; }
		} else if (type === UNSIGNED_SHORT) {
			if (so & 1) for (let i = so, e = so + 2 * count; i < e; i += 2) { const x = src[i] | (src[i + 1] << 8); if (x < mn) mn = x; if (x > mx) mx = x; }
			else { const w = this.wide(src, 2); for (let i = so >>> 1, e = i + count; i < e; i++) { const x = w[i]; if (x < mn) mn = x; if (x > mx) mx = x; } }
		} else if (so & 3) {
			for (let i = so, e = so + 4 * count; i < e; i += 4) { const x = (src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24)) >>> 0; if (x < mn) mn = x; if (x > mx) mx = x; }
		} else { const w = this.wide(src, 4); for (let i = so >>> 2, e = i + count; i < e; i++) { const x = w[i]; if (x < mn) mn = x; if (x > mx) mx = x; } }
		if (count <= 0) mn = 0;
		this.imin = mn; this.imax = mx;
		if (type !== UNSIGNED_INT && mx === (type === UNSIGNED_BYTE ? 0xFF : 0xFFFF)) this.warn('restart', 'index 0xFF / 0xFFFF drawn: WebGL 2 always treats it as a primitive restart');
	}
	// 16/32-bit view of a byte array that starts at offset 0 of its buffer (the heap, or a shadow copy)
	wide(src, n) {
		if (src === this.M.HEAPU8) return n === 2 ? this.M.HEAPU16 : this.M.HEAPU32;
		if (src._w2 === undefined) { src._w2 = new Uint16Array(src.buffer, 0, src.byteLength >> 1); src._w4 = new Uint32Array(src.buffer, 0, src.byteLength >> 2); }
		return n === 2 ? src._w2 : src._w4;
	}
	rebaseIndices(src, so, count, type, mn) {
		if (type === UNSIGNED_BYTE) {
			if (this.sI8.length < count) this.sI8 = new Uint8Array(count * 2);
			const o = this.sI8; for (let i = 0; i < count; i++) o[i] = src[so + i] - mn;
			return o;
		}
		if (type === UNSIGNED_SHORT) {
			if (this.sI16.length < count) this.sI16 = new Uint16Array(count * 2);
			const o = this.sI16;
			if (so & 1) for (let i = 0; i < count; i++) o[i] = (src[so + 2 * i] | (src[so + 2 * i + 1] << 8)) - mn;
			else { const w = this.wide(src, 2), b = so >>> 1; for (let i = 0; i < count; i++) o[i] = w[b + i] - mn; }
			return o;
		}
		if (this.sI32.length < count) this.sI32 = new Uint32Array(count * 2);
		const o = this.sI32;
		if (so & 3) for (let i = 0; i < count; i++) { const k = so + 4 * i; o[i] = ((src[k] | (src[k + 1] << 8) | (src[k + 2] << 16) | (src[k + 3] << 24)) >>> 0) - mn; }
		else { const w = this.wide(src, 4), b = so >>> 2; for (let i = 0; i < count; i++) o[i] = w[b + i] - mn; }
		return o;
	}
	// Upload the client-side arrays the program reads, vertices minI..maxI. Vertex `base` lands at index 0
	// (base = minI when every attribute the program reads is client-side and rebase is allowed, else 0).
	streamClients(minI, maxI, rebase) {
		const gl = this.gl, v = this.vao, A = v.a, used = this.prog.amask;
		const idle = v.client & ~used;
		if (idle) { // enabled, unread, never given a buffer: WebGL would refuse the draw
			for (let i = 0, m = idle; m; i++, m >>>= 1) {
				if (!(m & 1) || A[i].glHasBuf) continue;
				gl.bindBuffer(ARRAY_BUFFER, this.dummy); this.glArray = this.dummy;
				gl.vertexAttribPointer(i, 4, FLOAT, false, 0, 0); A[i].glHasBuf = true;
			}
		}
		const cm = v.client & used;
		if (!cm) return 0;
		const base = rebase && !(v.enabled & ~v.client & used) ? minI : 0;
		const RS = this.rs, RE = this.re, ST = this.rst;
		let lo = Infinity, hi = 0, sum = 0, odd = 0;
		for (let i = 0, m = cm; m; i++, m >>>= 1) {
			if (!(m & 1)) continue;
			const at = A[i], ts = typeSize(at.type), es = ts * at.size, st = at.stride || es;
			const s = at.ptr + base * st, en = at.ptr + maxI * st + es;
			RS[i] = s; RE[i] = en; ST[i] = st;
			if (at.type === FIXED || (s % ts) || (st % ts)) { odd |= 1 << i; continue; }
			if (s < lo) lo = s;
			if (en > hi) hi = en;
			sum += en - s;
		}
		const H8 = this.M.HEAPU8, plain = cm & ~odd;
		if (plain) {
			if (hi - lo <= Math.max(sum * 2, 65536)) { // one upload covering all of them (interleaved / nearby arrays)
				const lo4 = lo - (lo % 4);
				gl.bindBuffer(ARRAY_BUFFER, this.streamV); this.glArray = this.streamV;
				gl.bufferData(ARRAY_BUFFER, H8, STREAM_DRAW, lo4, hi - lo4);
				this.stats.streamed += hi - lo4;
				for (let i = 0, m = plain; m; i++, m >>>= 1) {
					if (!(m & 1)) continue;
					const at = A[i];
					gl.vertexAttribPointer(i, at.size, at.type, at.norm, ST[i], RS[i] - lo4); at.glHasBuf = true;
				}
			} else {
				for (let i = 0, m = plain; m; i++, m >>>= 1) {
					if (!(m & 1)) continue;
					const at = A[i], b = this.convBuf(i);
					gl.bindBuffer(ARRAY_BUFFER, b); this.glArray = b;
					gl.bufferData(ARRAY_BUFFER, H8, STREAM_DRAW, RS[i], RE[i] - RS[i]);
					this.stats.streamed += RE[i] - RS[i];
					gl.vertexAttribPointer(i, at.size, at.type, at.norm, ST[i], 0); at.glHasBuf = true;
				}
			}
		}
		if (odd) for (let i = 0, m = odd; m; i++, m >>>= 1) if (m & 1) this.repack(i, A[i], RS[i], ST[i], maxI - base + 1);
		return base;
	}
	convBuf(i) { return this.cb[i] || (this.cb[i] = this.gl.createBuffer()); }
	// GL_FIXED (-> float) or misaligned client data (-> tightly packed copy)
	repack(i, at, s, st, n) {
		const gl = this.gl, H8 = this.M.HEAPU8, comps = at.size, b = this.convBuf(i);
		gl.bindBuffer(ARRAY_BUFFER, b); this.glArray = b;
		if (at.type === FIXED) {
			const len = n * comps;
			if (this.sF.length < len) this.sF = new Float32Array(len * 2);
			const out = this.sF, dv = new DataView(H8.buffer);
			for (let k = 0, o = 0; k < n; k++) { const p = s + k * st; for (let c = 0; c < comps; c++) out[o++] = dv.getInt32(p + 4 * c, true) / 65536; }
			gl.bufferData(ARRAY_BUFFER, out, STREAM_DRAW, 0, len);
			gl.vertexAttribPointer(i, comps, FLOAT, false, 0, 0);
		} else {
			const es = typeSize(at.type) * comps, len = n * es;
			if (this.sB.length < len) this.sB = new Uint8Array(len * 2);
			const out = this.sB;
			for (let k = 0, o = 0; k < n; k++) { const p = s + k * st; for (let c = 0; c < es; c++) out[o++] = H8[p + c]; }
			gl.bufferData(ARRAY_BUFFER, out, STREAM_DRAW, 0, len);
			gl.vertexAttribPointer(i, comps, at.type, at.norm, 0, 0);
		}
		at.glHasBuf = true;
	}

	// ---------------------------------------------------------------- textures
	bindTexture(target, id) {
		let arr = this.tb[target];
		if (!arr) {
			if (this.version < 3 || (target !== 0x806F && target !== 0x8C1A)) { this.setErr(INVALID_ENUM); return; }
			arr = this.tb[target] = new Array(this.nUnits).fill(null);
		}
		let r = null;
		if (id) {
			r = this.names.tex.get(id);
			if (!r) { r = this.newTex(id); this.names.tex.set(id, r); }
			if (r.target && r.target !== target) { this.setErr(INVALID_OPERATION); return; }
		}
		const u = this.active;
		if (arr[u] === r) return;
		if (r) r.target = target;
		arr[u] = r;
		this.gl.bindTexture(target, r ? r.obj : null);
	}
	curTex(target) {
		const arr = this.tb[target >= 0x8515 && target <= 0x851A ? TEXTURE_CUBE_MAP : target];
		return arr ? arr[this.active] : null;
	}
	texParam(target, pn, v, isFloat) {
		if (pn === 0x8191) return; // GL_GENERATE_MIPMAP is GLES1 only
		if (pn === 0x84FE) { if (this.extAniso) this.gl.texParameterf(target, pn, v); return; }
		if (isFloat) this.gl.texParameterf(target, pn, v); else this.gl.texParameteri(target, pn, v);
	}
	// GLES2 (format, type) -> WebGL 2 sized internal format, bytes per pixel, element size of the data
	texFmt(ifmt, fmt, type) {
		const f = this.tf;
		f.swz = false; f.fmt = fmt; f.type = type === HALF_FLOAT_OES ? HALF_FLOAT : type; f.es = 1;
		let sized = 0, bpp = 0;
		switch (f.type) {
		case UNSIGNED_BYTE:
			switch (fmt) {
			case RGBA: sized = 0x8058; bpp = 4; break;
			case RGB: sized = 0x8051; bpp = 3; break;
			case LUMINANCE: case ALPHA: sized = fmt; bpp = 1; break;
			case LUMINANCE_ALPHA: sized = fmt; bpp = 2; break;
			case BGRA: sized = 0x8058; bpp = 4; f.fmt = RGBA; f.swz = true; break;
			case RED: sized = 0x8229; bpp = 1; break;
			case RG: sized = 0x822B; bpp = 2; break;
			default: return null;
			}
			break;
		case US565: if (fmt !== RGB) return null; sized = RGB565; bpp = 2; f.es = 2; break;
		case US4444: if (fmt !== RGBA) return null; sized = 0x8056; bpp = 2; f.es = 2; break;
		case US5551: if (fmt !== RGBA) return null; sized = 0x8057; bpp = 2; f.es = 2; break;
		case FLOAT:
			f.es = 4;
			switch (fmt) {
			case RGBA: sized = 0x8814; bpp = 16; break;
			case RGB: sized = 0x8815; bpp = 12; break;
			case LUMINANCE: case ALPHA: sized = fmt; bpp = 4; break;
			case LUMINANCE_ALPHA: sized = fmt; bpp = 8; break;
			case RED: sized = 0x822E; bpp = 4; break;
			case RG: sized = 0x8230; bpp = 8; break;
			case DEPTH_COMPONENT: sized = 0x8CAC; bpp = 4; break;
			default: return null;
			}
			break;
		case HALF_FLOAT:
			f.es = 2;
			switch (fmt) {
			case RGBA: sized = 0x881A; bpp = 8; break;
			case RGB: sized = 0x881B; bpp = 6; break;
			case LUMINANCE: case ALPHA: sized = fmt; bpp = 2; break;
			case LUMINANCE_ALPHA: sized = fmt; bpp = 4; break;
			case RED: sized = 0x822D; bpp = 2; break;
			case RG: sized = 0x822F; bpp = 4; break;
			default: return null;
			}
			break;
		case UNSIGNED_SHORT: if (fmt !== DEPTH_COMPONENT) return null; sized = 0x81A5; bpp = 2; f.es = 2; break;
		case UNSIGNED_INT: if (fmt !== DEPTH_COMPONENT) return null; sized = 0x81A6; bpp = 4; f.es = 4; break;
		case UI248: if (fmt !== DEPTH_STENCIL) return null; sized = DEPTH24_STENCIL8; bpp = 4; f.es = 4; break;
		default: return null;
		}
		f.ifmt = SIZED.has(ifmt) ? ifmt : sized; // a GLES3 game's own sized format stays
		f.bpp = bpp;
		return f;
	}
	imgBytes(w, h, bpp) {
		const row = w * bpp, al = this.unpackAlign, padded = Math.ceil(row / al) * al;
		return h > 0 ? padded * (h - 1) + row : 0;
	}
	upload(sub, target, level, x, y, w, h, f, p) {
		const gl = this.gl, M = this.M;
		if (!p) { // storage only
			if (!sub) gl.texImage2D(target, level, f.ifmt, w, h, 0, f.fmt, f.type, null);
			return;
		}
		const n = this.imgBytes(w, h, f.bpp);
		this.stats.bytes += n;
		let view, off = 0, realign = false;
		if (f.swz) { view = this.swizzleBGRA(w, h, p); realign = true; } else if (p % f.es) {
			const b = M.HEAPU8.slice(p, p + n + 3);
			view = f.es === 2 ? new Uint16Array(b.buffer, 0, b.length >> 1) : f.type === FLOAT ? new Float32Array(b.buffer, 0, b.length >> 2) : new Uint32Array(b.buffer, 0, b.length >> 2);
		} else {
			view = f.es === 1 ? M.HEAPU8 : f.es === 2 ? M.HEAPU16 : f.type === FLOAT ? M.HEAPF32 : M.HEAPU32;
			off = p / f.es;
		}
		if (realign) gl.pixelStorei(UNPACK_ALIGNMENT, 1);
		if (sub) gl.texSubImage2D(target, level, x, y, w, h, f.fmt, f.type, view, off);
		else gl.texImage2D(target, level, f.ifmt, w, h, 0, f.fmt, f.type, view, off);
		if (realign) gl.pixelStorei(UNPACK_ALIGNMENT, this.unpackAlign);
	}
	swizzleBGRA(w, h, p) {
		const H8 = this.M.HEAPU8, al = this.unpackAlign, row = Math.ceil(w * 4 / al) * al, n = w * h * 4;
		if (this.sB.length < n) this.sB = new Uint8Array(n * 2);
		const o = this.sB;
		for (let y = 0, d = 0; y < h; y++) for (let x = 0, s = p + y * row; x < w; x++, s += 4, d += 4) { o[d] = H8[s + 2]; o[d + 1] = H8[s + 1]; o[d + 2] = H8[s]; o[d + 3] = H8[s + 3]; }
		return o;
	}
	texImage(target, level, ifmt, w, h, fmt, type, p) {
		const f = this.texFmt(ifmt, fmt, type);
		if (!f) { this.setErr(INVALID_ENUM); this.warn(`tex${fmt}.${type}`, `glTexImage2D format 0x${fmt.toString(16)} / type 0x${type.toString(16)} is not supported`); return; }
		const r = this.curTex(target);
		if (r && level === 0) { r.ifmt = f.ifmt; r.w = w; r.h = h; r.etc = 0; }
		this.stats.uploads++;
		this.upload(false, target, level, 0, 0, w, h, f, p);
	}
	texSubImage(target, level, x, y, w, h, fmt, type, p) {
		const f = this.texFmt(fmt, fmt, type);
		if (!f) { this.setErr(INVALID_ENUM); this.warn(`tex${fmt}.${type}`, `glTexSubImage2D format 0x${fmt.toString(16)} / type 0x${type.toString(16)} is not supported`); return; }
		if (!p) return;
		this.stats.uploads++;
		this.upload(true, target, level, x, y, w, h, f, p);
	}
	compressedTexImage(target, level, ifmt, w, h, size, p) {
		const gl = this.gl, r = this.curTex(target);
		this.stats.uploads++; this.stats.bytes += size;
		if (ifmt === ETC1) {
			if (this.extETC1 || this.extETC) { // the GPU takes ETC1 (ETC2 decoders read ETC1 data as it is)
				gl.compressedTexImage2D(target, level, this.extETC1 ? ETC1 : ETC2_RGB8, w, h, 0, this.M.HEAPU8, p, size);
				if (r && !level) { r.ifmt = ETC1; r.etc = 1; r.w = w; r.h = h; }
			} else { // decoded here, kept as RGB565
				const px = decodeETC1(this.M.HEAPU8.subarray(p, p + size), w, h);
				gl.pixelStorei(UNPACK_ALIGNMENT, 2);
				gl.texImage2D(target, level, RGB565, w, h, 0, RGB, US565, px);
				gl.pixelStorei(UNPACK_ALIGNMENT, this.unpackAlign);
				if (r && !level) { r.ifmt = RGB565; r.etc = 2; r.w = w; r.h = h; }
			}
			return;
		}
		if (this.extETC && ifmt >= 0x9270 && ifmt <= 0x9279) { gl.compressedTexImage2D(target, level, ifmt, w, h, 0, this.M.HEAPU8, p, size); return; }
		this.setErr(INVALID_ENUM);
		this.warn('ctex' + ifmt, `compressed texture format 0x${ifmt.toString(16)} is not supported`);
	}
	compressedTexSubImage(target, level, x, y, w, h, fmt, size, p) {
		const gl = this.gl, r = this.curTex(target);
		if (fmt === ETC1) {
			if (r && r.etc === 2) {
				const px = decodeETC1(this.M.HEAPU8.subarray(p, p + size), w, h);
				gl.pixelStorei(UNPACK_ALIGNMENT, 2);
				gl.texSubImage2D(target, level, x, y, w, h, RGB, US565, px);
				gl.pixelStorei(UNPACK_ALIGNMENT, this.unpackAlign);
			} else this.setErr(INVALID_OPERATION); // as on the phones: ETC1 has no sub-image updates
			return;
		}
		if (this.extETC && fmt >= 0x9270 && fmt <= 0x9279) { gl.compressedTexSubImage2D(target, level, x, y, w, h, fmt, this.M.HEAPU8, p, size); return; }
		this.setErr(INVALID_ENUM);
	}
	copyTexImage(target, level, ifmt, x, y, w, h) {
		let f = ifmt;
		// the canvas has no alpha channel: WebGL refuses to copy one out of it
		if (!this.readFbRec && !this.alpha) { if (f === RGBA) f = RGB; else if (f === LUMINANCE_ALPHA) f = LUMINANCE; }
		this.gl.copyTexImage2D(target, level, f, x, y, w, h, 0);
		const r = this.curTex(target);
		if (r && !level) { r.ifmt = f; r.w = w; r.h = h; r.etc = 0; }
	}
	readPixels(x, y, w, h, fmt, type, p) {
		if (!p || w <= 0 || h <= 0) return;
		const gl = this.gl;
		if (fmt === RGBA && type === UNSIGNED_BYTE) {
			if (p + w * h * 4 > this.M.HEAPU8.byteLength) return;
			gl.readPixels(x, y, w, h, RGBA, UNSIGNED_BYTE, this.M.HEAPU8, p);
			return;
		}
		const bpp = type === UNSIGNED_BYTE ? (fmt === RGB ? 3 : fmt === BGRA ? 4 : fmt === ALPHA || fmt === LUMINANCE ? 1 : fmt === LUMINANCE_ALPHA ? 2 : 0)
			: (type === US565 && fmt === RGB) || ((type === US4444 || type === US5551) && fmt === RGBA) ? 2 : 0;
		if (!bpp) { this.setErr(INVALID_ENUM); return; }
		// WebGL only promises RGBA bytes: read those, then convert
		const n = w * h * 4;
		if (this.sB.length < n) this.sB = new Uint8Array(n * 2);
		const s = this.sB, H8 = this.M.HEAPU8;
		gl.pixelStorei(PACK_ALIGNMENT, 1);
		gl.readPixels(x, y, w, h, RGBA, UNSIGNED_BYTE, s, 0);
		gl.pixelStorei(PACK_ALIGNMENT, this.packAlign);
		const al = this.packAlign, row = Math.ceil(w * bpp / al) * al;
		for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
			const k = (yy * w + xx) * 4, d = p + yy * row + xx * bpp, R = s[k], G = s[k + 1], B = s[k + 2], A = s[k + 3];
			if (type === UNSIGNED_BYTE) {
				if (fmt === RGB) { H8[d] = R; H8[d + 1] = G; H8[d + 2] = B; } else if (fmt === BGRA) { H8[d] = B; H8[d + 1] = G; H8[d + 2] = R; H8[d + 3] = A; } else if (fmt === ALPHA) H8[d] = A;
				else if (fmt === LUMINANCE) H8[d] = R; else { H8[d] = R; H8[d + 1] = A; }
			} else {
				const v = type === US565 ? ((R >> 3) << 11) | ((G >> 2) << 5) | (B >> 3) : type === US4444 ? ((R >> 4) << 12) | ((G >> 4) << 8) | ((B >> 4) << 4) | (A >> 4) : ((R >> 3) << 11) | ((G >> 3) << 6) | ((B >> 3) << 1) | (A >> 7);
				H8[d] = v & 255; H8[d + 1] = v >> 8;
			}
		}
	}

	// ---------------------------------------------------------------- framebuffers
	bindFramebuffer(target, id) {
		let r = null;
		if (id) { r = this.names.fb.get(id); if (!r) { r = this.newFb(id); this.names.fb.set(id, r); } r.bound = true; }
		if (target === FRAMEBUFFER) {
			if (this.fbRec === r && this.readFbRec === r) return;
			this.fb = this.readFb = id; this.fbRec = this.readFbRec = r;
		} else if (target === DRAW_FRAMEBUFFER) { this.fb = id; this.fbRec = r; } else if (target === READ_FRAMEBUFFER) { this.readFb = id; this.readFbRec = r; } else { this.setErr(INVALID_ENUM); return; }
		this.gl.bindFramebuffer(target, r ? r.obj : null);
	}
	bindRenderbuffer(id) {
		let r = null;
		if (id) { r = this.names.rb.get(id); if (!r) { r = this.newRb(id); this.names.rb.set(id, r); } r.bound = true; }
		this.rb = id; this.rbRec = r;
		this.gl.bindRenderbuffer(RENDERBUFFER, r ? r.obj : null);
	}
	renderbufferStorage(ifmt, w, h) {
		const r = this.rbRec;
		if (!r) { this.setErr(INVALID_OPERATION); return; }
		let f = RB_FMT[ifmt] ?? ifmt;
		if (r.forcePacked && (f === 0x81A5 || f === 0x81A6)) f = DEPTH24_STENCIL8;
		r.ifmt = ifmt; r.real = f; r.w = w; r.h = h;
		this.gl.renderbufferStorage(RENDERBUFFER, f, w, h);
	}
	fbFor(target) { return target === READ_FRAMEBUFFER ? this.readFbRec : this.fbRec; }
	attach(target, att, isTex, name, textarget, level) {
		const gl = this.gl, fr = this.fbFor(target);
		if (!fr) { this.setErr(INVALID_OPERATION); return; }
		let r = null;
		if (name) {
			r = isTex ? this.names.tex.get(name) : this.names.rb.get(name);
			if (!r) { this.setErr(INVALID_OPERATION); return; }
		}
		const isDS = att === DEPTH_ATTACHMENT || att === STENCIL_ATTACHMENT;
		const prev = fr.att.get(att);
		const fmt = r ? (isTex ? r.ifmt : r.real) : 0;
		// GLES2 attaches one packed depth+stencil image at DEPTH and at STENCIL; WebGL 2 wants DEPTH_STENCIL
		let point = att;
		if (isDS && (fmt === DEPTH24_STENCIL8 || (!r && prev && prev.packed))) point = DEPTH_STENCIL_ATTACHMENT;
		// separate depth and stencil renderbuffers: WebGL 2 can't, so the depth one becomes packed and serves both
		if (isDS && r && !isTex && point === att) {
			const other = fr.att.get(att === DEPTH_ATTACHMENT ? STENCIL_ATTACHMENT : DEPTH_ATTACHMENT);
			const orb = other && !other.tex && !other.packed ? this.names.rb.get(other.name) : null;
			if (orb) {
				const depth = att === DEPTH_ATTACHMENT ? r : orb;
				this.warn('dsmerge', 'separate depth and stencil renderbuffers: merged into one DEPTH24_STENCIL8 (WebGL 2 needs a single image)');
				depth.forcePacked = true;
				if (depth.w && depth.h) {
					gl.bindRenderbuffer(RENDERBUFFER, depth.obj);
					gl.renderbufferStorage(RENDERBUFFER, DEPTH24_STENCIL8, depth.w, depth.h);
					gl.bindRenderbuffer(RENDERBUFFER, this.rbRec ? this.rbRec.obj : null);
				}
				depth.real = DEPTH24_STENCIL8;
				gl.framebufferRenderbuffer(target, DEPTH_ATTACHMENT, RENDERBUFFER, null);
				gl.framebufferRenderbuffer(target, STENCIL_ATTACHMENT, RENDERBUFFER, null);
				gl.framebufferRenderbuffer(target, DEPTH_STENCIL_ATTACHMENT, RENDERBUFFER, depth.obj);
				fr.att.set(att, { tex: false, name, level: 0, face: 0, packed: true });
				other.packed = true;
				return;
			}
		}
		if (isTex) gl.framebufferTexture2D(target, point, textarget, r ? r.obj : null, level);
		else gl.framebufferRenderbuffer(target, point, RENDERBUFFER, r ? r.obj : null);
		if (r) fr.att.set(att, { tex: isTex, name, level, face: isTex && textarget !== TEXTURE_2D ? textarget : 0, packed: point === DEPTH_STENCIL_ATTACHMENT });
		else fr.att.delete(att);
	}
	forgetAttachment(isTex, id) { // GL detaches a deleted image from the bound framebuffer
		for (const fr of [this.fbRec, this.readFbRec]) if (fr) for (const [k, v] of fr.att) if (v.tex === isTex && v.name === id) fr.att.delete(k);
	}
	checkFramebuffer(target) {
		const s = this.gl.checkFramebufferStatus(target);
		if (s !== 0x8CD5) {
			const fr = this.fbFor(target);
			this.warn('fbs' + s, `framebuffer ${fr ? fr.id : 0} incomplete (0x${s.toString(16)}): ${fr ? JSON.stringify([...fr.att].map(([k, v]) => [k.toString(16), v.tex ? 'tex' : 'rb', v.name, (v.tex ? this.names.tex.get(v.name)?.ifmt : this.names.rb.get(v.name)?.real)?.toString(16)])) : ''}`);
		}
		return s;
	}
	getAttachment(target, att, pn, p) {
		const fr = this.fbFor(target);
		if (!fr) { this.setErr(INVALID_OPERATION); return; }
		const v = fr.att.get(att), e = this.e;
		switch (pn) {
		case 0x8CD0: e.wr32(p, v ? (v.tex ? 0x1702 : RENDERBUFFER) : 0); return; // OBJECT_TYPE
		case 0x8CD1: e.wr32(p, v ? v.name : 0); return; // OBJECT_NAME
		case 0x8CD2: e.wr32(p, v ? v.level : 0); return;
		case 0x8CD3: e.wr32(p, v ? v.face : 0); return;
		default: {
			let r = null;
			try { r = this.gl.getFramebufferAttachmentParameter(target, v && v.packed ? DEPTH_STENCIL_ATTACHMENT : att, pn); } catch { r = null; }
			if (r === null) { this.setErr(INVALID_ENUM); return; }
			this.putVal(p, r, 0);
		}
		}
	}
	discard(target, n, p) {
		const list = [];
		for (let i = 0; i < n; i++) list.push(this.e.rd32(p + 4 * i));
		this.gl.invalidateFramebuffer(target, list);
	}

	// ---------------------------------------------------------------- shaders and programs
	shader(id) { const o = this.objs.get(id); if (!o || o.isProg) { this.setErr(o ? INVALID_OPERATION : INVALID_VALUE); return null; } return o; }
	program(id) { const o = this.objs.get(id); if (!o || !o.isProg) { this.setErr(o ? INVALID_OPERATION : INVALID_VALUE); return null; } return o; }
	createShader(type) {
		if (type !== VERTEX_SHADER && type !== FRAGMENT_SHADER) { this.setErr(INVALID_ENUM); return 0; }
		const id = this.nextObj++;
		this.objs.set(id, { id, isProg: false, type, src: '', v: [], ok: false, compiled: false, log: '', deleted: false, refs: 0 });
		return id;
	}
	createProgram() {
		const id = this.nextObj++;
		this.objs.set(id, {
			id, isProg: true, p: this.gl.createProgram(), shaders: new Set(), binds: new Map(), glAttached: [], linked: false, log: '', key: 0,
			renames: new Set(), locs: EMPTY, unames: new Map(), uinfo: [], ainfo: [], anames: new Map(), amask: 0, deleted: false,
		});
		return id;
	}
	shaderSource(id, count, strs, lens) {
		const s = this.shader(id);
		if (!s) return;
		const M = this.M;
		let src = '';
		for (let i = 0; i < count; i++) {
			const p = this.e.rd32(strs + 4 * i);
			if (!p) continue;
			const n = lens ? M.HEAP32[(lens >>> 2) + i] : -1;
			src += n < 0 ? this.e.str(p) : this.dec.decode(M.HEAPU8.slice(p, p + n));
		}
		s.src = src;
		this.freeVariants(s);
	}
	freeVariants(s) { for (const v of s.v) if (v) this.gl.deleteShader(v.sh); s.v = []; }
	// key bits: 1 = flattened precision, 2 = translated to GLSL ES 3.00
	variant(s, key) {
		let v = s.v[key];
		if (v) return v;
		const gl = this.gl, { src, ren } = makeSource(s.src, s.type === FRAGMENT_SHADER, key);
		const sh = gl.createShader(s.type);
		gl.shaderSource(sh, src);
		gl.compileShader(sh);
		const ok = !!gl.getShaderParameter(sh, 0x8B81);
		v = s.v[key] = { sh, ok, log: gl.getShaderInfoLog(sh) || '', src, ren };
		return v;
	}
	compileShader(id) {
		const s = this.shader(id);
		if (!s) return;
		const v0 = this.variant(s, 0);
		s.compiled = true;
		if (v0.ok) { s.ok = true; s.log = v0.log; return; }
		const v2 = this.variant(s, 2);
		if (v2.ok) { s.ok = true; s.log = v2.log; this.e.log(`GLES2: ${kindName(s.type)} shader ${id} compiled as GLSL ES 3.00 (WebGL refused it as 1.00: ${firstLine(v0.log)})`); return; }
		s.ok = false; s.log = v0.log;
		this.e.log(`GLES2: ${kindName(s.type)} shader ${id} did not compile:\n${v0.log}\n(as GLSL ES 3.00: ${v2.log})\n${numbered(s.src)}`);
	}
	getShaderiv(id, pn, p) {
		const s = this.shader(id);
		if (!s) return;
		let v;
		switch (pn) {
		case 0x8B4F: v = s.type; break;
		case 0x8B80: v = s.deleted ? 1 : 0; break;
		case 0x8B81: v = s.ok ? 1 : 0; break;
		case 0x8B84: v = s.log ? this.enc.encode(s.log).length + 1 : 0; break;
		case 0x8B88: v = s.src ? this.enc.encode(s.src).length + 1 : 0; break;
		default: this.setErr(INVALID_ENUM); return;
		}
		if (p) this.e.wr32(p, v);
	}
	deleteShader(id) {
		if (!id) return;
		const s = this.shader(id);
		if (!s) return;
		s.deleted = true; this.objs.delete(id);
		if (!s.refs) this.freeVariants(s);
	}
	attachShader(pid, sid) {
		const p = this.program(pid), s = this.shader(sid);
		if (!p || !s) return;
		if (p.shaders.has(s)) { this.setErr(INVALID_OPERATION); return; }
		p.shaders.add(s); s.refs++;
	}
	detachShader(pid, sid) {
		const p = this.program(pid);
		if (!p) return;
		let s = null;
		for (const x of p.shaders) if (x.id === sid) s = x;
		if (!s) { this.setErr(INVALID_OPERATION); return; }
		p.shaders.delete(s); s.refs--;
		if (s.deleted && !s.refs) this.freeVariants(s);
	}
	deleteProgram(id) {
		if (!id) return;
		const p = this.program(id);
		if (!p) return;
		p.deleted = true; this.objs.delete(id);
		for (const s of p.shaders) { s.refs--; if (s.deleted && !s.refs) this.freeVariants(s); }
		p.shaders.clear();
		this.gl.deleteProgram(p.p); // WebGL keeps it running while it is current, as GL does
	}
	useProgram(id) {
		if (!id) { if (this.prog) { this.prog = null; this.ul = EMPTY; this.gl.useProgram(null); } return; }
		const p = this.objs.get(id);
		if (!p || !p.isProg) { this.setErr(p ? INVALID_OPERATION : INVALID_VALUE); return; }
		if (!p.linked) { this.setErr(INVALID_OPERATION); return; }
		if (p === this.prog) return;
		this.prog = p; this.ul = p.locs;
		this.gl.useProgram(p.p);
	}
	linkProgram(id) {
		const p = this.program(id);
		if (!p) return;
		const shs = [...p.shaders];
		let base = 0, ok = shs.length > 0;
		for (const s of shs) { if (!s.ok) ok = false; if (!this.variant(s, 0).ok) base = 2; }
		let r = null, first = null;
		if (ok) {
			// as written; precision flattened (uniform precision mismatches); as GLSL ES 3.00; both
			for (const key of base ? [2, 3] : [0, 1, 2, 3]) {
				r = this.tryLink(p, shs, key);
				first ||= r;
				if (r.ok) break;
			}
		}
		if (!r || !r.ok) {
			p.linked = false; p.log = first ? first.log : 'a shader is not compiled'; p.locs = EMPTY; p.unames = new Map(); p.uinfo = []; p.ainfo = []; p.anames = new Map(); p.amask = 0;
			if (this.prog === p) this.ul = EMPTY;
			this.e.log(`GLES2: program ${id} did not link: ${p.log}\n${shs.map(s => `--- ${kindName(s.type)} shader ${s.id}\n${numbered(s.src)}`).join('\n')}`);
			return;
		}
		if (r.key) this.e.log(`GLES2: program ${id} linked with ${r.key & 2 ? 'GLSL ES 3.00 translations' : 'GLSL ES 1.00'}${r.key & 1 ? ', precision flattened to highp' : ''}${first !== r ? ` (first try: ${firstLine(first.log)})` : ''}`);
		p.linked = true; p.log = r.log; p.key = r.key; p.renames = r.ren;
		this.buildTables(p);
		if (this.prog === p) this.ul = p.locs;
	}
	tryLink(p, shs, key) {
		const gl = this.gl, ren = new Set();
		for (const s of shs) {
			const v = this.variant(s, key);
			if (!v.ok) return { ok: false, log: v.log, key, ren };
			for (const w of v.ren) ren.add(w);
		}
		for (const sh of p.glAttached) gl.detachShader(p.p, sh);
		p.glAttached.length = 0;
		for (const s of shs) { const sh = s.v[key].sh; gl.attachShader(p.p, sh); p.glAttached.push(sh); }
		for (const [name, idx] of p.binds) gl.bindAttribLocation(p.p, idx, realName(name, ren));
		gl.linkProgram(p.p);
		return { ok: !!gl.getProgramParameter(p.p, 0x8B82), log: gl.getProgramInfoLog(p.p) || '', key, ren };
	}
	// GLES uniform locations are ints: number every uniform (array elements get consecutive numbers, as
	// the phones' drivers did, so loc + i works) and remember the WebGL location of each.
	buildTables(p) {
		const gl = this.gl, P = p.p, ren = p.renames;
		p.locs = []; p.unames = new Map(); p.uinfo = []; p.ainfo = []; p.anames = new Map(); p.amask = 0;
		const nu = gl.getProgramParameter(P, 0x8B86) | 0;
		for (let i = 0; i < nu; i++) {
			const u = gl.getActiveUniform(P, i);
			if (!u) continue;
			const vis = visibleName(u.name, ren);
			p.uinfo.push({ name: vis, size: u.size, type: u.type });
			const first = p.locs.length;
			if (u.name.endsWith('[0]')) {
				const bg = u.name.slice(0, -3), bv = vis.slice(0, -3);
				for (let k = 0; k < u.size; k++) { p.locs.push(gl.getUniformLocation(P, `${bg}[${k}]`)); p.unames.set(`${bv}[${k}]`, first + k); }
				p.unames.set(bv, first);
			} else { p.locs.push(gl.getUniformLocation(P, u.name)); p.unames.set(vis, first); }
		}
		const na = gl.getProgramParameter(P, 0x8B89) | 0;
		for (let i = 0; i < na; i++) {
			const at = gl.getActiveAttrib(P, i);
			if (!at) continue;
			const vis = visibleName(at.name, ren), loc = gl.getAttribLocation(P, at.name);
			p.ainfo.push({ name: vis, size: at.size, type: at.type });
			p.anames.set(vis, loc);
			const slots = at.type === 0x8B5A ? 2 : at.type === 0x8B5B ? 3 : at.type === 0x8B5C ? 4 : 1; // matN attributes take N slots
			for (let k = 0; k < slots * at.size; k++) if (loc >= 0 && loc + k < 32) p.amask |= 1 << (loc + k);
		}
	}
	uniformLocation(pid, np) {
		const p = this.program(pid);
		if (!p) return -1;
		if (!p.linked) { this.setErr(INVALID_OPERATION); return -1; }
		const name = this.e.str(np);
		let L = p.unames.get(name);
		if (L !== undefined) return L;
		const w = this.gl.getUniformLocation(p.p, realName(name, p.renames)); // a spelling the table lacks
		if (!w) { p.unames.set(name, -1); return -1; }
		p.locs.push(w); L = p.locs.length - 1; p.unames.set(name, L);
		return L;
	}
	attribLocation(pid, np) {
		const p = this.program(pid);
		if (!p) return -1;
		if (!p.linked) { this.setErr(INVALID_OPERATION); return -1; }
		const name = this.e.str(np);
		let L = p.anames.get(name);
		if (L === undefined) { // not in the active list: ask WebGL once
			L = this.gl.getAttribLocation(p.p, realName(name, p.renames));
			if (typeof L !== 'number') L = -1;
			p.anames.set(name, L);
			if (L >= 0 && L < 32) p.amask |= 1 << L;
		}
		return L;
	}
	getActive(attr, pid, idx, bufSize, lenP, sizeP, typeP, nameP) {
		const p = this.program(pid);
		if (!p) return;
		const u = (attr ? p.ainfo : p.uinfo)[idx];
		if (!u) { this.setErr(INVALID_VALUE); return; }
		this.writeStr(nameP, bufSize, u.name, lenP);
		if (sizeP) this.e.wr32(sizeP, u.size);
		if (typeP) this.e.wr32(typeP, u.type);
	}
	getUniform(pid, loc, out, kind) {
		const p = this.program(pid);
		if (!p) return;
		const L = p.locs[loc];
		if (!L) { this.setErr(INVALID_OPERATION); return; }
		this.putVal(out, this.gl.getUniform(p.p, L), kind);
	}
	getProgramiv(id, pn, out) {
		const p = this.program(id);
		if (!p) return;
		const maxLen = (list) => list.reduce((m, u) => Math.max(m, u.name.length + 1), 0);
		let v;
		switch (pn) {
		case 0x8B80: v = p.deleted ? 1 : 0; break;
		case 0x8B82: v = p.linked ? 1 : 0; break;
		case 0x8B83: v = this.gl.getProgramParameter(p.p, 0x8B83) ? 1 : 0; break;
		case 0x8B84: v = p.log ? this.enc.encode(p.log).length + 1 : 0; break;
		case 0x8B85: v = p.shaders.size; break;
		case 0x8B86: v = p.uinfo.length; break;
		case 0x8B87: v = maxLen(p.uinfo); break;
		case 0x8B89: v = p.ainfo.length; break;
		case 0x8B8A: v = maxLen(p.ainfo); break;
		default: {
			if (this.version < 3) { this.setErr(INVALID_ENUM); return; }
			this.putVal(out, this.gl.getProgramParameter(p.p, pn), 0); return;
		}
		}
		if (out) this.e.wr32(out, v);
	}
}

// ---------------------------------------------------------------- GLSL ES 1.00 -> what WebGL 2 takes
const DEFAULT_FLOAT_PREC = /\bprecision\s+(lowp|mediump|highp)\s+float\s*;/;
const HEADER_DIRECTIVE = /^#\s*(version|extension|pragma)\b/;
const ES3_CORE_EXT = new Set(['GL_OES_standard_derivatives', 'GL_EXT_shader_texture_lod', 'GL_EXT_frag_depth']);
// words that are keywords in GLSL ES 3.00 but were free identifiers in 1.00
const ES3_KEYWORDS = ['centroid', 'smooth', 'layout', 'uint', 'uvec2', 'uvec3', 'uvec4', 'case', 'resource', 'patch', 'sample', 'subroutine', 'common', 'partition', 'active', 'filter', 'noperspective', 'coherent', 'restrict', 'readonly', 'writeonly'];
// GLSL ES 3.00 built-ins a 1.00 shader may have declared itself (a variable called texture, a function called round...)
const ES3_BUILTINS = ['texture', 'textureSize', 'textureLod', 'textureProj', 'textureOffset', 'texelFetch', 'textureGrad', 'round', 'trunc', 'roundEven', 'modf', 'isnan', 'isinf', 'inverse', 'transpose', 'determinant', 'outerProduct', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh'];
const TEX_FN = {
	texture2D: 'texture', texture2DProj: 'textureProj', textureCube: 'texture', texture2DLod: 'textureLod', texture2DLodEXT: 'textureLod',
	texture2DProjLod: 'textureProjLod', texture2DProjLodEXT: 'textureProjLod', textureCubeLod: 'textureLod', textureCubeLodEXT: 'textureLod',
	texture2DGradEXT: 'textureGrad', texture2DProjGradEXT: 'textureProjGrad', textureCubeGradEXT: 'textureGrad',
};
const TEX_FN_RE = new RegExp(`\\b(${Object.keys(TEX_FN).sort((a, b) => b.length - a.length).join('|')})(?=\\s*\\()`, 'g');
const DECL_TYPES = '(?:float|int|bool|void|[ib]?vec[234]|mat[234]|sampler2D|samplerCube)';

function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ''); }
// insert a line after the leading #version / #extension / #pragma lines (and comments)
function insertAfterHeader(src, text) {
	const lines = src.split('\n');
	let last = -1, inC = false;
	for (let i = 0; i < lines.length; i++) {
		let t = lines[i].trim();
		if (inC) { const k = t.indexOf('*/'); if (k < 0) continue; inC = false; t = t.slice(k + 2).trim(); }
		while (t.startsWith('/*')) { const k = t.indexOf('*/', 2); if (k < 0) { inC = true; t = ''; break; } t = t.slice(k + 2).trim(); }
		if (!t || t.startsWith('//')) continue;
		if (HEADER_DIRECTIVE.test(t)) { last = i; continue; }
		break;
	}
	lines.splice(last + 1, 0, text);
	return lines.join('\n');
}
function flatten(s) { return s.replace(/\bprecision\s+(lowp|mediump|highp)\s+\w+\s*;/g, '').replace(/\b(lowp|mediump|highp)\b/g, ''); }
function toES3(s, frag, ren) {
	let exts = '', defs = '';
	s = s.replace(/^[ \t]*#[ \t]*version\b[^\n]*/m, '');
	// #extension must come before everything else in 3.00; the ones now in core become their macros
	// (GL_* macro names are reserved in 3.00, so #ifdef tests of them go through _AB_GL_* instead)
	s = s.replace(/^[ \t]*#[ \t]*extension[ \t]+(\w+)[^\n]*/gm, (m, name) => { if (ES3_CORE_EXT.has(name)) { if (!defs.includes(name)) defs += `#define _AB_${name} 1\n`; } else exts += m.trim() + '\n'; return ''; });
	for (const name of ES3_CORE_EXT) s = s.replace(new RegExp(`\\b${name}\\b`, 'g'), '_AB_' + name);
	let head = '#version 300 es\n' + exts + defs;
	for (const w of ES3_KEYWORDS) if (new RegExp(`\\b${w}\\b`).test(s)) { s = s.replace(new RegExp(`\\b${w}\\b`, 'g'), '_ab_' + w); ren.add(w); }
	for (const w of ES3_BUILTINS) if (new RegExp(`\\b${DECL_TYPES}\\s+${w}\\b`).test(s)) { s = s.replace(new RegExp(`\\b${w}\\b`, 'g'), '_ab_' + w); ren.add(w); }
	s = s.replace(TEX_FN_RE, (m) => TEX_FN[m]);
	if (frag) {
		s = s.replace(/\bvarying\b/g, 'in').replace(/\bgl_FragDepthEXT\b/g, 'gl_FragDepth');
		let out = false;
		s = s.replace(/\bgl_FragData\s*\[\s*0\s*\]|\bgl_FragColor\b/g, () => { out = true; return '_ab_FragColor'; });
		if (out) head += 'out highp vec4 _ab_FragColor;\n';
	} else s = s.replace(/\battribute\b/g, 'in').replace(/\bvarying\b/g, 'out');
	return head + s;
}
function makeSource(src, frag, key) {
	const ren = new Set();
	let s = src;
	if (key & 1) s = flatten(s);
	if (key & 2) s = toES3(s, frag, ren);
	if (key & 1) s = insertAfterHeader(s, 'precision highp float; precision highp int;');
	// WebGL needs a default float precision in fragment shaders (some phone drivers didn't). highp, so
	// unqualified uniforms match the vertex shader's (highp) ones.
	else if (frag && !DEFAULT_FLOAT_PREC.test(stripComments(s))) s = insertAfterHeader(s, 'precision highp float;');
	return { src: s, ren };
}
function realName(name, ren) { return ren && ren.size ? name.replace(/[A-Za-z_]\w*/g, (w) => (ren.has(w) ? '_ab_' + w : w)) : name; }
function visibleName(name, ren) { return ren && ren.size ? name.replace(/_ab_([A-Za-z_]\w*)/g, (m, w) => (ren.has(w) ? w : m)) : name; }
function kindName(t) { return t === FRAGMENT_SHADER ? 'fragment' : 'vertex'; }
function firstLine(s) { return String(s || '').trim().split('\n')[0]; }
function numbered(src) { return src.split('\n').map((l, i) => `${String(i + 1).padStart(4)}: ${l}`).join('\n'); }
