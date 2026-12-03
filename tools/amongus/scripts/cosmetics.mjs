// The free cosmetics (hats, visors, skins: CosmeticData with Free set; no
// paid or DLC item is packed). Each item's look (its ViewData) and wardrobe
// picture (PreviewData) are Addressables, found through the game's content
// catalog (StreamingAssets/aa/catalog.json): asset guid -> the asset's path
// in the build, which the export keeps under AssetBundles/<bundle>/.
//   hats:   { id, name, preview, chip, main, back, leftMain, leftBack, inFront, noBounce, blocksVisors, match }
//   visors: { id, name, preview, chip, idle, left, behindHats, match }
//   skins:  { id, name, preview, chip, idle (a frame), eject (a frame), anims: { idle, walk, enterVent, exitVent }, match }
// Wardrobe order: displayOrder (None is -1, everything else 0), then file
// order; the game's own order beyond that isn't in the export.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { num } from "./unity-yaml.mjs";
import { readAnim } from "./anims.mjs";

const STEAM_CATALOG = "C:/Program Files (x86)/Steam/steamapps/common/Among Us/Among Us_Data/StreamingAssets/aa/catalog.json";
const REFERENCE = /\/CDN\/ReferenceData\/(Hats|Visors|Skins)\/.*\.asset$/;
const LANG = "AssetBundles/7f141724abcad6d7efeec430d63395b3/CDN/ReferenceData/Languages/English.tsv";

// home: the export's home folder (a catalog.json there wins over Steam's).
export function findCatalog(home) {
	for (const f of [process.env.AMONGUS_CATALOG, join(home, "catalog.json"), STEAM_CATALOG]) if (f && existsSync(f)) return f;
	return null;
}

// An Addressables catalog: key (a guid, an address...) -> internal ids.
// m_KeyDataString: per key a type byte then the key; m_BucketDataString: a
// count, then per bucket its key's offset, an entry count and the entries;
// m_EntryDataString: a count, then 7 int32 per entry, the internal id first.
export function readCatalog(file) {
	const c = JSON.parse(readFileSync(file, "utf8"));
	const keys = Buffer.from(c.m_KeyDataString, "base64"), buckets = Buffer.from(c.m_BucketDataString, "base64"), entries = Buffer.from(c.m_EntryDataString, "base64");
	const readKey = (o) => {
		const t = keys[o++];
		if (t === 0 || t === 1) { const n = keys.readInt32LE(o); return keys.toString(t === 0 ? "ascii" : "utf16le", o + 4, o + 4 + n); }
		return null; // (numbers and others: not needed)
	};
	const map = new Map();
	let o = 4;
	for (let b = 0, nb = buckets.readInt32LE(0); b < nb; b++) {
		const off = buckets.readInt32LE(o), cnt = buckets.readInt32LE(o + 4);
		const ids = [];
		for (let k = 0; k < cnt; k++) ids.push(c.m_InternalIds[entries.readInt32LE(4 + buckets.readInt32LE(o + 8 + k * 4) * 28)]);
		o += 8 + cnt * 4;
		const key = readKey(off);
		if (typeof key === "string") map.set(key, ids);
	}
	return map;
}

export function extractCosmetics(index, packer, catalogFile) {
	const empty = { hats: [], visors: [], skins: [] };
	if (!catalogFile) { packer.warnings.push("no Addressables catalog: no cosmetics"); return empty; }
	const catalog = readCatalog(catalogFile);
	// "Assets/Cosmetics/..." in the build is ".../AssetBundles/<bundle>/Cosmetics/..." in the export.
	const byTail = new Map();
	for (const p of index.byGuid.values()) { const m = /^AssetBundles\/[0-9a-f]{32}\/(.+)$/.exec(p); if (m && !byTail.has(m[1])) byTail.set(m[1], p); }
	const addressable = (ref) => {
		const id = ref?.m_AssetGUID && catalog.get(ref.m_AssetGUID)?.[0];
		const p = id && byTail.get(id.replace(/^Assets\//, ""));
		return p ? index.main(p)?.data : null;
	};
	const names = new Map();
	try {
		for (const line of readFileSync(join(index.assets, LANG), "utf8").split(/\r?\n/)) {
			const [k, v] = line.split("\t");
			if (k?.startsWith("Cosmetic.")) names.set(k.slice(9), v);
		}
	} catch { packer.warnings.push("no English.tsv: cosmetics unnamed"); }

	const found = { Hats: [], Visors: [], Skins: [] }, seen = new Set();
	for (const p of [...index.byGuid.values()].filter((p) => REFERENCE.test(p)).sort()) {
		const d = index.main(p)?.data;
		if (!d || num(d.Free) !== 1 || !d.ProductId || seen.has(d.ProductId)) continue;
		seen.add(d.ProductId);
		found[REFERENCE.exec(p)[1]].push(d);
	}
	const base = (d) => ({
		id: d.ProductId,
		name: names.get(d.ProductId) || d.m_Name,
		order: num(d.displayOrder),
		preview: packer.sprite(addressable(d.PreviewData)?.PreviewSprite),
		chip: [num(d.ChipOffset?.x), num(d.ChipOffset?.y)],
	});
	const sorted = (list) => list.sort((a, b) => a.order - b.order).map(({ order, ...rest }) => rest);
	const out = { hats: [], visors: [], skins: [] };
	for (const d of found.Hats) {
		const v = addressable(d.ViewDataRef);
		if (!v && d.ProductId !== "hat_NoHat") { packer.warnings.push(`hat ${d.ProductId}: no view data`); continue; }
		out.hats.push({
			...base(d),
			main: packer.sprite(v?.MainImage), back: packer.sprite(v?.BackImage),
			leftMain: packer.sprite(v?.LeftMainImage), leftBack: packer.sprite(v?.LeftBackImage),
			inFront: num(d.InFront) === 1, noBounce: num(d.NoBounce) === 1, blocksVisors: num(d.BlocksVisors) === 1,
			match: num(v?.MatchPlayerColor) === 1,
		});
	}
	for (const d of found.Visors) {
		const v = addressable(d.ViewDataRef);
		if (!v && d.ProductId !== "visor_EmptyVisor") { packer.warnings.push(`visor ${d.ProductId}: no view data`); continue; }
		out.visors.push({
			...base(d),
			idle: packer.sprite(v?.IdleFrame), left: packer.sprite(v?.LeftIdleFrame),
			behindHats: num(d.behindHats) === 1, match: num(v?.MatchPlayerColor) === 1,
		});
	}
	for (const d of found.Skins) {
		const v = addressable(d.ViewDataRef);
		if (!v && d.ProductId !== "skin_None") { packer.warnings.push(`skin ${d.ProductId}: no view data`); continue; }
		const anims = {};
		for (const [key, field] of [["idle", "IdleAnim"], ["walk", "RunAnim"], ["enterVent", "EnterVentAnim"], ["exitVent", "ExitVentAnim"]]) {
			const k = v && packer.anim(v[field], (ref) => readAnim(index, packer, ref));
			if (k) anims[key] = k;
		}
		out.skins.push({ ...base(d), idle: packer.sprite(v?.IdleFrame), eject: packer.sprite(v?.EjectFrame), anims, match: num(v?.MatchPlayerColor) === 1 });
	}
	return { hats: sorted(out.hats), visors: sorted(out.visors), skins: sorted(out.skins) };
}
