// The roles' screens: the Scientist's portable vitals (VitalsMinigame, also
// the ship's vitals panel) and the Shapeshifter's pick of who to become
// (ShapeshifterMinigame), both a panel per player from XStart, YStart, three
// to a row; and the Detective's notes (DetectiveNotesMinigame).
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";
import { dressPlayer } from "../meeting.js";
import { COLORS } from "../players.js";
import { rgba } from "../gfx.js";
import { roleOf } from "../roles.js";
import { roomName } from "../tasks.js";

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const COLUMNS = 3;
// The heart line (VertLineBehaviour): green while alive, a red flat line
// once dead (its colours are set in code the export doesn't have).
const ALIVE = [0.1463, 1, 0, 1], DEAD = [1, 0, 0, 1];

// Panels three to a row from the screen's start, its offsets apart.
function grid(f, i) { return [f.XStart + (i % COLUMNS) * f.XOffset, f.YStart + Math.floor(i / COLUMNS) * f.YOffset]; }

class VitalsMinigame extends Minigame {
	static async extras(A, def) { return { panel: await A.screen("mg:" + def.f.PanelPrefab.screen) }; }

	begin() {
		const R = this.app.roles, pf = this.A.manifest.values.minigames[this.f.PanelPrefab.screen]?.f || {};
		this.panels = (R?.vitals() || []).map((p, i) => {
			const s = new UiScene(this.app.ui, this.extras.panel);
			dressPlayer(s, "PoolablePlayer", p.color, { look: p.look });
			s.show("PoolablePlayer/Names", false);
			s.get("PoolablePlayer").clipTo = "MaskArea";
			s.show("Colorblind Text", false);
			const [x, y] = grid(this.f, i);
			return { s, p, x, y, beat: Math.random() * 4 };
		});
		this.sab = this.node(this.f.SabText);
		this.battery = this.node(this.f.BatteryText);
		this.bg = { dead: pf.VitalBgDead?.sprite, dc: pf.VitalBgDiscon?.sprite };
	}

	update() {
		const R = this.app.roles, comms = !!this.app.sab?.comms;
		if (this.sab) this.sab.on = comms;
		// The Scientist's battery, in seconds left.
		const sci = R?.current === "Scientist";
		if (this.battery) { this.battery.on = sci && !comms; this.battery.text = String(Math.ceil(R?.battery || 0)); }
		const now = R?.vitals() || [];
		for (const pan of this.panels) pan.p = now.find((q) => q.id === pan.p.id) || pan.p;
	}

	// The heart line along the panel (the Line node's own x is the beat, its
	// y runs along the panel): beats scrolling by while alive, flat once dead.
	heart(pan, t) {
		const n = pan.s.get("Line"), N = 64, H = 1.35, W = 0.15;
		const state = pan.p.state;
		n.on = state !== "dc";
		if (!n.on) return;
		const pts = [];
		for (let i = 0; i < N; i++) {
			const v = i / (N - 1), y = v * H;
			let x = 0;
			if (state === "ok") {
				// A spike every quarter of the line, moving along it.
				const u = ((v * 4 + t * 1 + pan.beat) % 1) * 10;
				x = u < 1 ? -W * u : u < 2 ? -W + 2 * W * (u - 1) : u < 3 ? W - W * (u - 2) : 0;
			}
			pts.push(x, y);
		}
		n.ln = { pts, w: 0.035, c: state === "ok" ? ALIVE : DEAD };
		n.pts = null;
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.panels || this.app.sab?.comms) return;
		const root = this.s.root;
		if (!root.world) return;
		for (const pan of this.panels) {
			const st = pan.p.state, bg = pan.s.get("Background");
			bg.sprite = st === "dead" ? this.bg.dead : st === "dc" ? this.bg.dc : undefined;
			pan.s.get("PoolablePlayer/BodyForms/Normal").color = st === "ok" ? undefined : [1, 1, 1, 0.5];
			this.heart(pan, this.t);
			pan.s.draw({ m: mul(root.world, [1, 0, 0, 1, pan.x, pan.y]), z: root.wz - 1 });
		}
	}
}
registerMinigame("VitalsMinigame", VitalsMinigame);

class ShapeshifterMinigame extends Minigame {
	static async extras(A, def) { return { panel: await A.screen("mg:" + def.f.PanelPrefab.screen) }; }

	begin() {
		const R = this.app.roles, pf = this.A.manifest.values.minigames[this.f.PanelPrefab.screen]?.f || {};
		this.panels = (R?.shiftChoices() || []).map((p, i) => {
			const s = new UiScene(this.app.ui, this.extras.panel);
			dressPlayer(s, "PoolablePlayer", p.color, { look: p.look });
			s.show("PoolablePlayer/Names", false).show("ColorBlindText", false).show("PlayerLevel", false);
			s.get("PoolablePlayer").clipTo = "MaskArea";
			s.text("NameText", p.name);
			// Someone dead (their body's still out): faded.
			if (p.dead) for (const n of s.nodes) if (n.path.startsWith("PoolablePlayer/")) n.color = [1, 1, 1, 0.5];
			const button = s.get(pf.Button?.node || "Nameplate");
			const [x, y] = grid(this.f, i);
			return { s, p, x, y, button };
		});
	}

