// The game's uGUI screens (prefabs and UI scenes) as flat node lists for the
// page's UI renderer (web/games/btd6/play/ui.js): RectTransforms, Images
// (sprites in the shared sprite pages), TextMeshPro text (fonts and their
// materials), masks, layout groups, canvas groups, buttons, and the names of
// the game's own scripts on each node, which the page wires by.
//   ui/<screen>.json  { nodes, refs }
//   ui/f_<font>.json  a TMP font: atlas texture, face, glyphs, kerning
import fs from "node:fs";
import path from "node:path";

const CLS = { GameObject: 1, Transform: 4, RectTransform: 224, MonoBehaviour: 114, CanvasGroup: 225, Canvas: 223, CanvasRenderer: 222, Animator: 95 };
const r4 = (x) => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : 0);
const col = (c) => (c ? [r4(c.r), r4(c.g), r4(c.b), r4(c.a)] : [1, 1, 1, 1]);
const v2 = (v) => [r4(v.x), r4(v.y)];
const rotZ = (q) => r4((2 * Math.atan2(q.z, q.w) * 180) / Math.PI);

export class UiExporter {
	constructor(A, P) {
		this.A = A; this.P = P;
		this.fonts = new Map(); // font asset key -> key
		this.mats = new Map(); // material key -> index
		this.dir = path.join(P.out, "ui");
		fs.mkdirSync(this.dir, { recursive: true });
		P.index.ui ||= { screens: {}, fonts: {}, mats: [] };
		this.ix = P.index.ui;
		this.warned = new Set();
		this.pp = new Map(); // "Script.field" -> prefab GameObject ref
	}
	warn(s) { if (!this.warned.has(s)) { this.warned.add(s); console.warn("ui:", s); } }

	// a prefab by Addressables guid/key -> screen name
	prefab(name, key) {
		const root = this.A.byKey(key);
		if (!root) { this.warn(`no prefab ${key} (${name})`); return null; }
		return this.write(name, [root]);
	}
	// a prefab a script of an exported screen points at ("ShopMenu.towerButtonPrefab")
	sub(name, key) {
		let r = this.pp.get(key);
		if (!r) { this.warn(`no prefab field ${key}`); return null; }
		if (r.obj.classID !== CLS.GameObject) r = this.A.ref(r.sf, this.A.read(r).m_GameObject);
		return this.write(name, [r]);
	}
	// English text: every <T id="…">…</T> in the localization bundle's English files
	strings(bundleName) {
		const b = this.A.bundle(bundleName), out = {};
		for (const n of b.nodes) {
			if (!(n.flags & 4) || n.name.endsWith(".sharedAssets")) continue;
			const sf = this.A.file(n.name);
			for (const o of sf.ofClass(49)) {
				const t = sf.read(o);
				if (!/^(Frontier)?English$/.test(t.m_Name)) continue;
				for (const m of String(t.m_Script).matchAll(/<T id="([^"]+)"\s*>([\s\S]*?)<\/T>/g)) out[m[1]] = m[2].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
			}
		}
		fs.writeFileSync(path.join(this.P.out, "ui", "english.json"), JSON.stringify(out));
		this.ix.strings = "ui/english.json";
		return Object.keys(out).length;
	}
	// a sprite by its address ("Ui[GoBtn]", "MonkeyIcons[DartMonkeyIcon]") or
	// by its asset guid -> sprite index (index.ui.spriteKeys[key])
	spriteKey(key, group = "ui") {
		if (!key) return null;
		const m = /^(\w+)\[(.+)\]$/.exec(key);
		this.spriteKeys ||= new Map();
		if (this.spriteKeys.has(key)) return this.spriteKeys.get(key);
		let idx = null;
		try {
			if (m) {
				const atlas = this.A.byKey(m[1]);
				if (atlas) {
					const a = this.A.read(atlas), i = a.m_PackedSpriteNamesToIndex.indexOf(m[2]);
					if (i >= 0) idx = this.P.sprite(this.A.ref(atlas.sf, a.m_PackedSprites[i]), group);
				}
			} else if (/^[0-9a-f]{32}$/.test(key)) {
				const r = this.A.byKey(key);
				if (r && r.obj.classID === 213) idx = this.P.sprite(r, group);
				// a texture asset (ResizedImages/…png): the sprite made from it
				else if (r && r.obj.classID === 28) {
					this.texSprites ||= new Map();
					let byTex = this.texSprites.get(r.sf);
					if (!byTex) {
						byTex = new Map();
						for (const s of r.sf.ofClass(213)) { const t = r.sf.read(s).m_RD?.texture?.m_PathID; if (t !== undefined && !byTex.has(t)) byTex.set(t, s); }
						this.texSprites.set(r.sf, byTex);
					}
					const o = byTex.get(r.obj.pathID);
					if (o) idx = this.P.sprite({ sf: r.sf, obj: o }, true);
				}
			}
		} catch (e) { this.warn(`sprite ${key}: ${e.message}`); }
		this.spriteKeys.set(key, idx);
		(this.ix.spriteKeys ||= {})[key] = idx;
		return idx;
	}
	// a scene file (CAB name) -> its root GameObjects as one screen
	scene(name, cab) {
		const sf = this.A.file(cab);
		const roots = [];
		for (const o of [...sf.ofClass(CLS.RectTransform), ...sf.ofClass(CLS.Transform)]) {
			const t = sf.read(o);
			if (t.m_Father.m_PathID === 0n) roots.push(this.A.ref(sf, t.m_GameObject));
		}
		return this.write(name, roots);
	}
	write(name, roots) {
		const nodes = [], refs = {};
		for (const r of roots) this.walk(r, -1, nodes, refs);
		const file = `ui/${name}.json`;
		fs.writeFileSync(path.join(this.P.out, file), JSON.stringify({ nodes, refs }));
		this.ix.screens[name] = file;
		return name;
	}

