// Unpacks a Stardew Valley game file into this browser. Format (the builder's
// game-file.mjs writes it), gzip-compressed as a whole:
//   "STARDGF1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "stardew", id, version, entries: [{ area, path, bytes }] }
// "framework" entries (the browser build) go into Cache Storage, where sw.js
// serves them to the game frame; "content" entries (the game's Content folder)
// go into the private file system (OPFS) under stardew/Content/, where the game reads
// them. Runs as a module worker: OPFS's fast synchronous writes only work in
// workers.
//
// Messages in:  { type: "header", file }  → { type: "header", header }
//               { type: "install", file, cache, resume } → progress..., then done
// Messages out: { type: "progress", done, total }, { type: "done" }, { type: "error", message, quota }
const MAGIC = "STARDGF1";
const FRAMEWORK = "/games/stardew/play/_framework/";
const TYPES = { js: "text/javascript", mjs: "text/javascript", wasm: "application/wasm", json: "application/json" };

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

async function readHeader(bytes) {
	let magic;
	try {
		magic = new TextDecoder("latin1").decode(await bytes.exact(8));
	} catch {
		throw new Error("That isn't a Stardew Valley game file. Pick the .svgame file the builder made.");
	}
	if (magic !== MAGIC) throw new Error("That isn't a Stardew Valley game file. Pick the .svgame file the builder made.");
	const length = new DataView((await bytes.exact(4)).buffer).getUint32(0, true);
	if (length > 64 << 20) throw new Error("This game file is damaged (its header is too big).");
	const header = JSON.parse(new TextDecoder().decode(await bytes.exact(length)));
	if (header.format !== 1 || header.game !== "stardew" || !Array.isArray(header.entries)) {
		throw new Error("This game file is from a newer builder than this page knows. Reload the page and try again.");
	}
	for (const entry of header.entries) {
		const parts = String(entry.path).split("/");
		const ok = (entry.area === "framework" || entry.area === "content") && Number.isSafeInteger(entry.bytes) && entry.bytes >= 0
			&& parts.every((part) => part && part !== "." && part !== "..") && (entry.area !== "framework" || parts.length === 1);
		if (!ok) throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
	}
	return header;
}

function open(file) {
	const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
	return new Bytes(stream);
}

async function install(file, cacheName, resume) {
	const bytes = open(file);
	const header = await readHeader(bytes);
	const total = header.entries.reduce((n, e) => n + e.bytes, 0);
	const cache = await caches.open(cacheName);
	const root = await navigator.storage.getDirectory();
	const content = await (await root.getDirectoryHandle("stardew", { create: true })).getDirectoryHandle("Content", { create: true });
	const dirs = new Map([["", content]]);
	const dirFor = async (path) => {
		if (!dirs.has(path)) {
			const cut = path.lastIndexOf("/");
			const parent = await dirFor(cut < 0 ? "" : path.slice(0, cut));
			dirs.set(path, await parent.getDirectoryHandle(path.slice(cut + 1), { create: true }));
		}
		return dirs.get(path);
	};
	let done = 0;
	let shown = 0;
	const step = (n) => {
		done += n;
		if (done - shown >= 4 << 20 || done === total) {
			shown = done;
			postMessage({ type: "progress", done, total });
		}
	};
	const skip = async (n) => {
		for (let left = n; left > 0;) {
			const part = await bytes.some(left);
			if (!part) throw new Error("The game file ends too soon.");
			left -= part.length;
			step(part.length);
		}
	};
	for (const entry of header.entries) {
		if (entry.area === "framework") {
			const url = FRAMEWORK + entry.path;
			if (resume && await cache.match(url)) { await skip(entry.bytes); continue; }
			const parts = [];
			for (let left = entry.bytes; left > 0;) {
				const part = await bytes.some(Math.min(left, 8 << 20));
				if (!part) throw new Error("The game file ends too soon.");
				parts.push(part.slice());
				left -= part.length;
				step(part.length);
			}
			const ext = entry.path.slice(entry.path.lastIndexOf(".") + 1);
			await cache.put(url, new Response(new Blob(parts), {
				headers: { "content-type": TYPES[ext] || "application/octet-stream", "content-length": String(entry.bytes) },
			}));
			continue;
		}
		const cut = entry.path.lastIndexOf("/");
		const dir = await dirFor(cut < 0 ? "" : entry.path.slice(0, cut));
		const handle = await dir.getFileHandle(entry.path.slice(cut + 1), { create: true });
		if (resume && (await handle.getFile()).size === entry.bytes) { await skip(entry.bytes); continue; }
		const access = await handle.createSyncAccessHandle();
		try {
			access.truncate(0);
			let at = 0;
			while (at < entry.bytes) {
				const part = await bytes.some(Math.min(entry.bytes - at, 8 << 20));
				if (!part) throw new Error("The game file ends too soon.");
				access.write(part, { at });
				at += part.length;
				step(part.length);
			}
			access.flush();
		} finally {
			access.close();
		}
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
