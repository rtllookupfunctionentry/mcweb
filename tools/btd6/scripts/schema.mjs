// The model classes' serialized fields, from the player's own metadata.
// GameModelLoader's generated Set_v_*_Fields methods read, class by class
// (base class first, in its own pass), every instance field that is public
// or marked [DataMember]/[SerializeField], and not [NonSerialized], in
// declaration order. Checked against the reads in the game's own code for
// all 999 record types (tools/btd6 notes in docs/BTD6_REBUILD.md).
const STATIC = 0x10, LITERAL = 0x40, NOT_SERIALIZED = 0x80, ACCESS = 7, PUBLIC = 6;
const PRIM_SIZE = { 2: 1, 3: 2, 4: 1, 5: 1, 6: 2, 7: 2, 8: 4, 9: 4, 0xa: 8, 0xb: 8, 0xc: 4, 0xd: 8 };
const KEEP = new Set(["System.Runtime.Serialization.DataMemberAttribute", "UnityEngine.SerializeField"]);

// Structs the loader writes its own way (from the Read_a_* readers):
// TargetType as id + isActionable, Keyframe through its 6-float constructor.
const STRUCT_FIELDS = {
	"Assets.Scripts.Models.Towers.TargetType": ["id", "isActionable"],
	"UnityEngine.Keyframe": ["m_Time", "m_Value", "m_InTangent", "m_OutTangent", "m_InWeight", "m_OutWeight"],
};

export function makeSchema(il) {
	const { md } = il;
	const byName = new Map();
	for (const im of md.images) for (let t = im.typeStart; t < im.typeStart + im.typeCount; t++) { const n = il.fullName(t); if (!byName.has(n)) byName.set(n, t); }
	const cache = new Map();
	const isEnum = (t) => (md.typeDef(t).bitfield & 2) !== 0;
	const isValueType = (t) => (md.typeDef(t).bitfield & 1) !== 0;
	function fields(t, all = false) {
		const d = md.typeDef(t), out = [];
		for (let k = d.fieldStart; k < d.fieldStart + d.fieldCount; k++) {
			const f = md.field(k), ty = il.typeOf(f.typeIndex);
			if (ty.attrs & (STATIC | LITERAL)) continue;
			if (!all) {
				if (ty.attrs & NOT_SERIALIZED) continue;
				if ((ty.attrs & ACCESS) !== PUBLIC && !il.fieldAttributes(t, k).some((a) => KEEP.has(a))) continue;
			}
			out.push({ name: f.name, type: ty });
		}
		return out;
	}
	// How one value of a type is written ("codec"), cached per type text.
	function codec(ty, inStruct = false) {
		const key = il.typeText(ty) + (inStruct ? "#s" : "");
		if (cache.has(key)) return cache.get(key);
		let c;
		if (PRIM_SIZE[ty.kind]) c = { k: "prim", t: ty.kind };
		else if (ty.kind === 0xe) c = { k: inStruct ? "str" : "string" };
		else if (ty.kind === 0x11 && isEnum(ty.def)) c = { k: "prim", t: fields(ty.def, true)[0].type.kind, enumOf: il.typeText(ty) };
		else if (ty.kind === 0x15 && il.fullName(ty.def) === "System.Nullable`1") c = { k: "nullable", of: null };
		else if (ty.kind === 0x11 || (ty.kind === 0x15 && isValueType(ty.def))) c = { k: "struct", name: il.typeText(ty), fields: null };
		else c = { k: "ref", name: il.typeText(ty) };
		cache.set(key, c);
		if (c.k === "nullable") c.of = codec(ty.args[0], inStruct);
		if (c.k === "struct") {
			const only = STRUCT_FIELDS[c.name];
			const fs = only ? fields(ty.def, true).filter((f) => only.includes(f.name)) : fields(ty.def);
			c.fields = fs.map((f) => ({ name: f.name, c: codec(f.type, true) }));
		}
		return c;
	}
	const classes = new Map();
	function cls(name) {
		if (classes.has(name)) return classes.get(name);
		const t = byName.get(name);
		if (t === undefined) throw new Error(`schema: no type ${name}`);
		const d = md.typeDef(t);
		const parent = d.parent >= 0 ? il.typeOf(d.parent) : null;
		const c = { name, short: d.name, def: t, parent: parent && parent.def !== undefined ? il.fullName(parent.def) : null, fields: null };
		classes.set(name, c);
		c.fields = fields(t).map((f) => ({ name: f.name, c: codec(f.type), text: il.typeText(f.type) }));
		return c;
	}
	return { cls, codec, byName, typeText: il.typeText };
}
