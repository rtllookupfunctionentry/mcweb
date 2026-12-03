// The player's songs. The launcher's Songs window adds them, and every file is
// kept in this browser's IndexedDB.
// The game sees them under /songs in its memory file system, except that
// audio files are tiny stand-ins naming their database key: the browser
// decodes the real file straight from the database (see yargaudio.jslib),
// so song audio never fills the game's memory.
const STREAMED = /\.(ogg|opus|mp3|wav)$/i;
const encoder = new TextEncoder();

export async function openSongStore(name) {
	const db = await new Promise((resolve, reject) => {
		const open = indexedDB.open(name, 1);
		open.onupgradeneeded = () => open.result.createObjectStore("files");
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
	const run = (mode, work) => new Promise((resolve, reject) => {
		const tx = db.transaction("files", mode);
		const request = work(tx.objectStore("files"));
		tx.oncomplete = () => resolve(request?.result);
		tx.onerror = tx.onabort = () => reject(tx.error);
	});
	return {
		keys: () => run("readonly", (s) => s.getAllKeys()),
		// Every key and file together, in one go (a file here is a reference: its bytes aren't read yet)
		async all() {
			const db2 = db.transaction("files", "readonly").objectStore("files");
			const [keys, files] = await Promise.all([
				new Promise((ok, bad) => { const r = db2.getAllKeys(); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }),
				new Promise((ok, bad) => { const r = db2.getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }),
			]);
			return { keys, files };
		},
		get: (key) => run("readonly", (s) => s.get(key)),
		put: (key, blob) => run("readwrite", (s) => s.put(blob, key)),
		// Everything whose key starts with the prefix.
		remove: (prefix) => run("readwrite", (s) => s.delete(IDBKeyRange.bound(prefix, prefix + "\uffff"))),
		// Used by the audio layer.
		async read(key) {
			const blob = await this.get(key);
			if (!blob) throw new Error("Song file is missing: " + key);
			return blob.arrayBuffer();
		},
	};
}

function writeFile(module, path, bytes) {
	const parts = path.split("/").filter(Boolean);
	const name = parts.pop();
	let parent = "/";
	for (const part of parts) {
		try { module.FS_createPath(parent, part, true, true); } catch {}
		parent = (parent === "/" ? "" : parent) + "/" + part;
	}
	// A file added again keeps its old copy until the game is reloaded (no unlink here).
	try { module.FS_createDataFile(parent, name, bytes, true, true, true); } catch (error) { console.warn("[guitarhero] kept", parent + "/" + name, error); }
}
export { writeFile };

// A file the game opens is read from the browser's storage then, not copied into the game's memory
// when it starts: a big library would fill a small device. The game lets go of what it read once a
// scan has finished (YargLazyPurge). Needs the game's file system (Module.YARG_FS, game build 3).
const dropped = [];
self.yargLazy = { purge: () => { for (const drop of dropped) drop(); } };

function readNow(url) {
	const xhr = new XMLHttpRequest();
	xhr.open("GET", url, false);
	// (binary, as text one character a byte: the way to read a file synchronously on the page's own thread)
	xhr.overrideMimeType("text/plain; charset=x-user-defined");
	xhr.send();
	const text = xhr.responseText;
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 255;
	return bytes;
}

function writeLazy(module, path, file) {
	const FS = module.YARG_FS;
	writeFile(module, path, new Uint8Array(0));
	const node = FS.lookupPath(path).node;
	node.usedBytes = file.size;
	const url = URL.createObjectURL(file);
	let bytes = null;
	Object.defineProperty(node, "contents", {
		configurable: true,
		get: () => (bytes ||= readNow(url)),
		set: (value) => { bytes = value; },
	});
	dropped.push(() => { bytes = null; });
}

function mountOne(module, key, file) {
	// The game's song cache rejects a chart whose modified time changed, so each
	// file keeps its own. The memory file system stamps new files with Date.now().
	const now = Date.now;
	Date.now = () => file.lastModified || 0;
	try {
		if (STREAMED.test(key)) writeFile(module, "/songs/" + key, encoder.encode("YARGIDB1\n" + key));
		else if (module.YARG_FS) writeLazy(module, "/songs/" + key, file);
		else return file.arrayBuffer().then((buffer) => writeFile(module, "/songs/" + key, new Uint8Array(buffer))); // (an older game build)
	} finally {
		Date.now = now;
	}
}

export async function mountSongs(module, store) {
	const { keys, files } = await store.all();
	const mounted = [];
	for (let i = 0; i < keys.length; i++) {
		if (keys[i].endsWith("/.library")) continue;
		const wait = mountOne(module, keys[i], files[i]);
		if (wait) await wait;
		mounted.push(keys[i]);
	}
	return mounted;
}
