// The in-game HUD, from the game's own prefabs (InGame's inGameMenuDefs):
// MainHudLeftAlign (lives, cash), MainHudRightAlign (round, pause),
// RightPanel (the shop: a TowerButton per tower, Go / fast forward) and
// TowerSelectionMenu (the selected tower: upgrades, targeting, sell), with
// the selected theme (TowerSelectionMenuThemes' "Default") on top of it.
import { Ui } from "./ui.js";
import { CoopHud } from "./coophud.js";
import { EMPTY as EMPTY_ITEM, AVAILABLE as ITEM_OK, CANT_AFFORD as ITEM_POOR, MAX_USED as ITEM_MAXED, RESTRICTED as ITEM_BANNED } from "./geraldo.js";

export const kid = (n, name) => (n && n.kids.find((k) => k.n === name)) || null;
export const at = (n, p) => { for (const s of p.split("/")) n = kid(n, s); return n; };
const withScript = (S, s, from = null) => {
	if (!from) return S.nodes.find((n) => n.s?.includes(s)) || null;
	const walk = (n) => { if (n.s?.includes(s)) return n; for (const k of n.kids) { const f = walk(k); if (f) return f; } return null; };
	return walk(from);
};
const money = (v) => "$" + Math.floor(v).toLocaleString("en-US");
const RED = [1, 0.25, 0.2, 1], WHITE = [1, 1, 1, 1];
// each shop tower's TowerModel.towerSet (1 primary, 2 military, 4 magic,
// 8 support, 16 hero), read from the game's models: the pack's tower list
// doesn't carry it, and the shop needs it before a tower's file is loaded
export const TOWER_SET = {
	DartMonkey: 1, BoomerangMonkey: 1, BombShooter: 1, TackShooter: 1, IceMonkey: 1, GlueGunner: 1, Desperado: 1,
	SniperMonkey: 2, MonkeySub: 2, MonkeyBuccaneer: 2, MonkeyAce: 2, HeliPilot: 2, MortarMonkey: 2, DartlingGunner: 2,
	WizardMonkey: 4, SuperMonkey: 4, NinjaMonkey: 4, Alchemist: 4, Druid: 4, Mermonkey: 4, Skywarden: 4,
	BananaFarm: 8, SpikeFactory: 8, MonkeyVillage: 8, EngineerMonkey: 8, BeastHandler: 8, Sheriff: 16,
};
// a target type's name in the selected-tower panel (the game's TT_ strings)
const TARGET_TT = { First: "TT_First", Last: "TT_Last", Close: "TT_Close", Strong: "TT_Strong", Track: "TT_Track", CloseTrack: "TT_CloseTrack", SmartTrack: "TT_SmartTrack", AutoTrack: "TT_AutoTrack", Circle: "TT_Circle", Eight: "TT_FigureEight", Infinite: "TT_FigureInfinite", Centered: "TT_Centered", Follow: "TT_FollowCursor", Lock: "TT_LockInPlace", Patrol: "TT_PatrolPoints", Pursuit: "TT_Pursuit", Pointer: "TT_FollowMouse", Independent: "TT_TargetIndependant", Random: "TT_RandomPosition", Submerge: "TT_Submerge", Friendly: "TT_FriendlyTarget" };
// the target types that take a point the player sets (Set Target: a click on the target box)
const SET_TARGET = new Set(["Point", "Lock", "Patrol"]);
export const setOf = (model, id) => model.towerFiles[id]?.set ?? TOWER_SET[id] ?? (model.heroSet.some((h) => h.id === id) ? 16 : 0);
const SET_NAME = { 1: "primary", 2: "military", 4: "magic", 8: "support", 16: "hero" };
// nodes the in-game screens have for things this rebuild doesn't have (co-op,
// races, boss events, Rogue, challenges and the map editor, the store, audio: the
// rebuild has no sound)
const PAUSE_OFF = ["JewelBar", "BossRushTickets", "SidePanel", "SidePanelR", "ChallengeRules", "CTTileID", "DragAndDrop", "GameHints", "HorzLayout", "Jukebox", "Goals", "ReportButton", "NkVerified", "RogueStagePause", "ChimpsOn", "InfoBtn",
	"Store", "ConsoleControls", "RetryFromCheckpointBtn", "RetryForMMButton", "PurchaseRaceTickets", "BossRushTryAgainTicket", "BossRushTryAgainMM", "ResetMap", "SaveMap", "MusicBG", "FXBG", "HeroVOBG"];
const VICTORY_OFF = ["StatsBackground", "GoldenBloonContainer", "MonkeyTeamsContainer", "CalloutData", "AccoladeFloats", "Completed", "UserChalObject", "NextButton", "ReviewMapBtn"];
const DEFEAT_OFF = ["AccoladeFloats", "UserChalObject", "Body", "LivesLostBloons", "AlternateGameOverMessage", "StatsContainer", "NextButton", "CalloutData", "ReviewMapBtn", "ContinueButton", "RetryForMMButton", "RetryNoMMRaceButton", "RetryLastRound", "PurchaseRaceTickets"];

