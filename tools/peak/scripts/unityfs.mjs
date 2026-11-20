// Reads and writes UnityFS asset bundles (Unity 6, format 8). Used to cut
// PEAK's map bundles (32 maps, 2 GB each) down to the maps the browser
// version keeps, so AssetRipper and the game file stay small.
//
//   node scripts/unityfs.mjs list <bundle>
//   node scripts/unityfs.mjs keep <bundle> <out> <map number>[,<map number>...]
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { decodeObject, encodeObject, readMetadata } from "./serialized.mjs";

// LZ4 block format (no frame).
export function lz4Decompress(src, outSize) {
	const out = Buffer.allocUnsafe(outSize);
	let s = 0, o = 0;
	while (s < src.length) {
		const token = src[s++];
		let lit = token >> 4;
		if (lit === 15) { let b; do { b = src[s++]; lit += b; } while (b === 255); }
		src.copy(out, o, s, s + lit); s += lit; o += lit;
		if (s >= src.length) break;
		const off = src[s] | (src[s + 1] << 8); s += 2;
		let len = token & 15;
		if (len === 15) { let b; do { b = src[s++]; len += b; } while (b === 255); }
		len += 4;
		let from = o - off;
		if (off >= len) { out.copy(out, o, from, from + len); o += len; }
		else for (let i = 0; i < len; i++) out[o++] = out[from++];
	}
	if (o !== outSize) throw new Error(`lz4: got ${o} bytes, expected ${outSize}`);
	return out;
}

function cstr(buf, at) { const end = buf.indexOf(0, at); return [buf.toString("utf8", at, end), end + 1]; }

export function readBundle(file) {
	const fd = fs.openSync(file, "r");
	const head = Buffer.alloc(256);
	fs.readSync(fd, head, 0, 256, 0);
	let p;
	let sig; [sig, p] = cstr(head, 0);
	if (sig !== "UnityFS") throw new Error(`${file}: not a UnityFS bundle`);
	const version = head.readUInt32BE(p); p += 4;
	let player, engine; [player, p] = cstr(head, p); [engine, p] = cstr(head, p);
	const size = Number(head.readBigInt64BE(p)); p += 8;
	const ciSize = head.readUInt32BE(p), uiSize = head.readUInt32BE(p + 4), flags = head.readUInt32BE(p + 8); p += 12;
	if (version >= 7) p = (p + 15) & ~15;
	if (flags & 0x80) throw new Error("blocks info at the end: not handled");
	const ci = Buffer.alloc(ciSize);
	fs.readSync(fd, ci, 0, ciSize, p);
	const comp = flags & 0x3f;
	const info = comp === 0 ? ci : lz4Decompress(ci, uiSize);
	let q = 16;
	const blockCount = info.readInt32BE(q); q += 4;
	const blocks = [];
	let dataAt = p + ciSize;
	if (flags & 0x200) dataAt = (dataAt + 15) & ~15;
	let uoff = 0;
	for (let i = 0; i < blockCount; i++) {
		const u = info.readUInt32BE(q), c = info.readUInt32BE(q + 4), f = info.readUInt16BE(q + 8); q += 10;
		blocks.push({ u, c, f, at: dataAt, uoff }); dataAt += c; uoff += u;
	}
	const nodeCount = info.readInt32BE(q); q += 4;
	const nodes = [];
	for (let i = 0; i < nodeCount; i++) {
		const offset = Number(info.readBigInt64BE(q)), nsize = Number(info.readBigInt64BE(q + 8)), nflags = info.readUInt32BE(q + 16); q += 20;
		let name; [name, q] = cstr(info, q);
		nodes.push({ offset, size: nsize, flags: nflags, name });
	}
	return { fd, version, player, engine, size, flags, blocks, nodes };
}

// Streams one node's bytes (decompressing the blocks it spans) to a callback.
export function readNode(bundle, node, onChunk) {
	let left = node.size, pos = node.offset;
	for (const b of bundle.blocks) {
		if (left <= 0) break;
		if (b.uoff + b.u <= pos) continue;
		const raw = Buffer.alloc(b.c);
		fs.readSync(bundle.fd, raw, 0, b.c, b.at);
		const kind = b.f & 0x3f;
		const data = kind === 0 ? raw : lz4Decompress(raw, b.u);
		const start = pos - b.uoff, take = Math.min(b.u - start, left);
		onChunk(data.subarray(start, start + take));
		pos += take; left -= take;
	}
}

