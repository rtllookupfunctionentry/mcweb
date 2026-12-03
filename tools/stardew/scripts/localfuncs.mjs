// ILSpy (9.1, and 11.2 too) drops a local function that the code hands on as a
// delegate from inside a closure: the calls stay, the function is gone. Decompiled
// as C# 6, which has no local functions, the same code keeps it as a compiler-made
// method. This puts each lost one back as a local function, from that C# 6 output
// (work/csharp6/<type>.cs, made by the decompile step).
import fs from "node:fs";
import path from "node:path";

// [file under the port's StardewValley folder, type, method that holds it, local function]
export const LOST = [
	["StardewValley/GameLocation.cs", "StardewValley.GameLocation", "MakeMapModifications", "ShowSkillMastery"],
	["StardewValley/Menus/CarpenterMenu.cs", "StardewValley.Menus.CarpenterMenu", "receiveLeftClick", "ContinueDemolish"],
	["StardewValley/SaveMigrations/SaveMigrator_1_6.cs", "StardewValley.SaveMigrations.SaveMigrator_1_6", "ApplySaveFix", "HandleItem"],
];

// Index of the '}' closing the '{' at open, skipping strings and chars.
function closeBrace(text, open) {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (c === '"' || c === "'") {
			const verbatim = c === '"' && text[i - 1] === "@";
			for (i++; i < text.length; i++) {
				if (text[i] === "\\" && !verbatim) i++;
				else if (text[i] === c) {
					if (verbatim && text[i + 1] === '"') i++;
					else break;
				}
			}
		} else if (c === "/" && text[i + 1] === "/") i = text.indexOf("\n", i);
		else if (c === "{") depth++;
		else if (c === "}" && --depth === 0) return i;
	}
	throw new Error("localfuncs: unbalanced braces");
}

// Index of the '{' of the innermost block in text[from, to) that holds every use of name.
function commonBlock(text, from, to, name) {
	const stack = [];
	let common = null;
	const word = new RegExp(`^${name}\\b`);
	for (let i = from; i < to; i++) {
		const c = text[i];
		if (c === '"' || c === "'") {
			const verbatim = c === '"' && text[i - 1] === "@";
			for (i++; i < to; i++) {
				if (text[i] === "\\" && !verbatim) i++;
				else if (text[i] === c) {
					if (verbatim && text[i + 1] === '"') i++;
					else break;
				}
			}
		} else if (c === "/" && text[i + 1] === "/") i = text.indexOf("\n", i);
		else if (c === "{") stack.push(i);
		else if (c === "}") stack.pop();
		else if (c === name[0] && !/\w/.test(text[i - 1]) && word.test(text.slice(i, i + name.length + 1))) {
			if (!common) common = [...stack];
			else {
				let n = 0;
				while (n < common.length && common[n] === stack[n]) n++;
				common.length = n;
			}
		}
	}
	if (!common || !common.length) throw new Error(`localfuncs: no block holds every use of ${name}`);
	return common[common.length - 1];
}

// Splits a parameter list at its top-level commas.
function params(list) {
	const out = [];
	let depth = 0, start = 0;
	for (let i = 0; i < list.length; i++) {
		if ("<([".includes(list[i])) depth++;
		else if (">)]".includes(list[i])) depth--;
		else if (list[i] === "," && depth === 0) { out.push(list.slice(start, i).trim()); start = i + 1; }
	}
	if (list.trim()) out.push(list.slice(start).trim());
	return out;
}

function restore(src, cs6, outer, name) {
	const head = new RegExp(`^(\\t+)(?:(?:private|internal|public|static)\\s+)+(.+?)\\s+<${outer}>g__${name}\\|\\w+\\((.*)\\)$`, "m");
	const m = head.exec(cs6);
	if (!m) throw new Error(`localfuncs: ${name} not in the C# 6 decompile`);
	const open = cs6.indexOf("{", m.index + m[0].length);
	let body = cs6.slice(open, closeBrace(cs6, open) + 1);
	const kept = [];
	for (const p of params(m[3])) {
		const closure = /^ref <>c__DisplayClass\S+ (\w+)$/.exec(p);
		// A closure struct passed by ref: its fields are the outer method's locals.
		if (closure) body = body.replace(new RegExp(`\\b${closure[1]}\\.`, "g"), "");
		else kept.push(p.replace("[In][IsReadOnly] ref ", "in "));
	}
	body = body.replace(/<>4__this\./g, "this.");
	if (/<>|CS\$/.test(body)) throw new Error(`localfuncs: ${name} uses another closure; restore it by hand`);

	// The outer method in the C# 12 decompile, the overload that calls the lost function.
	const decl = new RegExp(`^(\\t+)(?:public|private|protected|internal)[^\\n(]*\\b${outer}\\(`, "gm");
	for (let d; (d = decl.exec(src));) {
		const bodyOpen = src.indexOf("{", d.index);
		const bodyClose = closeBrace(src, bodyOpen);
		if (!new RegExp(`\\b${name}\\b`).test(src.slice(bodyOpen, bodyClose))) continue;
		// At the end of the innermost block around its calls, where the variables it uses live.
		const open = commonBlock(src, bodyOpen, bodyClose + 1, name);
		const close = closeBrace(src, open);
		const indent = /^\t*/.exec(src.slice(src.lastIndexOf("\n", open) + 1))[0] + "\t";
		const lines = (m[1] + body).split("\n").map((line) => line.startsWith(m[1]) ? indent + line.slice(m[1].length) : line);
		const fn = `${indent}${m[2]} ${name}(${kept.join(", ")})\n${lines.join("\n")}\n`;
		const at = src.lastIndexOf("\n", close) + 1;
		return src.slice(0, at) + fn + src.slice(at);
	}
	throw new Error(`localfuncs: no ${outer} that calls ${name}`);
}

// The C# 6 file's usings that the C# 12 one lacks (types the restored code names).
function addUsings(src, cs6) {
	const have = new Set(src.match(/^using [^;=]+;$/gm) || []);
	const missing = (cs6.match(/^using [^;=]+;$/gm) || []).filter((u) => !have.has(u));
	if (!missing.length) return src;
	const last = [...src.matchAll(/^using [^\n]+;$/gm)].pop();
	const at = last ? last.index + last[0].length : 0;
	return src.slice(0, at) + "\n" + missing.join("\n") + src.slice(at);
}

export function restoreLocalFunctions(port, cs6Dir) {
	for (const [file, type, outer, name] of LOST) {
		const p = path.join(port, "StardewValley", file);
		const raw = fs.readFileSync(p, "utf8");
		const crlf = raw.includes("\r\n");
		const cs6 = fs.readFileSync(path.join(cs6Dir, `${type}.cs`), "utf8").replace(/\r\n/g, "\n");
		const out = addUsings(restore(raw.replace(/\r\n/g, "\n"), cs6, outer, name), cs6);
		fs.writeFileSync(p, crlf ? out.replace(/\n/g, "\r\n") : out, "utf8");
	}
	return LOST.length;
}
