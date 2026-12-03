// Unpacks a The Henry Stickmin Collection game file into this browser's Cache Storage,
// where sw.js serves it to the game frame. Format (tools/henrystickmin/build.mjs
// writes it), gzip-compressed as a whole:
//   "HENRY001" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "henrystickmin", id, version, build, entries: [{ path, bytes }] }
// The entries are the game's chapter SWFs and the Ruffle web player.
//
// Messages in:  { type: "header", file }  → { type: "header", header }
//               { type: "install", file, cache, resume } → progress..., then done
// Messages out: { type: "progress", done, total }, { type: "done", files }, { type: "error", message, quota }
// (files: how many Cache Storage entries the install has; big entries go in as parts.)
const MAGIC = "HENRY001";
const BUILD = "/games/henrystickmin/play/Build/";
const TYPES = {
	html: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	json: "application/json",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	svg: "image/svg+xml",
	ico: "image/x-icon",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	wav: "audio/wav",
	woff: "font/woff",
	woff2: "font/woff2",
	ttf: "font/ttf",
	otf: "font/otf",
	txt: "text/plain; charset=utf-8",
	wasm: "application/wasm",
	swf: "application/x-shockwave-flash",
};
// Entries bigger than this are stored in parts of this size (see install()).
const PART = 32 << 20;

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

const NOT_OURS = "That isn't a The Henry Stickmin Collection game file. Pick the .hsgame file the builder made.";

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
	if (header.format !== 1 || header.game !== "henrystickmin" || !Array.isArray(header.entries)) {
		throw new Error("This game file is from a newer builder than this page knows. Reload the page and try again.");
	}
	for (const entry of header.entries) {
		if (typeof entry.path !== "string" || !entry.path || entry.path.includes("..") || entry.path.startsWith("/") || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
			throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
		}
	}
	if (!header.entries.some((e) => e.path === "Henry.swf")) throw new Error("This game file is missing parts of the game. Build it again with the MC-Web tools.");
	if (header.build?.number >= 4) {
		const paths = new Set(header.entries.map((entry) => entry.path));
		const chapters = ["Henry-FtC.swf", "Henry-CtM.swf", "HenryFtC.swf", "HenryCtM.swf", "HenryCtM2.swf"];
		if (!chapters.every((path) => paths.has(path))) throw new Error("This game file is missing chapters. Build it again with the MC-Web tools.");
	}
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
	let files = 0;
	for (const entry of header.entries) {
		const url = BUILD + entry.path;
		const ext = entry.path.slice(entry.path.lastIndexOf(".") + 1);
		// The game's pack is hundreds of MB: one Cache Storage entry that big
		// fails on some browsers ("Unexpected internal error"), so anything
		// over PART goes in as numbered parts (<url>.part0, .part1, ...), which
		// sw.js streams back as one file.
		const parted = entry.bytes > PART;
		for (let at = 0, n = 0; at < entry.bytes; n++) {
			const size = Math.min(entry.bytes - at, parted ? PART : entry.bytes);
			const key = parted ? `${url}.part${n}` : url;
			at += size;
			files++;
			let left = size;
			if (resume && await cache.match(key)) {
				for (; left > 0;) {
					const part = await bytes.some(left);
					if (!part) throw new Error("The game file ends too soon.");
					left -= part.length;
					step(part.length);
				}
				continue;
			}
			// Chrome's Cache.put fails on a streamed body over about 8 MB, so it
			// grows a Blob a piece at a time: the browser keeps a Blob's bytes
			// itself (on disk when short of memory), not this worker.
			let body = new Blob([]);
			while (left > 0) {
				const part = await bytes.some(Math.min(left, 4 << 20));
				if (!part) throw new Error("The game file ends too soon.");
				body = new Blob([body, part]);
				left -= part.length;
				step(part.length);
			}
			await cache.put(key, new Response(body, {
				headers: { "content-type": parted ? "application/octet-stream" : TYPES[ext] || "application/octet-stream", "content-length": String(size) },
			}));
		}
	}
	if (await bytes.some(1)) throw new Error("This game file has extra data at the end; it may be damaged.");
	return { header, files };
}

self.onmessage = async ({ data }) => {
	try {
		if (data.type === "header") {
			const bytes = open(data.file);
			const header = await readHeader(bytes);
			bytes.cancel();
			postMessage({ type: "header", header });
		} else if (data.type === "install") {
			const { files } = await install(data.file, data.cache, data.resume);
			postMessage({ type: "done", files });
		}
	} catch (error) {
		const quota = error?.name === "QuotaExceededError";
		postMessage({ type: "error", quota, message: quota ? "This device ran out of space." : String(error?.message || error) });
	}
};
