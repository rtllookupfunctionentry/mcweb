// Saves: the files a game writes under its Android data folders, kept in IndexedDB.
// One database per MC-Web account on this device ("mcweb-<account>:angrybirds", the same
// prefix scheme as the Brotato page), one record per file, keyed "<game>:<path>".
const STORE = 'files';

function req(r) { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }

export async function mountSaves(emu, saves, { filesDir, dataDir, cacheDir }, onSave) {
	const files = filesDir + '/';
	const data = dataDir && dataDir + '/';
	const cache = cacheDir && cacheDir + '/';
	const keyFor = (path) => {
		if (path.endsWith('.tmp')) return null;
		if (path.startsWith(files)) return path.slice(files.length);
		// Go! keeps save_guest.dat and its backup next to files/, under ApplicationInfo.dataDir.
		if (data && path.startsWith(data) && (!cache || !path.startsWith(cache))) return path;
		return null;
	};
	emu.vfsRoot(dataDir || filesDir);
	for (const [key, bytes] of await saves.loadAll()) {
		const path = key.startsWith('/') ? key : files + key;
		// Keep old relative keys for files/ and absolute keys for the rest of Go!'s data.
		if (keyFor(path) === key) { emu.vfsPut(path, bytes); onSave?.(path, bytes); }
	}
	emu.onFileSaved = (path, bytes) => {
		const key = keyFor(path);
		if (key) saves.put(key, bytes);
		onSave?.(path, bytes);
	};
}

export class SaveStore {
	static async open(account, game) {
		const s = new SaveStore();
		s.game = game;
		s.name = `mcweb-${account || '0'}:angrybirds`;
		const open = indexedDB.open(s.name, 1);
		open.onupgradeneeded = () => {
			const db = open.result;
			if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE).createIndex('at', 'at');
		};
		s.db = await req(open);
		s.db.onversionchange = () => s.db.close();
		return s;
	}
	// [[path, bytes]] of this game's saved files
	async loadAll() {
		const tx = this.db.transaction(STORE, 'readonly'), store = tx.objectStore(STORE);
		const lo = this.game + ':', hi = this.game + ';';
		const range = IDBKeyRange.bound(lo, hi, false, true);
		const [keys, vals] = await Promise.all([req(store.getAllKeys(range)), req(store.getAll(range))]);
		return keys.map((k, i) => [k.slice(lo.length), vals[i].data]);
	}
	// bytes = null deletes. Writes go out in order; `flushed` resolves when all are in.
	put(path, bytes) {
		const key = `${this.game}:${path}`;
		this.last = (this.last || Promise.resolve()).then(async () => {
			const tx = this.db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
			if (bytes) store.put({ data: bytes, at: Date.now() }, key); else store.delete(key);
			await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
		}).catch((e) => console.warn('[angrybirds] save failed', path, e));
		return this.last;
	}
	flushed() { return this.last || Promise.resolve(); }
	close() { this.db.close(); }
}
