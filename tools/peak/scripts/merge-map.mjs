// Puts maps exported from a cut map bundle (unityfs.mjs keep + rip.mjs) into
// the web project as ordinary build scenes: the original bundles carry their
// own copies of PEAK's shaders compiled for D3D11 only, so the web build
// can't load them; the scenes are built into the player instead.
// (LoadingScreenHandler skips bundle loading when there are none and loads
// the scene by name.)
//
//   node scripts/merge-map.mjs <map ExportedProject> <web ExportedProject> <Unity Editor dir> <map>[,<map>...]
//
// - The map export gets the same package swap as the base (packages.mjs,
//   dllsource.mjs), so its references point at the same scripts.
// - Shaders: a map's copy of a shader the base also has points at the base's
//   (translated) one; shaders only the maps have are copied in (and listed:
//   they need translating too).
// - Everything else goes to Assets/Maps/<original folder>/..., except the
//   scenes (Assets/8_SCENES/Generated/Level_N.unity, the path MapBaker lists).
//   Files whose guid the web project already has are the same asset: skipped.
// - The scenes go into the build settings; MCWebPeak.OfflineLogin picks the
//   day's map among them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dllToSource } from "./dllsource.mjs";
import { swapPackages } from "./packages.mjs";
import { rewriteRefs } from "./yamlrefs.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = path.join(HERE, "..", "files");
const YAML = /\.(asset|unity|prefab|mat|controller|overrideController|playable|mixer|lighting|preset|signal|anim|spriteatlas|renderTexture|cubemap|physicMaterial)$/i;
const SKIP_DIRS = new Set(["Scripts", "Plugins", "Editor", "MCWeb"]);
const metaGuid = (file) => /guid: ([0-9a-f]{32})/.exec(fs.readFileSync(file, "utf8"))?.[1];
const shaderName = (file) => /Shader\s+"([^"]+)"/.exec(fs.readFileSync(file, "utf8"))?.[1];

function* walk(dir) {
	if (!fs.existsSync(dir)) return;
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) { if (!e.name.endsWith("~")) yield* walk(p); } else yield p;
	}
}

export function mergeMap(mapProject, webProject, unityEditorDir, maps, log = console.log) {
	const mapAssets = path.join(mapProject, "Assets"), webAssets = path.join(webProject, "Assets");
	// 1. Same swaps as the base project.
	if (fs.existsSync(path.join(mapAssets, "Plugins", "Unity.RenderPipelines.Universal.Runtime.dll"))) swapPackages(mapProject, unityEditorDir, log);
	dllToSource(mapProject, "LightVolume.Runtime.dll", path.join(FILES, "Assets", "MCWeb", "LightVolume"), log);

	// 2. What the web project has.
	const webGuids = new Set();
	const webShaders = new Map();
	for (const f of walk(webAssets)) {
		if (!f.endsWith(".meta")) continue;
		const g = metaGuid(f);
		if (g) webGuids.add(g);
		const asset = f.slice(0, -5);
		if (asset.endsWith(".shader") && fs.existsSync(asset)) webShaders.set(shaderName(asset), g);
	}

	// 3. Copy, remapping the map's shader copies to the base's.
	const remap = new Map();
	const newShaders = [];
	let copied = 0, same = 0;
	const copiedYaml = [];
	for (const f of walk(mapAssets)) {
		if (f.endsWith(".meta")) continue;
		const rel = path.relative(mapAssets, f);
		const top = rel.split(path.sep)[0];
		if (SKIP_DIRS.has(top) || !fs.existsSync(f + ".meta")) continue;
		const guid = metaGuid(f + ".meta");
		if (f.endsWith(".shader")) {
			const base = webShaders.get(shaderName(f));
			if (base) { remap.set(guid, base); continue; }
			newShaders.push(`${shaderName(f)} (${rel})`);
		}
		if (webGuids.has(guid)) { same++; continue; }
		const to = top === "8_SCENES" ? path.join(webAssets, rel) : path.join(webAssets, "Maps", rel);
		fs.mkdirSync(path.dirname(to), { recursive: true });
		fs.copyFileSync(f, to);
		fs.copyFileSync(f + ".meta", to + ".meta");
		if (YAML.test(to)) copiedYaml.push(to);
		copied++;
	}
	let refs = 0;
	for (const f of copiedYaml) refs += rewriteRefs(f, (all, fileID, guid, type) => (remap.has(guid) ? `{fileID: ${fileID}, guid: ${remap.get(guid)}, type: ${type}}` : all));

	// 4. Build settings. (MapBaker keeps all 208 maps; on the web the day's map
	//    is one of the build's maps: MCWebPeak.OfflineLogin.)
	const scenes = maps.map((m) => `Assets/8_SCENES/Generated/Level_${m}.unity`);
	const settingsFile = path.join(webProject, "ProjectSettings", "EditorBuildSettings.asset");
	let settings = fs.readFileSync(settingsFile, "utf8").replace(/\r\n/g, "\n");
	for (const scene of scenes) {
		if (settings.includes(`path: ${scene}\n`)) continue;
		const guid = metaGuid(path.join(webProject, scene + ".meta"));
		settings = settings.replace(/(\n  m_Scenes:\n(?:  - enabled: \d\n    path: .*\n    guid: \w+\n)*)/, `$1  - enabled: 1\n    path: ${scene}\n    guid: ${guid}\n`);
	}
	fs.writeFileSync(settingsFile, settings);

	log(`merge-map: maps ${maps.join(",")}: ${copied} files copied, ${same} already there, ${remap.size} shader copies -> base shaders (${refs} refs), ${newShaders.length} map-only shaders${newShaders.length ? ": " + newShaders.join(", ") : ""}`);
	return { copied, same, newShaders };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [map, web, unity, list] = process.argv.slice(2);
	if (!list) { console.error("usage: node merge-map.mjs <map ExportedProject> <web ExportedProject> <Unity Editor dir> <map>[,<map>...]"); process.exit(2); }
	mergeMap(map, web, unity, list.split(","));
}
