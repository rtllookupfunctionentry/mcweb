// Dev tool: the game's compiled shaders as readable D3D11 assembly, so the
// WebGL versions can follow them exactly. Reads where each shader is from
// the last pack build (~/.mcweb/btd6/dev/shaders.json), takes every pass's
// vertex and fragment programs out of the shader's LZ4 blob and runs
// dxbc-disasm.ps1 on them.
//   node tools/btd6/shader-dump.mjs <shader name regex> [--game DIR]
// writes ~/.mcweb/btd6/dev/shaders/<shader>/<pass>_<vs|ps>[_keywords].asm
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Assets } from "./scripts/assets.mjs";
import { lz4 } from "./scripts/unityfs.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const GAME = arg("--game", "C:/Program Files (x86)/Steam/steamapps/common/BloonsTD6");
const DEV = path.join(os.homedir(), ".mcweb", "btd6", "dev");
const re = new RegExp(args[0] || ".");
const refs = JSON.parse(fs.readFileSync(path.join(DEV, "shaders.json"), "utf8"));
const A = new Assets(GAME);
const D3D11 = 4; // ShaderCompilerPlatform.D3D11

for (const [name, at] of Object.entries(refs)) {
	if (!re.test(name)) continue;
	const sf = A.file(at.cab), s = sf.read(sf.objects.get(BigInt(at.pathID)));
	const pi = [...s.platforms].indexOf(D3D11);
	if (pi < 0) { console.log(`${name}: no D3D11 programs`); continue; }
	// the blob: one LZ4 chunk per segment; it starts with a table of
	// (offset, length, segment) per entry
	const parts = [];
	for (let k = 0; k < s.offsets[pi].length; k++) {
		const out = Buffer.alloc(s.decompressedLengths[pi][k]);
		lz4(s.compressedBlob, out, s.offsets[pi][k], s.offsets[pi][k] + s.compressedLengths[pi][k]);
		parts.push(out);
	}
	const blob = Buffer.concat(parts), count = blob.readUInt32LE(0);
	const entry = (i) => { const o = blob.readUInt32LE(4 + i * 12); return blob.subarray(o, o + blob.readUInt32LE(8 + i * 12)); };
	const dir = path.join(DEV, "shaders", name.replace(/[\\/:*?"<>|]/g, "_"));
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });
	const pf = s.m_ParsedForm, kw = pf.m_KeywordNames || [];
	let n = 0;
	pf.m_SubShaders.forEach((sub, si) => sub.m_Passes.forEach((p, pj) => {
		for (const [stage, prog] of [["vs", p.progVertex], ["ps", p.progFragment]]) {
			for (const sp of [...prog.m_SubPrograms, ...prog.m_PlayerSubPrograms.flat()]) {
				if (sp.m_BlobIndex >= count) continue;
				const e = entry(sp.m_BlobIndex), at = e.indexOf("DXBC");
				if (at < 0) continue;
				const code = e.subarray(at, at + e.readUInt32LE(at + 24));
				const keys = [...(sp.m_KeywordIndices || [])].map((i) => kw[i]).filter(Boolean).join("+");
				fs.writeFileSync(path.join(dir, `s${si}p${pj}_${stage}${keys ? "_" + keys : ""}.dxbc`), code);
				n++;
			}
		}
	}));
	execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(import.meta.dirname, "dxbc-disasm.ps1"), "-Dir", dir], { stdio: "inherit" });
	console.log(`${name}: ${n} programs -> ${dir}`);
}
