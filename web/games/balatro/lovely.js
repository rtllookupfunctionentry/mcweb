// Lovely, the desktop mod loader for Balatro, done ahead of time in the browser.
// On a PC, Lovely is a native DLL that patches each Lua file as the game loads it.
// The browser can't run that, so this file reads the same patch files and makes
// the same changes before the game starts, following Lovely 0.10's own rules
// (crates/lovely-core: patch order, wildcard lines, regex inserts, copy order,
// module preloads, {{lovely:vars}}, .lovelyignore and Mods/lovely/blacklist.txt).
// What can only be known while the game runs (shader text Steamodded passes to
// lovely.apply_patches) is handed to the Lua side (lovely-web/runtime.lua) as a
// table of finished results, with the patches themselves as a fallback.

import { toLua51 } from "./lua51.js";

/** love.js keeps the save folder here (identity "Balatro"). Lovely's mod folder is <this>/Mods. */
export const SAVE_DIR = "/home/web_user/love/Balatro";
export const MOD_DIR = `${SAVE_DIR}/Mods`;

// ---- TOML (everything Lovely patch files use) ----
export function parseToml(text) {
	const src = String(text).replace(/\r\n/g, "\n").replace(/^﻿/, "");
	const root = {};
	let table = root;
	let i = 0;
	const err = (what) => { const line = src.slice(0, i).split("\n").length; return new Error(`${what} (line ${line})`); };
	const ws = () => { while (src[i] === " " || src[i] === "\t") i++; };
	const skip = () => {
		for (;;) {
			const c = src[i];
			if (c === " " || c === "\t" || c === "\n" || c === "\r") i++;
			else if (c === "#") while (i < src.length && src[i] !== "\n") i++;
			else return;
		}
	};
	const ESC = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\x1b", '"': '"', "\\": "\\" };
	const escape = () => {
		const c = src[++i];
		if (c === "u" || c === "U") {
			const len = c === "u" ? 4 : 8;
			const hex = src.slice(i + 1, i + 1 + len);
			if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== len) throw err("bad \\u escape");
			i += len + 1;
			return String.fromCodePoint(parseInt(hex, 16));
		}
		if (c === "x") { const hex = src.slice(i + 1, i + 3); i += 3; return String.fromCharCode(parseInt(hex, 16)); }
		if (!(c in ESC)) throw err(`bad escape \\${c}`);
		i++;
		return ESC[c];
	};
	const string = () => {
		if (src.startsWith('"""', i) || src.startsWith("'''", i)) {
			const q = src[i];
			i += 3;
			if (src[i] === "\n") i++;
			let s = "";
			for (;;) {
				if (i >= src.length) throw err("a text never ends");
				if (src.startsWith(q.repeat(3), i)) {
					let extra = 0;
					while (src[i + 3 + extra] === q && extra < 2) extra++;
					s += q.repeat(extra);
					i += 3 + extra;
					return s;
				}
				if (q === '"' && src[i] === "\\") {
					if (/^\\[ \t]*\n/.test(src.slice(i, i + 64))) { i++; while (/[ \t\n]/.test(src[i] || "")) i++; continue; }
					s += escape();
					continue;
				}
				s += src[i++];
			}
		}
		const q = src[i++];
		let s = "";
		while (src[i] !== q) {
			if (i >= src.length || src[i] === "\n") throw err("a text never ends");
			if (q === '"' && src[i] === "\\") { s += escape(); continue; }
			s += src[i++];
		}
		i++;
		return s;
	};
	const key = () => {
		const parts = [];
		for (;;) {
			ws();
			if (src[i] === '"' || src[i] === "'") parts.push(string());
			else {
				const m = /^[A-Za-z0-9_-]+/.exec(src.slice(i, i + 200));
				if (!m) throw err("a key this can't read");
				parts.push(m[0]);
				i += m[0].length;
			}
			ws();
			if (src[i] !== ".") return parts;
			i++;
		}
	};
	const value = () => {
		const c = src[i];
		if (c === '"' || c === "'") return string();
		if (c === "[") {
			i++;
			const list = [];
			for (;;) {
				skip();
				if (src[i] === "]") { i++; return list; }
				list.push(value());
				skip();
				if (src[i] === ",") i++;
				else if (src[i] !== "]") throw err("a list this can't read");
			}
		}
		if (c === "{") {
			i++;
			const t = {};
			ws();
			if (src[i] === "}") { i++; return t; }
			for (;;) {
				const k = key();
				if (src[i++] !== "=") throw err("missing = in an inline table");
				ws();
				set(t, k, value());
				ws();
				if (src[i] === ",") { i++; continue; }
				if (src[i] === "}") { i++; return t; }
				throw err("an inline table this can't read");
			}
		}
		const m = /^[A-Za-z0-9_+.:-]+/.exec(src.slice(i, i + 100));
		if (!m) throw err("a value this can't read");
		i += m[0].length;
		const w = m[0];
		if (w === "true") return true;
		if (w === "false") return false;
		if (/^[+-]?(inf|nan)$/.test(w)) return w.includes("nan") ? NaN : w.startsWith("-") ? -Infinity : Infinity;
		const n = Number(w.replace(/_/g, ""));
		if (/^[+-]?0[xob]/i.test(w)) return parseInt(w.replace(/_/g, "").replace(/^([+-]?)0o/i, "$10").replace(/^([+-]?)0b/i, "$1"), /0x/i.test(w) ? 16 : /0b/i.test(w) ? 2 : 8);
		return Number.isNaN(n) ? w : n;
	};
	const set = (t, path, v) => {
		let at = t;
		path.slice(0, -1).forEach((p) => { at = (at[p] ||= {}); if (Array.isArray(at)) at = at[at.length - 1]; });
		at[path[path.length - 1]] = v;
	};
	for (;;) {
		skip();
		if (i >= src.length) return root;
		if (src[i] === "[") {
			const array = src[i + 1] === "[";
			i += array ? 2 : 1;
			const path = key();
			if (src.slice(i, i + (array ? 2 : 1)) !== (array ? "]]" : "]")) throw err("a table name this can't read");
			i += array ? 2 : 1;
			let at = root;
			path.forEach((part, n) => {
				const last = n === path.length - 1;
				if (last && array) { (at[part] ||= []).push({}); at = at[part][at[part].length - 1]; }
				else { at[part] ||= {}; at = Array.isArray(at[part]) ? at[part][at[part].length - 1] : at[part]; }
			});
			table = at;
		} else {
			const k = key();
			if (src[i++] !== "=") throw err("missing = sign");
			ws();
			set(table, k, value());
		}
	}
}