export class Hud {
	// game: { sim, model, pack, profile, place(base, x, y), towerDraw, ... }
	constructor(G, game) {
		this.game = game;
		this.gifts = []; // Insta Monkeys given, their reward screens to show
		this.ui = new Ui(G, game.pack);
		this.selected = null;
		this.placing = null; // tower id being placed
		this.hover = null;
		this.scroll = 0;
	}
	str(id, fallback = id) { return this.strings?.[id] ?? fallback; }
	localize(S) { if (S) for (const n of S.nodes) if (n.tx?.loc && this.strings[n.tx.loc] !== undefined) n.text = this.strings[n.tx.loc]; }
	// shopTowers: the mode's towers in shop order; hero: the hero's id (first in the shop) or null
	async load(shopTowers, hero = null) {
		const U = this.ui, pack = this.game.pack;
		const names = ["MainHudLeftAlign", "MainHudRightAlign", "RightPanel", "TowerSelectionMenu", "TowerButton", "TowerTheme", "AbilitiesPanel"];
		const [left, right, shop, sel, btn, theme, abil] = await Promise.all(names.map((n) => (pack.ix.ui.screens[n] ? U.screen(n) : null)));
		Object.assign(this, { left, right, shop, sel, abil });
		this.strings = await pack.json(pack.ix.ui.strings);
		if (pack.ix.ui.range != null) this.rangeTex = await pack.texture(pack.ix.ui.range);
		for (const S of [left, right, shop, sel, btn, theme]) this.localize(S);
		// what the game's scripts turn off outside their modes (Twitch, co-op,
		// Rogue, Boss Rush, the 4:3 and 3D shop layouts…)
		const hide = (S, names) => { for (const nm of names) for (const n of S.all(nm)) n.on = false; };
		hide(left, ["TwitchButton", "FxScaleWatermark", "ManaShield", "SoulBarrier", "BossRushLives", "LivesDrain", "ThriveGlow", "CashGoal", "Debt", "DoubleCashMode"]);
		hide(right, ["FastTrack", "RoundMixUp", "Checkpoint", "RogueInventoryBtn", "RogueQueuedBoostBtn"]);
		hide(shop, ["ShopMenu4:3", "ShopMenu3D", "CancelPurchaseButton", "ConfirmlPurchaseButton", "PowersButton", "ToggleBloons", "SendRound", "GoButtonGlowPulse"]);
		this.cashText = withScript(left, "CashDisplay");
		this.livesText = withScript(left, "HealthDisplay");
		this.roundText = withScript(right, "RoundDisplay");
		this.screens = [left, right, shop, sel];
		// co-op: the players' panel, the build areas, its messages (coophud.js)
		if (this.game.coop && pack.ix.ui.screens.CoopManager) { this.coopHud = new CoopHud(this); await this.coopHud.load(); this.coopUi = this.coopHud.S; }
		if (pack.ix.ui.screens.RemovablePanel && this.game.sim.removables?.length) await this.loadRemovable();

		// the shop: a TowerButton per tower, in the grid
		const sorter = shop.find("Sorter");
		sorter.grid = true;
		for (const k of sorter.kids) k.on = false; // (template children, if any)
		for (const [k, f] of btn.fonts) shop.fonts.set(k, f);
		this.buttons = [];
		const icons = pack.ix.ui.towerIcons;
		// TowerPurchaseButton2D: the button's background by the tower's set (TowerBackgroundSprites)
		const bgOf = (id) => pack.ix.ui.towerBg?.[SET_NAME[setOf(this.game.model, id)]] ?? null;
		this.hero = hero;
		for (const id of hero ? [hero, ...shopTowers] : shopTowers) {
			const b = shop.clone(btn.roots[0], sorter), inner = kid(b, "Button");
			b.tower = id; b.hit = true; b.on = true;
			if (inner.img) { inner.img.sp = bgOf(id); inner.img.on = inner.img.sp != null; }
			// the TowerModel's icon, as TowerPurchaseButton shows (the portrait if it has none)
			const icon = kid(inner, "Icon");
			if (icon?.img) { icon.img.sp = icons[id]?.icon ?? icons[id]?.portrait ?? pack.ix.ui.heroIcons?.[id] ?? null; icon.img.on = true; }
			for (const n of ["AbleToUpgradeIcon", "TowerCountIcon", "Locked", "Selected", "ParagonAvailable", "MonkeyTeamIcon", "UnlockedGlow"]) { const x = kid(inner, n); if (x) x.on = false; }
			this.buttons.push({ node: b, id, hero: id === hero, price: kid(inner, "Text"), locked: kid(inner, "Locked"), selected: kid(inner, "Selected") });
		}
		this.mask = shop.find("Mask");
		this.towerName = shop.find("TowerSelected/Text");
		if (this.towerName) shop.setText(this.towerName, this.str(shopTowers[0]));
		this.goBtn = shop.find("FastFoward-Go");
		this.goImgs = ["Go", "FastForwardOff", "FastForwardOn"].map((n) => kid(this.goBtn, n));
		// buttons in the panel that are for other modes (co-op, powers, Odyssey…)
		for (const n of ["PowersButton", "CancelPurchaseButton", "ConfirmlPurchaseButton"]) { const x = shop.find(n); if (x) x.on = false; }

		// the selected-tower panel, with the default theme in its slot
		if (theme) {
			const slot = sel.find("TowerSelectionMenuThemes");
			for (const [k, f] of theme.fonts) sel.fonts.set(k, f);
			this.theme = sel.clone(theme.roots[0], slot);
			this.theme.r = [0, 0, 1, 1, 0, 0, 0, 0, 0.5, 0.5, 1, 1, 0];
			const T = (p) => sel.find(p, this.theme);
			for (const n of ["TSMCoopPlayerID", "TSMNamedMonkeysInput", "PowerProXpFillbar", "Graveyard", "Pops"]) { const x = T(n); if (x) x.on = false; }
			this.th = {
				name: T("TowerNameText"), portrait: T("MonkeyImage"), bg: T("BackgroundImage"), target: T("TargetType/Text"),
				back: T("TargetType/BackwardsButton"), fwd: T("TargetType/ForwardsButton"), close: T("CloseButton"),
				cash: T("CashEarnt"), cashText: T("CashText"), dmgText: T("DamageText"), targetBox: T("TargetType"),
			};
			// (the target box: Set Target on a mode that takes a point)
			if (this.th.targetBox) this.th.targetBox.hit = true;
		}
		this.details = sel.find("TowerDetails");
		for (const n of ["PowerProDetails", "HeroDetails", "ParagonDetails", "SheriffDetails", "GeraldoShopContainer", "FrontierTraitsTab", "FrontierTraits", "RemoveTower", "Abilities"]) { const x = sel.find(n); if (x) x.on = false; }
		if (this.details) this.details.on = true;
		this.rows = [1, 2, 3].map((k) => this.upgradeRow(sel.find(`UpgradeObject_${k}`)));
		// a Paragon's panel (ParagonDetails) in place of the paths: its name, description and Degree
		const pd = sel.find("ParagonDetails");
		if (pd) this.paraUi = { root: pd, icon: at(pd, "CurrentUpgrade/UpgradeImage"), title: at(pd, "CurrentUpgrade/UpgradeTitle"), desc: at(pd, "CurrentUpgrade/UpgradeDescription"), degree: at(pd, "ParagonInfo/Degree/Count") };
		this.sellText = sel.find("SelectedTowerWorth/SellTxt");
		this.sellBtn = sel.find("SelectedTowerWorth/Sell");
		this.infoPanel = sel.find("InfoPanel");
		if (this.infoPanel) this.infoPanel.on = false;
		// CHIMPS and other no-selling modes: no sell button
		if (this.game.sim.rules.noSell) { const w = sel.find("SelectedTowerWorth"); if (w) w.on = false; }
		// a hero's panel (HeroDetails): its level and XP bar, the next level and its price
		const hd = sel.find("HeroDetails");
		if (hd) {
			this.heroUi = {
				root: hd, bar: at(hd, "CurrentUpgrade/UpgradeBar/Mask/Bar"), level: at(hd, "CurrentUpgrade/UpgradeBar/Star/Text"), title: at(hd, "CurrentUpgrade/UpgradeTitle"), desc: at(hd, "CurrentUpgrade/UpgradeDescription"),
				next: kid(hd, "NextUpgrade"), nextTitle: at(hd, "NextUpgrade/UpgradeTitle"), nextDesc: at(hd, "NextUpgrade/UpgradeDescription"), buy: at(hd, "Buttons/UnlockNextLevel"), cost: at(hd, "Buttons/UnlockNextLevel/Cost"),
			};
			const boost = at(hd, "Buttons/HeroBoosterButton");
			if (boost) boost.on = false; // (Powers)
		}
		if (this.game.geraldo) await this.loadShop(sel);
		sel.visible = false;
		// the abilities bar along the bottom (AbilityMenu): its buttons are copies of
		// the selection menu's AbilityButton, one per kind of ability on the map
		if (abil) {
			for (const [k, f] of sel.fonts) abil.fonts.set(k, f);
			const r43 = abil.find("Abilities4:3"), r169 = abil.find("Abilities16:9");
			if (r43) r43.on = false;
			// (its animator raises the bar to show the buttons: as tall as a button, they sit on the bottom edge)
			if (r169) r169.r[7] = 220;
			const row = abil.find("Abilities16:9/Abilities/AbilitiesShifter/AbilitiesContainer/Row1");
			this.abilUi = { row, tpl: sel.find("Ability 1"), buttons: [], key: "", toggle: abil.find("Abilities16:9/Abilities/AbilitiesShifter/AbilitiesButton"), box: abil.find("Abilities16:9/Abilities/AbilitiesShifter/AbilitiesContainer") };
			for (const k of row.kids) k.on = false;
			abil.visible = false;
		}
		// the powers: PowersMenu over the shop (its Powers button opens it), a
		// PowerPurchaseButton (PowersMenu.powerButtonPrefab) for each power with
		// the player's count; no button in modes without powers (CHIMPS)
		const P = this.game.powers;
		this.pm = null;
		if (P && pack.ix.ui.screens.PowersMenu && pack.ix.ui.screens.PowerButton) {
			const [pm, pb] = await Promise.all([U.screen("PowersMenu"), U.screen("PowerButton")]);
			this.localize(pm);
			hide(pm, ["InstaTowersMenu", "InstaTowerGroupsMenu", "ShowInstaMonkeysButton", "Toggles", "UnusedPowers"]);
			for (const [k, f] of pb.fonts) pm.fonts.set(k, f);
			const sorter = pm.find("Mask/Sorter");
			for (const k of sorter.kids) k.on = false;
			this.powerBtns = P.list.map((p) => {
				const b = pm.clone(pb.roots[0], sorter);
				b.on = true;
				b.power = p;
				for (const n of ["Selected", "StoreBg", "ProBg"]) { const x = pm.find(n, b); if (x) x.on = false; }
				// (the regular power's tile: off in the prefab, its script shows it)
				const bg = pm.find("PowerBg", b);
				if (bg) bg.on = true;
				b.icon = pm.find("Button/Icon", b);
				b.count = pm.find("PowerCountIcon/Text", b);
				b.sel = pm.find("Selected", b);
				if (b.icon?.img) b.icon.img.sp = p.icon;
				return b;
			});
			this.loadInsta(pm, sorter, P);
			// (its animation slides it in from the right edge, over the shop)
			pm.roots[0].r[4] = -300;
			pm.visible = false;
			this.pm = pm;
			this.screens.splice(this.screens.indexOf(shop) + 1, 0, pm);
		}
		const pbtn = shop.find("ShopMenu16:9/PowersButton");
		if (pbtn) pbtn.on = !!this.pm && P.allowed;
	}
	// ---- full-screen screens over the game (pause, victory, defeat): drawn on
	// top, and while one is up it takes every click ----
	async overlay(name, setup) {
		this.overlays ||= {};
		let S = this.overlays[name];
		if (!S) {
			S = this.overlays[name] = await this.ui.screen(name);
			this.localize(S);
			setup(S);
		}
		return S;
	}
	hideAll(S, names) { for (const nm of names) for (const n of S.all(nm)) n.on = false; }
	closeOverlay() { this.modal = null; }
	// PauseScreen: Continue, Restart, Home, the Auto Start toggle
	async showPause(info) {
		const G = this.game;
		const S = await this.overlay("PauseScreenUI", (S) => {
			this.hideAll(S, PAUSE_OFF);
			S.onClick = (m, x) => {
				if (m.n === "ContinueBtn") { G.resume(); return true; }
				if (m.n === "Home") { G.home(); return true; }
				if (m.n === "Restart") { G.restart(); return true; }
				if (m.n === "ContinuousPlayHitBox") { G.autoStart = !G.autoStart; this.fillPause(S); return true; }
				return false;
			};
		});
		S.setText(S.find("DifficultyText"), info);
		// (co-op: no restart; the game goes on behind it)
		for (const n of S.all("Restart")) n.on = !!G.restart;
		this.fillPause(S);
		this.modal = S;
	}
	// the Auto Start toggle: the knob (BtnOn) when off, the toggle's graphic slid across when on
	fillPause(S) {
		const on = !!this.game.autoStart, knob = S.find("ContinuousPlay/BtnOn"), tint = S.find("ContinuousPlay/BtnOnWithTint");
		if (knob) knob.on = !on;
		if (tint) { tint.on = on; tint.r[4] = on ? 90 : -90; }
	}
	// VictoryScreen: the message, the Monkey Money won, Home and Freeplay
	async showVictory({ body, mm, freeplay }) {
		const G = this.game, ix = G.pack.ix;
		const S = await this.overlay("VictoryUI", (S) => {
			this.hideAll(S, VICTORY_OFF);
			// LootPanel: an icon and the amount for each reward (made from the
			// screen's own icon + count group, as the loot prefab isn't in the pack)
			const lp = S.find("Rewards/LootPanel"), src = S.find("MonkeyStarDetail/PopInfo");
			if (lp && src) {
				const it = S.clone(src, lp);
				it.on = true;
				it.r = [0.5, 0.5, 0.5, 0.5, 0, 0, 620, 284, 0.5, 0.5, 1, 1, 0];
				const ic = kid(it, "PopIcon"), tx = kid(it, "PopCount");
				ic.r = [0, 0.5, 0, 0.5, 120, 0, 240, 240, 0.5, 0.5, 1, 1, 0];
				ic.img.sp = ix.sprites.findIndex((s) => s.name === "BloonjaminsIcon");
				tx.r = [0, 0.5, 0, 0.5, 450, 0, 380, 160, 0.5, 0.5, 1, 1, 0];
				tx.tx.sz = 120; if (tx.tx.auto) tx.tx.auto = [5, 120];
				this.lootText = tx;
			}
			S.onClick = (m) => {
				if (m.n === "HomeBtn") { G.home(); return true; }
				if (m.n === "FreePlayBtn") { this.modal = null; G.freeplay(); return true; }
				return false;
			};
		});
		S.setText(S.find("Background/Body"), body);
		if (this.lootText) { S.setText(this.lootText, mm.toLocaleString("en-US")); this.lootText.p >= 0 && (S.nodes[this.lootText.p].on = mm > 0); }
		const fp = S.find("FreePlayBtn");
		if (fp) fp.on = freeplay;
		this.modal = S;
	}
	// DefeatScreen: the round it ended on, Home and Restart (no continues)
	async showDefeat({ round }) {
		const G = this.game;
		const S = await this.overlay("DefeatUI", (S) => {
			this.hideAll(S, DEFEAT_OFF);
			const ro = S.find("RegularObject");
			if (ro) ro.on = true;
			S.onClick = (m) => {
				if (m.n === "HomeButton") { G.home(); return true; }
				if (m.n === "RetryButton") { G.restart(); return true; }
				return false;
			};
		});
		S.setText(S.find("RegularObject/DiedRoundTxt"), this.str("Game Over Round", "Round {0}").replace("{0}", round));
		for (const n of S.all("RetryButton")) n.on = !!G.restart;
		this.modal = S;
	}
	// ParagonConfirmationPopup (TowerSelectionMenu.UpgradeTower, PopupScreen.ShowParagonConfirmationPopup):
	// "Upgrade to Paragon" and its body (the upgrade's confirmation: "<key> Title", "<key> Body"
	// with the tower's name and its plural), Do It / Cancel, and the cash to put in: up to the
	// cash past the price and what fills the money cap (ceil(maxPowerFromMoneySpent x price /
	// moneySpentOverX x (1 + paidContributionPenalty))); the arrows step it a hundredth of that,
	// the reset button back to 0; the slider's handle shows it, Total the price with it
	async showConfirm(t, u, price) {
		const G = this.game, sim = G.sim, dd = G.model.paragonDegree;
		const S = await this.overlay("ParagonConfirmationPopup", (S) => {
			S.onClick = (m, x) => this.confirmClick(S, m, x);
			S.onDrag = (x) => { if (this.confirm?.drag) this.investAt(S, x); };
		});
		const k = u.confirm, base = t.def.base;
		S.setText(S.find("Banner/Title"), this.str(k + " Title"));
		S.setText(S.find("AnimatedObject/Description"), this.str(k + " Body").replace("{0}", this.str(base)).replace("{1}", this.str(base + "s")).replace(/\\n/g, "\n"));
		S.setText(S.find("Confirm/Text"), this.str("Do It"));
		S.setText(S.find("Cancel/Text"), this.str("Cancel"));
		const cap = dd ? Math.ceil(((dd.maxPowerFromMoneySpent * price) / dd.moneySpentOverX) * (1 + dd.paidContributionPenalty)) : 0;
		const max = Math.min(Math.max(0, Math.floor(sim.cash - price)), cap);
		this.confirm = { t, u, price, v: 0, max, step: Math.trunc(max / 100) || (max > 0 ? 1 : 0), drag: false };
		this.setInvest(S, 0);
		this.modal = S;
	}
	confirmClick(S, m, x) {
		const c = this.confirm, G = this.game;
		if (!c) return false;
		c.drag = false;
		if (m.n === "Confirm") { this.confirm = null; G.resume(); G.upgrade(c.t, c.u, c.v, true); return true; }
		if (m.n === "Cancel") { this.confirm = null; G.resume(); return true; }
		if (m.n === "LeftBtn" || m.n === "RightBtn") { this.setInvest(S, c.v + (m.n === "LeftBtn" ? -c.step : c.step)); return true; }
		if (m.n === "DefaultBtn") { this.setInvest(S, 0); return true; }
		if (m.n === "SliderCurrent") { c.drag = true; this.investAt(S, x); return true; }
		return false;
	}
	// (the slider: its value where x is along the handle's slide area, as Unity's Slider has it)
	investAt(S, x) {
		const a = S.find("SliderCurrent/Handle Slide Area");
		if (!a?.m) return;
		const x0 = a.m[4] + a.m[0] * a.rect[0], x1 = a.m[4] + a.m[0] * a.rect[2];
		this.setInvest(S, Math.max(0, Math.min(1, (x - x0) / (x1 - x0 || 1))) * this.confirm.max);
	}
	setInvest(S, v) {
		const c = this.confirm, f = c.max > 0 ? (c.v = Math.max(0, Math.min(c.max, Math.round(v)))) / c.max : (c.v = 0);
		const fill = S.find("SliderCurrent/Fill Area/Fill"), handle = S.find("SliderCurrent/Handle Slide Area/Handle");
		if (fill) { fill.r[0] = fill.r[1] = 0; fill.r[2] = f; fill.r[3] = 1; }
		if (handle) { handle.r[0] = handle.r[2] = f; handle.r[1] = 0; handle.r[3] = 1; }
		S.setText(S.find("Handle/ValueCurrent"), "$" + c.v.toLocaleString("en-US"));
		S.setText(S.find("Total/ValueTotal"), "$" + (c.v + c.price).toLocaleString("en-US"));
	}
	// a drag (the button held) over a popup: its slider follows; up or down
	// the shop, the tower list scrolls (a tower pressed there is put back)
	drag(px, py) {
		if (this.modal?.onDrag) { this.modal.onDrag(this.toCanvas(px, py)[0]); return; }
		const P = this.press;
		if (!P || this.modal || this.pm?.visible) return;
		// (the UI's y is up: a drag up scrolls down the list)
		const [x, y] = this.toCanvas(px, py), dy = y - P.y;
		if (!P.moved && Math.abs(dy) > 40 && x > this.ui.w - 600) { P.moved = true; this.game.cancelPlacing?.(); }
		if (P.moved) this.scrollShop(P.s + dy);
	}
	scrollShop(v) {
		if (!this.mask?.rect) return;
		const sorter = this.shop.find("Sorter");
		const viewH = this.mask.rect[3] - this.mask.rect[1], contentH = sorter.r[7] || 0;
		this.scroll = Math.max(0, Math.min(Math.max(0, contentH - viewH), v));
		sorter.r[5] = this.scroll;
	}
	// ---- Insta Monkeys in a game (InstaTowerGroupMenu, InstaTowersMenu): the powers menu's
	// Insta Monkeys button swaps its powers for a button for each tower (InstaTowerGroupButton:
	// its icon and how many it has; grey with none, or in a mode without powers, or the tower
	// locked); a tower's opens its Insta Monkeys beside the menu (InstaTowerButton: its icon,
	// count and "2-0-3"; TowerComp's order: the highest tier first, then the second, then by
	// path), one picked is placed like a tower ----
	loadInsta(pm, sorter, P) {
		const gT = pm.find("InstaTowerGroupsMenu/InstaTowerGroupButton"), iT = pm.find("Content/InstaTowerButton");
		this.instaMenu = pm.find("UIPowers/InstaTowersMenu");
		const ib = pm.find("ShowInstaMonkeysButton");
		if (!gT || !iT || !this.instaMenu || !ib || !this.game.instaTowers) { if (ib) ib.on = false; return; }
		const icons = this.game.pack.ix.ui.towerIcons;
		gT.on = false; iT.on = false;
		this.instaGroups = this.game.instaTowers.map((id) => {
			const b = pm.clone(gT, sorter);
			b.on = false;
			const btn = pm.find("Button", b);
			btn.instaBase = id;
			b.icon = pm.find("Button/Icon", b);
			b.count = pm.find("PowerCountIcon/Text", b);
			b.selImg = pm.find("SelectedImage", b);
			b.base = id;
			if (b.icon?.img) b.icon.img.sp = icons[id]?.icon ?? null;
			return b;
		});
		this.instaContent = pm.nodes[iT.p];
		this.instaT = iT;
		this.instaBtns = [];
		this.instaMenu.on = false;
		ib.on = P.allowed;
		this.instaMode = false;
	}
	setInstaMode(on) {
		if (!this.instaGroups) return;
		this.instaMode = on;
		for (const b of this.powerBtns) b.on = !on;
		for (const b of this.instaGroups) b.on = on;
		if (!on) { this.instaMenu.on = false; this.instaSel = null; }
		this.scrollPm = 0;
		const s = this.pm.find("Mask/Sorter");
		if (s) s.r[5] = 0;
	}
	openInsta(base) {
		if (this.instaSel === base && this.instaMenu.on) { this.instaMenu.on = false; this.instaSel = null; return; }
		this.instaSel = base;
		this.instaMenu.on = true;
		this.scrollInsta = 0;
		this.instaContent.r[5] = 0;
		this.instasChanged();
	}
	// (the open tower's buttons again: one went, or ran out)
	instasChanged() {
		const pm = this.pm, base = this.instaSel, profile = this.game.profile;
		if (!pm || !base) return;
		for (const b of this.instaBtns) b.on = false;
		const icons = this.game.pack.ix.ui.towerIcons[base]?.insta || {};
		const top = (t) => Math.max(...t), list = profile.instaTiers(base).filter((k) => profile.insta(base, k) > 0).map((k) => k.split("").map(Number));
		list.sort((a, b) => {
			const ta = top(a), tb = top(b);
			if (ta !== tb) return tb - ta;
			const sa = a[0] + a[1] + a[2] - ta, sb = b[0] + b[1] + b[2] - tb;
			if (sa !== sb) return sb - sa;
			const pa = a.indexOf(ta), pb = b.indexOf(tb);
			if (pa !== pb) return pa - pb;
			return a.indexOf(sa) - b.indexOf(sb);
		});
		list.forEach((t, i) => {
			const tiers = t.join("");
			let b = this.instaBtns[i];
			if (!b) {
				b = this.instaBtns[i] = pm.clone(this.instaT, this.instaContent);
				b.btn = pm.find("Button", b);
				b.icon = pm.find("Button/Icon", b);
				b.count = pm.find("TowerCountIcon/Text", b);
				b.tierTxt = pm.find("TierText", b);
				b.selImg = pm.find("Button/Selected", b);
			}
			b.on = true;
			b.btn.insta = { base, tiers };
			if (b.icon?.img) b.icon.img.sp = icons[tiers] ?? null;
			pm.setText(b.tierTxt, t.join("-"));
		});
		this.instaShown = list.length;
		this.fillInsta();
	}
	fillInsta() {
		const pm = this.pm, profile = this.game.profile;
		for (const b of this.instaGroups) {
			const n = profile.instaTotal(b.base);
			pm.setText(b.count, String(n));
			if (b.icon?.img) b.icon.img.gray = !(n > 0 && this.game.powers?.allowed && !this.game.sim.isLocked({ base: b.base, towerSet: setOf(this.game.model, b.base) }));
			if (b.selImg) b.selImg.on = this.instaMenu.on && this.instaSel === b.base;
		}
		if (!this.instaMenu.on) return;
		for (let i = 0; i < this.instaShown; i++) {
			const b = this.instaBtns[i], { base, tiers } = b.btn.insta;
			pm.setText(b.count, String(profile.insta(base, tiers)));
			if (b.icon?.img) b.icon.img.gray = !this.game.instaUsable(base, tiers);
			if (b.selImg) b.selImg.on = this.placingInsta === base + tiers;
		}
	}
	// RewardsUI's InstaMonkeysScreen (InGame.CheckAndGiftInsta queues the RewardsUI menu with
	// the Insta Monkey): "Insta-Monkey!", its icon, name and "2-0-3", NEW! the first time;
	// the game held until it's clicked away (its Click, Next). One waits while another
	// screen is up
	async showInstaGift(g) {
		this.giftBusy = true;
		const G = this.game, S = await this.overlay("RewardsUI", (S) => {
			for (const k of S.find("RewardsScreens")?.kids || []) if (k.s?.some((s) => s.endsWith("RewardPanel")) || ["TopInfo", "JewelBar", "SkipAllBtn", "SummaryScreen", "BG"].includes(k.n)) k.on = false;
			S.onClick = (m) => {
				if (m.n !== "Click" && m.n !== "BtnNext") return false;
				this.gifts.shift();
				G.resume();
				return true;
			};
		}).catch((e) => { console.error("btd6: RewardsUI", e); return null; });
		this.giftBusy = false;
		// (no screen in the pack: the Insta Monkey is in the save all the same)
		if (!S) { this.gifts.shift(); return; }
		if (this.modal || this.gifts[0] !== g) return;
		const P = S.find("InstaMonkeysScreen");
		P.on = true;
		const ic = S.find("Item/Icon", P);
		if (ic?.img) ic.img.sp = G.pack.ix.ui.towerIcons[g.base]?.insta?.[g.tiers] ?? null;
		S.setText(S.find("SubText/Text", P), this.str(g.base));
		S.setText(S.find("SubText/TierText", P), g.tiers.split("").join("-"));
		S.find("Item/NewPip", P).on = !!g.isNew;
		S.find("Inventory", P).on = false;
		G.hold();
		this.modal = S;
	}
	upgradeRow(row) {
		if (!row) return null;
		const prev = kid(row, "PreviousUpgrade"), next = kid(row, "NextUpgrade");
		const hide = (p, list) => { for (const n of list) { const x = kid(p, n); if (x) x.on = false; } };
		hide(prev, ["BeastMergedBg", "BeastPower"]);
		for (const k of next.kids) if (!["UpgradeIcon", "UnlockIcon", "LockIcon", "RestrictedIcon", "UpgradeName", "Cost", "LockedText"].includes(k.n)) k.on = false;
		const r = {
			row, prev, next,
			prevIcon: kid(prev, "UpgradeImage"), prevName: kid(prev, "UpgradeName"), prevCost: kid(prev, "Cost"), notUpgraded: kid(prev, "NotUpgradedText"),
			icon: kid(next, "UpgradeIcon"), name: kid(next, "UpgradeName"), cost: kid(next, "Cost"), unlock: kid(next, "UnlockIcon"), lock: kid(next, "LockIcon"), restricted: kid(next, "RestrictedIcon"), maxed: kid(next, "LockedText"),
			tiers: kid(kid(row, "TierIndicators"), "Tier 1") ? [1, 2, 3, 4, 5].map((k) => kid(kid(row, "TierIndicators"), `Tier ${k}`)) : [],
			closed: kid(row, "ClosedPath"), restrictedPath: kid(row, "RestrictedPath"), merge: kid(row, "MergeBtnContainer"),
		};
		if (r.merge) r.merge.on = false;
		if (r.restrictedPath) r.restrictedPath.on = false;
		next.hit = true;
		return r;
	}
	resize(w, h) {
		this.ui.resize(w, h);
		// the HUD over the map sits left of the shop
		const area = { m: [1, 0, 0, 1, 0, 0], rect: [0, 0, this.ui.w - 600, this.ui.h] };
		this.left.parent = this.right.parent = this.sel.parent = area;
		if (this.coopUi) this.coopUi.parent = area;
	}
	// the part of the screen the map shows in (left of the shop), in pixels
	mapArea() {
		const U = this.ui, shopW = 600 * U.scale;
		return { x: 0, w: U.px[0] - shopW, h: U.px[1] };
	}

