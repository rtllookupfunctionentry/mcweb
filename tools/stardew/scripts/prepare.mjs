// Rebuilds port/ from the untouched decompile in work/: copy, mechanical decompiler
// fixes, lost local functions, then the browser edits. Never edit port/ by hand.
// Also copies the game's own XACT sound classes into FNA (fnaxact.mjs).
// Usage: node prepare.mjs [home] [out-dir-name]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fixTree } from "./fixdecomp.mjs";
import { restoreLocalFunctions } from "./localfuncs.mjs";
import { apply } from "./webpatch.mjs";
import { importXact } from "./fnaxact.mjs";

const home = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const out = path.join(home, process.argv[3] || "port");

// The decompiled projects: the game and the three libraries it ships that are
// built against MonoGame (and so must be rebuilt against FNA).
export const PROJECTS = ["StardewValley", "StardewValley.GameData", "xTile", "BmFont"];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const name of PROJECTS) {
	fs.cpSync(path.join(home, "work", name), path.join(out, name), { recursive: true });
	// ILSpy's project files; web/ has the browser build's own.
	for (const file of fs.readdirSync(path.join(out, name))) {
		if (file.endsWith(".csproj")) fs.rmSync(path.join(out, name, file));
	}
}
const fixed = fixTree([out]);
console.log(`fixdecomp: ${fixed.spots} spots in ${fixed.files} files`);
console.log(`localfuncs: ${restoreLocalFunctions(out, path.join(home, "work", "csharp6"))} restored`);
const patched = apply(out);
console.log(`webpatch: ${patched.edits} edits from ${patched.rules} rules`);
const xact = importXact(home);
console.log(`fnaxact: ${xact.files} files, ${xact.edits} edits`);