// ---- pattern patches ----
/** Lovely's wildcard match (the wildmatch crate): * any run, ? one character, the whole line. */
export function wildMatch(pattern, s) {
	let p = 0, t = 0, star = -1, mark = 0;
	while (t < s.length) {
		// (* first: a literal * in the line must not be eaten as a plain character match)
		if (p < pattern.length && pattern[p] === "*") { star = p++; mark = t; }
		else if (p < pattern.length && (pattern[p] === "?" || pattern[p] === s[t])) { p++; t++; }
		else if (star >= 0) { p = star + 1; t = ++mark; }
		else return false;
	}
	while (pattern[p] === "*") p++;
	return p === pattern.length;
}
const rustTrim = (s) => s.replace(/^[\s\u0085]+|[\s\u0085]+$/g, "");
const rawLines = (text) => (text === "" ? [] : text.split(/(?<=\n)/));

/** One pattern patch (pattern.rs). Returns [text, hits]. */
export function applyPattern(text, p) {
	const want = String(p.pattern).split(/\r?\n/);
	if (want.length && want[want.length - 1] === "" && String(p.pattern).endsWith("\n")) want.pop();
	const wm = want.map(rustTrim);
	if (!wm.length) return [text, 0];
	const lines = rawLines(text);
	let found = [];
	for (let n = 0; n + wm.length <= lines.length;) {
		if (wm.every((w, k) => wildMatch(w, rustTrim(lines[n + k])))) {
			found.push([n, p.match_indent ? /^[ \t]*/.exec(lines[n])[0] : ""]);
			n += wm.length;
		} else n++;
	}
	const hits = found.length;
	if (!hits) return [text, 0];
	if (p.times != null && found.length > p.times) found = found.slice(0, p.times);
	const payloadFor = (indent) => {
		const body = String(p.payload ?? "");
		let out = body.split(/(?<=\n)/).filter((x) => x !== "").map((x) => indent + x).join("");
		if (!body.endsWith("\n")) out += "\n";
		return out;
	};
	const out = [];
	let at = 0;
	for (const [n, indent] of found) {
		out.push(lines.slice(at, n).join(""));
		const matched = lines.slice(n, n + wm.length).join("");
		const pay = payloadFor(indent);
		if (p.position === "before") out.push(pay, matched);
		else if (p.position === "after") out.push(matched, pay);
		else out.push(pay);
		at = n + wm.length;
	}
	out.push(lines.slice(at).join(""));
	return [out.join(""), hits];
}

