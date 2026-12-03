// Edits to the .NET publish output that the threaded FNA build needs (the same two
// edits the MIT fna-wasm-threads template makes with sed). Fails if a pattern
// is missing, so a runtime update can't silently skip them.
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
// Publishing into the same folder leaves earlier builds' fingerprinted files
// beside the new ones: only the files dotnet.js names belong to this build.
const boot = fs.readFileSync(path.join(dir, "dotnet.js"), "utf8");
// (Names may have spaces: Stardew Valley's game assembly is "Stardew Valley".)
const listed = new Set([...boot.matchAll(/"([\w .-]+\.(?:js|mjs|wasm|dat|json|pdb))"/g)].map((m) => m[1]));
// Never empty a folder on a pattern that found nothing (a changed dotnet.js format).
if (![...listed].some((n) => n.startsWith("dotnet.native.") && n.endsWith(".wasm"))) throw new Error("dotnet.js lists no dotnet.native wasm; not pruning");
let removed = 0;
for (const name of fs.readdirSync(dir)) {
	if (name === "dotnet.js" || listed.has(name) || !fs.statSync(path.join(dir, name)).isFile()) continue;
	fs.rmSync(path.join(dir, name));
	removed++;
}
if (removed) console.log(`postpublish: removed ${removed} files of earlier builds`);
const pick = (prefix) => {
	const name = [...listed].find((n) => n.startsWith(prefix) && n.endsWith(".js"));
	if (!name || !fs.existsSync(path.join(dir, name))) throw new Error(`dotnet.js names no ${prefix}*.js in ${dir}`);
	return path.join(dir, name);
};
function edit(file, from, to) {
	const src = fs.readFileSync(file, "utf8");
	if (src.includes(to)) return;
	if (!src.includes(from)) throw new Error(`pattern not found in ${path.basename(file)}: ${from}`);
	fs.writeFileSync(file, src.replace(from, to));
}
// Mono's startup creates /usr/share in a way WASMFS rejects.
edit(pick("dotnet.runtime."), 'FS_createPath("/","usr/share",!0,!0)', 'FS_createPath("/usr","share",!0,!0)');
// Hand the page's .canvas to the deputy thread (where the game runs) as an OffscreenCanvas.
edit(pick("dotnet.native."), "var offscreenCanvases={};",
	'var offscreenCanvases={};if(globalThis.window&&!window.TRANSFERRED_CANVAS){transferredCanvasNames=[".canvas"];window.TRANSFERRED_CANVAS=true;}');
console.log("postpublish: ok");
