// Unity's file ID for a script class inside a DLL: the first 4 bytes of
// MD4("s\0\0\0" + namespace + class name), read as a little-endian int32.
// (Node's OpenSSL 3 has no MD4, so it's written out here.)

function md4(bytes) {
	const n = bytes.length;
	const padded = new Uint8Array(((n + 8) >> 6) * 64 + 64);
	padded.set(bytes);
	padded[n] = 0x80;
	const bits = n * 8;
	const view = new DataView(padded.buffer);
	view.setUint32(padded.length - 8, bits >>> 0, true);
	view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
	let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
	const rol = (x, s) => (x << s) | (x >>> (32 - s));
	const F = (x, y, z) => (x & y) | (~x & z);
	const G = (x, y, z) => (x & y) | (x & z) | (y & z);
	const H = (x, y, z) => x ^ y ^ z;
	const X = new Array(16);
	for (let off = 0; off < padded.length; off += 64) {
		for (let i = 0; i < 16; i++) X[i] = view.getUint32(off + i * 4, true);
		let [aa, bb, cc, dd] = [a, b, c, d];
		for (const i of [0, 4, 8, 12]) {
			a = rol((a + F(b, c, d) + X[i]) | 0, 3); d = rol((d + F(a, b, c) + X[i + 1]) | 0, 7);
			c = rol((c + F(d, a, b) + X[i + 2]) | 0, 11); b = rol((b + F(c, d, a) + X[i + 3]) | 0, 19);
		}
		for (const i of [0, 1, 2, 3]) {
			a = rol((a + G(b, c, d) + X[i] + 0x5a827999) | 0, 3); d = rol((d + G(a, b, c) + X[i + 4] + 0x5a827999) | 0, 5);
			c = rol((c + G(d, a, b) + X[i + 8] + 0x5a827999) | 0, 9); b = rol((b + G(c, d, a) + X[i + 12] + 0x5a827999) | 0, 13);
		}
		for (const i of [0, 2, 1, 3]) {
			a = rol((a + H(b, c, d) + X[i] + 0x6ed9eba1) | 0, 3); d = rol((d + H(a, b, c) + X[i + 8] + 0x6ed9eba1) | 0, 9);
			c = rol((c + H(d, a, b) + X[i + 4] + 0x6ed9eba1) | 0, 11); b = rol((b + H(c, d, a) + X[i + 12] + 0x6ed9eba1) | 0, 15);
		}
		a = (a + aa) | 0; b = (b + bb) | 0; c = (c + cc) | 0; d = (d + dd) | 0;
	}
	const out = new DataView(new ArrayBuffer(16));
	[a, b, c, d].forEach((v, i) => out.setUint32(i * 4, v >>> 0, true));
	return out;
}

export function scriptFileId(namespace, name) {
	const text = "s\0\0\0" + (namespace || "") + name;
	return md4(new TextEncoder().encode(text)).getInt32(0, true);
}

export function md4Hex(text) {
	const v = md4(new TextEncoder().encode(text));
	return [...new Uint8Array(v.buffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
