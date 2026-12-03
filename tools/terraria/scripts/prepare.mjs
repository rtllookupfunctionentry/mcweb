// Rebuilds port/ from the untouched decompile in work/: copy, mechanical decompiler
// fixes, then the browser edits. Never edit port/ by hand.
// Usage: node prepare.mjs [home] [out-dir-name]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fixTree } from "./fixdecomp.mjs";
import { apply } from "./webpatch.mjs";

const home = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const out = path.join(home, process.argv[3] || "port");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const name of ["Terraria", "ReLogic"]) {
	fs.cpSync(path.join(home, "work", name), path.join(out, name), { recursive: true });
	// ILSpy's project files; web/ has the browser build's own.
	for (const file of fs.readdirSync(path.join(out, name))) {
		if (file.endsWith(".csproj")) fs.rmSync(path.join(out, name, file));
	}
}
const fixed = fixTree([out]);
console.log(`fixdecomp: ${fixed.spots} spots in ${fixed.files} files`);
const patched = apply(out);
console.log(`webpatch: ${patched.edits} edits from ${patched.rules} rules`);
