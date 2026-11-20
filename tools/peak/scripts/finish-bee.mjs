// Finishes a Unity WebGL build whose editor stopped early (on a 16 GB PC Unity
// can run out of memory while the linker works, with a map in the build). By
// then Unity has written the player data and Bee's build graph
// (Library/Bee/Player*.dag.json); this runs what is left without the editor:
// Bee itself (the link, if it didn't finish), then the steps Bee leaves for
// the editor to finish (JS merge, loader, copies into the output folder).
//
//   node scripts/finish-bee.mjs <Unity project> <Unity Editor dir>
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// since: when this build started (ms); link outputs older than that are the last build's.
export function finishFromBee(project, unityEditorDir, log = console.log, since = 0) {
	const bee = path.join(project, "Library", "Bee");
	const dags = fs.readdirSync(bee).filter((n) => /^Player.*\.dag\.json$/.test(n)).map((n) => path.join(bee, n));
	if (!dags.length) throw new Error("finish-bee: no Library/Bee/Player*.dag.json (Unity stopped before the player build)");
	const dagJson = dags.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
	const dag = JSON.parse(fs.readFileSync(dagJson, "utf8"));
	const node = (re) => dag.Nodes.find((n) => re.test(n.Annotation));
	const inProject = (p) => path.resolve(project, p);

	// Unity's own Bee (and its wasm-opt) keeps running after the editor is stopped:
	// wait for it, or the old link output would be packed.
	const busy = () => { try { return /bee_backend|wasm-opt|wasm-ld|il2cpp/i.test(execSync("tasklist /FO CSV /NH", { encoding: "utf8" })); } catch { return false; } };
	if (busy()) {
		log("finish-bee: waiting for Unity's build tools to finish…");
		while (busy()) execSync("ping -n 6 127.0.0.1 >NUL", { shell: "cmd.exe", windowsHide: true });
	}
	// Link outputs from before this build (or this graph) are the last build's.
	const fresh = (o) => fs.existsSync(inProject(o)) && fs.statSync(inProject(o)).mtimeMs >= Math.max(since, fs.statSync(dagJson).mtimeMs);

	// 1. The link (Bee keeps asking for "an additional run" without the editor; a few runs are enough).
	const link = node(/^Link_WebGL_wasm /);
	if (link && !link.Outputs.every(fresh)) {
		const backend = path.join(unityEditorDir, "Data", "Tools", "BuildPipeline", "bee_backend.exe");
		for (let i = 0; i < 3 && !link.Outputs.every(fresh); i++) {
			log(`finish-bee: Bee run ${i + 1} (the link)…`);
			try { execFileSync(backend, ["-k", `--dagfile=${dagJson.replace(/\.json$/, "")}`, "Player"], { cwd: project, stdio: "ignore", windowsHide: true }); } catch { /* "requires additional run" exits non-zero */ }
		}
		if (!link.Outputs.every(fresh)) throw new Error("finish-bee: the link didn't finish");
	}

	// 2. The steps after the link, as the graph has them.
	for (const re of [/^Merging JavaScript Code /, /^PreprocessJS .*loader\.js$/]) {
		const n = node(re);
		if (!n) continue;
		log(`finish-bee: ${n.Annotation}`);
		execSync(n.Action, { cwd: project, stdio: "ignore", windowsHide: true, shell: "cmd.exe" });
	}
	const data = node(/^Assemble WebGL Data /);
	if (data && !data.Outputs.every((o) => fs.existsSync(inProject(o)))) throw new Error("finish-bee: no assembled player data (Unity stopped before writing it)");

	// 3. Copies into the output folder (Build/*, StreamingAssets/*).
	let copied = 0;
	for (const n of dag.Nodes) {
		if (!n.Annotation.startsWith("CopyFiles ") || n.Inputs.length !== 1 || n.Outputs.length !== 1) continue;
		const to = n.Outputs[0];
		if (!path.isAbsolute(to) || /[\\/]Temp[\\/]/.test(to)) continue;
		const from = inProject(n.Inputs[0]);
		if (!fs.existsSync(from)) continue;
		fs.mkdirSync(path.dirname(to), { recursive: true });
		fs.copyFileSync(from, to);
		copied++;
	}
	log(`finish-bee: ${copied} files copied to the output folder`);
	return copied;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [project, unity] = process.argv.slice(2);
	if (!unity) { console.error("usage: node finish-bee.mjs <Unity project> <Unity Editor dir>"); process.exit(2); }
	finishFromBee(path.resolve(project), unity);
}
