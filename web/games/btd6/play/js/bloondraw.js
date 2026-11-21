// 2D displays (bloons, darts…) in one instanced draw per sprite page: per
// instance its world position, sprite, tint, turn and scale; the sprites'
// quads and UVs live in a float texture (2 texels each). The sprites face
// the camera (the camera's own tilt), like the game's 2D displays.
import { ATTR } from "./gl.js";

const VS = `
uniform mat4 u_vp; uniform vec3 u_right, u_up; uniform highp sampler2D u_sprites;
in vec4 a_inst0; // world x, world y, world z, sprite index
in vec4 a_inst1; // r, g, b, a tint
in vec4 a_inst2; // turn (degrees, counter-clockwise on screen), scale x, scale y
out vec2 v_uv; out vec4 v_tint;
void main() {
	int s = int(a_inst0.w);
	vec4 quad = texelFetch(u_sprites, ivec2(s * 2, 0), 0), uvr = texelFetch(u_sprites, ivec2(s * 2 + 1, 0), 0);
	vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
	vec2 p = mix(quad.xy, quad.zw, c) * a_inst2.yz;
	float r = radians(a_inst2.x), cs = cos(r), sn = sin(r);
	p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
	v_uv = mix(uvr.xy, uvr.zw, c); v_tint = a_inst1;
	gl_Position = u_vp * vec4(a_inst0.xyz + u_right * p.x + u_up * p.y, 1.0);
}`;
const FS = `
uniform sampler2D u_tex; in vec2 v_uv; in vec4 v_tint; out vec4 o;
void main() { o = texture(u_tex, v_uv) * v_tint; if (o.a <= 0.0) discard; }`;

export const STRIDE = 12;

export class BloonDraw {
	constructor(G, pack) {
		const gl = G.gl;
		this.G = G;
		this.pack = pack;
		this.prog = G.program(VS, FS, "bloons");
		const sp = pack.ix.sprites, table = new Float32Array(sp.length * 8);
		sp.forEach((s, i) => { table.set(s.quad, i * 8); table.set(s.uv, i * 8 + 4); });
		this.pageOf = Uint8Array.from(sp, (s) => s.page);
		this.spriteTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.spriteTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, sp.length * 2, 1, 0, gl.RGBA, gl.FLOAT, table);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		this.cap = 0;
		this.vao = gl.createVertexArray();
		this.buf = gl.createBuffer();
		this.pageN = new Uint32Array(pack.pages.length + 1);
		this.at = new Uint32Array(pack.pages.length);
		this.grow(4096);
	}
	grow(n) {
		const gl = this.G.gl, B = STRIDE * 4;
		this.cap = n;
		this.data = new Float32Array(n * STRIDE);
		this.sorted = new Float32Array(n * STRIDE);
		gl.bindVertexArray(this.vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
		gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
		gl.enableVertexAttribArray(ATTR.inst0); gl.vertexAttribPointer(ATTR.inst0, 4, gl.FLOAT, false, B, 0); gl.vertexAttribDivisor(ATTR.inst0, 1);
		gl.enableVertexAttribArray(ATTR.inst1); gl.vertexAttribPointer(ATTR.inst1, 4, gl.FLOAT, false, B, 16); gl.vertexAttribDivisor(ATTR.inst1, 1);
		gl.enableVertexAttribArray(ATTR.inst2); gl.vertexAttribPointer(ATTR.inst2, 4, gl.FLOAT, false, B, 32); gl.vertexAttribDivisor(ATTR.inst2, 1);
		gl.bindVertexArray(null);
	}
	// fill(data) writes instances (STRIDE floats each, back to front) and
	// returns how many; they're drawn page by page, in order within a page
	draw(vp, right, up, count, fill) {
		if (count > this.cap) this.grow(Math.max(count, this.cap * 2));
		const n = fill(this.data);
		if (!n) return;
		const gl = this.G.gl, u = this.prog.u, pages = this.pack.pages, pn = this.pageN, d = this.data;
		let out = d;
		if (pages.length > 1) {
			pn.fill(0);
			for (let k = 0; k < n; k++) pn[this.pageOf[d[k * STRIDE + 3]] + 1]++;
			for (let p = 0; p < pages.length; p++) pn[p + 1] += pn[p];
			const at = this.at, s = this.sorted;
			for (let p = 0; p < pages.length; p++) at[p] = pn[p];
			for (let k = 0; k < n; k++) {
				const p = this.pageOf[d[k * STRIDE + 3]], o = at[p]++ * STRIDE, i = k * STRIDE;
				for (let j = 0; j < STRIDE; j++) s[o + j] = d[i + j];
			}
			out = s;
		} else { pn[0] = 0; pn[1] = n; }
		gl.useProgram(this.prog.p);
		gl.uniformMatrix4fv(u.u_vp, false, vp);
		gl.uniform3fv(u.u_right, right);
		gl.uniform3fv(u.u_up, up);
		gl.activeTexture(gl.TEXTURE0 + u["u_sprites#unit"]); gl.bindTexture(gl.TEXTURE_2D, this.spriteTex);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, out, 0, n * STRIDE);
		gl.disable(gl.DEPTH_TEST);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		gl.bindVertexArray(this.vao);
		for (let p = 0; p < pages.length; p++) {
			const a = pn[p], b = pn[p + 1];
			if (a === b) continue;
			gl.activeTexture(gl.TEXTURE0 + u["u_tex#unit"]); gl.bindTexture(gl.TEXTURE_2D, pages[p].t);
			for (const k of [ATTR.inst0, ATTR.inst1, ATTR.inst2]) gl.vertexAttribPointer(k, 4, gl.FLOAT, false, STRIDE * 4, (a * STRIDE + (k - ATTR.inst0) * 4) * 4);
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b - a);
		}
		for (const k of [ATTR.inst0, ATTR.inst1, ATTR.inst2]) gl.vertexAttribPointer(k, 4, gl.FLOAT, false, STRIDE * 4, (k - ATTR.inst0) * 16);
		gl.bindVertexArray(null);
		gl.disable(gl.BLEND);
		gl.enable(gl.DEPTH_TEST);
	}
}
