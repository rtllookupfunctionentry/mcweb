// Your role in the round, as this page sees it (the host's rules are
// rolerules.js): its ability buttons (AbilityButton, SecondaryAbilityButton),
// what each does when pressed, and everything the roles show: shields,
// shapeshifting, vanishing, the Noisemaker's alert, the Tracker's mark on the
// map, the Viper's acid, an Influencer's images.
import { roleOf, roundCooldown, IMPOSTORS, INTERROGATE_AFTER_MEETING } from "./roles.js";
import { SPIRIT_PICKS } from "./rolerules.js";
import { openMinigame } from "./minigame.js";
import { frameAt } from "./world.js";
import { rgba } from "./gfx.js";
import { pack } from "./text.js";
import { COLORS } from "./players.js";
import { roomName } from "./tasks.js";

const WHITE = [1, 1, 1, 1];
const DISABLED = [1, 1, 1, 0.3]; // Palette.DisabledClear
const CREW_BLUE = "#8CFFFFFF", IMPOSTOR_RED = "#FF1919FF"; // Palette.CrewmateBlue / ImpostorRed
const S = { unshift: 1516, untrack: 1687, appear: 1677, acid: 4042, judgeReady: 4098, judgeTasks: 4099, near: 4009, cancel: 4126, send: 4127, refresh: 4128 };
// Phantom: the smoke gathers this long before the poof (about 2 s in all).
const VANISH_CHARGE = 1.3;
// A vanished Phantom to other impostors and ghosts (and themself).
const VANISH_ALPHA = 0.4;
// The Noisemaker arrow: how far out from its pivot the arrow is (NoisemakerArrow).
const ARROW_OUT = 0.825;
// The Influencer's images flash on the target's screen this long, fading
// in and out.
const SPIRIT_SHOW = 4, SPIRIT_FADE_IN = 0.2, SPIRIT_FADE_OUT = 0.5;
const SPIRIT_OFFER = 6; // images on the wheel
const CAMERA = [0.5, 0.06, 0.34]; // the Influencer's camera: scale, x, y on them
const SPIRIT_PANEL_Z = -10, SPIRIT_MSG_Z = -60; // the message goes over a task's screen
const now = () => performance.now() / 1000;
const colorsOf = (c) => { const [, body, back] = COLORS[c] || COLORS[0]; return { body: rgba(body), back: rgba(back) }; };

export class RoleState {
	constructor(match) {
		this.m = match;
		this.A = match.A;
		this.V = match.V;
		this.key = "Crewmate";
		this.ghost = null; // a ghost role (Guardian Angel, Influencer)
		this.readyAt = 0; // seconds (now()) the ability can be used again
		this.target = null; // the player the ability would be used on
		this.shields = new Map(); // protected id -> { by, until }
		this.shifts = new Map(); // id -> { as, t0, from } (as: who they look like; from: before)
		this.vanished = new Map(); // id -> { on, t0, x, y }
		this.fx = []; // effects playing on the ship: { e (roleEffects), x, y, t0, follow, colors, until }
		this.evidence = []; // a Shapeshifter's left skins: { x, y, colors }
		this.alerts = []; // Noisemaker: { v, x, y, until }
		this.tracking = null; // { v, until, x, y, next }
		this.battery = 0; // Scientist: seconds of vitals
		this.cases = []; // Detective: victims' ids
		this.suspects = new Map(); // case -> [{ v, as, x, y }]
		this.notes = new Map(); // case -> { room, near, type }
		this.active = null; // the case Interrogate adds to
		this.judged = false;
		this.spirit = null; // { imgs, t0 }: an Influencer's message on screen
		this.panel = null; // { v, imgs, sel }: the Influencer picking images for v
		this.flash = null; // { t0, left }: the Influencer's camera going off
		this.roundAlive = new Set();
	}

	get s() { return this.m.s; }
	get me() { return this.m.session.me; }
	get dead() { return this.m.meDead; }
	get comms() { return !!this.m.sab.comms; }
	get role() { return roleOf(this.V, this.key); }

	// The role whose ability you have now: a ghost role once dead; the
	// Scientist keeps their vitals as a ghost; nobody else keeps theirs.
	get current() {
		if (!this.dead) return this.key;
		if (this.ghost) return this.ghost;
		return this.key === "Scientist" ? this.key : null;
	}

