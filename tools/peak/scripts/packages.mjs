// AssetRipper exports every Unity package PEAK uses as the game's compiled
// DLLs, with placeholder shaders. The render pipeline (URP 17.3) can't build
// for the web that way: its shader library and editor code are missing. This
// swaps the render pipeline family (and what it needs: Burst, Mathematics,
// Collections, uGUI + TextMeshPro) for Unity's own packages of the same
// version, shipped inside the Unity 6000.3 install (no download), and points
// every script, shader and compute shader reference at the package's copy.
//
// Script references to a DLL are {fileID: MD4 of the class name, guid: DLL};
// to a package script they are {fileID: 11500000, guid: the .cs file's}.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { scriptFileId } from "./fileid.mjs";
import { rewriteRefs } from "./yamlrefs.mjs";

// The DLLs that become packages.
const REPLACED_DLLS = [
	"Unity.RenderPipelines.Core.Runtime", "Unity.RenderPipelines.Core.Runtime.Shared", "Unity.RenderPipelines.Core.ShaderLibrary",
	"Unity.RenderPipelines.GPUDriven.Runtime", "Unity.UnifiedRayTracing.Runtime", "Unity.RenderPipelines.Universal.Runtime",
	"Unity.RenderPipelines.Universal.2D.Runtime", "Unity.RenderPipelines.Universal.Config.Runtime", "Unity.RenderPipelines.Universal.Shaders",
	"Unity.RenderPipeline.Universal.ShaderLibrary", "Unity.RenderPipelines.ShaderGraph.ShaderGraphLibrary",
	"UnityEngine.UI", "Unity.TextMeshPro",
	"Unity.Burst", "Unity.Burst.Unsafe", "Unity.Collections", "Unity.Collections.LowLevel.ILSupport", "Unity.Mathematics",
];
// Packages that come with the editor as folders (BuiltInPackages) ...
const BUILT_IN = {
	"com.unity.render-pipelines.core": "17.3.0", "com.unity.render-pipelines.universal": "17.3.0",
	"com.unity.render-pipelines.universal-config": "17.0.3", "com.unity.shadergraph": "17.3.0", "com.unity.ugui": "2.0.0",
};
// ... and as tarballs (PackageManager/Editor), used from the file so nothing is downloaded.
const TARBALLS = {
	"com.unity.burst": "1.8.30", "com.unity.collections": "2.6.8", "com.unity.mathematics": "1.3.3", "com.unity.searcher": "4.9.4",
	"com.unity.nuget.mono-cecil": null,
};
const YAML = /\.(asset|unity|prefab|mat|controller|overrideController|playable|mixer|lighting|preset|signal|anim|shadervariants|spriteatlas|guiskin|fontsettings|mask|flare|renderTexture|cubemap|physicMaterial|terrainlayer|brush)$/i;

const metaGuid = (file) => /guid: ([0-9a-f]{32})/.exec(fs.readFileSync(file, "utf8"))?.[1];

function* walk(dir) {
	if (!fs.existsSync(dir)) return;
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) { if (!e.name.endsWith("~")) yield* walk(p); } else yield p;
	}
}

// namespace of a C# file (file-scoped or the first block namespace).
function namespaceOf(text) {
	const m = /^\s*namespace\s+([\w.]+)\s*[;{]?/m.exec(text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""));
	return m ? m[1] : "";
}

export function packageIndex(unityEditorDir) {
	const builtIn = path.join(unityEditorDir, "Data", "Resources", "PackageManager", "BuiltInPackages");
	const scripts = new Map(); // fileID of the DLL class -> package script guid (by namespace+name)
	const shaders = new Map(); // shader name -> { guid, fileID }
	const computes = new Map(); // compute shader name -> guid
	for (const pkg of Object.keys(BUILT_IN)) {
		for (const file of walk(path.join(builtIn, pkg))) {
			if (/[\\/](Tests|Samples|Documentation)[\\/]/.test(file)) continue;
			if (!fs.existsSync(file + ".meta")) continue;
			if (file.endsWith(".cs")) {
				const name = path.basename(file, ".cs");
				const id = scriptFileId(namespaceOf(fs.readFileSync(file, "utf8")), name);
				if (!scripts.has(id)) scripts.set(id, { guid: metaGuid(file + ".meta"), file });
			} else if (file.endsWith(".shader")) {
				const m = /Shader\s+"([^"]+)"/.exec(fs.readFileSync(file, "utf8"));
				if (m && !shaders.has(m[1])) shaders.set(m[1], { guid: metaGuid(file + ".meta"), file });
			} else if (file.endsWith(".compute")) {
				const name = path.basename(file, ".compute");
				if (!computes.has(name)) computes.set(name, { guid: metaGuid(file + ".meta"), file });
			}
		}
	}
	return { scripts, shaders, computes };
}

