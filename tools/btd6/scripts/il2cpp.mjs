// Reads what the BTD6 pack needs from the player's own IL2CPP build:
// GameAssembly.dll (method pointers, metadata registration) and
// global-metadata.dat (v39: names, types, fields, methods). Only what
// sim_model.bytes decoding needs; nothing is written back.
import fs from "node:fs";

// ---- GameAssembly.dll (PE) ----
function readPe(file) {
	const b = fs.readFileSync(file);
	const pe = b.readUInt32LE(0x3c), nsec = b.readUInt16LE(pe + 6), optSize = b.readUInt16LE(pe + 20), opt = pe + 24;
	const base = b.readBigUInt64LE(opt + 24);
	const secs = [];
	for (let i = 0; i < nsec; i++) {
		const s = opt + optSize + i * 40;
		secs.push({ name: b.toString("latin1", s, s + 8).replace(/\0.*/, ""), vsize: b.readUInt32LE(s + 8), rva: b.readUInt32LE(s + 12), rsize: b.readUInt32LE(s + 16), raw: b.readUInt32LE(s + 20) });
	}
	const off = (va) => {
		const r = Number(va - base);
		for (const s of secs) if (r >= s.rva && r < s.rva + s.rsize) return r - s.rva + s.raw;
		return -1;
	};
	const va = (o) => {
		for (const s of secs) if (o >= s.raw && o < s.raw + s.rsize) return base + BigInt(o - s.raw + s.rva);
		return -1n;
	};
	return { b, base, secs, off, va, u64: (v) => b.readBigUInt64LE(off(v)), i32: (v) => b.readInt32LE(off(v)) };
}

// ---- global-metadata.dat (v39) ----
function readMetadata(file) {
	const b = fs.readFileSync(file);
	if (b.readUInt32LE(0) !== 0xfab11baf) throw new Error("global-metadata.dat: not IL2CPP metadata");
	const version = b.readInt32LE(4);
	if (version !== 39) throw new Error(`global-metadata.dat: version ${version}, this reader knows 39`);
	const sec = (i) => ({ off: b.readInt32LE(8 + i * 12), size: b.readInt32LE(12 + i * 12), count: b.readInt32LE(16 + i * 12) });
	const S = sec(2).off, M = sec(5), F = sec(11), T = sec(19), I = sec(20);
	const str = (i) => { let e = S + i; while (b[e]) e++; return b.toString("utf8", S + i, e); };
	const ts = T.size / T.count, ms = M.size / M.count, fs_ = F.size / F.count;
	if (ts !== 82 || ms !== 32 || fs_ !== 12) throw new Error(`global-metadata.dat: unexpected record sizes ${ts}/${ms}/${fs_}`);
	const typeDef = (t) => {
		const o = T.off + t * 82;
		return {
			index: t, name: str(b.readUInt32LE(o)), ns: str(b.readUInt32LE(o + 4)), byval: b.readInt32LE(o + 8),
			declaring: b.readInt32LE(o + 12), parent: b.readInt32LE(o + 16), flags: b.readUInt32LE(o + 22),
			fieldStart: b.readInt32LE(o + 26), methodStart: b.readInt32LE(o + 30),
			methodCount: b.readUInt16LE(o + 58), fieldCount: b.readUInt16LE(o + 62), bitfield: b.readUInt32LE(o + 74),
		};
	};
	const method = (k) => { const o = M.off + k * 32; return { name: str(b.readUInt32LE(o)), type: b.readUInt16LE(o + 4), token: b.readUInt32LE(o + 20) }; };
	const field = (k) => { const o = F.off + k * 12; return { name: str(b.readUInt32LE(o)), typeIndex: b.readInt32LE(o + 4), token: b.readUInt32LE(o + 8) }; };
	const images = [];
	for (let k = 0; k < I.count; k++) {
		const o = I.off + k * 36;
		images.push({ name: str(b.readUInt32LE(o)), typeStart: b.readUInt16LE(o + 8), typeCount: b.readUInt16LE(o + 10), caStart: b.readInt32LE(o + 28), caCount: b.readInt32LE(o + 32) });
	}
	// Custom attributes: ranges (token, data offset) sorted by token per
	// image; the data starts with a compressed count and that many
	// constructor method indexes (uint32).
	const AD = sec(24), AR = sec(25);
	const cu = (o) => {
		const x = b[o];
		if ((x & 0x80) === 0) return [x, 1];
		if ((x & 0xc0) === 0x80) return [((x & 0x3f) << 8) | b[o + 1], 2];
		if ((x & 0xe0) === 0xc0) return [((x & 0x1f) << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3], 4];
		return [b.readUInt32BE(o + 1), 5];
	};
	const attributeCtors = (image, token) => {
		const im = images[image];
		let lo = im.caStart, hi = im.caStart + im.caCount - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1, t = b.readUInt32LE(AR.off + mid * 8);
			if (t < token) lo = mid + 1;
			else if (t > token) hi = mid - 1;
			else {
				const at = AD.off + b.readUInt32LE(AR.off + mid * 8 + 4);
				const [n, len] = cu(at);
				const out = [];
				for (let i = 0; i < n; i++) out.push(b.readUInt32LE(at + len + i * 4));
				return out;
			}
		}
		return [];
	};
	return { version, typeCount: T.count, methodCount: M.count, typeDef, method, field, images, str, attributeCtors };
}