	grab() { return this.panels?.map((p) => p.button) || []; }

	// Pressing a panel: its button lights up while held; letting go on it shifts.
	press(x, y, node) { this.held = node; }

	release(x, y, node) {
		const pan = this.panels?.find((p) => p.button === node);
		if (!pan || this.state !== "open") return;
		this.app.roles?.ask("shift", { v: pan.p.id });
		this.close();
	}

	// The panels' buttons are found by their own scenes (see down()).
	down(x, y) {
		if (this.state === "closing" || this.state === "closed") return true;
		const hit = this.panels?.find((p) => p.s.contains(p.button, x, y));
		if (hit) { this.sound({ sound: hit.button.snd?.c }); this.release(0, 0, hit.button); return true; }
		return super.down(x, y);
	}

	move(x, y) {
		super.move(x, y);
		for (const p of this.panels || []) p.hot = p.s.contains(p.button, x, y);
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.panels) return;
		const root = this.s.root;
		if (!root.world) return;
		for (const pan of this.panels) {
			pan.s.get("Nameplate/Highlight").color = [1, 1, 1, pan.hot ? 1 : 0];
			pan.s.draw({ m: mul(root.world, [1, 0, 0, 1, pan.x, pan.y]), z: root.wz - 1 });
		}
	}
}
registerMinigame("ShapeshifterMinigame", ShapeshifterMinigame);

// ---- the Detective's notes ----
// A tab per case (each victim, newest last) along the folder's top; the open
// case's victim, where they were found (In/By/Maybe and a room off the map),
// what killed them, and the suspects Interrogate added with where each was
// at the time of death.
const NOTES = { prep: [4077, 4078, 4079], suspect: 4076, number: 4082 };
const KILLER_TYPES = ["Impostor", "Shapeshifter", "Phantom", "Viper"];
const TAB_STEP = 1.7, TYPE_STEP = 1.35; // the tabs' and killer types' spacing (their widths and a gap)
const colorsOf = (c) => { const [, body, back] = COLORS[c] || COLORS[0]; return { body: rgba(body), back: rgba(back) }; };
const colorName = (c) => (COLORS[c] || COLORS[0])[0];

class DetectiveNotesMinigame extends Minigame {
	static async extras(A, def) {
		const [tab, type] = await Promise.all([def.f.tabPrefab, def.f.impostorTypePrefab].map((r) => A.screen("mg:" + r.screen)));
		return { tab, type };
	}

	begin() {
		const f = this.f, V = this.A.manifest.values;
		this.R = this.app.roles;
		this.prepPopup = this.node(f.prepositionPopup);
		this.typePopup = this.node(f.impostorTypePopup);
		this.mapFade = this.node(f.mapFadeBackground);
		this.containers = this.nodes(f.suspectContainers);
		this.pencils = (f.ControllerSelectable || []).map((r) => this.node(r)); // in/by/maybe, location, killer
		this.prepButtons = this.prepPopup.kids.filter((n) => n.n === "PrepositionContainer");
		this.types = KILLER_TYPES.map((k) => roleOf(V, k)).filter(Boolean).map((r, i, all) => {
			const t = new UiScene(this.app.ui, this.extras.type);
			t.get("ImpostorIcon").sprite = r.icon?.color || r.icon?.white || undefined;
			t.text("Type_Text", this.A.str(r.name));
			return { key: r.key, s: t, x: (i - (all.length - 1) / 2) * TYPE_STEP };
		});
		this.tabs = [];
		this.refresh();
	}