	// ---- from the host ----
	set(key) {
		this.key = key || (this.m.imp ? "Impostor" : "Crewmate");
		this.battery = this.s.ScientistBatteryCharge;
	}

	// The round starting: cooldowns from the top, and who a Shapeshifter can be.
	round(first) {
		const t = now();
		this.readyAt = t + roundCooldown(this.s, this.current, first);
		this.askAt = t + (first ? 0 : INTERROGATE_AFTER_MEETING);
		this.roundAlive = new Set([...this.m.players.keys()].filter((id) => !this.m.dead.has(id)));
	}

	message(m) {
		const t = now(), me = this.me;
		if (m.t === "cool") this.readyAt = t + m.left;
		else if (m.t === "ghostRole") {
			this.ghost = m.role;
			this.readyAt = t + (m.cool || 0);
		} else if (m.t === "shield") {
			if (m.on) {
				this.shields.set(m.v, { by: m.by, until: t + m.left });
				if (m.by === me) this.sound(this.roleOf(m.by)?.use);
			} else this.shields.delete(m.v);
		} else if (m.t === "blocked") {
			// The shield breaking: the impostor who tried and the ghosts see it.
			this.shields.delete(m.v);
			const p = this.posOf(m.v);
			if (p && (m.k === me || this.dead)) this.play("protect", p.x, p.y, { follow: m.v });
			if (m.k === me) this.m.killAt = performance.now() + m.cool * 1000;
		} else if (m.t === "noise") {
			// Everyone alive on the crew, the ghosts, and the impostors if the host says so.
			if (this.m.imp && !this.dead && !this.s.NoisemakerImpostorAlert) return true;
			if (m.v === me) return true;
			this.alerts.push({ v: m.v, x: m.x, y: m.y, t0: t, until: t + m.left });
			this.sound(roleOf(this.V, "Noisemaker")?.f?.deathSound);
		} else if (m.t === "tracking") {
			const role = this.role;
			if (m.v != null) {
				this.tracking = { v: m.v, until: t + m.left, next: 0 };
				this.sound(role?.use);
			} else if (this.tracking) {
				this.tracking = null;
				this.sound(role?.f?.cancelSound);
			}
		} else if (m.t === "shift") this.shifted(m);
		else if (m.t === "vanish") this.vanish(m);
		else if (m.t === "spirit") {
			this.spirit = { imgs: m.imgs || [], t0: t };
			this.sound(this.V.spirit?.popup);
		}
		else if (m.t === "cases") {
			this.cases = m.c || [];
			if (this.active == null || !this.cases.includes(this.active)) this.active = this.cases.at(-1) ?? null;
		} else if (m.t === "suspect") {
			const list = this.suspects.get(m.c) || [];
			list.push({ v: m.v, as: m.as, x: m.x, y: m.y });
			this.suspects.set(m.c, list);
			this.sound(this.role?.f?.interrogateSFX);
		} else if (m.t === "overrule") this.overruleLate = !!m.late;
		else if (m.t === "dissolve") this.m.bodies.delete(m.v);
		else return false;
		return true;
	}

	roleOf(id) { return id === this.me ? roleOf(this.V, this.current) : null; }

	// Someone shapeshifting (as: who into; null: back to themself). The
	// cocoon forms in their own colour; the new look shows when it pops.
	shifted(m) {
		const t = now(), was = this.shifts.get(m.id);
		const fx = this.V.roleEffects?.shapeshift, len = (fx && this.A.manifest.anims[fx.anim]?.length) || 0;
		const quiet = m.quiet;
		this.shifts.set(m.id, { as: m.as, from: was?.as ?? null, t0: quiet ? t - len : t, len });
		if (!quiet) {
			this.play("shapeshift", m.x, m.y, { follow: m.id, colors: colorsOf(this.m.colorOf(m.id)) });
			this.sound(fx?.sound, { at: [m.x, m.y] });
			// Shapeshifting evidence: where it happened, till the meeting.
			if (this.s.ShapeshifterLeaveSkin) this.evidence.push({ x: m.x, y: m.y, colors: colorsOf(this.m.colorOf(m.id)) });
		}
		if (m.id === this.me && m.as == null) this.readyAt = t + this.s.ShapeshifterCooldown;
	}

