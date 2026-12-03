// The lobby's settings overview (LobbyViewSettingsPane: the room pane's
// RulesPopOutWindow), opened with View, read only, in a list that scrolls
// inside its mask. Overview: every setting, two to a line under each
// category's header, as LobbyViewSettingsPane.DrawNormalTab lays them out.
// Roles: each team's roles with their count and chance, then the settings
// of every role that's on (DrawRolesTab).
import { UiScene } from "./ui.js";
import { SETTING_KEYS } from "./rules.js";
import { settingText } from "./gamesettings.js";
import { settableRoles, quotaOf, IMPOSTORS } from "./roles.js";

const W = "AspectSize/RulesPopOutWindow", AREA = W + "/MainArea/Scaler", INNER = AREA + "/Scroller/SliderInner";
// DrawNormalTab: where the list starts, the headers' x, the two columns' x,
// the gap after a header and between lines, and their depth.
const TOP = 1.44, HEADER_X = -9.77, COLUMN_X = [-8.95, -3], HEADER_GAP = 0.85, LINE = 0.59, ROW_Z = -2;
// DrawRolesTab (its numbers aren't in the export: these line the roles up
// with the overview's columns): a team's header (placed as a role panel's
// own), a role's line (as wide as both columns) and the step between them,
// and a role's own settings (its panel's two columns sit on the
// overview's), the gap before each role's panel.
const ROLE_HEADER_X = -6.07, ROLE_ROW_X = -6.72, ROLE_LINE = 0.7, ROLE_PANEL_X = -5.95, PANEL_GAP = 0.3;
const BOX = 0.45; // half a line's box: the last one stops just inside the mask
const WHEEL = 0.005; // list units per wheel pixel
const CLASSIC = 3502; // the game mode's name over the pane
const TABS = ["OverviewTab", "RolesTabs"];
// Each team's colours (the prefabs have the crew's): a role line's label and
// the team header's tab.
const LABEL = [[0.0667, 0.5294, 0.698, 1], [0.8275, 0.1412, 0.1373, 1]];
const TEAM_TAB = [[0.549, 0.902, 1, 1], [1, 0.098, 0.098, 1]];
const S = { crewRoles: 3360, impRoles: 3361, chance: 3365 };

