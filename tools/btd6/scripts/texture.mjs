// Texture2D objects: their pixels in the game's own format, plus decoders
// (DXT1/DXT5 to RGBA, for previews and for GPUs without S3TC) and a small
// PNG writer. Unity stores rows bottom first; nothing here flips them, so
// uploading them as they are matches the meshes' UVs.
import zlib from "node:zlib";

export const FORMAT = { 1: "Alpha8", 2: "ARGB4444", 3: "RGB24", 4: "RGBA32", 5: "ARGB32", 7: "RGB565", 10: "DXT1", 12: "DXT5", 13: "RGBA4444", 25: "BC7", 63: "R8" };
const BLOCK = { 10: 8, 12: 16, 25: 16 };
const PIXEL = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4, 7: 2, 13: 2, 63: 1 };

// bytes of mip `level` (and its size) inside the texture's data
export function mipBytes(fmt, w, h, level) {
	let off = 0;
	for (let l = 0; ; l++) {
		const mw = Math.max(1, w >> l), mh = Math.max(1, h >> l);
		const size = BLOCK[fmt] ? Math.ceil(mw / 4) * Math.ceil(mh / 4) * BLOCK[fmt] : mw * mh * PIXEL[fmt];
		if (l === level) return { off, size, w: mw, h: mh };
		off += size;
	}
}

// { name, width, height, format (Unity id), mips, data (all mips), wrap, filter }
export function readTexture(A, ref) {
	const t = A.read(ref);
	let data = t["image data"];
	if (!data.length && t.m_StreamData.size) data = ref.sf.stream(t.m_StreamData, ref.sf.bundle);
	if (!FORMAT[t.m_TextureFormat]) throw new Error(`texture ${t.m_Name}: format ${t.m_TextureFormat}`);
	const ts = t.m_TextureSettings;
	return { name: t.m_Name, width: t.m_Width, height: t.m_Height, format: t.m_TextureFormat, mips: t.m_MipCount, data, wrapU: ts.m_WrapU, wrapV: ts.m_WrapV, filter: ts.m_FilterMode, linear: t.m_ColorSpace === 0 };
}

function color565(c, out, o) { out[o] = ((c >> 11) & 31) * 255 / 31 | 0; out[o + 1] = ((c >> 5) & 63) * 255 / 63 | 0; out[o + 2] = (c & 31) * 255 / 31 | 0; }

function bc1Block(src, s, out, w, x0, y0, h, alphaFromBc3) {
	const c0 = src[s] | (src[s + 1] << 8), c1 = src[s + 2] | (src[s + 3] << 8);
	const pal = new Uint8Array(16);
	color565(c0, pal, 0); color565(c1, pal, 4);
	pal[3] = pal[7] = pal[11] = 255; pal[15] = 255;
	if (c0 > c1 || alphaFromBc3) {
		for (let k = 0; k < 3; k++) { pal[8 + k] = (2 * pal[k] + pal[4 + k]) / 3 | 0; pal[12 + k] = (pal[k] + 2 * pal[4 + k]) / 3 | 0; }
	} else {
		for (let k = 0; k < 3; k++) { pal[8 + k] = (pal[k] + pal[4 + k]) >> 1; pal[12 + k] = 0; }
		pal[15] = 0;
	}
	const bits = src[s + 4] | (src[s + 5] << 8) | (src[s + 6] << 16) | (src[s + 7] << 24);
	for (let i = 0; i < 16; i++) {
		const x = x0 + (i & 3), y = y0 + (i >> 2);
		if (x >= w || y >= h) continue;
		const p = ((bits >>> (2 * i)) & 3) * 4, o = (y * w + x) * 4;
		out[o] = pal[p]; out[o + 1] = pal[p + 1]; out[o + 2] = pal[p + 2];
		if (!alphaFromBc3) out[o + 3] = pal[p + 3];
	}
}

