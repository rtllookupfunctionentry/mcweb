// Angry Birds Go!'s graphics: the shared GLES2 layer (gles2.js) plus what Go! reaches beyond it.
// Go! is a NativeActivity game: it sets up its own EGL display, config, context and window surface
// and swaps the buffers itself, so EGL lives here (one display, one config, one window surface: the
// canvas). Its GL entry points beyond GLES 2.0 come through eglGetProcAddress (vertex array objects,
// buffer mapping, texture storage, debug markers); this layer answers with the stand-ins it has.
// WebGL 2 is underneath, so the OES/EXT names map onto core WebGL 2 calls.
import { GLES2, GLES2_EXTENSIONS } from './gles2.js';

const EGL_SUCCESS = 0x3000, EGL_BAD_ATTRIBUTE = 0x3004;
const MAP_WRITE_BIT = 0x0002, MAP_INVALIDATE_RANGE_BIT = 0x0004, MAP_INVALIDATE_BUFFER_BIT = 0x0008, MAP_FLUSH_EXPLICIT_BIT = 0x0010;

// What Go! is told it has, beyond the GLES2 list: buffer mapping (done with a guest-memory copy that
// goes up on unmap / flush) and immutable texture storage (glTexImage2D per level underneath).
export const GLES3_EXTENSIONS = [...GLES2_EXTENSIONS, 'GL_EXT_map_buffer_range', 'GL_OES_mapbuffer', 'GL_EXT_texture_storage', 'GL_OES_depth_texture'];

// sized internal format -> [unsized format, type] for glTexStorage2DEXT
const STORAGE = {
	0x8058: [0x1908, 0x1401], 0x8051: [0x1907, 0x1401], 0x8D62: [0x1907, 0x8363], 0x8056: [0x1908, 0x8033], 0x8057: [0x1908, 0x8034],
	0x8040: [0x1909, 0x1401], 0x803C: [0x1906, 0x1401], 0x8045: [0x190A, 0x1401], 0x93A1: [0x80E1, 0x1401],
	0x81A5: [0x1902, 0x1403], 0x81A6: [0x1902, 0x1405], 0x88F0: [0x84F9, 0x84FA],
};

// EGL attributes of the one config (EGL 1.4 numbering)
const CONFIG = {
	0x3020: 32, 0x3021: 8, 0x3022: 8, 0x3023: 8, 0x3024: 8, 0x3025: 24, 0x3026: 8, // buffer size, alpha, blue, green, red, depth, stencil
	0x3027: 0x3038, 0x3028: 1, 0x3029: 0, 0x302A: 0, 0x302B: 0, 0x302C: 4096, 0x302D: 4096, 0x302E: 4096 * 4096, // caveat none, config id, level, max pbuffer
	0x3031: 0, 0x3032: 0, 0x3033: 0x0004 | 0x0001, 0x3034: 0, 0x3035: 0x3038, 0x3036: 0, 0x3037: 0, 0x3038: 0x3038,  // samples, sample buffers, surface type (window|pbuffer), transparent
	0x3039: 0, 0x303A: 0, 0x303B: 1, 0x303C: 1, 0x302F: 1, 0x3030: 0, 0x3040: 0x0004 | 0x0040, 0x3042: 0x0004 | 0x0040, // bind rgb/rgba, min/max swap interval, native visual id/type, renderable, conformant (ES2|ES3)
	0x303D: 0, 0x303E: 0, 0x303F: 0x308E, // luminance, alpha mask, color buffer type RGB
};

export class GLES3 extends GLES2 {
	// opts.onSwap(): eglSwapBuffers was called (the frame is done); opts.size(): [w, h] of the window surface
	constructor(emu, canvas, opts = {}) {
		super(emu, canvas, { extensions: opts.extensions || GLES3_EXTENSIONS, ...opts });
		this.eglErr = EGL_SUCCESS;
		this.ctx = 0; this.ctxVersion = 2; this.surf = 0;
		this.maps = new Map(); // buffer record -> { p, off, len, access }
		this.swaps = 0;
	}

	surfaceSize() {
		if (this.opts.size) return this.opts.size();
		const c = this.canvas;
		return c ? [c.width, c.height] : [this.vp[2], this.vp[3]];
	}

