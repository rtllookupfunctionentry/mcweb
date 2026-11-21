// Decodes BTD6's sim_model.bytes (the GameModel: towers, upgrades, bloons,
// rounds' bloon groups, powers, knowledge…) into plain objects.
//
// The file is written by Ninja Kiwi's generated GameModelLoader. Its layout
// is the list of calls in GameModelLoader.Load (loadops.mjs), read from the
// player's own GameAssembly.dll, and the classes' fields (schema.mjs), read
// from the player's own metadata. Sections, in Load's order:
//   int32 objectCount (the object table m[])
//   CreateArraySet<T> / CreateListSet<T> / CreateDictionarySet<K,V>: count, then
//     a length per collection; elements are linked at the end
//   Read_a_<T>_Array / Read_l_<T>_List / Read_<K>_v_<V>_Dictionary: count, then
//     each collection with its values
//   Create_Records<T>: count (objects made, no data)
//   Set_v_<T>_Fields: int32 start, int32 count, then the fields of T's base
//     classes (each its own pass over the same objects, base first), then T's
//   LinkArray<T> / LinkList<T> / LinkDictionary<V>: count, then per
//     collection its object index and its element indexes
//   int32 index of the GameModel
// Every collection and record takes the next slot of m[] in that order.
import { openIl2cpp } from "./il2cpp.mjs";
import { loaderOps } from "./loadops.mjs";
import { makeSchema } from "./schema.mjs";

class Reader {
	constructor(buf) { this.b = buf; this.o = 0; }
	i32() { const v = this.b.readInt32LE(this.o); this.o += 4; return v; }
	u8() { return this.b[this.o++]; }
	f32() { const v = this.b.readFloatLE(this.o); this.o += 4; return v; }
	prim(t) {
		const b = this.b, o = this.o;
		switch (t) {
			case 2: this.o += 1; return b[o] !== 0; // bool
			case 4: this.o += 1; return b.readInt8(o);
			case 5: this.o += 1; return b[o];
			case 3: case 7: this.o += 2; return b.readUInt16LE(o);
			case 6: this.o += 2; return b.readInt16LE(o);
			case 8: this.o += 4; return b.readInt32LE(o);
			case 9: this.o += 4; return b.readUInt32LE(o);
			case 0xa: this.o += 8; return Number(b.readBigInt64LE(o));
			case 0xb: this.o += 8; return Number(b.readBigUInt64LE(o));
			case 0xc: this.o += 4; return b.readFloatLE(o);
			case 0xd: this.o += 8; return b.readDoubleLE(o);
		}
		throw new Error(`prim ${t}`);
	}
	// .NET BinaryReader.ReadString: 7-bit length, UTF-8
	str() {
		let len = 0, shift = 0, x;
		do { x = this.b[this.o++]; len |= (x & 0x7f) << shift; shift += 7; } while (x & 0x80);
		const s = this.b.toString("utf8", this.o, this.o + len);
		this.o += len;
		return s;
	}
}

// One value by codec (checked by the start/count of every section): a
// string field has a null byte first, a string inside a struct doesn't; a
// one-field struct (SpriteReference, PrefabReference…) is just that field;
// Nullable<T> is a has-value byte then T; a reference is an object index.
function readValue(r, c, refs) {
	switch (c.k) {
		case "prim": return r.prim(c.t);
		case "string": return r.u8() ? null : r.str();
		case "str": return r.str();
		case "nullable": return r.u8() ? readValue(r, c.of, refs) : null;
		case "struct": {
			if (c.fields.length === 1) return readValue(r, c.fields[0].c, refs);
			const o = {};
			for (const f of c.fields) o[f.name] = readValue(r, f.c, refs);
			return o;
		}
		case "ref": { const i = r.i32(); if (i > 0) refs.n++; return i <= 0 ? null : { $ref: i }; }
	}
	throw new Error(`codec ${c.k}`);
}

