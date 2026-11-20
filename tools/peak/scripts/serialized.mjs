// Reads a Unity 6 SerializedFile (format 22, little-endian metadata, type
// trees on) far enough to find objects and decode/encode one with its type
// tree. Used to cut PEAK's map bundles: the bundle's AssetBundle object lists
// every scene, and has to list only the scenes kept.
//
// Layout: 48-byte header (big-endian: version at 8, metadata size at 20,
// file size u64 at 24, data offset u64 at 32), then the metadata (types with
// type trees, then the object table), then the object data.

// Unity's built-in strings for type trees (offset = position in this list,
// each name followed by a NUL); a string offset with the top bit set points here.
const COMMON = ["AABB", "AnimationClip", "AnimationCurve", "AnimationState", "Array", "Base", "BitField", "bitset", "bool", "char", "ColorRGBA", "Component", "data", "deque", "double", "dynamic_array", "FastPropertyName", "first", "float", "Font", "GameObject", "Generic Mono", "GradientNEW", "GUID", "GUIStyle", "int", "list", "long long", "map", "Matrix4x4f", "MdFour", "MonoBehaviour", "MonoScript", "m_ByteSize", "m_Curve", "m_EditorClassIdentifier", "m_EditorHideFlags", "m_Enabled", "m_ExtensionPtr", "m_GameObject", "m_Index", "m_IsArray", "m_IsStatic", "m_MetaFlag", "m_Name", "m_ObjectHideFlags", "m_PrefabInternal", "m_PrefabParentObject", "m_Script", "m_StaticEditorFlags", "m_Type", "m_Version", "Object", "pair", "PPtr<Component>", "PPtr<GameObject>", "PPtr<Material>", "PPtr<MonoBehaviour>", "PPtr<MonoScript>", "PPtr<Object>", "PPtr<Prefab>", "PPtr<Sprite>", "PPtr<TextAsset>", "PPtr<Texture>", "PPtr<Texture2D>", "PPtr<Transform>", "Prefab", "Quaternionf", "Rectf", "RectInt", "RectOffset", "second", "set", "short", "size", "SInt16", "SInt32", "SInt64", "SInt8", "staticvector", "string", "TextAsset", "TextMesh", "Texture", "Texture2D", "Transform", "TypelessData", "UInt16", "UInt32", "UInt64", "UInt8", "unsigned int", "unsigned long long", "unsigned short", "vector", "Vector2f", "Vector3f", "Vector4f", "m_ScriptingClassIdentifier", "Gradient", "Type*", "int2_storage", "int3_storage", "BoundsInt", "m_CorrespondingSourceObject", "m_PrefabInstance", "m_PrefabAsset", "FileSize", "Hash128", "RenderingLayerMask"];
const COMMON_AT = new Map();
for (let i = 0, at = 0; i < COMMON.length; at += COMMON[i].length + 1, i++) COMMON_AT.set(at, COMMON[i]);