	// A Phantom vanishing (smoke where it starts, then the poof) or
	// appearing (smoke that goes with them).
	vanish(m) {
		const t = now(), colors = colorsOf(this.m.colorOf(m.id)), role = roleOf(this.V, "Phantom");
		if (m.on) {
			this.vanished.set(m.id, { on: true, t0: t, x: m.x, y: m.y });
			this.play("vanish_Charge", m.x, m.y, { colors, until: t + VANISH_CHARGE });
			this.play("vanish_Poof", m.x, m.y, { colors, at: t + VANISH_CHARGE });
			this.sound(role?.use, { at: [m.x, m.y] });
		} else {
			this.vanished.delete(m.id);
			const p = this.posOf(m.id);
			if (p) this.play("appear_Poof", p.x, p.y, { follow: m.id, colors });
			this.sound(role?.f?.appearSound, p ? { at: [p.x, p.y] } : undefined);
		}
	}

	// A meeting: shields, disguises, invisibility, alerts and the skins left
	// behind all end.
	meeting() {
		this.shields.clear();
		this.shifts.clear();
		this.vanished.clear();
		this.fx = [];
		this.evidence = [];
		this.alerts = [];
		this.tracking = null;
		this.spirit = null;
		this.panel = null;
		this.flash = null;
		this.overruleLate = false;
		// A disguised suspect's entry shows who it really was from now on.
		for (const list of this.suspects.values()) for (const e of list) e.as = e.v;
	}

	sound(ref, o) {
		const k = typeof ref === "string" ? ref : ref?.sound;
		if (k) this.m.sound?.(k, o);
	}

	posOf(id) {
		if (id === this.me) return this.m.me;
		const p = this.m.others.get(id);
		return p?.snaps.length ? p : null;
	}

	// An effect (roleEffects) on the ship at x, y, or going with a player.
	play(key, x, y, { follow = null, colors = null, until = null, at = null } = {}) {
		const e = this.V.roleEffects?.[key];
		if (!e) return;
		const t0 = at ?? now(), anim = this.A.manifest.anims[e.anim];
		this.fx.push({ e, x, y, t0, follow, colors, until: until ?? (anim && !anim.loop ? t0 + anim.length : t0 + 1) });
	}

	// ---- how players look ----
	// Who a player looks like right now (a finished shapeshift), or null.
	looksLike(id) {
		const sh = this.shifts.get(id);
		if (!sh) return null;
		const done = now() - sh.t0 >= sh.len, as = done ? sh.as : sh.from;
		if (as == null) return null;
		const p = this.m.players.get(as);
		return p ? { name: p.name, color: p.color, look: p.look } : null;
	}

	// How see-through a player is to you (0: not drawn): a vanished Phantom
	// is gone to the living crew, faint to impostors, ghosts and itself.
	alphaOf(id) {
		const v = this.vanished.get(id);
		if (!v || now() - v.t0 < VANISH_CHARGE) return 1;
		return this.m.imp || this.dead || id === this.me ? VANISH_ALPHA : 0;
	}

	// While your cocoon forms you stand still; an Influencer picking images
	// goes with their target.
	get frozen() {
		if (this.panel) return true;
		const sh = this.shifts.get(this.me);
		return !!sh && now() - sh.t0 < sh.len;
	}