	walk(goR, parent, nodes, refs) {
		const A = this.A, go = A.read(goR);
		const n = { n: go.m_Name, p: parent, a: go.m_IsActive ? 1 : 0 };
		const me = nodes.length;
		nodes.push(n);
		let tr = null;
		for (const c of go.m_Component) {
			const r = A.ref(goR.sf, c.component);
			if (!r) continue;
			const id = r.obj.classID;
			if (id === CLS.Transform || id === CLS.RectTransform) { tr = r; this.rect(n, A.read(r), id === CLS.RectTransform); continue; }
			if (id === CLS.CanvasGroup) { const d = A.read(r); n.cg = r4(d.m_Alpha); continue; }
			if (id === CLS.Canvas) { const d = A.read(r); n.canvas = { order: d.m_SortingOrder, override: d.m_OverrideSorting ? 1 : 0 }; continue; }
			if (id === CLS.Animator) { (n.s ||= []).push("Animator"); continue; }
			if (id !== CLS.MonoBehaviour) continue;
			const d = A.read(r), script = A.scriptName(r.sf, d).split(".").pop();
			const on = d.m_Enabled ? 1 : 0;
			switch (script) {
				case "Image": this.image(n, r, d, on); break;
				case "RawImage": n.raw = { tex: this.P.texture(A.ref(r.sf, d.m_Texture)), c: col(d.m_Color), uv: [r4(d.m_UVRect.x), r4(d.m_UVRect.y), r4(d.m_UVRect.width), r4(d.m_UVRect.height)], on }; break;
				case "TextMeshProUGUI": case "NK_TextMeshProUGUI": this.text(n, r, d, on); break;
				case "RectMask2D": n.mask = on ? 2 : 0; break;
				case "Mask": n.mask = on ? 1 : 0; if (!d.m_ShowMaskGraphic && n.img) n.img.hide = 1; else if (!d.m_ShowMaskGraphic) n.hideMask = 1; break;
				case "HorizontalLayoutGroup": case "VerticalLayoutGroup": n.lay = this.layout(script[0], d, on); break;
				case "GridLayoutGroup": n.lay = { k: "G", on, pad: [d.m_Padding.m_Left, d.m_Padding.m_Right, d.m_Padding.m_Top, d.m_Padding.m_Bottom], al: d.m_ChildAlignment, cell: v2(d.m_CellSize), sp: v2(d.m_Spacing), sc: d.m_StartCorner, ax: d.m_StartAxis, con: d.m_Constraint, cc: d.m_ConstraintCount }; break;
				case "ContentSizeFitter": n.fit = [d.m_HorizontalFit, d.m_VerticalFit, on]; break;
				case "LayoutElement": n.le = { ign: d.m_IgnoreLayout ? 1 : 0, min: [d.m_MinWidth, d.m_MinHeight], pref: [d.m_PreferredWidth, d.m_PreferredHeight], flex: [d.m_FlexibleWidth, d.m_FlexibleHeight], on }; break;
				case "AspectRatioFitter": n.arf = [d.m_AspectMode, r4(d.m_AspectRatio), on]; break;
				case "Button": case "Toggle": n.btn = { on, ia: d.m_Interactable ? 1 : 0, tr: d.m_Transition, cols: d.m_Colors ? [col(d.m_Colors.m_NormalColor), col(d.m_Colors.m_HighlightedColor), col(d.m_Colors.m_PressedColor), col(d.m_Colors.m_DisabledColor)] : null, ...(script === "Toggle" ? { tog: d.m_IsOn ? 1 : 0 } : {}) }; (n.s ||= []).push(script); break;
				case "NonDrawingGraphic": n.hit = 1; break;
				default: {
					(n.s ||= []).push(script);
					// prefab references the page may need (shop buttons, upgrade buttons…)
					// sprites a script swaps in at run time (upgrade states, tower set
					// backgrounds…): { sp } / { sps: [] } under "Script.field" (and
					// "Script.field.sub" one struct deep)
					const sprite = (v, sf) => { if (!v || typeof v !== "object" || v.m_PathID === undefined || v.m_PathID === 0n) return null; const pr = A.ref(sf, v); if (pr?.obj.classID !== 213) return null; try { return this.P.sprite(pr, "ui"); } catch { return null; } };
					// (a sprite by address, "Ui[UpgradeContainerGreen]", or by guid: packed,
					// and the address kept as the ref, as top-level guid refs are)
					const guidSprite = (g) => {
						if (typeof g !== "string" || !g) return false;
						if (/^\w+\[.+\]$/.test(g)) return this.spriteKey(g) !== null;
						return /^[0-9a-f]{32}$/.test(g) && A.byKey(g)?.obj.classID === 213 && this.spriteKey(g) !== null;
					};
					// depth: how many structs / ScriptableObject assets (TowerContainerSpritesAsset…) deep to look
					const spriteRefs = (key, v, depth, sf) => {
						if (refs[key] !== undefined || !v || typeof v !== "object") return;
						if (typeof v.guidRef === "string") { if (guidSprite(v.guidRef)) refs[key] = v.guidRef; return; }
						if (Array.isArray(v)) {
							if (v.length && typeof v[0]?.guidRef === "string") { if (v.map((e) => guidSprite(e.guidRef)).some(Boolean)) refs[key] = v.map((e) => e.guidRef); }
							else if (v.length && v[0]?.m_PathID !== undefined) { const l = v.map((e) => sprite(e, sf)); if (l.some((x) => x !== null)) refs[key] = { sps: l }; }
							return;
						}
						if (v.m_PathID !== undefined) {
							const sp = sprite(v, sf);
							if (sp !== null) { refs[key] = { sp }; return; }
							if (depth <= 0 || v.m_PathID === 0n) return;
							const pr = A.ref(sf, v);
							if (pr?.obj.classID !== 114) return;
							const so = A.read(pr);
							if (so.m_GameObject?.m_PathID) return; // a component, not an asset
							for (const [k2, v2] of Object.entries(so)) if (!k2.startsWith("m_")) spriteRefs(`${key}.${k2}`, v2, depth - 1, pr.sf);
							return;
						}
						if (depth > 0) for (const [k2, v2] of Object.entries(v)) spriteRefs(`${key}.${k2}`, v2, depth - 1, sf);
					};
					for (const [k, v] of Object.entries(d)) if (!/prefab/i.test(k) && !k.startsWith("m_")) spriteRefs(`${script}.${k}`, v, 2, r.sf);
					for (const [k, v] of Object.entries(d)) {
						if (v && typeof v === "object" && typeof v.guidRef === "string" && v.guidRef) (refs[`${script}.${k}`] ||= v.guidRef);
						else if (v && typeof v === "object" && /prefab/i.test(k) && v.m_PathID && v.m_PathID !== 0n) { const pr = A.ref(r.sf, v); if (pr && !this.pp.has(`${script}.${k}`)) this.pp.set(`${script}.${k}`, pr); }
						else if (Array.isArray(v) && v.length && v[0]?.prefab?.guidRef !== undefined) refs[`${script}.${k}`] ||= v.map((e) => [e.id ?? e.name ?? "", e.prefab.guidRef]);
					}
				}
			}
		}
		if (tr) for (const ch of A.read(tr).m_Children) {
			const cr = A.ref(tr.sf, ch);
			if (cr) this.walk(A.ref(cr.sf, A.read(cr).m_GameObject), me, nodes, refs);
		}
	}
	rect(n, t, isRect) {
		const s = t.m_LocalScale, rz = rotZ(t.m_LocalRotation);
		if (isRect) n.r = [...v2(t.m_AnchorMin), ...v2(t.m_AnchorMax), ...v2(t.m_AnchoredPosition), ...v2(t.m_SizeDelta), ...v2(t.m_Pivot), r4(s.x), r4(s.y), rz];
		else n.r = [0.5, 0.5, 0.5, 0.5, r4(t.m_LocalPosition.x), r4(t.m_LocalPosition.y), 0, 0, 0.5, 0.5, r4(s.x), r4(s.y), rz];
		if (Math.abs(t.m_LocalPosition.z) > 1e-3 && isRect) n.z = r4(t.m_LocalPosition.z);
	}
	image(n, r, d, on) {
		let sp = null;
		const sr = this.A.ref(r.sf, d.m_Sprite);
		if (sr) { try { sp = this.P.sprite(sr, "ui"); } catch (e) { this.warn(e.message); } }
		n.img = { sp, c: col(d.m_Color), t: d.m_Type, on, ...(d.m_Type === 3 ? { fm: d.m_FillMethod, fo: d.m_FillOrigin, fa: r4(d.m_FillAmount), cw: d.m_FillClockwise ? 1 : 0 } : {}), ...(d.m_PreserveAspect ? { pa: 1 } : {}), ...(d.m_UseSpriteMesh ? { usm: 1 } : {}), ...(d.m_FillCenter ? {} : { nc: 1 }), ...(d.m_PixelsPerUnitMultiplier !== 1 ? { ppm: r4(d.m_PixelsPerUnitMultiplier) } : {}), ...(d.m_RaycastTarget ? { ray: 1 } : {}) };
		if (d.m_Material?.m_PathID) { const m = this.A.deref(r.sf, d.m_Material); if (m) n.img.mat = m.m_Name; }
	}
	layout(k, d, on) {
		return { k, on, pad: [d.m_Padding.m_Left, d.m_Padding.m_Right, d.m_Padding.m_Top, d.m_Padding.m_Bottom], al: d.m_ChildAlignment, sp: r4(d.m_Spacing),
			cw: d.m_ChildControlWidth ? 1 : 0, ch: d.m_ChildControlHeight ? 1 : 0, sw: d.m_ChildScaleWidth ? 1 : 0, sh: d.m_ChildScaleHeight ? 1 : 0, fw: d.m_ChildForceExpandWidth ? 1 : 0, fh: d.m_ChildForceExpandHeight ? 1 : 0, rev: d.m_ReverseArrangement ? 1 : 0 };
	}
	text(n, r, d, on) {
		const font = this.font(this.A.ref(r.sf, d.m_fontAsset));
		const mat = this.material(this.A.ref(r.sf, d.m_sharedMaterial));
		n.tx = {
			t: d.m_text, f: font, m: mat, sz: r4(d.m_fontSize), auto: d.m_enableAutoSizing ? [r4(d.m_fontSizeMin), r4(d.m_fontSizeMax)] : 0, c: col(d.m_fontColor),
			h: d.m_HorizontalAlignment, v: d.m_VerticalAlignment, wrap: (d.m_TextWrappingMode ?? d.m_enableWordWrapping) ? 1 : 0, ov: d.m_overflowMode, st: d.m_fontStyle,
			cs: r4(d.m_characterSpacing), ls: r4(d.m_lineSpacing), wsp: r4(d.m_wordSpacing), mg: [r4(d.m_margin.x), r4(d.m_margin.y), r4(d.m_margin.z), r4(d.m_margin.w)], on, ...(d.localizeKey ? { loc: d.localizeKey } : {}), ...(d.m_isRichText ? {} : { plain: 1 }),
		};
		// (a vertex colour gradient: each glyph's corners, BL BR TR TL, times its colour)
		const gr = d.m_enableVertexGradient && d.m_fontColorGradient;
		if (gr) n.tx.g = [col(gr.bottomLeft), col(gr.bottomRight), col(gr.topRight), col(gr.topLeft)];
	}
	// a TMP font asset -> key (ui/f_<key>.json)
	font(ref) {
		if (!ref) return null;
		const d = this.A.read(ref), key = d.m_Name.replace(/[^\w-]+/g, "_");
		if (this.fonts.has(key)) return key;
		this.fonts.set(key, key);
		const face = d.m_FaceInfo;
		const atlas = this.P.texture(this.A.ref(ref.sf, d.m_AtlasTextures[0]));
		const glyphs = new Map();
		for (const g of d.m_GlyphTable) {
			const m = g.m_Metrics, q = g.m_GlyphRect;
			glyphs.set(g.m_Index, [q.m_X, q.m_Y, q.m_Width, q.m_Height, r4(m.m_HorizontalBearingX), r4(m.m_HorizontalBearingY), r4(m.m_HorizontalAdvance), r4(m.m_Width), r4(m.m_Height), r4(g.m_Scale)]);
		}
		const chars = {}, gi = {};
		for (const c of d.m_CharacterTable) { const g = glyphs.get(c.m_GlyphIndex); if (g) { chars[c.m_Unicode] = g; gi[c.m_Unicode] = c.m_GlyphIndex; } }
		// kerning: first glyph, second glyph -> x advance change
		const kern = {};
		for (const p of d.m_FontFeatureTable?.m_GlyphPairAdjustmentRecords || []) {
			const a = p.m_FirstAdjustmentRecord, b = p.m_SecondAdjustmentRecord, dx = a.m_GlyphValueRecord.m_XAdvance;
			if (dx) kern[`${a.m_GlyphIndex},${b.m_GlyphIndex}`] = r4(dx);
		}
		const mat = this.material(this.A.ref(ref.sf, d.m_Material));
		const data = {
			name: d.m_Name, pointSize: face.m_PointSize, scale: face.m_Scale, lineHeight: face.m_LineHeight, ascent: face.m_AscentLine, descent: face.m_DescentLine,
			cap: face.m_CapLine, mean: face.m_MeanLine, tab: face.m_TabWidth, atlas, atlasW: d.m_AtlasWidth, atlasH: d.m_AtlasHeight, padding: d.m_AtlasPadding,
			mat, boldSpacing: d.boldSpacing ?? 7, normalWeight: d.normalStyle ?? 0, boldWeight: d.boldStyle ?? 0.75, chars, gi, kern,
		};
		const file = `ui/f_${key}.json`;
		fs.writeFileSync(path.join(this.P.out, file), JSON.stringify(data));
		this.ix.fonts[key] = file;
		return key;
	}
	// a TMP material's look -> index in index.ui.mats
	material(ref) {
		if (!ref) return null;
		const d = this.A.read(ref), k = `${ref.sf.name}:${ref.obj.pathID}`;
		if (this.mats.has(k)) return this.mats.get(k);
		const sp = d.m_SavedProperties, f = Object.fromEntries(sp.m_Floats.map((e) => [e.first, e.second])), c = Object.fromEntries(sp.m_Colors.map((e) => [e.first, e.second]));
		const kw = new Set(d.m_ValidKeywords || []);
		const m = {
			name: d.m_Name, face: col(c._FaceColor), outline: col(c._OutlineColor), outlineWidth: kw.has("OUTLINE_ON") ? r4(f._OutlineWidth ?? 0) : 0, softness: r4(f._OutlineSoftness ?? 0),
			dilate: r4(f._FaceDilate ?? 0), scaleRatioA: r4(f._ScaleRatioA ?? 1), scaleRatioC: r4(f._ScaleRatioC ?? 1), gradientScale: r4(f._GradientScale ?? 0),
			weightNormal: r4(f._WeightNormal ?? 0), weightBold: r4(f._WeightBold ?? 0.5),
			...(kw.has("UNDERLAY_ON") ? { underlay: { color: col(c._UnderlayColor), x: r4(f._UnderlayOffsetX ?? 0), y: r4(f._UnderlayOffsetY ?? 0), dilate: r4(f._UnderlayDilate ?? 0), softness: r4(f._UnderlaySoftness ?? 0) } } : {}),
		};
		const i = this.ix.mats.length;
		this.ix.mats.push(m);
		this.mats.set(k, i);
		return i;
	}
}
