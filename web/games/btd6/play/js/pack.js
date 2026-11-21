// The game file's contents (the builder's pack), read from files/: index.json
// (textures, meshes, materials, sprites, display graphs), the model files,
// maps and data. GPU resources are made on first use and kept.
import { Clip } from "./anim.js";

const BASE = new URL("files/", location.href);

async function get(file, as = "json") {
	const r = await fetch(new URL(file, BASE));
	if (!r.ok) throw new Error(r.status === 404 ? "the game file isn't loaded in this browser." : `the game's files didn't load (HTTP ${r.status}).`);
	return as === "json" ? r.json() : as === "blob" ? r.blob() : r.arrayBuffer();
}

// a mesh file's first submesh on the CPU: { pos, uv, col (RGBA8 or null), tri (vertex indices) }
function meshArrays(buf) {
	const u32 = new Uint32Array(buf, 0, 6);
	if (u32[0] !== 0x314d5442) throw new Error("not a mesh");
	const n = u32[1], ni = u32[2], flags = u32[3], ns = u32[4], nb = u32[5];
	let off = 24;
	const take = (T, count) => { const a = new T(buf, off, count); off += (count * T.BYTES_PER_ELEMENT + 3) & ~3; return a; };
	const sm = take(Uint32Array, ns * 3);
	take(Float32Array, nb * 16); take(Uint32Array, nb);
	const pos = take(Float32Array, n * 3);
	if (flags & 1) take(Float32Array, n * 3);
	const col = flags & 2 ? take(Uint8Array, n * 4) : null;
	const uv = take(Float32Array, n * 2);
	if (flags & 4) take(Float32Array, n * 2);
	if (flags & 8) { take(Uint8Array, n * 4); take(Float32Array, n * 4); }
	const all = flags & 16 ? take(Uint32Array, ni) : take(Uint16Array, ni);
	const first = ns ? sm[0] : 0, count = ns ? sm[1] : ni;
	return { pos, uv, col, tri: all.slice(first, first + count - (count % 3)) };
}

export class Pack {
	constructor(G, index) {
		this.G = G;
		this.ix = index;
		this.textures = new Map();
		this.meshes = new Map();
		this.clips = new Map();
		this.graphFiles = new Map(); // id -> promise of the graph
		this.loaded = new Map(); // id -> graph, once loaded
		this.pages = [];
	}
	static async open(G) {
		const p = new Pack(G, await get("index.json"));
		p.pages = await Promise.all(p.ix.spritePages.map((pg) => (pg.lazy ? null : p.image(pg.file, { w: pg.w, h: pg.h, filter: 1, mips: 1 }))));
		return p;
	}
	// a sprite page; a lazy one (a portrait, an icon) starts loading on first
	// ask and is null until it is on the GPU
	page(i) {
		const t = this.pages[i];
		if (t || this.pageLoads?.has(i)) return t;
		(this.pageLoads ||= new Set()).add(i);
		const pg = this.ix.spritePages[i];
		this.image(pg.file, { w: pg.w, h: pg.h, filter: 1, mips: 1 }).then((x) => (this.pages[i] = x));
		return null;
	}
	json(file) { return get(file); }
	async image(file, e) {
		const bmp = await createImageBitmap(await get(file, "blob"), { premultiplyAlpha: "none", colorSpaceConversion: "none", imageOrientation: "none" });
		const t = this.G.packTexture(e, bmp);
		bmp.close();
		return t;
	}
	texture(id) {
		if (id === null || id === undefined) return Promise.resolve(this.G.white);
		let t = this.textures.get(id);
		if (!t) {
			const e = this.ix.textures[id];
			t = e.file.endsWith(".png") ? this.image(e.file, e) : get(e.file, "bin").then((b) => this.G.packTexture(e, b));
			this.textures.set(id, t);
		}
		return t;
	}
	clip(id) {
		let c = this.clips.get(id);
		if (!c) { c = get(this.ix.clips[id].file).then((j) => new Clip(j)); this.clips.set(id, c); }
		return c;
	}
	mesh(id) {
		let m = this.meshes.get(id);
		if (!m) { m = get(this.ix.meshes[id].file, "bin").then((b) => this.G.packMesh(b)); this.meshes.set(id, m); }
		return m;
	}
	// a mesh's vertices on the CPU, for mesh particles (meshArrays)
	meshData(id) {
		let m = (this.meshCPU ||= new Map()).get(id);
		if (!m) { m = get(this.ix.meshes[id].file, "bin").then(meshArrays); this.meshCPU.set(id, m); }
		return m;
	}
	// a display graph's nodes (a file each); graphs() has the loaded ones
	graph(id) {
		let g = this.graphFiles.get(id);
		if (!g) { g = get(this.ix.graphs[id].file).then((j) => (this.loaded.set(id, j), j)); this.graphFiles.set(id, g); }
		return g;
	}
	// everything a graph needs, loaded (returns once all are on the GPU)
	async prepare(graphId) {
		const waits = [];
		for (const n of (await this.graph(graphId)).nodes) {
			for (const r of [n.mr, n.skin]) {
				if (!r) continue;
				if (r.mesh !== undefined && r.mesh !== null) waits.push(this.mesh(r.mesh));
				for (const mi of r.mats) { const m = this.ix.materials[mi]; if (m) for (const t of Object.values(m.tex)) waits.push(this.texture(t.id)); }
			}
		}
		await Promise.all(waits);
	}
}
