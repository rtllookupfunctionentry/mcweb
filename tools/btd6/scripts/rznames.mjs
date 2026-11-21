// node rznames.mjs <out.rz>: a rizin script that names GameAssembly.dll for
// Cutter / rz-ghidra: every method of every image (Class.Method, from each
// image's code module) and the metadata-usage slots the code loads
// (TypeInfo / MethodInfo / string literal), so `pdg` reads with real names.
// Reads the player's own copy; writes only the .rz file.
import fs from "node:fs";
import { openIl2cpp } from "./il2cpp.mjs";

const GAME = process.env.BTD6_GAME || "C:/Program Files (x86)/Steam/steamapps/common/BloonsTD6";
const out = process.argv[2];
if (!out) throw new Error("usage: node rznames.mjs <out.rz>");
const il = openIl2cpp(GAME);
const { pe, md, reg } = il;
const safe = (s) => s.replace(/[^A-Za-z0-9_.]/g, "_").slice(0, 200);
const lines = ["e asm.flags.real=true"];
const seen = new Map();
const flag = (name, va) => {
	let n = safe(name);
	const k = seen.get(n) || 0;
	seen.set(n, k + 1);
	if (k) n += "_" + k;
	lines.push(`f ${n} @ 0x${va.toString(16)}`);
};

// Il2CppCodeGenModule { moduleName*, methodPointerCount, methodPointers* } per image
function codeModule(image) {
	const i = pe.b.indexOf(Buffer.from(`\0${image}\0`, "latin1"));
	if (i < 0) return null;
	const needle = Buffer.alloc(8);
	needle.writeBigUInt64LE(pe.va(i + 1));
	for (let j = pe.b.indexOf(needle); j >= 0; j = pe.b.indexOf(needle, j + 1)) if (j % 8 === 0) return { count: pe.b.readUInt32LE(j + 8), pointers: pe.b.readBigUInt64LE(j + 16) };
	return null;
}

let methods = 0;
const names = new Map(); // va -> name (first wins: shared generic bodies)
for (const im of md.images) {
	const cm = codeModule(im.name);
	if (!cm || pe.off(cm.pointers) < 0) continue;
	for (let t = im.typeStart; t < im.typeStart + im.typeCount; t++) {
		const d = md.typeDef(t), tn = il.fullName(t);
		for (let k = d.methodStart; k < d.methodStart + d.methodCount; k++) {
			const m = md.method(k), rid = m.token & 0xffffff;
			if (!rid || rid > cm.count) continue;
			const p = pe.u64(cm.pointers + BigInt((rid - 1) * 8));
			if (!p || names.has(p)) continue;
			names.set(p, `${tn}.${m.name}`);
		}
	}
}
// generic instances: the registration's genericMethodTable { methodSpec, pointer
// index, … } (16 bytes) into the code registration's genericMethodPointers,
// found as { count, pointers* } with count = the largest pointer index + 1
let regAt = -1;
for (const s of pe.secs) for (let o = s.raw; regAt < 0 && (s.name === ".data" || s.name === ".rdata") && o < s.raw + s.rsize - 8; o += 8) if (pe.b.readBigUInt64LE(o) === reg.types && pe.b.readBigUInt64LE(o - 8) < 1000000n) regAt = o;
const gmtCount = Number(pe.b.readBigUInt64LE(regAt - 24)), gmt = pe.b.readBigUInt64LE(regAt - 16);
let maxIdx = 0;
for (let i = 0; i < gmtCount; i++) maxIdx = Math.max(maxIdx, pe.i32(gmt + BigInt(i * 16 + 4)));
let gmp = 0n;
const isPtr = (v) => v > pe.base && pe.off(v) >= 0;
for (const s of pe.secs) for (let o = s.raw + 16; !gmp && s.name === ".rdata" && o < s.raw + s.rsize - 16; o += 8)
	if (pe.b.readBigUInt64LE(o) === BigInt(maxIdx + 1) && isPtr(pe.b.readBigUInt64LE(o + 8)) && isPtr(pe.b.readBigUInt64LE(o - 8))) gmp = pe.b.readBigUInt64LE(o + 8);
const inst = (i) => (i >= 0 ? "<" + il.ginstText(i) + ">" : "");
let generics = 0;
for (let i = 0; gmp && i < gmtCount; i++) {
	const e = gmt + BigInt(i * 16), sp = reg.methodSpecs + BigInt(pe.i32(e) * 12);
	const p = pe.u64(gmp + BigInt(pe.i32(e + 4n) * 8));
	if (!p || names.has(p)) continue;
	const m = md.method(pe.i32(sp));
	names.set(p, `${il.fullName(m.type)}${inst(pe.i32(sp + 4n))}.${m.name}${inst(pe.i32(sp + 8n))}`);
	generics++;
}
for (const [p, n] of names) { flag("m." + n, p); methods++; }

// metadata-usage slots in .data: (usage << 29) | (index << 1) | 1
// typesCount sits just before the types pointer in Il2CppMetadataRegistration
let types = 0;
for (const s of pe.secs) for (let o = s.raw; !types && (s.name === ".data" || s.name === ".rdata") && o < s.raw + s.rsize - 8; o += 8) if (pe.b.readBigUInt64LE(o + 8) === reg.types && pe.b.readBigUInt64LE(o) < 1000000n) types = Number(pe.b.readBigUInt64LE(o));
// string literals: metadata section 0 holds each one's start in section 1 (v39: no length; it runs to the next start)
const mb = fs.readFileSync(`${GAME}/BloonsTD6_Data/il2cpp_data/Metadata/global-metadata.dat`);
const sec = (i) => ({ off: mb.readInt32LE(8 + i * 12), size: mb.readInt32LE(12 + i * 12), count: mb.readInt32LE(16 + i * 12) });
const SL = sec(0), SD = sec(1);
const at = (i) => (i < SL.count ? mb.readUInt32LE(SL.off + i * 4) : SD.size);
const literal = (i) => mb.toString("utf8", SD.off + mb.readUInt32LE(SL.off + i * 4), SD.off + at(i + 1));
let slots = 0;
for (const s of pe.secs) {
	if (s.name !== ".data") continue;
	for (let o = s.raw; o < s.raw + s.rsize; o += 8) {
		const v = pe.b.readBigUInt64LE(o);
		if (v >> 32n || !(v & 1n)) continue;
		const usage = Number(v >> 29n) & 7, index = Number((v & 0x1fffffffn) >> 1n);
		let name = null;
		try {
			if (usage === 1 || usage === 2) { if (index >= types) continue; const t = il.typeOf(index); name = (usage === 1 ? "ti." : "ty.") + il.typeText(t); }
			else if (usage === 3) { if (index >= md.methodCount) continue; const m = md.method(index); name = `mi.${il.fullName(m.type)}.${m.name}`; }
			else if (usage === 6) { const x = il.slot(pe.va(o)); if (!x) continue; name = `mi.${x.owner}.${x.method}`; }
			else if (usage === 5) { if (index >= SL.count) continue; name = `str.${literal(index).slice(0, 48)}`; }
			else continue;
		} catch { continue; }
		flag(name, pe.va(o));
		slots++;
	}
}
fs.writeFileSync(out, lines.join("\n") + "\n");
console.log(`${methods} methods (${generics} generic), ${slots} slots -> ${out}`);
