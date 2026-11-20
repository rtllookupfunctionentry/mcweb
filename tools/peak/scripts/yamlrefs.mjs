// Rewrites asset references ({fileID: N, guid: G, type: T}) in Unity YAML
// files, line by line, so files of any size work (a PEAK map scene is over
// 500 MB: too big for one JS string).
import fs from "node:fs";

export const REF = /\{fileID: (-?\d+), guid: ([0-9a-f]{32}), type: (\d)\}/g;

// replace(all, fileID, guid, type) returns the new text (or `all`).
// Returns how many references changed; the file is only written if any did.
export function rewriteRefs(file, replace, { quickCheck } = {}) {
	const size = fs.statSync(file).size;
	if (size < 256e6) {
		const text = fs.readFileSync(file, "latin1");
		if (!text.startsWith("%YAML")) return 0;
		if (quickCheck && !quickCheck(text)) return 0;
		let n = 0;
		const out = text.replace(REF, (...m) => { const r = replace(...m.slice(0, 4)); if (r !== m[0]) n++; return r; });
		if (n) fs.writeFileSync(file, out, "latin1");
		return n;
	}
	// Big file: stream 16 MB chunks, cut at the last newline.
	const fd = fs.openSync(file, "r");
	const head = Buffer.alloc(5);
	fs.readSync(fd, head, 0, 5, 0);
	if (head.toString("latin1") !== "%YAML") { fs.closeSync(fd); return 0; }
	const tmp = file + ".mcweb-tmp";
	const out = fs.openSync(tmp, "w");
	const chunk = Buffer.alloc(16 << 20);
	let carry = "", n = 0, pos = 0;
	for (;;) {
		const got = fs.readSync(fd, chunk, 0, chunk.length, pos);
		pos += got;
		let text = carry + chunk.toString("latin1", 0, got);
		if (got) {
			const cut = text.lastIndexOf("\n") + 1;
			carry = text.slice(cut);
			text = text.slice(0, cut);
		} else carry = "";
		fs.writeSync(out, Buffer.from(text.replace(REF, (...m) => { const r = replace(...m.slice(0, 4)); if (r !== m[0]) n++; return r; }), "latin1"));
		if (!got) break;
	}
	fs.closeSync(fd);
	fs.closeSync(out);
	if (n) fs.renameSync(tmp, file); else fs.rmSync(tmp);
	return n;
}
