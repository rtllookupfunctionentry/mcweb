// Sprites: find each sprite's pixels (in its own texture or, when it is
// late-bound, in the SpriteAtlas named by its atlas tag), cut them out by the
// sprite's own mesh, and repack them into plain rectangle atlas pages so the
// game draws any sprite as one quad (all bloons in one instanced draw).
import { readTexture, toRGBA } from "./texture.mjs";

// The sprite's source: texture ref, pivot pixel, pixels per unit, the tight
// rect it covers, and its mesh as pixel coordinates (triangles).
export function spriteSource(A, ref) {
	const s = A.read(ref);
	let rd = s.m_RD, texRef = A.ref(ref.sf, rd.texture), from = ref.sf;
	if (!texRef) {
		const atlas = atlasFor(A, s.m_AtlasTags[0]);
		if (!atlas) throw new Error(`sprite ${s.m_Name}: no atlas ${s.m_AtlasTags[0]}`);
		const k = s.m_RenderDataKey;
		const e = atlas.data.m_RenderDataMap.find((x) => x.first.second === k.second && ["data[0]", "data[1]", "data[2]", "data[3]"].every((d) => x.first.first[d] === k.first[d]));
		if (!e) throw new Error(`sprite ${s.m_Name}: not in atlas ${atlas.data.m_Name}`);
		rd = { ...rd, ...e.second };
		from = atlas.sf;
		texRef = A.ref(from, e.second.texture);
	}
	if ((rd.settingsRaw >> 2) & 15) throw new Error(`sprite ${s.m_Name}: rotated packing not supported yet`);
	const ppu = rd.uvTransform.x, cx = rd.uvTransform.y, cy = rd.uvTransform.w;
	// mesh positions (sprite units, pivot at 0) -> source pixels
	const vd = s.m_RD.m_VertexData, data = vd.m_DataSize, ch = vd.m_Channels[0];
	let stride = 0;
	for (const c of vd.m_Channels) if (c.dimension && c.stream === 0) stride = Math.max(stride, c.offset + 4 * (c.dimension & 0xf));
	const pts = [];
	for (let v = 0; v < vd.m_VertexCount; v++) {
		const o = v * stride + ch.offset;
		pts.push([data.readFloatLE(o) * ppu + cx, data.readFloatLE(o + 4) * ppu + cy]);
	}
	const ib = s.m_RD.m_IndexBuffer, tris = [];
	for (let i = 0; i + 5 < ib.length; i += 6) tris.push([pts[ib.readUInt16LE(i)], pts[ib.readUInt16LE(i + 2)], pts[ib.readUInt16LE(i + 4)]]);
	const r = rd.textureRect;
	return { name: s.m_Name, texRef, ppu, cx, cy, rect: { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.width) - Math.floor(r.x), h: Math.ceil(r.y + r.height) - Math.floor(r.y) }, tris, border: s.m_Border, size: { w: s.m_Rect.width / ppu, h: s.m_Rect.height / ppu }, pivot: s.m_Pivot };
}

const atlases = new Map();
function atlasFor(A, tag) {
	if (atlases.has(tag)) return atlases.get(tag);
	const r = A.byKey(tag);
	const a = r && r.obj.classID === 687078895 ? { sf: r.sf, data: A.read(r) } : null;
	atlases.set(tag, a);
	return a;
}

