// Unpacks a Horizon game file into this browser. The file (HorizonWeb's
// web/tools/pack.mjs makes it) is a gzip'd tar (ustar; long names as GNU
// "././@LongLink" type L entries; directories type 5, files type 0):
//   horizon-game.json              first: { name, resources: "26.3", build, mods, packed }
//   26.3/...                       the prepared resources (~23,000 small files)
//   engine/horizon_web.js          the game's engine (wasm-bindgen glue)
//   engine/horizon_web_bg.wasm     and its module (~68 MB)
//   game/...                       content for the game folder (the Connected Glass pack, mods)
// Where each goes:
//   engine/<file>  Cache Storage (the cache the page names), key <origin>/games/horizon/play/<file>,
//                  where sw.js serves it to the game frame. Big files go in as parts (.part0, ...).
//   game/<path>    OPFS horizon/game/<path> (next to the player's worlds and settings)
//   the rest       one OPFS file, horizon/resources.pack, every file's bytes end to end, and
//                  horizon/resources.idx, JSON { version: 1, files: [[path, offset, size], ...],
//                  dirs: [path, ...] } (paths relative to horizon/resources). play/io-worker.js
//                  serves them as the folder horizon/resources. One file, not ~23,000: making
//                  that many OPFS files was most of the unpack time.
// Last, horizon/resources/.installed = the horizon-game.json text (play/page.js checks it).
// Runs as a module worker: OPFS's fast synchronous writes only work in a worker.
//
// Messages in:  { type: "header", file }  → { type: "header", header }
//               { type: "install", file, cache, resume } → progress..., then done
// Messages out: { type: "progress", done, total } (bytes of the file read so far, of its size),
//               { type: "done", files, resources, bytes }, { type: "error", message, quota }
// (files: how many Cache Storage entries the install has; resources: files in OPFS; bytes: unpacked size.)
const PLAY = "/games/horizon/play/";
const ENGINE = { "horizon_web.js": "text/javascript", "horizon_web_bg.wasm": "application/wasm" };
// Engine files bigger than this are stored in parts of this size (one Cache
// Storage entry that big fails on some browsers); sw.js joins them.
const PART = 32 << 20;
const BLOCK = 512;

const NOT_OURS = "That isn't a Horizon game file. Pick the .hzgame file the Horizon tools made.";
const SHORT = "The game file ends too soon. It may not have finished copying: copy it again, then load the copy.";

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
			let next;
			try {
				next = await this.reader.read();
			} catch (error) {
				if (error?.name === "QuotaExceededError" || error?.name === "NotReadableError") throw error;
				// (the gzip stream breaks on a cut-short or damaged file)
				throw new Error(`${SHORT} (${error?.message || error})`);
			}
			const { value, done } = next;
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
			if (!part) throw new Error(SHORT);
			out.set(part, have);
			have += part.length;
		}
		return out;
	}
	async skip(n, step) {
		for (let left = n; left > 0;) {
			const part = await this.some(left);
			if (!part) throw new Error(SHORT);
			left -= part.length;
			step?.(part.length);
		}
	}
	cancel() {
		this.reader.cancel().catch(() => {});
	}
}

// The file, decompressed; `read` counts the compressed bytes taken from it (for progress).
function open(file) {
	const counter = { read: 0 };
	const counting = new TransformStream({
		transform(chunk, controller) {
			counter.read += chunk.byteLength;
			controller.enqueue(chunk);
		},
	});
	const bytes = new Bytes(file.stream().pipeThrough(counting).pipeThrough(new DecompressionStream("gzip")));
	bytes.counter = counter;
	return bytes;
}

// ---- tar ----
const text = new TextDecoder();
const field = (h, at, len) => text.decode(h.subarray(at, at + len)).replace(/\0.*$/s, "");
const padding = (size) => (BLOCK - (size % BLOCK)) % BLOCK;

