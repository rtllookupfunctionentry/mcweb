// The host's Game Settings screen (PlayerOptionsMenu: GameSettingMenu). On
// its Game Settings tab (GameOptionsMenu) the map picker at the top, then
// each category's header and its rows (numbers, choices, checkboxes) in a
// list that scrolls inside its mask, laid out as GameOptionsMenu.CreateSettings
// does; on its Roles Settings tab the roles (rolesettings.js). Changes go to
// everyone at once (session.setSettings).
import { UiScene, at } from "./ui.js";
import { Stars } from "./customize.js";
import { SETTING_KEYS, SHIP_KEYS } from "./rules.js";
import { RoleSettingsTab } from "./rolesettings.js";

const Z = -100; // in front of the lobby's screen
// GameOptionsMenu.CreateSettings: where the list starts, the headers' x and
// scale, the rows' x, the gap after a header and after a row, their depth,
// and how far past the last row it scrolls.
const LIST_TOP = 0.713, HEADER_X = -0.903, HEADER_SCALE = 0.63, ROW_X = 0.952, HEADER_GAP = 0.63, ROW_GAP = 0.45, ROW_Z = -2, LIST_END = 1.65;
// GameOptionButton: its WhiteCube's colour when it can be used (and under the
// pointer), and at the end of the range.
const BUTTON = { on: [1, 1, 1, 1], onHot: [0.1765, 0.9216, 0.7765, 1], off: [0.3098, 0.3098, 0.3098, 1], offHot: [0.5922, 0.5922, 0.5922, 1] };
const REPEAT_MS = 300; // GameOptionButton.RepeatDuration, a held + or -
const TAB = "MainArea/GAME SETTINGS TAB", INNER = TAB + "/Scroller/SliderInner", PICKER = INNER + "/MapPicker";
const SCROLLBAR_Y = [-4.137, -1.3307]; // Scroller.ScrollbarYBounds
const WHEEL = 0.005; // list units per wheel pixel
const PERCENT = 0.95; // AspectSize.PercentWidth
// The left side's buttons and what each one is for (MenuDescriptionText);
// the tab each opens (presets aren't in the rebuild).
const LEFT = { GamePresetButton: 3289, GameSettingsButton: 3355, RoleSettingsButton: 3356 };
const TABS = { GameSettingsButton: "GAME SETTINGS TAB", RoleSettingsButton: "ROLES TAB" };

export class GameSettings {
	static async load(ctx) {
		const keys = ["settingsMenu", "optHeader", "optNumber", "optString", "optCheckbox", "mapButton", "roleOption", "roleHeader", "roleTab", "roleTabImp"];
		const defs = await Promise.all(keys.map((k) => ctx.A.screen(k)));
		return new GameSettings(ctx, ...defs);
	}

