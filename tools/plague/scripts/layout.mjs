// Field layout of the game's data classes as the native simulation sees them:
// Mono x64, LayoutKind.Sequential with Pack 8, offsets from the first field
// (what GCHandle.AddrOfPinnedObject hands the DLL).
//
//   node layout.mjs <Assembly-CSharp source dir> SPDiseaseData SPCountryData ...  → JSON on stdout
import fs from "node:fs";
import path from "node:path";

const SIZE = { bool: 1, byte: 1, sbyte: 1, short: 2, ushort: 2, char: 2, int: 4, uint: 4, float: 4, long: 8, ulong: 8, double: 8, string: 8 };
const KIND = { float: "f32", double: "f64", long: "i64", ulong: "i64", string: "ref" };

// Enums: an int unless it says otherwise (": long"), with the range of its values.
function enumInfo(src, name) {
	const short = name.split(".").pop();
	for (const file of src.files) {
		const m = fs.readFileSync(file, "utf8").match(new RegExp(`enum ${short}\\s*(?::\\s*(\\w+))?\\s*\\{([^}]*)\\}`));
		if (!m) continue;
		let v = -1, min = Infinity, max = -Infinity;
		for (const item of m[2].split(",").map((x) => x.trim()).filter(Boolean)) {
			const eq = item.match(/=\s*(-?\d+)/);
			v = eq ? Number(eq[1]) : v + 1;
			min = Math.min(min, v);
			max = Math.max(max, v);
		}
		return { size: SIZE[m[1] || "int"], range: [min, max] };
	}
	return null;
}

export function layout(dir, cls) {
	const src = { files: [] };
	(function walk(d) {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) walk(p);
			else if (e.name.endsWith(".cs")) src.files.push(p);
		}
	})(dir);
	const file = src.files.find((f) => path.basename(f) === `${cls}.cs`);
	if (!file) throw new Error(`no ${cls}.cs`);
	const text = fs.readFileSync(file, "utf8");
	if (!/LayoutKind\.Sequential[^\]]*Pack = 8/.test(text)) throw new Error(`${cls} isn't Sequential, Pack 8`);
	const fields = [];
	let at = 0;
	// Instance fields only: "public <type> <name>;" or "... = <value>;" at class level (one tab in).
	for (const m of text.matchAll(/^\t(?:public|private|internal|protected) (?!static|const)([\w.]+) (\w+)(?: = ([^;]+))?;/gm)) {
		const [, type, name, init] = m;
		const en = SIZE[type] ? null : enumInfo(src, type), size = SIZE[type] ?? en?.size;
		if (!size) throw new Error(`${cls}.${name}: unknown type ${type}`);
		const align = Math.min(size, 8);
		at = Math.ceil(at / align) * align;
		const kind = KIND[type] || (size === 8 ? "i64" : size === 1 ? "i8" : size === 2 ? "i16" : "i32");
		fields.push({ name, type, offset: at, size, kind, init: init?.trim(), ...(en ? { range: en.range } : {}) });
		at += size;
	}
	return { name: cls, size: Math.ceil(at / 8) * 8, fields };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1].endsWith("layout.mjs")) {
	const [dir, ...classes] = process.argv.slice(2);
	console.log(JSON.stringify(classes.map((c) => layout(dir, c)), null, 1));
}