	// ---- each frame ----
	step(dt) {
		const t = now();
		this.fx = this.fx.filter((f) => t < f.until);
		this.alerts = this.comms ? [] : this.alerts.filter((a) => t < a.until);
		for (const [v, sh] of this.shields) if (t >= sh.until) this.shields.delete(v);
		if (this.spirit && t - this.spirit.t0 > SPIRIT_SHOW) this.spirit = null;
		if (this.flash && t - this.flash.t0 > this.flash.len) this.flash = null;
		// Haunting the Influencer's target till the images go (or they can't).
		const p = this.panel;
		if (p) {
			const o = this.m.others.get(p.v);
			if (!o?.snaps.length || this.m.dead.has(p.v) || this.current !== "SpiritGuide" || this.m.phase !== "play") this.closeSpirit();
			else { this.m.me.x = o.x; this.m.me.y = o.y; this.m.me.flip = o.flip; }
		}
		// Scientist: the battery runs down while vitals are open; empty, the
		// cooldown starts (and with every task done it refills after it).
		if (this.current === "Scientist") {
			const open = this.m.mg?.key === "VitalsMinigame" && this.m.mg.busy;
			if (open && this.battery > 0) {
				this.battery = Math.max(0, this.battery - dt);
				if (this.battery === 0) { this.readyAt = t + this.s.ScientistCooldown; this.m.mg.close(); }
			} else if (this.battery === 0 && t >= this.readyAt && this.m.tasks.every((k) => k.done)) this.battery = this.s.ScientistBatteryCharge;
		}
		// Tracker: the mark moves on the map every Tracking Delay.
		const tr = this.tracking;
		if (tr) {
			const p = this.posOf(tr.v);
			if (p && t >= tr.next) { tr.x = p.x; tr.y = p.y + this.m.feet; tr.next = t + this.s.TrackerDelay; }
			if (t >= tr.until) this.tracking = null;
		}
	}

	// A task done: the Scientist's battery charges (one Battery Duration more).
	taskDone() {
		if (this.key === "Scientist") this.battery += this.s.ScientistBatteryCharge;
	}

	// The map opened: the Tracker's mark catches up at once.
	mapOpened() { if (this.tracking) this.tracking.next = 0; }

	// Who the ability would be used on: the nearest living player in reach
	// (the kill distance; Interrogate only touching), crewmates first for a
	// Guardian Angel. Walls stop all but the ghosts' abilities.
	findTarget(walls, reach) {
		this.target = null;
		const k = this.current, me = this.m.me, feet = this.m.feet;
		const touch = 0.8;
		const on = k === "GuardianAngel" || k === "SpiritGuide" ? "ghost" : k === "Tracker" ? "track" : k === "Detective" ? "touch" : null;
		if (!on || this.m.phase !== "play") return;
		let best = on === "touch" ? touch : reach, bestImp = Infinity;
		for (const p of this.m.others.values()) {
			if (!p.snaps.length || this.m.dead.has(p.id) || p.vent != null) continue;
			const d = Math.hypot(p.x - me.x, p.y - me.y);
			if (d > (on === "touch" ? touch : reach)) continue;
			if (on !== "ghost" && !walls.clear(me.x, me.y + feet, p.x, p.y + feet)) continue;
			// Guardian Angels go for crewmates over impostors.
			const imp = k === "GuardianAngel" && this.m.mates.has(p.id);
			if (imp ? d < bestImp && this.target == null : d < best) {
				if (imp) bestImp = d; else best = d;
				this.target = p.id;
			}
		}
	}

