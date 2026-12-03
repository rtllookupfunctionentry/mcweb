// Builds the Bad Piggies game file from the prepared Unity project.
//   node tools/badpiggies/build.mjs [--project DIR] [--out FILE] [--pack-only] [--trial]
// The project (default ..\badpiggies-web\project) is BP-Innovation's recovered 2.3.6 project with
// the browser changes in place: see badpiggies-web\HANDOVER.md. This is not the AssetRipper route
// of tools/porting. --trial builds with whatever settings the project has and makes no game file.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DOWNLOADS, ROOT, exists, fail, say, writeGameFile } from "../porting/lib/util.mjs";
import { FILES, unityEditors } from "../porting/lib/engines/unity.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const project = path.resolve(opt("--project", path.join(ROOT, "..", "badpiggies-web", "project")));
const trial = args.includes("--trial");
const out = path.join(project, "..", trial ? "build-trial" : "build-web");
const notes = JSON.parse(fs.readFileSync(path.join(ROOT, "patch-notes.json"), "utf8")).games.badpiggies;
const number = notes.find((n) => n.newGameFile !== false).build;

// Unity's default settings have the wrong physics and no scene list: never ship them.
const scenes = path.join(project, "ProjectSettings", "EditorBuildSettings.asset");
if (!trial && !(exists(scenes) && /path: Assets\/.+\.unity/.test(fs.readFileSync(scenes, "utf8")))) {
	fail("the project has no build scene list, so the game's own settings aren't in it yet (HANDOVER.md). Use --trial to only test the build.");
}

if (!args.includes("--pack-only")) {
	const own = "C:/Program Files/Unity 2021.3.45f1/Editor/Unity.exe";
	const unity = unityEditors().find((e) => e.version === "2021.3.45f1") || (exists(own) ? { version: "2021.3.45f1", exe: own } : null);
	if (!unity) fail("Unity 2021.3.45f1 with WebGL Build Support isn't installed");
	fs.rmSync(out, { recursive: true, force: true });
	const log = path.join(project, "..", "logs", trial ? "build-trial.log" : "build.log");
	say(`build: Unity ${unity.version}. Log: ${log}`);
	const r = spawnSync(unity.exe, ["-batchmode", "-quit", "-projectPath", project, "-buildTarget", "WebGL", "-executeMethod", "MCWebBuild.Build",
		"-mcwebOut", out, "-mcwebName", "Bad Piggies", "-mcwebCompany", "Rovio", "-mcwebMaxTexture", "2048", "-logFile", log], { stdio: "ignore", windowsHide: true });
	if (r.status !== 0) fail(`Unity stopped with code ${r.status}; see ${log}`);
}

const folder = path.join(out, "Build");
const endings = [".loader.js", ".framework.js", ".wasm", ".data"];
const entries = endings.map((ending, i) => {
	const found = fs.readdirSync(folder).filter((n) => n.endsWith(ending));
	if (found.length !== 1) fail(`${folder} should have one *${ending} (found ${found.length})`);
	return { path: FILES[i], file: path.join(folder, found[0]) };
});
if (trial) {
	for (const e of entries) say(`${e.path}: ${(fs.statSync(e.file).size / 1048576).toFixed(1)} MB`);
	say("trial build only: no game file made");
} else {
	const file = path.resolve(opt("--out", path.join(DOWNLOADS, `BadPiggies_${number}.bpgame`)));
	const { size } = await writeGameFile({ out: file, magic: "BADPIGS1", game: "badpiggies", build: number, version: "2.3.6", entries });
	say(`done: ${file} (${(size / 1048576).toFixed(0)} MB)`);
}
