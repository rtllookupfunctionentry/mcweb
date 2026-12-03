// Unpacks one FNAF Collection game's file into this browser's Cache Storage,
// where that game's sw.js (sw-core.js) serves it to the game frame. Every game
// of the collection has its own file and page; this worker is shared. Format
// (tools/fnaf/build.mjs writes it), not compressed (the pictures inside already are):
//   "FNAFGAM1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "<site game id>", name, id, version, build, entries: [{ path, bytes }] }
// Three entries: game.js and game.wasm (the game's own events, translated to
// C++ by Chowdren and compiled to WebAssembly) and Assets.dat (its own
// pictures, sounds and fonts).
//
// Messages in:  { type: "header", file, game, build }  → { type: "header", header }
//               { type: "install", file, cache, resume, game, build } → progress..., then done
// (game: the page's game id; build: where its files are served, /games/<id>/play/Build/)
// Messages out: { type: "progress", done, total }, { type: "done", files }, { type: "error", message, quota }
// (files: how many Cache Storage entries the install has; big entries go in as parts.)
const MAGIC = "FNAFGAM1";
// The collection's games: site game id -> name.
const GAMES = {
	fnaf1: "Five Nights at Freddy's", fnaf2: "Five Nights at Freddy's 2", fnaf3: "Five Nights at Freddy's 3",
	fnaf4: "Five Nights at Freddy's 4", fnaf4he: "FNaF 4: Halloween Edition", fnafworld: "FNaF World",
	fnafsl: "Sister Location", fnafucn: "Ultimate Custom Night",
};
const FILES = ["game.js", "game.wasm", "Assets.dat"];
const BUILD_PATH = /^\/games\/fnaf[a-z0-9]*\/play\/Build\/$/;
const TYPES = { js: "text/javascript", wasm: "application/wasm" };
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

const NOT_OURS = "That isn't a FNAF Collection game file. Pick the .fnafgame file.";

async function readHeader(bytes, game) {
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
	if (header.format !== 1 || !Array.isArray(header.entries) || !Object.hasOwn(GAMES, header.game)) {
		throw new Error("This game file is from a newer builder than this page knows. Reload the page and try again.");
	}
	if (header.game !== game) {
		throw new Error(`That is the game file for ${GAMES[header.game]}. Load it on that game's page, or pick the file for ${GAMES[game] || "this game"}.`);
	}
	const paths = new Set();
	for (const entry of header.entries) {
		if (!FILES.includes(entry.path) || paths.has(entry.path) || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0) {
			throw new Error(`This game file is damaged (bad entry ${JSON.stringify(entry.path)}).`);
		}
		paths.add(entry.path);
	}
	if (paths.size !== FILES.length) throw new Error("This game file is missing parts of the game. Build it again with the MC-Web tools.");
	return header;
}

const open = (file) => new Bytes(file.stream());

async function install(file, cacheName, resume, game, BUILD) {
	const bytes = open(file);
	const header = await readHeader(bytes, game);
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
		// Assets.dat is hundreds of MB: one Cache Storage entry that big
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