	// ---- the buttons ----
	// What each of your buttons is now: { sprite, text, mat, cool, uses, ok, comms, press }.
	buttons() {
		const k = this.current, r = k && roleOf(this.V, k), t = now(), out = {};
		if (!r?.ability || this.m.phase !== "play") return out;
		const cool = Math.max(0, this.readyAt - t), ready = cool <= 0;
		const a = { sprite: r.ability.s, text: r.ability.text, mat: r.ability.mat, cool: 0, uses: null, ok: false, comms: false, press: null };
		const m = this.m, me = m.me;
		if (k === "Engineer") {
			const inside = me.vent != null;
			Object.assign(a, { cool: inside ? Math.max(0, (this.ventUntil || 0) - t) : cool, ok: inside || (ready && m.vent != null && !this.comms), comms: this.comms && !inside, press: () => m.useVent() });
			if (inside && !this.ventUntil) a.cool = 0;
		} else if (k === "Scientist") {
			Object.assign(a, { cool: this.battery > 0 ? 0 : cool, uses: this.battery > 0 ? Math.ceil(this.battery) : null, ok: this.battery > 0 && !this.comms, comms: this.comms, press: () => this.openVitals() });
		} else if (k === "GuardianAngel") {
			Object.assign(a, { cool, ok: ready && this.target != null && !this.comms, comms: this.comms, press: () => this.ask("protect", { v: this.target }) });
		} else if (k === "Tracker") {
			const on = this.tracking != null;
			if (on) Object.assign(a, { text: S.untrack, ok: true, press: () => this.ask("untrack") });
			else Object.assign(a, { cool, ok: ready && this.target != null && !this.comms, comms: this.comms, press: () => this.ask("track", { v: this.target }) });
		} else if (k === "Shapeshifter") {
			const sh = this.shifts.get(this.me), on = sh && sh.as != null;
			if (on) Object.assign(a, { text: S.unshift, ok: !this.frozen && me.vent == null, press: () => this.ask("unshift") });
			else Object.assign(a, { cool, ok: ready && me.vent == null && !this.frozen, press: () => this.openShifter() });
		} else if (k === "Phantom") {
			const on = this.vanished.has(this.me);
			if (on) Object.assign(a, { sprite: r.ability.s2 || a.sprite, text: S.appear, ok: now() - this.vanished.get(this.me).t0 >= VANISH_CHARGE, press: () => this.ask("appear") });
			else Object.assign(a, { cool, ok: ready && me.vent == null && !this.comms, comms: this.comms, press: () => this.ask("vanish") });
		} else if (k === "Detective") {
			const has = this.cases.length > 0;
			Object.assign(a, { sprite: has ? r.ability.s2 || a.sprite : a.sprite, ok: has && !this.comms, comms: this.comms, press: () => this.openNotes() });
			const asked = this.suspects.get(this.active)?.length || 0, left = Math.max(0, this.s.DetectiveSuspectLimit - asked);
			const wait = Math.max(0, this.askAt - t);
			out.second = { sprite: r.ability2.s, text: r.ability2.text, mat: r.ability2.mat, cool: wait, uses: this.active != null ? left : null, ok: this.active != null && left > 0 && wait <= 0 && this.target != null && !this.comms, comms: this.comms, press: () => this.ask("interrogate", { v: this.target, c: this.active }) };
		} else if (k === "SpiritGuide") {
			const p = this.panel;
			if (!p) Object.assign(a, { cool, ok: ready && this.target != null && !this.comms, comms: this.comms, press: () => this.openSpirit() });
			else {
				// Picking: Send (Cancel till an image is picked) and Refresh.
				if (p.sel.length) Object.assign(a, { sprite: r.ability2?.s2 || a.sprite, text: S.send, cool, ok: ready && !this.comms, comms: this.comms, press: () => this.sendSpirit() });
				else Object.assign(a, { text: S.cancel, ok: true, press: () => this.closeSpirit() });
				out.second = { sprite: r.ability2?.s || a.sprite, text: S.refresh, mat: r.ability2?.mat || a.mat, cool, uses: null, ok: ready && !this.comms, comms: this.comms, press: () => this.refreshSpirit() };
			}
		} else return out;
		out.first = a;
		return out;
	}

	ask(k, o = {}) { this.m.session.ask({ t: "ability", k, ...o }); }

	// F: your ability; Q: the second (the Detective's Interrogate, the
	// Influencer's Refresh); Escape: the Influencer stops picking.
	onKey(code) {
		if (this.m.phase !== "play") return false;
		if (code === "Escape" && this.panel) { this.closeSpirit(); return true; }
		const b = this.buttons();
		const which = code === "KeyF" ? b.first : code === "KeyQ" ? b.second : null;
		if (!which) return false;
		if (which.ok) which.press();
		return true;
	}

	// ---- the role's screens ----
	async openScreen(key, extra) {
		const m = this.m;
		if (m.mg || m.opening || !m.canMove) return;
		m.opening = true;
		m.map.close();
		const dead = m.meDead;
		try {
			const g = await openMinigame({ ...m.mgApp, roles: this, ...extra }, key, null, 0);
			if (g && m.phase === "play" && m.meDead === dead) m.mg = g;
			else g?.forceClose();
		} finally {
			m.opening = false;
		}
	}

	openVitals() { return this.openScreen(this.role?.f?.VitalsPrefab?.screen || "VitalsMinigame"); }
	openShifter() { return this.openScreen(this.role?.f?.ShapeshifterMenu?.screen || "ShapeshifterMinigame"); }
	openNotes() { return this.openScreen(this.role?.f?.notesPrefab?.screen || "DetectiveMinigame"); }

