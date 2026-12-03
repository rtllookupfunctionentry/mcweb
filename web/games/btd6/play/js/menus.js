// The menus, from the game's own scenes: the main menu over its 3D world
// (MainMenuWorld, blurred behind the other menus as CommonBackgroundScreen
// does), map select, difficulty and mode select, with CommonForegroundUI's
// back button and Monkey Money on top. Starting a game loads the page again
// with ?map=…&mode=<difficulty>&modes=<mode>; leaving one comes back here.
import { Ui } from "./ui.js";
import { kid, setOf } from "./hud.js";
import { fromTRS, invRigid, mul, mat4, perspective } from "./mat.js";
import { coopInit, coopFill, coopClick, coopMethods } from "./coopmenus.js";
import { GOAL_TOWERS, GOAL_RANK } from "./profile.js";

// ModeSelectUI's buttons -> data.modes' names (the rest are the same)
const MODE_DATA = { DoubleHpMoabs: "DoubleMoabHealth" };
// what unlocks each mode: a win on the mode before it (ModeSelectUI's arrows)
export const MODE_NEEDS = { PrimaryOnly: "Standard", Deflation: "PrimaryOnly", Sandbox: "Standard", MilitaryOnly: "Standard", Apopalypse: "MilitaryOnly", Reverse: "Standard", MagicOnly: "Standard", DoubleMoabHealth: "MagicOnly", HalfCash: "DoubleMoabHealth", AlternateBloonsRounds: "Standard", Impoppable: "AlternateBloonsRounds", Clicks: "Impoppable" };
// Monkey Money for a win (Game.GetMonkeyMoneyReward): the difficulty's
// MonkeyMoneyModModel (Easy 75, Medium 125, Hard 200; Impoppable and CHIMPS
// half again on Hard's) times the map's difficulty (Beginner 1 … Expert 4);
// a fifth of it once the map is won on that difficulty and mode, and in co-op
export const mmReward = (mapDiff, difficulty, mode, repeat) => {
	const v = ({ Easy: 75, Medium: 125, Hard: 200 }[difficulty] || 0) * (mode === "Impoppable" || mode === "Clicks" ? 1.5 : 1) * ((mapDiff | 0) + 1);
	return repeat ? Math.round(v * 0.2) : v;
};
const DIFFS = ["Easy", "Medium", "Hard"];
const TABS = ["BeginnerBtn", "IntermediateBtn", "AdvancedBtn", "ExpertBtn"];
const BLUR = 4; // the blurred world is drawn at 1/BLUR size, then blurred up
// CommonBackgroundScreen's BlurRawImg colour; a screen with a theme (InstaPowersCollectionScreen's
// shopTheme: the Powers blue) shows its commonBgColour instead, plain, through the VignetteUI
// material (_Pow 1, _mul 0.7)
const BLUR_TINT = [0.40392157, 0.47058824, 0.49411765, 1], SCREEN_BG = { InstaPowersCollectionUI: [0, 0.52156866, 1, 1] };
// MonkeySelectUI's tower set tabs and their TowerModel.towerSet bits
const SETS = ["Primary", "Military", "Magic", "Support"], SET_BITS = [1, 2, 4, 8];
const fmt = (v) => Math.floor(v).toLocaleString("en-US");
// the numbers the powers' descriptions take ({0}), from their models
const POWER_ARG = { MonkeyBoost: 15, Thrive: 25, GlueTrap: 300, CamoTrap: 500 };
// the Store's tabs (their toggles) and the store settings' category of each
const STORE_TABS = [["TabPopular", "MostPopular"], ["TabMonkeyMoney", "MonkeyMoney"], ["TabHeroesAndMonkeys", "HeroesAndMonkeys"], ["TabModesAndMore", "ModesAndMore"], ["TabLegends", "Legends"]];
// a Legends product's short description (LegendsProductButton)
const LEGENDS_DESC = { btd6_legendsrogue: "LegendsRogueStoreShortDescription", btd6_legendsfrontier: "LegendsFrontierStoreShortDescription" };

const up = (S, n) => (n.p >= 0 ? S.nodes[n.p] : null);
// the first of names that n or one of its parents is called
const within = (S, n, names) => { for (let m = n; m; m = up(S, m)) if (names.includes(m.n)) return m; return null; };
// names turned off: every node so called (under from, when given)
const off = (S, names, from = null) => {
	if (!from) { for (const nm of names) for (const n of S.all(nm)) n.on = false; return; }
	const walk = (n) => { for (const k of n.kids) { if (names.includes(k.n)) k.on = false; walk(k); } };
	walk(from);
};

