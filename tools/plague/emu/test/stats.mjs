// What a vectors file (from native/Program.cs) exercises: per function, how
// often the call changed the game data, how many fields it changed and how
// many callbacks it made.
//   node stats.mjs <vectors.bin> [--corrupt <out.bin>]  (--corrupt flips one result byte, to check the replay notices)
import fs from "node:fs";

const [file, flag, out] = process.argv.slice(2);
const b = fs.readFileSync(file);
let at = 0;
const u8 = () => b[at++], u16 = () => ((at += 2), b.readUInt16LE(at - 2)), u32 = () => ((at += 4), b.readUInt32LE(at - 4));
const u64 = () => ((at += 8), b.readBigUInt64LE(at - 8));
const str = () => {
	let n = 0, s = 0, c;
	do { c = u8(); n |= (c & 0x7f) << s; s += 7; } while (c & 0x80);
	at += n;
	return b.toString("utf8", at - n, at);
};
if (b.toString("ascii", 0, 4) !== "PLGT") throw new Error("not a vectors file");
at = 8;
const fns = Array.from({ length: u32() }, () => ({ name: str(), sig: str(), calls: 0, changed: 0, fields: 0, cbs: 0, rets: new Set() }));
const nbuf = u32(), bufs = [];
for (let i = 0; i < nbuf; i++) {
	const size = u32(), fields = Array.from({ length: u32() }, () => ({ name: str(), off: u32(), size: u32() }));
	bufs.push({ size, fields });
}
let cur = null, corruptAt = -1;
for (;;) {
	const tag = u8();
	if (!tag) break;
	if (tag === 1) { cur = bufs.map((x) => { at += x.size; return b.subarray(at - x.size, at); }); continue; }
	if (tag === 3) {
		const f = fns[u16()];
		f.crashed = (f.crashed || 0) + 1;
		cur = bufs.map((x) => { at += x.size; return b.subarray(at - x.size, at); });
		continue;
	}
	const f = fns[u16()];
	const na = u8();
	at += na * 9 + 8;
	f.rets.add(u64());
	const nl = u32();
	at += nl * 25;
	f.calls++;
	f.cbs += nl;
	let changed = 0;
	const next = bufs.map((x, i) => {
		const now = b.subarray(at, at + x.size);
		for (const fl of x.fields) if (Buffer.compare(now.subarray(fl.off, fl.off + fl.size), cur[i].subarray(fl.off, fl.off + fl.size))) changed++;
		if (corruptAt < 0 && flag === "--corrupt" && changed) corruptAt = at + x.fields.find((fl) => Buffer.compare(now.subarray(fl.off, fl.off + fl.size), cur[i].subarray(fl.off, fl.off + fl.size)))?.off;
		at += x.size;
		return now;
	});
	cur = next;
	if (changed) f.changed++;
	f.fields += changed;
}
for (const f of fns) console.log(`${f.name.padEnd(36)} ${String(f.calls).padStart(5)} calls  ${String(f.changed).padStart(5)} changed data  ${(f.fields / (f.calls || 1)).toFixed(1).padStart(6)} fields/call  ${(f.cbs / (f.calls || 1)).toFixed(1).padStart(6)} callbacks/call  ${f.rets.size} distinct returns`);
if (flag === "--corrupt") {
	const c = Buffer.from(b);
	c[corruptAt] ^= 1;
	fs.writeFileSync(out, c);
	console.log(`flipped one bit at byte ${corruptAt} -> ${out}`);
}
