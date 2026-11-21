// Builds the BTD6 pack from the player's own game folder: the game's
// numbers (sim_model.bytes, decoded with the player's own game code), round
// sets and modes, maps, and the displays (prefabs) with their meshes,
// textures, materials and sprites. No sounds (the rebuild has none). Nothing
// is downloaded.
//   node tools/btd6/build-pack.mjs [--game DIR] [--out DIR] [--variant Half|Full]
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { Assets } from "./scripts/assets.mjs";
import { decodeSimModel } from "./scripts/simmodel.mjs";
import { Subgraph } from "./scripts/modelpack.mjs";
import { Packer } from "./scripts/packer.mjs";
import { exportMap, exportScene } from "./scripts/map.mjs";
import { UiExporter } from "./scripts/ui.mjs";
import { exportCoop } from "./scripts/coop.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const GAME = arg("--game", "C:/Program Files (x86)/Steam/steamapps/common/BloonsTD6");
const OUT = path.resolve(arg("--out", path.join(process.env.USERPROFILE || ".", ".mcweb", "btd6", "pack")));
const VARIANT = arg("--variant", "Half");
const MAPS = arg("--maps", "all"); // map ids ("Tutorial,InTheLoop") or "all"
const TOWERS = arg("--towers", "all"); // tower baseIds whose displays are packed, or "all"
const t0 = Date.now();
const say = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "model", "towers"), { recursive: true });
const A = new Assets(GAME, VARIANT);
const P = new Packer(A, OUT);
const bundleNamed = (prefix) => {
	const dir = path.join(GAME, "BloonsTD6_Data", "StreamingAssets", "aa", "StandaloneWindows64", "Full");
	const f = fs.readdirSync(dir).find((n) => n.startsWith(prefix));
	if (!f) throw new Error(`no bundle ${prefix}*`);
	return f;
};
const mainFile = (bundle) => { const b = A.bundle(bundle); return A.file(b.nodes.find((n) => n.flags & 4 && !n.name.endsWith(".sharedAssets")).name); };
const containerOf = (sf) => new Map(A.read({ sf, obj: sf.ofClass(142)[0] }).m_Container.map((e) => [e.first, A.ref(sf, e.second.asset)]));

// ---- the GameModel ----
const gmSf = mainFile(bundleNamed("game_model_assets_all_"));
const simBytes = A.read({ sf: gmSf, obj: gmSf.ofClass(49).find((o) => A.read({ sf: gmSf, obj: o }).m_Name === "sim_model") }).m_Script;
const { m, typeOf, root } = decodeSimModel(simBytes, GAME);
say(`model: ${m.length} objects`);
const gm = m[root];
const core = new Subgraph(m, typeOf);
for (const k of ["bloons", "upgrades", "towerSet", "heroSet", "freeplayGroups", "buffIndicatorModels", "towerTierRestrictions", "paragonDegreeDataModel", "geraldoItemModels", "behaviors"]) if (gm[k]) core.root(k, gm[k].$ref);
// towers by baseId, one file each; the core lists their tier sets
const byBase = new Map();
for (const r of m[gm.towers.$ref]) { const t = m[r.$ref]; (byBase.get(t.baseId) || byBase.set(t.baseId, []).get(t.baseId)).push(r.$ref); }
const towerIndex = {};
for (const [base, list] of byBase) {
	const g = new Subgraph(m, typeOf);
	g.roots.towers = list.map((i) => g.add(i));
	const file = `model/towers/${base}.json`;
	fs.writeFileSync(path.join(OUT, file), g.json());
	towerIndex[base] = { file, tiers: list.map((i) => m[i].tiers.$ref ? m[m[i].tiers.$ref].join("") : "000"), cost: m[list[0]].cost };
}
core.roots.towerFiles = towerIndex;
// powers: the ones every player can buy with Monkey Money (the power set, less
// the one an achievement unlocks, the hidden event ones, the free collab ones
// and those of a mode of their own: Frontier's potions), in one file
const powerIds = m[gm.powerSet.$ref].map((r) => m[r.$ref].powerId);
const powerList = m[gm.powers.$ref].map((r) => r.$ref).filter((i) => powerIds.includes(m[i]._name) && !m[i].isHidden && !m[i].linkedToAchievement && m[i].cost > 0 && !m[i].availableInMode);
{
	const g = new Subgraph(m, typeOf);
	g.roots.powers = powerList.map((i) => g.add(i));
	fs.writeFileSync(path.join(OUT, "model", "powers.json"), g.json());
}
fs.writeFileSync(path.join(OUT, "model", "core.json"), core.json());
say(`model files: core + ${byBase.size} towers`);