	// The open case and everything shown for it.
	refresh() {
		const R = this.R, s = this.s, f = this.f, cases = R.cases;
		const any = cases.length > 0;
		this.node(f.NoPagesParent).on = !any;
		this.node(f.InterrogationsParent).on = any;
		this.node(f.tabsParent).on = any;
		if (this.tabs.length !== cases.length) this.tabs = cases.map((c) => {
			const t = new UiScene(this.app.ui, this.extras.tab), v = R.who(c);
			dressPlayer(t, "PoolablePlayer", v?.color ?? 0, { look: v?.look });
			t.show("Colorblind_Text", false);
			return { c, s: t };
		});
		this.tabs.forEach((t, i) => { t.c = cases[i]; t.s.show("Dim", t.c !== R.active); t.x = i * TAB_STEP; });
		if (!any) return;
		const c = R.active, v = R.who(c) || { name: "", color: 0 }, note = R.noteOf(c);
		this.node(f.victimName).text = v.name;
		this.node(f.victimColorBlindText).text = "(" + colorName(v.color) + ")";
		Object.assign(this.node(f.bodyMaterial), colorsOf(v.color));
		// (undefined: the field's own prompt, e.g. "In/By/Maybe?")
		this.node(f.victimPreposition).text = note.prep != null ? this.str(NOTES.prep[note.prep]) : undefined;
		this.node(f.victimLocation).text = note.room != null ? this.str(roomName(note.room)) : undefined;
		const type = note.type && roleOf(this.A.manifest.values, note.type);
		this.node(f.impostorTypeText).text = type ? this.str(type.name) : undefined;
		// The suspects: as many fields as Suspects per Case, filled in order.
		const list = R.suspects.get(c) || [], limit = R.s.DetectiveSuspectLimit;
		this.node(f.noSuspectsPostIt).on = list.length === 0;
		this.containers.forEach((box, i) => {
			if (!box) return;
			box.on = i < limit;
			const e = list[i], base = box.path + "/DetectiveNotesSuspect/Container", field = (p) => s.get(base + "/" + p);
			s.text(box.path + "/SuspectNumber_Text", this.str(NOTES.suspect, i + 1)).on = !e;
			s.get(base).on = !!e;
			if (!e) return;
			const as = R.who(e.as ?? e.v) || { name: "", color: 0 }, real = R.who(e.v);
			dressPlayer(s, base + "/PoolablePlayer", as.color, { look: as.look });
			field("Dead").on = !!real?.dead;
			field("NameText_TMP").text = as.name;
			field("ColorText_TMP").text = colorName(as.color);
			field("LocationText_TMP").text = R.zoneText(e.x, e.y);
			field("Number_TMP").text = this.str(NOTES.number, i + 1);
		});
	}

	scribble() {
		const all = this.f.scribbleSFXs || [];
		this.sound(all[Math.floor(Math.random() * all.length)]);
	}

	// New cases or suspects can come in while it's open (Interrogate).
	update() {
		const R = this.R, key = R.cases.join() + "|" + R.active + "|" + (R.suspects.get(R.active)?.length || 0);
		if (key !== this.seen) { this.seen = key; this.refresh(); }
	}

	// The tabs and killer types are their own scenes, found here.
	down(x, y) {
		if (this.state === "closing" || this.state === "closed" || this.picking) return true;
		const R = this.R, s = this.s;
		if (this.typePopup.on) {
			const hit = this.types.find((t) => t.s.contains(t.s.root, x, y));
			if (hit) { R.noteOf(R.active).type = hit.key; this.scribble(); this.refresh(); }
			this.typePopup.on = false;
			return true;
		}
		if (this.prepPopup.on) {
			const i = this.prepButtons.findIndex((b) => s.contains(b, x, y));
			if (i >= 0) { R.noteOf(R.active).prep = i; this.scribble(); this.refresh(); }
			this.prepPopup.on = false;
			return true;
		}
		const tab = this.node(this.f.tabsParent).on && this.tabs.find((t) => t.s.contains(t.s.root, x, y));
		if (tab) {
			if (tab.c !== R.active) {
				R.active = tab.c;
				this.sound(this.A.manifest.values.minigames.DetectiveMinigameTab?.f?.ClickSound);
				this.refresh();
			}
			return true;
		}
		const [prep, loc, type] = this.pencils;
		if (prep && s.visible(prep) && s.contains(prep, x, y)) { this.prepPopup.on = true; return true; }
		if (type && s.visible(type) && s.contains(type, x, y)) { this.typePopup.on = true; return true; }
		if (loc && s.visible(loc) && s.contains(loc, x, y)) { this.pickRoom(); return true; }
		return super.down(x, y);
	}

	// The location: a room picked off the ship's map, the notes dimmed behind.
	pickRoom() {
		const pick = this.app.pickRoom;
		if (!pick) return;
		this.picking = true;
		this.mapFade.on = true;
		pick((room) => {
			this.picking = false;
			this.mapFade.on = false;
			if (room == null || this.state === "closed") return;
			this.R.noteOf(this.R.active).room = room;
			this.scribble();
			this.refresh();
		});
	}

	onKey(code) {
		if (code === "Escape" && (this.prepPopup.on || this.typePopup.on)) { this.prepPopup.on = this.typePopup.on = false; return true; }
		return super.onKey(code);
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.tabs) return;
		const tabs = this.node(this.f.tabsParent);
		if (tabs.on && tabs.world) for (const t of this.tabs) t.s.draw({ m: mul(tabs.world, [1, 0, 0, 1, t.x, 0]), z: tabs.wz - (t.c === this.R.active ? 0.5 : 0) });
		const parent = this.node(this.f.impostorTypeParent);
		if (this.typePopup.on && parent.world) for (const t of this.types) t.s.draw({ m: mul(parent.world, [1, 0, 0, 1, t.x, 0]), z: parent.wz - 1 });
	}
}
registerMinigame("DetectiveNotesMinigame", DetectiveNotesMinigame);
