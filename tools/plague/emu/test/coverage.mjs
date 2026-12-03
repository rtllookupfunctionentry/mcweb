// Which of the DLL's instructions the replay ran: reads the coverage map from
// a -DEMU_COVERAGE replay and an llvm-objdump disassembly of the DLL.
//   node coverage.mjs <map.bin> <dll.asm> [lo rva] [hi rva]   (default: the game code, 0x1000-0xe200)
import fs from "node:fs";

const [mapFile, asmFile, lo = "0x1000", hi = "0xe200"] = process.argv.slice(2);
const map = fs.readFileSync(mapFile), base = 0x180000000;
const lines = fs.readFileSync(asmFile, "utf8").split("\n");
let total = 0, ran = 0;
const missed = [];
for (const l of lines) {
	const m = l.match(/^\s*([0-9a-f]+):\s+(\S+)(.*)$/);
	if (!m) continue;
	const rva = parseInt(m[1], 16) - base;
	if (rva < Number(lo) || rva >= Number(hi) || m[2] === "int3" || m[2] === "nop") continue;
	total++;
	if (map[rva]) ran++;
	else missed.push(rva);
}
// Untested stretches, longest first.
const runs = [];
for (let i = 0; i < missed.length; ) {
	let j = i;
	while (j + 1 < missed.length && missed[j + 1] - missed[j] < 16) j++;
	runs.push({ from: missed[i], to: missed[j], n: j - i + 1 });
	i = j + 1;
}
runs.sort((a, b) => b.n - a.n);
console.log(`${ran} of ${total} instructions ran (${((100 * ran) / total).toFixed(1)}%)`);
for (const r of runs.slice(0, 25)) console.log(`  ${r.n} not run at ${r.from.toString(16)}-${r.to.toString(16)}`);