// ---- regex patches (Rust regex syntax -> JavaScript) ----
const POSIX = { alnum: "0-9A-Za-z", alpha: "A-Za-z", ascii: "\\x00-\\x7F", blank: "\\t ", cntrl: "\\x00-\\x1F\\x7F", digit: "0-9", graph: "!-~", lower: "a-z", print: " -~", punct: "!-\\/:-@\\[-`{-~", space: "\\t\\n\\v\\f\\r ", upper: "A-Z", word: "0-9A-Za-z_", xdigit: "0-9A-Fa-f" };
/** A JavaScript RegExp for a Lovely regex patch (multi-line, crlf, optional verbose). */
export function rustRegex(pattern, verbose = false) {
	let src = String(pattern);
	let flags = "gmd";
	let x = !!verbose;
	// leading flag groups: (?x) (?s) (?i) (?m) (?-x) ...
	for (let m; (m = /^\(\?([a-zA-Z-]+)\)/.exec(src));) {
		let on = true;
		for (const f of m[1]) {
			if (f === "-") { on = false; continue; }
			if (f === "x") x = on;
			else if (f === "s") flags = on ? flags.replace("s", "") + "s" : flags.replace("s", "");
			else if (f === "i") flags = on ? flags.replace("i", "") + "i" : flags.replace("i", "");
			else if (f === "m") flags = on ? flags : flags.replace("m", "");
		}
		src = src.slice(m[0].length);
	}
	let out = "";
	let inClass = false;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (c === "\\") {
			const d = src[i + 1];
			if (d === undefined) { out += "\\\\"; continue; }
			i++;
			if (!inClass && d === "A") out += "(?<![\\s\\S])";
			else if (!inClass && d === "z") out += "(?![\\s\\S])";
			else if (d === "p" || d === "P") {
				let cls = src[i + 1];
				if (cls === "{") { const e = src.indexOf("}", i); cls = src.slice(i + 1, e + 1); i = e; } else i++;
				out += `\\${d}${cls.startsWith("{") ? cls : `{${cls}}`}`;
				if (!flags.includes("u")) flags += "u";
			} else if (d === "x" && src[i + 1] === "{") { const e = src.indexOf("}", i); out += `\\u{${src.slice(i + 2, e)}}`; i = e; if (!flags.includes("u")) flags += "u"; }
			else if (x && (d === " " || d === "#")) out += d === " " ? " " : "#";
			else out += "\\" + d;
			continue;
		}
		if (inClass) {
			if (c === "[" && src[i + 1] === ":") {
				const e = src.indexOf(":]", i);
				const name = src.slice(i + 2, e);
				if (e > 0 && POSIX[name.replace(/^\^/, "")]) { out += POSIX[name.replace(/^\^/, "")]; i = e + 1; continue; }
			}
			if (c === "[") { out += "\\["; continue; }
			if (c === "]") inClass = false;
			out += c;
			continue;
		}
		if (x && /\s/.test(c)) continue;
		if (x && c === "#") { while (i < src.length && src[i] !== "\n") i++; continue; }
		if (c === "[") {
			inClass = true;
			out += c;
			if (src[i + 1] === "^") { out += "^"; i++; }
			if (src[i + 1] === "]") { out += "\\]"; i++; }
			continue;
		}
		if (c === "(" && src.startsWith("(?P<", i)) { out += "(?<"; i += 3; continue; }
		if (c === "(" && src.startsWith("(?P=", i)) { const e = src.indexOf(")", i); out += `\\k<${src.slice(i + 4, e)}>`; i = e; continue; }
		out += c;
	}
	if (flags.includes("u")) out = out.replace(/\\([^\w\s\\^$.*+?()[\]{}|\/-])/g, "$1");
	return new RegExp(out, flags);
}

/** $1, $name, ${name} and $$, as Rust's regex interpolation does them. */
function interpolate(template, groupText) {
	let out = "";
	for (let i = 0; i < template.length; i++) {
		const c = template[i];
		if (c !== "$") { out += c; continue; }
		if (template[i + 1] === "$") { out += "$"; i++; continue; }
		let name = null, end = i;
		if (template[i + 1] === "{") {
			const e = template.indexOf("}", i + 2);
			if (e > i + 2) { name = template.slice(i + 2, e); end = e; }
		} else {
			const m = /^[_0-9A-Za-z]+/.exec(template.slice(i + 1));
			if (m) { name = m[0]; end = i + m[0].length; }
		}
		if (name === null) { out += "$"; continue; }
		out += groupText(name) ?? "";
		i = end;
	}
	return out;
}
const isWord = (ch) => !!ch && /[A-Za-z0-9_]/.test(ch);

/** One regex patch (regex.rs). Returns [text, hits]. */
export function applyRegex(text, p) {
	const re = rustRegex(p.pattern, !!p.verbose);
	let matches = [...text.matchAll(re)];
	const hits = matches.length;
	if (!hits) return [text, 0];
	if (p.times != null && matches.length > p.times) matches = matches.slice(0, p.times);
	let rope = text;
	let delta = 0;
	for (const m of matches) {
		const span = (name) => {
			const idx = /^\d+$/.test(name) ? m.indices[Number(name)] : m.indices.groups?.[name];
			return idx;
		};
		const groupText = (name) => {
			const s = span(name);
			return s ? text.slice(s[0], s[1]) : null;
		};
		const linePrepend = interpolate(String(p.line_prepend ?? ""), groupText);
		const rootName = String(p.root_capture ?? "0").replace(/\$/g, "");
		const root = span(rootName);
		if (!root) throw new Error(`the capture group '${rootName}' isn't in the regex`);
		const ts = root[0] + delta, te = root[1] + delta;
		const lined = String(p.payload ?? "").split(/(?<=\n)/).filter((s) => s !== "").map((s) => linePrepend + s).join("");
		let payload = interpolate(lined, groupText);
		const pre = p.position === "after" ? te : ts;
		if (isWord(payload[0]) && pre > 0 && isWord(rope[pre - 1])) payload = " " + payload;
		const post = p.position === "before" ? ts : te;
		if (isWord(payload[payload.length - 1]) && post < rope.length && isWord(rope[post])) payload += " ";
		if (p.position === "before") { rope = rope.slice(0, ts) + payload + rope.slice(ts); delta += payload.length; }
		else if (p.position === "after") { rope = rope.slice(0, te) + payload + rope.slice(te); delta += payload.length; }
		else { rope = rope.slice(0, ts) + payload + rope.slice(te); delta += payload.length - (te - ts); }
	}
	return [rope, hits];
}

