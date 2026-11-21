// Reads Unity's UnityFS asset bundles (the game's Addressables bundles)
// without loading them whole: the block table is read once, and data blocks
// are LZ4-decompressed on demand (a few cached), so pulling a few objects out
// of the 885 MB asset_references bundle reads only their blocks.
import fs from "node:fs";

// LZ4 block format (no frame); `out` is sized to the known output length.
export function lz4(src, out, s = 0, end = src.length) {
	let o = 0;
	while (s < end) {
		const token = src[s++];
		let lit = token >> 4;
		if (lit === 15) { let x; do { x = src[s++]; lit += x; } while (x === 255); }
		src.copy(out, o, s, s + lit); s += lit; o += lit;
		if (s >= end) break;
		const off = src[s] | (src[s + 1] << 8); s += 2;
		let len = token & 15;
		if (len === 15) { let x; do { x = src[s++]; len += x; } while (x === 255); }
		len += 4;
		let from = o - off;
		if (off >= len) { out.copy(out, o, from, from + len); o += len; }
		else while (len-- > 0) out[o++] = out[from++];
	}
	if (o !== out.length) throw new Error(`lz4: wrote ${o} of ${out.length}`);
	return out;
}

function decompress(kind, src, size) {
	if (kind === 0) return src;
	if (kind === 2 || kind === 3) return lz4(src, Buffer.allocUnsafe(size));
	throw new Error(`bundle compression ${kind} not supported (LZMA)`);
}

export class Bundle {
	constructor(path) {
		this.path = path;
		this.fd = fs.openSync(path, "r");
		const head = this.read(0, 512);
		let o = 0;
		const cstr = () => { const e = head.indexOf(0, o); const s = head.toString("latin1", o, e); o = e + 1; return s; };
		if (cstr() !== "UnityFS") throw new Error(`${path}: not a UnityFS bundle`);
		const version = head.readUInt32BE(o); o += 4;
		cstr(); this.unityRevision = cstr();
		const total = Number(head.readBigUInt64BE(o)); o += 8;
		const cSize = head.readUInt32BE(o), uSize = head.readUInt32BE(o + 4), flags = head.readUInt32BE(o + 8); o += 12;
		if (version >= 7) o = (o + 15) & ~15;
		const infoAt = flags & 0x80 ? total - cSize : o;
		const info = decompress(flags & 0x3f, this.read(infoAt, cSize), uSize);
		let p = 16; // hash
		const nBlocks = info.readInt32BE(p); p += 4;
		this.blocks = [];
		let dataAt = flags & 0x80 ? o : o + cSize;
		if (flags & 0x200) dataAt = (dataAt + 15) & ~15;
		let u = 0;
		for (let i = 0; i < nBlocks; i++) {
			const us = info.readUInt32BE(p), cs = info.readUInt32BE(p + 4), bf = info.readUInt16BE(p + 8); p += 10;
			this.blocks.push({ u, us, at: dataAt, cs, kind: bf & 0x3f });
			u += us; dataAt += cs;
		}
		const nNodes = info.readInt32BE(p); p += 4;
		this.nodes = [];
		for (let i = 0; i < nNodes; i++) {
			const offset = Number(info.readBigInt64BE(p)), size = Number(info.readBigInt64BE(p + 8)), nf = info.readUInt32BE(p + 16); p += 20;
			const e = info.indexOf(0, p); const name = info.toString("utf8", p, e); p = e + 1;
			this.nodes.push({ name, offset, size, flags: nf });
		}
		this.cache = new Map(); // block index -> Buffer (small LRU)
	}
	read(at, len) {
		const b = Buffer.allocUnsafe(len);
		const n = fs.readSync(this.fd, b, 0, len, at);
		return n === len ? b : b.subarray(0, n);
	}
	block(i) {
		let b = this.cache.get(i);
		if (b) { this.cache.delete(i); this.cache.set(i, b); return b; }
		const k = this.blocks[i];
		b = decompress(k.kind, this.read(k.at, k.cs), k.us);
		this.cache.set(i, b);
		if (this.cache.size > 48) this.cache.delete(this.cache.keys().next().value);
		return b;
	}
	// `len` bytes at uncompressed offset `at` of the bundle's data stream
	slice(at, len) {
		let i = this.findBlock(at);
		const first = this.blocks[i];
		if (at + len <= first.u + first.us) return this.block(i).subarray(at - first.u, at - first.u + len);
		const out = Buffer.allocUnsafe(len);
		let w = 0;
		while (w < len) {
			const k = this.blocks[i], b = this.block(i), from = at + w - k.u, n = Math.min(len - w, k.us - from);
			b.copy(out, w, from, from + n); w += n; i++;
		}
		return out;
	}
	findBlock(at) {
		let lo = 0, hi = this.blocks.length - 1;
		while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.blocks[mid].u <= at) lo = mid; else hi = mid - 1; }
		return lo;
	}
	// A node's bytes as a random-access view: { size, slice(at, len) }
	file(name) {
		const n = this.nodes.find((x) => x.name === name);
		if (!n) throw new Error(`${this.path}: no ${name}`);
		return { name, size: n.size, slice: (at, len) => this.slice(n.offset + at, len) };
	}
	close() { fs.closeSync(this.fd); this.cache.clear(); }
}