// Files inside a .unitypackage (tar.gz of <guid>/asset, <guid>/pathname, <guid>/asset.meta).
function unitypackageFiles(file) {
	const tar = zlib.gunzipSync(fs.readFileSync(file));
	const entries = new Map();
	for (let p = 0; p + 512 <= tar.length;) {
		const name = tar.toString("utf8", p, p + 100).replace(/\0.*$/s, "");
		if (!name) break;
		const prefix = tar.toString("utf8", p + 345, p + 500).replace(/\0.*$/s, "");
		const size = parseInt(tar.toString("latin1", p + 124, p + 136).replace(/\0.*$/s, "").trim() || "0", 8);
		const full = (prefix ? prefix + "/" : "") + name;
		entries.set(full.replace(/^\.\//, ""), tar.subarray(p + 512, p + 512 + size));
		p += 512 + Math.ceil(size / 512) * 512;
	}
	const out = [];
	for (const [key, data] of entries) {
		const m = /^([0-9a-f]{32})\/pathname$/.exec(key);
		if (!m) continue;
		const asset = entries.get(`${m[1]}/asset`);
		if (asset) out.push({ guid: m[1], path: data.toString("utf8").split("\n")[0].trim(), data: asset });
	}
	return out;
}

export function swapPackages(project, unityEditorDir, log = console.log) {
	const assets = path.join(project, "Assets");
	const plugins = path.join(assets, "Plugins");
	const index = packageIndex(unityEditorDir);
	let changes = 0;

	// 1. The DLLs' guids, then delete them.
	const dllGuids = new Map();
	for (const dll of REPLACED_DLLS) {
		const file = path.join(plugins, `${dll}.dll`);
		if (!fs.existsSync(file + ".meta")) continue;
		dllGuids.set(metaGuid(file + ".meta"), dll);
	}

	// 2. Placeholder shaders / compute shaders that a package has for real.
	const shaderSwap = new Map(); // dummy guid -> package guid
	const removeFiles = [];
	for (const file of walk(assets)) {
		if (file.endsWith(".shader") && fs.existsSync(file + ".meta")) {
			const m = /Shader\s+"([^"]+)"/.exec(fs.readFileSync(file, "utf8"));
			const pkg = m && index.shaders.get(m[1]);
			if (pkg && fs.readFileSync(file, "utf8").includes("DummyShaderTextExporter")) {
				shaderSwap.set(metaGuid(file + ".meta"), pkg.guid);
				removeFiles.push(file, file + ".meta");
			}
		} else if (/[\\/]ComputeShader[\\/][^\\/]+\.asset$/.test(file) && fs.existsSync(file + ".meta")) {
			const name = /m_Name: (.+)/.exec(fs.readFileSync(file, "latin1").slice(0, 4096))?.[1]?.trim();
			const pkg = name && index.computes.get(name);
			if (pkg) { shaderSwap.set(metaGuid(file + ".meta"), pkg.guid); removeFiles.push(file, file + ".meta"); }
		}
	}

	// 3. Rewrite references everywhere.
	const missing = new Map();
	for (const file of [...walk(assets), ...walk(path.join(project, "ProjectSettings"))]) {
		if (!YAML.test(file)) continue;
		changes += rewriteRefs(file, (all, fileID, guid) => {
			if (dllGuids.has(guid)) {
				const pkg = index.scripts.get(Number(fileID));
				if (!pkg) { const k = `${dllGuids.get(guid)} ${fileID}`; missing.set(k, (missing.get(k) || 0) + 1); return all; }
				return `{fileID: 11500000, guid: ${pkg.guid}, type: 3}`;
			}
			const to = shaderSwap.get(guid);
			if (to) return `{fileID: ${fileID === "4800000" ? 4800000 : 7200000}, guid: ${to}, type: 3}`;
			return all;
		});
	}
	if (missing.size) log(`packages: ${missing.size} DLL classes with no package script: ${[...missing.keys()].join(", ")}`);

	for (const f of removeFiles) fs.rmSync(f, { force: true });
	for (const dll of REPLACED_DLLS) for (const ext of [".dll", ".dll.meta"]) fs.rmSync(path.join(plugins, dll + ext), { force: true });

	// 4. TextMeshPro's shaders (in uGUI's "TMP Essential Resources" package):
	//    the real source goes where the placeholders are, so their guids stay.
	const tmpPackage = path.join(unityEditorDir, "Data", "Resources", "PackageManager", "BuiltInPackages", "com.unity.ugui", "Package Resources", "TMP Essential Resources.unitypackage");
	const tmpFiles = unitypackageFiles(tmpPackage).filter((f) => /\/Shaders\/[^/]+\.(shader|cginc|hlsl)$/.test(f.path));
	const tmpDir = path.join(assets, "MCWeb", "TMP");
	fs.mkdirSync(tmpDir, { recursive: true });
	for (const f of tmpFiles) {
		const name = f.path.split("/").pop();
		if (name.endsWith(".shader")) {
			const shaderName = /Shader\s+"([^"]+)"/.exec(f.data.toString("utf8"))?.[1];
			const dummy = [...walk(assets)].find((p) => p.endsWith(".shader") && !p.includes(`${path.sep}MCWeb${path.sep}`) && /Shader\s+"([^"]+)"/.exec(fs.readFileSync(p, "utf8"))?.[1] === shaderName);
			if (dummy) { fs.writeFileSync(dummy, f.data.toString("utf8").replace(/#include "TMPro/g, `#include "Assets/MCWeb/TMP/TMPro`)); changes++; }
		} else fs.writeFileSync(path.join(tmpDir, name), f.data);
	}

	// 5. The packages.
	const manifestFile = path.join(project, "Packages", "manifest.json");
	const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
	const tarDir = path.join(unityEditorDir, "Data", "Resources", "PackageManager", "Editor");
	for (const [name, version] of Object.entries(BUILT_IN)) manifest.dependencies[name] = version;
	for (const [name, version] of Object.entries(TARBALLS)) {
		if (!version) continue;
		const tgz = path.join(tarDir, `${name}-${version}.tgz`);
		if (!fs.existsSync(tgz)) throw new Error(`no ${tgz} (Unity 6000.3.21f1 has it)`);
		manifest.dependencies[name] = `file:${tgz.replace(/\\/g, "/")}`;
	}
	fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
	log(`packages: ${dllGuids.size} DLLs -> packages, ${shaderSwap.size} placeholder shaders -> package shaders, ${tmpFiles.length} TMP shader files`);
	return changes;
}
