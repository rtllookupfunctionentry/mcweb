// node rzdec.mjs <Class.Method[#n] | 0xaddr> [Class ...]: decompiles one method
// with rz-ghidra (Cutter's rizin), its first argument typed as the method's
// class and every listed class laid out as a C struct from the field-offset
// tables, so field reads print by name. Needs rznames.mjs's names.rz next to
// the Cutter folder (~/.mcweb/btd6/cutter). Reads the player's own copy.
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { openIl2cpp } from "./il2cpp.mjs";

const GAME = process.env.BTD6_GAME || "C:/Program Files (x86)/Steam/steamapps/common/BloonsTD6";
const CUT = `${os.homedir()}/.mcweb/btd6/cutter`.replace(/\\/g, "/");
const RZ = `${CUT}/Cutter-v2.5.0-Windows-x86_64`;
const il = openIl2cpp(GAME);
const { pe, md, reg } = il;
// --this=N: the class goes on argN (2 when the method returns a struct through a hidden pointer)
const argv = process.argv.slice(2), thisArg = (argv.find((a) => a.startsWith("--this=")) || "--this=1").slice(7);
const [target, ...more] = argv.filter((a) => !a.startsWith("--"));
if (!target) throw new Error("usage: node rzdec.mjs <Class.Method[#n] | 0xaddr> [Class ...]");

const typeIndex = new Map(), short = new Map();
for (const im of md.images) for (let t = im.typeStart; t < im.typeStart + im.typeCount; t++) {
	const n = il.fullName(t);
	typeIndex.set(n, t);
	const s = n.slice(n.lastIndexOf(".") + 1);
	if (!short.has(s)) short.set(s, n);
}
const find = (n) => typeIndex.get(n) ?? typeIndex.get(short.get(n));
const cname = (t) => "T_" + il.fullName(t).replace(/^.*\./, "").replace(/[^A-Za-z0-9_]/g, "_");

let addr, cls = null;
if (target.startsWith("0x")) addr = target;
else {
	const [name, nth] = target.split("#"), dot = name.includes("..") ? name.indexOf("..") : name.lastIndexOf("."); // (Class..ctor)
	cls = find(name.slice(0, dot));
	if (cls === undefined) throw new Error(`no class ${name.slice(0, dot)}`);
	const d = md.typeDef(cls), want = name.slice(dot + 1), hits = [];
	for (let k = d.methodStart; k < d.methodStart + d.methodCount; k++) if (md.method(k).name === want) hits.push(il.methodPointer(k));
	if (!hits.length) throw new Error(`no method ${name}`);
	if (hits.length > 1 && nth === undefined) console.error(`(${hits.length} overloads; #0..#${hits.length - 1})`);
	addr = "0x" + hits[Number(nth || 0)].toString(16);
}

// C structs: instance fields (own + parents') at their offsets; a reference to
// another listed class is that struct's pointer, other references void*
const classes = [cls, ...more.map((n) => { const t = find(n); if (t === undefined) throw new Error(`no class ${n}`); return t; })].filter((t) => t !== null && t !== undefined);
const listed = new Set(classes);
const PRIM = { 2: ["uint8_t", 1], 3: ["uint16_t", 2], 4: ["int8_t", 1], 5: ["uint8_t", 1], 6: ["int16_t", 2], 7: ["uint16_t", 2], 8: ["int32_t", 4], 9: ["uint32_t", 4], 0xa: ["int64_t", 8], 0xb: ["uint64_t", 8], 0xc: ["float", 4], 0xd: ["double", 8], 0x18: ["int64_t", 8] };
function fieldsOf(t, out = []) {
	const d = md.typeDef(t);
	if (d.parent >= 0) { const p = il.typeOf(d.parent); if (p.def !== undefined) fieldsOf(p.def, out); }
	const tab = pe.u64(reg.fieldOffsets + BigInt(t * 8));
	for (let i = 0; i < d.fieldCount; i++) {
		const f = md.field(d.fieldStart + i), ft = il.typeOf(f.typeIndex);
		if (ft.attrs & 0x50) continue; // static / literal
		const off = tab ? pe.i32(tab + BigInt(i * 4)) : -1;
		if (off < 0) continue;
		let ctype, size;
		if (PRIM[ft.kind]) [ctype, size] = PRIM[ft.kind];
		else if (ft.kind === 0x11) { ctype = null; size = 0; } // value type: padding
		else { ctype = ft.def !== undefined && listed.has(ft.def) && ft.kind !== 0x15 ? `struct ${cname(ft.def)} *` : "void *"; size = 8; }
		out.push({ name: f.name.replace(/[^A-Za-z0-9_]/g, "_"), off, ctype, size, text: il.typeText(ft) });
	}
	return out;
}
let h = classes.map((t) => `struct ${cname(t)};`).join("\n") + "\n";
for (const t of classes) {
	const fs_ = fieldsOf(t).sort((a, b) => a.off - b.off);
	let at = 0, pad = 0, body = "\tvoid *klass;\n\tvoid *monitor;\n";
	at = 16;
	for (const f of fs_) {
		if (f.off < at || !f.ctype) continue;
		if (f.off > at) body += `\tuint8_t _p${pad++}[${f.off - at}];\n`;
		body += `\t${f.ctype} ${f.name}; // ${f.text}\n`;
		at = f.off + f.size;
	}
	h += `struct ${cname(t)} {\n${body}};\n`;
}
const hdr = `${CUT}/dec.h`;
fs.writeFileSync(hdr, h);

const sleigh = `${RZ}/lib/rizin/plugins/rz_ghidra_sleigh`;
const cmds = [`e ghidra.sleighhome=${sleigh}`, "e scr.color=0", `to ${hdr}`, `s ${addr}`, "af"];
if (cls !== null) cmds.push(`afvt arg${thisArg} "struct ${cname(cls)} *"`);
cmds.push(argv.includes("--asm") ? "pdf" : "pdg"); // --asm: the disassembly (float maths the decompiler drops)
const out = execFileSync(`${RZ}/rizin.exe`, ["-q", "-e", "bin.str.enable=false", "-i", `${CUT}/names.rz`, "-c", cmds.join("; "), `${GAME}/GameAssembly.dll`], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
// the first-call metadata init block is noise
process.stdout.write(out.replace(/\r\n/g, "\n").replace(/\n {4}if \(\*\(char \*\)0x[0-9a-f]+ == '\\0'\) \{\n(?: {8}.*\n)+? {4}\}\n/, "\n"));
