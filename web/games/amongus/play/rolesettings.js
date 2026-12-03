// The Roles Settings tab of the host's Game Settings (RolesSettingsMenu): a
// tab for each role along the top (ALL first; more than fit scroll sideways),
// and under ALL the Role Amounts (each team's header, then a row per role
// with its # of Role and % Chance), under a role's tab its own page (its
// picture, name and words, then its settings), in a list that scrolls inside
// its mask. Where the code places things is measured from the game's own
// Roles settings (the wiki's screenshot); everything else is the prefabs.
import { UiScene } from "./ui.js";
import { settableRoles, quotaOf, COUNT, CHANCE, IMPOSTORS } from "./roles.js";

const TAB = "MainArea/ROLES TAB", INNER = TAB + "/Scroller/SliderInner", BAR = TAB + "/HeaderButtons/ButtonsParentScroller";
const CHANCES = INNER + "/ChancesTab", ADVANCED = INNER + "/AdvancedTab";
// The role tabs after ALL (the bar's units): the first's x, the step, their y.
const TABS = { x: -1.96, dx: 0.75, y: 2.275 };
// The Role Amounts list (ChancesTab): a team's header (its column labels
// over the rows' boxes), the gap to the first row, the rows' x and step,
// and the gap from a team's last row to the next team's header.
const TEAM_X = 4.955, TEAM_TOP = 0.653, FIRST_ROW = 0.511, ROW_X = -0.18, ROW_STEP = 0.426, TEAM_GAP = 0.6;
// A role's own page: its settings' rows (GameOption prefabs, as the Game
// Settings tab places them) under its picture, and the backdrop grown to them.
const OPTION = { x: 0.952, top: -1.6, step: 0.45, z: -2 };
const ROW_HALF = 0.3; // how far a role page's backdrop reaches past its last setting
const WHEEL = 0.005, BAR_WHEEL = 0.004;
// Each team's colours (the prefabs have the crew's): a row's label (its
// team's tab button's colour), the team header's tab, and its column labels
// (BlankLabel; # Label and Chance Label: the impostors' are red twins).
const LABEL = [[0.0667, 0.5294, 0.698, 1], [0.8275, 0.1412, 0.1373, 1]];
const TEAM_TAB = [[0.549, 0.902, 1, 1], [1, 0.098, 0.098, 1]];
const COLUMNS = [[[0.051, 0.2, 0.2549, 1], [0.0392, 0.3412, 0.4471, 1]], [[0.2549, 0.051, 0.051, 1], [0.4471, 0.0392, 0.0392, 1]]];
const BLACK = [0, 0, 0, 1], WHITE = [1, 1, 1, 1];
const S = { amounts: 3358, crewRoles: 3360, impRoles: 3361, count: 3364, chance: 3365, roleSettings: 3287, settings: 3315 };

