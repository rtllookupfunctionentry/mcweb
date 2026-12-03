import { createHash } from "node:crypto";

// This collection repeats thousands of byte-identical vector definitions. Ruffle
// allocates a separate mesh for each one. Share those definitions within each SWF.
const SHAPES = new Set([2, 22, 32, 83]);
// Restrict rewriting to the tag types in the supported collection. In particular,
// any additional tag that can refer to a character needs to be accounted for.
const TOP_TAGS = new Set([0, 1, 2, 6, 8, 9, 11, 14, 20, 21, 22, 32, 33, 34, 35, 36, 37, 39, 41, 43, 46, 56, 63, 64, 65, 69, 73, 74, 75, 76, 77, 82, 83, 84, 88]);
const SPRITE_TAGS = new Set([0, 1, 15, 18, 19, 26, 28, 43, 45, 70]);

function scanTags(body, from, end, allowed, visit) {
	for (let at = from; at < end;) {
		const start = at;
		const header = body.readUInt16LE(at);
		const tag = header >> 6;
		at += 2;
		let size = header & 63;
		if (size === 63) {
			size = body.readUInt32LE(at);
			at += 4;
		}
		if (at + size > end || !allowed.has(tag)) throw Error("Unsupported Henry Stickmin SWF tag " + tag);
		visit(tag, at, size, start);
		at += size;
	}
}

export function compactShapes(body) {
	const first = Math.ceil((5 + 4 * (body[0] >> 3)) / 8) + 4;
	const canonical = new Map();
	const duplicates = [];
	const protectedIds = new Set();

	scanTags(body, first, body.length, TOP_TAGS, (tag, at, size, start) => {
		if (SHAPES.has(tag)) {
			const id = body.readUInt16LE(at);
			const signature = tag + ":" + createHash("sha256").update(body.subarray(at + 2, at + size)).digest("hex");
			const target = canonical.get(signature);
			if (target === undefined) canonical.set(signature, id);
			else duplicates.push({ id, target, start, end: at + size });
		} else if (tag === 34 || tag === 56 || tag === 76) {
			// Keep IDs that may appear in button records or be linked by name.
			for (let pos = at; pos + 1 < at + size; pos++) protectedIds.add(body.readUInt16LE(pos));
		}
	});

	const removed = duplicates.filter(({ id }) => !protectedIds.has(id));
	const aliases = new Map(removed.map(({ id, target }) => [id, target]));
	scanTags(body, first, body.length, TOP_TAGS, (tag, at, size) => {
		if (tag !== 39) return;
		scanTags(body, at + 4, at + size, SPRITE_TAGS, (kind, pos, length) => {
			if ((kind !== 26 && kind !== 70) || !(body[pos] & 2)) return;
			// PlaceObject3 may put a class name before the character ID.
			let idOffset = pos + 3;
			if (kind === 70) {
				idOffset = pos + 4;
				if (body[pos + 1] & (8 | 16)) {
					const endOfClass = body.indexOf(0, idOffset);
					if (endOfClass < idOffset) throw Error("Unterminated Henry Stickmin placement class");
					idOffset = endOfClass + 1;
				}
			}
			if (idOffset + 2 > pos + length) throw Error("Incomplete Henry Stickmin placement");
			const replacement = aliases.get(body.readUInt16LE(idOffset));
			if (replacement !== undefined) body.writeUInt16LE(replacement, idOffset);
		});
	});

	const chunks = [];
	let start = 0;
	for (const drop of removed) {
		chunks.push(body.subarray(start, drop.start));
		start = drop.end;
	}
	chunks.push(body.subarray(start));
	return { body: Buffer.concat(chunks), removed: removed.length };
}