	// ---- each frame ----
	update() {
		const { sim, profile } = this.game;
		if (this.gifts.length && !this.modal && !this.giftBusy) this.showInstaGift(this.gifts[0]);
		if (this.removable && this.modal === this.remPanel) this.fillRemovable();
		if (this.cashText) this.left.setText(this.cashText, money(sim.cash));
		if (this.livesText) this.left.setText(this.livesText, String(Math.max(0, Math.ceil(sim.lives))));
		// (freeplay: past the mode's last round, just the round)
		if (this.roundText) this.right.setText(this.roundText, sim.rules.endRound && !sim.won ? `${Math.min(sim.round + 1, sim.rules.endRound)}/${sim.rules.endRound}` : String(sim.round + 1));
		// one hero a game: its button goes once it is on the map
		const heroOut = this.hero && sim.towers.some((t) => t.hero && (!this.game.coop || t.owner === this.game.me));
		for (const b of this.buttons) {
			if (b.hero) b.node.on = !heroOut;
			const price = sim.shopPrice(b.id, this.game.towerCost(b.id), setOf(this.game.model, b.id));
			if (b.price) { this.shop.setText(b.price, money(price)); b.price.tx.c = sim.cash >= price ? WHITE : RED; }
			const locked = profile && !profile.towerUnlocked(b.id);
			if (b.locked) b.locked.on = !!locked;
			if (b.selected) b.selected.on = this.placing === b.id;
		}
		if (this.selected) this.fillSelected();
		if (this.pm?.visible) for (const b of this.powerBtns) {
			const P = this.game.powers;
			this.pm.setText(b.count, String(P.count(b.power.id)));
			if (b.icon?.img) b.icon.img.gray = !P.usable(b.power);
			if (b.sel) b.sel.on = this.placingPower === b.power.id;
		}
		if (this.pm?.visible && this.instaMode) this.fillInsta();
		const [go, ffOff, ffOn] = this.goImgs, fast = this.game.speed() > 1;
		if (go) { go.on = !sim.roundActive; ffOff.on = sim.roundActive && !fast; ffOn.on = sim.roundActive && fast; }
		const name = this.placing || this.hoverTower;
		if (name && this.towerName) this.shop.setText(this.towerName, this.str(name));
		this.updateAbilities();
		this.coopHud?.update();
	}
	// co-op: cash given (to this player: who from); a player gone (their towers may be this
	// player's now: the abilities bar again)
	coopGiven(from, to, v) { this.coopHud?.given(from, to, v); }
	coopLeft(p) { this.coopHud?.left(p); if (this.abilUi) this.abilUi.seen = null; }
	// AbilityMenu: a button per kind of ability on the map (the same ability on
	// several towers is one button with their count; it uses the first one ready),
	// its icon, the cooldown clock and the seconds left
	updateAbilities() {
		const A = this.abilUi, sim = this.game.sim;
		if (!A) return;
		// (the buttons are made again only when a tower comes, goes or changes its abilities)
		const T = sim.towers;
		let same = A.seen && A.seen.length === T.length * 2;
		for (let i = 0; same && i < T.length; i++) same = A.seen[i * 2] === T[i] && A.seen[i * 2 + 1] === T[i].abilities;
		if (!same) { A.seen = T.flatMap((t) => [t, t.abilities]); this.makeAbilities(); }
		const now = sim.tick;
		for (const b of A.buttons) {
			let ready = Infinity, total = 1;
			for (const [t, k] of b.g.uses) { const ab = t.abilities[k]; if (ab && ab.readyAt < ready) { ready = ab.readyAt; total = ab.def.frames || 1; } }
			const left = Math.max(0, ready - now);
			if (b.clock?.img) { b.clock.on = left > 0; b.clock.img.fa = left / total; }
			if (b.timer) b.timer.on = left > 0;
			if (b.timerText && left > 0) this.abil.setText(b.timerText, String(Math.ceil(left / 60)));
		}
	}
	makeAbilities() {
		const A = this.abilUi, sim = this.game.sim, G = this.game;
		const groups = new Map();
		// (co-op: this page's player's towers)
		for (const t of sim.towers) if (t.abilities && (!G.coop || t.owner === G.me)) t.abilities.forEach((ab, k) => {
			// (one with no icon goes off by itself, on a leak, a lost life or a round's end: no button)
			if (ab.def.icon == null || ab.def.icon === "") return;
			// (AbilityModel ids are generic: the name and icon tell them apart)
			const id = `${ab.def.name}|${ab.def.icon?.guidRef ?? ab.def.icon}`;
			let g = groups.get(id);
			if (!g) groups.set(id, (g = { def: ab.def, uses: [] }));
			g.uses.push([t, k]);
		});
		const list = [...groups.values()], key = [...groups.keys()].join(",");
		// the same kinds: the buttons stay, with the new towers behind them
		if (key === A.key) { A.buttons.forEach((b, i) => { b.g = list[i]; this.fillAbilityCount(b); }); return; }
		A.key = key;
		A.row.kids.length = 0;
		const keys = this.game.pack.ix.ui.spriteKeys;
		A.buttons = list.map((g) => {
			const node = this.abil.clone(A.tpl, A.row);
			node.on = true;
			for (const n of ["ActiveEffect", "Button", "MaxGraveyardPip"]) { const x = kid(node, n); if (x) x.on = false; }
			const icon = kid(node, "Icon"), ic = g.def.icon;
			if (icon?.img) { icon.img.sp = ic == null ? null : typeof ic === "number" ? ic : keys[ic.guidRef ?? ic] ?? null; icon.img.on = icon.img.sp != null; }
			return { node, g, clock: kid(node, "CooldownEffect"), count: kid(node, "Count"), timer: kid(node, "TimerCountContainer"), timerText: at(node, "TimerCountContainer/TimerCount") };
		});
		this.abil.visible = list.length > 0;
		for (const b of A.buttons) this.fillAbilityCount(b);
	}
	fillAbilityCount(b) { if (b.count) { b.count.on = b.g.uses.length > 1; if (b.count.on) this.abil.setText(b.count, String(b.g.uses.length)); } }
	// the i-th ability button (or hotkey): the first of its towers that is ready
	useAbility(i) {
		const b = this.abilUi?.buttons[i], sim = this.game.sim;
		if (!b) return;
		const uses = [...b.g.uses].sort((p, q) => p[0].abilities[p[1]].readyAt - q[0].abilities[q[1]].readyAt);
		// (the Tech Bot's Link and Ambush Tech: the selected bot, else the first, then a tower or a spot to pick)
		const pick = sim.abilityPick(uses[0][0], uses[0][1]);
		if (pick) { const [t, k] = uses.find(([t]) => t === this.selected) || uses[0]; this.game.pickFor(t, k, pick); return; }
		this.game.ability(uses);
	}
	// the range circle (on the ground, so the camera's tilt squashes it), then the panels
	draw() {
		const list = this.screens.filter(Boolean);
		if (this.abil) list.splice(3, 0, this.abil);
		if (this.coopUi) list.splice(4, 0, this.coopUi);
		if (this.world?.scene.texted) list.unshift(this.worldLayer);
		if (this.range && this.rangeTex) list.unshift(this.rangeLayer);
		if (this.selected && this.range) list.splice(list.indexOf(this.rangeLayer) + 1, 0, this.targetLayer);
		if (this.coopHud) list.unshift(this.coopHud.layer);
		if (this.modal) list.push(this.modal);
		this.ui.draw(list);
	}
	// world-space TextMeshPros (a map's signs; an effect's "+$20", CRIT, level up) over the
	// scene: each text node's world matrix through the (orthographic) camera is an affine
	// to canvas units; its colour as its animation has it (inst.tcol); an effect's text from
	// the sim (inst.say: "+$20") in place of its placeholder ("100")
	get worldLayer() {
		return this._wl ||= {
			visible: true,
			draw: (U) => {
				const { scene, vp } = this.world, S = this.left;
				if (!S) return;
				U.clip(null);
				const kx = U.w / 2, ky = U.h / 2;
				for (const inst of scene.texted) {
					if (!inst.visible) continue;
					const W = inst.world, c = inst.tcol, T = (inst.tnodes ||= []);
					for (const i of inst.texts) {
						if (!inst.active[i] || c[i * 4 + 3] <= 0.004) continue;
						const n = (T[i] ||= this.worldNode(inst.nodes[i].tmp));
						const t = inst.tsay?.[i] ?? inst.say ?? n.base;
						if (n.text !== t) { n.text = t; n.layoutCache = null; }
						const o = i * 16, m = n.m, C = n.tx.c;
						C[0] = c[i * 4]; C[1] = c[i * 4 + 1]; C[2] = c[i * 4 + 2]; C[3] = c[i * 4 + 3];
						m[0] = (vp[0] * W[o] + vp[4] * W[o + 1] + vp[8] * W[o + 2]) * kx; m[1] = (vp[1] * W[o] + vp[5] * W[o + 1] + vp[9] * W[o + 2]) * ky;
						m[2] = (vp[0] * W[o + 4] + vp[4] * W[o + 5] + vp[8] * W[o + 6]) * kx; m[3] = (vp[1] * W[o + 4] + vp[5] * W[o + 5] + vp[9] * W[o + 6]) * ky;
						m[4] = (vp[0] * W[o + 12] + vp[4] * W[o + 13] + vp[8] * W[o + 14] + vp[12] + 1) * kx; m[5] = (vp[1] * W[o + 12] + vp[5] * W[o + 13] + vp[9] * W[o + 14] + vp[13] + 1) * ky;
						S.drawText(U, n);
					}
				}
			},
		};
	}
	// a text node for a TMP (packer.mjs resolveTmp): its size in local units (fontSize, x 0.1
	// unless orthographic), its RectTransform's rect round the pivot
	worldNode(tmp) {
		const k = tmp.ortho ? 1 : 0.1, [w, h, px, py] = tmp.r, base = (tmp.loc && this.strings[tmp.loc]) ?? tmp.t ?? "";
		return {
			tx: { ...tmp, sz: tmp.sz * k, auto: tmp.auto ? [tmp.auto[0] * k, tmp.auto[1] * k] : 0, c: tmp.c.slice() }, base,
			text: base, layoutCache: null, alpha: 1, m: [1, 0, 0, 1, 0, 0], rect: [-px * w, -py * h, (1 - px) * w, (1 - py) * h],
		};
	}
	get rangeLayer() {
		return this._rl ||= {
			visible: true,
			draw: (U) => {
				const { x, y, r, bad, vp } = this.range;
				const P = (X, Y) => { const Z = -Y; return [((vp[0] * X + vp[8] * Z + vp[12] + 1) / 2) * U.w, ((vp[1] * X + vp[9] * Z + vp[13] + 1) / 2) * U.h]; };
				U.clip(null);
				U.setTex(this.rangeTex);
				U.quad([P(x - r, y + r), P(x + r, y + r), P(x + r, y - r), P(x - r, y - r)], 0, 0, 1, 1, WHITE, [3, bad ? 0.25 : 0.75, 0, 0]);
			},
		};
	}

