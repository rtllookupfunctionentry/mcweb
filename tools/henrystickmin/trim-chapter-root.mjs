const SHAPES = new Set([2, 22, 32, 83]);

function tags(body, from, end, visit) {
	for (let at = from; at < end;) {
		const start = at;
		const header = body.readUInt16LE(at);
		at += 2;
		let size = header & 63;
		if (size === 63) { size = body.readUInt32LE(at); at += 4; }
		if (at + size > end) throw Error("Truncated Henry SWF tag");
		visit(header >> 6, at, size, start);
		at += size;
	}
}

const startOfTags = (body) => Math.ceil((5 + 4 * (body[0] >> 3)) / 8) + 4;

function abcStrings(abc, add) {
	let at = 4;
	const read = () => {
		let value = 0;
		for (let shift = 0; shift < 35 && at < abc.length; shift += 7) {
			const byte = abc[at++];
			value |= (byte & 127) << shift;
			if (!(byte & 128)) return value >>> 0;
		}
		throw Error("Invalid Henry ABC constant");
	};
	for (let pool = 0; pool < 2; pool++) {
		const count = read();
		for (let i = 1; i < count; i++) read();
	}
	const doubles = read();
	at += 8 * Math.max(0, doubles - 1);
	const count = read();
	for (let i = 1; i < count; i++) {
		const len = read();
		if (at + len > abc.length) throw Error("Truncated Henry ABC string");
		add(abc.toString("utf8", at, at + len));
		at += len;
	}
}

function codeReferences(body, reference, filter = () => true) {
	tags(body, startOfTags(body), body.length, (kind, at, size) => {
		if (kind !== 82) return;
		const nameEnd = body.indexOf(0, at + 4);
		if (nameEnd < 0 || nameEnd >= at + size) throw Error("Invalid Henry ABC name");
		if (filter(body.toString("utf8", at + 4, nameEnd))) {
			abcStrings(body.subarray(nameEnd + 1, at + size), (name) => {
				reference.add(name);
				reference.add(name.split(".").at(-1));
			});
		}
	});
}

// Completing the Mission loads two external movies. Its copy of the root
// still provides shared classes, but its early-chapter art is never played.
// Preserve the shared and referenced sprites, then release unused geometry.
export function trimChapterRoot(body, episodes) {
	const first = startOfTags(body);
	const refs = new Set();
	for (const episode of episodes) codeReferences(episode, refs);
	codeReferences(body, refs, (name) => /^com\/innersloth\/henry\/(?:MainScene|AchMain|Bios\/)/.test(name));
	const shapes = new Set();
	const sprites = new Map();
	const symbols = new Map();
	const roots = new Set();

	tags(body, first, body.length, (kind, at, size) => {
		if (SHAPES.has(kind)) shapes.add(body.readUInt16LE(at));
		if (kind === 39) {
			const links = [];
			sprites.set(body.readUInt16LE(at), links);
			tags(body, at + 4, at + size, (tag, pos, len) => {
				if ((tag !== 26 && tag !== 70) || !(body[pos] & 2)) return;
				let id = pos + (tag === 26 ? 3 : 4);
				if (tag === 70 && (body[pos + 1] & (8 | 16))) {
					const end = body.indexOf(0, id);
					if (end < id) throw Error("Invalid Henry placement name");
					id = end + 1;
				}
				if (id + 2 > pos + len) throw Error("Truncated Henry placement");
				links.push(body.readUInt16LE(id));
			});
		}
		if (kind === 76 || kind === 56) {
			const count = body.readUInt16LE(at);
			let pos = at + 2;
			for (let i = 0; i < count; i++) {
				const id = body.readUInt16LE(pos);
				const end = body.indexOf(0, pos + 2);
				if (end < pos + 2 || end >= at + size) throw Error("Invalid Henry symbol name");
				const name = body.toString("utf8", pos + 2, end);
				symbols.set(id, name);
				pos = end + 1;
			}
		}
		// Preserve all possible character references in button records.
		if (kind === 34) {
			for (let pos = at; pos + 1 < at + size; pos++) roots.add(body.readUInt16LE(pos));
		}
	});

	for (const [id, name] of symbols) {
		const shared = /^(MainMenu|Titlescreen|AchievementScreen|bioscreen|com\.|song_|sound_|mcweb)/i.test(name);
		if (shared || shapes.has(id) || refs.has(name) || refs.has(name.split(".").at(-1))) roots.add(id);
	}
	// A Set iterator also visits any newly discovered dependencies.
	for (const id of roots) for (const next of sprites.get(id) || []) roots.add(next);

	const chunks = [body.subarray(0, first)];
	tags(body, first, body.length, (kind, at, size, start) => {
		if ((kind === 39 || SHAPES.has(kind)) && !roots.has(body.readUInt16LE(at))) {
			if (kind === 39 && symbols.has(body.readUInt16LE(at))) {
				// Keep a one-frame symbol for ABC linkage. This instance never runs
				// the removed early-chapter timelines.
				const stub = Buffer.alloc(10);
				stub.writeUInt16LE((39 << 6) | 8);
				stub.writeUInt16LE(body.readUInt16LE(at), 2);
				stub.writeUInt16LE(1, 4);
				stub.writeUInt16LE(64, 6);
				chunks.push(stub);
			}
			return;
		}
		chunks.push(body.subarray(start, at + size));
	});
	return Buffer.concat(chunks);
}
