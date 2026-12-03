// Collects what the rebuild uses (sprites and their textures, animations,
// sounds, maps) into a pack folder: manifest.json plus files. The game file is
// this folder, zipped.
import { copyFileSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { num } from "./unity-yaml.mjs";

export class Packer {
	constructor(index, out) {
		this.index = index;
		this.out = out;
		this.textures = new Map(); // texture guid -> { k, file }
		this.sprites = {}; // key -> [tex, x, y, w, h, ox, oy, ppu]
		this.spriteKeys = new Map(); // sprite guid -> key
		this.usedNames = new Set();
		this.anims = {};
		this.sounds = {};
		this.maps = {};
		this.values = {};
		this.warnings = [];
		mkdirSync(join(out, "textures"), { recursive: true });
		mkdirSync(join(out, "sounds"), { recursive: true });
		mkdirSync(join(out, "maps"), { recursive: true });
	}

	texture(guid) {
		let t = this.textures.get(guid);
		if (t) return t.k;
		const src = this.index.file(guid);
		if (!src || !existsSync(src)) throw new Error(`missing texture ${guid}`);
		t = { k: this.textures.size, file: `textures/${this.textures.size}${extname(src)}`, src };
		copyFileSync(src, join(this.out, t.file));
		this.textures.set(guid, t);
		return t.k;
	}

	// A sprite by its asset guid; returns its key in the manifest (its name,
	// made unique) or null.
	sprite(ref) {
		const guid = ref?.guid;
		if (!guid) return null;
		if (this.spriteKeys.has(guid)) return this.spriteKeys.get(guid);
		// Unity's built-in resources (all-zero-ish guids) aren't in the export.
		if (!this.index.path(guid)) { this.spriteKeys.set(guid, null); this.warnings.push(`sprite ${guid} not in the export`); return null; }
		const doc = this.index.main(guid);
		if (!doc || doc.type !== "Sprite") { this.spriteKeys.set(guid, null); return null; }
		const d = doc.data, rd = d.m_RD;
		const tex = this.texture(rd.texture.guid);
		const tr = rd.textureRect, off = rd.textureRectOffset || {};
		const settings = num(rd.settingsRaw);
		if (settings & 1 && (settings >> 2) & 15) this.warnings.push(`sprite ${d.m_Name} is rotated in its atlas`);
		const rect = d.m_Rect, pivot = d.m_Pivot;
		const ox = num(off.x) - num(pivot.x) * num(rect.width), oy = num(off.y) - num(pivot.y) * num(rect.height);
		let key = d.m_Name || guid;
		for (let n = 2; this.usedNames.has(key); n++) key = `${d.m_Name}~${n}`;
		this.usedNames.add(key);
		const ppu = num(d.m_PixelsToUnits, 100);
		this.sprites[key] = [tex, num(tr.x), num(tr.y), num(tr.width), num(tr.height), round(ox), round(oy), ppu];
		// Extras: { mesh: [positions, indices], border: [left, bottom, right, top] (9-slice, pixels) }.
		const extra = {};
		const b = d.m_Border || {};
		if (num(b.x) || num(b.y) || num(b.z) || num(b.w)) extra.border = [num(b.x), num(b.y), num(b.z), num(b.w)];
		// Unity draws a sprite's own mesh, not its rectangle: a tight mesh leaves
		// out other art packed into the texture's empty corners.
		const mesh = spriteMesh(rd);
		// A plain quad on the rectangle's corners is just the rectangle (four
		// points can still be a tighter shape, like an open folder's flap).
		const x0 = ox / ppu, y0 = oy / ppu, x1 = x0 + num(tr.width) / ppu, y1 = y0 + num(tr.height) / ppu;
		const near = (v, a, b) => Math.abs(v - a) < 0.006 || Math.abs(v - b) < 0.006;
		const isRect = mesh && mesh.pos.length === 8 && mesh.idx.length === 6 && mesh.pos.every((v, i) => (i % 2 ? near(v, y0, y1) : near(v, x0, x1)));
		if (mesh && mesh.idx.length && !isRect) {
			const texSize = this.textureSize(rd.texture.guid);
			if (texSize && mesh.uv.some((v) => v !== 0)) {
				// The loader works UVs out from positions (some bundles store none);
				// check that matches where they're stored.
				let worst = 0;
				for (let i = 0; i < mesh.uv.length; i += 2) {
					worst = Math.max(worst, Math.abs(num(tr.x) + mesh.pos[i] * ppu - ox - mesh.uv[i] * texSize.w), Math.abs(num(tr.y) + mesh.pos[i + 1] * ppu - oy - mesh.uv[i + 1] * texSize.h));
				}
				if (worst > 0.6) this.warnings.push(`sprite ${d.m_Name}: mesh UVs off by ${worst.toFixed(2)} px`);
			}
			extra.mesh = [mesh.pos.map((v) => Math.round(v * 10000) / 10000), mesh.idx];
		}
		if (Object.keys(extra).length) this.sprites[key].push(extra);
		this.spriteKeys.set(guid, key);
		return key;
	}

	// A whole texture as a sprite (a line's material texture, which has no
	// sprite of its own), pivot in the middle; its key or null.
	wholeTexture(guid) {
		const k = "tex:" + guid;
		if (this.spriteKeys.has(k)) return this.spriteKeys.get(k);
		const size = this.index.file(guid) && this.textureSize(guid);
		if (!size) { this.spriteKeys.set(k, null); return null; }
		const tex = this.texture(guid);
		let key = this.index.path(guid)?.split("/").pop()?.replace(/\.\w+$/, "") || guid;
		for (let n = 2; this.usedNames.has(key); n++) key = key.replace(/~\d+$/, "") + `~${n}`;
		this.usedNames.add(key);
		this.sprites[key] = [tex, 0, 0, size.w, size.h, -size.w / 2, -size.h / 2, 100];
		this.spriteKeys.set(k, key);
		return key;
	}

	// A texture's pixel size, from its PNG header.
	textureSize(guid) {
		const src = this.index.file(guid);
		if (!src || extname(src).toLowerCase() !== ".png") return null;
		const head = readFileSync(src).subarray(16, 24);
		return { w: head.readUInt32BE(0), h: head.readUInt32BE(4) };
	}

	// A sprite asset by its path under Assets (e.g. "Sprite/ICON-PLAY.asset").
	spriteAt(path) {
		const guid = this.index.guid(path);
		if (!guid) { this.warnings.push(`no sprite at ${path}`); return null; }
		return this.sprite({ guid });
	}

	// An animation clip (read with readAnim) under a unique key, once per clip.
	anim(ref, read) {
		const guid = ref?.guid;
		if (!guid) return null;
		this.animKeys ||= new Map();
		if (this.animKeys.has(guid)) return this.animKeys.get(guid);
		const a = read(ref);
		let k = a?.name || null;
		if (a) {
			for (let n = 2; this.anims[k]; n++) k = `${a.name}~${n}`;
			this.anims[k] = a;
		}
		this.animKeys.set(guid, k);
		return k;
	}

	font(path, key) {
		const src = join(this.index.assets, path);
		if (!existsSync(src)) { this.warnings.push(`no font at ${path}`); return null; }
		mkdirSync(join(this.out, "fonts"), { recursive: true });
		const file = `fonts/${key}${extname(src)}`;
		copyFileSync(src, join(this.out, file));
		(this.fonts ||= {})[key] = file;
		return key;
	}

	sound(ref, name) {
		const src = ref?.guid && this.index.file(ref.guid);
		if (!src || !existsSync(src)) return null;
		const key = name || src.split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
		if (!this.sounds[key]) {
			const file = `sounds/${Object.keys(this.sounds).length}${extname(src)}`;
			copyFileSync(src, join(this.out, file));
			this.sounds[key] = file;
		}
		return key;
	}

	// A UI prefab's node tree (scripts/ui.mjs), as screens/<key>.json.
	screen(key, data) {
		mkdirSync(join(this.out, "screens"), { recursive: true });
		// A file name Windows allows (keys like "mg:WireMinigame").
		const file = `screens/${key.replace(/[^\w.-]/g, "_")}.json`;
		writeFileSync(join(this.out, file), JSON.stringify(data));
		(this.screens ||= {})[key] = file;
	}

	// Any other JSON file in the pack (e.g. the English strings).
	data(file, value) {
		mkdirSync(join(this.out, dirname(file)), { recursive: true });
		writeFileSync(join(this.out, file), JSON.stringify(value));
		return file;
	}

	map(id, data) {
		const file = `maps/${id}.json`;
		writeFileSync(join(this.out, file), JSON.stringify(data));
		this.maps[id] = file;
	}

	finish() {
		const textures = [...this.textures.values()].sort((a, b) => a.k - b.k).map((t) => ({ file: t.file }));
		writeFileSync(join(this.out, "manifest.json"), JSON.stringify({ format: 1, textures, sprites: this.sprites, anims: this.anims, sounds: this.sounds, maps: this.maps, fonts: this.fonts || {}, tmp: this.tmp || {}, screens: this.screens || {}, strings: this.strings || null, ui: this.ui || {}, values: this.values }));
		return { textures: textures.length, sprites: Object.keys(this.sprites).length, warnings: this.warnings };
	}
}

const round = (v) => Math.round(v * 1000) / 1000;

// A sprite's render mesh from m_RD: positions (sprite-local units, around the
// pivot), UVs (0..1) and triangle indices. Streams sit one after another,
// each starting on a 16-byte boundary; only float channels are read.
function spriteMesh(rd) {
	const vd = rd.m_VertexData, count = num(vd?.m_VertexCount);
	const hex = vd?._typelessdata, ib = rd.m_IndexBuffer;
	if (!count || typeof hex !== "string" || typeof ib !== "string") return null;
	const data = Buffer.from(hex, "hex"), chans = vd.m_Channels || [];
	const streams = [];
	chans.forEach((c, i) => {
		const dim = num(c.dimension) & 15;
		if (!dim) return;
		const s = num(c.stream);
		(streams[s] ||= { stride: 0, chans: [] }).chans.push({ i, offset: num(c.offset), dim, format: num(c.format) });
		streams[s].stride = Math.max(streams[s].stride, num(c.offset) + dim * 4);
	});
	let at = 0;
	for (const s of streams) {
		if (!s) continue;
		s.start = at;
		at = Math.ceil((at + s.stride * count) / 16) * 16;
	}
	const read = (channel, dims) => {
		const s = streams.find((st) => st?.chans.some((c) => c.i === channel));
		const c = s?.chans.find((ch) => ch.i === channel);
		if (!c || c.format !== 0) return null;
		const out = [];
		for (let v = 0; v < count; v++) for (let k = 0; k < dims; k++) out.push(data.readFloatLE(s.start + v * s.stride + c.offset + k * 4));
		return out;
	};
	const pos = read(0, 2), uv = read(4, 2);
	if (!pos || !uv) return null;
	const ibuf = Buffer.from(ib, "hex"), idx = [];
	for (let i = 0; i + 1 < ibuf.length; i += 2) idx.push(ibuf.readUInt16LE(i));
	return { pos, uv, idx };
}