	// a set target's reticle (the game's MortarTarget) on the map while its tower is selected:
	// a Mortar's or Locked Dartling's point, a heli's locked point or its two patrol points
	get targetLayer() {
		return this._tl ||= {
			visible: true,
			draw: (U) => {
				const t = this.selected, vp = this.range?.vp, mode = t && this.game.sim.targetModes(t)[t.target];
				const pts = mode === "Patrol" ? t.patrol || [] : (mode === "Point" || mode === "Lock") && t.targetPoint ? [t.targetPoint] : [];
				const ix = this.game.pack.ix, k = (this.reticle ??= ix.sprites.findIndex((s) => s?.name === "MortarTarget")), sp = ix.sprites[k];
				const tex = pts.length && sp ? U.pack.page(sp.page) : null;
				if (!tex) return;
				const P = (X, Y) => { const Z = -Y; return [((vp[0] * X + vp[8] * Z + vp[12] + 1) / 2) * U.w, ((vp[1] * X + vp[9] * Z + vp[13] + 1) / 2) * U.h]; };
				const [u0, v0, u1, v1] = sp.uv, q = sp.quad;
				U.clip(null);
				U.setTex(tex);
				for (const [x, y] of pts) U.quad([P(x + q[0], y + q[1]), P(x + q[2], y + q[1]), P(x + q[2], y + q[3]), P(x + q[0], y + q[3])], u0, v0, u1, v1, WHITE);
			},
		};
	}