	constructor(ctx, menu, header, number, string, checkbox, mapButton, roleOption, roleHeader, roleTab, roleTabImp) {
		this.ctx = ctx;
		const { A } = ctx, V = A.manifest.values.settings;
		const s = (this.scene = new UiScene(ctx, menu));
		for (const n of s.nodes) if (/Glyph|^glyph/.test(n.n)) n.on = false;
		s.get("Background/BgBlocker").click = () => { };
		s.get("CloseButton").click = () => this.close();
		for (const b of Object.keys(LEFT)) {
			s.get(`LeftPanel/${b}`).click = () => { if (TABS[b]) this.tab(b); };
			s.get(`LeftPanel/${b}/FontPlacer/Text_TMP`).dz = -1.5; // level with the button's sprite in the prefab; the words go on top
		}
		// Drag the list, or its scrollbar.
		s.get(TAB + "/Scroller/Hitbox").click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: 1 }; };
		s.get(TAB + "/UI_Scrollbar").click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: -this.maxScroll / (SCROLLBAR_Y[1] - SCROLLBAR_Y[0]) }; };

		// The map picker: the picked ship's banner over its button (the
		// Selected looks); the ships not rebuilt (The Airship, The Fungle) are
		// greyed (the Disabled look).
		this.ships = V.maps;
		this.mapRow = { key: "map" };
		this.mapButtons = V.maps.map((mp, i) => {
			const b = new UiScene(ctx, mapButton), r = b.root;
			r.local = [r.m[0], r.m[1], r.m[2], r.m[3], V.mapRow.x + i * V.mapRow.dx, V.mapRow.y];
			for (const n of b.nodes) if (/^Icon/.test(n.n)) n.sprite = mp.icon;
			b.ship = SHIP_KEYS[mp.id] ? mp.id : null;
			for (const k of r.kids) k.on = b.ship == null ? k.n === "Disabled" : k.n === "Inactive";
			if (b.ship != null) r.click = () => { if ((this.values.map ?? 0) !== b.ship) this.set(this.mapRow, b.ship); };
			return b;
		});

		// The list: a header per category, then a row per setting.
		this.rows = [];
		let y = LIST_TOP;
		for (const cat of V.categories) {
			const h = new UiScene(ctx, header);
			h.root.local = [HEADER_SCALE, 0, 0, HEADER_SCALE, HEADER_X, y];
			h.root.dz = ROW_Z;
			h.text("HeaderText", A.str(cat.name));
			this.rows.push({ scene: h });
			y -= HEADER_GAP;
			for (const def of cat.settings) {
				const kind = def.type === 1 ? "check" : def.type === 3 ? "string" : "number";
				const r = new UiScene(ctx, kind === "check" ? checkbox : kind === "string" ? string : number), m = r.root.m;
				r.root.local = [m[0], m[1], m[2], m[3], ROW_X, y];
				r.root.dz = ROW_Z;
				r.text("Title Text", A.str(def.title));
				const row = { scene: r, def, kind, key: SETTING_KEYS[def.key] };
				this.wire(row);
				this.rows.push(row);
				y -= ROW_GAP;
			}
		}
		this.maxScroll = Math.max(0, -y - LIST_END);
		this.stars = new Stars(A.manifest.values.customize.stars);
		this.roles = new RoleSettingsTab(this, { roleOption, roleHeader, roleTab, roleTabImp, number, string, checkbox });
		this.on = false;
		this.tab("GameSettingsButton");
	}

	// A setting's row: its + and - (held, they keep going), or its box.
	wire(row) {
		const r = row.scene;
		if (row.kind === "check") r.get("Toggle").click = () => this.set(row, !this.values[row.key]);
		else {
			r.get("MinusButton").click = () => this.step(row, -1);
			r.get("PlusButton").click = () => this.step(row, 1);
			r.get("MinusButton").repeat = r.get("PlusButton").repeat = true;
		}
	}

	// The tab a left button opens (its button stays lit).
	tab(button) {
		const s = this.scene;
		this.current = button;
		for (const n of s.get("MainArea").kids) n.on = n.n === TABS[button];
		for (const b of Object.keys(LEFT)) s.show(`LeftPanel/${b}/Selected`, b === button).show(`LeftPanel/${b}/Inactive`, b !== button).show(`LeftPanel/${b}/Highlight`, false);
		this.drag = null;
		if (button === "RoleSettingsButton") this.roles.open(null);
	}

	get onRoles() { return this.current === "RoleSettingsButton"; }

	// settings: the lobby's; onChange(settings) when the host changes one.
	open({ settings, onChange }) {
		Object.assign(this, { values: { ...settings }, onChange, on: true, scroll: 0, hot: null, drag: null, held: null });
		this.tab("GameSettingsButton");
	}

	// Someone else's change (or the host's own coming back).
	update(settings) { if (this.on) this.values = { ...settings }; }

	close() { this.on = false; this.drag = this.held = null; this.roles.release(); }

	step(row, dir) {
		const { def, key } = row, v = this.values[key];
		if (row.kind === "string") {
			const i = v + dir;
			if (i >= 0 && i < def.values.length) this.set(row, i);
			return;
		}
		const next = Math.round((v + dir * def.step) * 1000) / 1000;
		if (next >= def.min - 1e-6 && next <= def.max + 1e-6) this.set(row, next);
	}

	set(row, v) {
		this.values = { ...this.values, [row.key]: v };
		this.onChange?.(this.values);
	}

	// What's under a HUD point: the list's parts only inside its mask.
	hitAt(x, y) {
		if (this.onRoles) return this.roles.hitAt(x, y) || this.scene.hit(x, y);
		const c = this.clip;
		if (c && x >= c[0] && x <= c[2] && y >= c[1] && y <= c[3]) {
			for (const r of this.rows) { const n = r.scene.hit(x, y); if (n) return n; }
			for (const b of this.mapButtons) { const n = b.hit(x, y); if (n) return n; }
		}
		return this.scene.hit(x, y);
	}

	hover(x, y) {
		if (!this.on) return;
		if (this.drag) this.scrollTo(this.drag.scroll + ((y - this.drag.y) / this.k) * this.drag.rate);
		this.roles.hover(x, y, this.k);
		this.hot = this.hitAt(x, y);
	}

	click(x, y) {
		if (!this.on) return false;
		const n = this.hitAt(x, y);
		n?.click(x, y);
		if (n?.repeat) this.held = { node: n, at: performance.now() + REPEAT_MS };
		return true; // it covers the screen
	}

	release() { this.drag = this.held = null; this.roles.release(); }

	wheel(x, y, dy) {
		if (!this.on) return false;
		if (this.onRoles) this.roles.wheel(x, y, dy);
		else this.scrollTo(this.scroll + dy * WHEEL);
		return true;
	}

	scrollTo(v) { this.scroll = Math.max(0, Math.min(this.maxScroll, v)); }

	key(code) {
		if (!this.on) return false;
		if (code === "Escape") this.close();
		return true;
	}

	draw() {
		if (!this.on) return;
		const { ctx, scene: s, hot } = this, { gfx, A } = ctx, v = gfx.hudView, now = performance.now();
		// A held + or - keeps going.
		if (this.held && now >= this.held.at) { this.held.at += REPEAT_MS; this.held.node.click(); }
		// AspectSize: the panel spans 95% of the screen's width (and fits its height).
		const panel = s.get("PanelSprite"), sp = A.sprite(panel.sr.s);
		const k = (this.k = Math.min((2 * v.halfW * PERCENT) / (sp.w * panel.m[0]), (2 * v.halfH * PERCENT) / (sp.h * panel.m[3])));

		let desc = LEFT[this.current];
		for (const [b, words] of Object.entries(LEFT)) {
			const lit = hot === s.get(`LeftPanel/${b}`);
			if (lit) desc = words;
			if (b !== this.current) s.show(`LeftPanel/${b}/Highlight`, lit).show(`LeftPanel/${b}/Inactive`, !lit);
		}
		s.text("What Is This?/InfoText", A.str(desc));
		const closeLit = hot === s.get("CloseButton");
		s.show("CloseButton/Active", closeLit).show("CloseButton/Inactive", !closeLit);

		// The list scrolled, and the scrollbar's handle to match.
		const inner = s.get(INNER), bar = s.get(TAB + "/UI_Scrollbar"), f = this.maxScroll ? this.scroll / this.maxScroll : 0;
		inner.local = [1, 0, 0, 1, 0, this.scroll];
		bar.local = [bar.m[0], bar.m[1], bar.m[2], bar.m[3], bar.m[4], SCROLLBAR_Y[1] - f * (SCROLLBAR_Y[1] - SCROLLBAR_Y[0])];
		if (this.onRoles) this.roles.place();
		s.draw({ m: at(0, 0, k), z: Z });
		this.stars.draw(gfx, s.get("Background/starfield").wz);
		if (this.onRoles) return this.roles.draw();

		const clip = (this.clip = s.boundsOf(s.get(TAB + "/Scroller/MaskArea")));
		const picker = s.get(PICKER);
		const picked = this.values?.map ?? 0, ship = this.ships.find((m) => m.id === picked) || this.ships[0];
		s.get(PICKER + "/MapImageOutline/MapImage").sprite = ship.image;
		s.get(PICKER + "/MapImageOutline/MapNameIcon").sprite = ship.name;
		this.mapButtons.forEach((b) => {
			if (b.ship != null) {
				const lit = hot === b.root, on = b.ship === picked;
				b.show("Selected", on && lit).show("SelectedInactive", on && !lit).show("Hover", !on && lit).show("Inactive", !on && !lit);
			}
			b.draw({ m: picker.world, z: picker.wz - 1, clip });
		});
		for (const row of this.rows) {
			if (row.kind) this.drawRowState(row, A);
			row.scene.draw({ m: inner.world, z: inner.wz, clip });
		}
	}

	// A setting's row as its value stands: the tick, or the value's words and
	// whether + and - can still go.
	drawRowState(row, A) {
		const r = row.scene, val = this.values[row.key];
		if (row.kind === "check") {
			r.show("Toggle/Check", !!val);
			const lit = this.hot === r.get("Toggle");
			r.show("Toggle/ActiveSprite", lit).show("Toggle/InactiveSprite", !lit);
			return;
		}
		r.text(row.kind === "string" ? "Value_TMP (1)" : "Value_TMP", settingText(A, row.def, val));
		const [lo, hi] = row.kind === "string" ? [0, row.def.values.length - 1] : [row.def.min, row.def.max];
		this.buttonLook(r, "MinusButton", val > lo + 1e-6);
		this.buttonLook(r, "PlusButton", val < hi - 1e-6);
	}

	// A + or - button (GameOptionButton): lit under the pointer, greyed at the
	// end of the range.
	buttonLook(r, path, ok) {
		const lit = this.hot === r.get(path);
		r.get(path + "/ButtonSprite").color = ok ? (lit ? BUTTON.onHot : BUTTON.on) : lit ? BUTTON.offHot : BUTTON.off;
	}
}

// The words for a setting's value, as NumberOption / StringOption show them
// (e.g. 25.0s, 1.5x, Medium).
export function settingText(A, def, v) {
	if (def.type === 3) return A.str(def.values[v] ?? def.values[0]);
	if (def.zeroInf && v === 0) return "∞";
	const n = def.format === "0.0#" ? v.toFixed(2).replace(/0$/, "") : String(Math.round(v * 100) / 100);
	return def.suffix === 2 ? A.str(262, n) : def.suffix === 1 ? n + "x" : n;
}
