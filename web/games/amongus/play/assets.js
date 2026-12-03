// The game file's contents for the Among Us rebuild, read from files/ (the
// builder's pack: manifest.json, textures, maps, sounds). Sprites become
// { tex, u0, v0, u1, v1, w, h, px, py } for Gfx.sprite.

const BASE = new URL("files/", location.href);

export async function loadAssets(gfx, onProgress = () => {}) {
	const res = await fetch(new URL("manifest.json", BASE));
	if (!res.ok) throw new Error(res.status === 404 ? "the game file isn't loaded in this browser." : `the game's files didn't load (HTTP ${res.status}).`);
	const manifest = await res.json();
	const textures = [];
	let done = 0;
	await Promise.all(manifest.textures.map(async (t, k) => {
		const blob = await (await fetch(new URL(t.file, BASE))).blob();
		const bmp = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
		textures[k] = gfx.texture(bmp, { nearest: !!t.nearest });
		bmp.close();
		onProgress(++done / manifest.textures.length);
	}));
	const sprites = new Map();
	// [texture, x, y, w, h (pixels, y up), ox, oy (quad corner from the pivot, pixels), pixels per unit,
	//  extra?: { mesh: [positions (units from the pivot), triangle indices], border: [l, b, r, t] pixels }]
	for (const [name, [ti, x, y, w, h, ox, oy, ppu, extra]] of Object.entries(manifest.sprites)) {
		const tex = textures[ti];
		const s = { name, tex, u0: x / tex.w, v0: y / tex.h, u1: (x + w) / tex.w, v1: (y + h) / tex.h, w: w / ppu, h: h / ppu, px: w ? -ox / w : 0, py: h ? -oy / h : 0, ppu };
		const mesh = extra?.mesh;
		if (extra?.border) s.border = extra.border;
		if (mesh) {
			// One [x, y, u, v] per triangle corner.
			const [pos, idx] = mesh, tris = new Float32Array(idx.length * 4);
			idx.forEach((i, k) => {
				const vx = pos[i * 2], vy = pos[i * 2 + 1];
				tris.set([vx, vy, (x + vx * ppu - ox) / tex.w, (y + vy * ppu - oy) / tex.h], k * 4);
			});
			s.tris = tris;
		}
		sprites.set(name, s);
	}
	// The game's fonts, for the HUD.
	await Promise.all(Object.entries(manifest.fonts || {}).map(async ([key, file]) => {
		const weight = /Black/i.test(key) ? "900" : /Bold/i.test(key) ? "700" : "400";
		try {
			const face = new FontFace("Barlow", await (await fetch(new URL(file, BASE))).arrayBuffer(), { weight });
			document.fonts.add(await face.load());
		} catch (e) { console.warn("font", key, e); }
	}));
	const crops = new Map(), screens = new Map();
	// The game's English text (StringNames id -> words).
	const strings = manifest.strings ? await (await fetch(new URL(manifest.strings, BASE))).json() : {};
	return {
		manifest, sprites, textures, strings,
		// Words by StringNames id, with {0}, {1}... filled in.
		str(id, ...args) { return String(strings[id] ?? "").replace(/\{(\d+)\}/g, (_, k) => args[k] ?? ""); },
		// A UI prefab's node tree (screens/<key>.json), loaded once.
		screen(key) {
			if (!screens.has(key)) screens.set(key, fetch(new URL(manifest.screens[key], BASE)).then((r) => r.json()));
			return screens.get(key);
		},
		sprite(name) { return sprites.get(name) || null; },
		// A sprite's pixels on their own, for the HTML parts of the HUD.
		spriteBitmap(name) {
			const entry = name && manifest.sprites[name];
			if (!entry) return Promise.resolve(null);
			if (!crops.has(name)) crops.set(name, (async () => {
				const [ti, x, y, w, h] = entry;
				const bmp = await createImageBitmap(await (await fetch(new URL(manifest.textures[ti].file, BASE))).blob());
				const crop = await createImageBitmap(bmp, x, bmp.height - y - h, w, h);
				bmp.close();
				return crop;
			})());
			return crops.get(name);
		},
		async json(file) { return (await fetch(new URL(file, BASE))).json(); },
		url(file) { return new URL(file, BASE).href; },
	};
}
