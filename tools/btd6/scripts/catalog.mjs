// Reads the game's Addressables catalog (aa/catalog.bin, Addressables 2.x
// binary format) to turn the guids in the GameModel (tower displays,
// projectiles, icons, sounds…) into an asset path and its bundle.
//
// Format, as written by Addressables' BinaryStorageBuffer: an 8-int header
// (magic 0x0de38942, version, keys, ids, providers…), then objects found by
// byte offset. Arrays and plain strings have their byte length in the 4
// bytes before them. A string id with bit 30 set is a "dynamic" string: a
// linked list of {part, next} with the LAST part first, joined by "/" (asset
// paths, keys) or "." (type and provider names); bit 31 means UTF-16.
import fs from "node:fs";
import path from "node:path";

export function readCatalog(gameDir) {
	const aa = path.join(gameDir, "BloonsTD6_Data", "StreamingAssets", "aa");
	const b = fs.readFileSync(path.join(aa, "catalog.bin"));
	const u = (o) => b.readUInt32LE(o);
	if (u(0) !== 0x0de38942) throw new Error("catalog.bin: unknown format");
	const plain = (id) => { const o = id & 0x3fffffff; return b.toString(id & 0x80000000 ? "utf16le" : "latin1", o, o + u(o - 4)); };
	const str = (id, sep = "/") => {
		if (id === 0xffffffff) return null;
		if (!(id & 0x40000000)) return plain(id);
		const parts = [];
		for (let o = id & 0x3fffffff; o !== 0xffffffff; o = u(o + 4)) parts.push(plain(u(o)));
		return parts.reverse().join(sep);
	};
	const arr = (o) => o === 0xffffffff ? [] : Array.from({ length: u(o - 4) / 4 }, (_, i) => u(o + i * 4));
	const locs = new Map();
	const loc = (id) => {
		let l = locs.get(id);
		if (!l) {
			const dep = arr(u(id + 12));
			l = { key: str(u(id)), id: str(u(id + 4)), provider: str(u(id + 8), "."), deps: dep };
			locs.set(id, l);
		}
		return l;
	};
	const keysAt = u(8), n = u(keysAt - 4) / 8;
	const keys = new Map();
	for (let k = 0; k < n; k++) {
		const kn = u(keysAt + k * 8), set = u(keysAt + k * 8 + 4);
		if (str(u(u(kn) + 4), ".") !== "System.String") continue;
		keys.set(str(u(u(kn + 4))), set);
	}
	const bundleName = (id) => id.slice(Math.max(id.lastIndexOf("\\"), id.lastIndexOf("/")) + 1);
	return {
		keys,
		// key (guid or address) -> [{ path, bundle, deps: [bundle file names] }]
		find(key) {
			const set = keys.get(key);
			if (set === undefined) return [];
			return arr(set).map((i) => {
				const l = loc(i), deps = l.deps.map((d) => bundleName(loc(d).id));
				return { path: l.id, provider: l.provider, bundle: deps[0], deps };
			});
		},
		// the bundle file for a bundle name, in the Full or Half folder
		bundlePath(name, variant = "Half") {
			for (const v of [variant, "Full", "Half"]) { const p = path.join(aa, "StandaloneWindows64", v, name); if (fs.existsSync(p)) return p; }
			throw new Error(`no bundle ${name}`);
		},
	};
}
