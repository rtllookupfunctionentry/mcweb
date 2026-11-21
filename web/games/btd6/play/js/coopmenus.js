// Co-op's menus, from the game's own screens: PlaySocialScreen (Create Match, Join
// Match), CoopMapSelectScreen (the map, with its split for two players),
// CoopJoinMatchScreen (the match code) and CoopLobbyScreen (the four player
// slots with their heroes and ranks, the code to share, the map, the host's
// difficulty and mode dropdowns, Ready). Mixed into Menus (menus.js); the match
// itself is coop.js's. CommonForegroundUI's CoopLobbyPanel shows what's going on
// (creating, joining) and what went wrong.
import { CoopSession } from "./coop.js";
import { cleanCode, CODE_LENGTH } from "./net.js";

const up = (S, n) => (n.p >= 0 ? S.nodes[n.p] : null);
const within = (S, n, names) => { for (let m = n; m; m = up(S, m)) if (names.includes(m.n)) return m; return null; };
const off = (S, names, from = null) => {
	if (!from) { for (const nm of names) for (const n of S.all(nm)) n.on = false; return; }
	const walk = (n) => { for (const k of n.kids) { if (names.includes(k.n)) k.on = false; walk(k); } };
	walk(from);
};
const kid = (n, name) => (n && n.kids.find((k) => k.n === name)) || null;
// a button's label: its first text
const textOf = (n) => { if (n.text) return n.text; for (const k of n.kids) { const t = textOf(k); if (t) return t; } return ""; };
const TABS = ["BeginnerBtn", "IntermediateBtn", "AdvancedBtn", "ExpertBtn"];
const DIFFS = ["Easy", "Medium", "Hard"];
const MAPS = ["Map_1", "Map_2", "Map_3", "Map_4", "Map_5", "Map_6"];
const SLOTS = ["PlayerSlot1", "PlayerSlot2", "PlayerSlot3", "PlayerSlot4"];
// the CoopAreaVisualUI under each map button, by the map's coopMapDivisionType
const SPLITS = { 0: "FreeForAll", 1: "Horizontal", 2: "Vertical", 3: "DiagonalLR", 4: "DiagonalRL", 6: "RadioActive", 7: "Stairs" };
// ModeSelectUI's buttons -> data.modes' names (as menus.js); Sandbox is single player only
const MODE_DATA = { DoubleHpMoabs: "DoubleMoabHealth" };
const ITEM_H = 120; // TMP_Dropdown's Template/Item

export const coopInit = {
	PlaySocialUI(S) {
		// (the kids' layout: just Create Match and Join Match)
		off(S, ["JewelBar", "TopGroup", "ContentBrowser", "MyTeam", "AccoladeNexusBtnGroup", "AccoladeNotificationsPanel"]);
		const only = S.find("SocialAmazonKids");
		if (only) only.on = true;
	},
	CoopMapSelectUI(S) {
		off(S, ["JewelBar", "SearchBtnObject", "FoundNothingTxt", "GoldenBloonIndicator", "MapPips", "SearchPanel", "DifficultyLockFillbar", "NewRibbon", "NewMapDot", "GamepadDifficultyLeftBtn", "GamepadDifficultyRightBtn"]);
		for (const k of MAPS) off(S, ["NewMapGlow", "ChimpsSparklesFxHematite", "ChimpsGlintsFxGold", "LockedState", "NewRibbon", "Continue", "CoopPlayersInfo", "Friend", "CollectionEventIcon", "GoldenBloon", "MonkeyTeams", "SilverSparkles", "BronzeSparkles", "CoopMedals", "EmptyMedalContainer"], S.find(`Maps/${k}`));
		for (const n of S.nodes.filter((x) => x.n === "Stars" || x.n === "GodRay")) n.on = false;
	},
	CoopJoinMatchUI(S) {
		off(S, ["JewelBar", "LocalGroup", "LoadingObject", "LocalRefreshButton"]);
	},
	async CoopLobbyUI(S) {
		// (the modes' names, from ModeSelectUI's buttons)
		const MS = await this.screen("ModeSelectUI");
		this.modeLabel = {};
		for (const d of DIFFS) for (const b of MS.find(`${d}Modes`).kids) this.modeLabel[MODE_DATA[b.n] || b.n] ??= textOf(b) || b.n;
		off(S, ["JewelBar", "Hotkeys", "DebugStartGame", "BossMatchUI", "TopRightButtonGroup", "CoopDivision", "LoadingObject", "PublicButton", "Rewards", "Difficulty", "InfoButton", "InviteFriend", "CustomBanner", "HeroIconChangeFx", "HostIndicator", "Template",
			"MonkeyTeams", "GoldenBloon", "CollectionEventIcon", "ChimpsGlintsFxGold", "ChimpsSparklesFxHematite", "BronzeBg", "SilverBg", "MapPlus", "MedalContainer", "LobbyCodeHidden", "Tick"]);
		const std = S.find("StandardMatchUI");
		if (std) std.on = true;
		// (the game type's banner: just Co-Op, no other types here)
		const gt = S.find("CoopGameTypeBg");
		if (gt) { S.setText(kid(gt, "Text"), this.str("CoopTitle", "Co-Op")); off(S, ["Arrow", "Template"], gt); }
	},
};