	// ---- the Influencer's message ----
	// Six of the images on a wheel (SpiritGuidePanel); up to three picked go
	// to the target, who sees them flash on their screen.
	get spiritRole() { return roleOf(this.V, "SpiritGuide"); }

	deal() {
		const n = this.V.spirit?.imgs?.length || 0, all = Array.from({ length: n }, (_, i) => i);
		for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
		return all.slice(0, SPIRIT_OFFER);
	}

	openSpirit() {
		if (!this.V.spirit || this.target == null || this.panel || this.m.mg) return;
		this.m.map.close();
		this.panel = { v: this.target, imgs: this.deal(), sel: [] };
		this.m.me.hop++;
		this.sound(this.spiritRole?.f?.openMessageSFX);
	}

	closeSpirit() {
		if (!this.panel) return;
		this.panel = null;
		this.sound(this.spiritRole?.f?.closeMessageSFX);
	}

	sendSpirit() {
		const p = this.panel;
		if (!p?.sel.length) return;
		this.ask("message", { v: p.v, imgs: p.sel.map((i) => p.imgs[i]) });
		const f = this.spiritRole?.f, anim = this.A.manifest.anims[f?.cameraFlashAnim?.anim];
		this.flash = { t0: now(), len: anim?.length || 1 };
		this.sound(f?.wooshSFX);
		this.closeSpirit();
	}

	// Six new images; the host makes Send wait half the cooldown.
	refreshSpirit() {
		const p = this.panel;
		if (!p) return;
		p.imgs = this.deal();
		p.sel = [];
		this.ask("refresh");
		this.sound(this.spiritRole?.f?.refreshAudio);
	}

	// Where each image is on the HUD (the canvas's pixels, matched on width).
	spiritAt(px, py, size) {
		const sp = this.V.spirit, k = (2 * (this.hudHalfW || 3)) / (sp.canvas?.[0] || 1920);
		return { x: px * k, y: py * k, half: (size * k) / 2 };
	}

	// A click on the wheel picks or unpicks an image (three at most).
	panelClick(x, y) {
		const p = this.panel, sp = this.V.spirit;
		if (!p || !sp) return false;
		const i = sp.wheel.findIndex(([px, py], j) => {
			const b = this.spiritAt(px, py, sp.size);
			return j < p.imgs.length && Math.abs(x - b.x) <= b.half && Math.abs(y - b.y) <= b.half;
		});
		if (i < 0) return false;
		const at = p.sel.indexOf(i);
		if (at >= 0) { p.sel.splice(at, 1); this.sound(sp.deselect); }
		else if (p.sel.length < SPIRIT_PICKS) { p.sel.push(i); this.sound(sp.select); }
		else this.sound(sp.deselect);
		return true;
	}

	// The vitals screen's players: OK, dead (killed since the last meeting,
	// the body still out) or D/C (ejected, dead before that, or gone).
	vitals() {
		const m = this.m;
		return [...m.players.values()].map((p) => {
			const gone = p.id !== this.me && !m.others.has(p.id);
			const state = gone ? "dc" : !m.dead.has(p.id) ? "ok" : m.bodies.has(p.id) ? "dead" : "dc";
			return { id: p.id, name: p.name, color: p.color, look: p.look, state };
		});
	}

	// The Shapeshifter's choices: who was alive as the round began (bodies
	// still lying about too), not yourself.
	shiftChoices() {
		const m = this.m;
		return [...m.players.values()].filter((p) => p.id !== this.me && this.roundAlive.has(p.id) && m.others.has(p.id) && (!m.dead.has(p.id) || m.bodies.has(p.id)))
			.map((p) => ({ id: p.id, name: p.name, color: p.color, look: p.look, dead: m.dead.has(p.id) }));
	}

	// ---- the Detective's notes ----
	// Where a spot is, as the notes say it: its room, or "Near" the room of
	// the hallway zone it's in (DetectiveLocation), or of the closest zone.
	zoneText(x, y) {
		const room = this.m.roomAt(x, y);
		if (room != null) return this.A.str(roomName(room));
		const zones = this.V.detectiveZones || [];
		let best = null, bestD = Infinity;
		for (const [r, x0, y0, x1, y1] of zones) {
			const d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
			if (d < bestD) { bestD = d; best = r; }
		}
		return best != null ? this.A.str(S.near, this.A.str(roomName(best))) : "";
	}

