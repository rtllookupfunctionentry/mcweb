// Packs the sign-in relay for a Windows computer into dist/brickhall-relay.zip:
// tools/roblox-home-exit.mjs, what it imports, and tools/roblox-relay-windows/ (start.bat,
// add-to-startup.bat, README.txt). No secrets: start.bat asks for the key on first run.
//
//   node tools/pack-roblox-relay.mjs
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const out = join(dist, "brickhall-relay");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "tools"), { recursive: true });
mkdirSync(join(out, "server"), { recursive: true });
cpSync(join(root, "tools/roblox-relay-windows"), out, { recursive: true });
cpSync(join(root, "tools/roblox-home-exit.mjs"), join(out, "tools/roblox-home-exit.mjs"));
for (const f of ["wisp.js", "roblox-pass-key.js"]) cpSync(join(root, "server", f), join(out, "server", f));
writeFileSync(join(out, "package.json"), JSON.stringify({ type: "module", private: true }, null, 2) + "\n");
rmSync(join(dist, "brickhall-relay.zip"), { force: true });
execFileSync("zip", ["-qr", "brickhall-relay.zip", "brickhall-relay"], { cwd: dist });
console.log("dist/brickhall-relay.zip");