export const coopFill = {
	CoopMapSelectUI(S) {
		const list = this.maps(), per = 6, pages = Math.max(1, Math.ceil(list.length / per));
		this.page = Math.min(this.page, pages - 1);
		TABS.forEach((t, i) => { const g = S.find(`${t}/BgSelectedGlow`); if (g) g.on = i === this.tab; });
		S.find("PageLeftBtn").on = this.page > 0;
		S.find("PageRightBtn").on = this.page < pages - 1;
		this.coopShown = [];
		MAPS.forEach((name, k) => {
			const b = S.find(`Maps/${name}`), m = list[this.page * per + k];
			b.on = !!m;
			if (!m) return;
			this.coopShown[k] = m;
			const img = S.find("MapMask/MapImage", b);
			img.img.sp = m.sprite; img.img.on = m.sprite != null;
			const t = kid(b, "Text");
			if (t) S.setText(t, this.str(m.id));
			// (its split, as it is for two players)
			const div = S.find("MapMask/CoopMapDivisions", b);
			if (div) for (const v of div.kids) { v.on = v.n === SPLITS[m.coop ?? 0]; for (const p of v.kids) p.on = p.n !== "4P"; }
		});
	},
	CoopJoinMatchUI(S) {
		const ta = S.find("CodeInput/Text Area"), code = this.joinCode || "";
		const ph = kid(ta, "Placeholder"), tx = kid(ta, "Text");
		if (ph) ph.on = !code;
		if (tx) S.setText(tx, code);
		S.setText(S.find("Banner/Text"), this.joinNote || this.str("CoopEnterMatchCode", "Enter Code:"));
		const busy = !!this.joining, L = S.find("LoadingObject");
		if (L) {
			L.on = busy;
			const G = kid(L, "LoadingGame");
			S.setText(kid(G, "Text"), this.str("CoopLookingForMatch", "Looking For Game..."));
			S.setText(S.find("Button/Text", G), this.str("Cancel"));
		}
	},
	CoopLobbyUI(S) {
		const C = this.coop;
		if (!C) return;
		const L = C.lobby, host = C.isHost, P = this.pack.ix.ui;
		SLOTS.forEach((name, i) => {
			const slot = S.find(name), p = L.slots[i];
			const occ = kid(slot, "OccupiedState"), empty = kid(slot, "EmptySlot"), closed = kid(slot, "ClosedSlot");
			occ.on = !!p; empty.on = !p && !L.closed[i]; closed.on = !p && !!L.closed[i];
			const cb = kid(empty, "CloseSlotBtn"), ob = kid(closed, "OpenSlotBtn");
			if (cb) cb.on = host && i > 0;
			if (ob) ob.on = host;
			S.setText(kid(empty, "Text"), this.str("CoopWaitingMessage", "Waiting for other players ..."));
			if (!p) return;
			S.setText(kid(occ, "Name"), p.name);
			S.setText(S.find("LvlStar/LvlTxt", occ), String(p.rank || 1));
			const hi = kid(occ, "HeroIcon"), nh = kid(occ, "NoHeroIcon"), icon = P.heroIcons?.[p.hero];
			if (hi?.img) { hi.img.sp = icon ?? null; hi.on = icon != null; }
			if (nh) nh.on = icon == null;
			// (the green ribbon: Ready)
			const rib = kid(occ, "Ribbon");
			if (rib) rib.on = !!p.ready;
		});
		S.setText(S.find("Code/Insert/CodeInfo"), this.coopHideCode ? "*".repeat(CODE_LENGTH) : C.code);
		const tick = S.find("Code/Tick");
		if (tick) tick.on = performance.now() < (this.coopCopied || 0);
		const m = (this.pack.ix.game?.maps || []).find((x) => x.id === L.map), pane = S.find("MapInfoPane");
		const mi = S.find("MapMask", pane)?.kids.find((k) => k.img);
		if (mi?.img) { mi.img.sp = m?.sprite ?? null; mi.img.on = mi.img.sp != null; }
		// (its split for this many players: two, or three and four)
		const div = S.find("MapMask/CoopMapDivisions", pane), np = C.count > 2 ? "4P" : "2P";
		if (div) for (const v of div.kids) { v.on = v.n === SPLITS[m?.coop ?? 0]; for (const p of v.kids) p.on = !/^[0-9]P$/.test(p.n) || p.n === np; }
		S.setText(kid(pane, "MapName"), this.str(L.map));
		S.setText(S.find("DiffDropdown/Text"), this.str(L.difficulty));
		S.setText(S.find("GameModeDropdown/Text"), this.modeLabel?.[L.mode] || L.mode);
		for (const d of ["DiffDropdown", "GameModeDropdown"]) { const a = S.find(`${d}/Arrow`); if (a) a.on = host; }
		const meP = L.slots[C.me];
		S.setText(S.find("ReadyButton/ConfirmText"), meP?.ready ? this.str("Cancel") : this.str("Ready"));
		// the foreground's Change Hero (this player's hero for the match)
		const ch = kid(this.fgRoot, "ChangeHeroButton");
		if (ch) {
			ch.on = true;
			const j = kid(ch, "JewelIcon");
			if (j) j.on = false;
			const hi = kid(ch, "HeroIcon"), icon = P.heroIcons?.[this.profile.d.hero];
			if (hi?.img) { hi.img.sp = icon ?? null; hi.on = icon != null; }
		}
		if (this.profile.d.hero !== C.self.hero) C.setHero(this.profile.d.hero);
	},
};

