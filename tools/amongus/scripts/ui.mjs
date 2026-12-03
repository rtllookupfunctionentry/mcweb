// A UI prefab (meeting screen, task screens, HUD parts...) as a node tree the
// rebuild draws on its HUD layer: each node's local transform, sprite, text,
// clickable area and screen-edge anchoring, in the game's own units.
//
// Node: { n: name, p: parent index (-1 = root), a: active (0/1), m: [a, b, c,
// d, x, y] local, z: local z, sr?, tx?, box?, circ?, edge?, s?: [script names] }
import { readPrefab } from "./read-prefab.mjs";
import { readAnim } from "./anims.mjs";
import { num } from "./unity-yaml.mjs";

const col = (c) => (c ? [num(c.r, 1), num(c.g, 1), num(c.b, 1), num(c.a, 1)].map(r4) : null);
const white = (c) => !c || c.every((v) => v === 1);

// rootPath: extract only that object and what's under it (e.g. one part of a scene).
export function extractUi(index, packer, fonts, strings, prefabPath, rootPath) {
	const p = readPrefab(index, prefabPath);
	const root = rootPath ? p.objects.find((o) => o.path === rootPath) : p.objects.find((o) => !o.parent);
	if (!root) throw new Error(`${prefabPath}: no ${rootPath || "root"}`);
	const nodes = [], warnings = [];
	const nodeOf = new Map(), buttons = []; // object -> node; [object, sounds, collider refs]
	const visit = (o, parent) => {
		const k = nodes.length;
		const l = o.local;
		const node = { n: o.name, p: parent, a: o.selfActive ? 1 : 0, m: [l.m[0], l.m[1], l.m[2], l.m[3], l.m[4], l.m[5]].map(r4), z: r4(l.z) };
		if (o === root) node.m = [l.m[0], l.m[1], l.m[2], l.m[3], 0, 0].map(r4); // the root sits at the origin
		const scripts = [];
		for (const c of o.components) {
			const d = c.data;
			if (c.script) scripts.push(c.script);
			if (c.type === "SpriteRenderer") {
				const sr = { s: packer.sprite(d.m_Sprite) };
				const tint = col(d.m_Color);
				if (!white(tint)) sr.c = tint;
				if (d.m_Enabled === "0") sr.off = 1;
				if (d.m_FlipX === "1") sr.fx = 1;
				if (d.m_FlipY === "1") sr.fy = 1;
				const mode = num(d.m_DrawMode);
				if (mode) { sr.mode = mode; sr.size = [r4(num(d.m_Size?.x)), r4(num(d.m_Size?.y))]; }
				if (num(d.m_SortingOrder)) sr.order = num(d.m_SortingOrder);
				const mat = (d.m_Materials || [])[0];
				const matName = mat?.guid ? index.path(mat.guid)?.split("/").pop() : null;
				if (/ReplaceColor/i.test(matName || "")) sr.mat = "replace";
				else if (/^MapMat.mat$/.test(matName || "")) sr.mat = "map"; // MapShader
				else if (matName === "PlayerMaterial.mat") sr.pm = 1; // takes the player's colours
				if (num(d.m_MaskInteraction)) sr.mask = num(d.m_MaskInteraction);
				node.sr = sr;
			} else if (c.script === "TextMeshPro") {
				node.tx = textOf(d, o, fonts);
				if (d.m_Enabled === "0") node.tx.off = 1;
			} else if (c.type === "BoxCollider2D") {
				node.box = [r4(num(d.m_Offset?.x)), r4(num(d.m_Offset?.y)), r4(num(d.m_Size?.x)), r4(num(d.m_Size?.y))];
				if (d.m_IsTrigger === "1") node.trig = 1;
			} else if (c.type === "CircleCollider2D") {
				node.circ = [r4(num(d.m_Offset?.x)), r4(num(d.m_Offset?.y)), r4(num(d.m_Radius))];
			} else if (c.type === "EdgeCollider2D") {
				// Walls things bounce off (the O2 filter's outline, the garbage
				// chute's sides): one line [x, y, x, y...] per collider.
				(node.walls ||= []).push((d.m_Points || []).flatMap((p) => [r4(num(p.x) + num(d.m_Offset?.x)), r4(num(p.y) + num(d.m_Offset?.y))]));
			} else if (c.script === "AspectPosition") {
				// Kept to a screen edge: [alignment, distance x, distance y], and
				// for alignment 16 (from a point of the screen) that point, 0..1.
				node.edge = [num(d.Alignment), r4(num(d.DistanceFromEdge?.x)), r4(num(d.DistanceFromEdge?.y))];
				if (node.edge[0] & 16 && d.anchorPoint) node.edge.push(r4(num(d.anchorPoint.x, 0.5)), r4(num(d.anchorPoint.y, 0.5)));
			} else if (c.script === "SpriteAnim" && d.m_defaultAnim?.guid) {
				node.anim = packer.anim(d.m_defaultAnim, (ref) => readAnim(index, packer, ref));
			} else if (c.type === "LineRenderer") {
				node.ln = lineOf(d, index, packer);
			} else if (c.type === "SpriteMask") {
				// What sprites set to show inside a mask are cut to (gauges).
				node.mk = packer.sprite(d.m_Sprite) || 1;
			}
		}
		// A translator names the words to show (in English here).
		const tr = o.components.find((c) => c.script === "TextTranslatorTMP")?.data;
		if (tr && node.tx) {
			const words = strings.get(num(tr.TargetText));
			if (words != null) node.tx.t = tr.ToUpper === "1" ? words.toUpperCase() : words;
			node.tx.id = num(tr.TargetText);
		}
		if (scripts.length) node.s = scripts;
		// A button's click and hover sounds (PassiveButton, ButtonRolloverHandler):
		// on it and on the colliders it's pressed through.
		const snd = {}, colliders = [];
		for (const c of o.components) {
			const d = c.data || {};
			if (d.ClickSound?.guid && !snd.c) snd.c = packer.sound(d.ClickSound);
			if (d.HoverSound?.guid && !snd.h) snd.h = packer.sound(d.HoverSound);
			if (Array.isArray(d.Colliders)) colliders.push(...d.Colliders);
		}
		if (snd.c || snd.h) buttons.push([o, snd, colliders]);
		nodeOf.set(o, node);
		nodes.push(node);
		for (const ch of o.children) visit(ch, k);
	};
	visit(root, -1);
	for (const [o, snd, colliders] of buttons) {
		for (const target of [o, ...colliders.map((r) => p.objectOf(r))]) {
			const n = target && nodeOf.get(target);
			if (n) n.snd = { ...snd, ...n.snd };
		}
	}
	return { ui: { name: root.name, nodes }, warnings };
}