/** One copy patch (copy.rs): each part, then the payload, each followed by a newline. */
export function applyCopy(text, p, parts) {
	let rope = text;
	for (const part of [...parts, ...(p.payload != null ? [String(p.payload)] : [])]) {
		if (p.position === "prepend") rope = part + "\n" + rope;
		else rope = rope + "\n" + part;
	}
	return rope;
}

export function interpolateVars(text, vars, missing) {
	return text.replace(/\{\{lovely:(\w+)\}\}/g, (m, k) => {
		if (Object.prototype.hasOwnProperty.call(vars, k)) return vars[k];
		missing?.add(k);
		return m;
	});
}

// ---- reading the mods folder the way Lovely does ----
const dec = new TextDecoder();
const enc = new TextEncoder();
const lower = (s) => s.toLowerCase();
const byName = (a, b) => { const x = lower(a.split("/").pop()), y = lower(b.split("/").pop()); return x < y ? -1 : x > y ? 1 : 0; };
const targetsOf = (p) => (Array.isArray(p.target) ? p.target : p.target != null ? [p.target] : []).map(String);

/**
 * All patches, in Lovely's order. mods = [{ dir, files: { path: bytes } }] (one entry
 * per folder in Mods/). Returns { patches, vars, problems }.
 */
export function collectPatches(mods, { blacklist = new Set(), ignored = new Set() } = {}) {
	const patches = [];
	const vars = {};
	const problems = [];
	const list = mods.filter((m) => !blacklist.has(m.dir) && !ignored.has(m.dir)).sort((a, b) => byName(a.dir, b.dir));
	for (const mod of list) {
		const tomls = [];
		if (mod.files["lovely.toml"]) tomls.push("lovely.toml");
		tomls.push(...Object.keys(mod.files).filter((f) => /^lovely\/.+\.toml$/i.test(f) && /\.toml$/.test(f)).sort(byName));
		const modPath = `${MOD_DIR}/${mod.dir}`;
		for (const file of tomls) {
			let toml;
			try {
				const text = dec.decode(mod.files[file]).replaceAll("{{lovely_hack:patch_dir}}", modPath.replace(/\\/g, "\\\\"));
				toml = parseToml(text);
			} catch (e) {
				problems.push(`${mod.dir}/${file}: ${e.message}`);
				continue;
			}
			const priority = Math.trunc(Number(toml.manifest?.priority) || 0);
			Object.assign(vars, Object.fromEntries(Object.entries(toml.vars || {}).map(([k, v]) => [k, String(v)])));
			for (const patch of toml.patches || []) {
				const kind = ["pattern", "regex", "copy", "module"].find((k) => patch[k]);
				if (!kind) continue;
				const p = patch[kind];
				const entry = { kind, p, priority, mod, file };
				if (kind === "copy") {
					entry.parts = [];
					for (const s of p.sources || []) {
						const b = mod.files[String(s).replace(/\\/g, "/").replace(/^\.\//, "")];
						if (!b) { problems.push(`${mod.dir}: it copies ${s}, which isn't in the mod.`); entry.parts = null; break; }
						entry.parts.push(dec.decode(b));
					}
					if (!entry.parts) continue;
				}
				if (kind === "module") {
					const path = String(p.source).replace(/\\/g, "/").replace(/^\.\//, "");
					const b = mod.files[path];
					if (!b) { problems.push(`${mod.dir}: its module ${p.name} needs ${p.source}, which isn't in the mod.`); continue; }
					entry.content = dec.decode(b);
					entry.display = path;
				}
				patches.push(entry);
			}
		}
	}
	return { patches, vars, problems };
}

/** Lovely's order for one target: copies, then patterns, then regexes, each stable-sorted by priority. */
function orderFor(patches, target) {
	const mine = patches.filter((x) => x.kind !== "module" && targetsOf(x.p).includes(target));
	const sorted = (list) => list.map((x, k) => [x, k]).sort((a, b) => a[0].priority - b[0].priority || a[1] - b[1]).map(([x]) => x);
	return [...sorted(mine.filter((x) => x.kind === "copy")), ...sorted([...mine.filter((x) => x.kind === "pattern"), ...mine.filter((x) => x.kind === "regex")])];
}

/** Applies every patch for one target to one buffer. Returns { text, count, problems }. */
export function patchBuffer(patches, vars, target, text) {
	let out = text;
	let count = 0;
	const problems = [];
	for (const x of orderFor(patches, target)) {
		try {
			if (x.kind === "copy") { out = applyCopy(out, x.p, x.parts); count++; continue; }
			const [next, hits] = (x.kind === "pattern" ? applyPattern : applyRegex)(out, x.p);
			if (!hits) problems.push({ mod: x.mod.dir, target, kind: x.kind, pattern: String(x.p.pattern).slice(0, 80) });
			else count++;
			out = next;
		} catch (e) {
			problems.push({ mod: x.mod.dir, target, kind: x.kind, error: e.message });
		}
	}
	const missing = new Set();
	out = interpolateVars(out, vars, missing);
	for (const k of missing) problems.push({ target, error: `no lovely var ${k}` });
	return { text: out, count, problems };
}

export const targetSet = (patches) => {
	const set = new Set();
	for (const x of patches) {
		if (x.kind === "module") { if (x.p.load_now && x.p.before) set.add(String(x.p.before)); continue; }
		for (const t of targetsOf(x.p)) set.add(t);
	}
	return set;
};

// ---- mods that need a loader ----
const jsonOf = (bytes) => { try { return JSON.parse(dec.decode(bytes).replace(/^﻿/, "")); } catch { return null; } };
/** What a mod folder is. Several can be true at once. */
export function kindsOf(files) {
	const paths = Object.keys(files);
	const has = (p) => !!files[p];
	const kinds = new Set();
	if (has("lovely.toml") || paths.some((p) => /^lovely\/.+\.toml$/i.test(p))) kinds.add("lovely");
	if (has("src/preflight/core.lua") && has("version.lua")) kinds.add("steamodded");
	if (has("balamod.lua") && has("patches.lua") && has("balamod_version.lua")) kinds.add("balamod");
	if (!kinds.has("steamodded")) {
		for (const p of paths) {
			if (/\.json$/i.test(p) && p.split("/").length >= 1 && !/^(localization|assets)\//i.test(p)) {
				const j = jsonOf(files[p]);
				if (j && typeof j.id === "string" && typeof j.main_file === "string") { kinds.add("smods"); break; }
			}
		}
		if (!kinds.has("smods")) {
			for (const p of paths) {
				if (!/\.lua$/i.test(p) || p.includes("/")) continue;
				const head = dec.decode(files[p].subarray(0, 400));
				if (/^\s*---\s*STEAMODDED HEADER/m.test(head)) { kinds.add("smods"); break; }
			}
		}
	}
	const man = has("manifest.json") ? jsonOf(files["manifest.json"]) : null;
	if (man && has("main.lua") && ["id", "name", "version", "description", "author", "load_before", "load_after"].every((k) => k in man)) kinds.add("balamod-mod");
	return kinds;
}
/** A Steamodded mod's ids, from its json manifest or its Lua header. */
export function smodsIds(files) {
	const ids = [];
	const base = (p) => p.replace(/[^/]*$/, "");
	for (const [p, b] of Object.entries(files)) {
		if (/^(.*\/)?(localization|assets)\//i.test(p)) continue;
		if (/\.json$/i.test(p)) { const j = jsonOf(b); if (j && typeof j.id === "string" && typeof j.main_file === "string") ids.push({ id: j.id, base: base(p) }); }
		else if (/\.lua$/i.test(p) && p.split("/").length <= 2) {
			const head = dec.decode(b.subarray(0, 1500));
			if (/^\s*---\s*STEAMODDED HEADER/m.test(head)) { const m = /^\s*---\s*MOD_ID:\s*(\S+)/m.exec(head); if (m) ids.push({ id: m[1], base: base(p) }); }
		}
	}
	return ids;
}

// ---- turning it all into files for the game archive ----
const SHADER = /\.(fs|vs|glsl|frag|vert)$/i;
/** WebGL needs constant loop bounds (the same fix tools/balatro/build.mjs makes to the game's own shaders). */
export function webglShaderFix(text) {
	let fixed = text;
	const bounds = new Set();
	for (const m of text.matchAll(/for\s*\(\s*int\s+\w+\s*=\s*-?\s*([A-Za-z_]\w*)\s*;\s*\w+\s*[<>=!]+\s*([A-Za-z_]\w*)/g)) { bounds.add(m[1]); bounds.add(m[2]); }
	for (const name of bounds) fixed = fixed.replace(new RegExp(`(^|[^\\w])int\\s+${name}\\s*=\\s*(-?\\d+)\\s*;`, "m"), `$1const int ${name} = $2;`);
	return fixed;
}

/** A Lua string literal for any text (bytes kept as they are). */
export function luaString(s) {
	let out = '"';
	for (const ch of String(s)) {
		const c = ch.codePointAt(0);
		if (ch === '"' || ch === "\\") out += "\\" + ch;
		else if (ch === "\n") out += "\\n";
		else if (ch === "\r") out += "\\r";
		else if (c < 32 || c === 127) out += "\\" + String(c).padStart(3, "0");
		else out += ch;
	}
	return out + '"';
}
const luaValue = (v) => {
	if (v === null || v === undefined) return "nil";
	if (typeof v === "boolean") return String(v);
	if (typeof v === "number") return Number.isFinite(v) ? String(v) : "0";
	if (typeof v === "string") return luaString(v);
	if (Array.isArray(v)) return `{${v.map(luaValue).join(",")}}`;
	return `{${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `[${luaString(k)}]=${luaValue(x)}`).join(",")}}`;
};
export const toLuaTable = luaValue;

const WEB_SHIM_END = "      wait = function() end,\n    }\n  end\nend\n";

/**
 * Builds every changed or added file of a modded game. game = { paths: [...], text(path) }
 * (text is sync or async and returns null if the file isn't there). mods = [{ dir, files,
 * kinds }] for Mods/ plus, for Balamod, its loader and its mods. Returns
 * { files: Map(path -> string | Uint8Array), problems: [strings], counts }.
 */
export async function assemble(game, { lovelyMods = [], balamod = null, balamodMods = [], runtime = {}, blacklist, ignored, vars: savedVars = {} }) {
	const files = new Map();
	const problems = [];
	const note = (s) => { if (!problems.includes(s)) problems.push(s); };
	const gamePaths = new Set(game.paths);
	const gameText = async (p) => (gamePaths.has(p) ? await game.text(p) : null);

	// Lovely patches
	const { patches, vars, problems: tomlProblems } = collectPatches(lovelyMods, { blacklist, ignored });
	tomlProblems.forEach(note);
	Object.assign(vars, savedVars);
	const active = lovelyMods.filter((m) => !blacklist?.has(m.dir) && !ignored?.has(m.dir));
	const smods = active.find((m) => m.kinds?.has("steamodded"));
	const byId = new Map(); // Steamodded mod id -> { mod, base } (base = the folder its manifest is in)
	for (const m of active) for (const { id, base } of smodsIds(m.files)) if (!byId.has(id)) byId.set(id, { mod: m, base });
	if (smods) byId.set("_", { mod: smods, base: "" });

	// Where each target lives. Lua the game loads by file -> patched in place. Shaders and
	// anything else that reaches lovely.apply_patches -> the runtime table.
	const fileFor = (target) => {
		const t = target.replace(/^@/, "");
		if (gamePaths.has(t)) return { where: "game", path: t };
		const sm = /^=\[SMODS (\S+) "(.+)"\]$/.exec(t);
		if (sm) {
			const owner = byId.get(sm[1]);
			if (!owner) return null;
			const { mod, base } = owner;
			const rel = sm[2];
			if (SHADER.test(rel)) return mod.files[`${base}assets/shaders/${rel}`] ? { where: "runtime", mod, path: `${base}assets/shaders/${rel}` } : { where: "runtime" };
			return mod.files[base + rel] ? { where: "mod", mod, path: base + rel } : { where: "runtime" };
		}
		if (/^=\[lovely /.test(t)) return { where: "module" };
		if (/^=\[love /.test(t)) return { where: "engine" };
		if (!t.includes("/") && SHADER.test(t) && gamePaths.has(`resources/shaders/${t}`)) return { where: "runtime", path: `resources/shaders/${t}`, shader: true };
		return { where: "runtime" };
	};

	const modOut = new Map(); // `${dir}/${path}` -> text (mod files patched in place)
	const runtimeIndex = {}; // name -> [{ len, head, file }]
	const runtimeTargets = new Set();
	const shaderTexts = new Map(); // shader path -> the text the game compiles
	let textN = 0;
	const putText = (text) => { const name = `lovely-web/t/${++textN}.txt`; files.set(name, text); return name; };
	let applied = 0;
	// (a patch that finds nothing is normal: mods aim some at several files, or at other game
	// versions. Lovely only logs those, so they go to `misses`; errors go to `problems`.)
	const misses = [];
	const reportMiss = (list) => {
		for (const pr of list) {
			if (pr.error) note(`${pr.mod ? pr.mod + ": " : ""}${pr.target}: ${pr.error}`);
			else misses.push(`${pr.mod}: a ${pr.kind} patch for ${pr.target} found nothing to change (${pr.pattern})`);
		}
	};

	const loadNowBefore = new Map(); // target -> [module names]
	for (const x of patches) if (x.kind === "module" && x.p.load_now && x.p.before) {
		const b = String(x.p.before);
		if (!loadNowBefore.has(b)) loadNowBefore.set(b, []);
		loadNowBefore.get(b).push(x);
	}

	let mainText = null, mainShim = "";
	const targets = targetSet(patches);
	targets.add("main.lua");
	for (const target of targets) {
		const at = fileFor(target);
		if (!at) { note(`Patches for ${target} wait on a mod that isn't on.`); continue; }
		if (at.where === "module") continue; // done with the modules below
		if (at.where === "engine") continue; // LÖVE's own built-in Lua (wrap_*.lua) has no text in the browser to change
		if (at.where === "runtime") {
			runtimeTargets.add(target);
			let input = null;
			if (at.shader) input = await gameText(at.path);
			else if (at.mod) input = webglShaderFix(dec.decode(at.mod.files[at.path]));
			if (input != null) {
				const r = patchBuffer(patches, vars, target, input);
				reportMiss(r.problems);
				applied += r.count;
				(runtimeIndex[target] ||= []).push({ len: enc.encode(input).length, head: input.slice(0, 64), file: putText(r.text) });
				shaderTexts.set(at.mod ? `Mods/${at.mod.dir}/${at.path}` : at.path, r.text);
			}
			continue;
		}
		let text = at.where === "game" ? await gameText(at.path) : modOut.get(`${at.mod.dir}/${at.path}`) ?? dec.decode(at.mod.files[at.path]);
		if (text == null) continue;
		if (at.where === "game" && at.path === "main.lua") {
			const cut = text.indexOf(WEB_SHIM_END);
			if (text.startsWith("-- mcweb love.js single-thread shim") && cut >= 0) { mainShim = text.slice(0, cut + WEB_SHIM_END.length); text = text.slice(cut + WEB_SHIM_END.length); }
		}
		const r = patchBuffer(patches, vars, target.replace(/^@/, ""), text);
		reportMiss(r.problems);
		applied += r.count;
		let out = r.text;
		// load_now modules whose `before` is this file run just ahead of it
		const now = loadNowBefore.get(target) || loadNowBefore.get(`@${target}`);
		if (now && !(at.where === "game" && at.path === "main.lua")) out = `require("lovely-web.runtime").now(${luaValue(now.map((x) => x.p.name))}); ${out}`;
		if (at.where === "game" && /\.lua$/.test(at.path) && r.count) {
			const fixed = toLua51(out);
			if (fixed.error) note(`${at.path} after patching: ${fixed.error}`);
			out = fixed.text;
		}
		if (at.where === "game" && at.path === "main.lua") mainText = out;
		else if (at.where === "game") files.set(at.path, out);
		else modOut.set(`${at.mod.dir}/${at.path}`, out);
	}

	// Steamodded's GL ES shader repairs (regex patches on "GLSL_ES_PATCHES.fs"). The browser
	// reports OpenGL ES, so Steamodded runs every shader's text through them as it compiles it.
	// Every shader file in the game and the mods is worked out here, as the text that reaches
	// love.graphics.newShader (after that shader's own patches).
	const ES = "GLSL_ES_PATCHES.fs";
	if (patches.some((x) => x.kind !== "module" && targetsOf(x.p).includes(ES))) {
		for (const p of game.paths) if (/^resources\/shaders\/.+\.(fs|vs|glsl)$/i.test(p) && !shaderTexts.has(p)) { const t = await gameText(p); if (t != null) shaderTexts.set(p, t); }
		for (const m of active) for (const [p, b] of Object.entries(m.files)) {
			const key = `Mods/${m.dir}/${p}`;
			if (/(^|\/)assets\/shaders\/.+\.(fs|vs|glsl)$/i.test(p) && !shaderTexts.has(key)) shaderTexts.set(key, webglShaderFix(dec.decode(b)));
		}
		// shaders written inside mods' Lua as [[long strings]] (Steamodded has a few)
		for (const m of active) for (const [p, b] of Object.entries(m.files)) {
			if (!/\.lua$/i.test(p)) continue;
			const src = modOut.get(`${m.dir}/${p}`) ?? dec.decode(b);
			if (!/effect\s*\(|position\s*\(/.test(src)) continue;
			for (const mm of src.matchAll(/\[(=*)\[([\s\S]*?)\]\1\]/g)) {
				const body = mm[2].replace(/^\r?\n/, "");
				if (/\b(vec4\s+effect|vec4\s+position)\s*\(/.test(body)) shaderTexts.set(`${m.dir}/${p}#${mm.index}`, body);
			}
		}
		const seen = new Set();
		for (const text of shaderTexts.values()) {
			if (seen.has(text) || !text.includes("\n")) continue;
			seen.add(text);
			const r = patchBuffer(patches, vars, ES, text);
			(runtimeIndex[ES] ||= []).push({ len: enc.encode(text).length, head: text.slice(0, 64), file: putText(r.text) });
		}
	}

	// modules: package.preload entries, each patched under its own chunk name
	const modules = [];
	for (const x of patches.filter((y) => y.kind === "module")) {
		const name = String(x.p.name);
		// (mods bundle their own copy of nativefs, sometimes renamed, e.g. Flower Pot's FP_nativefs)
		const isNativefs = /(^|[._-])nativefs$/i.test(name) || (/require\s*\(?\s*["']ffi["']/.test(String(x.content || "")) && /nativefs/i.test(String(x.content || "")) && /getWorkingDirectory|PHYSFS|_wfopen/.test(String(x.content || "")));
		if (isNativefs || /^luajit-curl$/.test(name)) { modules.push({ name, builtin: name === "luajit-curl" ? "nocurl" : "nativefs", load_now: !!x.p.load_now, before: x.p.before ?? null, priority: x.priority }); continue; }
		const chunk = `=[lovely ${name} "${x.display}"]`;
		const r = patchBuffer(patches, vars, chunk, x.content);
		reportMiss(r.problems);
		applied += r.count;
		const fixed = toLua51(r.text);
		if (fixed.error && /\bgoto\b|::/.test(r.text)) note(`${x.mod.dir}: ${x.display} uses Lua this browser can't read (${fixed.error}).`);
		modules.push({ name, file: putText(fixed.text), chunk, load_now: !!x.p.load_now, before: x.p.before ?? null, priority: x.priority });
	}
	// Steamodded in a browser: its file helper is FFI-only, so a love.filesystem one stands in
	if (smods && !modules.some((m) => m.name === "SMODS.nativefs")) modules.push({ name: "SMODS.nativefs", builtin: "nativefs" });

	// mod files: patched copies, and Lua 5.1 fixes for every Lua file
	for (const m of active) {
		for (const [path, bytes] of Object.entries(m.files)) {
			const key = `${m.dir}/${path}`;
			let text = modOut.get(key);
			if (/\.lua$/i.test(path)) {
				const src = text ?? dec.decode(bytes);
				const fixed = toLua51(src);
				if (fixed.error && /\bgoto\b|::/.test(src)) note(`${m.dir}: ${path} uses Lua this browser can't read (${fixed.error}).`);
				if (fixed.changed) text = fixed.text;
			} else if (SHADER.test(path) && text == null) {
				const src = dec.decode(bytes);
				const fixed = webglShaderFix(src);
				if (fixed !== src) text = fixed;
			}
			files.set(`Mods/${m.dir}/${path}`, text ?? bytes);
		}
	}

	// Balamod: its loader on the require path, its mods in mods/
	let balamodTail = "";
	if (balamod) {
		for (const [path, bytes] of Object.entries(balamod.files)) {
			if (/\.lua$/i.test(path)) { const f = toLua51(dec.decode(bytes)); files.set(`balamod/${path}`, f.changed ? f.text : bytes); }
			else files.set(`balamod/${path}`, bytes);
		}
		files.set("balamod/balalib.lua", runtime.balalib ?? "");
		files.set("balamod/balalib-files.lua", `return ${luaValue(game.paths.filter((p) => /\.lua$/.test(p) && !/^(lovely-web|balamod|mods|Mods)\//.test(p)))}\n`);
		balamodTail = '\nrequire("lovely-web.runtime").balamod()\n';
		for (const m of balamodMods) {
			for (const [path, bytes] of Object.entries(m.files)) {
				if (/\.lua$/i.test(path)) { const f = toLua51(dec.decode(bytes)); files.set(`mods/${m.dir}/${path}`, f.changed ? f.text : bytes); }
				else files.set(`mods/${m.dir}/${path}`, bytes);
			}
		}
	} else if (balamodMods.length) note("Balamod mods need Balamod. Add Balamod to use them.");

	// the runtime and its table
	const meta = {
		mod_dir: MOD_DIR,
		save_dir: SAVE_DIR,
		vars,
		modules,
		index: runtimeIndex,
		fallback: patches.filter((x) => x.kind !== "module" && targetsOf(x.p).some((t) => runtimeTargets.has(t))).map((x) => ({
			kind: x.kind, priority: x.priority, targets: targetsOf(x.p).filter((t) => runtimeTargets.has(t)),
			pattern: x.p.pattern ?? null, position: x.p.position ?? null, payload: x.p.payload ?? null, match_indent: !!x.p.match_indent, times: x.p.times ?? null,
			parts: x.parts ?? null,
		})),
		smods: !!smods,
		balamod: !!balamod,
	};
	files.set("lovely-web/meta.lua", `return ${luaValue(meta)}\n`);
	files.set("lovely-web/runtime.lua", runtime.runtime ?? "");
	files.set("lovely-web/nativefs.lua", runtime.nativefs ?? "");
	const original = mainText ?? (await gameText("main.lua")) ?? "";
	files.set("main.lua", `${mainShim}require("lovely-web.runtime").boot()\n${original}${balamodTail}`);
	return { files, problems, misses, counts: { patches: patches.length, applied, mods: active.length } };
}

export { toLua51 };
