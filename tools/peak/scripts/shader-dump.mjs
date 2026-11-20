// Dumps a Unity 6 shader as the game shipped it (an AssetRipper "Yaml"
// shader asset: the compiled D3D11 programs) so it can be translated to
// WebGL: a text summary (passes, render state, tags, keywords, uniforms by
// cbuffer offset) and each pass's vertex/fragment programs as .dxbc for a few
// keyword variants. scripts/dxbc-disasm.ps1 then disassembles them.
//
//   node shader-dump.mjs <Shader.asset> <out dir> [variants per stage, default 3]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { lz4Decompress } from "./unityfs.mjs";

export function parseYaml(text) {
	const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("%") && !l.startsWith("---"))
		.map((l) => ({ indent: l.length - l.trimStart().length, text: l.trim() }));
	let i = 0;
	const scalar = (s) => (s === "[]" ? [] : s === "{}" ? {} : s);
	function node(indent) {
		if (i >= lines.length) return null;
		if ((lines[i].indent === indent && lines[i].text.startsWith("- ")) || lines[i].text === "-") return seq(indent);
		return map(indent);
	}
	function seq(indent) {
		const out = [];
		while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith("- ") || lines[i].text === "-")) {
			const rest = lines[i].text === "-" ? "" : lines[i].text.slice(2);
			if (!rest) { i++; out.push(i < lines.length && lines[i].indent > indent ? node(lines[i].indent) : null); continue; }
			if (rest.startsWith("- ")) { lines[i] = { indent: indent + 2, text: rest }; out.push(seq(indent + 2)); continue; }
			if (/^[^{["'][^:]*:( |$)/.test(rest)) { lines[i] = { indent: indent + 2, text: rest }; out.push(map(indent + 2)); }
			else { out.push(scalar(rest)); i++; }
		}
		return out;
	}
	function map(indent) {
		const out = {};
		const item = (l) => l.text.startsWith("- ") || l.text === "-";
		while (i < lines.length && lines[i].indent === indent && !item(lines[i])) {
			const t = lines[i].text;
			const c = t.indexOf(":");
			if (c < 0) { i++; continue; }
			const key = t.slice(0, c);
			const rest = t.slice(c + 1).trim();
			i++;
			if (rest) out[key] = scalar(rest);
			else if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && item(lines[i])))) out[key] = node(lines[i].indent);
			else out[key] = null;
		}
		return out;
	}
	return node(0);
}

const u32s = (h) => (String(h || "").match(/.{8}/g) || []).map((x) => Buffer.from(x, "hex").readUInt32LE(0));
const u16s = (h) => (String(h || "").match(/.{4}/g) || []).map((x) => Buffer.from(x, "hex").readUInt16LE(0));
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
const v = (x) => (x && typeof x === "object" ? x.val : x);
const BLEND = ["Zero", "One", "DstColor", "SrcColor", "OneMinusDstColor", "SrcAlpha", "OneMinusSrcColor", "DstAlpha", "OneMinusDstAlpha", "SrcAlphaSaturate", "OneMinusSrcAlpha"];
const CULL = ["Off", "Front", "Back"];
const ZTEST = ["Disabled", "Never", "Less", "Equal", "LEqual", "Greater", "NotEqual", "GEqual", "Always"];
const PROP = ["Color", "Vector", "Float", "Range", "Texture", "Int"];