class Reader {
	constructor(buf, at = 0) { this.b = buf; this.p = at; }
	u8() { return this.b[this.p++]; }
	i16() { const v = this.b.readInt16LE(this.p); this.p += 2; return v; }
	u16() { const v = this.b.readUInt16LE(this.p); this.p += 2; return v; }
	i32() { const v = this.b.readInt32LE(this.p); this.p += 4; return v; }
	u32() { const v = this.b.readUInt32LE(this.p); this.p += 4; return v; }
	i64() { const v = this.b.readBigInt64LE(this.p); this.p += 8; return v; }
	u64() { const v = this.b.readBigUInt64LE(this.p); this.p += 8; return v; }
	f32() { const v = this.b.readFloatLE(this.p); this.p += 4; return v; }
	f64() { const v = this.b.readDoubleLE(this.p); this.p += 8; return v; }
	bytes(n) { const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
	cstr() { const e = this.b.indexOf(0, this.p); const s = this.b.toString("utf8", this.p, e); this.p = e + 1; return s; }
	align() { this.p = (this.p + 3) & ~3; }
}

export function readMetadata(buf) {
	const version = buf.readUInt32BE(8);
	if (version !== 22) throw new Error(`serialized: format ${version}, expected 22`);
	if (buf[16] !== 0) throw new Error("serialized: big-endian data not handled");
	const metaSize = buf.readUInt32BE(20), fileSize = Number(buf.readBigUInt64BE(24)), dataOffset = Number(buf.readBigUInt64BE(32));
	const r = new Reader(buf, 48);
	const unityVersion = r.cstr(), platform = r.i32(), typeTree = r.u8();
	if (!typeTree) throw new Error("serialized: no type trees");
	const types = [];
	for (let n = r.i32(), i = 0; i < n; i++) {
		const classID = r.i32(); r.u8(); const scriptIndex = r.i16();
		if (classID === 114) r.bytes(16);
		r.bytes(16);
		const nodeCount = r.i32(), strSize = r.i32();
		const raw = [];
		for (let k = 0; k < nodeCount; k++) raw.push({ version: r.u16(), level: r.u8(), flags: r.u8(), type: r.u32(), name: r.u32(), size: r.i32(), index: r.i32(), meta: r.i32(), ref: r.u64() });
		const strings = r.bytes(strSize);
		const str = (o) => (o & 0x80000000 ? COMMON_AT.get(o & 0x7fffffff) ?? `?${o & 0x7fffffff}` : strings.toString("utf8", o, strings.indexOf(0, o)));
		const nodes = raw.map((x) => ({ ...x, type: str(x.type), name: str(x.name) }));
		for (let d = r.i32(), k = 0; k < d; k++) r.i32(); // type dependencies
		types.push({ classID, scriptIndex, nodes });
	}
	const objects = [];
	const tableAt = r.p;
	for (let n = r.i32(), i = 0; i < n; i++) {
		r.align();
		const entryAt = r.p;
		objects.push({ pathID: r.i64(), start: Number(r.i64()), size: r.u32(), typeIndex: r.i32(), entryAt });
	}
	for (const o of objects) o.classID = types[o.typeIndex].classID;
	return { version, metaSize, fileSize, dataOffset, unityVersion, platform, types, objects, tableAt };
}

// Builds a tree of { node, children } from a type's flat node list.
function tree(nodes) {
	const root = { node: nodes[0], children: [] };
	const stack = [root];
	for (const n of nodes.slice(1)) {
		while (stack[stack.length - 1].node.level >= n.level) stack.pop();
		const t = { node: n, children: [] };
		stack[stack.length - 1].children.push(t);
		stack.push(t);
	}
	return root;
}
const ALIGN = 0x4000;
const PRIM = {
	SInt8: ["i8", 1], UInt8: ["u8", 1], char: ["u8", 1], bool: ["u8", 1],
	SInt16: ["i16", 2], short: ["i16", 2], UInt16: ["u16", 2], "unsigned short": ["u16", 2],
	SInt32: ["i32", 4], int: ["i32", 4], UInt32: ["u32", 4], "unsigned int": ["u32", 4], Type: ["i32", 4],
	SInt64: ["i64", 8], "long long": ["i64", 8], UInt64: ["u64", 8], "unsigned long long": ["u64", 8], FileSize: ["u64", 8],
	float: ["f32", 4], double: ["f64", 8],
};

function readValue(r, t) {
	const { node } = t;
	let value;
	if (node.type === "string") {
		const n = r.i32(); value = r.bytes(n).toString("utf8"); r.align();
	} else if (t.children.length === 1 && t.children[0].node.type === "Array") {
		value = readArray(r, t.children[0]);
		if ((t.children[0].node.meta & ALIGN)) r.align();
	} else if (node.type === "Array") {
		value = readArray(r, t);
	} else if (PRIM[node.type] && !t.children.length) {
		const [k] = PRIM[node.type];
		value = k === "i8" ? r.b.readInt8(r.p++) : r[k]();
	} else if (node.type === "TypelessData") {
		const n = r.i32(); value = Buffer.from(r.bytes(n));
	} else {
		value = {};
		for (const c of t.children) value[c.node.name] = readValue(r, c);
	}
	if (node.meta & ALIGN) r.align();
	return value;
}
function readArray(r, arrayNode) {
	const n = r.i32();
	const elem = arrayNode.children[1];
	if (elem.node.type === "UInt8" || elem.node.type === "char") return Buffer.from(r.bytes(n));
	const out = [];
	for (let i = 0; i < n; i++) out.push(readValue(r, elem));
	return out;
}

class Writer {
	constructor() { this.parts = []; this.len = 0; }
	push(b) { this.parts.push(b); this.len += b.length; }
	num(k, v) { const size = { i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, i64: 8, u64: 8, f32: 4, f64: 8 }[k]; const b = Buffer.alloc(size);
		({ i8: () => b.writeInt8(v), u8: () => b.writeUInt8(v), i16: () => b.writeInt16LE(v), u16: () => b.writeUInt16LE(v), i32: () => b.writeInt32LE(v), u32: () => b.writeUInt32LE(v), i64: () => b.writeBigInt64LE(v), u64: () => b.writeBigUInt64LE(v), f32: () => b.writeFloatLE(v), f64: () => b.writeDoubleLE(v) })[k]();
		this.push(b); }
	align() { const pad = (4 - (this.len & 3)) & 3; if (pad) this.push(Buffer.alloc(pad)); }
	done() { return Buffer.concat(this.parts); }
}
function writeValue(w, t, value) {
	const { node } = t;
	if (node.type === "string") {
		const b = Buffer.from(value, "utf8"); w.num("i32", b.length); w.push(b); w.align();
	} else if (t.children.length === 1 && t.children[0].node.type === "Array") {
		writeArray(w, t.children[0], value);
		if ((t.children[0].node.meta & ALIGN)) w.align();
	} else if (node.type === "Array") {
		writeArray(w, t, value);
	} else if (PRIM[node.type] && !t.children.length) {
		w.num(PRIM[node.type][0], value);
	} else if (node.type === "TypelessData") {
		w.num("i32", value.length); w.push(value);
	} else {
		for (const c of t.children) writeValue(w, c, value[c.node.name]);
	}
	if (node.meta & ALIGN) w.align();
}
function writeArray(w, arrayNode, value) {
	w.num("i32", value.length);
	const elem = arrayNode.children[1];
	if (Buffer.isBuffer(value)) { w.push(value); return; }
	for (const v of value) writeValue(w, elem, v);
}

export function decodeObject(buf, meta, obj) {
	const t = tree(meta.types[obj.typeIndex].nodes);
	const r = new Reader(buf, meta.dataOffset + obj.start);
	const value = readValue(r, t);
	const used = r.p - (meta.dataOffset + obj.start);
	if (used !== obj.size) throw new Error(`serialized: decoded ${used} of ${obj.size} bytes of object ${obj.pathID}`);
	return value;
}
export function encodeObject(meta, obj, value) {
	const w = new Writer();
	writeValue(w, tree(meta.types[obj.typeIndex].nodes), value);
	return w.done();
}

// Replaces one object's data: the new bytes go at the end of the file
// (8-aligned) and its table entry points there. Returns the new file.
export function replaceObject(buf, meta, obj, data) {
	const end = (buf.length + 7) & ~7;
	const out = Buffer.alloc(end + data.length);
	buf.copy(out, 0);
	data.copy(out, end);
	out.writeBigInt64LE(BigInt(end - meta.dataOffset), obj.entryAt + 8);
	out.writeUInt32LE(data.length, obj.entryAt + 16);
	out.writeBigUInt64BE(BigInt(out.length), 24);
	return out;
}

export function typeTreeText(meta, typeIndex) {
	return meta.types[typeIndex].nodes.map((n) => `${"  ".repeat(n.level)}${n.type} ${n.name} size=${n.size}${n.meta & ALIGN ? " align" : ""}`).join("\n");
}
