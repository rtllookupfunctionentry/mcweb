// WebGL2 layer: programs, the pack's textures (DXT uploaded as-is when the
// GPU has S3TC, else decoded) and meshes (res/m*.bin, see packer.mjs).
import { decodeDXT } from "./dxt.js";

export const ATTR = { pos: 0, normal: 1, color: 2, uv0: 3, uv1: 4, bones: 5, weights: 6, inst0: 8, inst1: 9, inst2: 10 };

export class GL {
	constructor(canvas) {
		const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, stencil: true, powerPreference: "high-performance", premultipliedAlpha: false });
		if (!gl) throw new Error("this browser has no WebGL2.");
		this.gl = gl;
		this.s3tc = gl.getExtension("WEBGL_compressed_texture_s3tc");
		gl.getExtension("EXT_color_buffer_float");
		this.white = this.rgbaTexture(1, 1, new Uint8Array([255, 255, 255, 255]));
	}
	program(vs, fs, name = "") {
		const gl = this.gl, p = gl.createProgram();
		for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
			const s = gl.createShader(type);
			gl.shaderSource(s, "#version 300 es\nprecision highp float;\nprecision highp int;\n" + src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader ${name}: ${gl.getShaderInfoLog(s)}`);
			gl.attachShader(p, s);
		}
		for (const [k, v] of Object.entries(ATTR)) gl.bindAttribLocation(p, v, `a_${k}`);
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program ${name}: ${gl.getProgramInfoLog(p)}`);
		const u = {};
		for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
			const info = gl.getActiveUniform(p, i), key = info.name.replace(/\[0\]$/, "");
			u[key] = gl.getUniformLocation(p, info.name);
		}
		// samplers in declaration order -> texture units
		gl.useProgram(p);
		let unit = 0;
		for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
			const info = gl.getActiveUniform(p, i);
			if (info.type === gl.SAMPLER_2D || info.type === gl.UNSIGNED_INT_SAMPLER_2D || info.type === gl.INT_SAMPLER_2D) { gl.uniform1i(u[info.name], unit); u[`${info.name}#unit`] = unit++; }
		}
		return { p, u, name };
	}
	rgbaTexture(w, h, data, { nearest = false, wrap = false, mips = false } = {}) {
		const gl = this.gl, t = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
		this.params(nearest, wrap, mips);
		return { t, w, h };
	}
	params(nearest, wrap, mips) {
		const gl = this.gl;
		if (mips) gl.generateMipmap(gl.TEXTURE_2D);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
	}
	// a pack texture entry + its file's bytes (ArrayBuffer) or ImageBitmap
	packTexture(e, data) {
		const gl = this.gl, wrap = e.wrap && e.wrap[0] === 0, nearest = e.filter === 0;
		if (data instanceof ImageBitmap) {
			const t = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, t);
			gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data);
			this.params(nearest, wrap, true);
			return { t, w: e.w, h: e.h };
		}
		const dxt5 = e.fmt === "DXT5", bytes = new Uint8Array(data);
		if (this.s3tc) {
			const t = gl.createTexture(), fmt = dxt5 ? this.s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT : this.s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT;
			gl.bindTexture(gl.TEXTURE_2D, t);
			let off = 0, levels = 0;
			for (let l = 0; l < e.mips; l++) {
				const w = Math.max(1, e.w >> l), h = Math.max(1, e.h >> l), size = Math.ceil(w / 4) * Math.ceil(h / 4) * (dxt5 ? 16 : 8);
				if (off + size > bytes.length) break;
				gl.compressedTexImage2D(gl.TEXTURE_2D, l, fmt, w, h, 0, bytes.subarray(off, off + size));
				off += size; levels++;
			}
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels - 1);
			this.params(nearest, wrap, false);
			if (levels > 1) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
			return { t, w: e.w, h: e.h };
		}
		return this.rgbaTexture(e.w, e.h, decodeDXT(bytes, e.w, e.h, dxt5), { nearest, wrap, mips: true });
	}
	// res/m*.bin -> { vao, count, submeshes, indexType, bindPoses, boneHashes, skinned }
	packMesh(buf) {
		const gl = this.gl, u32 = new Uint32Array(buf, 0, 6);
		if (u32[0] !== 0x314d5442) throw new Error("not a mesh");
		const n = u32[1], ni = u32[2], flags = u32[3], ns = u32[4], nb = u32[5];
		let off = 24;
		const take = (T, count) => { const a = new T(buf, off, count); off += (count * T.BYTES_PER_ELEMENT + 3) & ~3; return a; };
		const sm = take(Uint32Array, ns * 3), submeshes = [];
		for (let i = 0; i < ns; i++) submeshes.push({ first: sm[i * 3], count: sm[i * 3 + 1], base: sm[i * 3 + 2] });
		const bindPoses = take(Float32Array, nb * 16), boneHashes = take(Uint32Array, nb);
		const vao = gl.createVertexArray();
		gl.bindVertexArray(vao);
		const attr = (loc, arr, size, type, normalized = false, int = false) => {
			const b = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, b);
			gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
			gl.enableVertexAttribArray(loc);
			if (int) gl.vertexAttribIPointer(loc, size, type, 0, 0);
			else gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
		};
		const pos = take(Float32Array, n * 3);
		attr(ATTR.pos, pos, 3, gl.FLOAT);
		if (flags & 1) attr(ATTR.normal, take(Float32Array, n * 3), 3, gl.FLOAT);
		if (flags & 2) attr(ATTR.color, take(Uint8Array, n * 4), 4, gl.UNSIGNED_BYTE, true);
		else gl.vertexAttrib4f(ATTR.color, 1, 1, 1, 1);
		attr(ATTR.uv0, take(Float32Array, n * 2), 2, gl.FLOAT);
		if (flags & 4) attr(ATTR.uv1, take(Float32Array, n * 2), 2, gl.FLOAT);
		if (flags & 8) { attr(ATTR.bones, take(Uint8Array, n * 4), 4, gl.UNSIGNED_BYTE, false, true); attr(ATTR.weights, take(Float32Array, n * 4), 4, gl.FLOAT); }
		const idx = flags & 16 ? take(Uint32Array, ni) : take(Uint16Array, ni);
		const ib = gl.createBuffer();
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
		gl.bindVertexArray(null);
		// bounds for culling, in mesh space
		let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < n * 3; i += 3) for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
		return { vao, count: ni, submeshes, indexType: flags & 16 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, bindPoses, boneHashes, skinned: !!(flags & 8), min: mn, max: mx };
	}
}
