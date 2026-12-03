// LuaJIT -> Lua 5.1 source fixes for Balatro mods. The browser engine (love.js) runs
// PUC Lua 5.1, while the desktop game runs LuaJIT, which also takes a few Lua 5.2
// things that mods use. This rewrites, in the text, what 5.1 can't read:
//   - goto and ::labels:: (5.1 has neither), as loops that break out
//   - break that isn't the last statement of its block (written `do break end`)
//   - \xHH, \u{...} and \z in strings, and LL/ULL/i number suffixes
//   - [[ inside a [[...]] long string or comment (5.1 calls that nesting an error)
// Anything it can't follow (a syntax it doesn't know) is left as it was.

const KEYWORDS = new Set(["and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while"]);
const enc = new TextEncoder();

// ---- tokens ----
// Returns { toks, edits } where edits are the lexical fixes (escapes, long brackets, numbers).
function lex(src) {
	const toks = [];
	const edits = [];
	let i = 0;
	const n = src.length;
	const longOpen = (at) => {
		// [=*[ at `at`: returns level or -1
		if (src[at] !== "[") return -1;
		let j = at + 1, lvl = 0;
		while (src[j] === "=") { j++; lvl++; }
		return src[j] === "[" ? lvl : -1;
	};
	const longBody = (at, lvl) => {
		// at points to the opening '[', returns { end (index after close), bodyStart, bodyEnd }
		const bodyStart = at + lvl + 2;
		const close = "]" + "=".repeat(lvl) + "]";
		const e = src.indexOf(close, bodyStart);
		if (e < 0) throw new Error("unfinished long string");
		return { end: e + close.length, bodyStart, bodyEnd: e };
	};
	const relevel = (at, lvl, b, prefix) => {
		// 5.1: "[[" inside a level-0 long bracket is an error. Pick a level whose close isn't inside.
		if (lvl !== 0) return;
		const body = src.slice(b.bodyStart, b.bodyEnd);
		if (!body.includes("[[")) return;
		let k = 1;
		while (body.includes("]" + "=".repeat(k) + "]")) k++;
		const eq = "=".repeat(k);
		edits.push({ s: at - prefix.length, e: b.end, text: `${prefix}[${eq}[${body}]${eq}]` });
	};
	while (i < n) {
		const c = src[i];
		if (c === "\n" || c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v") { i++; continue; }
		if (c === "-" && src[i + 1] === "-") {
			const lvl = longOpen(i + 2);
			if (lvl >= 0) {
				const b = longBody(i + 2, lvl);
				relevel(i + 2, lvl, b, "--");
				i = b.end;
			} else {
				while (i < n && src[i] !== "\n") i++;
			}
			continue;
		}
		const s = i;
		if (/[A-Za-z_]/.test(c)) {
			while (i < n && /[A-Za-z0-9_]/.test(src[i])) i++;
			const v = src.slice(s, i);
			toks.push({ t: KEYWORDS.has(v) ? "kw" : "name", v, s, e: i });
			continue;
		}
		if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
			if (c === "0" && /[xX]/.test(src[i + 1])) {
				i += 2;
				while (i < n && /[0-9A-Fa-f.]/.test(src[i])) i++;
				if (/[pP]/.test(src[i])) { i++; if (/[+-]/.test(src[i])) i++; while (/[0-9]/.test(src[i] || "")) i++; }
			} else {
				while (i < n && /[0-9.]/.test(src[i])) i++;
				if (/[eE]/.test(src[i])) { i++; if (/[+-]/.test(src[i])) i++; while (/[0-9]/.test(src[i] || "")) i++; }
			}
			const sfx = /^(ULL|LL|i)/i.exec(src.slice(i, i + 3));
			if (sfx && !/[A-Za-z0-9_]/.test(src[i + sfx[0].length] || "")) {
				edits.push({ s: i, e: i + sfx[0].length, text: "" });
				i += sfx[0].length;
			}
			toks.push({ t: "num", v: src.slice(s, i), s, e: i });
			continue;
		}
		if (c === '"' || c === "'") {
			i++;
			let fixed = null; // rebuilt text if an escape needs changing
			let from = s + 1;
			const parts = [];
			while (i < n && src[i] !== c) {
				if (src[i] === "\n") throw new Error("unfinished string");
				if (src[i] === "\\") {
					const d = src[i + 1];
					if (d === "x" && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 2, i + 4))) {
						parts.push(src.slice(from, i), "\\" + String(parseInt(src.slice(i + 2, i + 4), 16)).padStart(3, "0"));
						i += 4; from = i; fixed = true; continue;
					}
					if (d === "u" && src[i + 2] === "{") {
						const close = src.indexOf("}", i + 3);
						const cp = parseInt(src.slice(i + 3, close), 16);
						const bytes = enc.encode(String.fromCodePoint(cp));
						parts.push(src.slice(from, i), [...bytes].map((b) => "\\" + String(b).padStart(3, "0")).join(""));
						i = close + 1; from = i; fixed = true; continue;
					}
					if (d === "z") {
						parts.push(src.slice(from, i));
						i += 2;
						while (i < n && /\s/.test(src[i])) i++;
						from = i; fixed = true; continue;
					}
					i += 2;
					continue;
				}
				i++;
			}
			i++;
			if (fixed) {
				parts.push(src.slice(from, i - 1));
				edits.push({ s: s + 1, e: i - 1, text: parts.join("") });
			}
			toks.push({ t: "str", v: "", s, e: i });
			continue;
		}
		if (c === "[") {
			const lvl = longOpen(i);
			if (lvl >= 0) {
				const b = longBody(i, lvl);
				relevel(i, lvl, b, "");
				i = b.end;
				toks.push({ t: "str", v: "", s, e: i });
				continue;
			}
		}
		const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
		if (three === "...") { i += 3; toks.push({ t: "op", v: three, s, e: i }); continue; }
		if (["==", "~=", "<=", ">=", "..", "::", "//", ">>", "<<"].includes(two)) { i += 2; toks.push({ t: "op", v: two, s, e: i }); continue; }
		i++;
		toks.push({ t: "op", v: c, s, e: i });
	}
	toks.push({ t: "eof", v: "<eof>", s: n, e: n });
	// `break;` (the same thing the game's own build drops, tools/balatro/build.mjs)
	for (let k = 0; k + 1 < toks.length; k++) if (toks[k].t === "kw" && toks[k].v === "break" && toks[k + 1].t === "op" && toks[k + 1].v === ";") edits.push({ s: toks[k + 1].s, e: toks[k + 1].e, text: " " });
	return { toks, edits };
}

