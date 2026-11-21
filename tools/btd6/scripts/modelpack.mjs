// Cuts the decoded GameModel (simmodel.mjs) into small files the game loads
// when it needs them: an object table per file, refs renumbered inside it.
// In a file: { o: [objects], r: {name: index} }; an object is { $: type,
// field: value… } with a reference written as {"@": index} (index into o),
// arrays of refs as arrays of those. Fields that only Unity's editor or the
// loader use are dropped; floats keep float32 precision in the shortest form.
const DROP = new Set(["childDependants", "runtimeTypeIndex", "$type"]);

// shortest decimal that is the same float32
export function f32(x) {
	if (!Number.isFinite(x) || Number.isInteger(x)) return x;
	const f = Math.fround(x);
	for (let p = 6; p <= 9; p++) { const s = +f.toPrecision(p); if (Math.fround(s) === f) return s; }
	return f;
}

export class Subgraph {
	constructor(m, typeOf) { this.m = m; this.typeOf = typeOf; this.map = new Map(); this.out = []; this.roots = {}; }
	add(i) {
		if (i == null) return null;
		let k = this.map.get(i);
		if (k !== undefined) return k;
		k = this.out.length;
		this.map.set(i, k);
		this.out.push(null);
		this.out[k] = this.value(this.m[i], true);
		return k;
	}
	value(v, top = false) {
		if (v === null || v === undefined) return null;
		if (typeof v === "number") return f32(v);
		if (typeof v !== "object") return v;
		if ("$ref" in v && !top) return { "@": this.add(v.$ref) };
		if (Array.isArray(v)) return v.map((x) => this.value(x));
		const o = {};
		if (v.$type) o.$ = v.$type;
		for (const [k, x] of Object.entries(v)) if (!DROP.has(k)) o[k] = this.value(x);
		return o;
	}
	root(name, i) { this.roots[name] = this.add(i); }
	json() { return JSON.stringify({ o: this.out, r: this.roots }); }
}