// Il2CppCodeGenModule for an image: { moduleName*, methodPointerCount, methodPointers* }.
function findCodeGenModule(pe, image) {
	const name = Buffer.from(`\0${image}\0`, "latin1");
	const i = pe.b.indexOf(name);
	if (i < 0) throw new Error(`GameAssembly.dll: no ${image}`);
	const needle = Buffer.alloc(8); needle.writeBigUInt64LE(pe.va(i + 1));
	for (let j = pe.b.indexOf(needle); j >= 0; j = pe.b.indexOf(needle, j + 1)) {
		if (j % 8) continue;
		return { count: pe.b.readUInt32LE(j + 8), pointers: pe.b.readBigUInt64LE(j + 16) };
	}
	throw new Error(`GameAssembly.dll: no code module for ${image}`);
}

// Il2CppMetadataRegistration: found by its two typeCount-sized tables
// (fieldOffsets, typeDefinitionsSizes) next to each other.
function findMetadataRegistration(pe, typeCount) {
	const n = BigInt(typeCount);
	for (const s of pe.secs) {
		if (s.name !== ".data" && s.name !== ".rdata") continue;
		for (let o = s.raw; o < s.raw + s.rsize - 32; o += 8) {
			if (pe.b.readBigUInt64LE(o) !== n || pe.b.readBigUInt64LE(o + 16) !== n) continue;
			const q = (k) => pe.b.readBigUInt64LE(o - 80 + k * 8);
			return { genericInsts: q(3), types: q(7), methodSpecs: q(9), fieldOffsets: q(11) };
		}
	}
	throw new Error("GameAssembly.dll: no metadata registration");
}

// Function end from the exception table (.pdata): the function's own entry
// plus the chained entries after it (UNW_FLAG_CHAININFO), which is how the
// compiler splits a long function into parts.
function functionEnd(pe, start) {
	const pd = pe.secs.find((s) => s.name === ".pdata");
	const r = Number(start - pe.base);
	const chained = (o) => (pe.b[pe.off(pe.base + BigInt(pe.b.readUInt32LE(o + 8)))] >> 3) & 4;
	for (let o = pd.raw; o < pd.raw + pd.rsize; o += 12) {
		if (pe.b.readUInt32LE(o) !== r) continue;
		let end = pe.b.readUInt32LE(o + 4);
		for (let q = o + 12; q < pd.raw + pd.rsize && pe.b.readUInt32LE(q) && chained(q); q += 12) end = pe.b.readUInt32LE(q + 4);
		return pe.base + BigInt(end);
	}
	throw new Error(`GameAssembly.dll: no unwind entry for ${start.toString(16)}`);
}