function applyEdits(src, edits) {
	if (!edits.length) return src;
	const list = edits.map((e, k) => ({ ...e, k })).sort((a, b) => a.s - b.s || a.k - b.k);
	let out = "", at = 0;
	for (const e of list) {
		if (e.s < at) continue; // overlapping: keep the first
		out += src.slice(at, e.s) + e.text;
		at = e.e;
	}
	return out + src.slice(at);
}

// ---- statements (structure only: enough to find blocks, loops, labels, gotos and breaks) ----
class Parser {
	constructor(toks) { this.toks = toks; this.p = 0; }
	get tok() { return this.toks[this.p]; }
	peek(k = 1) { return this.toks[this.p + k]; }
	is(v) { const t = this.tok; return (t.t === "kw" || t.t === "op") && t.v === v; }
	accept(v) { if (this.is(v)) { this.p++; return true; } return false; }
	expect(v) { if (!this.accept(v)) throw new Error(`'${v}' expected near '${this.tok.v}'`); }
	name() { if (this.tok.t !== "name") throw new Error(`name expected near '${this.tok.v}'`); this.p++; }
	isGoto() { const t = this.tok; return t.t === "name" && t.v === "goto" && this.peek().t === "name"; }

	block(fn = false) {
		const blk = { stmts: [], fn };
		for (;;) {
			const t = this.tok;
			if (t.t === "eof" || (t.t === "kw" && ["end", "else", "elseif", "until"].includes(t.v))) break;
			const st = this.statement();
			if (st) blk.stmts.push(st);
		}
		return blk;
	}
	statement() {
		const start = this.p;
		const st = { kind: "other", s: this.toks[start].s, blocks: [], fns: [] };
		const done = () => { st.e = this.toks[this.p - 1].e; st.endTok = this.p - 1; return st; };
		const t = this.tok;
		if (this.accept(";")) return null;
		if (this.is("::")) {
			this.p++; st.label = this.tok.v; this.name(); this.expect("::");
			st.kind = "label"; return done();
		}
		if (this.isGoto()) { this.p++; st.kind = "goto"; st.target = this.tok.v; this.p++; return done(); }
		if (t.t === "kw") {
			switch (t.v) {
				case "break": this.p++; st.kind = "break"; return done();
				case "do": this.p++; st.blocks.push(this.block()); this.expect("end"); st.kind = "do"; return done();
				case "while": this.p++; this.exp(st); this.expect("do"); st.blocks.push(this.block()); this.expect("end"); st.kind = "loop"; return done();
				case "repeat": this.p++; st.blocks.push(this.block()); this.expect("until"); this.exp(st); st.kind = "loop"; return done();
				case "if":
					this.p++; this.exp(st); this.expect("then"); st.blocks.push(this.block());
					while (this.accept("elseif")) { this.exp(st); this.expect("then"); st.blocks.push(this.block()); }
					if (this.accept("else")) st.blocks.push(this.block());
					this.expect("end"); return done();
				case "for":
					this.p++; this.name();
					if (this.accept("=")) { this.exp(st); this.expect(","); this.exp(st); if (this.accept(",")) this.exp(st); }
					else { while (this.accept(",")) this.name(); this.expect("in"); this.explist(st); }
					this.expect("do"); st.blocks.push(this.block()); this.expect("end"); st.kind = "loop"; return done();
				case "function":
					this.p++; this.name(); while (this.accept(".")) this.name(); if (this.accept(":")) this.name();
					this.body(st); return done();
				case "local":
					this.p++;
					if (this.accept("function")) { this.name(); this.body(st); return done(); }
					this.name(); this.attrib(); while (this.accept(",")) { this.name(); this.attrib(); }
					if (this.accept("=")) this.explist(st);
					return done();
				case "return":
					this.p++;
					if (!(this.tok.t === "eof" || (this.tok.t === "kw" && ["end", "else", "elseif", "until"].includes(this.tok.v)) || this.is(";"))) this.explist(st);
					this.accept(";"); st.kind = "return"; return done();
			}
		}
		// expression statement: a call or an assignment
		this.suffixed(st);
		if (this.is("=") || this.is(",")) {
			while (this.accept(",")) this.suffixed(st);
			this.expect("="); this.explist(st);
		}
		return done();
	}
	attrib() { if (this.is("<")) { this.p++; this.name(); this.expect(">"); } }
	body(st) {
		this.expect("(");
		if (!this.is(")")) { do { if (this.accept("...")) break; this.name(); } while (this.accept(",")); }
		this.expect(")");
		st.fns.push(this.block(true));
		this.expect("end");
	}
	explist(st) { this.exp(st); while (this.accept(",")) this.exp(st); }
	exp(st) {
		const t = this.tok;
		if ((t.t === "kw" && t.v === "not") || (t.t === "op" && (t.v === "-" || t.v === "#" || t.v === "~"))) { this.p++; this.exp(st); return; }
		this.simple(st);
		for (;;) {
			const b = this.tok;
			const bin = (b.t === "kw" && (b.v === "and" || b.v === "or")) || (b.t === "op" && ["+", "-", "*", "/", "%", "^", "..", "==", "~=", "<", "<=", ">", ">=", "//", "&", "|", "~", ">>", "<<"].includes(b.v));
			if (!bin) return;
			this.p++;
			const u = this.tok;
			if ((u.t === "kw" && u.v === "not") || (u.t === "op" && (u.v === "-" || u.v === "#" || u.v === "~"))) { this.p++; this.exp(st); return; }
			this.simple(st);
		}
	}
	simple(st) {
		const t = this.tok;
		if (t.t === "num" || t.t === "str" || (t.t === "kw" && ["nil", "true", "false"].includes(t.v)) || this.is("...")) { this.p++; return; }
		if (t.t === "kw" && t.v === "function") { this.p++; this.body(st); return; }
		if (this.is("{")) { this.table(st); return; }
		this.suffixed(st);
	}
	table(st) {
		this.expect("{");
		while (!this.is("}")) {
			if (this.is("[")) { this.p++; this.exp(st); this.expect("]"); this.expect("="); this.exp(st); }
			else if (this.tok.t === "name" && this.peek().t === "op" && this.peek().v === "=") { this.p += 2; this.exp(st); }
			else this.exp(st);
			if (!this.accept(",") && !this.accept(";")) break;
		}
		this.expect("}");
	}
	suffixed(st) {
		if (this.accept("(")) { this.exp(st); this.expect(")"); }
		else this.name();
		for (;;) {
			if (this.accept(".")) this.name();
			else if (this.accept("[")) { this.exp(st); this.expect("]"); }
			else if (this.accept(":")) { this.name(); this.args(st); }
			else if (this.is("(") || this.is("{") || this.tok.t === "str") this.args(st);
			else return;
		}
	}
	args(st) {
		if (this.tok.t === "str") { this.p++; return; }
		if (this.is("{")) { this.table(st); return; }
		this.expect("(");
		if (!this.is(")")) this.explist(st);
		this.expect(")");
	}
}