	// ---- an obstacle (RemovablePanel: "Remove for $n", Cancel / Confirm over a Lightbox) ----
	async loadRemovable() {
		const S = (this.remPanel = await this.ui.screen("RemovablePanel"));
		this.localize(S);
		// (the rounds and earnings line is RoundRemoveable's; the jewels are a gamepad's)
		for (const n of ["ExtraInfo", "Jewel"]) for (const x of S.all(n)) x.on = false;
		// (ShowPanel switches the Lightbox and the panel on)
		for (const n of ["Background", "PanelAnim/Panel"]) { const x = S.find(n); if (x) x.on = true; }
		for (const n of S.nodes) if (n.s?.includes("Lightbox") && n.img && !(n.img.c[3] > 0.3)) n.img.c = [n.img.c[0], n.img.c[1], n.img.c[2], 0.6];
		this.remText = S.find("TextLayoutGroup/Text");
		this.remOk = S.find("Buttons/Confirm");
		S.visible = true;
		S.onClick = (m) => {
			if (m === this.remOk) { if (this.removable) this.game.sellRemovable(this.removable); return true; }
			if (m.n === "Cancel" || m.n === "Background") { this.selectRemovable(null); return true; }
			return false;
		};
	}
	selectRemovable(r) {
		const S = this.remPanel;
		if (!S || (r && this.modal && this.modal !== S)) return;
		this.removable = r;
		if (!r) { if (this.modal === S) this.modal = null; return; }
		this.select(null);
		this.modal = S;
		this.fillRemovable();
	}
	// its price, and Confirm only while there is the cash (RemovableToSimulation.IsConfirmable)
	fillRemovable() {
		const S = this.remPanel, r = this.removable, ok = this.game.sim.cash >= r.cost;
		if (this.remText) S.setText(this.remText, this.str("Removable Cost", "Remove for ${0}").replace("{0}", r.cost.toLocaleString("en-US")));
		// (the Button's disabled tint, on it and its image)
		for (const n of [this.remOk, kid(this.remOk, "Image")]) if (n?.img) n.img.c = ok ? WHITE : [0.5, 0.5, 0.5, 1];
	}