export function dumpShader(file, outDir, perStage = 3) {
	const doc = parseYaml(fs.readFileSync(file, "utf8")).Shader;
	const form = doc.m_ParsedForm;
	const text = [];
	const say = (s) => text.push(s);
	say(`Shader "${form.m_Name}"  fallback=${form.m_FallbackName || "-"}  customEditor=${form.m_CustomEditorName || "-"}`);
	const keywordNames = arr(form.m_KeywordNames);

	// The compiled programs (platform 4 = D3D11).
	const platforms = u32s(doc.platforms);
	const d3d = platforms.indexOf(4);
	const entries = [];
	if (d3d >= 0) {
		const blob = Buffer.from(doc.compressedBlob, "hex");
		const offs = u32s(arr(doc.offsets)[d3d]), clens = u32s(arr(doc.compressedLengths)[d3d]), dlens = u32s(arr(doc.decompressedLengths)[d3d]);
		const segs = offs.map((o, s) => lz4Decompress(blob.subarray(o, o + clens[s]), dlens[s]));
		const raw = segs[0];
		const count = raw.readUInt32LE(0);
		for (let k = 0; k < count; k++) {
			const eo = raw.readUInt32LE(4 + k * 12), el = raw.readUInt32LE(8 + k * 12), seg = raw.readUInt32LE(12 + k * 12);
			const entry = segs[seg].subarray(eo, eo + el);
			const at = entry.indexOf("DXBC");
			entries.push(at >= 0 ? entry.subarray(at, at + entry.readUInt32LE(at + 24)) : null);
		}
	} else say("(no D3D11 programs)");

	say("Properties:");
	for (const p of arr(form.m_PropInfo?.m_Props)) {
		const def = [0, 1, 2, 3].map((k) => p[`m_DefValue[${k}]`]).join(",");
		say(`  ${p.m_Name} "${p.m_Description}" ${PROP[p.m_Type] ?? p.m_Type}${p.m_Type == 4 ? ` dim=${p.m_DefTexture?.m_TexDim} default=${p.m_DefTexture?.m_DefaultName}` : ` = (${def})`} flags=${p.m_Flags} ${arr(p.m_Attributes).join(" ")}`);
	}
	if (outDir) fs.mkdirSync(outDir, { recursive: true });
	let written = 0;
	arr(form.m_SubShaders).forEach((sub, si) => {
		const subTags = sub.m_Tags?.tags && typeof sub.m_Tags.tags === "object" ? Object.entries(sub.m_Tags.tags).map(([k, x]) => `${k}=${x}`).join(" ") : "";
		say(`SubShader ${si}  LOD=${sub.m_LOD}  tags: ${subTags}`);
		arr(sub.m_Passes).forEach((pass, pi) => {
			const st = pass.m_State || {};
			const b = st.rtBlend0 || {};
			const name = st.m_Name || pass.m_UseName || `pass${pi}`;
			const tags = st.m_Tags?.tags && typeof st.m_Tags.tags === "object" ? Object.entries(st.m_Tags.tags).map(([k, x]) => `${k}=${x}`).join(" ") : "";
			say(`  Pass ${pi} "${name}" type=${pass.m_Type} ${pass.m_UseName ? `UsePass ${pass.m_UseName}` : ""} tags: ${tags}`);
			say(`    Blend ${BLEND[v(b.srcBlend)]} ${BLEND[v(b.destBlend)]}, ${BLEND[v(b.srcBlendAlpha)]} ${BLEND[v(b.destBlendAlpha)]}  BlendOp ${v(b.blendOp)}  ZWrite ${v(st.zWrite)}  ZTest ${ZTEST[v(st.zTest)]}  Cull ${CULL[v(st.culling)]}  ColorMask ${v(b.colMask)}  Offset ${v(st.offsetFactor)},${v(st.offsetUnits)}  AlphaToMask ${v(st.alphaToMask)}`);
			if (v(st.stencilRef) !== undefined && (Number(v(st.stencilReadMask)) !== 255 || Number(v(st.stencilWriteMask)) !== 255 || Number(v(st.stencilRef)) !== 0 || Number(v(st.stencilOp?.pass)) !== 0 || Number(v(st.stencilOp?.comp)) !== 8))
				say(`    Stencil ref=${v(st.stencilRef)} read=${v(st.stencilReadMask)} write=${v(st.stencilWriteMask)} comp=${v(st.stencilOp?.comp)} pass=${v(st.stencilOp?.pass)} fail=${v(st.stencilOp?.fail)} zfail=${v(st.stencilOp?.zFail)}`);
			const names = Object.fromEntries(Object.entries(pass.m_NameIndices || {}).map(([k, x]) => [Number(x), k]));
			for (const [stage, prog] of [["vs", pass.progVertex], ["ps", pass.progFragment], ["gs", pass.progGeometry], ["hs", pass.progHull], ["ds", pass.progDomain]]) {
				const lists = arr(prog?.m_PlayerSubPrograms);
				const subs = lists.flatMap((list) => arr(list).filter((x) => x && typeof x === "object"));
				if (!subs.length) continue;
				const kw = (sp) => u16s(sp.m_KeywordIndices).map((k) => keywordNames[k] ?? `#${k}`);
				const all = [...new Set(subs.flatMap(kw))];
				say(`    ${stage}: ${subs.length} variants; keywords used: ${all.join(" ") || "-"}`);
				// uniforms (shared by the variants)
				const cp = prog.m_CommonParameters || {};
				for (const cb of arr(cp.m_ConstantBuffers)) {
					const fields = [...arr(cb.m_VectorParams).map((p) => [Number(p.m_Index), `${names[p.m_NameIndex]} float${p.m_Dim}${Number(p.m_ArraySize) ? `[${p.m_ArraySize}]` : ""}`]),
						...arr(cb.m_MatrixParams).map((p) => [Number(p.m_Index), `${names[p.m_NameIndex]} float${p.m_RowCount}x4${Number(p.m_ArraySize) ? `[${p.m_ArraySize}]` : ""}`])].sort((a, c) => a[0] - c[0]);
					say(`      cbuffer ${names[cb.m_NameIndex]} (${cb.m_Size} bytes): ${fields.map(([o, f]) => `@${o} ${f}`).join(", ")}`);
				}
				const tex = arr(cp.m_TextureParams).map((t) => `${names[t.m_NameIndex]} t${t.m_Index} s${t.m_SamplerIndex} dim${t.m_Dim}`);
				if (tex.length) say(`      textures: ${tex.join(", ")}`);
				const bind = arr(cp.m_ConstantBufferBindings).map((t) => `${names[t.m_NameIndex]}=cb${t.m_Index}`);
				if (bind.length) say(`      cbuffer slots: ${bind.join(", ")}`);
				const samplers = arr(cp.m_Samplers).map((s) => `sampler${s.bindPoint}=state${s.sampler}`);
				if (samplers.length) say(`      samplers: ${samplers.join(", ")}`);
				// a few variants: the fewest keywords first, then the most
				const order = subs.map((sp, n) => ({ sp, n, k: kw(sp) })).sort((a, c) => a.k.length - c.k.length);
				const pick = [...new Set([...order.slice(0, Math.max(1, perStage - 1)), order[order.length - 1]])];
				for (const { sp, n, k } of pick) {
					const dx = entries[Number(sp.m_BlobIndex)];
					if (!dx || !outDir) continue;
					const out = `${si}-${pi}-${name.replace(/\W+/g, "_")}-${stage}-${n}.dxbc`;
					fs.writeFileSync(path.join(outDir, out), dx);
					say(`      ${out}: ${k.join(" ") || "(no keywords)"}`);
					written++;
				}
			}
		});
	});
	if (outDir) fs.writeFileSync(path.join(outDir, "shader.txt"), text.join("\n") + "\n");
	return { name: form.m_Name, text: text.join("\n"), written };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [file, outDir, n] = process.argv.slice(2);
	const r = dumpShader(file, outDir, Number(n || 3));
	console.log(r.text);
	console.log(`${r.written} programs written`);
}