function inTri(px, py, [a, b, c]) {
	const d = (p, q) => (px - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (py - q[1]);
	const d1 = d(a, b), d2 = d(b, c), d3 = d(c, a);
	return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

// Rectangle shelf packer over pages of `size`²; 2 px gutters filled by
// repeating the edge so filtering never picks up a neighbour.
export class SpritePages {
	constructor(A, size = 2048) { this.A = A; this.size = size; this.pages = []; this.sprites = []; this.decoded = new Map(); this.byKey = new Map(); }
	pixels(texRef) {
		const k = `${texRef.sf.name}:${texRef.obj.pathID}`;
		let t = this.decoded.get(k);
		if (!t) { t = toRGBA(readTexture(this.A, texRef)); this.decoded.set(k, t); }
		return t;
	}
	// -> index into this.sprites
	// group: 0 = the pages loaded at start (bloons, projectiles); a name =
	// pages of that group, which the page loads when one of their sprites is
	// first shown ("ui", "maps"); true = a page of its own (portraits, icons)
	add(ref, group = 0) {
		const solo = group === true;
		const key = `${ref.sf.name}:${ref.obj.pathID}`;
		if (this.byKey.has(key)) return this.byKey.get(key);
		const src = spriteSource(this.A, ref), { rect } = src, G = 2;
		const w = rect.w + 2 * G, h = rect.h + 2 * G;
		if (w > this.size || h > this.size) throw new Error(`sprite ${src.name} too big`);
		let page = solo ? null : this.pages.find((p) => !p.solo && (p.group || 0) === group && this.fits(p, w, h));
		if (solo) { page = { rgba: new Uint8Array(w * h * 4), x: 0, y: 0, shelf: 0, solo: true, w, h }; this.pages.push(page); }
		else if (!page) { page = { rgba: new Uint8Array(this.size * this.size * 4), x: 0, y: 0, shelf: 0, group }; this.pages.push(page); if (!this.fits(page, w, h)) throw new Error("pack"); }
		const S = page.solo ? page.w : this.size, SH = page.solo ? page.h : this.size;
		const ox = page.x, oy = page.y;
		page.x += w; page.shelf = Math.max(page.shelf, h);
		// copy covered pixels; clamp outside reads to the rect's edge
		// a solo sprite's texture isn't kept (it is only used once)
		const tex = solo ? toRGBA(readTexture(this.A, src.texRef)) : this.pixels(src.texRef);
		// a mesh that covers the whole rect (two triangles): straight row copies
		const full = src.tris.length === 2 && src.tris.flat().every((p) => (Math.abs(p[0] - rect.x) < 1 || Math.abs(p[0] - rect.x - rect.w) < 1) && (Math.abs(p[1] - rect.y) < 1 || Math.abs(p[1] - rect.y - rect.h) < 1));
		if (full) {
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
				const sx = Math.min(Math.max(rect.x + x - G, rect.x), rect.x + rect.w - 1), sy = Math.min(Math.max(rect.y + y - G, rect.y), rect.y + rect.h - 1);
				if (sx < 0 || sy < 0 || sx >= tex.w || sy >= tex.h) continue;
				const si = (sy * tex.w + sx) * 4, di = ((oy + y) * S + ox + x) * 4;
				page.rgba[di] = tex.rgba[si]; page.rgba[di + 1] = tex.rgba[si + 1]; page.rgba[di + 2] = tex.rgba[si + 2]; page.rgba[di + 3] = tex.rgba[si + 3];
			}
		} else {
			// which of the rect's pixels the mesh covers, triangle by triangle over
			// its bounds, then grown by one (a pixel just outside still matters for
			// filtering); the gutter repeats the edge, as the clamped reads do
			const rw = rect.w, rh = rect.h, cov = new Uint8Array(rw * rh), keep = new Uint8Array(rw * rh);
			for (const t of src.tris) {
				const x0 = Math.max(0, Math.floor(Math.min(t[0][0], t[1][0], t[2][0])) - rect.x - 1), x1 = Math.min(rw - 1, Math.ceil(Math.max(t[0][0], t[1][0], t[2][0])) - rect.x + 1);
				const y0 = Math.max(0, Math.floor(Math.min(t[0][1], t[1][1], t[2][1])) - rect.y - 1), y1 = Math.min(rh - 1, Math.ceil(Math.max(t[0][1], t[1][1], t[2][1])) - rect.y + 1);
				for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!cov[y * rw + x] && inTri(rect.x + x + 0.5, rect.y + y + 0.5, t)) cov[y * rw + x] = 1;
			}
			for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
				const i = y * rw + x;
				keep[i] = cov[i] || (x > 0 && cov[i - 1]) || (x < rw - 1 && cov[i + 1]) || (y > 0 && cov[i - rw]) || (y < rh - 1 && cov[i + rw]) ? 1 : 0;
			}
			for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
				const lx = Math.min(Math.max(x - G, 0), rw - 1), ly = Math.min(Math.max(y - G, 0), rh - 1), sx = rect.x + lx, sy = rect.y + ly;
				if (!keep[ly * rw + lx] || sx < 0 || sy < 0 || sx >= tex.w || sy >= tex.h) continue;
				const si = (sy * tex.w + sx) * 4, di = ((oy + y) * S + ox + x) * 4;
				page.rgba[di] = tex.rgba[si]; page.rgba[di + 1] = tex.rgba[si + 1]; page.rgba[di + 2] = tex.rgba[si + 2]; page.rgba[di + 3] = tex.rgba[si + 3];
			}
		}
		const idx = this.sprites.length;
		// quad in sprite units around the pivot, and its UVs in the page
		this.sprites.push({
			name: src.name, page: this.pages.indexOf(page),
			quad: [(rect.x - src.cx) / src.ppu, (rect.y - src.cy) / src.ppu, (rect.x + rect.w - src.cx) / src.ppu, (rect.y + rect.h - src.cy) / src.ppu],
			uv: [(ox + G) / S, (oy + G) / SH, (ox + G + rect.w) / S, (oy + G + rect.h) / SH],
			ppu: src.ppu, size: [src.size.w, src.size.h], pivot: [src.pivot.x, src.pivot.y], border: [src.border.x, src.border.y, src.border.z, src.border.w],
		});
		this.byKey.set(key, idx);
		return idx;
	}
	fits(p, w, h) {
		if (p.x + w > this.size) { p.y += p.shelf; p.x = 0; p.shelf = 0; }
		return p.y + h <= this.size;
	}
}