	// A player as the notes show them ({ name, color, look, dead }).
	who(id) {
		const p = this.m.players.get(id);
		return p ? { name: p.name, color: p.color, look: p.look, dead: this.m.dead.has(id) } : null;
	}

	// The case's notes ({ prep (0 in, 1 by, 2 maybe), room, type (a role key) }).
	noteOf(c) {
		if (!this.notes.has(c)) this.notes.set(c, { prep: null, room: null, type: null });
		return this.notes.get(c);
	}

	// ---- the task list's top line (once dead, a ghost role's only) ----
	taskLine() {
		const r = this.dead ? this.current && roleOf(this.V, this.current) : this.role;
		if (!r || r.key === "Crewmate" || r.key === "Impostor") return null;
		const c = r.team === IMPOSTORS ? IMPOSTOR_RED : CREW_BLUE;
		return `<color=${c}>${this.A.str(r.name)}: ${this.A.str(r.blurbMed).replace(/\n/g, " ")}</color>`;
	}

	// The Judge's line in a meeting (JudgeUses_TMP): unlocked, or how many
	// more tasks.
	judgeLine() {
		if (this.key !== "Judge" || this.dead || this.judged) return null;
		const total = this.m.tasks.length, done = this.m.tasks.filter((t) => t.done).length;
		const need = Math.ceil((total * this.s.JudgeTaskRequirement) / 100) - done;
		return need <= 0 ? this.A.str(S.judgeReady) : this.A.str(S.judgeTasks, need);
	}

	get canOverrule() { return this.key === "Judge" && !this.dead && !this.judged && !this.m.meetingComms && this.judgeLine() === this.A.str(S.judgeReady); }

	// ---- drawing ----
	// On the ship: shields, cocoons and smoke, the skins left behind.
	drawWorld(gfx, seen) {
		const A = this.A, t = now(), feet = this.m.feet, me = this.me;
		const draw = (e, x, y, at, colors, tint) => {
			const anim = A.manifest.anims[e.anim], s = A.sprite(anim ? frameAt(anim, at) : e.s);
			if (!s) return;
			const z = (y + feet) / 1000 + (e.z || 0) * 0.001 - 0.001;
			gfx.sprite(s, { m: [e.m[0], e.m[1], e.m[2], e.m[3], x + e.m[4], y + e.m[5]], z, seen, ...(colors || {}), tint });
		};
		for (const ev of this.evidence) {
			const s = A.sprite("Shapeshift0035"), off = this.V.roles && roleOf(this.V, "Shapeshifter")?.f?.EvidenceOffset;
			if (s) gfx.sprite(s, { m: [0.5, 0, 0, 0.5, ev.x + (off?.x || 0), ev.y + (off?.y || 0) - feet], z: (ev.y) / 1000 + 0.0003, seen, ...ev.colors });
		}
		// Shields: the Guardian Angel who cast it, ghosts, and impostors if
		// the host lets them.
		const loop = this.V.roleEffects?.protectLoop;
		if (loop) for (const [v, sh] of this.shields) {
			if (!(sh.by === me || this.dead || (this.m.imp && this.s.GuardianAngelImpostorSeeProtect))) continue;
			const p = this.posOf(v);
			if (p && this.alphaOf(v) > 0) draw(loop, p.x, p.y, t, colorsOf(this.m.colorOf(sh.by)));
		}
		if ((this.panel || this.flash) && this.current === "SpiritGuide") {
			const f = this.spiritRole?.f, me = this.m.me, left = !!me.flip;
			const name = this.flash ? (left ? f?.cameraFlashLeftAnim : f?.cameraFlashAnim)?.anim : (left ? f?.cameraIdleLeftAnim : f?.cameraIdleAnim)?.anim;
			const anim = A.manifest.anims[name], s = anim && A.sprite(frameAt(anim, this.flash ? t - this.flash.t0 : 0));
			if (s) gfx.sprite(s, { m: [CAMERA[0], 0, 0, CAMERA[0], me.x + (left ? -CAMERA[1] : CAMERA[1]), me.y + CAMERA[2]], z: (me.y + feet) / 1000 - 0.002, seen });
		}
		for (const f of this.fx) {
			if (t < f.t0) continue;
			const p = f.follow != null ? this.posOf(f.follow) : null;
			draw(f.e, p ? p.x : f.x, p ? p.y : f.y - feet, t - f.t0, f.colors);
		}
	}