// Writes a new bundle with only the given nodes, stored uncompressed (in
// 128 KB blocks, as Unity does).
// patches: { nodeName: [{ at, bytes }] } overwrites bytes inside a node
// (offsets from the node's start) as it is copied.
export function writeBundle(bundle, keep, out, patches = {}) {
	const BLOCK = 128 * 1024;
	const total = keep.reduce((n, k) => n + k.size, 0);
	const blocks = [];
	for (let left = total; left > 0; left -= BLOCK) blocks.push(Math.min(BLOCK, left));
	const parts = [Buffer.alloc(16), int32(blocks.length)];
	for (const u of blocks) { const b = Buffer.alloc(10); b.writeUInt32BE(u); b.writeUInt32BE(u, 4); b.writeUInt16BE(0, 8); parts.push(b); }
	parts.push(int32(keep.length));
	let offset = 0;
	for (const k of keep) {
		const b = Buffer.alloc(20); b.writeBigInt64BE(BigInt(offset)); b.writeBigInt64BE(BigInt(k.size), 8); b.writeUInt32BE(k.flags, 16);
		parts.push(b, Buffer.from(k.name + "\0", "utf8")); offset += k.size;
	}
	const info = Buffer.concat(parts);
	const flags = 0x40; // blocks info and directory together, uncompressed
	const strings = Buffer.from(`UnityFS\0`, "latin1");
	const ver = Buffer.alloc(4); ver.writeUInt32BE(bundle.version);
	const names = Buffer.from(`${bundle.player}\0${bundle.engine}\0`, "latin1");
	let headLen = strings.length + 4 + names.length + 8 + 12;
	if (bundle.version >= 7) headLen = (headLen + 15) & ~15;
	const head = Buffer.alloc(headLen);
	let p = 0;
	strings.copy(head, p); p += strings.length; ver.copy(head, p); p += 4; names.copy(head, p); p += names.length;
	head.writeBigInt64BE(BigInt(headLen + info.length + total), p); p += 8;
	head.writeUInt32BE(info.length, p); head.writeUInt32BE(info.length, p + 4); head.writeUInt32BE(flags, p + 8);
	const fd = fs.openSync(out, "w");
	fs.writeSync(fd, head); fs.writeSync(fd, info);
	for (const k of keep) {
		const list = patches[k.name] || [];
		let pos = 0;
		readNode(bundle, k, (chunk) => {
			for (const { at, bytes } of list) {
				const from = Math.max(at, pos), to = Math.min(at + bytes.length, pos + chunk.length);
				if (from < to) { chunk = Buffer.from(chunk); bytes.copy(chunk, from - pos, from - at, to - at); }
			}
			fs.writeSync(fd, chunk);
			pos += chunk.length;
		});
	}
	fs.closeSync(fd);
}
function int32(n) { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; }

// The nodes that map N needs. Unity writes a scene bundle in build order, and
// each scene's .sharedAssets holds only the assets no earlier scene used, so
// scene N needs the .sharedAssets (and .resource/.resS) of every scene up to
// and including itself, plus its own scene file. The first scene of a bundle
// (the one with the big .sharedAssets) needs only its own files.
export function mapNodes(bundle, maps) {
	const want = new Set(maps.map(String));
	const number = (n) => /^BuildPlayer-[^_]+_(\d+)(\.|$)/.exec(n.name)?.[1];
	const order = bundle.nodes.filter((n) => n.name.endsWith(".sharedAssets")).map(number);
	const last = Math.max(...[...want].map((m) => order.indexOf(m)));
	if (last < 0) throw new Error(`maps ${maps.join(",")} aren't in this bundle`);
	const needed = new Set(order.slice(0, last + 1));
	return bundle.nodes.filter((n) => {
		const m = number(n);
		if (!m) return true;
		if (/\.(sharedAssets|resource|resS)$/.test(n.name)) return needed.has(m);
		return want.has(m);
	});
}

// The bundle's AssetBundle object (in its first .sharedAssets) lists every
// scene in m_Container; AssetRipper and Unity expect only the scenes the
// bundle has. Returns the patches that rewrite it, in place (it only shrinks),
// to list the kept maps.
export function sceneListPatches(bundle, maps) {
	const want = new Set(maps.map(String));
	const read = (node, off, size) => { const parts = []; readNode(bundle, { ...node, offset: node.offset + off, size }, (c) => parts.push(Buffer.from(c))); return Buffer.concat(parts); };
	for (const node of bundle.nodes.filter((n) => n.name.endsWith(".sharedAssets"))) {
		const head = read(node, 0, 48);
		const metaBuf = read(node, 0, Number(head.readBigUInt64BE(32)));
		const meta = readMetadata(metaBuf);
		const ab = meta.objects.find((o) => o.classID === 142);
		if (!ab) continue;
		const at = meta.dataOffset + ab.start;
		const buf = Buffer.alloc(at + ab.size);
		read(node, at, ab.size).copy(buf, at);
		const value = decodeObject(buf, meta, ab);
		const scene = (path) => /Level_(\d+)\.unity$/.exec(path)?.[1];
		value.m_Container = value.m_Container.filter((e) => want.has(scene(e.first)));
		value.m_SceneHashes = value.m_SceneHashes.filter((e) => want.has(scene(e.first)));
		const data = encodeObject(meta, ab, value);
		if (data.length > ab.size) throw new Error("scene list grew");
		const size = Buffer.alloc(4); size.writeUInt32LE(data.length);
		return { [node.name]: [{ at, bytes: data }, { at: ab.entryAt + 16, bytes: size }] };
	}
	throw new Error("no AssetBundle object in the bundle");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [cmd, file, out, list] = process.argv.slice(2);
	const b = readBundle(file);
	if (cmd === "list") {
		console.log(`${b.player} ${b.engine} flags 0x${b.flags.toString(16)} blocks ${b.blocks.length}`);
		for (const n of b.nodes) console.log(`${(n.size / 1048576).toFixed(1).padStart(8)} MB  flags ${n.flags}  ${n.name}`);
	} else if (cmd === "keep") {
		const maps = list.split(",");
		const keep = mapNodes(b, maps);
		writeBundle(b, keep, out, sceneListPatches(b, maps));
		console.log(`kept ${keep.length} of ${b.nodes.length} files: ${keep.map((n) => n.name).join(", ")}`);
	}
}