	// ---- the selected tower ----
	async select(t) {
		this.selected = t;
		this.sel.visible = !!t;
		if (!t) return;
		this.ups = null;
		// a hero: its level panel in place of the upgrade paths
		if (this.details) this.details.on = !t.hero && !t.def.isParagon;
		if (this.heroUi) this.heroUi.root.on = !!t.hero;
		if (this.paraUi) this.paraUi.root.on = !!t.def.isParagon;
		this.showShop(this.gshop?.open);
		this.para = t.hero ? null : this.game.model.paragon(t.def.base);
		if (!t.hero) this.ups = await this.game.model.upgrades(t.def.base);
		// on the left of the screen unless the tower is there
		const left = t.x < -40;
		const root = this.sel.roots[0];
		root.r[0] = root.r[2] = left ? 1 : 0;
		root.r[8] = left ? 1 : 0;
		root.r[4] = 0;
	}
	// ---- Geraldo's shop (GeraldoShopMenuUi): his panel's Shop button (TSMThemeGeraldo's
	// TSMActionButton) opens it over the panel (GeraldoShopContainer); a button for each item
	// (GeraldoShopMenuItemUi: its icon at his level, price, stock and its bar; empty till his
	// level reaches it), the picked one's name and description, his level and XP ----
	async loadShop(sel) {
		const ix = this.game.pack.ix.ui, box = sel.find("GeraldoShopContainer");
		if (!box || !ix.screens.GeraldoShop) return;
		const G = await this.ui.screen("GeraldoShop");
		this.localize(G);
		for (const [k, f] of G.fonts) sel.fonts.set(k, f);
		const root = sel.clone(G.roots[0], box), F = (p, n = root) => sel.find(p, n);
		for (const n of ["ScrollButtons", "GamepadCloseContainer"]) { const x = F(n); if (x) x.on = false; }
		const tmpl = F("ShopItem"), group = sel.nodes[tmpl.p];
		tmpl.on = false;
		const items = this.game.geraldo.items.map((it, i) => {
			const b = sel.clone(tmpl, group);
			b.on = true;
			b.gerItem = i + 1;
			b.hit = true; // (no Button: GeraldoShopMenuItemUi takes the pointer itself)
			return {
				node: b, avail: kid(b, "Available"), glow: F("Available/AvailableGlow", b), costBanner: F("Available/CostBanner", b), noCost: F("Available/NoCostBanner", b), cost: F("CostBanner/Cost", b),
				sel: F("Available/Selected", b), icon: F("Available/StoreIcon", b), drag: F("Available/DragIcon", b), qty: F("Available/Quantity", b), fill: F("Fillbar/Fill", b), strike: F("Available/Strikethrough", b), max: F("Available/Max", b),
			};
		});
		const close = sel.find("CloseButtonContainer/CloseButtonAnimation/CloseButton", box);
		if (close) close.on = true;
		this.gshop = { box, items, info: F("Info"), name: F("Info/ShopItemName"), desc: F("Info/ShopItemDescription"), level: F("Top/UpgradeText"), bar: F("Top/UpgradeBar/Bar"), close, open: false, pick: -1 };
		box.on = false;
		if (ix.screens.TSMThemeGeraldo && this.theme) {
			const T = await this.ui.screen("TSMThemeGeraldo");
			this.localize(T);
			const b = T.find("TSMActionButton");
			if (b) { this.shopBtn = sel.clone(b, this.theme); this.shopBtn.on = false; }
		}
	}
	showShop(open) {
		const S = this.gshop, t = this.selected;
		if (!S) return;
		const ger = !!t && t.hero && t.def.base === "Geraldo";
		S.open = !!open;
		S.box.on = ger && S.open;
		if (this.shopBtn) this.shopBtn.on = ger;
		if (this.heroUi && ger) this.heroUi.root.on = !S.open;
		if (!S.open && this.placingItem >= 0) this.game.useItem(this.placingItem);
	}
	fillShop() {
		const S = this.gshop, shop = this.game.geraldo, sel = this.sel, keys = this.game.pack.ix.ui.spriteKeys, L = shop.level(), g = shop.geraldo();
		shop.items.forEach((it, i) => {
			const u = S.items[i], st = shop.state(i), s = shop.stock[i];
			u.avail.on = st !== EMPTY_ITEM;
			if (st === EMPTY_ITEM) return;
			// (GetIcon: the swap for the highest of iconSwapLevels reached)
			let icon = it.icon;
			it.iconLevels.forEach((lv, k) => { if (L >= lv && it.icons[k]) icon = it.icons[k]; });
			if (u.icon?.img) { u.icon.img.sp = icon ? keys[icon] ?? null : null; u.icon.img.gray = st !== ITEM_OK && st !== ITEM_POOR; }
			if (u.drag) u.drag.on = false;
			const cost = shop.cost(i);
			if (u.noCost) u.noCost.on = false;
			if (u.costBanner) u.costBanner.on = true;
			sel.setText(u.cost, "$" + cost.toLocaleString("en-US"));
			if (u.cost?.tx) u.cost.tx.c = st === ITEM_POOR ? RED : WHITE;
			sel.setText(u.qty, s.remaining + "/" + it.max);
			if (u.fill?.img) u.fill.img.fa = it.max ? s.remaining / it.max : 0;
			if (u.glow) u.glow.on = st === ITEM_OK;
			if (u.strike) u.strike.on = st === ITEM_BANNED;
			if (u.max) u.max.on = st === ITEM_MAXED;
			if (u.sel) u.sel.on = this.placingItem === i;
		});
		// the item picked: its name and description (the highest "description level N" reached)
		const it = shop.items[S.pick];
		if (S.info) S.info.on = !!it;
		if (it) {
			sel.setText(S.name, this.str(it.locs + " name", it.id));
			let key = it.locs + " description";
			for (let lv = L; lv > 0; lv--) if (this.strings[it.locs + " description level " + lv] !== undefined) { key = it.locs + " description level " + lv; break; }
			sel.setText(S.desc, this.str(key, ""));
		}
		// (UpdateGeraldoXp: "Level n", the bar to the next)
		if (g) {
			sel.setText(S.level, this.str("Level", "Level") + " " + L);
			const h = g.hero, need = h.info.xp?.[h.level - 1];
			if (S.bar?.img) S.bar.img.fa = h.level >= 20 || !need ? 1 : Math.max(0, Math.min(1, h.xp / need));
		}
	}
	fillSelected() {
		const t = this.selected, S = this.sel, { sim, profile } = this.game;
		if (!sim.towers.includes(t)) { this.select(null); return; }
		if (this.gshop?.open && t.def.base === "Geraldo") this.fillShop();
		if (this.sellText) S.setText(this.sellText, money(sim.sellValue(t)));
		const th = this.th, ix = this.game.pack.ix.ui;
		if (th) {
			if (th.name) S.setText(th.name, this.str(t.def.base));
			const icons = ix.towerIcons[t.def.base];
			if (th.portrait?.img) { th.portrait.img.sp = icons?.tiers?.[t.def.tiers] ?? icons?.portrait ?? null; th.portrait.img.on = th.portrait.img.sp != null; th.portrait.img.pa = 1; }
			const set = { 1: "primary", 2: "military", 4: "magic", 8: "support", 16: "hero" }[t.def.towerSet];
			if (th.bg?.img) { th.bg.img.sp = ix.towerBg?.[set] ?? null; th.bg.on = th.bg.img.sp != null; }
			const modes = sim.targetModes(t);
			if (th.targetBox) th.targetBox.on = modes.length > 0;
			if (th.target && modes.length) S.setText(th.target, this.targetLabel(t, modes));
			if (th.cash) th.cash.on = t.cashEarned > 0;
			if (th.cashText) S.setText(th.cashText, Math.floor(t.cashEarned).toLocaleString("en-US"));
			if (th.dmgText) S.setText(th.dmgText, Math.floor(t.pops).toLocaleString("en-US"));
		}
		if (t.hero) { this.fillHero(t); return; }
		if (t.def.isParagon) { this.fillParagon(t); return; }
		const ups = this.ups;
		if (!ups) return;
		const tiers = t.def.tiers.split("").map(Number);
		const icons = this.game.pack.ix.ui.spriteKeys;
		const iconOf = (u) => (u?.icon == null ? null : icons[u.icon.guidRef ?? u.icon] ?? null);
		this.rows.forEach((r, p) => {
			if (!r) return;
			const have = tiers[p], cur = ups[p][have - 1];
			// (a tier 5's next: its kind's Paragon, once the player has unlocked it)
			const para = have === 5 && this.para && (!profile || profile.paragonUnlocked(t.def.base)) ? this.para : null;
			const nx = ups[p][have] || para;
			const nextTiers = [...tiers]; nextTiers[p] = have + 1;
			// (Worn Hero's Cape: no path past its cap, GeraldoChangeTowerUpgradeLock)
			const open = para ? true : nx && this.game.model.hasTiers(t.def.base, nextTiers.join("")) && !(t.capTier && have + 1 > t.capTier);
			r.prevIcon.on = !!cur; r.prevName.on = !!cur; r.prevCost.on = !!cur;
			if (r.notUpgraded) r.notUpgraded.on = !cur;
			if (cur) { r.prevIcon.img.sp = iconOf(cur); r.prevIcon.img.on = r.prevIcon.img.sp != null; S.setText(r.prevName, this.str(cur.name)); }
			r.tiers.forEach((n, k) => { if (!n) return; const on = kid(n, "TierOn"), off = kid(n, "TierOff"), rs = kid(n, "Restricted"); if (on) on.on = k < have; if (off) off.on = k >= have; if (rs) rs.on = false; });
			const closed = !!nx && !open;
			if (r.closed) r.closed.on = closed;
			r.next.on = !closed;
			if (closed) return;
			const xpLocked = nx && !para && profile && !profile.upgradeUnlocked(nx.name);
			const price = para ? sim.price(para.cost) : nx ? sim.discounted(sim.price(sim.upgradeCost(t, nx)), t.def.base, t.x, t.y, nx.tier) : 0;
			// (the Paragon: only with the other two paths' tier 5s on the map)
			const ready = !para || sim.paragonReady(t);
			r.icon.on = !!nx && !xpLocked; r.name.on = !!nx; r.cost.on = !!nx && !xpLocked;
			// (an upgrade still to unlock with XP (UpgradeButton.CheckXP): the arrow once the tower's
			// XP buys it, a click opening the Upgrades screen on it; else the lock)
			const xpReady = !!xpLocked && (profile?.towerXp(t.def.base) ?? 0) >= nx.xpCost;
			r.xpLocked = xpLocked ? nx : null;
			if (r.lock) r.lock.on = !!xpLocked && !xpReady;
			if (r.unlock) r.unlock.on = xpReady;
			if (r.restricted) r.restricted.on = false;
			if (r.maxed) r.maxed.on = !nx;
			if (nx) {
				if (!xpLocked) { r.icon.img.sp = iconOf(nx); r.icon.img.on = r.icon.img.sp != null; }
				S.setText(r.name, this.str(nx.name));
				S.setText(r.cost, money(price));
				r.cost.tx.c = sim.cash >= price ? WHITE : RED;
			}
			// (co-op: another player's tower can't be upgraded here)
			const mine = !this.game.coop || t.owner === this.game.me;
			r.nextDef = nx && !xpLocked && ready && mine ? nx : null;
			r.nextPrice = price;
			if (r.next.img) r.next.img.sp = this.btnSprite((nx && !xpLocked && ready && mine && sim.cash >= price) || xpReady);
		});
	}
	// (a TargetSelectedPoint is "Locked" beside a pointer mode (the Dartling Gunner's), else
	// "Set Target"; while one is being set, which click it waits for)
	targetLabel(t, modes) {
		const m = modes[t.target] ?? modes[0], pk = this.game.pickingFor?.(t);
		if (pk) return `${this.str("TT_SetTarget", "Set Target")}${pk.kind === "patrol" ? ` ${pk.pts.length + 1}/2` : ""}`;
		if (m === "Point") return this.str(modes.includes("Pointer") ? "TT_Locked" : "TT_TargetSelectedPoint", "Set Target");
		return this.str(TARGET_TT[m] || m, m);
	}
	// ParagonDetails: the Paragon's name, description and Degree
	fillParagon(t) {
		const P = this.paraUi, S = this.sel, u = this.para;
		if (!P || !u) return;
		S.setText(P.title, this.str(u.name));
		S.setText(P.desc, this.str(`${u.name} Description`, ""));
		S.setText(P.degree, String(t.degree || 1));
		if (P.icon?.img) { const keys = this.game.pack.ix.ui.spriteKeys; P.icon.img.sp = u.icon == null ? null : keys[u.icon.guidRef ?? u.icon] ?? null; P.icon.img.on = P.icon.img.sp != null; }
	}
	// HeroDetails: "Level n", its description, the XP bar to the next, "Unlock Level n+1" and its price
	fillHero(t) {
		const H = this.heroUi, S = this.sel, sim = this.game.sim;
		if (!H) return;
		const h = t.hero, lv = h.level, top = lv >= h.info.levels.length, base = t.def.base;
		S.setText(H.level, String(lv));
		S.setText(H.title, `${this.str("Level")} ${lv}`);
		S.setText(H.desc, this.str(`${base} Level ${lv} Description`, ""));
		if (H.bar?.img) H.bar.img.fa = top ? 1 : Math.max(0, Math.min(1, h.xp / h.info.xp[lv - 1]));
		if (H.next) H.next.on = !top;
		if (H.buy) H.buy.on = !top && (!this.game.coop || t.owner === this.game.me);
		if (top) return;
		S.setText(H.nextTitle, `${this.str("Unlock Hero", "Unlock Level")} ${lv + 1}`);
		S.setText(H.nextDesc, this.str(`${base} Level ${lv + 1} Description`, ""));
		const c = sim.heroLevelCost(t);
		S.setText(H.cost, money(c));
		if (H.cost.tx) H.cost.tx.c = sim.cash >= c ? WHITE : RED;
	}
	btnSprite(active) {
		const keys = this.game.pack.ix.ui.spriteKeys, refs = this.sel.refs || {};
		return keys[refs[active ? "UpgradeButton.backgroundActive" : "UpgradeButton.backgroundInactive"]] ?? this.rows[0]?.next.img.sp;
	}