/** The next entry's header: { name, size, type }, or null at the end of the archive. Long names are read here. */
async function nextEntry(bytes) {
	let longName = null;
	let longLink = null;
	for (;;) {
		// (the archive ends with zero blocks: a stream that just stops was cut short)
		const h = await bytes.exact(BLOCK);
		if (h.every((b) => b === 0)) return null;
		let sum = 0;
		for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
		if (sum !== parseInt(field(h, 148, 8).trim() || "-1", 8)) throw new Error("This game file is damaged (a bad entry). Make it again with the Horizon tools.");
		const size = parseInt(field(h, 124, 12).trim() || "0", 8);
		if (!Number.isSafeInteger(size) || size < 0) throw new Error("This game file is damaged (a bad size).");
		const type = h[156] ? String.fromCharCode(h[156]) : "0";
		if (type === "L") {
			const body = await bytes.exact(size);
			await bytes.skip(padding(size));
			longName = text.decode(body).replace(/\0.*$/s, "");
			continue;
		}
		if (type === "K") {
			const body = await bytes.exact(size);
			await bytes.skip(padding(size));
			longLink = text.decode(body).replace(/\0.*$/s, "");
			continue;
		}
		const prefix = field(h, 345, 155);
		const name = longName ?? (prefix ? `${prefix}/` : "") + field(h, 0, 100);
		// (a hard link's target: the mod content merged at pack time links the resources' own files)
		const link = type === "1" ? longLink ?? field(h, 157, 100) : null;
		return { name, size, type, link };
	}
}

/** The entry's path inside the game file, checked: no absolute paths, no "..". */
function clean(name) {
	const path = name.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
	const parts = path.split("/");
	if (!path || path.startsWith("/") || parts.some((p) => !p || p === "." || p === "..")) {
		throw new Error(`This game file is damaged (a bad path: ${JSON.stringify(name)}).`);
	}
	return path;
}

async function readHeader(bytes) {
	let entry;
	try {
		entry = await nextEntry(bytes);
	} catch {
		throw new Error(NOT_OURS);
	}
	if (!entry || entry.type !== "0" || clean(entry.name) !== "horizon-game.json" || entry.size > 1 << 20) throw new Error(NOT_OURS);
	const json = text.decode(await bytes.exact(entry.size));
	await bytes.skip(padding(entry.size));
	let info;
	try { info = JSON.parse(json); } catch { throw new Error(NOT_OURS); }
	if (!info || typeof info.resources !== "string" || !/^[\w.-]{1,32}$/.test(info.resources)) {
		throw new Error("This game file is from a newer Horizon than this page knows. Reload the page and try again.");
	}
	const build = Number.isSafeInteger(info.build) && info.build > 0 ? info.build : null;
	return {
		name: typeof info.name === "string" ? info.name.slice(0, 120) : "Horizon",
		resources: info.resources, build, mods: Array.isArray(info.mods) ? info.mods.length : 0,
		packed: typeof info.packed === "string" ? info.packed : "",
		// The same file again (or a copy of it) has the same id: a resume skips what's already in.
		id: `${build ?? 0}-${String(info.packed || "").replace(/[^\w.-]/g, "")}-${info.resources}`,
		json,
	};
}

// ---- OPFS ----
async function dirIn(base, path, create = true) {
	let dir = base;
	for (const part of path.split("/").filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create });
	return dir;
}