export class RoleSettingsTab {
	// gs: the Game Settings screen (its scene, values, set, rows' looks).
	constructor(gs, defs) {
		const { ctx, scene: s } = gs, A = ctx.A, V = A.manifest.values;
		this.gs = gs;
		this.roles = settableRoles(V);
		this.page = null; // the role whose page is open; null: ALL
		this.scroll = 0;
		this.barScroll = 0;
		s.show(TAB + "/CloseButton", false); // the controller's back button
		s.text(CHANCES + "/CategoryHeaderMasked/HeaderText", A.str(S.amounts));
		s.text(ADVANCED + "/CategoryHeaderMasked/HeaderText", A.str(S.roleSettings));
		// The list shows only inside its mask.
		for (const n of s.nodes) if (n.path.startsWith(INNER + "/")) n.clipTo = TAB + "/Scroller/MaskArea";
		s.get(BAR + "/AllButton").click = () => this.open(null);
		s.get(TAB + "/Scroller/Hitbox").click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: 1 }; };
		const bar = s.get(TAB + "/UI_Scrollbar"), track = s.get(TAB + "/UI_ScrollbarTrack");
		this.barY = [track.m[5] - track.m[3] / 2 + bar.m[3] / 2, bar.m[5]];
		bar.click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: -this.maxScroll / (this.barY[1] - this.barY[0]) }; };

		// The tabs.
		this.tabs = this.roles.map((r, i) => {
			const t = new UiScene(ctx, r.team === IMPOSTORS ? defs.roleTabImp : defs.roleTab);
			t.root.local = [1, 0, 0, 1, TABS.x + i * TABS.dx, TABS.y];
			t.get("RoleIcon").sprite = r.icon.white;
			t.root.click = () => this.open(r);
			return { scene: t, role: r };
		});
		const last = TABS.x + (this.roles.length - 1) * TABS.dx + TABS.dx / 2;
		this.barMax = Math.max(0, last - s.get(TAB + "/HeaderButtons/ButtonsMaskedScrollbar/ButtonsMaxLimit").m[4] * s.get(TAB + "/HeaderButtons/ButtonsMaskedScrollbar").m[0]);

		// Role Amounts: a header per team, then a row per role.
		this.quota = [];
		let y = TEAM_TOP;
		for (const team of [0, IMPOSTORS]) {
			const roles = this.roles.filter((r) => r.team === team);
			if (!roles.length) continue;
			const h = new UiScene(ctx, defs.roleHeader);
			h.root.local = [1, 0, 0, 1, TEAM_X, y];
			h.text("HeaderText", A.str(team === IMPOSTORS ? S.impRoles : S.crewRoles));
			h.text("QuotaHeader/# Text", A.str(S.count));
			h.text("QuotaHeader/Chance Text", A.str(S.chance));
			h.get("LabelSprite").color = TEAM_TAB[team];
			h.get("QuotaHeader/BlankLabel").color = COLUMNS[team][0];
			h.get("QuotaHeader/# Label").color = h.get("QuotaHeader/Chance Label").color = COLUMNS[team][1];
			this.quota.push({ scene: h });
			y -= FIRST_ROW;
			for (const r of roles) {
				const o = new UiScene(ctx, defs.roleOption);
				o.root.local = [1, 0, 0, 1, ROW_X, y];
				o.text("Title_TMP", A.str(r.name));
				o.get("LabelBackground").color = LABEL[r.team];
				const row = { scene: o, role: r };
				for (const [col, i, step, max] of [["Role #", 0, 1, COUNT.max], ["Chance %", 1, CHANCE.step, CHANCE.max]]) {
					o.get(col + "/MinusButton").click = () => this.quotaStep(r, i, -step, max);
					o.get(col + "/PlusButton").click = () => this.quotaStep(r, i, step, max);
					o.get(col + "/MinusButton").repeat = o.get(col + "/PlusButton").repeat = true;
				}
				this.quota.push(row);
				y -= ROW_STEP;
			}
			y += ROW_STEP - TEAM_GAP;
		}

		// Each role's settings, for its page.
		this.options = new Map(this.roles.map((r) => [r.key, r.settings.map((def, j) => {
			const kind = def.type === 1 ? "check" : def.type === 3 ? "string" : "number";
			const o = new UiScene(ctx, kind === "check" ? defs.checkbox : kind === "string" ? defs.string : defs.number), m = o.root.m;
			o.root.local = [m[0], m[1], m[2], m[3], OPTION.x, OPTION.top - j * OPTION.step];
			o.root.dz = OPTION.z;
			o.text("Title Text", A.str(def.title));
			const row = { scene: o, def, kind, key: def.key };
			gs.wire(row);
			return row;
		})]));
		const bg = s.get(ADVANCED + "/Background");
		this.bg = { top: bg.m[5] + (bg.m[3] * bg.sr.size[1]) / 2, size: bg.sr.size, sy: bg.m[3] };
	}

	// ALL (role === null) or a role's page.
	open(role) {
		const { gs } = this, s = gs.scene, A = gs.ctx.A;
		this.page = role;
		this.scroll = 0;
		this.maxScroll = 0; // until draw measures the list
		s.show(CHANCES, !role).show(ADVANCED, !!role);
		if (role) {
			s.get(ADVANCED + "/RoleImage").sprite = role.shot;
			s.text(ADVANCED + "/RoleHeader/RoleTitle", `${A.str(role.name)} ${A.str(S.settings)}`);
			s.text(ADVANCED + "/DescBackground/RoleDesc", A.str(role.blurbMed));
			// The backdrop reaches down past the last setting.
			const rows = this.options.get(role.key).length, bottom = OPTION.top - (rows - 1) * OPTION.step - ROW_HALF;
			const bg = s.get(ADVANCED + "/Background"), h = (this.bg.top - Math.min(bottom, this.bg.top - this.bg.size[1] * this.bg.sy)) / this.bg.sy;
			bg.size = [this.bg.size[0], h];
			bg.local = [bg.m[0], 0, 0, bg.m[3], bg.m[4], this.bg.top - (h * this.bg.sy) / 2];
		}
	}

	quotaStep(role, i, d, max) {
		const q = [...quotaOf(this.gs.values, role.key)];
		const v = Math.max(0, Math.min(max, q[i] + d));
		if (v === q[i]) return;
		q[i] = v;
		this.gs.values = { ...this.gs.values, roles: { ...this.gs.values.roles, [role.key]: q } };
		this.gs.onChange?.(this.gs.values);
	}

	get rows() { return this.page ? this.options.get(this.page.key) : this.quota; }

	// What's under a HUD point: the list only inside its mask, the tabs only
	// inside the bar's.
	hitAt(x, y) {
		const inside = (c) => c && x >= c[0] && x <= c[2] && y >= c[1] && y <= c[3];
		if (inside(this.clip)) for (const r of this.rows) { const n = r.scene.hit(x, y); if (n) return n; }
		if (inside(this.barClip)) for (const t of this.tabs) { const n = t.scene.hit(x, y); if (n) return n; }
		return null;
	}

	wheel(x, y, dy) {
		const c = this.barClip;
		if (c && y >= c[1] && y <= c[3]) this.barScroll = Math.max(0, Math.min(this.barMax, this.barScroll + dy * BAR_WHEEL));
		else this.scrollTo(this.scroll + dy * WHEEL);
	}

	hover(x, y, k) { if (this.drag) this.scrollTo(this.drag.scroll + ((y - this.drag.y) / k) * this.drag.rate); }
	release() { this.drag = null; }
	scrollTo(v) { this.scroll = Math.max(0, Math.min(this.maxScroll || 0, v)); }

	// Before the menu's scene is drawn: the list and the bar where they're scrolled to.
	place() {
		const s = this.gs.scene, f = this.maxScroll ? this.scroll / this.maxScroll : 0, bar = s.get(TAB + "/UI_Scrollbar");
		s.get(INNER).local = [1, 0, 0, 1, 0, this.scroll];
		bar.local = [bar.m[0], bar.m[1], bar.m[2], bar.m[3], bar.m[4], this.barY[1] - f * (this.barY[1] - this.barY[0])];
		const p = s.get(BAR);
		p.local = [1, 0, 0, 1, -this.barScroll, 0];
		// ALL lit while it's open (or under the pointer).
		const all = s.get(BAR + "/AllButton"), hot = this.gs.hot === all;
		s.show(BAR + "/AllButton/Selected", !this.page).show(BAR + "/AllButton/Highlight", hot && !!this.page).show(BAR + "/AllButton/Inactive", !!this.page && !hot);
		s.get(BAR + "/AllButton/Text").color = this.page ? BLACK : WHITE;
		all.clipTo = TAB + "/HeaderButtons/ButtonsBGMask";
	}

	// After the menu's scene: the tabs, then the list.
	draw() {
		const { gs } = this, s = gs.scene, A = gs.ctx.A, hot = gs.hot;
		const p = s.get(BAR);
		this.barClip = s.boundsOf(s.get(TAB + "/HeaderButtons/ButtonsBGMask"));
		for (const { scene: t, role } of this.tabs) {
			const lit = hot === t.root, on = this.page === role;
			t.show("SelectedHighlight", on).show("HoverHighlight", lit && !on);
			t.draw({ m: p.world, z: p.wz, clip: this.barClip });
		}
		const inner = s.get(INNER), clip = (this.clip = s.boundsOf(s.get(TAB + "/Scroller/MaskArea")));
		const parent = this.page ? s.get(ADVANCED) : s.get(CHANCES);
		for (const row of this.rows) {
			const r = row.scene;
			if (row.role) {
				const q = quotaOf(gs.values, row.role.key);
				for (const [col, i, max] of [["Role #", 0, COUNT.max], ["Chance %", 1, CHANCE.max]]) {
					r.text(col + "/Value_TMP (1)", String(q[i]));
					gs.buttonLook(r, col + "/MinusButton", q[i] > 0);
					gs.buttonLook(r, col + "/PlusButton", q[i] < max);
				}
			} else if (row.def) gs.drawRowState(row, A);
			r.draw({ m: parent.world || inner.world, z: parent.wz ?? inner.wz, clip });
		}
		// The list scrolls until its last row's box (drawn below the row's
		// origin) clears the fade at the mask's bottom, both on the HUD as drawn.
		const last = this.rows.at(-1)?.scene, box = last?.has("LabelBackground") && last.boundsOf(last.get("LabelBackground"));
		const fade = s.boundsOf(s.get(TAB + "/Gradient"));
		if (box && fade && inner.world) this.maxScroll = Math.max(0, this.scroll + (fade[3] - box[1]) / inner.world[3]);
	}
}
