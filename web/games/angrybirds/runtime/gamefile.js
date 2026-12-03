// Reads an Angry Birds Collection game file (.abgame): gzip of
//   "ANGRYBD1" | u32 LE header length | header JSON | entry bytes, in order
import { zipIndex, zipRead } from './core.js';

export const GAME_FILE_MAGIC = 'ANGRYBD1';

// Streams the file: onEntry(path, bytes) for each entry, returns the header.
export async function readGameFile(blobOrStream, onEntry, onProgress) {
	const stream = (blobOrStream.stream ? blobOrStream.stream() : blobOrStream).pipeThrough(new DecompressionStream('gzip'));
	const reader = stream.getReader();
	let buf = new Uint8Array(0), header = null, idx = 0, cur = null, got = 0, done = 0;
	const take = (n) => { const out = buf.subarray(0, n); buf = buf.subarray(n); return out; };
	for (;;) {
		const { value, done: end } = await reader.read();
		if (value) {
			const nb = new Uint8Array(buf.length + value.length); nb.set(buf); nb.set(value, buf.length); buf = nb;
			got += value.length;
		}
		if (!header && buf.length >= 12) {
			const magic = new TextDecoder().decode(buf.subarray(0, 8));
			if (magic !== GAME_FILE_MAGIC) throw new Error('This is not an Angry Birds game file.');
			const len = new DataView(buf.buffer, buf.byteOffset + 8, 4).getUint32(0, true);
			if (buf.length >= 12 + len) { take(12); header = JSON.parse(new TextDecoder().decode(take(len))); }
		}
		while (header && idx < header.entries.length) {
			const ent = header.entries[idx];
			if (buf.length < ent.bytes) break;
			await onEntry(ent.path, take(ent.bytes).slice());
			idx++; done += ent.bytes;
		}
		if (onProgress && header) onProgress(done, header.entries.reduce((s, e) => s + e.bytes, 0));
		if (end) break;
	}
	if (!header || idx < header.entries.length) throw new Error('The game file is cut short. Build it again.');
	return header;
}

// Asset store for MyRenderer.readFile: single-entry .zip assets are expanded up front
// (the browser has no synchronous inflate), so readAsset stays synchronous.
export class AssetStore {
	constructor() { this.files = new Map(); }
	async add(path, bytes) {
		if (path.endsWith('.zip') && path.startsWith('assets/')) {
			try {
				const idx = zipIndex(bytes);
				const ent = [...idx.values()].find(e => !e.name.endsWith('/'));
				if (ent) { this.files.set(path, { unzipped: await zipRead(bytes, ent) }); return; }
			} catch { /* not a zip: keep as is */ }
		}
		this.files.set(path, bytes);
	}
	get(path) { const f = this.files.get(path); return f === undefined ? null : f; }
	// host functions for the Java glue
	readAsset = (name) => { const f = this.get('assets/' + name); return f ? (f.unzipped ? { zip: f.unzipped } : f) : null; };
	unzipFirst = (z) => (z && z.zip ? z.zip : null);
	// AssetManager.list(dir): the names directly inside assets/<dir>
	listAssets = (dir) => {
		if (!this.dirs) {
			this.dirs = new Map();
			for (const p of this.files.keys()) {
				if (!p.startsWith('assets/')) continue;
				const parts = p.slice(7).split('/');
				for (let i = 0; i < parts.length; i++) {
					const d = parts.slice(0, i).join('/');
					if (!this.dirs.has(d)) this.dirs.set(d, new Set());
					this.dirs.get(d).add(parts[i]);
				}
			}
		}
		const set = this.dirs.get(String(dir).replace(/^\/+|\/+$/g, ''));
		return set ? [...set] : [];
	};
}