	// ---- input (canvas pixels, y down) ----
	toCanvas(px, py) { const U = this.ui; return [px / U.scale, (U.px[1] - py) / U.scale]; }
	// what the pointer is over: { screen, node } or null
	hitAt(px, py) {
		const [x, y] = this.toCanvas(px, py);
		for (const S of [this.coopUi, this.sel, this.pm, this.shop, this.abil, this.right, this.left]) {
			if (!S || !S.visible) continue;
			const n = S.hit(x, y);
			if (n) return { screen: S, node: n };
		}
		return null;
	}
	// is this pixel over a panel (so a click there doesn't reach the map)?
	overPanel(px, py) {
		const [x, y] = this.toCanvas(px, py);
		if (this.modal || x > this.ui.w - 600) return true;
		if (this.pm?.visible && this.instaMenu?.on && this.instaMenu.m) { const n = this.instaMenu, x0 = n.m[4] + n.m[0] * n.rect[0], x1 = n.m[4] + n.m[0] * n.rect[2]; if (x >= Math.min(x0, x1) && x <= Math.max(x0, x1)) return true; }
		if (this.sel.visible) { const root = this.sel.roots[0]; const n = root.m; if (n) { const x0 = n[4] + root.rect[0], x1 = n[4] + root.rect[2]; if (x >= Math.min(x0, x1) && x <= Math.max(x0, x1)) return true; } }
		return false;
	}
	click(px, py) {
		if (this.modal) {
			const S = this.modal, [x, y] = this.toCanvas(px, py);
			for (let m = S.hit(x, y); m; m = m.p >= 0 ? S.nodes[m.p] : null) if (S.onClick(m, x, y)) break;
			return true;
		}
		const h = this.hitAt(px, py);
		if (!h) return false;
		let n = h.node;
		this.press = h.screen === this.shop ? { y: this.toCanvas(px, py)[1], s: this.scroll, moved: false } : null;
		const up = (m) => (m.p >= 0 ? h.screen.nodes[m.p] : null);
		// (co-op's screen: its buttons; the rest of it (the area icons, a message) lets clicks through)
		if (h.screen === this.coopUi) {
			let inPanel = false;
			for (let m = n; m; m = up(m)) { if (this.coopHud.click(m)) return true; if (m === this.coopHud.slider) inPanel = true; }
			return inPanel;
		}
		for (let m = n; m; m = up(m)) {
			if (m.tower) { this.game.startPlacing(m.tower); return true; }
			if (m.power) { this.game.usePower(m.power); return true; }
			if (this.pm && (m.n === "PowersButton" || m.n === "GetMoreButton")) { this.pm.visible = !this.pm.visible; this.scrollPm = 0; if (!this.pm.visible) this.setInstaMode(false); return true; }
			if (m.instaBase) { this.openInsta(m.instaBase); return true; }
			if (m.insta) { this.game.useInsta(m.insta.base, m.insta.tiers); return true; }
			if (this.instaGroups && h.screen === this.pm && m.n === "InstaButton") { this.setInstaMode(!this.instaMode); return true; }
			if (h.screen === this.abil) {
				const A = this.abilUi;
				if (m === A.toggle) { A.box.on = !A.box.on; return true; }
				const i = A.buttons.findIndex((b) => b.node === m);
				if (i >= 0) { this.useAbility(i); return true; }
				continue;
			}
			if (h.screen === this.sel) {
				if (this.heroUi && m === this.heroUi.buy) { this.game.buyHeroLevel(this.selected); return true; }
				const row = this.rows.find((r) => r && r.next === m);
				if (row) {
					if (row.nextDef) this.game.upgrade(this.selected, row.nextDef);
					else if (row.xpLocked) this.game.openUpgrades?.(this.selected.def.base, { path: row.xpLocked.path, tier: row.xpLocked.tier - 1 });
					return true;
				}
				if (m === this.sellBtn) { this.game.sell(this.selected); return true; }
				if (this.th && (m === this.th.back || m === this.th.fwd)) { this.game.cycleTarget(this.selected, m === this.th.back ? -1 : 1); return true; }
				if (this.th && m === this.th.targetBox) {
					const t = this.selected;
					if (SET_TARGET.has(this.game.sim.targetModes(t)[t.target]) && (!this.game.coop || t.owner === this.game.me)) this.game.setTarget(t);
					return true;
				}
				if (this.th && m === this.th.close) { this.select(null); return true; }
				if (this.gshop) {
					if (m === this.shopBtn) { this.showShop(!this.gshop.open); return true; }
					if (m === this.gshop.close) { this.showShop(false); return true; }
					if (m.gerItem) { this.gshop.pick = m.gerItem - 1; this.game.useItem(m.gerItem - 1); return true; }
				}
			}
			if (m.n === "UpgradeTreeButton") { this.game.openUpgrades?.(); return true; }
			if (m === this.goBtn || m.n === "FastFoward-Go") { this.game.go(); return true; }
			if (m.n === "PauseButton" || (m.n === "Button" && up(m)?.n === "PauseButton")) { this.game.pauseMenu?.(); return true; }
		}
		return true;
	}
	// "upgrade ready" marks (TowerPurchaseButton.CheckUpgrades): a tower's button when its XP buys
	// a path's next upgrade whose mark hasn't been seen, or its Paragon; the Upgrades button's
	// with any of them. As the XP or the upgrades change (a round's end, the Upgrades screen)
	updateUpgradeMarks() {
		const { model, profile } = this.game;
		if (!profile || !this.buttons) return;
		let any = false;
		for (const b of this.buttons) {
			const inner = kid(b.node, "Button"), able = kid(inner, "AbleToUpgradeIcon"), para = kid(inner, "ParagonAvailable");
			const paths = b.hero ? null : model.upgradeXpPaths(b.id), ready = profile.readyPaths(b.id, paths) > 0, pr = !!paths && profile.towerUnlocked(b.id) && profile.paragonReady(b.id, paths);
			if (able) able.on = ready;
			if (para) para.on = pr;
			any ||= ready || pr;
		}
		for (const n of this.shop.all("UpgradeTreeButton")) { const ic = kid(n, "Icon"); if (ic) ic.on = any; }
	}
	hoverAt(px, py) {
		if (this.modal) return;
		const h = this.hitAt(px, py);
		let t = null;
		for (let m = h?.node; m; m = m.p >= 0 ? h.screen.nodes[m.p] : null) if (m.tower) { t = m.tower; break; }
		if (t) this.hoverTower = t;
	}
	wheel(px, py, dy) {
		const [x] = this.toCanvas(px, py);
		// (the Insta Monkeys beside the powers: three to a row, 280 tall and 26 apart, from 80 down)
		const im = this.pm?.visible && this.instaMenu?.on ? this.instaMenu : null;
		if (!this.modal && im?.m && x >= Math.min(im.m[4] + im.m[0] * im.rect[0], im.m[4] + im.m[0] * im.rect[2]) && x < this.ui.w - 600) {
			const contentH = 80 + 300 + Math.ceil((this.instaShown || 0) / 3) * 306, viewH = im.rect[3] - im.rect[1];
			this.scrollInsta = Math.max(0, Math.min(Math.max(0, contentH - viewH), (this.scrollInsta || 0) + dy));
			this.instaContent.r[5] = this.scrollInsta;
			return true;
		}
		if (this.modal || x < this.ui.w - 600) return false;
		if (this.pm?.visible) {
			// (its grid: two to a row, 230 tall and 70 apart, from 50 down)
			const s = this.pm.find("Mask/Sorter"), mask = this.pm.find("UIPowers/Mask");
			const contentH = 50 + Math.ceil(this.powerBtns.length / 2) * 300, viewH = mask.rect[3] - mask.rect[1];
			this.scrollPm = Math.max(0, Math.min(Math.max(0, contentH - viewH), (this.scrollPm || 0) + dy));
			s.r[5] = this.scrollPm;
			return true;
		}
		this.scrollShop(this.scroll + dy);
		return true;
	}
}