export const coopClick = {
	PlaySocialUI(S, n) {
		const b = within(S, n, ["CreateMatch", "JoinMatch"]);
		if (b?.n === "CreateMatch") this.show("CoopMapSelectUI");
		else if (b?.n === "JoinMatch") { this.joinCode = ""; this.joinNote = null; this.show("CoopJoinMatchUI"); }
	},
	CoopMapSelectUI(S, n) {
		const t = within(S, n, TABS);
		if (t) { this.tab = TABS.indexOf(t.n); this.page = 0; return coopFill.CoopMapSelectUI.call(this, S); }
		if (within(S, n, ["PageLeftBtn"])) { this.page--; return coopFill.CoopMapSelectUI.call(this, S); }
		if (within(S, n, ["PageRightBtn"])) { this.page++; return coopFill.CoopMapSelectUI.call(this, S); }
		const b = within(S, n, MAPS), m = b && this.coopShown[MAPS.indexOf(b.n)];
		if (m) this.createMatch(m.id);
	},
	CoopJoinMatchUI(S, n) {
		if (this.joining) { if (within(S, n, ["Button"]) && within(S, n, ["LoadingGame"])) this.cancelJoin(); return; }
		if (within(S, n, ["GoButton"])) this.joinMatch();
	},
	CoopLobbyUI(S, n) {
		const C = this.coop;
		if (!C) return;
		// (an open dropdown: an item picked, or closed)
		if (this.dropdown) {
			for (let m = n; m; m = up(S, m)) if (m.ddValue !== undefined) { this.dropdown.pick(m.ddValue); break; }
			this.closeDropdown(S);
			return;
		}
		if (within(S, n, ["ReadyButton"])) { C.setReady(!C.lobby.slots[C.me]?.ready); return; }
		if (within(S, n, ["SocialShareBtn", "Code Text"])) { navigator.clipboard?.writeText(C.code).catch(() => {}); this.coopCopied = performance.now() + 1500; return coopFill.CoopLobbyUI.call(this, S); }
		if (within(S, n, ["HideCodeToggle"])) { this.coopHideCode = !this.coopHideCode; return coopFill.CoopLobbyUI.call(this, S); }
		const slot = within(S, n, SLOTS);
		if (slot && C.isHost && within(S, n, ["CloseSlotBtn", "OpenSlotBtn"])) { C.toggleSlot(SLOTS.indexOf(slot.n)); return; }
		if (!C.isHost) return;
		if (within(S, n, ["DiffDropdown"])) {
			return this.openDropdown(S, "DiffDropdown", DIFFS.map((d) => [d, this.str(d)]), C.lobby.difficulty, (v) => { C.lobby.mode = "Standard"; C.setLobby("difficulty", v); });
		}
		if (within(S, n, ["GameModeDropdown"])) return this.openDropdown(S, "GameModeDropdown", this.coopModes(C.lobby.map, C.lobby.difficulty), C.lobby.mode, (v) => C.setLobby("mode", v));
	},
};