async function install(file, cacheName, resume) {
	const bytes = open(file);
	const header = await readHeader(bytes);
	const cache = await caches.open(cacheName);
	const root = await navigator.storage.getDirectory();
	const horizon = await root.getDirectoryHandle("horizon", { create: true });
	// The index goes first: until the new one is written, the old pack is never read.
	await horizon.removeEntry("resources.idx").catch(() => {});
	// (links into the old pack: play/io-worker.js `OP.LINK`)
	await horizon.removeEntry("links.json").catch(() => {});
	if (!resume) {
		await horizon.removeEntry("resources", { recursive: true }).catch(() => {});
		// The file's own content in the game folder comes in fresh too (not the player's worlds or settings).
		const packs = await dirIn(horizon, "game/resourcepacks", false).catch(() => null);
		await packs?.removeEntry("connected-glass", { recursive: true }).catch(() => {});
	}
	const resources = await horizon.getDirectoryHandle("resources", { create: true });
	// The old install's mark goes first: until the new one is written, nothing here is installed.
	await resources.removeEntry(".installed").catch(() => {});
	await horizon.getDirectoryHandle("game", { create: true });
	// (written from the start each time, resuming or not: one file writes fast)
	const pack = await (await horizon.getFileHandle("resources.pack", { create: true })).createSyncAccessHandle();
	pack.truncate(0);
	let packAt = 0;
	// Small resources (most of the ~86,000) are gathered and written 1 MiB at a time: one
	// write each was ~86,000 writes to the disk.
	const packBuf = new Uint8Array(1 << 20);
	let packFill = 0;
	let packBufAt = 0; // where packBuf's bytes go in the pack
	const packFlush = () => {
		if (packFill) pack.write(packBuf.subarray(0, packFill), { at: packBufAt });
		packFill = 0;
		packBufAt = packAt;
	};
	const packWrite = (part) => {
		if (part.length > packBuf.length - packFill) {
			packFlush();
			if (part.length >= packBuf.length >> 1) {
				pack.write(part, { at: packAt });
				packAt += part.length;
				packBufAt = packAt;
				return;
			}
		}
		packBuf.set(part, packFill);
		packFill += part.length;
		packAt += part.length;
	};
	const packed = [];
	const packedAt = new Map(); // resource path -> its [at, size] in the pack, for hard links
	const packedDirs = [];
	let cacheFiles = 0;
	let opfsFiles = 0;
	const engines = new Set();
	const dirs = new Map([["", horizon]]);
	const dirFor = async (path) => {
		if (!dirs.has(path)) {
			const cut = path.lastIndexOf("/");
			const parent = await dirFor(cut < 0 ? "" : path.slice(0, cut));
			dirs.set(path, await parent.getDirectoryHandle(path.slice(cut + 1), { create: true }));
		}
		return dirs.get(path);
	};

	const total = file.size;
	let shown = 0;
	let lastAt = 0;
	const report = () => {
		const done = bytes.counter.read;
		const now = Date.now();
		if (done - shown >= 2 << 20 || now - lastAt > 500) {
			shown = done;
			lastAt = now;
			postMessage({ type: "progress", done, total });
		}
	};
	let unpacked = 0;
	const step = (n) => { unpacked += n; report(); };

	try {
	for (;;) {
		const entry = await nextEntry(bytes);
		if (!entry) break;
		const { size, type } = entry;
		const path = clean(entry.name);
		if (type === "1" && path.startsWith(`${header.resources}/`) && entry.link) {
			// A hard link to a resource already in the pack: one more name for the same bytes.
			const to = packedAt.get(clean(entry.link));
			if (!to) throw new Error("This game file is damaged (a link to a missing file). Make it again with the Horizon tools.");
			packed.push([path, to[0], to[1]]);
			await bytes.skip(size + padding(size));
			continue;
		}
		if (type !== "0" && type !== "5") {
			// (links, extended headers: nothing the game file should hold; passed over)
			await bytes.skip(size + padding(size));
			continue;
		}
		const engine = path.startsWith("engine/") || path === "engine";
		// Where it goes in OPFS, relative to horizon/.
		const dest = engine ? null : path.startsWith("game/") || path === "game" ? path : `resources/${path}`;
		if (type === "5") {
			if (dest?.startsWith("resources/")) packedDirs.push(dest.slice("resources/".length));
			else if (dest) await dirFor(dest);
			await bytes.skip(size + padding(size));
			continue;
		}
		if (engine) {
			const name = path.slice("engine/".length);
			const contentType = ENGINE[name];
			if (!contentType || engines.has(name) || !size) throw new Error(`This game file is damaged (a bad engine file ${JSON.stringify(name)}).`);
			engines.add(name);
			const url = PLAY + name;
			// The engine's module is about 68 MB: anything over PART goes in as numbered parts
			// (<url>.part0, .part1, ...), which sw.js streams back as one file.
			const parted = size > PART;
			for (let at = 0, n = 0; at < size; n++) {
				const length = Math.min(size - at, parted ? PART : size);
				const key = parted ? `${url}.part${n}` : url;
				at += length;
				cacheFiles++;
				if (resume && await cache.match(key)) {
					await bytes.skip(length, step);
					continue;
				}
				// Chrome's Cache.put fails on a streamed body over about 8 MB, so it
				// grows a Blob a piece at a time: the browser keeps a Blob's bytes
				// itself (on disk when short of memory), not this worker.
				// (the stream's chunks are small: a few MB of them join the Blob at a time,
				// so it isn't thousands of Blobs deep)
				let body = new Blob([]);
				let pieces = [];
				let held = 0;
				for (let left = length; left > 0;) {
					const part = await bytes.some(Math.min(left, 4 << 20));
					if (!part) throw new Error(SHORT);
					pieces.push(part);
					held += part.length;
					left -= part.length;
					if (held >= 4 << 20 || left === 0) {
						body = new Blob([body, ...pieces]);
						pieces = [];
						held = 0;
					}
					step(part.length);
				}
				await cache.put(key, new Response(body, {
					headers: { "content-type": parted ? "application/octet-stream" : contentType, "content-length": String(length) },
				}));
			}
			await bytes.skip(padding(size));
			continue;
		}
		if (dest.startsWith("resources/")) {
			// A resource: onto the end of the pack.
			packed.push([dest.slice("resources/".length), packAt, size]);
			packedAt.set(dest.slice("resources/".length), [packAt, size]);
			for (let at = 0; at < size;) {
				const part = await bytes.some(Math.min(size - at, 8 << 20));
				if (!part) throw new Error(SHORT);
				packWrite(part);
				at += part.length;
				step(part.length);
			}
			opfsFiles++;
			await bytes.skip(padding(size));
			continue;
		}
		// A file in OPFS (the game folder's own content).
		const cut = dest.lastIndexOf("/");
		const dir = await dirFor(cut < 0 ? "" : dest.slice(0, cut));
		const handle = await dir.getFileHandle(dest.slice(cut + 1), { create: true });
		opfsFiles++;
		if (resume && (await handle.getFile()).size === size) {
			await bytes.skip(size, step);
			await bytes.skip(padding(size));
			continue;
		}
		const access = await handle.createSyncAccessHandle();
		try {
			access.truncate(0);
			for (let at = 0; at < size;) {
				const part = await bytes.some(Math.min(size - at, 8 << 20));
				if (!part) throw new Error(SHORT);
				access.write(part, { at });
				at += part.length;
				step(part.length);
			}
			access.flush();
		} finally {
			access.close();
		}
		await bytes.skip(padding(size));
	}
	packFlush();
	pack.flush();
	} finally {
		pack.close();
	}
	const index = await (await horizon.getFileHandle("resources.idx", { create: true })).createSyncAccessHandle();
	try {
		const data = new TextEncoder().encode(JSON.stringify({ version: 1, files: packed, dirs: packedDirs }));
		index.truncate(0);
		index.write(data, { at: 0 });
		index.flush();
	} finally {
		index.close();
	}
	for (const name of Object.keys(ENGINE)) {
		if (!engines.has(name)) throw new Error("This game file is missing the game's engine. Make it again with the newest Horizon tools.");
	}
	if (!opfsFiles) throw new Error("This game file is missing the game's resources. Make it again with the Horizon tools.");
	// The mark play/page.js and the game page look for: the install is complete.
	const mark = await (await resources.getFileHandle(".installed", { create: true })).createSyncAccessHandle();
	try {
		const data = new TextEncoder().encode(header.json);
		mark.truncate(0);
		mark.write(data, { at: 0 });
		mark.flush();
	} finally {
		mark.close();
	}
	postMessage({ type: "progress", done: total, total });
	return { files: cacheFiles, resources: opfsFiles, bytes: unpacked };
}

self.onmessage = async ({ data }) => {
	try {
		if (data.type === "header") {
			const bytes = open(data.file);
			const { json, ...header } = await readHeader(bytes);
			bytes.cancel();
			postMessage({ type: "header", header });
		} else if (data.type === "install") {
			const out = await install(data.file, data.cache, data.resume);
			postMessage({ type: "done", ...out });
		}
	} catch (error) {
		const quota = error?.name === "QuotaExceededError";
		postMessage({ type: "error", quota, message: quota ? "This device ran out of space." : String(error?.message || error) });
	}
};
// (the page knows the browser started this worker)
postMessage({ type: "ready" });
