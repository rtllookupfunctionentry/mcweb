// DXT1/DXT5 blocks -> RGBA8, for GPUs without S3TC (some ARM Chromebooks).
function c565(c, p, o) { p[o] = ((c >> 11) & 31) * 255 / 31 | 0; p[o + 1] = ((c >> 5) & 63) * 255 / 63 | 0; p[o + 2] = (c & 31) * 255 / 31 | 0; p[o + 3] = 255; }

export function decodeDXT(src, w, h, dxt5) {
	const out = new Uint8Array(w * h * 4), pal = new Uint8Array(16), apal = new Uint8Array(8);
	const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4), bs = dxt5 ? 16 : 8;
	for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
		let s = (by * bw + bx) * bs, alo = 0, ahi = 0;
		if (dxt5) {
			const a0 = src[s], a1 = src[s + 1];
			apal[0] = a0; apal[1] = a1;
			if (a0 > a1) for (let i = 1; i < 7; i++) apal[i + 1] = ((7 - i) * a0 + i * a1) / 7 | 0;
			else { for (let i = 1; i < 5; i++) apal[i + 1] = ((5 - i) * a0 + i * a1) / 5 | 0; apal[6] = 0; apal[7] = 255; }
			alo = src[s + 2] | (src[s + 3] << 8) | (src[s + 4] << 16); ahi = src[s + 5] | (src[s + 6] << 8) | (src[s + 7] << 16);
			s += 8;
		}
		const k0 = src[s] | (src[s + 1] << 8), k1 = src[s + 2] | (src[s + 3] << 8);
		c565(k0, pal, 0); c565(k1, pal, 4);
		if (k0 > k1 || dxt5) for (let k = 0; k < 3; k++) { pal[8 + k] = (2 * pal[k] + pal[4 + k]) / 3 | 0; pal[12 + k] = (pal[k] + 2 * pal[4 + k]) / 3 | 0; }
		else for (let k = 0; k < 3; k++) { pal[8 + k] = (pal[k] + pal[4 + k]) >> 1; pal[12 + k] = 0; }
		pal[11] = 255; pal[15] = k0 > k1 || dxt5 ? 255 : 0;
		const bits = src[s + 4] | (src[s + 5] << 8) | (src[s + 6] << 16) | (src[s + 7] << 24);
		for (let i = 0; i < 16; i++) {
			const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2);
			if (x >= w || y >= h) continue;
			const p = ((bits >>> (2 * i)) & 3) * 4, o = (y * w + x) * 4;
			out[o] = pal[p]; out[o + 1] = pal[p + 1]; out[o + 2] = pal[p + 2];
			out[o + 3] = dxt5 ? apal[i < 8 ? (alo >> (3 * i)) & 7 : (ahi >> (3 * (i - 8))) & 7] : pal[p + 3];
		}
	}
	return out;
}
