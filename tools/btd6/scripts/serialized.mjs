// Reads a Unity SerializedFile (the CAB-* files inside a bundle, format 22)
// and its objects through their type trees, so every field is read as the
// game wrote it without per-class code. Only the objects asked for are read.
// Type-tree names at offsets with the top bit set come from Unity's common
// strings table, taken from the player's own UnityPlayer.dll.
import fs from "node:fs";
import path from "node:path";

let COMMON = null;
export function commonStrings(gameDir) {
	if (COMMON) return COMMON;
	const b = fs.readFileSync(path.join(gameDir, "UnityPlayer.dll"));
	const k = b.indexOf(Buffer.from("AABB\0AnimationClip\0AnimationCurve\0", "latin1"));
	if (k < 0) throw new Error("UnityPlayer.dll: no common strings table");
	COMMON = new Map();
	for (let o = k; b[o] !== 0;) { const e = b.indexOf(0, o); COMMON.set(o - k, b.toString("latin1", o, e)); o = e + 1; }
	return COMMON;
}

class Cur {
	constructor(b, o = 0, le = true) { this.b = b; this.o = o; this.le = le; }
	u8() { return this.b[this.o++]; }
	i16() { const v = this.le ? this.b.readInt16LE(this.o) : this.b.readInt16BE(this.o); this.o += 2; return v; }
	u16() { const v = this.le ? this.b.readUInt16LE(this.o) : this.b.readUInt16BE(this.o); this.o += 2; return v; }
	i32() { const v = this.le ? this.b.readInt32LE(this.o) : this.b.readInt32BE(this.o); this.o += 4; return v; }
	u32() { const v = this.le ? this.b.readUInt32LE(this.o) : this.b.readUInt32BE(this.o); this.o += 4; return v; }
	i64() { const v = this.le ? this.b.readBigInt64LE(this.o) : this.b.readBigInt64BE(this.o); this.o += 8; return v; }
	cstr() { const e = this.b.indexOf(0, this.o); const s = this.b.toString("utf8", this.o, e); this.o = e + 1; return s; }
	bytes(n) { const v = this.b.subarray(this.o, this.o + n); this.o += n; return v; }
	align() { this.o = (this.o + 3) & ~3; }
}

const PRIM = {
	bool: [1, (c) => c.u8() !== 0], char: [1, (c) => c.u8()], SInt8: [1, (c) => c.b.readInt8(c.o++)], UInt8: [1, (c) => c.u8()],
	SInt16: [2, (c) => c.i16()], short: [2, (c) => c.i16()], UInt16: [2, (c) => c.u16()], "unsigned short": [2, (c) => c.u16()],
	SInt32: [4, (c) => c.i32()], int: [4, (c) => c.i32()], UInt32: [4, (c) => c.u32()], "unsigned int": [4, (c) => c.u32()], "Type*": [4, (c) => c.i32()],
	SInt64: [8, (c) => c.i64()], "long long": [8, (c) => c.i64()], UInt64: [8, (c) => { const v = c.b.readBigUInt64LE(c.o); c.o += 8; return v; }],
	"unsigned long long": [8, (c) => { const v = c.b.readBigUInt64LE(c.o); c.o += 8; return v; }], FileSize: [8, (c) => { const v = c.b.readBigUInt64LE(c.o); c.o += 8; return v; }],
	float: [4, (c) => { const v = c.b.readFloatLE(c.o); c.o += 4; return v; }], double: [8, (c) => { const v = c.b.readDoubleLE(c.o); c.o += 8; return v; }],
};
// Typed views for big primitive arrays (vertex data, curves, indexes)
const TYPED = { float: Float32Array, SInt32: Int32Array, int: Int32Array, UInt32: Uint32Array, "unsigned int": Uint32Array, UInt16: Uint16Array, "unsigned short": Uint16Array, SInt16: Int16Array };
const ALIGN = 0x4000;