export class SettingsView {
	// info: the lobby's room pane (UiScene); defs: the prefabs (the overview's
	// header and line, the roles' header, line and panel).
	constructor(ctx, info, defs) {
		this.ctx = ctx;
		this.info = info;
		this.defs = defs;
		const { A } = ctx, V = A.manifest.values.settings;
		info.text(W + "/GameModeText", A.str(CLASSIC));
		info.get(W + "/CloseButton").click = () => this.close();
		info.get(W + "/ClickToClose").click = () => this.close();
		info.get(W + "/ClickToClose/IgnoreClose").click = () => { };
		for (const t of TABS) info.get(`${W}/${t}`).click = () => this.tab(t);
		// Drag the list, or its scrollbar.
		const bar = (this.bar = info.get(AREA + "/UI_Scrollbar")), track = info.get(AREA + "/UI_ScrollbarTrack");
		this.barY = [track.m[5] - track.m[3] / 2 + bar.m[3] / 2, bar.m[5]];
		info.get(AREA + "/Scroller").click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: 1 }; };
		bar.click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: -this.maxScroll / (this.barY[1] - this.barY[0]) }; };

		const overview = [];
		let y = TOP;
		for (const cat of V.categories) {
			const h = new UiScene(ctx, defs.header);
			h.root.local = [1, 0, 0, 1, HEADER_X, y];
			h.root.dz = ROW_Z;
			h.text("HeaderText", A.str(cat.name));
			overview.push({ scene: h });
			y -= HEADER_GAP;
			cat.settings.forEach((def, j) => {
				if (j % 2 === 0 && j > 0) y -= LINE;
				overview.push(this.panel(def, SETTING_KEYS[def.key], COLUMN_X[j % 2], y));
			});
			y -= LINE;
		}
		this.lists = { OverviewTab: { rows: overview, end: y + LINE }, RolesTabs: null };
		this.values = {};
		this.on = false;
		info.show(W, false);
	}

	// A setting's line (ViewSettingsInfoPanel) at x, y.
	panel(def, key, x, y) {
		const p = new UiScene(this.ctx, this.defs.panel);
		p.root.local = [1, 0, 0, 1, x, y];
		p.root.dz = ROW_Z;
		p.text("Title Text", this.ctx.A.str(def.title));
		return { scene: p, def, key };
	}

	// The roles tab, laid out for the settings as they are now: each team's
	// roles, then a panel for each role that's on.
	rolesList() {
		const { ctx, defs } = this, A = ctx.A, roles = settableRoles(A.manifest.values), rows = [];
		let y = TOP;
		for (const team of [0, IMPOSTORS]) {
			const list = roles.filter((r) => r.team === team);
			const h = new UiScene(ctx, defs.roleHeader);
			h.root.local = [1, 0, 0, 1, ROLE_HEADER_X, y];
			h.root.dz = ROW_Z;
			h.text("HeaderText", A.str(team === IMPOSTORS ? S.impRoles : S.crewRoles));
			h.get("LabelSprite").color = TEAM_TAB[team];
			rows.push({ scene: h });
			y -= HEADER_GAP;
			for (const r of list) {
				const p = new UiScene(ctx, defs.roleInfo);
				p.root.local = [1, 0, 0, 1, ROLE_ROW_X, y];
				p.root.dz = ROW_Z;
				p.text("Title Text", A.str(r.name));
				p.text("ChanceTitle", A.str(S.chance));
				p.get("RoleIcon").sprite = r.icon.solid;
				p.get("LabelBackground").color = LABEL[team];
				rows.push({ scene: p, role: r });
				y -= ROLE_LINE;
			}
		}
		// The settings of each role that's on.
		for (const r of roles) {
			const [n, chance] = quotaOf(this.values, r.key);
			if (!n || !chance) continue;
			y -= PANEL_GAP;
			const a = new UiScene(ctx, defs.roleAdvanced), head = "CategoryHeaderRoleVariant";
			a.root.local = [1, 0, 0, 1, ROLE_PANEL_X, y - a.get(head).m[5]];
			a.root.dz = ROW_Z;
			a.text(head + "/HeaderText", A.str(r.name));
			a.get(head + "/Icon").sprite = r.icon.solid;
			a.get(head + "/LabelSprite").color = TEAM_TAB[r.team];
			rows.push({ scene: a });
			y -= HEADER_GAP;
			r.settings.forEach((def, j) => {
				if (j % 2 === 0 && j > 0) y -= LINE;
				rows.push(this.panel(def, def.key, COLUMN_X[j % 2], y));
			});
			y -= LINE;
		}
		return { rows, end: y + LINE };
	}

	open() {
		Object.assign(this, { on: true, drag: null });
		this.info.show(W, true);
		this.tab("OverviewTab");
	}

	tab(t) {
		const { info } = this;
		this.current = t;
		for (const k of TABS) info.show(`${W}/${k}/Selected`, k === t).show(`${W}/${k}/Inactive`, k !== t);
		if (t === "RolesTabs") this.lists.RolesTabs = this.rolesList();
		const mask = info.get(AREA + "/MaskArea"), scroller = info.get(AREA + "/Scroller");
		this.maxScroll = Math.max(0, mask.m[5] - mask.m[3] / 2 - scroller.m[5] + BOX - this.lists[t].end);
		this.scrollTo(0);
	}

	close() {
		this.on = false;
		this.drag = null;
		this.info.show(W, false);
	}

	scrollTo(v) {
		this.scroll = Math.max(0, Math.min(this.maxScroll, v));
		const f = this.maxScroll ? this.scroll / this.maxScroll : 0, b = this.bar;
		this.info.get(INNER).local = [1, 0, 0, 1, 0, this.scroll];
		b.local = [b.m[0], b.m[1], b.m[2], b.m[3], b.m[4], this.barY[1] - f * (this.barY[1] - this.barY[0])];
	}

	// The host changed something: the roles tab follows (which roles are on).
	set(values) {
		const roles = (r) => JSON.stringify(r?.roles || {});
		const changed = this.on && this.current === "RolesTabs" && roles(values) !== roles(this.values);
		this.values = values;
		if (changed) {
			const keep = this.scroll;
			this.tab("RolesTabs");
			this.scrollTo(keep);
		}
	}

	hover(x, y) {
		if (!this.on || !this.drag) return;
		const k = this.info.get(INNER).world?.[3] || 1; // HUD units per list unit
		this.scrollTo(this.drag.scroll + ((y - this.drag.y) / k) * this.drag.rate);
	}

	release() { this.drag = null; }

	wheel(dy) {
		if (!this.on) return false;
		this.scrollTo(this.scroll + dy * WHEEL);
		return true;
	}

	// After the room pane is drawn (the list goes where its scroller is now).
	draw(hot) {
		if (!this.on) return;
		const { info } = this, A = this.ctx.A;
		const lit = hot === info.get(W + "/CloseButton");
		info.show(W + "/CloseButton/Hover", lit).show(W + "/CloseButton/Normal", !lit);
		for (const t of TABS) if (t !== this.current) {
			const on = hot === info.get(`${W}/${t}`);
			info.show(`${W}/${t}/Highlight`, on).show(`${W}/${t}/Inactive`, !on);
		}
		const inner = info.get(INNER), clip = info.boundsOf(info.get(AREA + "/MaskArea"));
		if (!inner.world) return;
		for (const row of this.lists[this.current].rows) {
			const p = row.scene;
			if (row.def) {
				// ViewSettingsInfoPanel: the value's words, or a tick or a cross.
				const v = this.values[row.key], check = row.def.type === 1;
				p.text("Value/Text_TMP", check ? "" : settingText(A, row.def, v));
				p.show("Value/Checkbox", check && !!v).show("Value/CheckboxOff", check && !v);
			} else if (row.role) {
				// A role's line: its count and chance, greyed while it's off.
				const [n, chance] = quotaOf(this.values, row.role.key), off = !n || !chance;
				p.text("Value/Text_TMP", String(n));
				p.text("Chance/Text_TMP", String(chance));
				for (const k of ["Value", "Chance"]) p.show(`${k}/DisabledSprite`, off).show(`${k}/Sprite`, !off);
			}
			p.draw({ m: inner.world, z: inner.wz, clip });
		}
	}
}