// ---------------------------------------------------------------- big games (Go!): lazy reads
// The installed game's files stay in Cache Storage (assets.bin.part0, .part1, ... : 32 MB parts, see
// install-worker.js); a file's bytes are read out of the parts' Blobs when the game first opens it.
// Reads are asynchronous, so fetch() answers PENDING the first time and the game's thread asks again.
// Each read takes the asked-for file and the ones after it in the pack (up to `windowBytes`): the games
// read their files about in pack order, so most later asks are answered at once from `ahead`.
export const PENDING = 'pending';
export class LazyAssetStore {
	constructor(index, parts, opts = {}) {
		this.index = index; this.parts = parts; // [{ blob, start, end }]
		this.byPath = new Map(index.files.map(([p, off, size], i) => [p, { i, off, size }]));
		this.ahead = new Map();     // path -> bytes read ahead, not yet handed out
		this.aheadBytes = 0;
		this.inFlight = new Map();  // path -> Promise
		this.windowBytes = opts.windowBytes || (4 << 20);
		this.aheadMax = opts.aheadMax || (96 << 20);
		this.stats = { reads: 0, bytes: 0, hits: 0, waits: 0, ms: 0 };
		this.dirs = null;
	}
	// parts straight from Cache Storage (the same lookup sw.js does), else through the service worker
	static async open(buildUrl, index, game) {
		let cache = null;
		try {
			const meta = await (await caches.open(`${game}-meta`)).match(`/games/${game}/__install.json`);
			const m = meta ? await meta.json() : null;
			if (m && m.cache && await caches.has(m.cache)) cache = await caches.open(m.cache);
		} catch { cache = null; }
		const parts = [];
		let start = 0;
		for (let n = 0; start < index.total; n++) {
			const url = new URL(`${buildUrl}assets.bin.part${n}`, location.href).href;
			const res = (cache && await cache.match(url)) || await fetch(url);
			if (!res || !res.ok) throw new Error("The game files aren't in this browser any more. Load your game file again on the game page.");
			const blob = await res.blob();
			parts.push({ blob, start, end: start + blob.size });
			start += blob.size;
		}
		if (start !== index.total) throw new Error('The game files in this browser are damaged. Load your game file again on the game page.');
		return new LazyAssetStore(index, parts);
	}
	read(off, size) {
		const pieces = [];
		for (const p of this.parts) {
			if (p.end <= off || p.start >= off + size) continue;
			pieces.push(p.blob.slice(Math.max(0, off - p.start), Math.min(p.blob.size, off + size - p.start)));
		}
		return new Blob(pieces).arrayBuffer().then((b) => new Uint8Array(b));
	}
	// start reading `path` and the files after it
	load(path) {
		const e = this.byPath.get(path);
		const list = this.index.files;
		let j = e.i, end = e.off + e.size;
		while (j + 1 < list.length && end - e.off < this.windowBytes) {
			const [p, off, size] = list[j + 1];
			if (off !== end || this.ahead.has(p) || this.inFlight.has(p) || size > this.windowBytes) break;
			j++; end = off + size;
		}
		const names = list.slice(e.i, j + 1);
		const t0 = performance.now();
		const done = this.read(e.off, end - e.off).then((bytes) => {
			this.stats.reads++; this.stats.bytes += bytes.length; this.stats.ms += performance.now() - t0;
			for (const [p, off, size] of names) {
				this.inFlight.delete(p);
				this.ahead.set(p, bytes.subarray(off - e.off, off - e.off + size));
				this.aheadBytes += size;
			}
			// too much read ahead and never asked for: drop the oldest
			for (const [p, b] of this.ahead) { if (this.aheadBytes <= this.aheadMax) break; this.ahead.delete(p); this.aheadBytes -= b.length; }
		}, (err) => { for (const [p] of names) this.inFlight.delete(p); console.warn('[angrybirds] read failed', path, err); });
		for (const [p] of names) this.inFlight.set(p, done);
		return done;
	}
	// sync: bytes (each read-ahead file is handed out once), null (no such file), or PENDING
	fetch = (path) => {
		const got = this.ahead.get(path);
		if (got) { this.ahead.delete(path); this.aheadBytes -= got.length; this.stats.hits++; return got.slice(); }
		if (!this.byPath.has(path)) return null;
		this.stats.waits++;
		if (!this.inFlight.has(path)) this.load(path);
		return PENDING;
	};
	// all reads asked for so far have finished
	idle() { return Promise.all([...this.inFlight.values()]); }
	get pending() { return this.inFlight.size; }
	listing() {
		if (this.dirs) return this.dirs;
		this.dirs = new Map();
		for (const p of this.byPath.keys()) {
			const parts = p.split('/');
			for (let i = 1; i < parts.length; i++) {
				const d = parts.slice(0, i).join('/');
				if (!this.dirs.has(d)) this.dirs.set(d, new Set());
				this.dirs.get(d).add(parts[i]);
			}
		}
		return this.dirs;
	}
	// AAssetManager: names directly inside assets/<dir>
	list = (dir) => { const s = this.listing().get(('assets/' + String(dir).replace(/^\/+|\/+$/g, '')).replace(/\/$/, '')); return s ? [...s] : []; };
	isDir = (path) => this.listing().has(path);
	get files() { return this.index.files.filter(([p]) => p.startsWith('files/')).map(([p, , size]) => [p, size]); }
	// the host pieces the Go! glue takes
	host() { return { fetch: this.fetch, list: this.list, isDir: this.isDir, files: this.files, onPending: () => {}, busy: () => this.inFlight.size > 0, store: this }; }
}