	install() {
		super.install();
		const g = this, e = this.e;
		const ok = (a) => { g.eglErr = EGL_SUCCESS; a.ret(1); };
		const attribs = (p) => { const m = new Map(); if (p) for (let i = 0; i < 64; i += 2) { const k = e.rd32(p + 4 * i); if (k === 0x3038) break; m.set(k, e.rd32(p + 4 * i + 4)); } return m; };
		const eglStrings = new Map();
		const eglStr = (s) => { let p = eglStrings.get(s); if (!p) { p = e.cstr(s); eglStrings.set(s, p); } return p; };
		const T = {
			eglGetDisplay: (a) => a.ret(1),
			eglInitialize: (a) => { if (a.u(1)) e.wr32(a.u(1), 1); if (a.u(2)) e.wr32(a.u(2), 4); ok(a); },
			eglTerminate: ok,
			eglGetError: (a) => { a.ret(g.eglErr); g.eglErr = EGL_SUCCESS; },
			eglQueryString: (a) => {
				const s = { 0x3053: 'Rovio port', 0x3054: '1.4 WebGL', 0x3055: 'EGL_KHR_create_context', 0x308D: 'OpenGL_ES' }[a.u(1)];
				a.ret(s === undefined ? 0 : eglStr(s));
			},
			eglBindAPI: ok, eglQueryAPI: (a) => a.ret(0x30A0), eglReleaseThread: ok, eglWaitGL: ok, eglWaitNative: ok, eglWaitClient: ok,
			// one config, whatever is asked for (the games' choosers take the first one that fits)
			eglChooseConfig: (a) => {
				const want = attribs(a.u(1));
				const fits = ![...want].some(([k, v]) => (k === 0x3031 || k === 0x3032) && v > 0); // no multisampling here
				const n = fits ? 1 : 0;
				if (a.u(2) && a.i(3) > 0 && n) e.wr32(a.u(2), 1);
				if (a.u(4)) e.wr32(a.u(4), n);
				ok(a);
			},
			eglGetConfigs: (a) => { if (a.u(1) && a.i(2) > 0) e.wr32(a.u(1), 1); if (a.u(3)) e.wr32(a.u(3), 1); ok(a); },
			eglGetConfigAttrib: (a) => {
				const v = CONFIG[a.u(2)];
				if (v === undefined) { g.eglErr = EGL_BAD_ATTRIBUTE; a.ret(0); return; }
				if (a.u(3)) e.wr32(a.u(3), v);
				ok(a);
			},
			eglCreateContext: (a) => {
				const m = attribs(a.u(3));
				const v = m.get(0x3098) || 1; // EGL_CONTEXT_CLIENT_VERSION
				g.ctxVersion = v;
				if (v >= 3) g.warn('es3ctx', 'the game asked for an OpenGL ES 3 context (WebGL 2 underneath)');
				g.eglErr = EGL_SUCCESS;
				a.ret(1);
			},
			eglDestroyContext: (a) => { if (g.ctx === 1) g.ctx = 0; ok(a); },
			eglCreateWindowSurface: (a) => { g.eglErr = EGL_SUCCESS; a.ret(1); },
			eglCreatePbufferSurface: (a) => { g.eglErr = EGL_SUCCESS; a.ret(2); },
			eglDestroySurface: (a) => { if (g.surf === a.u(1)) g.surf = 0; ok(a); },
			eglMakeCurrent: (a) => { g.surf = a.u(1); g.ctx = a.u(3); ok(a); },
			eglGetCurrentContext: (a) => a.ret(g.ctx),
			eglGetCurrentSurface: (a) => a.ret(g.surf),
			eglGetCurrentDisplay: (a) => a.ret(g.ctx ? 1 : 0),
			eglQuerySurface: (a) => {
				const [w, h] = g.surfaceSize();
				const v = { 0x3057: w, 0x3056: h, 0x3028: 1, 0x3086: 0x3084, 0x3093: 0x3094, 0x3090: 1, 0x3091: 1 }[a.u(2)]; // width, height, config id, render buffer (back), swap behavior (destroyed)
				if (v === undefined) { g.eglErr = EGL_BAD_ATTRIBUTE; a.ret(0); return; }
				if (a.u(3)) e.wr32(a.u(3), v);
				ok(a);
			},
			eglSurfaceAttrib: ok,
			eglSwapInterval: ok,
			eglSwapBuffers: (a) => { g.swaps++; ok(a); g.opts.onSwap && g.opts.onSwap(a); },
			// GL entry points by name: the stand-in's trap address, 0 for names this layer doesn't have
			eglGetProcAddress: (a) => {
				const name = a.s(0) || '';
				const p = e.cstr(name);
				const idx = e.M._emu_hle_find(p);
				e.free(p);
				const have = idx >= 0 && g.T[name];
				if (!have) g.warn('proc:' + name, `eglGetProcAddress(${name}): not here (0)`);
				a.ret(have ? e.addr(idx) : 0);
			},

			// ---- buffer mapping (OES_mapbuffer / EXT_map_buffer_range): a guest-memory copy, uploaded on unmap
			glMapBufferOES: (a) => { const r = g.bufFor(a.u(0)); a.ret(r ? g.mapBuf(a.u(0), r, 0, r.size || 0, MAP_WRITE_BIT | MAP_INVALIDATE_BUFFER_BIT) : 0); },
			glMapBufferRangeEXT: (a) => { const r = g.bufFor(a.u(0)); a.ret(r ? g.mapBuf(a.u(0), r, a.u(1), a.u(2), a.u(3)) : 0); },
			glFlushMappedBufferRangeEXT: (a) => { const r = g.bufFor(a.u(0)), m = r && g.maps.get(r); if (m) g.bufferSubData(a.u(0), m.off + a.u(1), a.u(2), m.p + a.u(1)); },
			glUnmapBufferOES: (a) => {
				const t = a.u(0), r = g.bufFor(t), m = r && g.maps.get(r);
				if (!m) { a.ret(0); return; }
				if (!(m.access & MAP_FLUSH_EXPLICIT_BIT) && m.len) g.bufferSubData(t, m.off, m.len, m.p);
				e.free(m.p); g.maps.delete(r);
				a.ret(1);
			},
			glGetBufferPointervOES: (a) => { const r = g.bufFor(a.u(0)), m = r && g.maps.get(r); if (a.u(2)) e.wr32(a.u(2), m ? m.p : 0); },

			// ---- EXT_texture_storage: each level made with glTexImage2D (mutable underneath; nobody can tell)
			glTexStorage2DEXT: (a) => {
				const target = a.u(0), levels = a.i(1), ifmt = a.u(2);
				let w = a.i(3), h = a.i(4);
				// ETC1 (the race's road and karts): the levels are made as RGB565 and marked like GLES2's
				// software-decoded ETC1 (etc 2), so the game's glCompressedTexSubImage2D uploads decode into them
				if (ifmt === 0x8D64) {
					for (let l = 0; l < levels; l++) {
						g.texImage(target, l, 0x1907, w, h, 0x1907, 0x8363, 0); // RGB, UNSIGNED_SHORT_5_6_5
						w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
					}
					const r = g.curTex(target);
					if (r) { r.etc = 2; r.ifmt = 0x8D62; r.w = a.i(3); r.h = a.i(4); } // RGB565
					return;
				}
				const f = STORAGE[ifmt];
				if (!f) { g.warn('storage' + ifmt, `glTexStorage2D format 0x${ifmt.toString(16)} is not supported`); g.setErr(0x0500); return; }
				const faces = target === 0x8513 ? [0x8515, 0x8516, 0x8517, 0x8518, 0x8519, 0x851A] : [target];
				for (let l = 0; l < levels; l++) {
					for (const t of faces) g.texImage(t, l, f[0], w, h, f[0], f[1], 0);
					w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
				}
			},

			// ---- debug markers: nothing to show them to
			glInsertEventMarkerEXT: () => {}, glPushGroupMarkerEXT: () => {}, glPopGroupMarkerEXT: () => {},
		};
		// the other spellings the game looks up
		T.glMapBufferRangeNV = T.glMapBufferRangeEXT; T.glMapBufferRange = T.glMapBufferRangeEXT;
		T.glFlushMappedBufferRangeNV = T.glFlushMappedBufferRangeEXT; T.glFlushMappedBufferRange = T.glFlushMappedBufferRangeEXT;
		T.glUnmapBuffer = T.glUnmapBufferOES; T.glTexStorage2DARB = T.glTexStorage2DEXT; T.glTexStorage2D = T.glTexStorage2DEXT;
		const V = this.T;
		for (const n of ['GenVertexArrays', 'DeleteVertexArrays', 'BindVertexArray', 'IsVertexArray']) if (V[`gl${n}OES`]) T[`gl${n}APPLE`] = V[`gl${n}OES`];
		for (const [k, fn] of Object.entries(T)) e.register(k, fn);
		Object.assign(this.T, T);
	}

	mapBuf(t, r, off, len, access) {
		const old = this.maps.get(r);
		if (old) { this.e.free(old.p); this.maps.delete(r); }
		const p = this.e.malloc(Math.max(1, len));
		// what is there now, unless the game said it overwrites it all (WebGL 2 can read buffers back)
		if (!(access & (MAP_INVALIDATE_RANGE_BIT | MAP_INVALIDATE_BUFFER_BIT)) && len) {
			if (r.shadow && off + len <= r.shadow.length) this.M.HEAPU8.set(r.shadow.subarray(off, off + len), p);
			else {
				const gl = this.gl;
				gl.bindBuffer(0x8F36, r.obj);
				gl.getBufferSubData(0x8F36, off, this.M.HEAPU8, p, len);
				gl.bindBuffer(0x8F36, null);
			}
		}
		this.maps.set(r, { p, off, len, access });
		return p;
	}
}