// ---- goto -> loops ----
// Everything in a statement, not entering function bodies.
function* inner(st) { for (const b of st.blocks) for (const s of b.stmts) { yield s; yield* inner(s); } }
const holds = (st, pred) => pred(st) || [...inner(st)].some(pred);
// Loop statements inside `st` (or st itself) that hold a goto to `label`.
function loopsHolding(st, isMine, out = []) {
	if (st.kind === "loop" && holds(st, isMine)) out.push(st);
	for (const b of st.blocks) for (const s of b.stmts) loopsHolding(s, isMine, out);
	return out;
}
// break statements that belong to the region itself: not inside a nested loop.
function regionBreaks(st, out = []) {
	if (st.kind === "break") { out.push(st); return out; }
	if (st.kind === "loop") return out;
	for (const b of st.blocks) for (const s of b.stmts) regionBreaks(s, out);
	return out;
}
function allBlocks(blk, out = []) {
	out.push(blk);
	for (const s of blk.stmts) { for (const b of s.blocks) allBlocks(b, out); for (const f of s.fns) allBlocks(f, out); }
	return out;
}

let flagN = 0;
/** One label rewritten; returns edits, or null if this block has no labels left. */
function rewriteOneLabel(chunk) {
	for (const blk of allBlocks(chunk)) {
		const p = blk.stmts.findIndex((s) => s.kind === "label");
		if (p < 0) continue;
		const lab = blk.stmts[p];
		const isMine = (s) => s.kind === "goto" && s.target === lab.label;
		const fwd = blk.stmts.slice(0, p).filter((s) => holds(s, isMine));
		const back = blk.stmts.slice(p + 1).filter((s) => holds(s, isMine));
		const edits = [];
		const id = ++flagN;
		let labelText = "";
		const rewrite = (stmts, F, B) => {
			for (const s of stmts) {
				for (const g of [s, ...inner(s)].filter(isMine)) edits.push({ s: g.s, e: g.e, text: `do ${F} = true break end` });
				for (const l of loopsHolding(s, isMine)) edits.push({ s: l.e, e: l.e, text: ` if ${F} then break end` });
				for (const b of regionBreaks(s)) edits.push({ s: b.s, e: b.e, text: `do ${B} = true break end` });
			}
			return stmts.some((s) => regionBreaks(s).length);
		};
		if (fwd.length) {
			const F = `__lw_g${id}`, B = `__lw_b${id}`;
			const first = blk.stmts.indexOf(fwd[0]);
			const region = blk.stmts.slice(first, p);
			const hasBreak = rewrite(region, F, B);
			edits.push({ s: blk.stmts[first].s, e: blk.stmts[first].s, text: `local ${F}, ${B} = false, false repeat ` });
			labelText += ` until true${hasBreak ? ` if ${B} then break end` : ""} `;
		}
		if (back.length) {
			const F = `__lw_r${id}`, B = `__lw_q${id}`;
			const region = blk.stmts.slice(p + 1);
			const hasBreak = rewrite(region, F, B);
			labelText += ` local ${F}, ${B} = false, false repeat ${F} = false repeat `;
			const last = region[region.length - 1];
			edits.push({ s: last.e, e: last.e, text: ` until true${hasBreak ? ` if ${B} then break end` : ""} until not ${F}${hasBreak ? ` if ${B} then break end` : ""}` });
		}
		edits.push({ s: lab.s, e: lab.e, text: labelText || " " });
		return edits;
	}
	return null;
}

