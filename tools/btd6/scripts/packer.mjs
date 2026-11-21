// Writes the game's displays (prefabs found by model guid) and map scenes
// into the pack as node graphs, with their meshes, textures, materials and
// sprites stored once each:
//   res/m<id>.bin    a mesh (see writeMesh)
//   res/t<id>.bin    a DXT texture's blocks as stored (GPU upload, or decoded
//                    in the browser when S3TC is missing)
//   res/t<id>.png    any other texture (rows bottom first, as Unity stores)
//   res/s<page>.png  sprite atlas pages (sprites repacked as rectangles)
//   index.json       textures, meshes, materials, shaders, sprites, displays
import fs from "node:fs";
import path from "node:path";
import { readTexture, toRGBA, encodePNG, FORMAT } from "./texture.mjs";
import { readMesh } from "./mesh.mjs";
import { SpritePages } from "./sprites.mjs";
import { readClip } from "./anim.mjs";
import { particleSystem, particleRenderer, trailRenderer } from "./particles.mjs";

const CLS = { AnimationClip: 74, GameObject: 1, Transform: 4, RectTransform: 224, MeshRenderer: 23, MeshFilter: 33, SkinnedMeshRenderer: 137, Animator: 95, Animation: 111, MonoBehaviour: 114, SpriteRenderer: 212, ParticleSystem: 198, ParticleSystemRenderer: 199, TrailRenderer: 96 };
const round = (x) => (Number.isFinite(x) ? Math.fround(x) === x ? +x.toPrecision(7) : x : 0);
const v3 = (v) => [round(v.x), round(v.y), round(v.z)];
const q4 = (q) => [round(q.x), round(q.y), round(q.z), round(q.w)];
const rgba = (c) => [round(c.r), round(c.g), round(c.b), round(c.a)];