// A TextMeshPro component: the words, font, size, colour, alignment and box.
function textOf(d, o, fonts) {
	const rect = o.rect || { w: 0, h: 0, pivot: [0.5, 0.5] };
	const tx = {
		t: String(d.m_text ?? "").replace(/\\n/g, "\n"),
		f: fonts.font(d.m_fontAsset),
		size: r4(num(d.m_fontSize, 4)),
		c: col(d.m_fontColor) || [1, 1, 1, 1],
		w: r4(rect.w), h: r4(rect.h), pv: rect.pivot.map(r4),
	};
	const mat = fonts.material(d.m_sharedMaterial);
	if (mat) tx.mat = mat;
	if (d.m_enableAutoSizing === "1") tx.auto = [r4(num(d.m_fontSizeMin)), r4(num(d.m_fontSizeMax))];
	const style = num(d.m_fontStyle);
	if (style) tx.st = style; // 1 bold, 2 italic, 16 upper case, 8 lower case...
	// Alignment: newer split fields, or the old combined one.
	let ha = num(d.m_HorizontalAlignment), va = num(d.m_VerticalAlignment);
	const old = num(d.m_textAlignment);
	if ((!ha || !va) && old && old !== 65535) { ha = old & 0xff; va = old & 0xff00; }
	tx.ha = ha || 1; tx.va = va || 256;
	if (num(d.m_characterSpacing)) tx.cs = r4(num(d.m_characterSpacing));
	if (num(d.m_lineSpacing)) tx.ls = r4(num(d.m_lineSpacing));
	if (d.m_enableWordWrapping === "0" || num(d.m_TextWrappingMode) === 0 && d.m_TextWrappingMode !== undefined) tx.nowrap = 1;
	if (d.m_isRichText === "0") tx.plain = 1;
	const mg = d.m_margin;
	if (mg && (num(mg.x) || num(mg.y) || num(mg.z) || num(mg.w))) tx.mg = [num(mg.x), num(mg.y), num(mg.z), num(mg.w)].map(r4);
	return tx;
}

// A LineRenderer: { pts: [x0, y0, x1, y1, ...] (local unless world), w:
// width, c?: colour (its gradient's first key x the material's), tex?: the
// material's texture, tile?: [repeats per unit, offset] (Tile mode) or
// [repeats over the line, offset] (Stretch), stretch?, loop?, world?, off? }
function lineOf(d, index, packer) {
	const P = d.m_Parameters || {};
	const ln = { pts: (d.m_Positions || []).flatMap((p) => [r4(num(p.x)), r4(num(p.y))]), w: r4(num(P.widthMultiplier, 1) * num(P.widthCurve?.m_Curve?.[0]?.value, 1)) };
	const mat = (d.m_Materials || [])[0];
	const md = mat?.guid && index.path(mat.guid) ? index.main(mat.guid)?.data : null;
	const props = md?.m_SavedProperties;
	const mc = props?.m_Colors?._Color;
	const g = col(P.colorGradient?.key0) || [1, 1, 1, 1];
	// Unlit/MaskedColorShader draws the material's colour alone (Clear
	// Asteroids' gun lines); other shaders tint it by the line's own colour.
	const flat = md?.m_Shader?.guid && /MaskedColorShader/.test(index.path(md.m_Shader.guid) || "");
	const c = mc ? (flat ? [mc.r, mc.g, mc.b, mc.a].map((v) => r4(num(v, 1))) : g.map((v, i) => r4(v * num(mc[["r", "g", "b", "a"][i]], 1)))) : g;
	if (!white(c)) ln.c = c;
	const te = props?.m_TexEnvs?._MainTex;
	if (te?.m_Texture?.guid) {
		ln.tex = packer.wholeTexture(te.m_Texture.guid);
		ln.tile = [r4(num(te.m_Scale?.x, 1)), r4(num(te.m_Offset?.x))];
	}
	if (num(P.textureMode) === 0) ln.stretch = 1;
	if (d.m_Loop === "1") ln.loop = 1;
	if (d.m_UseWorldSpace === "1") ln.world = 1;
	if (d.m_Enabled === "0") ln.off = 1;
	return ln;
}

const r4 = (v) => Math.round(v * 10000) / 10000;