export class Menus {
	// app: { G, pack, scene, model, profile, data, canvas, start(map, difficulty, mode) }
	constructor(app) {
		Object.assign(this, app);
		this.ui = new Ui(app.G, app.pack);
		this.screens = new Map();
		this.stack = [];
		this.page = 0; this.tab = 0;
		// co-op's screens (coopmenus.js)
		Object.assign(this.init, coopInit); Object.assign(this.fill, coopFill); Object.assign(this.onClick, coopClick);
	}
	str(id, fallback = id) { return this.strings?.[id] ?? fallback; }
	// the upgrade screen's popup by the selected upgrade's button (UpgradeScreen.ShowPopup): its
	// name and LocsKey + " Description"; upgradePopupLeft (pointer on its left, the popup to the
	// button's right) for a tier 1 upgrade, else upgradePopup (to its left)
	upgradePopup(S, btn, u, tier) {
		if (!this.upPopSrc || !btn || !u) { if (this.upPop) this.upPop.on = false; return; }
		let P = this.upPop;
		if (!P) {
			P = this.upPop = S.clone(this.upPopSrc, btn);
			P.top = true;
			// (both wrap: their heights at the panel width, as TMP's preferred height is)
			for (const nm of ["Header", "Body"]) { const k = S.find(nm, P); if (k) k.wrapPref = true; }
		} else if (P.p !== btn.i) {
			const old = S.nodes[P.p];
			if (old) old.kids = old.kids.filter((k) => k !== P);
			btn.kids.push(P); P.p = btn.i;
		}
		P.on = true;
		const left = tier < 1, panel = S.find("Panel", P), point = S.find("Point", P);
		// (at the button's edge: the pointer's tip 5 off it)
		P.r = left ? [1, 0.5, 1, 0.5, 174.4, 0, 436, 256, 0.5, 0.5, 1, 1, 0] : [0, 0.5, 0, 0.5, 191.6, 0, 436, 256, 0.5, 0.5, 1, 1, 0];
		if (panel) { panel.r[0] = panel.r[2] = left ? 0 : 1; panel.r[4] = left ? 119.9997 : -119.9997; panel.r[8] = left ? 0 : 1; }
		if (point) { point.r[0] = point.r[2] = left ? 0 : 1; point.r[4] = left ? 98.6002 : -98.6002; point.r[12] = left ? -90 : 90; }
		const key = u.locsKey || u.name;
		S.setText(S.find("Header", P), this.str(u.name));
		S.setText(S.find("Body", P), this.str(`${key} Description`, ""));
	}
	async screen(name) {
		let S = this.screens.get(name);
		if (S) return S;
		S = await this.ui.screen(name);
		for (const n of S.nodes) if (n.tx?.loc && this.strings[n.tx.loc] !== undefined) n.text = this.strings[n.tx.loc];
		// gamepad button hints (their sprite is set only with a gamepad)
		for (const n of S.nodes) if (n.s?.includes("Jewel")) n.on = false;
		this.screens.set(name, S);
		await this.init[name]?.call(this, S);
		return S;
	}
	async run() {
		this.strings = await this.pack.json(this.pack.ix.ui.strings);
		this.fg = await this.screen("CommonForegroundUI");
		this.fgRoot = this.fg.find("ForegroundScreen");
		// the ranks reached since last time: their Monkey Money, Knowledge points, heroes, tower picks
		const ranked = this.profile.applyRanks(this.pack.ix.game?.ranks || [], Object.fromEntries(SETS.map((s, i) => [s, this.setTowers(i)])));
		await this.world();
		await this.show("MainMenuUi");
		if (ranked.length || this.profile.d.picks.length) await this.rankPopups(ranked);
		// (a goal tower's pops filled in the last game)
		const done = this.profile.d.goalDone;
		if (done) { this.profile.d.goalDone = null; this.profile.save(); this.notice(`${this.str(done)}: ${this.str("Unlocked")}`); }
		// the menus' sprite pages load in the background now, not on first sight
		this.pack.ix.spritePages.forEach((pg, i) => { if (pg.lazy && pg.w === 2048) this.pack.page(i); });
		this.input();
		// (every unlocked tower's upgrade list, for the "upgrade ready" marks in a game too: once per browser)
		setTimeout(() => this.loadUpLists(SETS.flatMap((s, i) => this.setTowers(i)).filter((id) => this.profile.towerUnlocked(id) && !this.model.upgradeXpPaths(id))), 3000);
		let last = performance.now();
		const frame = (now) => {
			if (this.stopped) return;
			const dt = Math.min(0.1, (now - last) / 1000);
			last = now;
			this.draw(dt);
			requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	}

	// ---- screens ----
	async show(name, push = true) {
		const S = await this.screen(name);
		if (push && this.cur) this.stack.push(this.cur.name);
		this.cur = S;
		// the foreground: back on every menu but the main one, Monkey Money
		// (the screen's own children: JewelBarButtons has nodes of the same names)
		const F = this.fg, main = name === "MainMenuUi", top = (n) => kid(this.fgRoot, n);
		top("Back").on = !main;
		top("Heading").on = false;
		top("CashInfo").on = true;
		top("Knowledge").on = name.startsWith("Knowledge");
		for (const n of ["ChangeHeroButton", "PerksButton", "ExtraSettings", "Loading", "Friends", "CoopLobbyPanel", "JewelBarButtons"]) { const x = top(n); if (x) x.on = false; }
		for (const n of ["MoreBtn", "DEBUGBtn", "DEBUGInputField", "MorePointsBtn"]) for (const x of F.all(n)) x.on = false;
		this.refreshFg();
		await this.fill[name]?.call(this, S);
	}
	// LevelUpScreen with the rank reached, then what it gave: Monkey Money
	// (LevelUpMonkeyMoneyScreen) and Knowledge points (LevelUpKnowledgeScreen),
	// each closed with a click; then each tower pick owed (LevelUpTowerUnlockScreen)
	async rankPopups(got) {
		const mm = got.reduce((a, g) => a + (g.unlock.startsWith("MM:") ? +g.unlock.slice(3) || 0 : 0), 0), kp = got.filter((g) => g.unlock === "Knowledge").length;
		this.popQ = got.length ? [{ name: "LevelUpUI", set: (S) => S.setText(S.find("LevelUpHolder/LevelTxt"), String(got[got.length - 1].rank)) }] : [];
		if (mm) this.popQ.push({ name: "LevelUpMonkeyMoneyUI", set: (S) => S.setText(S.find("Item/Quantity"), fmt(mm)) });
		if (kp > 1) this.popQ.push({ name: "LevelUpKnowledgeUnlockUI", set: (S) => S.setText(S.find("SubText/Text"), this.str("btd6_knowledgepoints", "{0}").replace("{0}", kp)) });
		else if (kp) this.popQ.push({ name: "LevelUpKnowledgeUnlockUI", set: () => {} });
		this.queuePicks();
		await this.nextPopup();
	}
	// a rank reached in a game (main.js, as each round ends): the ranks' popups over the game, the same
	// ones the main menu shows, picked there; true when there are some. What isn't claimed stays owed
	// (the picks) for the main menu
	async rankUpInGame() {
		this.strings ||= await this.pack.json(this.pack.ix.ui.strings);
		const ranked = this.profile.applyRanks(this.pack.ix.game?.ranks || [], Object.fromEntries(SETS.map((s, i) => [s, this.setTowers(i)])));
		if (!ranked.length) return false;
		await this.rankPopups(ranked);
		return !!this.popup;
	}
	// (the popup alone over the game)
	drawPopup() {
		const c = this.canvas, U = this.ui;
		if (U.px?.[0] !== c.width || U.px?.[1] !== c.height) U.resize(c.width, c.height);
		U.draw([this.popup]);
	}
	// a "Tower:<set>" rank's pick: the set's locked towers (not its goal towers),
	// one chosen and unlocked with Unlock; the popup stays until then
	pickable(set) { const i = SETS.indexOf(set); return i < 0 ? [] : this.setTowers(i).filter((id) => !this.profile.towerUnlocked(id) && !(id in GOAL_TOWERS)); }
	queuePicks() {
		const P = this.profile;
		// (a set with nothing left to pick: its pick is spent)
		const left = P.d.picks.filter((s) => this.pickable(s).length);
		if (left.length !== P.d.picks.length) { P.d.picks = left; P.save(); }
		for (const set of left) this.popQ.push({ name: "LevelUpTowerUnlockUI", set: (S) => { this.pick = { set, id: this.pickable(set)[0] }; this.fillPick(S); }, click: this.pickClick });
	}
	fillPick(S) {
		const { set, id } = this.pick, ids = this.pickable(set), icons = this.pack.ix.ui.towerIcons;
		S.setText(S.find("TowerInfo/TowerTitle"), this.str(`${set}_Monkeys`, set));
		for (const n of ["PageLeftBtn", "PageRightBtn"]) S.find(n).on = false;
		S.find("TowerSelect/Selection").kids.filter((t) => t.n.startsWith("MonkeyTemplate")).forEach((t, k) => {
			const tid = ids[k];
			t.on = !!tid;
			t.pickId = tid;
			if (!tid) return;
			const b = kid(t, "Button"), mon = kid(b, "Monkey");
			if (mon?.img) { mon.img.sp = icons[tid]?.portrait ?? icons[tid]?.icon ?? null; mon.img.on = mon.img.sp != null; }
			const fx = S.find("Fx/FxSelect", b);
			if (fx) fx.on = tid === id;
			const un = kid(b, "Unlock");
			if (un) un.on = false;
		});
		S.setText(S.find("DescriptionPanel/MonkeyName"), this.str(id));
		S.setText(S.find("DescriptionPanel/ff"), this.str(`${id} Description`, ""));
	}
	pickClick(S, n) {
		for (let m = n; m; m = up(S, m)) if (m.pickId) { this.pick.id = m.pickId; this.fillPick(S); return true; }
		if (!within(S, n, ["SelectButton"])) return true;
		this.profile.unlockTower(this.pick.id, this.pick.set);
		return false;
	}
	async nextPopup() {
		const p = this.popQ?.shift();
		this.popCur = p;
		if (!p) { this.popup = null; return; }
		const S = await this.screen(p.name);
		// (the Lightbox script fades the backdrop in from clear)
		for (const n of S.nodes) if (n.s?.includes("Lightbox") && n.img) n.img.c = [n.img.c[0], n.img.c[1], n.img.c[2], 0.8];
		p.set(S);
		this.popup = S;
	}
	back() {
		// (leaving the co-op lobby leaves the match)
		if (this.cur?.name === "CoopLobbyUI") this.leaveMatch();
		// (a tower's Insta Monkeys page goes back to the towers)
		if (this.cur?.name === "InstaPowersCollectionUI" && this.instaTab && this.instaView) { this.instaView = null; this.fillInsta(this.cur); return; }
		const prev = this.stack.pop();
		if (prev) return this.show(prev, false);
		// (the in-game Upgrades screen: back to the game)
		if (this.onLeave) return this.onLeave();
	}
	// towers whose upgrade lists this browser doesn't have yet: worked out one at a time
	// (the Monkeys screen again once there are some)
	async loadUpLists(ids) {
		if (this.upListBusy || !ids.length) return;
		this.upListBusy = true;
		let got = false;
		for (const id of ids) {
			if (this.stopped) break;
			try { if (await this.model.upgradeXpPathsLoad(id)) got = true; } catch {}
			await new Promise((r) => setTimeout(r, 30));
		}
		this.upListBusy = false;
		if (got && this.cur?.name === "MonkeySelectUI") this.fill.MonkeySelectUI.call(this, this.cur);
	}
	// the game's Upgrades button (InGame.ShowUpgradeTree): a tower's UpgradeScreen over the
	// game (sel: the upgrade picked), its Back going back to it (onLeave)
	async openInGame(id, sel = null) {
		this.strings ||= await this.pack.json(this.pack.ix.ui.strings);
		if (!this.fg) { this.fg = await this.screen("CommonForegroundUI"); this.fgRoot = this.fg.find("ForegroundScreen"); }
		// (the Monkeys screen's button backgrounds, for the portrait's)
		if (!this.screens.has("MonkeySelectUI")) this.screens.set("MonkeySelectUI", await this.ui.screen("MonkeySelectUI"));
		this.tower = id; this.selUp = sel ? { id, ...sel } : null; this.newUps = null; this.stack = []; this.cur = null;
		await this.show("TowerUpgradesUI", false);
	}
	// (in a game: the screen over it at the game's canvas size)
	drawOver() {
		const c = this.canvas, U = this.ui;
		if (U.px?.[0] !== c.width || U.px?.[1] !== c.height) U.resize(c.width, c.height);
		const list = [this.blurLayer, this.cur, this.fg];
		if (this.popup) list.push(this.popup);
		U.draw(list);
	}
	// a co-op match's game starts on this page: the menus and their world go
	stop() {
		this.stopped = true;
		const sc = this.scene, gl = this.G.gl;
		sc.instances = sc.instances.filter((i) => i !== this.worldInst);
		if (sc.texted) sc.texted = sc.texted.filter((i) => i !== this.worldInst);
		this.worldInst = null;
		if (this.blur) { gl.deleteFramebuffer(this.blur.fb); gl.deleteTexture(this.blur.tex.t); gl.deleteRenderbuffer(this.blur.depth); this.blur = null; }
	}
	refreshFg() {
		const F = this.fg, cash = F.find("Layout/CashInfo", kid(this.fgRoot, "CashInfo"));
		const t = cash && kid(cash, "Text");
		if (t) F.setText(t, Math.floor(this.profile.d.mm).toLocaleString("en-US"));
		const k = F.find("Layout/Knowledge", kid(this.fgRoot, "Knowledge")), kt = k && kid(k, "PointsTxt");
		if (kt) F.setText(kt, String(this.profile.d.kp));
	}
	heading(text) {
		const h = kid(this.fgRoot, "Heading");
		h.on = !!text;
		if (text) this.fg.setText(kid(h, "Title"), text);
	}

	// what each screen turns off for good (events, co-op, the store…) and
	// marks clickable, once
	init = {
		// InstaPowersCollectionScreen: its powers page (PowersSelectScreen) with a
		// PowerPurchaseButton (powerButtonPrefab) for each power, and its Insta Monkeys
		// page (InstaTowerScreen); the featured store, Powers Pro and store parts off
		async InstaPowersCollectionUI(S) {
			this.initInsta(S);
			off(S, ["FeaturedInstaPowersStore", "ProUpgradesPopup", "InstaChestOpen", "PowersInfoPopup", "JewelBar", "InfoBtn", "Featured", "AllTab", "Pro", "Scrollbar", "ProPanel", "StorePanel", "IapStoreButton", "ProUpgradesButton", "ProUnlockRegular", "LockedTiersBar", "ProLockedMessage", "TooltipPopup", "GamepadButton", "IapPackButton", "BottomInfoMain"]);
			S.find("Screens/PowersSelectScreen").on = true; // (its script opens it)
			const B = await this.ui.screen("PowerSelectButton");
			for (const [k, f] of B.fonts) S.fonts.set(k, f);
			const grid = S.find("Viewport/Powers");
			for (const k of grid.kids) k.on = false;
			this.powerBtns = (this.pack.ix.game?.powers || []).map((p) => {
				const b = S.clone(B.roots[0], grid);
				b.on = true;
				b.power = p;
				off(S, ["BgImageIAP", "BgImagePro", "Notify", "NewRibbon"], b);
				// (the regular power's tile: off in the prefab, its script shows it)
				S.find("BgImage", b).on = true;
				return b;
			});
		},
		MainMenuUi(S) {
			// (Settings too: all it had left was the volumes, and the rebuild has no sound)
			off(S, ["EventButtonGroup", "Legends", "TopGroup", "TrophyStore", "Settings", "Achievements", "LoadGame", "ExitButton", "JewelBar", "Group", "NewRibbon", "SaleBanner", "ParagonAvailable", "NewTowerDot", "MKindicator", "HeroButtonUnlockEffect"]);
			const group = S.find("BottomButtonGroup");
			group.grid = true;
			// (Play Social: open, its animator's backdrop and unlock effect hidden)
			off(S, ["LockMessage", "CoopButtonUnlockEffect", "SocialBtnPip"], S.find("CoOp"));
			S.find("CoOp/CoopAnim/Holder").on = false;
		},
		MapSelectUI(S) {
			off(S, ["JewelBar", "CommunityBtn", "CommunityToggle [Future Update]", "EditorMaps", "FoundNothingTxt", "SearchPanel", "DifficultyLockFillbar", "SearchBtnObject", "MapsCommunity", "GoldenBloonIndicator", "MapPips", "NewRibbon", "NewMapDot", "NewIcon", "Jewel"]);
			for (let k = 1; k <= 6; k++) {
				const b = S.find(`Maps/Map_${k}/Map_${k}`);
				off(S, ["NewMapGlow", "ChimpsSparklesFxHematite", "ChimpsGlintsFxGold", "LockedState", "NewRibbon", "Continue", "CoopPlayersInfo", "Friend", "CoopMedals", "CollectionEventIcon", "GoldenBloon", "MonkeyTeams", "SilverSparkles", "BronzeSparkles"], b);
				for (const n of S.nodes.filter((x) => /^Empty \(\d+\)$/.test(x.n) || x.n === "Stars" || x.n === "GodRay")) n.on = false;
			}
		},
		DifficultySelectUI(S) {
			off(S, ["DifficultyMilestoneRewards", "FriendsPanel", "ContinueSavedGame", "CoopMedals", "SmallAmount", "ImageGlow"]);
		},
		ModeSelectUI(S) {
			for (const n of S.nodes.filter((x) => x.n === "Stars" || x.n === "Rewards")) n.on = false;
		},
		MonkeySelectUI(S) {
			off(S, ["SeenCount", "Giftbox", "GiftboxFillbar", "Quest", "QuestLevelUnlock", "GiftboxUnlock", "ParagonAvailable", "NewTowerDot", "Locked"]);
		},
		// the three paths' five UpgradeButtons (UpgradeScreen.upgradePrefab), made once
		async TowerUpgradesUI(S) {
			off(S, ["JewelBar", "PurchaseButtons", "TowerGiftUnlock", "ParagonContainer", "PurchaseTowerXPButton", "ParagonTitlePanel", "TowerTitleParagon", "TowerDescriptionParagon", "GamepadInfoButton", "ParagonUnlockCost", "UnlockParagonTxt"]);
			const B = await this.ui.screen("UpgradeButton");
			for (const [k, f] of B.fonts) S.fonts.set(k, f);
			// UpgradeScreen.ShowPopup's popup (the selected upgrade's name and its "<name>
			// Description" text by its button): the game's UpgradePopup prefab isn't in the pack,
			// so the hero screen's DescriptionPopup (the same panel, title, text and pointer)
			const HD = await this.ui.screen("HeroDetailsUI");
			for (const [k, f] of HD.fonts) if (!S.fonts.has(k)) S.fonts.set(k, f);
			this.upPopSrc = HD.find("DescriptionPopup");
			this.upPop = null;
			for (const n of B.nodes) if (n.tx?.loc && this.strings[n.tx.loc] !== undefined) n.text = this.strings[n.tx.loc];
			// the Paragon's button (ParagonContainer), picked like an upgrade (path -1)
			this.paraBtn = S.find("ParagonContainer");
			const pup = this.paraBtn && S.find("ParagonPanel/Upgrade", this.paraBtn);
			if (pup) { pup.up = { path: -1, tier: 5 }; off(S, ["NewUnlock", "SelectedGlow", "AbilityImage", "RestrictedIcon"], pup); }
			this.upBtns = [1, 2, 3].map((p) => {
				const grid = S.find(`Path ${p} Upgrades`);
				return [0, 1, 2, 3, 4].map((t) => {
					const b = S.clone(B.roots[0], grid);
					b.up = { path: p - 1, tier: t };
					off(S, ["NewUnlock", "SelectedGlowParagon", "AbilityImage", "RestrictedIcon"], b);
					const btn = kid(b, "UpgradeButton");
					btn.grey = btn.img.sp;
					return b;
				});
			});
		},
		// HeroUpgradeDetails: a HeroButton (heroButtonPrefab) for each hero, the
		// store, skins, rogue loadout and quests off
		async HeroDetailsUI(S) {
			off(S, ["JewelBar", "RogueLoadout", "RightSideGroup", "BuyHeroStoreBundleLarge", "HeroPortraitDouble", "SelectFx", "Quest", "SaleBanner", "SwapInfo", "Scrollbar", "DescriptionPanel", "DescriptionPopup", "StoreItem", "Ability", "ImageName"]);
			const B = await this.ui.screen("HeroButton");
			for (const [k, f] of B.fonts) S.fonts.set(k, f);
			const grid = S.find("SelectHero/Heroes");
			for (const k of grid.kids) k.on = false;
			this.heroBtns = this.heroList().map((id) => {
				const b = S.clone(B.roots[0], grid);
				b.on = true;
				b.hero = id;
				off(S, ["PipNotification", "StoreIcon", "SaleBanner", "HeroButtonUnlockEffect", "OrigDescription"], b);
				return b;
			});
		},
		// KnowledgeSkillTree: six pages (Primary … Powers), one shown at a time
		// (the scene lays them side by side to slide between), each skill node
		// named for its KnowledgeModel
		// StoreScreen: its tabs and each tab's products (ProductButtons in the containers it makes
		// from its templates); restore, creator support and tax off. All of it costs real money:
		// the Insta Store and every Buy are locked
		async StoreUI(S) {
			off(S, ["JewelBar", "RestoreButton", "ButtonLayout", "TaxMessage", "DisabledContent", "LoadingWheel", "NewRibbon"]);
			const ib = S.find("FilterTabs/InstaStore");
			for (const k of ib ? [ib, ...ib.kids] : []) if (k.img) k.img.gray = true;
			const content = S.find("Products/Viewport/Content");
			this.storeAt = content;
			this.storeT = { Large: kid(content, "ContentLargeTemplate"), Small: kid(content, "ContentSmallTemplate") };
			for (const t of Object.values(this.storeT)) t.on = false;
			this.storeB = {};
			for (const n of ["ProductTemplateSmall", "ProductTemplateLarge", "LegendLargeProductPanel", "LegendExtraLargeProductPanel"]) {
				if (!this.pack.ix.ui.screens[n]) continue;
				const B = await this.ui.screen(n);
				for (const [k, f] of B.fonts) S.fonts.set(k, f);
				for (const x of B.nodes) if (x.tx?.loc && this.strings[x.tx.loc] !== undefined) x.text = this.strings[x.tx.loc];
				this.storeB[n] = B.roots[0];
			}
			for (const [t, cat] of STORE_TABS) S.setText(S.find("FilterTabs/" + t + "/Title"), this.str("StoreCategory_" + cat));
			this.storeTab ??= "MostPopular";
			this.storeBuilt = {};
		},
		KnowledgeSkillTreeUI(S) {
			off(S, ["JewelBar", "StrikethroughBg", "EnableCheck"]);
			const K = new Map((this.pack.ix.game?.knowledge || []).map((k) => [k.id, k]));
			this.kPages = [1, 2, 3, 4, 5, 6].map((p) => {
				const page = S.find(`Pages/Page${p}`), so = kid(page, "ScrollingObject"), set = so.kids[0];
				page.r[4] = 0;
				const skills = kid(set, "Skills").kids.filter((n) => K.has(n.n));
				for (const n of skills) { n.kn = K.get(n.n); const ic = kid(n, "Icon"); if (ic) ic.on = false; }
				return { page, so, set: set.n.slice(4), skills };
			});
		},
	};

	// ---- the Insta Monkeys page (InstaTowerScreen) ----
	// a tile for each tower (InstaMonkeyTypePrefab: its name, icon, how many it has, its
	// border by how much of its collection it has: InstaTowerTypeDisplay.GetCompletionBorder);
	// a tower's page (its InstaMonkeyCollectionPrefabs: the ones it has, or with View
	// Collection all 64, the ones it never had as silhouettes)
	initInsta(S) {
		const its = (this.instaScr = S.find("InstaTowerScreen"));
		if (!its) return;
		its.on = false;
		off(S, ["JewelBar", "Debug"], its);
		const T = S.find("Selections/InstaMonkeyTypePrefab", its), C = S.find("Selections/InstaMonkeyCollectionPrefab", its), Si = S.find("Selections/InstaMonkeyCollectionSiloutte", its);
		const types = S.find("InstaTypeContent", its), cells = S.find("InstaIconsContent", its);
		if (!T || !C || !Si || !types || !cells) { this.instaScr = null; return; }
		T.on = C.on = Si.on = false;
		for (const k of [...types.kids, ...cells.kids]) k.on = false;
		// (their scroll views start below the title box: the screen's open animation, not
		// packed, puts them there)
		for (const v of [S.find("InstaMonkeyTypes", its), S.find("InstaCollection", its)]) if (v?.r) { v.r[5] -= 100; v.r[7] -= 200; }
		const icons = this.pack.ix.ui.towerIcons;
		this.instaIds = this.model.towerSet.map((t) => t.id).filter((id) => this.model.towerFiles[id] && id !== "Sheriff");
		this.instaTypes = this.instaIds.map((id) => {
			const b = S.clone(T, types);
			b.on = true;
			b.instaType = id;
			const ic = S.find("Icon", b);
			if (ic?.img) ic.img.sp = icons[id]?.icon ?? null;
			S.setText(S.find("NameTxt", b), this.str(id));
			return b;
		});
		this.instaCellsAt = cells;
		this.instaCells = [];
		this.instaT = { C, Si };
		this.instaTab = false;
		this.instaView = null;
		this.instaAll = false;
	}
	// a Store tab's products (StoreScreen.DisplayTabItems): by priority, highest first, each in
	// a container from the template for its size, a new one whenever the size changes (small
	// ones two to a column, large ones side by side)
	storeBuild(S, tab) {
		const st = this.pack.ix.ui.store, made = [];
		let box = null, size = null;
		for (const { id, size: sz } of st?.tabs[tab] || []) {
			const it = st.items[id], big = sz !== "Small", kind = big ? "Large" : "Small";
			if (kind !== size) { box = S.clone(this.storeT[kind], this.storeAt); box.on = true; size = kind; made.push(box); }
			const src = this.storeB[sz === "ExtraLarge" ? "LegendExtraLargeProductPanel" : it.dlc && big ? "LegendLargeProductPanel" : "ProductTemplate" + kind] || this.storeB["ProductTemplate" + kind];
			if (!src) continue;
			const b = S.clone(src, box);
			b.on = true;
			b.product = id;
			off(S, ["TEMPDELETE", "TimeRemainingBg", "LootPanel", "Info", "SaleImage", "BonusImage", "LimitedTime", "Purchased", "SaleTabImage"], b);
			S.setText(S.find("Anim/Title", b), this.str(id));
			const img = S.find("ImagePosition/Image", b) || S.find("Anim/BgImage", b);
			if (img?.img) img.img.sp = (img.n === "BgImage" && it.icon2) || it.icon;
			const dlc = S.find("Anim/DlcImage", b);
			if (dlc) dlc.on = !!it.dlc;
			const sd = S.find("DescriptionPanel/ShortDescription", b);
			if (sd) S.setText(sd, this.str(LEGENDS_DESC[id] || "", ""));
			const buy = S.find("BuyGroup/Buy", b);
			if (buy) { for (const k of [buy, ...buy.kids]) if (k.img) k.img.gray = true; S.setText(kid(buy, "Text"), this.str("Locked")); }
		}
		return made;
	}
	// StorePopup (ProductButton.ShowPurchasePopup): the product's image, name and what it is,
	// its Buy locked; a click closes it
	async storePopup(id) {
		const it = this.pack.ix.ui.store.items[id];
		if (!it || !this.pack.ix.ui.screens.StorePopup) return;
		this.popQ = [{ name: "StorePopup", set: (S) => {
			off(S, ["JewelBar", "TimeRemainingBg", "SaleObject", "FlairText", "SaleGroup", "Purchased", "CoopStoreLocked", "TaxMessage", "LootPanel"]);
			const im = S.find("AnimatedObject/ProductImage");
			if (im?.img) im.img.sp = it.icon;
			S.setText(S.find("TitleBanner/Title"), this.str(id));
			S.setText(S.find("LayoutGroup/Description"), this.str(id + " Description", ""));
			const buy = S.find("RightSide/BuyButton");
			if (buy) { for (const k of [buy, ...buy.kids]) if (k.img) k.img.gray = true; S.setText(kid(buy, "Text"), this.str("Locked")); }
		} }];
		await this.nextPopup();
	}
	// every tiers a tower can be (its TowerModels but the Paragon), by highest tier
	instaAllTiers(id) { return (this.model.towerFiles[id]?.tiers || []).filter((t) => t !== "600"); }
	instaBorder(id) {
		const all = this.instaAllTiers(id), have = this.profile.instaTiers(id), top = (t) => Math.max(...t.split("").map(Number));
		const max = [0, 0, 0, 0, 0, 0], got = [0, 0, 0, 0, 0, 0];
		for (const t of all) max[top(t)]++;
		for (const t of have) got[top(t)]++;
		let k = 0;
		while (k < 6 && got[k] >= max[k]) k++;
		const c = k - 1;
		return c < 2 ? "BlueBorder" : c < 3 ? "BronzeBorder" : c < 4 ? "SilverBorder" : c < 5 ? "GoldBorder" : "BlackBorder";
	}
	fillInsta(S) {
		const its = this.instaScr, P = this.profile;
		S.find("Screens/PowersSelectScreen").on = !this.instaTab;
		its.on = this.instaTab;
		for (const [tab, on] of [["PowersTitle", !this.instaTab], ["InstaTowerMenuBtn", this.instaTab]]) {
			const t = S.find("TopTabs/" + tab);
			if (!t) continue;
			const bg = kid(t, "Bg"), sel = kid(t, "BgSelected");
			if (bg) bg.on = !on;
			if (sel) sel.on = on;
			const nt = kid(t, "Notify");
			if (nt) nt.on = tab === "InstaTowerMenuBtn" && this.instaIds.some((id) => P.instaNew(id));
		}
		if (!this.instaTab) return;
		const id = this.instaView, types = S.find("InstaMonkeyTypes", its), coll = S.find("InstaCollection", its), box = S.find("SubTitleBox", its);
		types.on = !id; coll.on = !!id;
		for (const n of ["PageLeftBtn", "PageRightBtn", "Count"]) { const x = kid(box, n); if (x) x.on = !!id; }
		const desc = kid(box, "CollectionSubText");
		if (desc) desc.on = !!id && this.instaAll;
		const tog = kid(its, "CollectionViewToggle");
		if (tog) { tog.on = !!id; S.setText(kid(tog, "Text"), this.str(this.instaAll ? "ViewInventoryButton" : "ViewCollectionButton")); }
		if (!id) {
			S.setText(kid(box, "TitleTxt"), this.str("Insta Monkey Collection"));
			// (InstaTowerScreen.UpdateTypesCounts: the towers with any first)
			const has = (b) => P.instaTiers(b.instaType).length > 0;
			const order = [...this.instaTypes].sort((a, b) => has(b) - has(a));
			const tc = this.instaTypes[0] && S.nodes[this.instaTypes[0].p];
			if (tc) tc.kids = [...tc.kids.filter((k) => !k.instaType), ...order];
			for (const b of this.instaTypes) {
				const n = P.instaTotal(b.instaType), any = has(b), border = this.instaBorder(b.instaType);
				for (const nm of ["BlueBorder", "BronzeBorder", "SilverBorder", "GoldBorder", "BlackBorder"]) { const x = kid(b, nm); if (x) x.on = nm === border; }
				const cnt = kid(b, "PowerCountIcon");
				if (cnt) cnt.on = n > 0;
				S.setText(S.find("PowerCountIcon/Text", b), fmt(n));
				const ic = kid(b, "Icon");
				if (ic?.img) ic.img.gray = !any;
				const nt = kid(b, "Notify"), cn = kid(b, "CollectionNotify"), hl = kid(b, "Highlight");
				if (nt) nt.on = P.instaNew(b.instaType);
				if (cn) cn.on = false;
				if (hl) hl.on = false;
			}
			return;
		}
		// a tower's page: its name, how much of its 64 it has had
		const all = this.instaAllTiers(id), seen = new Set(P.instaTiers(id)), icons = this.pack.ix.ui.towerIcons[id]?.insta || {};
		S.setText(kid(box, "TitleTxt"), this.str(id));
		S.setText(kid(box, "Count"), seen.size + "/" + all.length);
		const top = (t) => Math.max(...t), list = (this.instaAll ? all : [...seen].filter((t) => P.insta(id, t) > 0)).map((t) => t.split("").map(Number));
		// (SortByTier: the highest tier first, then the second; then by path)
		list.sort((a, b) => top(b) - top(a) || (b[0] + b[1] + b[2] - top(b)) - (a[0] + a[1] + a[2] - top(a)) || a.indexOf(top(a)) - b.indexOf(top(b)) || b.join("").localeCompare(a.join("")));
		for (const c of this.instaCells) c.on = false;
		const used = { C: 0, Si: 0 };
		const pool = (k) => { const have = this.instaCells.filter((c) => c.kind === k); if (used[k] < have.length) return have[used[k]++]; const c = S.clone(this.instaT[k], this.instaCellsAt); c.kind = k; this.instaCells.push(c); used[k]++; return c; };
		const shown = [];
		for (const t of list) {
			const tiers = t.join(""), had = seen.has(tiers), c = pool(had ? "C" : "Si");
			c.on = true;
			shown.push(c);
			const ic = kid(c, "Icon");
			if (ic?.img) { ic.img.sp = icons[tiers] ?? null; ic.img.gray = !had; }
			S.setText(kid(c, "Text"), t.join("-"));
			if (had) {
				const n = P.insta(id, tiers), cnt = kid(c, "InstaCountIcon");
				if (cnt) cnt.on = n > 0;
				S.setText(S.find("InstaCountIcon/Text", c), fmt(n));
				const nt = kid(c, "Notify"), cn = kid(c, "CollectionNotify");
				if (nt) nt.on = P.instaNew(id, tiers);
				if (cn) cn.on = false;
			}
		}
		const ct = this.instaCellsAt;
		ct.kids = [...ct.kids.filter((k) => !shown.includes(k)), ...shown];
		const empty = S.find("InstaMonkeyEmpty", its);
		if (empty) empty.on = !list.length;
		// (seen now: no longer new)
		for (const t of seen) P.seenInsta(id, t);
	}

	// what each screen shows each time it opens
	fill = {
		InstaPowersCollectionUI(S) {
			if (this.instaScr) this.fillInsta(S);
			if (this.instaTab) return;
			const P = this.profile, list = this.pack.ix.game?.powers || [];
			this.powerSel ??= list[0]?.id;
			for (const b of this.powerBtns) {
				const p = b.power, icon = kid(b, "Icon"), sel = kid(b, "SelectedImage");
				if (icon?.img) icon.img.sp = p.icon;
				if (sel) sel.on = p.id === this.powerSel;
				S.setText(kid(b, "Text"), this.str(p.id));
				S.setText(S.find("PowerCountIcon/Count", b), fmt(P.powers(p.id)));
			}
			const p = list.find((x) => x.id === this.powerSel), info = S.find("SideInfo/Info");
			if (!p || !info) return;
			S.setText(kid(info, "Title"), this.str(p.id));
			S.setText(kid(info, "Description"), this.str(p.id + " Description", "").replace("{0}", POWER_ARG[p.id] ?? ""));
			const ic = kid(info, "Icon");
			if (ic?.img) { ic.img.sp = p.icon; ic.on = true; }
			S.setText(S.find("Count/Count", info), fmt(P.powers(p.id)));
			S.setText(S.find("AddButton/CostContainer/TextCount", info), fmt(p.mm));
		},
		// the tab picked (its toggle's highlight), its products in the row, from the start
		StoreUI(S) {
			const tab = this.storeTab;
			for (const [t, cat] of STORE_TABS) { const n = S.find("FilterTabs/" + t), hl = n && kid(n, "Highlight"); if (hl) hl.on = cat === tab; }
			for (const [t, list] of Object.entries(this.storeBuilt)) for (const b of list) b.on = t === tab;
			const list = (this.storeBuilt[tab] ||= this.storeBuild(S, tab));
			this.storeAt.kids = [...list, ...this.storeAt.kids.filter((k) => !list.includes(k))];
			this.storeAt.r[4] = 0;
		},
		MainMenuUi(S) {
			const P = this.profile, ranks = this.pack.ix.game?.ranks || [];
			const { rank, have, need } = P.rank(ranks);
			S.setText(S.find("PlayerInfo/LvlTxt"), String(rank));
			S.setText(S.find("PlayerInfo/XpBar/Text"), need ? `${Math.floor(have).toLocaleString("en-US")}/${need.toLocaleString("en-US")}` : "MAX");
			const fill = S.find("PlayerInfo/XpBar/Mask");
			if (fill) { const bar = fill.kids[0]; if (bar) { bar.r[0] = 0; bar.r[2] = need ? Math.min(1, have / need) : 1; bar.r[6] = 0; bar.r[4] = 0; bar.r[8] = 0; } }
			S.setText(S.find("PlayerInfo/Name"), parent.BTD6Host?.account?.name || "");
			const hero = S.find("Heroes/HeroesAnim/Button"), icon = this.pack.ix.ui.heroIcons?.[P.d.hero];
			if (hero?.img && icon != null) hero.img.sp = icon;
		},
		MapSelectUI(S) {
			const list = this.maps(), per = 6, pages = Math.max(1, Math.ceil(list.length / per));
			this.page = Math.min(this.page, pages - 1);
			TABS.forEach((t, i) => { const g = S.find(`${t}/BgSelectedGlow`); if (g) g.on = i === this.tab; });
			S.find("PageLeftBtn").on = this.page > 0;
			S.find("PageRightBtn").on = this.page < pages - 1;
			this.shown = [];
			for (let k = 1; k <= 6; k++) {
				const holder = S.find(`Maps/Map_${k}`), m = list[this.page * per + k - 1];
				holder.on = !!m;
				if (!m) continue;
				this.shown[k] = m;
				const b = kid(holder, `Map_${k}`), img = S.find("MapMask/MapImage", b);
				img.img.sp = m.sprite; img.img.on = m.sprite != null;
				S.setText(kid(b, "Text"), this.str(m.id));
				const medals = S.find("Medals", b);
				for (const d of medals.kids) for (const md of d.kids) md.on = this.profile.hasMedal(m.id, d.n, md.n === "SpecialClicks" ? "-" : md.n);
			}
		},
		DifficultySelectUI(S) {
			const m = this.map;
			this.heading(this.str(m.id));
			DIFFS.forEach((d) => {
				const b = S.find(`Difficulties/${d}/Button`);
				const badge = kid(b, "BadgeImage");
				if (badge) badge.on = this.profile.hasMedal(m.id, d, "Standard");
				const cash = S.find("LargeAmount/CashReward", b);
				if (cash) S.setText(cash, String(mmReward(m.difficulty, d, "Standard", this.profile.hasMedal(m.id, d, "Standard"))));
			});
			// (the medal shown by the map's name: the best one won on it)
			const medals = S.find("Medals/Medals"), best = DIFFS.filter((d) => this.profile.hasMedal(m.id, d, "Standard")).pop();
			for (const [n, d] of [["Bronze", "Easy"], ["Silver", "Medium"], ["Gold", "Hard"]]) { const x = kid(medals, n); if (x) x.on = d === best; }
		},
		ModeSelectUI(S) {
			const m = this.map, d = this.difficulty;
			this.heading(this.str(m.id));
			for (const g of ["EasyModes", "MediumModes", "HardModes"]) S.find(g).on = g === `${d}Modes`;
			S.setText(S.find("MapInfo/DifficultyText"), this.str(d).toUpperCase());
			S.setText(S.find("DifficultyInfo/DifficultyDescription"), this.str(`${d} Description`, ""));
			// the difficulty's medal, as on DifficultySelectUI's buttons
			const dimg = S.find("MapInfo/DifficultyImage"), DS = this.screens.get("DifficultySelectUI");
			const src = DS?.find(`Difficulties/${d}/Button/BadgeImage`);
			if (dimg?.img && src?.img) dimg.img.sp = src.img.sp;
			for (const b of S.find(`${d}Modes`).kids) {
				const mode = MODE_DATA[b.n] || b.n, open = this.modeOpen(m.id, d, mode);
				const medalN = kid(b, "Medal");
				if (medalN) medalN.on = this.profile.hasMedal(m.id, d, mode);
				const lock = S.find("LockedState/Lock", b);
				if (lock) lock.on = !open;
				b.locked = !open;
			}
		},
		// a tower set's monkeys, 8 to a page, with their XP
		MonkeySelectUI(S) {
			const ids = this.setTowers(this.set), per = 8, pages = Math.max(1, Math.ceil(ids.length / per));
			this.mpage = Math.min(this.mpage, pages - 1);
			SETS.forEach((s, i) => { const g = S.find(`TowerSetButtons/${s}/BgSelectedGlow`); if (g) g.on = i === this.set; });
			S.find("PageLeftBtn").on = this.mpage > 0;
			S.find("PageRightBtn").on = this.mpage < pages - 1;
			const bg = S.refs?.[`MonkeyButton.towerContainerSprites.large.${SETS[this.set].toLowerCase()}`]?.sp, icons = this.pack.ix.ui.towerIcons;
			const P = this.profile, ranks = this.pack.ix.game?.ranks || [], rank = P.rank(ranks).rank;
			// (a locked tower: the next rank with its set's pick; a goal tower: rank 30, then its gift box)
			const pickAt = ranks.findIndex((x, i) => i + 1 > rank && x[1] === `Tower:${SETS[this.set]}`) + 1;
			this.mshown = [];
			const missing = [];
			for (let k = 1; k <= per; k++) {
				const holder = S.find(`Monkey_${k}`), id = ids[this.mpage * per + k - 1];
				holder.on = !!id;
				if (!id) continue;
				this.mshown[k] = id;
				const b = kid(holder, "Button"), bgN = kid(b, "Bg"), mon = kid(b, "Monkey");
				if (bgN?.img && bg != null) bgN.img.sp = bg;
				if (mon?.img) { mon.img.sp = icons[id]?.portrait ?? null; mon.img.on = mon.img.sp != null; }
				S.setText(kid(b, "MonkeyName"), this.str(id));
				S.setText(kid(b, "XpAmount"), `${this.str("XP")}: ${fmt(this.profile.towerXp(id))}`);
				const locked = !P.towerUnlocked(id), goal = id in GOAL_TOWERS;
				kid(b, "Locked").on = locked;
				// (upgrades ready to unlock with its XP: on how many paths; the Paragon's)
				const paths = this.model.upgradeXpPaths(id), ready = locked ? 0 : P.readyPaths(id, paths), sc = kid(b, "SeenCount");
				if (sc) { sc.on = ready > 0; if (ready) S.setText(kid(sc, "Text"), String(ready)); }
				const pa = kid(b, "ParagonAvailable");
				if (pa) pa.on = !locked && P.paragonReady(id, paths);
				if (!paths && !locked) missing.push(id);
				const at = !locked ? 0 : goal ? (rank < GOAL_RANK ? GOAL_RANK : 0) : pickAt, gu = kid(b, "GiftboxUnlock");
				gu.on = at > 0;
				if (at) S.setText(kid(gu, "UnlockText"), this.str("Unlock at level", "Unlock at level {0}").replace("{0}", at));
				// (its gift icon: only for a goal tower, which the Gift Box gives)
				const gi = kid(gu, "Icon");
				if (gi) gi.on = goal;
				const gb = kid(b, "Giftbox"), gf = kid(b, "GiftboxFillbar");
				gb.on = locked && goal && rank >= GOAL_RANK;
				gb.hit = true;
				gf.on = gb.on && P.d.goal === id;
				if (gf.on) {
					S.setText(S.find("Top/Count", gf), `${fmt(P.d.goalPops)}/${fmt(GOAL_TOWERS[id])}`);
					const bar = kid(gf, "Bar");
					if (bar) { bar.r[0] = 0; bar.r[2] = Math.min(1, P.d.goalPops / GOAL_TOWERS[id]); bar.r[4] = bar.r[6] = 0; }
				}
			}
			this.loadUpLists(missing);
		},
		// UpgradeScreen: the tower's 15 upgrades (owned blue, unlockable with
		// its XP green, too dear red, not open yet grey), the selected one's
		// portrait, name, in-game price and its unlock button
		async TowerUpgradesUI(S) {
			const id = this.tower, P = this.profile, ups = await this.model.upgrades(id), xp = P.towerXp(id);
			const keys = this.pack.ix.ui.spriteKeys, theme = (t, state) => keys[S.refs?.[`UpgradeDetails.${t === 4 ? "tier5Theme" : "standardTheme"}.${state}`]];
			const iconOf = (u) => (u?.icon == null ? null : keys[u.icon.guidRef ?? u.icon] ?? null);
			S.setText(S.find("TowerInfo/TowerTitle"), this.str(id).toUpperCase());
			S.setText(S.find("TowerInfo/TowerDescription"), this.str(`${id} Description`, ""));
			S.setText(S.find("TowerInfo/XPToSpend"), `${this.str("XP")} ${fmt(xp)}`);
			if (!this.selUp || this.selUp.id !== id) {
				// the first upgrade that can be unlocked, else the first one
				let pick = { path: 0, tier: 0 };
				outer: for (let t = 0; t < 5; t++) for (let p = 0; p < 3; p++) { const u = ups[p][t]; if (u && !P.upgradeUnlocked(u.name)) { pick = { path: p, tier: t }; break outer; } }
				this.selUp = { id, ...pick };
			}
			// upgrades newly ready to unlock: NEW while this tower is up (SetNewlyUnlocked), and
			// seen from now on (their "upgrade ready" marks go)
			if (this.newUps?.id !== id) this.newUps = { id, names: new Set() };
			const fresh = [];
			ups.forEach((path) => path.forEach((u, t) => { if (!P.upgradeUnlocked(u.name) && xp >= u.xpCost && (t === 0 || P.upgradeUnlocked(path[t - 1].name)) && !P.seen.has(u.name)) fresh.push(u.name); }));
			for (const n of fresh) this.newUps.names.add(n);
			P.markSeen(fresh);
			const state = (p, t) => {
				const u = ups[p]?.[t];
				if (!u) return null;
				if (P.upgradeUnlocked(u.name)) return "owned";
				if (t > 0 && !P.upgradeUnlocked(ups[p][t - 1].name)) return "closed";
				return xp >= u.xpCost ? "avaliable" : "cantAfford";
			};
			this.upBtns.forEach((row, p) => row.forEach((b, t) => {
				const u = ups[p][t], st = state(p, t);
				b.on = !!u;
				if (!u) return;
				const btn = kid(b, "UpgradeButton"), icon = kid(btn, "UpgradeIcon");
				// (a closed tier 5 keeps its tier 5 look, locked)
				btn.img.sp = (st === "closed" ? (t === 4 ? theme(4, "cantAfford") : null) : theme(t, st)) ?? btn.grey;
				if (icon?.img) { icon.img.sp = iconOf(u); icon.img.on = icon.img.sp != null; icon.img.gray = st === "closed"; }
				const name = kid(btn, "UpgradeName"), cost = kid(btn, "UpgradeCost");
				S.setText(name, this.str(u.name));
				name.on = st === "owned";
				if (cost) { cost.on = st !== "owned"; S.setText(cost, `${this.str("XP")}: ${fmt(u.xpCost)}`); }
				const glow = kid(b, "SelectedGlow");
				if (glow) glow.on = this.selUp.path === p && this.selUp.tier === t;
				const nu = kid(b, "NewUnlock");
				if (nu) nu.on = st === "avaliable" && this.newUps.names.has(u.name);
			}));
			// the Paragon: open once the three tier 5s are unlocked, then for its XP
			const pu = this.model.paragon(id), pst = pu ? await P.paragonState(id) : null;
			if (this.paraBtn) {
				this.paraBtn.on = !!pu;
				const pn = S.find("ParagonPanel", this.paraBtn);
				if (pu && pn) {
					const btn = S.find("Upgrade/UpgradeButton", pn), icon = kid(btn, "UpgradeIcon"), name = kid(btn, "UpgradeName"), cost = kid(btn, "UpgradeCost");
					if (icon?.img) { icon.img.sp = iconOf(pu); icon.img.on = icon.img.sp != null; icon.img.gray = pst === "closed"; }
					S.setText(name, this.str(pu.name));
					if (name) name.on = pst === "owned";
					if (cost) { cost.on = pst !== "owned"; S.setText(cost, `${this.str("XP")}: ${fmt(pu.xpCost)}`); }
					const lf = kid(pn, "LockedFrame");
					if (lf) lf.on = pst === "closed";
					const g = S.find("Upgrade/SelectedGlowParagon", pn);
					if (g) g.on = this.selUp.path === -1;
				}
			}
			// the selected upgrade
			const { path: p, tier: t } = this.selUp, isP = p === -1 && !!pu, u = isP ? pu : ups[p]?.[t], st = isP ? pst : state(p, t), D = S.find("UpgradeInfo/UpgradeDetails");
			const bgSp = this.screens.get("MonkeySelectUI")?.refs?.[`MonkeyButton.towerContainerSprites.large.${({ 1: "primary", 2: "military", 4: "magic", 8: "support" })[setOf(this.model, id)] || "primary"}`]?.sp;
			const bgN = S.find("PortraitBackground", D), pic = S.find("PortraitImage", D);
			if (bgN?.img && bgSp != null) bgN.img.sp = bgSp;
			const tiers = [0, 0, 0]; tiers[p] = t + 1;
			if (pic?.img) { pic.img.sp = this.pack.ix.ui.towerIcons[id]?.tiers?.[isP ? "600" : tiers.join("")] ?? this.pack.ix.ui.towerIcons[id]?.portrait ?? null; pic.img.on = pic.img.sp != null; pic.img.gray = st !== "owned"; }
			const t5 = S.find("Tier5PortraitUnlockEffect", D);
			if (t5) t5.on = (t === 4 || isP) && st !== "owned";
			S.setText(S.find("UpgradeName", D), this.str(u?.name ?? ""));
			S.find("ButtonGroup/Unlocked", D).on = st === "owned";
			const unlock = S.find("ButtonGroup/UpgradeUnlockButton", D);
			unlock.on = st !== "owned";
			unlock.img.gray = st !== "avaliable";
			S.setText(kid(unlock, "UnlockCost"), `${this.str("Unlock").toUpperCase()}
${this.str("XP")} ${fmt(u?.xpCost ?? 0)}`);
			S.setText(S.find("Cost/InGameCostValue", D), "$" + fmt(u?.cost ?? 0));
			this.upgradePopup(S, isP ? S.find("Upgrade/UpgradeButton", S.find("ParagonPanel", this.paraBtn)) : this.upBtns[p]?.[t] && kid(this.upBtns[p][t], "UpgradeButton"), u, isP ? 5 : t);
		},
		// the heroes: owned (the chosen one ticked) or for Monkey Money at any
		// rank (the ones a rank gives: free before it); the viewed one's
		// portrait, name, levels and its select / unlock button
		async HeroDetailsUI(S) {
			const P = this.profile, H = this.pack.ix.ui.heroes;
			const icons = this.pack.ix.ui.heroIcons || {}, tIcons = this.pack.ix.ui.towerIcons;
			this.heroView ??= P.d.hero;
			const st = (id) => (P.heroOwned(id) ? "owned" : "buy"), price = (id) => (H[id]?.mm ? fmt(H[id].mm) : this.str("Free"));
			for (const b of this.heroBtns) {
				const id = b.hero, s = st(id), pic = kid(b, "Hero");
				pic.img.sp = icons[id] ?? tIcons[id]?.icon ?? null;
				pic.img.on = pic.img.sp != null;
				const lock = kid(b, "Lock");
				lock.on = s === "locked";
				S.setText(S.find("Layout/LockText", lock), this.str("Loot.InstaRank.Description", "Lvl {0}").replace("{0}", this.heroRank(id)));
				S.find("Layout/LockedBuy", lock).on = false;
				const buy = kid(b, "Buy");
				buy.on = s === "buy";
				S.setText(kid(buy, "CashText"), price(id));
				kid(b, "SelectedTick").on = P.d.hero === id;
				kid(b, "BgSelectedGlow").on = this.heroView === id;
			}
			S.setText(S.find("LeftSideGroup/HeroCount"), `${this.heroBtns.filter((b) => P.heroOwned(b.hero)).length}/${this.heroBtns.length}`);
			const id = this.heroView, s = st(id), h = H[id] || {};
			const portrait = S.find("HeroDetail/HeroPortrait");
			portrait.img.sp = h.portrait ?? tIcons[id]?.portrait ?? null;
			portrait.img.on = portrait.img.sp != null;
			// (each hero's own background prefab is not in the scene: Quincy's, in the hero's colour)
			const stripe = S.find("HeroBgContainer/QuincyBg/Stripe");
			if (stripe?.img && h.tint) stripe.img.c = [h.tint[0] * 0.3, h.tint[1] * 0.3, h.tint[2] * 0.3, 0.35];
			S.setText(S.find("TopDetail/HeroName/TextName"), this.str(id).toUpperCase());
			S.setText(S.find("TopDetail/HeroName/HeroType"), this.str(`${id} Short Description`, ""));
			S.setText(S.find("Upgrades/InfoPanel/Description"), this.str(`${id} Description`, ""));
			const panels = S.find("Upgrades").kids.filter((k) => k.n.startsWith("UpgradePanel"));
			panels.forEach((p, i) => {
				S.setText(S.find("GroupLayout/LevelContainer/Text", p), String(i + 1));
				S.setText(S.find("GroupLayout/Description", p), this.str(`${id} Level ${i + 1} Description`, ""));
			});
			// in-game price: the hero's TowerModel
			const cost = "$" + fmt(await this.heroCost(id));
			const C = S.find("HeroSelectCosts");
			for (const n of S.all("InGameCostText")) S.setText(n, cost);
			kid(C, "InGameCost").on = s === "owned" && P.d.hero !== id;
			kid(C, "SelectHero").on = s === "owned" && P.d.hero !== id;
			S.setText(S.find("SelectHero/Text", C), this.str("Select"));
			kid(C, "Selected Text").on = s === "owned" && P.d.hero === id;
			const req = kid(C, "Hero Requirements");
			req.on = s === "locked";
			S.setText(S.find("Lock/Locked Text", req), this.str("Unlock at level", "Unlock at level {0}").replace("{0}", this.heroRank(id)));
			const bh = kid(C, "Buy Hero Requirements");
			bh.on = s === "buy";
			const bb = kid(bh, "BuyButton");
			S.setText(kid(bb, "TextCount"), price(id));
			bb.img.gray = P.d.mm < (h.mm ?? 0);
			S.find("Upgrades").r[5] = 0;
		},
		// a tree's skills: learned (lit), ready to learn (pulsing), or not open
		// yet (grey); the selected one in the panel below with Assign +1
		KnowledgeSkillTreeUI(S) {
			const P = this.profile, all = this.pack.ix.game?.knowledge || [], pg = this.kPages[this.kpage];
			this.kPages.forEach((p, i) => (p.page.on = i === this.kpage));
			S.setText(S.find("TitleBox/TitleTxt"), this.str(`${pg.set} Knowledge`));
			S.find("TitleBox/PageLeftBtn").on = this.kpage > 0;
			S.find("TitleBox/PageRightBtn").on = this.kpage < this.kPages.length - 1;
			for (const n of pg.skills) {
				const k = n.kn, has = P.hasKnowledge(k.id), open = P.knowledgeOpen(all, k), btn = kid(n, "KnowledgeTreeBtn"), ic = kid(btn, "Icon");
				if (ic?.img) ic.img.gray = !has && !open;
				kid(btn, "Highlight").on = has || this.kSel === k.id;
				kid(btn, "Highlight Pulse").on = !has && P.canLearn(all, k);
			}
			const panel = S.find("SelectedPanel"), sel = pg.skills.find((n) => n.kn.id === this.kSel);
			panel.on = !!sel;
			if (!sel) return;
			const k = sel.kn, has = P.hasKnowledge(k.id), open = P.knowledgeOpen(all, k);
			panel.r[5] = 240;
			const icon = S.find("Panel/SkillIcon", panel), src = S.find("KnowledgeTreeBtn/Icon", sel);
			icon.img.sp = src?.img?.sp ?? null;
			S.setText(S.find("Panel/TitleTxt", panel), this.str(k.id));
			S.setText(S.find("LayoutGroup/DescTxt", panel), this.str(`${k.id}Description`, ""));
			const add = S.find("LayoutGroup/AddPointButton", panel);
			add.on = !has;
			if (kid(add, "Image").img) kid(add, "Image").img.gray = !P.canLearn(all, k);
			kid(add, "MonkeyMoney").on = !!k.mm;
			S.setText(S.find("MonkeyMoney/TextCount", add), fmt(k.mm || 0));
			// why it can't be learned yet: points in the tree, the skill before it, points to spend
			const short = k.need - P.spent(all, k.cat), pre = k.pre.length && !k.pre.some((p) => P.hasKnowledge(p));
			const why = has ? this.str("Purchased") : short > 0 ? this.str("Knowledge Requirement").replace("{0}", short).replace("{1}", this.str(pg.set)) : pre ? k.pre.map((p) => this.str(p)).join(" / ") : !open ? "" : P.d.kp < 1 ? this.str("Knowledge Requirement Points") : "";
			S.setText(S.find("Panel/PrereqTxt", panel), why);
		},
	};
	// the heroes, in HeroDetailsModel order
	heroList() { return Object.keys(this.pack.ix.ui.heroes || {}); }
	// the rank a hero is bought from (HeroDetailsModel.visiblePlayerLevel), or
	// the rank that gives it ("Hero:Gwendolin")
	heroRank(id) {
		const r = (this.pack.ix.game?.ranks || []).findIndex((x) => x[1] === `Hero:${id}`);
		return r >= 0 ? r + 1 : this.pack.ix.ui.heroes?.[id]?.rank || 1;
	}
	async heroCost(id) {
		this.heroCosts ||= new Map();
		if (!this.heroCosts.has(id)) this.heroCosts.set(id, this.model.towerFiles[id] ? ((await this.model.subTower(id).catch(() => null))?.cost ?? 0) : 0);
		return this.heroCosts.get(id);
	}
	// a tower set's shop towers, in the shop's order
	setTowers(set) { return this.model.towerSet.map((t) => t.id).filter((id) => this.model.towerFiles[id] && setOf(this.model, id) === SET_BITS[set]); }
	modeOpen(map, d, mode) {
		const need = MODE_NEEDS[mode];
		return !need || this.profile.hasMedal(map, d, need);
	}
	// the maps in the selected tab, in the game's map-select order
	maps() { return (this.pack.ix.game?.maps || []).filter((m) => m.packed && m.difficulty === this.tab); }

	// ---- input ----
	input() {
		const c = this.canvas;
		const pixel = (e) => { const rc = c.getBoundingClientRect(); return [((e.clientX - rc.left) / rc.width) * c.width, ((e.clientY - rc.top) / rc.height) * c.height]; };
		c.addEventListener("contextmenu", (e) => e.preventDefault());
		c.addEventListener("pointerdown", (e) => { if (this.stopped) return; c.focus(); if (e.button === 0) this.click(...pixel(e)); });
		addEventListener("keydown", (e) => {
			if (this.stopped || this.noticeBusy) return;
			// (Join Match's code, typed)
			if (this.cur?.name === "CoopJoinMatchUI" && this.typeCode(e)) return;
			if (e.code === "Escape" || e.code === "Backspace") { if (this.noticeOn) this.closeNotice(); else this.back(); }
		});
		addEventListener("paste", (e) => { if (!this.stopped && this.cur?.name === "CoopJoinMatchUI" && !this.joining) this.pasteCode(e.clipboardData?.getData("text") || ""); });
		c.addEventListener("wheel", (e) => {
			if (this.stopped) return;
			const U = this.ui, [px, py] = pixel(e);
			if (this.cur?.scroll(px / U.scale, (U.px[1] - py) / U.scale, e.deltaY * (e.deltaMode ? 40 : 1) * 2)) e.preventDefault();
		}, { passive: false });
	}
	click(px, py) {
		const U = this.ui, x = px / U.scale, y = (U.px[1] - py) / U.scale;
		if (this.popup) { if (this.popCur?.click?.call(this, this.popup, this.popup.hit(x, y))) return; this.nextPopup(); return; }
		// (co-op's message: busy, or closed with a click)
		if (this.noticeBusy) return;
		if (this.noticeOn) { this.closeNotice(); return; }
		const F = this.fg, fh = F.hit(x, y);
		if (fh && within(F, fh, ["Back"])) { this.back(); return; }
		if (fh && this.coop && within(F, fh, ["ChangeHeroButton"])) { this.show("HeroDetailsUI"); return; }
		const S = this.cur, n = S.hit(x, y);
		if (n && this.onClick[S.name]) this.onClick[S.name].call(this, S, n, x);
	}
	onClick = {
		InstaPowersCollectionUI(S, n) {
			const tab = within(S, n, ["PowersTitle", "InstaTowerMenuBtn"]);
			if (tab && this.instaScr) { this.instaTab = tab.n === "InstaTowerMenuBtn"; this.instaView = null; return this.fill.InstaPowersCollectionUI.call(this, S); }
			if (this.instaTab) {
				for (let m = n; m; m = up(S, m)) if (m.instaType) { this.instaView = m.instaType; this.instaAll = false; return this.fillInsta(S); }
				if (within(S, n, ["CollectionViewToggle"])) { this.instaAll = !this.instaAll; return this.fillInsta(S); }
				const pg = within(S, n, ["PageLeftBtn", "PageRightBtn"]);
				if (pg && this.instaView) {
					const ids = this.instaIds, i = ids.indexOf(this.instaView);
					this.instaView = ids[(i + (pg.n === "PageLeftBtn" ? -1 : 1) + ids.length) % ids.length];
					return this.fillInsta(S);
				}
				return;
			}
			for (let m = n; m; m = up(S, m)) if (m.power) { this.powerSel = m.power.id; return this.fill.InstaPowersCollectionUI.call(this, S); }
			const p = (this.pack.ix.game?.powers || []).find((x) => x.id === this.powerSel);
			if (p && within(S, n, ["AddButton"]) && this.profile.buyPower(p)) {
				this.refreshFg();
				this.fill.InstaPowersCollectionUI.call(this, S);
			}
		},
		StoreUI(S, n) {
			const t = within(S, n, STORE_TABS.map((x) => x[0]));
			if (t) { this.storeTab = STORE_TABS.find((x) => x[0] === t.n)[1]; return this.fill.StoreUI.call(this, S); }
			for (let m = n; m; m = up(S, m)) if (m.product) return this.storePopup(m.product);
		},
		MainMenuUi(S, n) {
			const b = within(S, n, ["Play", "CoOp", "Monkeys", "Heroes", "Knowledge", "Powers", "Store"]);
			if (b?.n === "CoOp") return this.show("PlaySocialUI");
			if (b?.n === "Store") return this.show("StoreUI");
			if (b?.n === "Powers") return this.show("InstaPowersCollectionUI");
			if (b?.n === "Play") this.show("MapSelectUI");
			else if (b?.n === "Monkeys") { this.set ??= 0; this.mpage ??= 0; this.show("MonkeySelectUI"); }
			else if (b?.n === "Heroes") this.show("HeroDetailsUI");
			else if (b?.n === "Knowledge") { this.kpage ??= 0; this.show("KnowledgeSkillTreeUI"); }
		},
		MonkeySelectUI(S, n) {
			const t = within(S, n, SETS);
			if (t) { this.set = SETS.indexOf(t.n); this.mpage = 0; this.fill.MonkeySelectUI.call(this, S); return; }
			if (within(S, n, ["PageLeftBtn"])) { this.mpage--; this.fill.MonkeySelectUI.call(this, S); return; }
			if (within(S, n, ["PageRightBtn"])) { this.mpage++; this.fill.MonkeySelectUI.call(this, S); return; }
			const m = within(S, n, ["Monkey_1", "Monkey_2", "Monkey_3", "Monkey_4", "Monkey_5", "Monkey_6", "Monkey_7", "Monkey_8"]);
			// (a goal tower's gift box: the game's pops go to it from now on)
			if (m && within(S, n, ["Giftbox", "GiftboxFillbar"])) {
				this.profile.setGoal(this.mshown[+m.n.slice(7)]);
				this.fill.MonkeySelectUI.call(this, S);
				this.notice(this.str("MonkeySelectedForUnlock"));
				return;
			}
			if (m && this.mshown[+m.n.slice(7)]) { this.tower = this.mshown[+m.n.slice(7)]; this.newUps = null; this.show("TowerUpgradesUI"); }
		},
		async TowerUpgradesUI(S, n) {
			for (let m = n; m; m = up(S, m)) if (m.up) { this.selUp = { id: this.tower, ...m.up }; return this.fill.TowerUpgradesUI.call(this, S); }
			if (within(S, n, ["UpgradeUnlockButton"])) {
				if (await (this.selUp.path === -1 ? this.profile.unlockParagon(this.tower) : this.profile.unlock(this.tower, this.selUp.path, this.selUp.tier + 1))) { this.refreshFg(); await this.fill.TowerUpgradesUI.call(this, S); }
				return;
			}
			const arrow = within(S, n, ["NextTower", "PrevTower"]);
			if (arrow) {
				const all = SETS.flatMap((s, i) => this.setTowers(i)), i = all.indexOf(this.tower);
				this.tower = all[(i + (arrow.n === "NextTower" ? 1 : -1) + all.length) % all.length];
				this.selUp = null;
				return this.fill.TowerUpgradesUI.call(this, S);
			}
		},
		async HeroDetailsUI(S, n) {
			for (let m = n; m; m = up(S, m)) if (m.hero) { this.heroView = m.hero; return this.fill.HeroDetailsUI.call(this, S); }
			const id = this.heroView;
			if (within(S, n, ["SelectHero"])) { this.profile.selectHero(id); return this.fill.HeroDetailsUI.call(this, S); }
			if (within(S, n, ["BuyButton"]) && this.profile.buyHero(id, this.pack.ix.ui.heroes[id]?.mm ?? 0)) {
				this.refreshFg();
				return this.fill.HeroDetailsUI.call(this, S);
			}
		},
		KnowledgeSkillTreeUI(S, n) {
			const pages = this.kPages.length;
			if (within(S, n, ["PageLeftBtn"])) { this.kpage = Math.max(0, this.kpage - 1); this.kSel = null; return this.fill.KnowledgeSkillTreeUI.call(this, S); }
			if (within(S, n, ["PageRightBtn"])) { this.kpage = Math.min(pages - 1, this.kpage + 1); this.kSel = null; return this.fill.KnowledgeSkillTreeUI.call(this, S); }
			if (within(S, n, ["AddPointButton"])) {
				const k = (this.pack.ix.game?.knowledge || []).find((x) => x.id === this.kSel);
				if (k && this.profile.learn(this.pack.ix.game.knowledge, k)) {
					// Elite Military Training: a one-off 1000 XP to each Military monkey
					if (k.id === "EliteMilitaryTraining") { for (const id of this.setTowers(1)) this.profile.d.xp[id] = this.profile.towerXp(id) + 1000; this.profile.save(); }
					this.refreshFg();
				}
				return this.fill.KnowledgeSkillTreeUI.call(this, S);
			}
			for (let m = n; m; m = up(S, m)) if (m.kn) { this.kSel = m.kn.id; return this.fill.KnowledgeSkillTreeUI.call(this, S); }
		},
		MapSelectUI(S, n) {
			const t = within(S, n, TABS);
			if (t) { this.tab = TABS.indexOf(t.n); this.page = 0; this.fill.MapSelectUI.call(this, S); return; }
			if (within(S, n, ["PageLeftBtn"])) { this.page--; this.fill.MapSelectUI.call(this, S); return; }
			if (within(S, n, ["PageRightBtn"])) { this.page++; this.fill.MapSelectUI.call(this, S); return; }
			const m = within(S, n, ["Map_1", "Map_2", "Map_3", "Map_4", "Map_5", "Map_6"]);
			if (m && this.shown[+m.n.slice(4)]) { this.map = this.shown[+m.n.slice(4)]; this.show("DifficultySelectUI"); }
		},
		DifficultySelectUI(S, n) {
			const d = within(S, n, DIFFS);
			if (d) { this.difficulty = d.n; this.show("ModeSelectUI"); }
		},
		ModeSelectUI(S, n) {
			const group = S.find(`${this.difficulty}Modes`);
			for (let m = n; m; m = up(S, m)) if (m.p === group.i) { if (!m.locked) this.start(this.map.id, this.difficulty, MODE_DATA[m.n] || m.n); return; }
		},
	};

	// ---- the main menu's world ----
	async world() {
		const w = this.pack.ix.menuWorld;
		if (!w) return;
		this.worldInst = (await this.scene.add(w.graph)).asScene();
		const cam = w.cameras[0], camWorld = new Float32Array(cam.world), view = mat4(), proj = mat4(), vp = mat4();
		invRigid(view, camWorld);
		for (const i of [2, 6, 10, 14]) view[i] = -view[i]; // Unity's view space looks down -z
		this.cam = { def: cam, view, proj, vp, fwd: [camWorld[8], camWorld[9], camWorld[10]] };
	}
	// the blurred copy's framebuffer (1/BLUR of the canvas)
	blurTarget(w, h) {
		const gl = this.G.gl, bw = Math.max(1, Math.round(w / BLUR)), bh = Math.max(1, Math.round(h / BLUR));
		let b = this.blur;
		if (b && b.w === bw && b.h === bh) return b;
		if (b) { gl.deleteFramebuffer(b.fb); gl.deleteTexture(b.tex.t); gl.deleteRenderbuffer(b.depth); }
		const tex = this.G.rgbaTexture(bw, bh, null), fb = gl.createFramebuffer(), depth = gl.createRenderbuffer();
		gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, bw, bh);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.t, 0);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		return (this.blur = { w: bw, h: bh, fb, tex, depth });
	}

	// ---- each frame ----
	resize() {
		const c = this.canvas, scale = Math.min(devicePixelRatio || 1, 1.5);
		const w = Math.round(c.clientWidth * scale), h = Math.round(c.clientHeight * scale);
		if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
		if (this.ui.px?.[0] !== w || this.ui.px?.[1] !== h) this.ui.resize(w, h);
	}
	draw(dt) {
		this.resize();
		const gl = this.G.gl, c = this.canvas;
		const blurred = this.cur && this.cur.name !== "MainMenuUi";
		// (a screen with a backdrop of its own hides the world: it isn't drawn)
		const ownBg = blurred && !!(SCREEN_BG[this.cur.name] || this.menuBg(this.cur.name));
		gl.clearColor(0, 0, 0, 1);
		if (this.worldInst && !ownBg) {
			const cam = this.cam, d = cam.def;
			this.worldInst.update();
			this.worldInst.animate(dt);
			const target = blurred ? this.blurTarget(c.width, c.height) : null;
			gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
			gl.viewport(0, 0, target ? target.w : c.width, target ? target.h : c.height);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
			perspective(cam.proj, d.fov, c.width / c.height, d.near, d.far);
			mul(cam.vp, cam.proj, cam.view);
			this.scene.draw(cam);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		}
		gl.viewport(0, 0, c.width, c.height);
		if (!this.worldInst || blurred) { if (!this.worldInst) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT); }
		const list = [];
		if (blurred && (this.blur || ownBg)) list.push(this.blurLayer);
		if (this.cur) list.push(this.cur);
		list.push(this.fg);
		if (this.popup) list.push(this.popup);
		this.ui.draw(list);
	}
	// MenuBackgrounds: a screen's own backdrop (CommonBackgroundScreen.GetScreenBackground),
	// its texture loaded on first sight -> { tex, mb, e } once it is
	menuBg(name) {
		const mb = this.pack.ix.ui.menuBg?.[name];
		if (!mb) return null;
		const T = (this.bgTex ||= new Map());
		if (!T.has(mb.tex)) { T.set(mb.tex, null); this.pack.texture(mb.tex).then((t) => T.set(mb.tex, t)); }
		const tex = T.get(mb.tex);
		return tex ? { tex, mb, e: this.pack.ix.textures[mb.tex] } : null;
	}
	get blurLayer() {
		return this._bl ||= {
			visible: true,
			draw: (U) => {
				U.clip(null);
				if (this.blur) U.setTex(this.blur.tex);
				// a 3x3 blur over the small copy (mode 4: p0.yz = its texel size)
				const bg = SCREEN_BG[this.cur?.name], own = !bg && this.menuBg(this.cur?.name);
				if (bg) U.quad([[0, 0], [U.w, 0], [U.w, U.h], [0, U.h]], 0, 0, 1, 1, bg, [6, 1, 0.7, 0]);
				else if (own) {
					// (tilesPerHeight down the screen, square tiles across; -1: the texture once, stretched)
					const { mb, e } = own, sy = mb.tiles > 0 ? mb.tiles : 1, sx = mb.tiles > 0 ? (mb.tiles * U.w * e.h) / (U.h * e.w) : 1;
					U.setTex(own.tex);
					U.quad([[0, 0], [U.w, 0], [U.w, U.h], [0, U.h]], 0, 0, 1, 1, mb.c, [7, 1, Math.max(0, mb.vig), 0], [sx, sy, 0, 0]);
				} else if (this.blur) U.quad([[0, 0], [U.w, 0], [U.w, U.h], [0, U.h]], 0, 0, 1, 1, BLUR_TINT, [4, 1 / this.blur.w, 1 / this.blur.h, 0]);
			},
		};
	}
}
Object.assign(Menus.prototype, coopMethods);