// the Menus methods co-op adds
export const coopMethods = {
	// this player as the lobby shows them (and the host's Monkey Knowledge, for the match)
	coopMe() {
		const P = this.profile;
		return { name: parent.BTD6Host?.account?.name || "Player", hero: P.d.hero, rank: P.rank(this.pack.ix.game?.ranks || []).rank, mk: [...(P.d.mk || [])] };
	},
	coopHooks() {
		return {
			onChange: () => { if (this.cur?.name === "CoopLobbyUI" && !this.dropdown) coopFill.CoopLobbyUI.call(this, this.cur); },
			onStart: () => { this.closeNotice(); this.startCoop(this.coop); },
			onEnd: async (why) => {
				// (out of the lobby: back to where it was made or joined from)
				this.leaveMatch();
				this.joining = null;
				const i = this.stack.lastIndexOf("CoopLobbyUI");
				if (this.cur?.name === "CoopLobbyUI") await this.back();
				else if (i >= 0) this.stack.length = i;
				this.notice(this.str(why, why));
			},
		};
	},
	// Create Match: a lobby for this map
	async createMatch(map) {
		if (this.coop || this.noticeBusy) return;
		this.notice(this.str("CoopCreatingLobby", "Creating game..."), true);
		try {
			this.coop = await CoopSession.host(this.coopMe(), map, this.coopHooks());
			this.closeNotice();
			this.show("CoopLobbyUI");
		} catch (e) {
			console.error("btd6 co-op:", e);
			this.notice(e.message || this.str("CoopDisconnected"));
		}
	},
	// Join Match: the code typed (letters only)
	typeCode(e) {
		if (this.joining) return e.code === "Escape" ? (this.cancelJoin(), true) : false;
		if (e.code === "Backspace") { this.joinCode = (this.joinCode || "").slice(0, -1); }
		else if (e.code === "Enter" || e.code === "NumpadEnter") { this.joinMatch(); }
		else if (e.key?.length === 1 && /[a-z]/i.test(e.key) && !e.ctrlKey && !e.metaKey) { if ((this.joinCode || "").length < CODE_LENGTH) this.joinCode = cleanCode((this.joinCode || "") + e.key); }
		else return false;
		e.preventDefault();
		this.joinNote = null;
		coopFill.CoopJoinMatchUI.call(this, this.cur);
		return true;
	},
	pasteCode(text) {
		this.joinCode = cleanCode(text).slice(0, CODE_LENGTH);
		this.joinNote = null;
		coopFill.CoopJoinMatchUI.call(this, this.cur);
	},
	async joinMatch() {
		const code = cleanCode(this.joinCode);
		if (this.joining || this.coop) return;
		if (code.length !== CODE_LENGTH) { this.joinNote = this.str("CoopLobbyNotFound", "Game not found"); return coopFill.CoopJoinMatchUI.call(this, this.cur); }
		const S = this.cur, attempt = (this.joining = {});
		coopFill.CoopJoinMatchUI.call(this, S);
		try {
			const s = await CoopSession.join(code, this.coopMe(), this.coopHooks());
			if (this.joining !== attempt) { s.leave(); return; }
			this.joining = null;
			this.coop = s;
			this.show("CoopLobbyUI");
		} catch (e) {
			if (this.joining !== attempt) return;
			this.joining = null;
			const key = /^Coop/.test(e.message) ? e.message : "CoopLobbyNotFound";
			this.joinNote = this.str(key, e.message);
			if (this.cur === S) coopFill.CoopJoinMatchUI.call(this, S);
		}
	},
	cancelJoin() { this.joining = null; if (this.cur?.name === "CoopJoinMatchUI") coopFill.CoopJoinMatchUI.call(this, this.cur); },
	leaveMatch() { this.coop?.leave(); this.coop = null; const ch = kid(this.fgRoot, "ChangeHeroButton"); if (ch) ch.on = false; },
	// the host's modes for the difficulty: ModeSelectUI's, those this player has opened
	coopModes(map, d) {
		const names = this.screens.get("ModeSelectUI").find(`${d}Modes`).kids.map((b) => MODE_DATA[b.n] || b.n);
		return names.filter((m) => m !== "Sandbox" && this.modeOpen(map, d, m)).map((m) => [m, this.modeLabel[m] || m]);
	},
	// a TMP_Dropdown's list (its Template): an Item per option, the current one marked
	openDropdown(S, name, options, cur, pick) {
		const dd = S.find(name), T = kid(dd, "Template"), content = T && S.find("Viewport/Content", T), item = content && kid(content, "Item");
		if (!item) return;
		for (const k of content.kids.filter((k) => k !== item)) k.on = false;
		content.kids = [item];
		options.forEach(([v, label], i) => {
			const it = i === 0 ? item : S.clone(item, content);
			it.on = true;
			it.r = [...item.r];
			it.r[5] = -i * ITEM_H;
			it.ddValue = v;
			S.setText(kid(it, "Item Label"), label);
			const sel = kid(it, "Item Selected");
			if (sel) sel.on = v === cur;
		});
		content.r[7] = options.length * ITEM_H;
		content.r[5] = 0;
		T.r[7] = Math.min(450, options.length * ITEM_H + 20);
		T.on = true;
		T.top = true;
		this.dropdown = { T, pick };
	},
	closeDropdown(S) {
		if (!this.dropdown) return;
		this.dropdown.T.on = false;
		this.dropdown = null;
		coopFill.CoopLobbyUI.call(this, S);
	},
	// CommonForegroundUI's CoopLobbyPanel: a message (busy: with its spinner, kept until done)
	notice(text, busy = false) {
		const p = kid(this.fgRoot, "CoopLobbyPanel");
		if (!p) return;
		p.on = true;
		this.noticeOn = true;
		this.fg.setText(this.fg.find("Message/Text", p), text);
		const spin = this.fg.find("Message/LoadingIcon", p);
		if (spin) spin.on = busy;
		this.noticeBusy = busy;
	},
	closeNotice() { const p = kid(this.fgRoot, "CoopLobbyPanel"); if (p) p.on = false; this.noticeBusy = this.noticeOn = false; },
};
