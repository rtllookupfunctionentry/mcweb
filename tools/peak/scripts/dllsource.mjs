// Replaces one of the game's plugin DLLs with its (decompiled, edited)
// source in tools/peak/files: scenes, prefabs and assets point at a DLL's
// scripts as {fileID: <MD4 of the class name>, guid: <DLL guid>}, at a
// source file's script as {fileID: 11500000, guid: <.cs guid>}. Every
// reference is rewritten, then the DLL is deleted. The .cs files need .meta
// files with fixed guids, and one class per file named like the file.
import fs from "node:fs";
import path from "node:path";
import { scriptFileId } from "./fileid.mjs";
import { rewriteRefs } from "./yamlrefs.mjs";

const YAML = /\.(asset|unity|prefab|mat|controller|overrideController|playable|mixer|lighting|preset|signal|anim|spriteatlas)$/i;
const metaGuid = (file) => /guid: ([0-9a-f]{32})/.exec(fs.readFileSync(file, "utf8"))?.[1];

function* walk(dir) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) { if (!e.name.endsWith("~")) yield* walk(p); } else yield p;
	}
}

// fileID of each script class -> the guid of its .cs file.
function sourceScripts(srcDir) {
	const out = new Map();
	for (const file of walk(srcDir)) {
		if (!file.endsWith(".cs")) continue;
		const text = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
		const ns = /^\s*namespace\s+([\w.]+)/m.exec(text)?.[1] || "";
		const name = path.basename(file, ".cs");
		if (!new RegExp(`\\bclass\\s+${name}\\b`).test(text)) continue;
		const guid = fs.existsSync(file + ".meta") && metaGuid(file + ".meta");
		if (!guid) throw new Error(`dllsource: ${file} has no .meta with a guid`);
		out.set(scriptFileId(ns, name), guid);
	}
	return out;
}

export function dllToSource(project, dll, srcDir, log = console.log) {
	const plugin = path.join(project, "Assets", "Plugins", dll);
	if (!fs.existsSync(plugin)) return 0;
	const dllGuid = metaGuid(plugin + ".meta");
	const scripts = sourceScripts(srcDir);
	let n = 0;
	const missing = new Set();
	for (const file of walk(path.join(project, "Assets"))) {
		if (!YAML.test(file)) continue;
		n += rewriteRefs(file, (all, id, guid) => {
			if (guid !== dllGuid) return all;
			const to = scripts.get(Number(id));
			if (!to) { missing.add(id); return all; }
			return `{fileID: 11500000, guid: ${to}, type: 3}`;
		}, { quickCheck: (text) => text.includes(dllGuid) });
	}
	if (missing.size) throw new Error(`dllsource: ${dll}: classes with no source file (fileIDs ${[...missing].join(", ")})`);
	fs.rmSync(plugin);
	fs.rmSync(plugin + ".meta", { force: true });
	log(`dllsource: ${dll} -> source, ${n} references`);
	return n + 1;
}
