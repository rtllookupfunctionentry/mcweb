// Unpacks an Among Us game file into this browser's Cache Storage, where sw.js
// serves it to the game frame. Format (tools/amongus's game-file.mjs writes
// it), gzip-compressed as a whole:
//   "AMONGUS1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "amongus", id, version, build, entries: [{ path, bytes }] }
// The entries are the pack the rebuild reads (manifest.json, textures, maps,
// screens, sounds, fonts, text), each kept at /games/amongus/play/files/<path>.
//
// Messages in:  { type: "header", file }  → { type: "header", header }
//               { type: "install", file, cache, resume } → progress..., then done
// Messages out: { type: "progress", done, total }, { type: "done" }, { type: "error", message, quota }
const MAGIC = "AMONGUS1";
const FILES = "/games/amongus/play/files/";
const ENTRY_PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_. -]+)*\.(json|png|webp|ogg|wav|ttf)$/;
const MAX_ENTRIES = 20000;
const TYPES = { json: "application/json", png: "image/png", webp: "image/webp", ogg: "audio/ogg", wav: "audio/wav", ttf: "font/ttf" };

// Reads exact byte counts from a stream of chunks.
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
	cancel() {
		this.reader.cancel().catch(() => {});
	}
}

const NOT_OURS = "That isn't an Among Us game file. Pick the .augame file the builder made.";

async function readHeader(bytes) {
	let magic;
	try {
		magic = new TextDecoder("latin1").decode(await bytes.exact(8));
	} catch {
		throw new Error(NOT_OURS);
	}
	if (magic !== MAGIC) throw new Error(NOT_OURS);
	const length = new DataView((await bytes.exact(4)).buffer).getUint32(0, true);
	if (length > 8 << 20) throw new Error("This game file is damaged (its header is too big).");
	const header = JSON.parse(new TextDecoder().decode(await bytes.exact(length)));
	if (header.format !== 1 || header.game !== "amongus" || !Array.isArray(header.entries)) {
		throw new Error("This game file is from a newer builder than this page knows. Reload the page and try again.");
	}
	if (header.entries.length > MAX_ENTRIES) throw new Error("This game file is damaged (too many entries).");
	const seen = new Set();
	for (const entry of header.entries) {
		if (typeof entry.path !== "string" || !ENTRY_PATH.test(entry.path) || entry.path.includes("..") || seen.has(entry.path)
			|| !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
			throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
		}
		seen.add(entry.path);
	}
	if (!seen.has("manifest.json")) throw new Error("This game file is missing parts of the game. Build it again with the MC-Web tools.");
	return header;
}

const open = (file) => new Bytes(file.stream().pipeThrough(new DecompressionStream("gzip")));

async function install(file, cacheName, resume) {
	const bytes = open(file);
	const header = await readHeader(bytes);
	const total = header.entries.reduce((n, e) => n + e.bytes, 0);
	const cache = await caches.open(cacheName);
	let done = 0;
	let shown = 0;
	const step = (n) => {
		done += n;
		if (done - shown >= 2 << 20 || done === total) {
			shown = done;
			postMessage({ type: "progress", done, total });
		}
	};
	for (const entry of header.entries) {
		const url = FILES + entry.path;
		let left = entry.bytes;
		if (resume && await cache.match(url)) {
			for (; left > 0;) {
				const part = await bytes.some(left);
				if (!part) throw new Error("The game file ends too soon.");
				left -= part.length;
				step(part.length);
			}
			continue;
		}
		// Chrome's Cache.put fails on a streamed body over about 8 MB (the
		// lobby's music is bigger), so the bytes grow a Blob a piece at a time:
		// the browser keeps a Blob's bytes itself, not this worker.
		let body = new Blob([]);
		while (left > 0) {
			const part = await bytes.some(Math.min(left, 4 << 20));
			if (!part) throw new Error("The game file ends too soon.");
			body = new Blob([body, part]);
			left -= part.length;
			step(part.length);
		}
		const ext = entry.path.slice(entry.path.lastIndexOf(".") + 1);
		await cache.put(url, new Response(body, {
			headers: { "content-type": TYPES[ext] || "application/octet-stream", "content-length": String(entry.bytes) },
		}));
	}
	if (await bytes.some(1)) throw new Error("This game file has extra data at the end; it may be damaged.");
	return header;
}

self.onmessage = async ({ data }) => {
	try {
		if (data.type === "header") {
			const bytes = open(data.file);
			const header = await readHeader(bytes);
			bytes.cancel();
			postMessage({ type: "header", header });
		} else if (data.type === "install") {
			await install(data.file, data.cache, data.resume);
			postMessage({ type: "done" });
		}
	} catch (error) {
		const quota = error?.name === "QuotaExceededError";
		postMessage({ type: "error", quota, message: quota ? "This device ran out of space." : String(error?.message || error) });
	}
};