// ---- rounds, income sets, modes ----
const gd = containerOf(mainFile(bundleNamed("game_data_assets_all_")));
const data = { roundSets: {}, incomeSets: {}, modes: {} };
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : ArrayBuffer.isView(x) ? Array.from(x) : k === "m_GameObject" || k === "m_Script" ? undefined : x)));
for (const [p, r] of gd) {
	const name = p.slice(p.lastIndexOf("/") + 1).replace(/\.asset$/, "");
	if (p.startsWith("Assets/Data/RoundSets/") && !p.includes("/Mergable/")) data.roundSets[name] = plain(A.read(r));
	else if (p.startsWith("Assets/Data/IncomeSets/")) data.incomeSets[name] = plain(A.read(r));
	else if (p.startsWith("Assets/Data/GameplayMods/")) {
		const d = A.read(r);
		data.modes[name] = d.mutatorMods.map((x) => plain(d.references[x.rid.toString()]));
	}
}
fs.writeFileSync(path.join(OUT, "data.json"), JSON.stringify(data));
say(`data: ${Object.keys(data.roundSets).length} round sets, ${Object.keys(data.modes).length} modes`);

// ---- camera (Global.unity) ----
const ui = A.bundle(bundleNamed("ui_scenes_all_"));
let camera = null;
for (const n of ui.nodes.filter((x) => x.flags & 4 && !x.name.endsWith(".sharedAssets"))) {
	const sf = A.file(n.name);
	for (const o of sf.ofClass(20)) {
		const c = sf.read(o), go = A.deref(sf, c.m_GameObject);
		if (go.m_Name !== "Scene" || !c.orthographic) continue;
		const tr = A.read(go.m_Component.map((x) => A.ref(sf, x.component)).find((r) => r.obj.classID === 4));
		camera = { size: c["orthographic size"], near: c["near clip plane"], far: c["far clip plane"], rot: [tr.m_LocalRotation.x, tr.m_LocalRotation.y, tr.m_LocalRotation.z, tr.m_LocalRotation.w], pos: [tr.m_LocalPosition.x, tr.m_LocalPosition.y, tr.m_LocalPosition.z] };
	}
	if (camera) break;
}
say(`camera: ${JSON.stringify(camera)}`);

// ---- the game's own lists (GameData.asset): the maps in map-select order, ranks ----
const gdRef = A.byKey("bcf1fac1876db4089902b4a02350b048"), gdata = A.read(gdRef), gdField = (k) => A.read(A.ref(gdRef.sf, gdata[k]));
const mapList = gdField("mapSet").Maps.items.filter((x) => !x.isDebug && !x.isBrowserOnly);
const ranks = gdField("rankInfo").rankInfo.map((x) => [Number(x.totalXpNeeded), x.levelUnlockString]);

