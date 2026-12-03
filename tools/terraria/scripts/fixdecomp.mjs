// Mechanical fixes for ILSpy output that does not compile as-is.
//
// Usage: node fixdecomp.mjs <dir> [<dir> ...]
//   - Type.op_Implicit(x) / Type.op_Explicit(x)  ->  ((Type)(x))
//   - ((Type)(ref local)).Member                 ->  local.Member
//   - and the other ILSpy 9.1 habits listed in SIMPLE.
// Prints how many files and spots it changed.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const OP = /\b([A-Za-z_][\w.]*)\.op_(?:Implicit|Explicit)\(/;
const REFCAST = /\(\((?:[A-Za-z_][\w.<>, ]*)\)\(ref ([A-Za-z_]\w*)\)\)\./g;

// [pattern, replacement] pairs for other ILSpy 9.1 habits seen in this decompile.
const SIMPLE = [
	// TryGet... out-parameters shown as 'ref'.
	[/(\.Try(?:GetId|GetName|GetValue)\([^;]*?), ref (\w+)\)/g, "$1, out $2)"],
	// A struct constructor called on an existing local: 'v._002Ector(x, y);'.
	[/\b(\w+)\._002Ector\(/g, "$1 = new Vector2D("],
	// Protected base members reached through a cast of 'this'.
	[/\(\((?:DefaultContractResolver|RgbDevice)\)this\)\./g, "base."],
	// Nested types written without their outer type.
	[/\bItemPair<(\w+)>/g, "SlotVector<$1>.ItemPair"],
	[/\(DrawCharacter\)delegate/g, "(DynamicSpriteFont.DrawCharacter)delegate"],
	// 'x as JObject ?? new JObject()' decompiled to an untyped local and an int test.
	[/_003F (\w+) = \(JObject\)(.+?);\r\n(\t+)if \(\(int\)\1 == 0\)\r\n\3\{\r\n\3\t\1 = new JObject\(\);\r\n\3\}/g,
		"JObject $1 = ((JObject)$2) ?? new JObject();"],
];

// Index of the ')' matching the '(' just before start.
function closeParen(text, start) {
	let depth = 1;
	let inString = null;
	for (let i = start; i < text.length; i++) {
		const c = text[i];
		if (inString) {
			if (c === "\\") { i++; continue; }
			if (c === inString) inString = null;
		} else if (c === '"' || c === "'") inString = c;
		else if (c === "(") depth++;
		else if (c === ")" && --depth === 0) return i;
	}
	return -1;
}

function fixOps(text) {
	let count = 0;
	for (;;) {
		const m = OP.exec(text);
		if (!m) return [text, count];
		const open = m.index + m[0].length;
		const end = closeParen(text, open);
		if (end < 0) return [text, count];
		text = text.slice(0, m.index) + `((${m[1]})(${text.slice(open, end)}))` + text.slice(end + 1);
		count++;
	}
}

function replaceCounting(text, pattern, replacement) {
	let count = 0;
	const out = text.replace(pattern, (...args) => {
		count++;
		// Expand $1..$9 by hand so the replacement means the same as in a plain replace.
		const groups = args.slice(1, -2);
		return replacement.replace(/\$(\d)/g, (_, n) => groups[Number(n) - 1] ?? "");
	});
	return [out, count];
}

export function fixSource(src) {
	let [out, spots] = fixOps(src);
	let n;
	[out, n] = replaceCounting(out, REFCAST, "$1.");
	spots += n;
	for (const [pattern, replacement] of SIMPLE) {
		[out, n] = replaceCounting(out, pattern, replacement);
		spots += n;
	}
	return [out, spots];
}

export function fixTree(roots) {
	let files = 0;
	let spots = 0;
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(p);
			else if (entry.name.endsWith(".cs")) {
				const src = fs.readFileSync(p, "utf8").replace(/^﻿/, "");
				const [out, n] = fixSource(src);
				if (n) {
					fs.writeFileSync(p, out, "utf8");
					files++;
					spots += n;
				}
			}
		}
	};
	for (const root of roots) walk(root);
	return { files, spots };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const { files, spots } = fixTree(process.argv.slice(2));
	console.log(`fixdecomp: ${spots} spots in ${files} files`);
}
