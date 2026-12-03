// Dumps the game's own compiled shaders (D3D11 bytecode) from a running
// AssetRipper (headless, game folder loaded) so they can be translated to
// WebGL by hand: for every custom shader, its parsed passes (render state,
// tags, keywords) as JSON plus each forward/unnamed pass's D3D11 programs as
// .dxbc files. tools/escapists2/scripts/dxbc-disasm.ps1 then disassembles them.
//
//   node shader-dump.mjs <port> <search.html from /Search/View?q=Shader> <outdir>
import fs from "node:fs";
import path from "node:path";

const [port, searchFile, out] = process.argv.slice(2);
const html = fs.readFileSync(searchFile, "utf8");
const BUILTIN = /^(Legacy Shaders|Hidden\/(Internal|BlitCopy|CubeBlur|CubeCopy|CubeBlend|FrameDebugger)|Standard|Sprites|UI\/Default|Particles|Mobile|Skybox|Unlit\/(Texture|Color|Transparent|Transparent Cutout)$|GUI\/Text)/;
const found = new Map();
for (const row of html.split("<tr").filter((r) => r.includes('data-class="Shader"'))) {
	const m = row.match(/Path=([^"]+)" class="btn btn-dark p-0 m-0">([^<]+)<\/a>/);
	if (!m) continue;
	const name = m[2].replace(/&amp;/g, "&");
	if (!BUILTIN.test(name) && !found.has(name)) found.set(name, decodeURIComponent(m[1]));
}

function lz4(src, size) {
	const dst = Buffer.alloc(size);
	let i = 0, o = 0;
	while (i < src.length) {
		const token = src[i++];
		let lit = token >> 4;
		if (lit === 15) { let b; do { b = src[i++]; lit += b; } while (b === 255); }
		src.copy(dst, o, i, i + lit); i += lit; o += lit;
		if (i >= src.length) break;
		const off = src[i] | (src[i + 1] << 8); i += 2;
		let len = token & 15;
		if (len === 15) { let b; do { b = src[i++]; len += b; } while (b === 255); }
		len += 4;
		for (let k = 0; k < len; k++, o++) dst[o] = dst[o - off];
	}
	return dst;
}

// DX11 program types (Unity 5.5 GpuProgramType): 15-18 vertex/pixel SM4/SM5.
const DX11 = new Set([15, 16, 17, 18]);
fs.mkdirSync(out, { recursive: true });
const index = [];
for (const [name, p] of found) {
	const json = JSON.parse(await (await fetch(`http://127.0.0.1:${port}/Assets/Json?Path=${encodeURIComponent(p)}`)).text());
	const blob = Buffer.from(json.m_CompressedBlob, "base64");
	const plat = json.m_Platforms.indexOf(4);
	if (plat < 0) { console.log(`${name}: no d3d11`); continue; }
	const raw = lz4(blob.subarray(json.m_Offsets[plat], json.m_Offsets[plat] + json.m_CompressedLengths[plat]), json.m_DecompressedLengths[plat]);
	const count = raw.readInt32LE(0);
	const entries = [];
	for (let k = 0; k < count; k++) entries.push([raw.readInt32LE(4 + k * 8), raw.readInt32LE(8 + k * 8)]);
	const safe = name.replace(/[^A-Za-z0-9_]+/g, "_");
	const dir = path.join(out, safe);
	fs.mkdirSync(dir, { recursive: true });
	const form = json.m_ParsedForm;
	const names = (pass) => Object.fromEntries(Object.entries(pass.m_NameIndices).map(([k, v]) => [v, k]));
	const summary = { name, props: form.m_PropInfo.m_Props.map((x) => `${x.m_Name} ${x.m_Type} ${x.m_Description}`), subshaders: [] };
	form.m_SubShaders.forEach((sub, si) => {
		const subOut = { tags: sub.m_Tags, lod: sub.m_LOD, passes: [] };
		sub.m_Passes.forEach((pass, pi) => {
			const st = pass.m_State;
			const lm = (st.m_Tags.m_Tags.LIGHTMODE || "").toLowerCase();
			const keep = !["shadowcaster", "deferred", "meta", "forwardadd", "prepassbase", "prepassfinal"].includes(lm);
			const nm = names(pass);
			const progs = [];
			if (keep) for (const [kind, list] of [["vs", pass.m_ProgVertex.m_SubPrograms], ["ps", pass.m_ProgFragment.m_SubPrograms]]) {
				for (const sp of list) {
					if (!DX11.has(sp.m_GpuProgramType)) continue;
					const [off, len] = entries[sp.m_BlobIndex];
					const e = raw.subarray(off, off + len);
					const at = e.indexOf("DXBC");
					if (at < 0) continue;
					const size = e.readUInt32LE(at + 24);
					const kw = sp.m_KeywordIndices.map((k) => nm[k]).join("+") || "none";
					const file = `s${si}p${pi}_${kind}_${sp.m_BlobIndex}.dxbc`;
					if (!fs.existsSync(path.join(dir, file))) fs.writeFileSync(path.join(dir, file), e.subarray(at, at + size));
					// What the disassembly's cb#[n] / t# / s# registers are.
					const map = [`// ${name} pass ${pi} (${st.m_Name || "unnamed"}) ${kind} keywords: ${kw}`];
					for (const b of sp.m_ConstantBufferBindings) {
						const cb = sp.m_ConstantBuffers.find((c) => c.m_NameIndex === b.m_NameIndex);
						map.push(`// cb${b.m_Index} = ${nm[b.m_NameIndex]} (${cb ? cb.m_Size : "?"} bytes)`);
						if (cb) for (const v of [...cb.m_VectorParams.map((x) => ({ ...x, mat: false })), ...cb.m_MatrixParams.map((x) => ({ ...x, mat: true }))].sort((a, c) => a.m_OffsetInConstantBuffer - c.m_OffsetInConstantBuffer))
							map.push(`//   cb${b.m_Index}[${v.m_OffsetInConstantBuffer / 16}${v.m_OffsetInConstantBuffer % 16 ? "+" + (v.m_OffsetInConstantBuffer % 16) / 4 + "comp" : ""}] ${nm[v.m_NameIndex]} ${v.mat ? "float4x4" : "float" + (v.m_Dim > 1 ? v.m_Dim : "")}${v.m_ArraySize ? `[${v.m_ArraySize}]` : ""}`);
					}
					for (const t of sp.m_TextureParams) map.push(`// t${t.m_Index} = ${nm[t.m_NameIndex]} (sampler s${t.m_SamplerIndex}, dim ${t.m_Dim})`);
					fs.writeFileSync(path.join(dir, file.replace(".dxbc", ".map")), map.join("\n") + "\n");
					progs.push({ kind, kw, file, tier: sp.m_ShaderHardwareTier, type: sp.m_GpuProgramType });
				}
			}
			subOut.passes.push({ type: pass.m_Type, name: st.m_Name, tags: st.m_Tags.m_Tags, useName: pass.m_UseName, state: compact(st), progs });
		});
		summary.subshaders.push(subOut);
	});
	fs.writeFileSync(path.join(dir, "shader.json"), JSON.stringify(summary, null, 1));
	index.push(`${name}\t${safe}`);
	console.log(`${name}: ${summary.subshaders.map((s) => s.passes.map((x) => `${x.name || "-"}(${x.progs.length})`).join(" ")).join(" | ")}`);
}
fs.writeFileSync(path.join(out, "index.tsv"), index.join("\n") + "\n");

function compact(st) {
	const v = (x) => (x && x.m_Name && x.m_Name.m_Name !== "<noninit>" ? `[${x.m_Name.m_Name}]=${x.m_Value}` : x?.m_Value);
	const b = st.m_RtBlend0;
	return {
		blend: `${v(b.m_SourceBlend)} ${v(b.m_DestinationBlend)}, ${v(b.m_SourceBlendAlpha)} ${v(b.m_DestinationBlendAlpha)} op ${v(b.m_BlendOp)} colmask ${v(b.m_ColMask)}`,
		zwrite: v(st.m_ZWrite), ztest: v(st.m_ZTest), cull: v(st.m_Culling), offset: `${v(st.m_OffsetFactor)} ${v(st.m_OffsetUnits)}`,
		stencil: `ref ${v(st.m_StencilRef)} read ${v(st.m_StencilReadMask)} write ${v(st.m_StencilWriteMask)} front ${JSON.stringify(Object.fromEntries(Object.entries(st.m_StencilOpFront).map(([k, x]) => [k.replace("m_", ""), v(x)])))} back ${JSON.stringify(Object.fromEntries(Object.entries(st.m_StencilOpBack).map(([k, x]) => [k.replace("m_", ""), v(x)])))}`,
		lighting: st.m_Lighting,
	};
}
