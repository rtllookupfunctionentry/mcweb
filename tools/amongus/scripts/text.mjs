// The game's text: English strings (StringNames ids -> words) and its
// TextMeshPro fonts (SDF atlases + glyph metrics) and their materials (face,
// outline, dilate), so the rebuild draws text in the game's own fonts.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { num } from "./unity-yaml.mjs";

// StringNames id -> English text, from the enum (Cpp2IL stub) and English.tsv.
export function loadStrings(index) {
	const ids = new Map();
	const cs = readFileSync(join(index.assets, "Scripts/Assembly-CSharp/StringNames.cs"), "utf8");
	for (const m of cs.matchAll(/^\s*(\w+) = (-?\d+),?$/gm)) ids.set(m[1], Number(m[2]));
	const out = new Map();
	const tsv = join(index.assets, "AssetBundles/7f141724abcad6d7efeec430d63395b3/CDN/ReferenceData/Languages/English.tsv");
	if (!existsSync(tsv)) return out;
	for (const line of readFileSync(tsv, "utf8").split(/\r?\n/).slice(1)) {
		const tab = line.indexOf("\t");
		if (tab < 0) continue;
		const id = ids.get(line.slice(0, tab));
		if (id != null) out.set(id, line.slice(tab + 1).replace(/\\n/g, "\n"));
	}
	return out;
}

export class Fonts {
	// fallbacks: also pack each font's fallback fonts (other alphabets; big).
	constructor(index, packer, { fallbacks = false } = {}) {
		this.index = index;
		this.packer = packer;
		this.withFallbacks = fallbacks;
		this.keys = new Map(); // font asset guid -> key
		this.mats = new Map(); // material guid -> params
		mkdirSync(join(packer.out, "tmp"), { recursive: true });
		packer.tmp ||= {};
	}

	// A TMP font asset by reference; returns its key (written to tmp/<key>.json).
	font(ref) {
		const guid = ref?.guid;
		if (!guid) return null;
		if (this.keys.has(guid)) return this.keys.get(guid);
		const doc = this.index.main(guid);
		const d = doc?.data;
		if (!d?.m_GlyphTable || !d.m_CharacterTable) { this.keys.set(guid, null); return null; }
		// A dynamic font asset (TMP makes its glyphs from the source font as
		// text needs them) was saved with only a few: a static one made from
		// the same source font stands in.
		if (num(d.m_AtlasPopulationMode) === 1) {
			const twin = this.staticTwin(d.m_SourceFontFileGUID, guid);
			if (twin) { const k = this.font({ guid: twin }); this.keys.set(guid, k); return k; }
		}
		const key =d.m_Name.replace(/[^\w-]+/g, "_");
		this.keys.set(guid, key);
		const face = d.m_FaceInfo || {};
		const atlasRef = (d.m_AtlasTextures || [])[0];
		const atlas = atlasRef?.guid ? this.packer.texture(atlasRef.guid) : null;
		const glyphs = new Map();
		for (const g of d.m_GlyphTable) {
			const m = g.m_Metrics || {}, r = g.m_GlyphRect || {};
			glyphs.set(num(g.m_Index), [num(r.m_X), num(r.m_Y), num(r.m_Width), num(r.m_Height), r3(num(m.m_HorizontalBearingX)), r3(num(m.m_HorizontalBearingY)), r3(num(m.m_HorizontalAdvance)), r3(num(m.m_Width)), r3(num(m.m_Height))]);
		}
		const chars = {};
		for (const c of d.m_CharacterTable) {
			const g = glyphs.get(num(c.m_GlyphIndex));
			if (g) chars[num(c.m_Unicode)] = g;
		}
		const mat = d.material?.guid ? this.material(d.material) : null;
		const data = {
			name: d.m_Name,
			pointSize: num(face.m_PointSize, 36), scale: num(face.m_Scale, 1),
			lineHeight: num(face.m_LineHeight), ascent: num(face.m_AscentLine), descent: num(face.m_DescentLine),
			cap: num(face.m_CapLine), mean: num(face.m_MeanLine), tab: num(face.m_TabWidth),
			atlas, atlasW: num(d.m_AtlasWidth), atlasH: num(d.m_AtlasHeight), padding: num(d.m_AtlasPadding),
			gradientScale: mat?.gradientScale ?? num(d.m_AtlasPadding) + 1,
			// Bold, as the font asset says: extra weight and spacing.
			boldSpacing: num(d.boldSpacing ?? d.m_BoldSpacing, 7), normalWeight: num(d.normalStyle, 0), boldWeight: num(d.boldStyle, 0.75),
			chars,
			fallbacks: [],
		};
		const file = `tmp/${key}.json`;
		this.packer.tmp[key] = file;
		// Fallbacks (other alphabets, symbols) after this font is registered.
		for (const f of this.withFallbacks ? d.m_FallbackFontAssetTable || [] : []) {
			const k = this.font(f);
			if (k) data.fallbacks.push(k);
		}
		writeFileSync(join(this.packer.out, file), JSON.stringify(data));
		return key;
	}

	// A static font asset (a full atlas) made from the given source font.
	staticTwin(source, not) {
		if (!source) return null;
		for (const [g, p] of this.index.byGuid) {
			if (g === not || !/SDF[^/]*\.asset$/i.test(p)) continue;
			const d = this.index.main(g)?.data;
			if (d?.m_SourceFontFileGUID === source && num(d.m_AtlasPopulationMode) === 0 && d.m_CharacterTable?.length) return g;
		}
		return null;
	}

	// A TMP material's look: face and outline colours, outline width, dilate.
	material(ref) {
		const guid = ref?.guid;
		if (!guid) return null;
		if (this.mats.has(guid)) return this.mats.get(guid);
		const d = this.index.main(guid)?.data;
		if (!d?.m_SavedProperties) { this.mats.set(guid, null); return null; }
		const f = d.m_SavedProperties.m_Floats || {}, c = d.m_SavedProperties.m_Colors || {};
		const col = (v, dflt) => (v ? [num(v.r, 1), num(v.g, 1), num(v.b, 1), num(v.a, 1)].map(r3) : dflt);
		const kw = new Set([...(d.m_ValidKeywords || []), ...(d.m_ShaderKeywords ? String(d.m_ShaderKeywords).split(" ") : [])]);
		const out = {
			name: d.m_Name,
			face: col(c._FaceColor, [1, 1, 1, 1]),
			outline: col(c._OutlineColor, [0, 0, 0, 1]),
			outlineWidth: r3(num(f._OutlineWidth)),
			softness: r3(num(f._OutlineSoftness)),
			dilate: r3(num(f._FaceDilate)),
			scaleRatioA: r3(num(f._ScaleRatioA, 1)), scaleRatioC: r3(num(f._ScaleRatioC, 1)),
			gradientScale: num(f._GradientScale, 0) || undefined,
			weightNormal: r3(num(f._WeightNormal)), weightBold: r3(num(f._WeightBold, 0.5)),
		};
		if (!kw.has("OUTLINE_ON") && !(out.outlineWidth > 0)) out.outlineWidth = 0;
		if (kw.has("UNDERLAY_ON")) out.underlay = { color: col(c._UnderlayColor, [0, 0, 0, 0.5]), x: r3(num(f._UnderlayOffsetX)), y: r3(num(f._UnderlayOffsetY)), dilate: r3(num(f._UnderlayDilate)), softness: r3(num(f._UnderlaySoftness)) };
		this.mats.set(guid, out);
		return out;
	}
}

const r3 = (v) => Math.round(v * 1000) / 1000;
