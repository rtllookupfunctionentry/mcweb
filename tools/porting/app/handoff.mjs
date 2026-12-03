import fs from "node:fs";
import path from "node:path";
import { gameFileBuild, isId } from "../lib/util.mjs";

const routes = {
  "unity-il2cpp": "Inspect the Unity player binary and metadata to confirm the engine version and document which project files and assets are available. Use AssetRipper for an authorized export where practical. For an authorized source port, request the Unity project or licensed source before implementing missing gameplay. Check Unity Hub for a compatible editor with WebGL Build Support. Use the IL2CPP examples in the guide to understand packaging and browser constraints.",
  unity: "Use the existing Unity builder in tools/porting/lib/engines/unity.mjs. Verify the editor and WebGL Build Support, then run tools, export, patch, build and pack. Review port-todo.txt in the build workspace. Fix compiler errors in the exported project and resume with --from build. Check shaders, input, save paths and unsupported native plugins.",
  dotnet: "Read tools/terraria/README.md and tools/stardew/README.md. Identify the runtime and native dependencies, then plan a browser-compatible FNA/SDL and .NET WebAssembly build. Validate startup and save paths before packaging.",
  gamemaker: "Inspect data.win and identify the GameMaker version and whether the build contains VM bytecode. Check the availability of authorized project source and compatible web export tooling. For YYC or missing source, document what is needed before attempting the port.",
};

export function makeHandoff(det, { root, name, home, downloads }) {
  if (!["semi", "manual", "rebuild"].includes(det.verdict) && det.engine !== "unity-il2cpp") return null;
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^\d+/, "").slice(0, 24);
  const id = isId(slug) ? slug : "<gameid>";
  const at = (...parts) => path.join(root, ...parts);
  const files = [det.main, det.exe, det.pck, det.dataDir, ...(
    det.engine === "unity-il2cpp" ? [
      path.join(det.dir, "GameAssembly.dll"),
      det.dataDir && path.join(det.dataDir, "il2cpp_data", "Metadata", "global-metadata.dat"),
    ] : []
  )].filter(file => file && fs.existsSync(file));
  let build = "Check the existing patch notes to determine the build number.";
  try { build = `The local patch notes currently select build ${gameFileBuild(id)} for this ID.`; } catch {}
  return [
    `Help me plan and implement an authorized browser port of ${name} for MC-Web. Work in my local project.`,
    "",
    "Local paths and detection",
    `- Project root: ${root}`,
    `- Game installation: ${det.dir}`,
    `- Engine: ${det.label}; route: ${det.route || "undetermined"}; verdict: ${det.verdict}.`,
    ...[...new Set(files)].map(file => "- Found: " + file),
    ...(det.evidence || []).filter(Boolean).map(item => "- Detection evidence: " + item),
    "",
    "Project instructions",
    `- Read ${at("docs", "PORTING-GUIDE.md")} and ${at("tools", "porting", "README.md")} first.`,
    `- Inspect ${at("tools", "porting", "port.mjs")} and reuse its detection, build and game-file helpers where applicable.`,
    `- Suggested game ID: ${id}. Check for collisions before making changes. Inspect ${at("tools", id)} and ${at("web", "games", id)} for existing work.`,
    `- Work directory: ${path.join(home, id)}. Game files go to ${downloads}. ${build}`,
    "",
    "Engine plan",
    routes[det.route] || "Use the matching engine section in the guide and verify the available source and web runtime. Prove that the engine can load one authorized local sample before building the full package.",
    "Treat the detector output as hints. Confirm the version, dependencies, source availability and licensing before choosing a route. If necessary inputs are missing, identify them and finish the independent setup work.",
    "",
    "Deliverables and verification",
    "- Deliver a repeatable local builder, an MC-Web game page and install flow, and a short handoff with build commands and outstanding issues. Follow the existing game-file format and keep saves separated by account.",
    "- Use only authorized source and assets. Keep installed originals read-only and game content local. Do not upload, publish, sync live data, or change unrelated games.",
    "- Test the local install flow, startup, playable input, save and reload, and basic performance on a Chromebook-class browser. Mute test audio, stop local servers afterward, and report what actually passed.",
  ].join("\n");
}