export function decodeSimModel(bytes, gameDir, log = () => {}) {
	const il = openIl2cpp(gameDir);
	const ops = loaderOps(il);
	const schema = makeSchema(il);
	const r = new Reader(bytes);
	const total = r.i32();
	const m = new Array(total);
	const typeOf = new Array(total);
	let next = 1; // m[0] stays null: index 0 is a null reference
	const sets = new Map(); // element type text -> [indexes of collections made by CreateArraySet etc.]
	const dictKey = new Map();
	const want = (arg) => schema.typeText(arg);
	const codecOf = (arg) => schema.codec(arg);
	const refs = { n: 0 };
	const recordStart = new Map(); // class name -> first index
	const counts = new Map();
	for (const { op, args } of ops) {
		const at = r.o;
		if (op === "CreateArraySet" || op === "CreateListSet") {
			const n = r.i32(), key = `${op === "CreateListSet" ? "list" : "array"}:${want(args[0])}`;
			const list = sets.get(key) || [];
			for (let i = 0; i < n; i++) { const len = r.i32(); m[next] = new Array(len); typeOf[next] = key; list.push(next++); }
			sets.set(key, list);
		} else if (op === "CreateDictionarySet") {
			// lengths (capacities) only; LinkDictionary fills them
			const n = r.i32(), key = `dict:${want(args[1])}`;
			const list = sets.get(key) || [];
			dictKey.set(key, codecOf(args[0]));
			for (let i = 0; i < n; i++) { const len = r.i32(); m[next] = { $len: len }; typeOf[next] = key; list.push(next++); }
			sets.set(key, list);
		} else if (op.startsWith("Read_a_") || op.startsWith("Read_l_")) {
			const elem = op.slice(7).replace(/_(Array|List)$/, "");
			const c = elemCodec(schema, elem);
			const n = r.i32();
			for (let i = 0; i < n; i++) {
				const len = r.i32(); const a = new Array(len);
				for (let k = 0; k < len; k++) a[k] = readValue(r, c, refs);
				m[next] = a; typeOf[next] = `${op.startsWith("Read_l_") ? "list" : "array"}:${elem}`; next++;
			}
		} else if (/^Read_\w+_v_\w+_Dictionary$/.test(op)) {
			const [, kt, vt] = op.match(/^Read_(\w+)_v_(\w+)_Dictionary$/);
			const kc = elemCodec(schema, kt), vc = elemCodec(schema, vt);
			const n = r.i32();
			for (let i = 0; i < n; i++) {
				const len = r.i32(); const d = {};
				for (let k = 0; k < len; k++) { const key = readValue(r, kc, refs); d[key] = readValue(r, vc, refs); }
				m[next] = d; typeOf[next] = `dict:${kt}:${vt}`; next++;
			}
		} else if (op === "Create_Records") {
			const name = want(args[0]), n = r.i32();
			recordStart.set(name, next); counts.set(name, n);
			const short = name.slice(name.lastIndexOf(".") + 1);
			for (let i = 0; i < n; i++) { m[next] = { $type: short }; typeOf[next] = name; next++; }
		} else if (op.startsWith("Set_v_")) {
			const start = r.i32(), count = r.i32();
			const cls = classFor(schema, op, recordStart);
			const exp = recordStart.get(cls.name);
			if (exp !== start || counts.get(cls.name) !== count)
				throw new Error(`${op} at byte ${at}: start/count ${start}/${count}, expected ${exp}/${counts.get(cls.name)}`);
			readFields(r, schema, cls, m, start, count, refs);
		} else if (op === "LinkDictionary") {
			// count, then per dictionary: its index, its entry count, then
			// (key, value index) pairs; a string key has no null byte here
			const key = `dict:${want(args[0])}`, kc = dictKey.get(key);
			const kcode = kc.k === "string" ? { k: "str" } : kc;
			for (let n = r.i32(); n > 0; n--) {
				const idx = collection(r.i32(), key), d = {};
				for (let k = r.i32(); k > 0; k--) { const name = readValue(r, kcode, refs); d[name] = ref(r.i32()); }
				m[idx] = d;
			}
		} else if (op === "LinkArray" || op === "LinkList") {
			// count, then per collection: its index, then an index per element
			const key = `${op === "LinkList" ? "list" : "array"}:${want(args[0])}`;
			for (let n = r.i32(); n > 0; n--) {
				const arr = m[collection(r.i32(), key)];
				for (let k = 0; k < arr.length; k++) arr[k] = ref(r.i32());
			}
		} else throw new Error(`unknown op ${op}`);
		log(op, args ? args.map(want).join(",") : "", at, r.o - at);
	}
	// Load ends by returning m[ReadInt32()] as the GameModel
	const root = r.i32();
	if (r.o !== bytes.length) throw new Error(`stopped at byte ${r.o} of ${bytes.length}`);
	if (next !== total) throw new Error(`made ${next} objects, the file says ${total}`);
	if (typeOf[root] !== "Assets.Scripts.Models.GameModel") throw new Error(`root ${root} is ${typeOf[root]}`);
	return { m, typeOf, root };
	function ref(i) {
		if (i < 0 || i >= total) throw new Error(`object index ${i} out of range at byte ${r.o - 4}`);
		return i === 0 ? null : { $ref: i };
	}
	function collection(idx, key) {
		if (typeOf[idx] !== key) throw new Error(`index ${idx} at byte ${r.o - 4} is ${typeOf[idx]}, not ${key}`);
		return idx;
	}
}

