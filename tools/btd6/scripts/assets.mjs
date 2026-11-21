// The game's assets as one graph: bundles opened on demand, objects found
// by Addressables key (catalog.mjs) or by PPtr across files (CAB names).
import fs from "node:fs";
import path from "node:path";
import { Bundle } from "./unityfs.mjs";
import { SerializedFile } from "./serialized.mjs";
import { readCatalog } from "./catalog.mjs";

export class Assets {
	constructor(gameDir, variant = "Half") {
		this.gameDir = gameDir;
		this.variant = variant;
		this.catalog = readCatalog(gameDir);
		this.bundles = new Map(); // bundle file name -> Bundle
		this.files = new Map(); // CAB name -> SerializedFile
		this.cabBundle = null; // CAB name -> bundle file name (all bundles' headers)
		this.cache = new Map(); // "cab:pathID" -> value
	}
	bundle(name) {
		let b = this.bundles.get(name);
		if (!b) { b = new Bundle(this.catalog.bundlePath(name, this.variant)); this.bundles.set(name, b); }
		return b;
	}
	// every bundle's file list, once (about a second for all of them)
	indexCabs() {
		if (this.cabBundle) return this.cabBundle;
		this.cabBundle = new Map();
		const dir = path.join(this.gameDir, "BloonsTD6_Data", "StreamingAssets", "aa", "StandaloneWindows64");
		const names = new Set([...fs.readdirSync(path.join(dir, "Full")), ...fs.readdirSync(path.join(dir, this.variant))]);
		for (const name of names) {
			if (!name.endsWith(".bundle")) continue;
			const b = this.bundle(name);
			for (const n of b.nodes) if (n.flags & 4) this.cabBundle.set(n.name.toLowerCase(), name);
			if (this.bundles.size > 8) { b.close(); this.bundles.delete(name); }
		}
		return this.cabBundle;
	}
	// a SerializedFile by CAB name ("CAB-…", or "archive:/CAB-…/CAB-…")
	file(cab) {
		cab = cab.slice(cab.lastIndexOf("/") + 1);
		let sf = this.files.get(cab.toLowerCase());
		if (sf) return sf;
		const bname = this.indexCabs().get(cab.toLowerCase());
		if (!bname) return null; // built-in resources (unity default resources…)
		const b = this.bundle(bname);
		const node = b.nodes.find((n) => n.name.toLowerCase() === cab.toLowerCase());
		sf = new SerializedFile(b.file(node.name), this.gameDir);
		sf.bundle = b;
		this.files.set(cab.toLowerCase(), sf);
		return sf;
	}
	// the main file of a bundle and the object at a container path
	byKey(key) {
		const locs = this.catalog.find(key);
		if (!locs.length) return null;
		const { path: p, bundle } = locs[0];
		const b = this.bundle(bundle);
		for (const n of b.nodes) {
			if (!(n.flags & 4) || n.name.endsWith(".sharedAssets")) continue;
			const sf = this.file(n.name);
			if (!sf.container) {
				const ab = sf.ofClass(142)[0];
				sf.container = new Map();
				if (ab) for (const e of sf.read(ab).m_Container) if (!sf.container.has(e.first)) sf.container.set(e.first, e.second.asset);
			}
			const ptr = sf.container.get(p);
			if (ptr) return this.ref(sf, ptr);
		}
		return null;
	}
	// PPtr -> { sf, obj } (null for missing or built-in)
	ref(sf, ptr) {
		if (!ptr || ptr.m_PathID === 0n || ptr.m_PathID === undefined) return null;
		const target = ptr.m_FileID === 0 ? sf : this.file(sf.externals[ptr.m_FileID - 1].path);
		if (!target) return null;
		const obj = target.objects.get(ptr.m_PathID);
		return obj ? { sf: target, obj } : null;
	}
	read(r) {
		if (!r) return null;
		const k = `${r.sf.name}:${r.obj.pathID}`;
		let v = this.cache.get(k);
		if (v === undefined) { v = r.sf.read(r.obj); this.cache.set(k, v); }
		return v;
	}
	deref(sf, ptr) { return this.read(this.ref(sf, ptr)); }
	// a MonoBehaviour's script class ("Namespace.Class")
	scriptName(sf, mb) {
		const s = this.deref(sf, mb.m_Script);
		return s ? (s.m_Namespace ? `${s.m_Namespace}.${s.m_ClassName}` : s.m_ClassName) : "?";
	}
}