function readTree(c, version, common) {
	const n = c.i32(), sbs = c.i32(), size = version >= 19 ? 32 : 24;
	const at = c.o, strs = c.b.subarray(at + n * size, at + n * size + sbs);
	const name = (off) => off & 0x80000000 ? common.get(off & 0x7fffffff) ?? `?${off & 0x7fffffff}` : strs.toString("utf8", off, strs.indexOf(0, off));
	const nodes = [];
	for (let i = 0; i < n; i++) {
		const v = c.u16(), level = c.u8(), flags = c.u8(), ts = c.u32(), ns = c.u32(), byteSize = c.i32(); c.i32(); const meta = c.u32();
		if (version >= 19) c.i64();
		nodes.push({ type: name(ts), name: name(ns), level, isArray: (flags & 1) !== 0, byteSize, meta, v, kids: [] });
	}
	c.o = at + n * size + sbs;
	// level -> children
	const stack = [];
	for (const nd of nodes) {
		while (stack.length && stack[stack.length - 1].level >= nd.level) stack.pop();
		if (stack.length) stack[stack.length - 1].kids.push(nd);
		stack.push(nd);
	}
	return nodes[0];
}

export class SerializedFile {
	// src: { name, size, slice(at, len) } (a bundle node, or a whole file).
	// The player's own files (globalgamemanagers…) have no type trees: with
	// opts.noTrees their objects can still be listed and read with raw().
	constructor(src, gameDir, opts = {}) {
		this.src = src;
		this.name = src.name;
		const common = commonStrings(gameDir);
		const h = new Cur(src.slice(0, 48), 0, false);
		h.o = 8; const version = h.u32(); this.version = version;
		if (version < 22) throw new Error(`${src.name}: SerializedFile version ${version} (only 22+)`);
		h.o = 16; const le = h.u8() === 0; h.o = 20;
		const metaSize = h.u32(); h.i64(); this.dataOffset = Number(h.i64());
		const c = new Cur(src.slice(48, metaSize), 0, le);
		this.unityVersion = c.cstr(); c.i32();
		const typeTree = c.u8() !== 0;
		if (!typeTree && !opts.noTrees) throw new Error(`${src.name}: no type trees`);
		const readType = (isRef) => {
			const t = { classID: c.i32() };
			c.u8(); t.scriptTypeIndex = c.i16();
			if ((isRef && t.scriptTypeIndex >= 0) || t.classID === 114) t.scriptID = c.bytes(16);
			c.bytes(16);
			if (!typeTree) return t; // no tree, no dependencies, no names
			t.tree = readTree(c, version, common);
			if (isRef) { t.className = c.cstr(); t.ns = c.cstr(); t.asm = c.cstr(); }
			else { const n = c.i32(); c.o += 4 * n; }
			return t;
		};
		this.types = [];
		for (let n = c.i32(); n > 0; n--) this.types.push(readType(false));
		this.objects = new Map();
		for (let n = c.i32(); n > 0; n--) {
			c.o = 48 + c.o; c.align(); c.o -= 48; // aligned in file offsets
			const pathID = c.i64(), start = Number(c.i64()), size = c.u32(), type = this.types[c.i32()];
			this.objects.set(pathID, { pathID, start, size, type, classID: type.classID });
		}
		this.scriptTypes = [];
		for (let n = c.i32(); n > 0; n--) { const file = c.i32(); c.o = 48 + c.o; c.align(); c.o -= 48; this.scriptTypes.push({ file, pathID: c.i64() }); }
		this.externals = [];
		for (let n = c.i32(); n > 0; n--) { c.cstr(); const guid = c.bytes(16).toString("hex"); const type = c.i32(); this.externals.push({ guid, type, path: c.cstr() }); }
		this.refTypes = [];
		for (let n = c.i32(); n > 0; n--) this.refTypes.push(readType(true));
		this.le = le;
	}
	// objects of one Unity class id (1 GameObject, 4 Transform, 28 Texture2D,
	// 43 Mesh, 74 AnimationClip, 83 AudioClip, 114 MonoBehaviour, 213 Sprite…)
	ofClass(classID) { return [...this.objects.values()].filter((o) => o.classID === classID); }
	raw(obj) { return this.src.slice(this.dataOffset + obj.start, obj.size); }
	// The object's fields by its type tree. Big primitive arrays come back as
	// typed arrays (copied, so they don't pin the bundle's block cache).
	read(obj) {
		if (typeof obj !== "object") obj = this.objects.get(BigInt(obj));
		const c = new Cur(this.raw(obj), 0, this.le);
		const v = this.value(c, obj.type.tree);
		if (c.o !== obj.size) throw new Error(`${this.name}: object ${obj.pathID} read ${c.o} of ${obj.size} bytes`);
		return v;
	}
	value(c, nd) {
		let v;
		const p = PRIM[nd.type];
		if (p && !nd.kids.length) v = p[1](c);
		else if (nd.type === "string") {
			// a TextAsset's m_Script is bytes (sim_model.bytes is binary)
			const n = c.i32(); v = nd.name === "m_Script" ? Buffer.from(c.bytes(n)) : c.b.toString("utf8", c.o, c.o + n); c.o += nd.name === "m_Script" ? 0 : n;
			if (nd.kids[0] && nd.kids[0].meta & ALIGN) c.align();
		}
		else if (nd.type === "TypelessData") { const n = c.i32(); v = Buffer.from(c.bytes(n)); }
		else if (nd.kids.length === 1 && nd.kids[0].isArray) { v = this.array(c, nd.kids[0]); }
		else if (nd.isArray) v = this.array(c, nd);
		else if (nd.type === "ManagedReferencesRegistry") v = this.refRegistry(c, nd);
		else {
			v = {};
			for (const k of nd.kids) v[k.name] = this.value(c, k);
		}
		if (nd.meta & ALIGN) c.align();
		return v;
	}
	array(c, arr) {
		const n = c.i32(), el = arr.kids[1];
		let v;
		const T = !el.kids.length && TYPED[el.type];
		if (el.type === "UInt8" || el.type === "char") v = Buffer.from(c.bytes(n));
		else if (T) v = new T(new Uint8Array(c.bytes(n * T.BYTES_PER_ELEMENT)).buffer, 0, n);
		else { v = new Array(n); for (let i = 0; i < n; i++) v[i] = this.value(c, el); }
		if (arr.meta & ALIGN) c.align();
		return v;
	}
	// [SerializeReference] fields (registry version 2): the data of each
	// reference is read with the refType tree of its class
	refRegistry(c, nd) {
		const version = c.i32();
		if (version !== 2) throw new Error(`ManagedReferencesRegistry version ${version}`);
		const out = {};
		for (let n = c.i32(); n > 0; n--) {
			const rid = c.i64();
			const s = () => { const k = c.i32(); const x = c.b.toString("utf8", c.o, c.o + k); c.o += k; c.align(); return x; };
			const cls = s(), ns = s(), asm = s();
			if (!cls) { out[rid] = null; continue; }
			const t = this.refTypes.find((r) => r.className === cls && r.ns === ns && r.asm === asm);
			if (!t) throw new Error(`no ref type ${ns}.${cls}`);
			out[rid] = { $class: `${ns}.${cls}`, ...this.value(c, t.tree) };
		}
		return out;
	}
	// bytes of a StreamingInfo / StreamedResource (texture, mesh, audio data)
	stream(info, bundle) {
		const p = info.path ?? info.m_Source, off = Number(info.offset ?? info.m_Offset), size = Number(info.size ?? info.m_Size);
		if (!size) return Buffer.alloc(0);
		const name = p.slice(p.lastIndexOf("/") + 1);
		return Buffer.from(bundle.file(name).slice(off, size));
	}
}