// ---- maps ----
const maps = {};
for (const mp of mapList) {
	if (MAPS !== "all" && !MAPS.split(",").includes(mp.id)) continue;
	const name = mp.id.toLowerCase().replace(/#/g, "-");
	const md = exportMap(A, P, bundleNamed(`map_${name}_scenes_all_`));
	fs.writeFileSync(path.join(OUT, `map_${name}.json`), JSON.stringify(md));
	maps[mp.id] = `map_${name}.json`;
	say(`map ${mp.id}: ${md.paths.length} paths (${md.paths.map((p) => p.points.length).join("+")} points), ${md.areas.length} areas, graph ${md.graph}`);
}

// ---- displays: bloons (all of them, with their damage states) ----
let nb = 0;
for (const r of m[gm.bloons.$ref]) {
	const b = m[r.$ref];
	P.display(b.display);
	for (const s of b.damageDisplayStates?.$ref ? m[b.damageDisplayStates.$ref] : []) { const d = s.$ref ? m[s.$ref] : s; if (d?.displayPath?.guidRef ?? d?.displayPath) P.display(d.displayPath.guidRef ?? d.displayPath); }
	nb++;
}
say(`displays: ${nb} bloons, ${P.index.graphs.length} graphs, ${P.index.meshes.length} meshes, ${P.index.textures.length} textures, ${P.sprites.sprites.length} sprites`);

// ---- displays: towers (every tier), their projectiles and effects ----
// any 32-hex guid in a tower file's display/assetId fields that is a prefab
const GUID = /^[0-9a-f]{32}$/;
let nt = 0;
const walkDisplays = (list) => {
	const seen = new Set(), walk = (i) => {
		if (i == null || seen.has(i)) return;
		seen.add(i);
		const visit = (v) => {
			if (!v || typeof v !== "object") return;
			if ("$ref" in v) return walk(v.$ref);
			if (Array.isArray(v)) return v.forEach(visit);
			for (const [k, x] of Object.entries(v)) {
				// SetSpriteFromPierce: a display per pierce left (Road Spikes' piles)
				if (k === "sprites" && x && typeof x === "object") {
					const list = "$ref" in x ? m[x.$ref] : x;
					if (Array.isArray(list)) for (const s of list) if (typeof s === "string" && GUID.test(s)) P.display(s);
					continue;
				}
				const g = typeof x === "string" ? x : x && typeof x === "object" && typeof x.guidRef === "string" ? x.guidRef : null;
				if (g && GUID.test(g) && /display|asset|prefab/i.test(k)) P.display(g);
				else visit(x);
			}
		};
		visit(m[i]);
	};
	for (const i of list) walk(i);
};
for (const [base, list] of byBase) {
	if (TOWERS !== "all" && !TOWERS.split(",").includes(base)) continue;
	walkDisplays(list);
	nt++;
}
// (the powers' towers, track items and effects)
walkDisplays(powerList);
// (Geraldo's shop items: their towers, projectiles and effects)
walkDisplays(gm.geraldoItemModels ? m[gm.geraldoItemModels.$ref].map((r) => r.$ref) : []);
say(`displays: ${nt} towers, ${P.index.graphs.length} graphs, ${P.index.meshes.length} meshes, ${P.index.textures.length} textures, ${P.sprites.sprites.length} sprites`);

// ---- screens: the game's uGUI prefabs and scenes, its English text, icons ----
const U = new UiExporter(A, P);
for (const [n, g] of [["MainHudLeftAlign", "4613a03cd3ab7d5458eb2fc1a26833b8"], ["MainHudRightAlign", "55d0df59ec4cea34e8cbeef3251df512"], ["RightPanel", "be67c757bd99a5d428dfb70a9d08f1ea"], ["TowerSelectionMenu", "5bebb1e58edde404ca4409600a25f239"], ["AbilitiesPanel", "808db95169183704689e29ad40ddf3d7"], ["TowerTheme", "4fbe249dbd179c146a30b56e3d91a50d"], ["PowersMenu", "0e2f9c80d3ea4e443b352248ab04170e"], ["RemovablePanel", "94c980143b799ef4c89c358fc0148db7"], ["ParagonConfirmationPopup", "84f380ec48d089d4aa3b0cfa84080398"], ["StorePopup", "ba0ea6e4b7cb89d4e821f561dcfb8951"], ["PopupBackground", "5a683a7efdb662149a4e2b908dcd9800"], ["GeraldoShop", "09a7d4a360dbb1b40bfa660b1b528f00"], ["CoopManager", "2287a63a65369184ba7dc308cc0dbc6a"], ["TSMThemeGeraldo", "519b9bc1980ab9f4ab1e88f68570dda9"]]) U.prefab(n, g);
U.sub("TowerButton", "ShopMenu.towerButtonPrefab");
const sceneCab = new Map(A.file(ui.nodes.find((x) => x.name.endsWith(".sharedAssets")).name).read(A.file(ui.nodes.find((x) => x.name.endsWith(".sharedAssets")).name).ofClass(142)[0]).m_SceneHashes.map((e) => [e.first.slice(e.first.lastIndexOf("/") + 1, -6), e.second]));
for (const s of ["TitleScreenUI", "MainMenuUi", "MapSelectUI", "DifficultySelectUI", "ModeSelectUI", "VictoryUI", "DefeatUI", "PauseScreenUI", "SettingsUI", "CommonBackgroundUI", "CommonForegroundUI", "HeroDetailsUI", "KnowledgeMainUI", "KnowledgeSkillTreeUI", "MonkeySelectUI", "TowerUpgradesUI", "LoadingUI", "LevelUpUI", "LevelUpMonkeyMoneyUI", "LevelUpKnowledgeUnlockUI", "LevelUpTowerUnlockUI", "HeroInGameUI", "Popups", "InstaPowersCollectionUI", "InstaTowerUI", "StoreUI", "TrophyStoreUI", "PlaySocialUI", "CoopLobbyUI", "CoopJoinMatchUI", "CoopMapSelectUI", "CoopQuickMatchUI", "CoopVictoryUI", "CoopDefeatUI", "RewardsUI"]) if (sceneCab.has(s)) U.scene(s, sceneCab.get(s));
// co-op: the areas each player can build in, by the maps' division type (scripts/coop.mjs)
P.index.coop = exportCoop(A, A.file(sceneCab.get("Global")));
say(`co-op areas: ${Object.keys(P.index.coop || {}).length} division types`);
// the buttons those screens fill in at runtime
for (const [n, k] of [["UpgradeButton", "UpgradeScreen.upgradePrefab"], ["HeroButton", "HeroUpgradeDetails.heroButtonPrefab"], ["KnowledgeSkillBtn", "KnowledgeSkillTree.knowledgeSkillBtnPrefab"], ["PowerButton", "PowersMenu.powerButtonPrefab"], ["PowerSelectButton", "PowersSelectScreen.powerButtonPrefab"], ["ProductTemplateSmall", "StoreScreen.productButtonSmallPrefab"], ["ProductTemplateLarge", "StoreScreen.productButtonLargePrefab"], ["LegendLargeProductPanel", "StoreScreen.legendsLargePrefab"], ["LegendExtraLargeProductPanel", "StoreScreen.legendsExtraLargePrefab"]]) U.sub(n, k);
const nStrings = U.strings(bundleNamed("localization_assets_all_"));
// shop icons and portraits, and every upgrade's icon
const towerIcons = {};
// (portraits by tier set: "000", "300", "025"…)
const keyOf = (v) => (v && typeof v === "object" ? v.guidRef : v);
for (const r of [...m[gm.towerSet.$ref], ...m[gm.heroSet.$ref]]) {
	const d = m[r.$ref], list = byBase.get(d.towerId);
	if (!list) continue;
	const t = m[list[0]], tiers = {}, insta = {};
	for (const i of list) {
		const k = m[i].tiers?.$ref ? m[m[i].tiers.$ref].join("") : String(m[i].tier ?? "000");
		tiers[k] = U.spriteKey(keyOf(m[i].portrait));
		// (its Insta Monkey's icon, on pages of their own: loaded when the Insta screens open)
		if (m[i].instaIcon) insta[k] = U.spriteKey(keyOf(m[i].instaIcon), "insta");
	}
	towerIcons[d.towerId] = { icon: U.spriteKey(keyOf(t.icon)), portrait: U.spriteKey(keyOf(t.portrait)), tiers, insta };
}
for (const r of m[gm.upgrades.$ref]) U.spriteKey(keyOf(m[r.$ref].icon));
// every ability's icon (the ability bar; most aren't an upgrade's)
for (let i = 0; i < m.length; i++) if (/.AbilityModel$/.test(typeOf[i] || "") && m[i].icon) U.spriteKey(keyOf(m[i].icon));
// Geraldo's shop items' icons (and the ones they change to at higher levels)
for (const r of gm.geraldoItemModels ? m[gm.geraldoItemModels.$ref] : []) {
	const it = m[r.$ref];
	U.spriteKey(keyOf(it.defaultIcon));
	for (const s of it.defaultIconSwaps?.$ref != null ? m[it.defaultIconSwaps.$ref] || [] : []) U.spriteKey(keyOf(s));
}
// the power towers' own ability icons (Tech Bot's Link, Unlink, Ambush Tech)
{
	const seen = new Set(), visit = (v) => {
		if (!v || typeof v !== "object") return;
		if ("$ref" in v) { if (!seen.has(v.$ref)) { seen.add(v.$ref); visit(m[v.$ref]); } return; }
		if (Array.isArray(v)) return v.forEach(visit);
		for (const [k, x] of Object.entries(v)) if (k === "icon") U.spriteKey(keyOf(x)); else visit(x);
	};
	for (const i of powerList) if (m[i].tower?.$ref != null) visit(m[i].tower);
}
P.index.ui.towerIcons = towerIcons;
// each hero's round icon (UI/HeroIcons/HeroIcon<Name>.png; skins are longer names)
const assetPaths = [];
for (const k of A.catalog.keys.keys()) if (/^[0-9a-f]{32}$/.test(k)) for (const e of A.catalog.find(k)) assetPaths.push([k, e.path]);
const heroIconFiles = assetPaths.map(([k, p]) => [k, /UI\/HeroIcons\/HeroIcon(\w+)\.png$/.exec(p)?.[1]]).filter(([, n]) => n);
P.index.ui.heroIcons = {};
for (const r of m[gm.heroSet.$ref]) {
	const id = m[r.$ref].towerId;
	// (HeroIconChurchill: CaptainChurchill's file drops "Captain")
	const f = heroIconFiles.find(([, n]) => n.toLowerCase() === id.toLowerCase()) || heroIconFiles.find(([, n]) => id.endsWith(n));
	if (f) P.index.ui.heroIcons[id] = U.spriteKey(f[0], true);
}
// heroes for the Heroes screen: the Monkey Money price and the rank that shows
// it (HeroDetailsModel), and the default skin's banner, tint and level 1
// portrait (SkinsData)
const heroInfo = {};
for (const r of m[gm.heroSet.$ref]) { const h = m[r.$ref]; heroInfo[h.towerId] = { mm: h.monkeyMoneyCost, rank: h.visiblePlayerLevel }; }
{
	const sr = A.ref(gdRef.sf, gdata.skinsData), skins = A.read(sr);
	for (const p of skins.SkinList.items) {
		const r = A.ref(sr.sf, p);
		if (!r) continue;
		const s = A.read(r), h = heroInfo[s.baseTowerName];
		if (!h || !s.isDefaultTowerSkin) continue;
		const c = s.backgroundColourTintOverride;
		h.banner = U.spriteKey(s.backgroundBanner?.guidRef, true);
		h.tint = c ? [c.r, c.g, c.b, c.a] : null;
		const lv1 = s.StorePortraitsContainer?.items?.find((e) => e.levelTxt === "1");
		h.portrait = lv1 ? U.spriteKey(lv1.asset.guidRef, true) : null;
	}
}
P.index.ui.heroes = heroInfo;
// the Store (StoreScreen): the products it shows (GameData.storeItems, viewableInStore; no
// sale on), by tab, size and order as the store settings the game last downloaded have them
// (SkuSettings iapStore.categorySettings, which it keeps in LocalLow as DGDATA; without them
// all in Most Popular), each with its image and whether it's bought once. All of it costs
// real money, so the page shows it locked
{
	const sr = A.ref(gdRef.sf, gdata.storeItems), items = {};
	for (const p of A.read(sr).storeItems) {
		const s = A.read(A.ref(sr.sf, p));
		if (!s?.viewableInStore || /_sale$/.test(s.productID)) continue;
		items[s.productID] = { icon: U.spriteKey(s.icon?.guidRef, true), icon2: U.spriteKey(s.icon2?.guidRef, true), once: s.isOneTimeConsumable ? 1 : 0, dlc: /LegendsUnlock/.test(s.loot) ? 1 : 0 };
	}
	const cats = storeCategories(), tabs = {};
	for (const [c, list] of Object.entries(cats || { MostPopular: Object.fromEntries(Object.keys(items).map((id, i) => [id, { size: "Small", priority: -i }])) })) {
		tabs[c] = Object.entries(list).map(([id, v]) => [items[id] ? id : "btd6_" + id, v]).filter(([id, v]) => v && items[id]).sort((a, b) => b[1].priority - a[1].priority).map(([id, v]) => ({ id, size: v.size }));
	}
	P.index.ui.store = { items, tabs };
	say(`store: ${Object.keys(items).length} products, tabs ${Object.entries(tabs).map(([k, v]) => k + " " + v.length).join(", ")}${cats ? "" : " (no store settings cached)"}`);
}
// Monkey Knowledge: each skill's tree (0 primary … 5 powers), the points spent
// in its tree it needs, its Monkey Money price and the skills it needs first
const knowledge = m[gm.allKnowledge.$ref].map((r) => m[r.$ref]).map((k) => ({ id: k._name, cat: k.category, need: k.investmentRequired, mm: k.monkeyMoneyCost, pre: k.prerequisiteIds?.$ref !== undefined ? m[k.prerequisiteIds.$ref] : [] }));
// the map list (difficulty 0-3 = Beginner…Expert) with each map's button image
P.index.game = {
	maps: mapList.map((x) => ({ id: x.id, difficulty: x.difficulty, sprite: U.spriteKey(keyOf(x.mapSprite), "maps"), water: x.hasWater ? 1 : 0, unlock: x.unlockDifficulty, coop: x.coopMapDivisionType || 0, packed: !!maps[x.id] })),
	ranks,
	knowledge,
	// the powers (model/powers.json): Monkey Money price, how many one buys,
	// whether it works between rounds, the tower it places, its icon
	powers: powerList.map((i) => m[i]).map((p) => ({ id: p._name, mm: p.cost, qty: p.quantity, between: !!p.canBeActivatedBetweenRounds, tower: p.tower?.$ref != null ? m[p.tower.$ref].baseId : null, icon: U.spriteKey(keyOf(p.icon)) })),
};
// the selected-tower panel's backgrounds by tower set (TowerBackgroundSprites)
const tbs = gdField("towerBackgroundSprites");
P.index.ui.towerBg = Object.fromEntries(["primary", "military", "magic", "support", "hero", "primaryRound", "militaryRound", "magicRound", "supportRound"].map((k) => [k, U.spriteKey(keyOf(tbs[k.replace(/Round$/, "") + "Sprite" + (k.endsWith("Round") ? "Round" : "")]))]));
// the range circle under a tower being placed or selected (Monkeys/Materials/Range.png)
P.index.ui.range = P.texture(A.byKey("0eba43af162f941429ac27d69a8ec817"));
say(`screens: ${Object.keys(P.index.ui.screens).length}, ${Object.keys(P.index.ui.fonts).length} fonts, ${nStrings} strings, ${P.sprites.sprites.length} sprites`);

// the menus' backgrounds: MenuBackgrounds' tiled textures by screen, and
// the main menu's 3D world (MainMenuWorld.unity, in the UI scenes bundle)
P.index.ui.menuBg = {};
for (const x of gdField("menuBackgrounds").ScreenList.items) {
	const r = x.bgTextureRef.guidRef && A.byKey(x.bgTextureRef.guidRef);
	if (!r || r.obj.classID !== 28) continue;
	P.index.ui.menuBg[x.screenName] = { tex: P.texture(r), c: [x.color.r, x.color.g, x.color.b, x.color.a], tiles: x.tilesPerHeight, vig: x.vignetteMul };
}
for (const n of ui.nodes.filter((x) => x.flags & 4 && !x.name.endsWith(".sharedAssets"))) {
	const sf = A.file(n.name);
	if (!sf.ofClass(1).some((o) => sf.read(o).m_Name === "MainMenuWorld")) continue;
	P.index.menuWorld = exportScene(A, P, sf);
	say(`menu world: graph ${P.index.menuWorld.graph}, ${P.index.graphs[P.index.menuWorld.graph].nodes.length} nodes, cameras ${P.index.menuWorld.cameras.map((c) => c.name).join(", ")}`);
	break;
}

P.index.camera = camera;
P.index.maps = maps;
// (the world-space TextMeshPros' fonts and materials, now the UI exporter is here)
P.resolveTmp(U);
P.finish();
say(`pack written to ${OUT}`);

// the store settings the game last downloaded (kvs/www-cache/skuSettings-*.json-PRODUCTION
// in its LocalLow folder, the newest): DGDATA (8 hex digits, then each byte - 21 - i % 6,
// deflated) holding JSON whose Data is the same again, base64 -> the tabs, or null
function storeCategories() {
	const dir = path.join(os.homedir(), "AppData", "LocalLow", "Ninja Kiwi", "BloonsTD6", "kvs", "www-cache");
	const dg = (b) => {
		const d = b.subarray(14), o = Buffer.alloc(d.length);
		for (let i = 0; i < d.length; i++) o[i] = (d[i] - 21 - (i % 6)) & 255;
		try { return zlib.inflateSync(o).toString("utf8"); } catch { return o.toString("utf8"); }
	};
	try {
		const f = fs.readdirSync(dir).filter((n) => /^skuSettings-.*-PRODUCTION$/.test(n)).map((n) => path.join(dir, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
		if (!f) return null;
		const outer = JSON.parse(dg(fs.readFileSync(f))), inner = JSON.parse(dg(Buffer.from(outer.Data, "base64")));
		return JSON.parse(inner.data).settings.iapStore.categorySettings;
	} catch (e) { say(`store settings: ${e.message}`); return null; }
}