export function openIl2cpp(gameDir) {
	const pe = readPe(`${gameDir}/GameAssembly.dll`);
	const md = readMetadata(`${gameDir}/BloonsTD6_Data/il2cpp_data/Metadata/global-metadata.dat`);
	const reg = findMetadataRegistration(pe, md.typeCount);
	const image = md.images.findIndex((im) => im.name === "Assembly-CSharp.dll");
	const cgm = findCodeGenModule(pe, "Assembly-CSharp.dll");
	const names = new Map();
	const fullName = (t) => {
		let n = names.get(t);
		if (n !== undefined) return n;
		const d = md.typeDef(t);
		// declaring is a type index (registration.types), like parent
		const outer = d.declaring >= 0 ? typeOf(d.declaring).def : undefined;
		n = d.declaring >= 0 ? `${outer !== undefined ? fullName(outer) : "?"}/${d.name}` : (d.ns ? `${d.ns}.` : "") + d.name;
		names.set(t, n);
		return n;
	};
	// Type indexes (registration.types) → typeDef index for plain classes.
	const typePtr = (ti) => pe.u64(reg.types + BigInt(ti * 8));
	function ilType(p) {
		const o = pe.off(p);
		const data = pe.b.readBigUInt64LE(o), bits = pe.b.readUInt32LE(o + 8);
		const kind = (bits >> 16) & 0xff, attrs = bits & 0xffff;
		const t = { kind, attrs };
		if (kind === 0x12 || kind === 0x11) t.def = Number(data);
		else if (kind === 0x1d) t.elem = ilType(data);
		else if (kind === 0x15) {
			// Il2CppGenericClass { const Il2CppType* type; { class_inst, method_inst } }
			const gc = pe.off(data);
			t.def = ilType(pe.b.readBigUInt64LE(gc)).def;
			t.args = ginst(pe.b.readBigUInt64LE(gc + 8));
		} else if (kind === 0x13 || kind === 0x1e) t.param = Number(data & 0xffffn);
		return t;
	}
	function ginst(p) {
		const o = pe.off(p);
		const n = Number(pe.b.readBigUInt64LE(o)), argv = pe.b.readBigUInt64LE(o + 8);
		const out = [];
		for (let i = 0; i < n; i++) out.push(ilType(pe.u64(argv + BigInt(i * 8))));
		return out;
	}
	const typeOf = (ti) => ilType(typePtr(ti));
	const PRIM = { 1: "void", 2: "bool", 3: "char", 4: "sbyte", 5: "byte", 6: "short", 7: "ushort", 8: "int", 9: "uint", 0xa: "long", 0xb: "ulong", 0xc: "float", 0xd: "double", 0xe: "string", 0x18: "nint", 0x1c: "object" };
	function typeText(t) {
		if (t.kind === 0x12 || t.kind === 0x11) return fullName(t.def);
		if (t.kind === 0x1d) return `${typeText(t.elem)}[]`;
		if (t.kind === 0x15) return `${fullName(t.def)}<${t.args.map(typeText).join(",")}>`;
		return PRIM[t.kind] || `kind${t.kind.toString(16)}`;
	}
	// Decodes a metadata-usage slot (a MethodInfo*/TypeInfo* the code loads).
	function slot(va) {
		const v = pe.u64(va);
		const usage = Number(v >> 29n) & 7, index = Number((v & 0x1fffffffn) >> 1n);
		if (usage === 6) {
			const sp = reg.methodSpecs + BigInt(index * 12);
			const m = md.method(pe.i32(sp)), mi = pe.i32(sp + 8n);
			return { method: m.name, owner: fullName(m.type), args: mi >= 0 ? ginst(pe.u64(reg.genericInsts + BigInt(mi * 8))) : [] };
		}
		if (usage === 1 || usage === 2) return { type: typeOf(index) };
		return null;
	}
	// Methods of Assembly-CSharp are the first ones in the metadata; their
	// index is the token's row - 1, which is also the code module's slot.
	const methodPointer = (k) => pe.u64(cgm.pointers + BigInt(k * 8));
	// Attribute type names on a field (field index k of type t's image).
	const imageOf = (t) => md.images.findIndex((im) => t >= im.typeStart && t < im.typeStart + im.typeCount);
	const fieldAttributes = (t, k) => md.attributeCtors(imageOf(t), md.field(k).token).map((mi) => fullName(md.method(mi).type));
	// a generic instantiation (registration.genericInsts index) as text
	const ginstText = (i) => ginst(pe.u64(reg.genericInsts + BigInt(i * 8))).map(typeText).join(",");
	return { pe, md, reg, image, cgm, fullName, typeOf, typeText, ginstText, slot, methodPointer, fieldAttributes, functionEnd: (s) => functionEnd(pe, s) };
}