export class Packer {
	constructor(A, outDir) {
		this.A = A;
		this.out = outDir;
		this.res = path.join(outDir, "res");
		fs.mkdirSync(this.res, { recursive: true });
		this.ids = new Map(); // "kind:cab:pathID" -> id
		this.index = { textures: [], meshes: [], materials: [], shaders: {}, sprites: null, displays: {}, graphs: [], clips: [] };
		this.sprites = new SpritePages(A);
		this.scripts = new Set(); // script names seen (for reports)
		this.tmpPending = []; // world-space TextMeshPros, finished by resolveTmp
		this.shaderRefs = {};
	}
	key(kind, r) { return `${kind}:${r.sf.name}:${r.obj.pathID}`; }
	once(kind, r, make) {
		const k = this.key(kind, r);
		if (this.ids.has(k)) return this.ids.get(k);
		const id = make();
		this.ids.set(k, id);
		return id;
	}
	texture(r) {
		if (!r) return null;
		return this.once("tex", r, () => {
			let t;
			// a format not handled yet: the material goes without it (and says so)
			try { t = readTexture(this.A, r); if (t.format !== 10 && t.format !== 12) toRGBA(t, t.mips - 1); } catch (e) { console.warn(`  skipped: ${e.message}`); return null; }
			const id = this.index.textures.length;
			const e = { name: t.name, w: t.width, h: t.height, fmt: FORMAT[t.format], mips: t.mips, wrap: [t.wrapU, t.wrapV], filter: t.filter };
			if (t.format === 10 || t.format === 12) { e.file = `res/t${id}.bin`; fs.writeFileSync(path.join(this.out, e.file), t.data); }
			else { const p = toRGBA(t); e.file = `res/t${id}.png`; e.mips = 1; fs.writeFileSync(path.join(this.out, e.file), encodePNG(p.w, p.h, p.rgba)); }
			this.index.textures.push(e);
			return id;
		});
	}
	mesh(r) {
		if (!r) return null;
		return this.once("mesh", r, () => {
			const m = readMesh(this.A, r), id = this.index.meshes.length;
			const file = `res/m${id}.bin`;
			fs.writeFileSync(path.join(this.out, file), writeMesh(m));
			this.index.meshes.push({ name: m.name, file, verts: m.vertexCount, subs: m.submeshes.length, bones: m.bindPoses.length });
			return id;
		});
	}
	shader(r) {
		const s = this.A.read(r), name = s.m_ParsedForm.m_Name;
		if (!this.index.shaders[name]) {
			// where it is, for tools/btd6/shader-dump.mjs (dev only, not in the pack)
			this.shaderRefs[name] = { cab: [...this.A.files].find(([, f]) => f === r.sf)?.[0], pathID: String(r.obj.pathID) };
			const sub = s.m_ParsedForm.m_SubShaders[0];
			// a state is a value, or a material property's name when it says one
			const st = (x) => (x ? (x.name && x.name !== "<noninit>" ? x.name : round(x.val)) : undefined);
			// tag keys come upper-cased (QUEUE, LIGHTMODE); the queue as a number
			const tagMap = (t) => Object.fromEntries((t?.tags || []).map((e) => [e.first.toUpperCase(), e.second]));
			const subTags = tagMap(sub?.m_Tags);
			this.index.shaders[name] = {
				queue: queueNumber(subTags.QUEUE),
				passes: (sub?.m_Passes || []).map((p) => {
					const s0 = p.m_State, rt = s0.rtBlend0 ?? s0["rtBlend[0]"];
					const tags = tagMap(s0.m_Tags);
					return {
						name: s0.m_Name, lightMode: tags.LIGHTMODE ?? null, cull: st(s0.culling), zwrite: st(s0.zWrite), ztest: st(s0.zTest),
						blend: rt ? [st(rt.srcBlend), st(rt.destBlend), st(rt.srcBlendAlpha), st(rt.destBlendAlpha)] : null, mask: rt ? st(rt.colMask) : null,
						stencil: st(s0.stencilRef) !== undefined ? { ref: st(s0.stencilRef), read: st(s0.stencilReadMask), write: st(s0.stencilWriteMask), op: s0.stencilOp ? [st(s0.stencilOp.comp), st(s0.stencilOp.pass), st(s0.stencilOp.fail), st(s0.stencilOp.zFail)] : null } : null,
						offset: [st(s0.offsetFactor), st(s0.offsetUnits)],
					};
				}),
			};
		}
		return name;
	}
	material(r) {
		if (!r) return null;
		return this.once("mat", r, () => {
			const m = this.A.read(r), id = this.index.materials.length;
			this.index.materials.push(null);
			const sp = m.m_SavedProperties, sh = this.A.ref(r.sf, m.m_Shader);
			const tex = {};
			for (const e of sp.m_TexEnvs) {
				const t = this.texture(this.A.ref(r.sf, e.second.m_Texture));
				if (t !== null) tex[e.first] = { id: t, st: [round(e.second.m_Scale.x), round(e.second.m_Scale.y), round(e.second.m_Offset.x), round(e.second.m_Offset.y)] };
			}
			this.index.materials[id] = {
				name: m.m_Name, shader: sh ? this.shader(sh) : null, queue: m.m_CustomRenderQueue,
				keywords: m.m_ValidKeywords ?? (m.m_ShaderKeywords ? m.m_ShaderKeywords.split(" ").filter(Boolean) : []),
				tex, f: Object.fromEntries(sp.m_Floats.map((f) => [f.first, round(f.second)])), c: Object.fromEntries(sp.m_Colors.map((c) => [c.first, rgba(c.second)])),
			};
			return id;
		});
	}
	sprite(r, group = 0) { return r ? this.sprites.add(r, group) : null; }
	// an AnimationClip -> res/a<id>.json (see anim.mjs); returns its id
	clip(r) {
		if (!r) return null;
		return this.once("clip", r, () => {
			const c = readClip(this.A, r), id = this.index.clips.length, file = `res/a${id}.json`;
			fs.writeFileSync(path.join(this.out, file), JSON.stringify(c));
			this.index.clips.push({ name: c.name, file, len: c.stop - c.start, loop: c.loop });
			return id;
		});
	}
	// An Animator's controller -> what it plays when nothing drives it: per
	// layer (layer 0 and the ones weighted in by default) the default state's
	// clip, then the states its unconditional exit-time transitions lead to,
	// up to one that loops: [[{ c: clip id, s: speed }, ...], ...] (an
	// AnimatorOverrideController: its base controller with the clips swapped)
	controller(r) {
		if (!r) return null;
		const k = this.key("ctl", r);
		if (this.ids.has(k)) return this.ids.get(k);
		let play = null;
		try { play = this.readController(r); } catch { play = null; }
		this.ids.set(k, play);
		return play;
	}
	readController(r) {
		let d = this.A.read(r), swap = null;
		if (r.obj.classID === 221) {
			swap = new Map();
			for (const o of d.m_Clips || []) { const a = this.A.ref(r.sf, o.m_OriginalClip), b = this.A.ref(r.sf, o.m_OverrideClip); if (a && b) swap.set(this.key("clip", a), b); }
			r = this.A.ref(r.sf, d.m_Controller);
			if (!r || r.obj.classID !== 91) return null;
			d = this.A.read(r);
		} else if (r.obj.classID !== 91) return null;
		const C = d.m_Controller, clipRef = (id) => { let c = this.A.ref(r.sf, d.m_AnimationClips[id]); if (c && swap?.has(this.key("clip", c))) c = swap.get(this.key("clip", c)); return c; };
		// a layer's states from state i on: through the exit-time transitions
		// with no conditions, to a looping state or the end
		const chain = (sm, i) => {
			const S = sm.m_StateConstantArray, seq = [], seen = new Set();
			while (i >= 0 && i < S.length && !seen.has(i)) {
				seen.add(i);
				const st = S[i].data, nodes = st.m_BlendTreeConstantArray[0]?.data.m_NodeArray || [];
				const leaf = nodes.find((x) => x.data.m_ClipID < d.m_AnimationClips.length);
				const cr = leaf ? clipRef(leaf.data.m_ClipID) : null;
				if (!cr) break;
				seq.push({ c: this.clip(cr), s: st.m_Speed || 1 });
				if (st.m_Loop) break;
				const t = st.m_TransitionConstantArray.find((x) => x.data.m_HasExitTime && !x.data.m_ConditionConstantArray.length);
				if (!t) break;
				// (past the last state: the machine's exit, back to its default)
				i = t.data.m_DestinationState < S.length ? t.data.m_DestinationState : sm.m_DefaultState;
			}
			return seq;
		};
		// the trigger parameters' names (m_TOS: name hash -> name)
		const names = new Map();
		for (const e of d.m_TOS || []) { const [k, v] = Array.isArray(e) ? e : [e.first, e.second]; names.set(Number(k), v); }
		const out = [], trig = {};
		C.m_LayerArray.forEach((l, li) => {
			if (li > 0 && !(l.data.m_DefaultWeight > 0)) return;
			const sm = C.m_StateMachineArray[l.data.m_StateMachineIndex]?.data;
			if (!sm || !sm.m_StateConstantArray.length) return;
			const seq = chain(sm, sm.m_DefaultState);
			if (seq.length) out.push(seq);
			// Animator.SetTrigger(name): where a transition on it goes (from any
			// state, else the first state that has one)
			const on = [...(sm.m_AnyStateTransitionConstantArray || [])];
			for (const st of sm.m_StateConstantArray) on.push(...st.data.m_TransitionConstantArray);
			for (const t of on) for (const c of t.data.m_ConditionConstantArray) {
				const nm = names.get(Number(c.data.m_EventID));
				if (!nm || (trig[nm] && trig[nm][li]) || t.data.m_DestinationState >= sm.m_StateConstantArray.length) continue;
				const q = chain(sm, t.data.m_DestinationState);
				if (q.length) (trig[nm] ||= {})[li] = q;
			}
		});
		if (Object.keys(trig).length) out.trig = Object.fromEntries(Object.entries(trig).map(([k, v]) => [k, Object.values(v)]));
		return out.length || out.trig ? out : null;
	}
	// A display (model guid) -> graph id
	display(guid) {
		if (guid in this.index.displays) return this.index.displays[guid];
		// only prefabs (a GameObject); sounds and other assets have keys too
		const r = this.A.byKey(guid);
		const id = r && r.obj.classID === CLS.GameObject ? this.graph(r) : null;
		this.index.displays[guid] = id;
		return id;
	}
	// GameObject tree -> { nodes: [...] }; returns graph id. activeOnly
	// leaves out switched-off objects (a scene's seasonal props) and what is
	// under them
	graph(rootRef, roots = null, activeOnly = false) {
		const nodes = [], byTransform = new Map(), byGo = new Map(), pendingSkins = [], pendingSubs = [], refs = [];
		const visit = (goRef, parent) => {
			const go = this.A.read(goRef);
			if (activeOnly && !go.m_IsActive) return;
			const comps = go.m_Component.map((c) => this.A.ref(goRef.sf, c.component)).filter(Boolean);
			const trR = comps.find((c) => c.obj.classID === CLS.Transform || c.obj.classID === CLS.RectTransform);
			const tr = this.A.read(trR);
			const n = { name: go.m_Name, parent, t: [...v3(tr.m_LocalPosition), ...q4(tr.m_LocalRotation), ...v3(tr.m_LocalScale)] };
			if (!go.m_IsActive) n.off = 1;
			if (go.m_Layer) n.layer = go.m_Layer;
			const idx = nodes.length;
			nodes.push(n);
			byTransform.set(this.key("tr", trR), idx);
			byGo.set(this.key("go", goRef), idx);
			let filter = null;
			for (const c of comps) {
				const d = c.obj.classID === CLS.Transform || c.obj.classID === CLS.RectTransform ? null : this.A.read(c);
				switch (c.obj.classID) {
					case CLS.MeshFilter: filter = this.mesh(this.A.ref(c.sf, d.m_Mesh)); break;
					case CLS.MeshRenderer: {
						n.mr = { mats: d.m_Materials.map((m) => this.material(this.A.ref(c.sf, m))), on: d.m_Enabled ? 1 : 0, order: d.m_SortingOrder };
						// static batching: its mesh is the scene's combined mesh (world
						// space), of which it draws submeshes [first, first + count)
						const sb = d.m_StaticBatchInfo;
						if (sb?.subMeshCount && !d.m_StaticBatchRoot?.m_PathID) n.mr.sb = [sb.firstSubMesh, sb.subMeshCount];
						break;
					}
					case CLS.SkinnedMeshRenderer: {
						n.skin = { mesh: this.mesh(this.A.ref(c.sf, d.m_Mesh)), mats: d.m_Materials.map((m) => this.material(this.A.ref(c.sf, m))), on: d.m_Enabled ? 1 : 0, order: d.m_SortingOrder };
						pendingSkins.push({ n, sf: c.sf, bones: d.m_Bones, root: d.m_RootBone });
						break;
					}
					case CLS.SpriteRenderer: n.sr = { sprite: this.sprite(this.A.ref(c.sf, d.m_Sprite)), color: rgba(d.m_Color), flip: [d.m_FlipX ? 1 : 0, d.m_FlipY ? 1 : 0], mat: this.material(this.A.ref(c.sf, d.m_Materials[0])), on: d.m_Enabled ? 1 : 0, layer: d.m_SortingLayer, order: d.m_SortingOrder, mode: d.m_DrawMode, size: [round(d.m_Size.x), round(d.m_Size.y)] }; break;
					case CLS.Animator: {
						n.anim = { ctl: null, cull: d.m_CullingMode, on: d.m_Enabled ? 1 : 0 };
						const play = this.controller(this.A.ref(c.sf, d.m_Controller));
						if (play) n.anim.play = play;
						if (play?.trig) n.anim.trig = play.trig;
						break;
					}
					// a legacy Animation: its default clip (played on start when playAutomatically)
					case CLS.Animation: {
						const r = this.A.ref(c.sf, d.m_Animation);
						if (r && r.obj.classID === CLS.AnimationClip) n.leg = { clip: this.clip(r), on: d.m_Enabled ? 1 : 0, auto: d.m_PlayAutomatically ? 1 : 0 };
						break;
					}
					case CLS.MonoBehaviour: {
						const name = this.A.scriptName(c.sf, d);
						this.scripts.add(name);
						(n.scripts ||= []).push({ type: name.slice(name.lastIndexOf(".") + 1), on: d.m_Enabled ? 1 : 0, data: scriptData(d, (p) => {
							const r = this.A.ref(c.sf, p);
							if (r && r.obj.classID === CLS.AnimationClip) return { clip: this.clip(r) };
							refs.push(r);
							return { node: -1, $ref: refs.length - 1 };
						}) });
						// a world-space TextMeshPro: its text and look, drawn over the scene
						// (its font and material go through the UI exporter: resolveTmp)
						if (/(^|\.)(NK_)?TextMeshPro$/.test(name)) this.tmpPending.push({ n, sf: c.sf, d, tr });
						break;
					}
					case CLS.ParticleSystem: {
						n.ps = particleSystem(d);
						// sub-emitters: the systems its particles start (resolved to nodes below)
						const sm = d.SubModule;
						if (sm?.enabled && sm.subEmitters?.length) pendingSubs.push({ n, sf: c.sf, list: sm.subEmitters });
						break;
					}
					case CLS.TrailRenderer: n.trail = trailRenderer(d, this.material(this.A.ref(c.sf, d.m_Materials[0]))); break;
					case CLS.ParticleSystemRenderer: {
						let mesh = null;
						if (d.m_RenderMode === 4) try { const mr = this.A.ref(c.sf, d.m_Mesh); mesh = mr ? this.mesh(mr) : null; } catch { mesh = null; }
						// (its second material: the particles' trails, when the system has them)
						const ps = comps.find((x) => x.obj.classID === CLS.ParticleSystem), trails = ps && this.A.read(ps).TrailModule?.enabled && d.m_Materials[1];
						n.psr = particleRenderer(d, this.material(this.A.ref(c.sf, d.m_Materials[0])), mesh, trails ? this.material(this.A.ref(c.sf, d.m_Materials[1])) : null);
						break;
					}
				}
			}
			if (filter !== null && n.mr) n.mr.mesh = filter;
			for (const ch of tr.m_Children) {
				const t = this.A.ref(trR.sf, ch);
				if (t) visit(this.A.ref(t.sf, this.A.read(t).m_GameObject), idx);
			}
		};
		for (const r of roots || [rootRef]) visit(r, -1);
		for (const s of pendingSkins) {
			s.n.skin.bones = s.bones.map((b) => { const t = this.A.ref(s.sf, b); return t ? byTransform.get(this.key("tr", t)) ?? -1 : -1; });
			const rt = this.A.ref(s.sf, s.root);
			s.n.skin.root = rt ? byTransform.get(this.key("tr", rt)) ?? -1 : -1;
		}
		// script fields that point at objects in this graph -> { node: index }
		const COMP = new Set([CLS.Transform, CLS.RectTransform, CLS.MeshRenderer, CLS.MeshFilter, CLS.SkinnedMeshRenderer, CLS.Animator, CLS.MonoBehaviour, CLS.SpriteRenderer, CLS.ParticleSystem, CLS.ParticleSystemRenderer]);
		const nodeOf = (r) => {
			if (!r) return -1;
			if (r.obj.classID === CLS.GameObject) return byGo.get(this.key("go", r)) ?? -1;
			if (!COMP.has(r.obj.classID)) return -1;
			const go = this.A.ref(r.sf, this.A.read(r).m_GameObject);
			return go ? byGo.get(this.key("go", go)) ?? -1 : -1;
		};
		const fix = (v) => {
			if (!v || typeof v !== "object") return;
			if ("$ref" in v) { v.node = nodeOf(refs[v.$ref]); delete v.$ref; return; }
			for (const x of Object.values(v)) fix(x);
		};
		for (const n of nodes) if (n.scripts) fix(n.scripts);
		// sub-emitters: { node, type (0 at a particle's birth, 2 its death), props (what the new particles take from it: 1 colour, 2 size, 4 rotation), p (chance) }
		for (const s of pendingSubs) {
			const subs = s.list.map((x) => ({ node: nodeOf(this.A.ref(s.sf, x.emitter)), type: x.type, props: x.properties, p: round(x.emitProbability ?? 1) })).filter((x) => x.node >= 0 && (x.type === 0 || x.type === 2));
			if (subs.length) s.n.ps.subs = subs;
		}
		const id = this.index.graphs.length;
		this.index.graphs.push({ nodes });
		return id;
	}
	// world-space TextMeshPros -> n.tmp: the UI exporter's text fields (ui.mjs text(): t, f,
	// m, sz, auto, c, h, v, wrap, ov, st, cs, ls, wsp, mg, on, loc), + ortho (its size in
	// local units is fontSize, else fontSize x 0.1) and r: [width, height, pivot x, pivot y]
	// of its RectTransform
	resolveTmp(U) {
		for (const { n, sf, d, tr } of this.tmpPending) {
			const sd = tr?.m_SizeDelta || { x: 20, y: 5 }, pv = tr?.m_Pivot || { x: 0.5, y: 0.5 }, o = {};
			U.text(o, { sf }, d, d.m_Enabled ? 1 : 0);
			n.tmp = { ...o.tx, ortho: d.m_isOrthographic ? 1 : 0, r: [round(sd.x), round(sd.y), round(pv.x), round(pv.y)] };
		}
		this.tmpPending = [];
	}
	finish() {
		this.index.sprites = this.sprites.sprites;
		this.index.spritePages = this.sprites.pages.map((p, i) => {
			const file = `res/s${i}.png`;
			if (p.solo) { fs.writeFileSync(path.join(this.out, file), encodePNG(p.w, p.h, p.rgba)); return { file, w: p.w, h: p.h, lazy: 1 }; }
			// only the used rows
			const h = Math.min(this.sprites.size, p.y + p.shelf);
			fs.writeFileSync(path.join(this.out, file), encodePNG(this.sprites.size, h, p.rgba.subarray(0, this.sprites.size * h * 4)));
			return p.group ? { file, w: this.sprites.size, h, lazy: 1 } : { file, w: this.sprites.size, h };
		});
		// (a page cropped to its used rows: its sprites' v scaled to the new height; a
		// solo page's are its own already)
		for (const s of this.index.sprites) { const p = this.sprites.pages[s.page], pg = this.index.spritePages[s.page]; if (p.solo) continue; s.uv[1] *= this.sprites.size / pg.h; s.uv[3] *= this.sprites.size / pg.h; }
		// each graph in a file of its own, loaded when first shown; the index
		// keeps its file and, for a display that is one SpriteRenderer (drawn
		// in the instanced batch), that sprite
		this.index.graphs = this.index.graphs.map((g, i) => {
			const file = `res/g${i}.json`;
			fs.writeFileSync(path.join(this.out, file), JSON.stringify(g));
			const one = g.nodes.length === 1 && g.nodes[0].sr ? g.nodes[0].sr.sprite : null;
			return one === null ? { file } : { file, sprite: one };
		});
		fs.writeFileSync(path.join(this.out, "index.json"), JSON.stringify(this.index));
		const dev = path.join(this.out, "..", "dev");
		fs.mkdirSync(dev, { recursive: true });
		fs.writeFileSync(path.join(dev, "shaders.json"), JSON.stringify(this.shaderRefs, null, 1));
	}
}

