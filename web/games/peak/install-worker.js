// Unpacks a PEAK game file into this browser's Cache Storage, where sw.js
// serves it to the game frame. Format (tools/peak/scripts/game-file.mjs
// writes it), gzip-compressed as a whole:
//   "PEAKGM01" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "peak", id, version, build, entries: [{ path, bytes }] }
// The entries are the Unity web build (loader.js, framework.js, game.wasm,
// game.data), then any files the game reads from StreamingAssets/<path>.
//
// Messages in:  { type: "header", file }  → { type: "header", header }
//               { type: "install", file, cache, resume } → progress..., then done
// Messages out: { type: "progress", done, total }, { type: "done" }, { type: "error", message, quota }
const MAGIC = "PEAKGM01";
const PLAY = "/games/peak/play/";
// StreamingAssets files, served at play/StreamingAssets/<path>: no "." or ".." parts, and
// nothing a URL reads differently (% # ? \), so the path is its own cache address.
const STREAMING = /^StreamingAssets(\/(?!\.\.?(\/|$))[^\/\%#?\x00-\x1f]+)+$/;
const FILES = new Set(["loader.js", "framework.js", "game.wasm", "game.data"]);
const TYPES = { js: "text/javascript", wasm: "application/wasm", json: "application/json" };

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

const NOT_OURS = "That isn't a PEAK game file. Pick the .peakgame file the builder made.";

async function readHeader(bytes) {
	let magic;
	try {
		magic = new TextDecoder("latin1").decode(await bytes.exact(8));
	} catch {
		throw new Error(NOT_OURS);
	}
	if (magic !== MAGIC) throw new Error(NOT_OURS);
	const length = new DataView((await bytes.exact(4)).buffer).getUint32(0, true);
	if (length > 1 << 20) throw new Error("This game file is damaged (its header is too big).");
	const header = JSON.parse(new TextDecoder().decode(await bytes.exact(length)));
	if (header.format !== 1 || header.game !== "peak" || !Array.isArray(header.entries)) {
		throw new Error("This game file is from a newer builder than this page knows. Reload the page and try again.");
	}
	for (const entry of header.entries) {
		// (a StreamingAssets file may be empty; the Unity files never are)
		if (!(FILES.has(entry.path) || STREAMING.test(entry.path)) || !Number.isSafeInteger(entry.bytes) || entry.bytes < (FILES.has(entry.path) ? 1 : 0)) {
			throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
		}
	}
	if ([...FILES].some((f) => !header.entries.some((e) => e.path === f))) throw new Error("This game file is missing parts of the game. Build it again with the MC-Web tools.");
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
		if (done - shown >= 4 << 20 || done === total) {
			shown = done;
			postMessage({ type: "progress", done, total });
		}
	};
	for (const entry of header.entries) {
		// (unencoded: Cache Storage reads the address the way the game's own request for it is read)
		const url = PLAY + (FILES.has(entry.path) ? "Build/" : "") + entry.path;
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
		// The game data is around a GB, more than a low-memory device should
		// hold at once, and Chrome's Cache.put fails on a streamed body over
		// about 8 MB. So it grows a Blob a piece at a time: the browser keeps a
		// Blob's bytes itself (on disk when short of memory), not this worker.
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