	// On the HUD: the Noisemaker's arrows (or the body's icon when it's on
	// screen), the Influencer's wheel and the images they sent you.
	drawHud(gfx, cam) {
		if (this.alerts.length && this.m.phase === "play") this.drawAlerts(gfx, cam);
		const sp = this.V.spirit;
		this.hudHalfW = gfx.hudView.halfW; // (clicks on the wheel use it too)
		if (!sp) return;
		const img = (i, px, py, size, deg, alpha, z) => {
			const s = this.A.sprite(sp.imgs[i]);
			if (!s) return;
			const b = this.spiritAt(px, py, size), sc = (2 * b.half) / Math.max(s.w, s.h), r = ((deg || 0) * Math.PI) / 180;
			const c = Math.cos(r) * sc, n = Math.sin(r) * sc;
			gfx.sprite(s, { hud: true, m: [c, n, -n, c, b.x, b.y], z, tint: pack([1, 1, 1, alpha]) });
		};
		const p = this.panel;
		if (p) p.imgs.forEach((i, j) => { const w = sp.wheel[j]; if (w) img(i, w[0], w[1], sp.size, 0, p.sel.includes(j) ? sp.on : sp.off, SPIRIT_PANEL_Z); });
		const m = this.spirit;
		if (m) {
			const at = now() - m.t0, fade = Math.min(1, at / SPIRIT_FADE_IN, (SPIRIT_SHOW - at) / SPIRIT_FADE_OUT);
			if (fade > 0) m.imgs.forEach((i, j) => { const w = sp.msg[j]; if (w) img(i, w[0], w[1], sp.msgSize, w[2], sp.msgAlpha * fade, SPIRIT_MSG_Z); });
		}
	}

	drawAlerts(gfx, cam) {
		const A = this.A, v = gfx.view, h = gfx.hudView, k = h.halfH / v.halfH, t = now();
		const f = this.V.minigames?.NoisemakerArrow?.f || {}, perc = f.perc ?? 0.925, max = f.MaxScale ?? 0.6;
		const frame = (a, at, fallback) => A.sprite((A.manifest.anims[a] && frameAt(A.manifest.anims[a], at)) || fallback);
		for (const a of this.alerts) {
			const at = t - a.t0, dx = a.x - cam.x, dy = a.y - cam.y;
			const vx = dx / v.halfW, vy = dy / v.halfH, inside = Math.abs(vx) <= perc && Math.abs(vy) <= perc;
			if (inside) {
				// The body's icon with sound waves, where the body is.
				const body = frame("NoisemakerBody", at, "noisemaker_vfx_bodyIcon0001");
				if (body) gfx.sprite(body, { hud: true, m: [max * k, 0, 0, max * k, dx * k, dy * k], z: 9 });
				continue;
			}
			// An arrow at the screen's edge pointing at it.
			// (the pivot pulled in by the arrow's reach, so the arrow sits on the edge)
			const rot = Math.atan2(dy, dx), cos = Math.cos(rot) * max * k, sin = Math.sin(rot) * max * k;
			const c = Math.max(Math.abs(vx), Math.abs(vy)) / perc, px = (dx / c) * k - cos * ARROW_OUT, py = (dy / c) * k - sin * ARROW_OUT;
			const arrow = frame("NoisemakerArrow", at, "noisemaker_vfx_arrow0001"), waves = frame("NoisemakerSoundwaves", at, "noisemaker_vfx_soundwaves0001");
			// Pivot/Arrow and Pivot/Soundwaves: turned a quarter, out along the pointing line.
			const part = (s, along) => s && gfx.sprite(s, { hud: true, m: [-sin, cos, -cos, -sin, px + cos * along, py + sin * along], z: 9 });
			part(arrow, ARROW_OUT);
			part(waves, -1.1);
		}
	}
}
