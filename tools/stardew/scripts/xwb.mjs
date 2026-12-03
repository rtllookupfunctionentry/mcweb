// Writes a copy of an XACT wave bank (.xwb) without some of its waves: each one
// left out keeps its entry (format, length in samples, loop points) with no sound
// data, which the browser build plays as silence of the same length. The game's
// own wave bank reader (in FNA, from fnaxact.mjs) reads the copy.
//
// The browser build leaves the music out this way (the player asked for no music);
// songs still last as long as on PC, so anything that waits for one still works.
//
//   node xwb.mjs <Content/XACT folder> <out folder>   (music left out of both banks)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { musicOnlyWaves } from "./xact.mjs";

const ENTRY = 24;

function readAt(fd, at, length) {
	const buf = Buffer.alloc(length);
	if (fs.readSync(fd, buf, 0, length, at) !== length) throw new Error("xwb: file ends early");
	return buf;
}

// Copies the bank at src to dst without the entries whose numbers are in drop.
// Returns { entries, dropped, bytes } (bytes = the new file's size).
export function stripWaves(src, dst, drop) {
	const fd = fs.openSync(src, "r");
	try {
		const head = readAt(fd, 0, 64);
		if (head.toString("latin1", 0, 4) !== "WBND") throw new Error(`${src} is not a wave bank`);
		const version = head.readInt32LE(4);
		if (version < 42) throw new Error(`${src}: wave bank version ${version} (only XACT 3 banks are handled)`);
		// Segments after magic, version and header version: bank data, entry metadata,
		// seek tables, entry names, wave data.
		const segments = [];
		for (let i = 0; i < 5; i++) segments.push({ offset: head.readInt32LE(12 + i * 8), length: head.readInt32LE(16 + i * 8) });
		const data = segments[4];
		for (let i = 0; i < 4; i++) {
			if (segments[i].length && segments[i].offset + segments[i].length > data.offset) throw new Error(`${src}: segment ${i} after the wave data`);
		}
		const bank = readAt(fd, segments[0].offset, segments[0].length);
		const flags = bank.readInt32LE(0), count = bank.readInt32LE(4);
		const elementSize = bank.readInt32LE(72), alignment = bank.readInt32LE(80) || 1;
		if (flags & 0x20000) throw new Error(`${src}: compact wave bank (not handled)`);
		if (elementSize !== ENTRY) throw new Error(`${src}: ${elementSize}-byte entries (expected ${ENTRY})`);
		const meta = readAt(fd, segments[1].offset, count * ENTRY);

		// Kept waves in file order, packed with the bank's alignment.
		const kept = [];
		for (let i = 0; i < count; i++) {
			const e = i * ENTRY;
			if (drop.has(i)) {
				meta.writeInt32LE(0, e + 8);
				meta.writeInt32LE(0, e + 12);
			} else if (meta.readInt32LE(e + 12) > 0) {
				kept.push({ e, offset: meta.readInt32LE(e + 8), length: meta.readInt32LE(e + 12) });
			}
		}
		kept.sort((a, b) => a.offset - b.offset);
		let cursor = 0;
		for (const w of kept) {
			w.to = cursor;
			meta.writeInt32LE(cursor, w.e + 8);
			cursor = Math.ceil((cursor + w.length) / alignment) * alignment;
		}
		const dataLength = kept.length ? kept[kept.length - 1].to + kept[kept.length - 1].length : 0;

		// Everything before the wave data as it was, then the new metadata and length.
		const front = readAt(fd, 0, data.offset);
		meta.copy(front, segments[1].offset);
		front.writeInt32LE(dataLength, 16 + 4 * 8);
		const out = fs.openSync(dst, "w");
		try {
			fs.writeSync(out, front);
			const chunk = Buffer.alloc(1 << 20);
			for (const w of kept) {
				for (let done = 0; done < w.length;) {
					const n = Math.min(chunk.length, w.length - done);
					if (fs.readSync(fd, chunk, 0, n, data.offset + w.offset + done) !== n) throw new Error(`${src}: file ends early`);
					fs.writeSync(out, chunk, 0, n, data.offset + w.to + done);
					done += n;
				}
			}
			fs.ftruncateSync(out, data.offset + dataLength);
		} finally {
			fs.closeSync(out);
		}
		return { entries: count, dropped: [...drop].filter((i) => i < count).length, bytes: data.offset + dataLength };
	} finally {
		fs.closeSync(fd);
	}
}

// Both of the game's wave banks without their music, into outDir. Returns the
// files written, by name.
export function stripMusic(xactDir, outDir) {
	const music = musicOnlyWaves(fs.readFileSync(path.join(xactDir, "FarmerSounds.xgs")), fs.readFileSync(path.join(xactDir, "Sound Bank.xsb")));
	fs.mkdirSync(outDir, { recursive: true });
	const written = {};
	for (const name of fs.readdirSync(xactDir).filter((f) => f.endsWith(".xwb"))) {
		const bank = name.slice(0, -4);
		const result = stripWaves(path.join(xactDir, name), path.join(outDir, name), music[bank] || new Set());
		written[name] = result;
	}
	return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const [xactDir, outDir] = process.argv.slice(2);
	for (const [name, r] of Object.entries(stripMusic(xactDir, outDir))) {
		console.log(`${name}: ${r.dropped} of ${r.entries} waves left out, ${(r.bytes / 1048576).toFixed(1)} MB`);
	}
}