// Read_a_<Elem>_Array element codecs, by the short names the loader uses.
function elemCodec(schema, elem) {
	const PRIMS = { Int32: 8, Single: 0xc, Boolean: 2, Double: 0xd, Int64: 0xa, Byte: 5 };
	if (PRIMS[elem]) return { k: "prim", t: PRIMS[elem] };
	if (elem === "String") return { k: "string" };
	const full = [...schema.byName.keys()].filter((n) => n.endsWith(`.${elem}`) || n.endsWith(`/${elem}`) || n === elem);
	const pick = full.find((n) => n.startsWith("Assets.") || n.startsWith("NinjaKiwi.")) || full.find((n) => n.startsWith("UnityEngine.")) || full[0];
	if (!pick) throw new Error(`no element type ${elem}`);
	const t = schema.byName.get(pick);
	return schema.codec({ kind: 0x11, def: t, attrs: 0 });
}

const classCache = new Map();
function classFor(schema, op, records) {
	if (classCache.has(op)) return classCache.get(op);
	// Set_v_<Name>_Fields; a name two classes share is written in full with
	// "_" for "." (Set_v_Assets_Scripts_…_CreateEffectOnExpireModel_Fields)
	const short = op.slice(6, -7);
	const all = [...records.keys(), ...schema.byName.keys()];
	const match = (n) => n.endsWith(`.${short}`) || n.endsWith(`/${short}`) || n === short || n.replace(/[./]/g, "_") === short;
	const pick = [...records.keys()].find(match) || all.find((n) => match(n) && n.startsWith("Assets.")) || all.find(match);
	if (!pick) throw new Error(`no class for ${op}`);
	const c = schema.cls(pick);
	classCache.set(op, c);
	return c;
}

// Base class passes first (each over all `count` objects), then this class.
function readFields(r, schema, cls, m, start, count, refs) {
	const chain = [];
	for (let c = cls; c; c = c.parent && c.parent !== "System.Object" ? schema.cls(c.parent) : null) chain.unshift(c);
	for (const c of chain) {
		if (!c.fields.length) continue;
		for (let i = start; i < start + count; i++) {
			const o = m[i];
			for (const f of c.fields) o[f.name] = readValue(r, f.c, refs);
		}
	}
}
