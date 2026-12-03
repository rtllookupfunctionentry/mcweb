// Reads the Unity YAML that AssetRipper writes (scenes, prefabs, .asset and
// .meta files). Enough of YAML for Unity's own output: block maps and
// sequences, flow maps/sequences ({x: 0, y: 1}, [a, b]), quoted and plain
// scalars (also wrapped over several lines). Numbers stay strings; num()
// converts.

// All documents of a file: Map fileID -> { classId, type, stripped, data }.
export function parseUnityFile(text) {
	const out = new Map();
	const parts = text.split(/\r?\n(?=--- !u!)/);
	for (const part of parts) {
		const m = /^--- !u!(\d+) &(-?\d+)( stripped)?/.exec(part);
		if (!m) continue;
		const body = part.slice(part.indexOf("\n") + 1);
		const doc = parseYaml(body) || {};
		const type = Object.keys(doc)[0];
		out.set(m[2], { classId: Number(m[1]), type, stripped: !!m[3], data: doc[type] || {} });
	}
	return out;
}

export function parseYaml(text) {
	const lines = [];
	for (const raw of text.split(/\r?\n/)) {
		if (!raw.trim() || raw.startsWith("%") || raw.startsWith("---")) continue;
		lines.push({ indent: raw.length - raw.trimStart().length, text: raw.trim() });
	}
	let i = 0;

	// A plain or quoted scalar that may continue on more-indented lines.
	function value(rest, indent) {
		if (rest.startsWith("{") || rest.startsWith("[")) {
			let s = rest;
			while (!balanced(s) && i < lines.length) s += " " + lines[i++].text;
			return flow(s);
		}
		if (rest.startsWith("'") || rest.startsWith('"')) {
			const q = rest[0];
			let s = rest;
			while (!closedQuote(s, q) && i < lines.length) s += " " + lines[i++].text;
			return q === "'" ? s.slice(1, -1).replace(/''/g, "'") : JSON.parse(s.replace(/\\x([0-9a-f]{2})/gi, "\\u00$1"));
		}
		let s = rest;
		while (i < lines.length && lines[i].indent > indent && !/^[^{["'][^:]*:( |$)/.test(lines[i].text) && !lines[i].text.startsWith("- ")) s += " " + lines[i++].text;
		return s;
	}
	function node(indent) {
		if (i >= lines.length) return null;
		const t = lines[i].text;
		if (lines[i].indent === indent && (t.startsWith("- ") || t === "-")) return seq(indent);
		return map(indent);
	}
	function seq(indent) {
		const out = [];
		while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith("- ") || lines[i].text === "-")) {
			const rest = lines[i].text === "-" ? "" : lines[i].text.slice(2);
			if (!rest) { i++; out.push(i < lines.length && lines[i].indent > indent ? node(lines[i].indent) : null); continue; }
			if (rest.startsWith("- ") || rest === "-") {
				// A list inside a list ("- - a" then "  - b").
				lines[i] = { indent: indent + 2, text: rest };
				out.push(seq(indent + 2));
			} else if (/^[^{["'][^:]*:( |$)/.test(rest)) {
				lines[i] = { indent: indent + 2, text: rest };
				out.push(map(indent + 2));
			} else {
				i++;
				out.push(value(rest, indent));
			}
		}
		return out;
	}
	function map(indent) {
		const out = {};
		while (i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith("- ")) {
			const t = lines[i].text;
			const c = keyEnd(t);
			if (c < 0) { i++; continue; }
			const key = t.slice(0, c);
			const rest = t.slice(c + 1).trim();
			i++;
			if (rest) out[key] = value(rest, indent);
			else if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && lines[i].text.startsWith("- ")))) out[key] = node(lines[i].indent);
			else out[key] = null;
		}
		return out;
	}
	return node(lines[0]?.indent ?? 0);
}

function keyEnd(t) {
	if (t.startsWith("'") || t.startsWith('"')) {
		const end = t.indexOf(t[0], 1);
		return t.indexOf(":", end);
	}
	const m = /:( |$)/.exec(t);
	return m ? m.index : -1;
}

function balanced(s) {
	let d = 0, q = null;
	for (const ch of s) {
		if (q) { if (ch === q) q = null; continue; }
		if (ch === "'" || ch === '"') q = ch;
		else if (ch === "{" || ch === "[") d++;
		else if (ch === "}" || ch === "]") d--;
	}
	return d === 0;
}

function closedQuote(s, q) {
	if (q === "'") {
		for (let k = 1; k < s.length; k++) {
			if (s[k] !== "'") continue;
			if (s[k + 1] === "'") { k++; continue; }
			return true;
		}
		return false;
	}
	for (let k = 1; k < s.length; k++) {
		if (s[k] === "\\") { k++; continue; }
		if (s[k] === '"') return true;
	}
	return false;
}

// {a: b, c: {d: e}} and [a, b] -> objects/arrays of strings.
function flow(s) {
	let k = 0;
	const ws = () => { while (s[k] === " ") k++; };
	function val() {
		ws();
		if (s[k] === "{") {
			k++;
			const o = {};
			ws();
			if (s[k] === "}") { k++; return o; }
			for (;;) {
				ws();
				let key = "";
				while (k < s.length && s[k] !== ":") key += s[k++];
				k++;
				o[key.trim()] = val();
				ws();
				if (s[k] === ",") { k++; continue; }
				if (s[k] === "}") { k++; return o; }
				return o;
			}
		}
		if (s[k] === "[") {
			k++;
			const a = [];
			ws();
			if (s[k] === "]") { k++; return a; }
			for (;;) {
				a.push(val());
				ws();
				if (s[k] === ",") { k++; continue; }
				if (s[k] === "]") { k++; return a; }
				return a;
			}
		}
		if (s[k] === "'" || s[k] === '"') {
			const q = s[k++];
			let out = "";
			while (k < s.length) {
				if (s[k] === q) { if (q === "'" && s[k + 1] === "'") { out += "'"; k += 2; continue; } k++; break; }
				out += s[k++];
			}
			return out;
		}
		let out = "";
		while (k < s.length && s[k] !== "," && s[k] !== "}" && s[k] !== "]") out += s[k++];
		return out.trim();
	}
	return val();
}

export const num = (v, d = 0) => {
	const n = Number(v);
	return Number.isFinite(n) ? n : d;
};