/** break that isn't the last statement of its block -> do break end (5.1 needs it last). */
function midBreaks(chunk) {
	const edits = [];
	for (const blk of allBlocks(chunk)) {
		blk.stmts.forEach((s, k) => { if (s.kind === "break" && k < blk.stmts.length - 1) edits.push({ s: s.s, e: s.e, text: "do break end" }); });
	}
	return edits;
}

/**
 * Returns { text, changed, error } for one Lua source. Never throws: if it can't be
 * read, the source is returned unchanged with the reason.
 */
export function toLua51(src) {
	if (typeof src !== "string") return { text: src, changed: false };
	let text = src;
	try {
		// lexical fixes first
		const { edits } = lex(text);
		text = applyEdits(text, edits);
		// gotos, one label at a time (each rewrite moves positions, so the source is read again)
		if (/\bgoto\b|::/.test(text)) {
			for (let guard = 0; guard < 500; guard++) {
				const { toks } = lex(text);
				if (!toks.some((t) => t.t === "op" && t.v === "::")) break;
				const chunk = new Parser(toks).block(true);
				const e = rewriteOneLabel(chunk);
				if (!e) break;
				text = applyEdits(text, e);
			}
		}
		if (/\bbreak\b/.test(text)) {
			const { toks } = lex(text);
			const parser = new Parser(toks);
			const chunk = parser.block(true);
			if (parser.tok.t !== "eof") throw new Error(`unexpected '${parser.tok.v}'`);
			text = applyEdits(text, midBreaks(chunk));
		}
		return { text, changed: text !== src };
	} catch (error) {
		return { text: src, changed: false, error: error.message };
	}
}