function bc3Alpha(src, s, out, w, x0, y0, h) {
	const a0 = src[s], a1 = src[s + 1], pal = [a0, a1];
	if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7 | 0);
	else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5 | 0); pal.push(0, 255); }
	let bits = 0n;
	for (let i = 0; i < 6; i++) bits |= BigInt(src[s + 2 + i]) << BigInt(8 * i);
	for (let i = 0; i < 16; i++) {
		const x = x0 + (i & 3), y = y0 + (i >> 2);
		if (x >= w || y >= h) continue;
		out[(y * w + x) * 4 + 3] = pal[Number((bits >> BigInt(3 * i)) & 7n)];
	}
}

// RGBA8 pixels of one mip
export function toRGBA(tex, level = 0) {
	const { off, size, w, h } = mipBytes(tex.format, tex.width, tex.height, level);
	const src = tex.data.subarray(off, off + size), out = new Uint8Array(w * h * 4);
	const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
	switch (tex.format) {
		case 10: for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) bc1Block(src, (by * bw + bx) * 8, out, w, bx * 4, by * 4, h, false); break;
		case 12: for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) { const s = (by * bw + bx) * 16; bc3Alpha(src, s, out, w, bx * 4, by * 4, h); bc1Block(src, s + 8, out, w, bx * 4, by * 4, h, true); } break;
		case 4: out.set(src); break;
		case 5: for (let i = 0; i < w * h; i++) { out[i * 4] = src[i * 4 + 1]; out[i * 4 + 1] = src[i * 4 + 2]; out[i * 4 + 2] = src[i * 4 + 3]; out[i * 4 + 3] = src[i * 4]; } break;
		case 3: for (let i = 0; i < w * h; i++) { out[i * 4] = src[i * 3]; out[i * 4 + 1] = src[i * 3 + 1]; out[i * 4 + 2] = src[i * 3 + 2]; out[i * 4 + 3] = 255; } break;
		case 1: for (let i = 0; i < w * h; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = 255; out[i * 4 + 3] = src[i]; } break;
		case 63: for (let i = 0; i < w * h; i++) { out[i * 4] = src[i]; out[i * 4 + 1] = out[i * 4 + 2] = 0; out[i * 4 + 3] = 255; } break;
		case 7: for (let i = 0; i < w * h; i++) { color565(src[i * 2] | (src[i * 2 + 1] << 8), out, i * 4); out[i * 4 + 3] = 255; } break;
		// 16-bit 4444: RGBA4444 is r in the top nibble, ARGB4444 a
		case 13: case 2: for (let i = 0; i < w * h; i++) {
			const c = src[i * 2] | (src[i * 2 + 1] << 8), n = [(c >> 12) & 15, (c >> 8) & 15, (c >> 4) & 15, c & 15].map((v) => v * 17);
			const [r, g, b, a] = tex.format === 13 ? n : [n[1], n[2], n[3], n[0]];
			out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = a;
		} break;
		default: throw new Error(`toRGBA: format ${FORMAT[tex.format] || tex.format}`);
	}
	return { w, h, rgba: out };
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(b) { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
function chunk(type, data) {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}
// PNG (8-bit RGBA, or RGB when every pixel is opaque); rows as given
export function encodePNG(w, h, rgba, { flipY = false } = {}) {
	let opaque = true;
	for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
	const ch = opaque ? 3 : 4, stride = w * ch;
	const raw = Buffer.alloc((stride + 1) * h);
	const row = Buffer.alloc(stride), prev = Buffer.alloc(stride);
	for (let y = 0; y < h; y++) {
		const sy = flipY ? h - 1 - y : y;
		for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) row[x * ch + k] = rgba[(sy * w + x) * 4 + k];
		// Paeth filter on every row: good for both photos and flat art
		const o = y * (stride + 1);
		raw[o] = 4;
		for (let i = 0; i < stride; i++) {
			const a = i >= ch ? row[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
			const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
			raw[o + 1 + i] = row[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
		}
		row.copy(prev);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