// MonoBehaviour fields minus Unity's own; an object pointer becomes what
// ref(pointer) returns (resolved to a node once the graph is read)
function scriptData(d, ref) {
	const out = {};
	const isPtr = (x) => x && typeof x === "object" && "m_PathID" in x && "m_FileID" in x;
	for (const [k, v] of Object.entries(d)) {
		if (k.startsWith("m_")) continue;
		out[k] = JSON.parse(JSON.stringify(v, (kk, x) => (isPtr(x) ? (x.m_PathID ? ref(x) : null) : typeof x === "bigint" ? Number(x) : ArrayBuffer.isView(x) ? Array.from(x) : typeof x === "number" ? round(x) : x)));
	}
	return out;
}

// a ShaderLab "Queue" tag ("Transparent", "Geometry+1"…) as a number
function queueNumber(tag) {
	if (!tag) return 2000;
	const m = /^(Background|Geometry|AlphaTest|Transparent|Overlay)([+-]\d+)?$/i.exec(tag.trim());
	if (!m) return Number(tag) || 2000;
	return { background: 1000, geometry: 2000, alphatest: 2450, transparent: 3000, overlay: 4000 }[m[1].toLowerCase()] + (m[2] ? Number(m[2]) : 0);
}

// Mesh binary, little-endian, every array 4-byte aligned:
//   u32 'BTM1', vertexCount, indexCount, flags, submeshCount, boneCount
//   flags: 1 normals, 2 colours, 4 uv1, 8 skin, 16 32-bit indexes
//   submeshes: u32 first, count, baseVertex
//   bind poses: f32 x16 per bone (column-major); bone name hashes u32
//   positions f32x3, normals f32x3, colours u8x4, uv0 f32x2, uv1 f32x2,
//   bone indexes u8x4, weights f32x4, indexes u16/u32
export function writeMesh(m) {
	const n = m.vertexCount, nb = m.bindPoses.length;
	const flags = (m.normal ? 1 : 0) | (m.color ? 2 : 0) | (m.uv1 ? 4 : 0) | (m.weights && m.bones ? 8 : 0) | (m.indices instanceof Uint32Array || m.vertexCount > 65535 ? 16 : 0);
	const parts = [];
	const head = new Uint32Array([0x314d5442, n, m.indices.length, flags, m.submeshes.length, nb]);
	parts.push(head, new Uint32Array(m.submeshes.flatMap((s) => [s.first, s.count, s.baseVertex])));
	parts.push(new Float32Array(m.bindPoses.flat()), new Uint32Array(m.boneNameHashes.length === nb ? m.boneNameHashes : new Array(nb).fill(0)));
	const f32 = (ch, dim) => { const out = new Float32Array(n * dim); if (ch) for (let v = 0; v < n; v++) for (let k = 0; k < dim; k++) out[v * dim + k] = k < ch.dim ? ch.data[v * ch.dim + k] : 0; return out; };
	parts.push(f32(m.position, 3));
	if (flags & 1) parts.push(f32(m.normal, 3));
	if (flags & 2) { const c = new Uint8Array(n * 4); for (let i = 0; i < n * 4; i++) c[i] = Math.round(Math.min(1, Math.max(0, m.color.data[i] ?? 1)) * 255); parts.push(c); }
	parts.push(f32(m.uv0, 2));
	if (flags & 4) parts.push(f32(m.uv1, 2));
	if (flags & 8) { const b = new Uint8Array(n * 4); for (let i = 0; i < n * 4; i++) b[i] = (i & 3) < m.bones.dim ? m.bones.data[(i >> 2) * m.bones.dim + (i & 3)] : 0; parts.push(b, f32(m.weights, 4)); }
	// WebGL2 has no base vertex: add it to the submesh's own indexes
	let idx = m.indices;
	if (flags & 16 && !(idx instanceof Uint32Array)) idx = new Uint32Array(idx);
	if (m.submeshes.some((s) => s.baseVertex)) {
		idx = idx.slice();
		for (const s of m.submeshes) for (let i = s.first; i < s.first + s.count; i++) idx[i] += s.baseVertex;
	}
	parts.push(idx);
	const bufs = parts.map((p) => { const b = Buffer.from(p.buffer, p.byteOffset, p.byteLength); const pad = (4 - (b.length & 3)) & 3; return pad ? Buffer.concat([b, Buffer.alloc(pad)]) : b; });
	return Buffer.concat(bufs);
}
