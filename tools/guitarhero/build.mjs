// Packs the YARG game file from the YARG web port in ../yarg-web (outside this repo),
// after its Unity build. How to build it, and what differs: ../yarg-web/HANDOVER.md.
//   node tools/guitarhero/build.mjs [build number]
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const pack = fileURLToPath(new URL("../../../yarg-web/tools/pack.mjs", import.meta.url));
const r = spawnSync(process.execPath, [pack, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
