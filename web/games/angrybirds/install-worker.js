// Unpacks one Angry Birds Collection game's file into this browser's Cache Storage,
// where that game's sw.js (sw-core.js) serves it to the game frame. Format
// (tools/angrybirds/build.mjs writes it), gzip-compressed as a whole:
//   "ANGRYBD1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game, title, id, version, build, lib, entries: [{ path, bytes }] }
// The entries are the game's own native library (lib/<name>.so, first) and its own files
// (assets/..., and files/... for Go!'s downloaded content).
//
// What goes in the cache, under /games/<id>/play/Build/:
//   lib.so                      the native library
//   assets.bin.part0, .part1…   every other entry, back to back, in 32 MB parts (sw-core.js joins them)
//   index.json                  { lib, total, files: [[path, offset, size], ...] } (written last)
//
// Messages in:  { type: "header", file, game, build }              → { type: "header", header }
//               { type: "install", file, cache, resume, game, build } → progress..., then done
// Messages out: { type: "progress", done, total }, { type: "done", files }, { type: "error", message, quota }
// (game: the page's game id; build: where its files are served, /games/<id>/play/Build/)
const MAGIC = "ANGRYBD1";
const GAMES = {
	angrybirds: "Angry Birds",
	angrybirdsspace: "Angry Birds Space",
	angrybirdsstarwars: "Angry Birds Star Wars",
	angrybirdsstarwars2: "Angry Birds Star Wars II",
	angrybirdsgo: "Angry Birds Go!",
};
const PART = 32 << 20;
const BUILD_PATH = /^\/games\/angrybirds[a-z0-9]*\/play\/Build\/$/;

class Bytes {
	constructor(stream) {
		this.reader = stream.getReader();
		this.chunk = new Uint8Array(0);
		this.at = 0;
	}
	// Up to `max` bytes (a view, not a copy), or null at the end of the stream.
	async some(max) {
		while (this.at >= this.chunk.length) {
			const { value, done } = await this.reader.read();
			if (done) return null;
			this.chunk = value;
			this.at = 0;
		}
		const n = Math.min(max, this.chunk.length - this.at);
		const out = this.chunk.subarray(this.at, this.at + n);
		this.at += n;
		return out;
	}
	async exact(n) {
		const out = new Uint8Array(n);
		for (let have = 0; have < n;) {
			const part = await this.some(n - have);
			if (!part) throw new Error("The game file ends too soon. It may not have finished copying: copy it again, then load the copy.");
			out.set(part, have);
			have += part.length;
		}
		return out;
	}
	cancel() { this.reader.cancel().catch(() => {}); }
}

const NOT_OURS = "That isn't an Angry Birds Collection game file. Pick the .abgame file.";
const safePath = (p) => typeof p === "string" && p.length < 512 && /^(assets|files)\/[^\\]+$/.test(p) && !p.split("/").some((s) => s === ".." || s === "." || s === "");

async function readHeader(bytes, game) {
	let magic;
	try { magic = new TextDecoder("latin1").decode(await bytes.exact(8)); } catch { throw new Error(NOT_OURS); }
	if (magic !== MAGIC) throw new Error(NOT_OURS);
	const length = new DataView((await bytes.exact(4)).buffer).getUint32(0, true);
	if (length > 16 << 20) throw new Error("This game file is damaged (its header is too big).");
	const header = JSON.parse(new TextDecoder().decode(await bytes.exact(length)));
	if (header.format !== 1 || !Object.hasOwn(GAMES, header.game) || !Array.isArray(header.entries)) {
		throw new Error("This game file is from a newer builder than this page knows. Reload the page and try again.");
	}
	if (header.game !== game) {
		throw new Error(`That is the game file for ${GAMES[header.game]}. Load it on that game's page, or pick the file for ${GAMES[game] || "this game"}.`);
	}
	const [lib, ...rest] = header.entries;
	if (!lib || !/^lib\/[\w.-]+\.so$/.test(lib.path) || lib.path !== header.lib) throw new Error("This game file is damaged (no game library).");
	for (const entry of header.entries) {
		if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
	}
	for (const entry of rest) if (!safePath(entry.path)) throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
	if (!rest.length) throw new Error("This game file is missing the game's files. Build it again with the MC-Web tools.");
	return header;
}

const open = (file) => new Bytes(file.stream().pipeThrough(new DecompressionStream("gzip")));

async function install(file, cacheName, resume, game, BUILD) {
	const bytes = open(file);
	const header = await readHeader(bytes, game);
	const total = header.entries.reduce((n, e) => n + e.bytes, 0);
	const cache = await caches.open(cacheName);
	let done = 0, shown = 0;
	const step = (n) => {
		done += n;
		if (done - shown >= 4 << 20 || done === total) { shown = done; postMessage({ type: "progress", done, total }); }
	};
	// Takes `size` bytes from the file into one cache entry (or skips them when it's already in).
	// Chrome's Cache.put fails on a streamed body over about 8 MB, so it grows a Blob a piece at a time.
	const store = async (key, size, type) => {
		if (resume && await cache.match(key)) {
			for (let left = size; left > 0;) {
				const part = await bytes.some(left);
				if (!part) throw new Error("The game file ends too soon.");
				left -= part.length; step(part.length);
			}
			return;
		}
		let body = new Blob([]);
		for (let left = size; left > 0;) {
			const part = await bytes.some(Math.min(left, 4 << 20));
			if (!part) throw new Error("The game file ends too soon.");
			body = new Blob([body, part]);
			left -= part.length; step(part.length);
		}
		await cache.put(key, new Response(body, { headers: { "content-type": type, "content-length": String(size) } }));
	};
	const [lib, ...rest] = header.entries;
	await store(BUILD + "lib.so", lib.bytes, "application/octet-stream");
	let files = 1;
	// The rest, back to back: the parts are cut at fixed 32 MB steps, whatever the entries are.
	const index = { lib: lib.path, total: 0, files: [] };
	for (const e of rest) { index.files.push([e.path, index.total, e.bytes]); index.total += e.bytes; }
	for (let at = 0, n = 0; at < index.total; n++) {
		const size = Math.min(PART, index.total - at);
		await store(`${BUILD}assets.bin.part${n}`, size, "application/octet-stream");
		at += size; files++;
	}
	if (await bytes.some(1)) throw new Error("This game file has extra data at the end; it may be damaged.");
	await cache.put(BUILD + "index.json", new Response(JSON.stringify(index), { headers: { "content-type": "application/json" } }));
	files++;
	return { header, files };
}

self.onmessage = async ({ data }) => {
	try {
		if (!Object.hasOwn(GAMES, data.game) || !BUILD_PATH.test(data.build || "")) throw new Error("This page didn't say which game to load.");
		if (data.type === "header") {
			const bytes = open(data.file);
			const header = await readHeader(bytes, data.game);
			bytes.cancel();
			postMessage({ type: "header", header });
		} else if (data.type === "install") {
			const { files } = await install(data.file, data.cache, data.resume, data.game, data.build);
			postMessage({ type: "done", files });
		}
	} catch (error) {
		const quota = error?.name === "QuotaExceededError";
		postMessage({ type: "error", quota, message: quota ? "This device ran out of space." : String(error?.message || error) });
	}
};
