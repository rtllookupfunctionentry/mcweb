// The roles' rules, run beside the game's (rules.js) on the host's page: who
// gets which role, the ghost roles dealt on dying, and every role's ability,
// checked here and told to whoever should know.
//
// To the host: ability {k, v (a player), c (a case), imgs}, k one of protect,
// track, untrack, shift, unshift, vanish, appear, message, refresh,
// interrogate, overrule. (The Engineer's vents are rules.js's vent.)
// From the host: ghostRole {role}, cool {left} (your ability's cooldown
// starting over), shield {v, on, left} (a Guardian Angel's), blocked {k, v}
// (a kill a shield stopped), noise {v, x, y, left} (a Noisemaker killed),
// tracking {v, left}, shift {id, as, left, x, y, quiet}, vanish {id, on,
// left, x, y}, spirit {imgs} (an Influencer's message), cases {c: [victim
// ids]}, suspect {c, v, as, x, y}, overrule {late} (another Judge was
// first), dissolve {v} (a Viper's victim gone).
import { roundCooldown, selectRoles, ghostRolesOf, quotaOf, INTERROGATE_AFTER_MEETING } from "./roles.js";

// Interrogate: close enough to touch (DetectiveRole's distance isn't in the
// export; a little under the short kill distance).
const TOUCH = 0.8;
// The Influencer's message: images out of the role's 56, up to 3 at once.
export const SPIRIT_IMAGES = 56, SPIRIT_PICKS = 3;

export class RoleRules {
	constructor(host) {
		this.h = host;
		this.overrules = []; // this meeting's: [{ by, v }], first one counts
		this.snaps = new Map(); // victim id -> where everyone alive was at the kill: id -> { x, y, as }
		this.roundAlive = new Set(); // alive as the round began (who a Shapeshifter can be)
		this.dissolving = new Map(); // a Viper's victim -> when the body is gone (ms)
	}

	get s() { return this.h.s; }
	get now() { return this.h.io.now(); }
	get comms() { return this.h.sab.k === "comms"; }

	// Everyone's role, before the intro: each player's to them in their role
	// message (rules.js).
	assign() {
		const players = [...this.h.players.values()];
		const roles = selectRoles(this.h.values, this.s, players.map((p) => [p.id, p.imp]));
		// Tests can pick roles (amongusTest.roles: { id: key } on the host's page).
		const forced = globalThis.amongusTest?.roles || {};
		for (const p of players) Object.assign(p, { role: forced[p.id] || roles.get(p.id) || (p.imp ? "Impostor" : "Crewmate"), ghost: null, ready: 0, judged: false, cases: [], asked: new Map() });
	}

	// The round starting (after the intro, or a meeting): every ability's
	// cooldown from the top.
	round(now, first) {
		this.roundAlive = new Set(this.h.living.map((p) => p.id));
		this.overrules = [];
		for (const p of this.h.players.values()) {
			p.ready = now + roundCooldown(this.s, p.ghost || p.role, first) * 1000;
			if (p.role === "Detective") p.askAt = now + (first ? 0 : INTERROGATE_AFTER_MEETING * 1000);
		}
	}

	cool(p, secs) {
		p.ready = this.now + secs * 1000;
		this.h.io.send(p.id, { t: "cool", left: secs });
	}

	ready(p) { return this.now >= p.ready - 250; }

	from(p, m) {
		const k = m.t === "ability" ? m.k : null;
		if (k === "overrule") return this.overrule(p, m.v);
		if (this.h.phase !== "play" || !k) return;
		if (k === "protect") this.protect(p, m.v);
		else if (k === "track") this.track(p, m.v);
		else if (k === "untrack") this.untrack(p, true);
		else if (k === "shift") this.shift(p, m.v);
		else if (k === "unshift") this.unshift(p, false);
		else if (k === "vanish") this.vanish(p);
		else if (k === "appear") this.appear(p, false);
		else if (k === "message") this.message(p, m.v, m.imgs);
		else if (k === "refresh") this.refresh(p);
		else if (k === "interrogate") this.interrogate(p, m.v, m.c);
	}

	// A living player in reach of p, by the kill distance (walls don't matter).
	target(p, v, reach = this.h.killReach) {
		const t = this.h.players.get(v);
		if (!t || t === p || t.dead || t.gone || !this.h.near(p.id, v, reach)) return null;
		return t;
	}

	// ---- Guardian Angel: a shield on a living player ----
	protect(p, v) {
		const t = this.target(p, v);
		if (!p.dead || p.ghost !== "GuardianAngel" || this.comms || !this.ready(p) || !t) return;
		const left = this.s.GuardianAngelDuration;
		t.shield = { until: this.now + left * 1000, by: p.id };
		this.cool(p, this.s.GuardianAngelCooldown);
		this.h.io.broadcast({ t: "shield", v, on: true, by: p.id, left });
	}

	unshield(t) {
		if (!t.shield) return;
		t.shield = null;
		this.h.io.broadcast({ t: "shield", v: t.id, on: false });
	}

	// ---- Tracker ----
	track(p, v) {
		if (p.dead || p.role !== "Tracker" || p.tracking != null || this.comms || !this.ready(p) || !this.target(p, v)) return;
		const left = this.s.TrackerDuration;
		p.tracking = v;
		p.trackUntil = this.now + left * 1000;
		this.h.io.send(p.id, { t: "tracking", v, left });
	}

	untrack(p, cool) {
		if (p.tracking == null) return;
		p.tracking = null;
		this.h.io.send(p.id, { t: "tracking", v: null });
		if (cool) this.cool(p, this.s.TrackerCooldown);
	}

	// ---- Shapeshifter: anyone alive as the round began (or whose body
	// still lies about), not yourself ----
	canBe(p, v) {
		const t = this.h.players.get(v);
		return !!t && t !== p && !t.gone && this.roundAlive.has(v) && (!t.dead || this.h.bodies.has(v));
	}

	shift(p, v) {
		if (p.dead || p.role !== "Shapeshifter" || p.shiftAs != null || this.h.inVent.has(p.id) || !this.ready(p) || !this.canBe(p, v)) return;
		const left = this.s.ShapeshifterDuration, [x, y] = this.h.io.posOf(p.id) || [0, 0];
		p.shiftAs = v;
		p.shiftUntil = left > 0 ? this.now + left * 1000 : 0;
		this.h.io.broadcast({ t: "shift", id: p.id, as: v, left, x, y });
	}

	// Back to yourself (the button, or the time running out: then in a vent
	// it's quiet, no cocoon and no evidence); a meeting does it silently.
	unshift(p, timeUp, meeting = false) {
		if (p.shiftAs == null) return;
		const vent = this.h.inVent.has(p.id);
		if (!meeting && !timeUp && (p.dead || vent)) return;
		p.shiftAs = null;
		const [x, y] = this.h.io.posOf(p.id) || [0, 0];
		if (!meeting) this.h.io.broadcast({ t: "shift", id: p.id, as: null, x, y, quiet: vent });
		this.cool(p, this.s.ShapeshifterCooldown);
	}

	// ---- Phantom ----
	vanish(p) {
		if (p.dead || p.role !== "Phantom" || p.vanished || this.comms || this.h.inVent.has(p.id) || !this.ready(p)) return;
		const left = this.s.PhantomDuration, [x, y] = this.h.io.posOf(p.id) || [0, 0];
		p.vanished = true;
		p.vanishUntil = this.now + left * 1000;
		this.h.io.broadcast({ t: "vanish", id: p.id, on: true, left, x, y });
	}

	appear(p, timeUp, meeting = false) {
		if (!p.vanished || (!timeUp && !meeting && p.dead)) return;
		p.vanished = false;
		if (!meeting) this.h.io.broadcast({ t: "vanish", id: p.id, on: false });
		this.cool(p, this.s.PhantomCooldown);
	}

	// ---- Influencer: images to a living player ----
	message(p, v, imgs) {
		const t = this.target(p, v);
		if (!p.dead || p.ghost !== "SpiritGuide" || this.comms || !this.ready(p) || !t || !Array.isArray(imgs)) return;
		const pics = [...new Set(imgs.map((i) => i | 0))].filter((i) => i >= 0 && i < SPIRIT_IMAGES).slice(0, SPIRIT_PICKS);
		if (!pics.length) return;
		this.h.io.send(v, { t: "spirit", imgs: pics });
		this.cool(p, this.s.SpiritGuideCooldown);
	}

	// A new set of images: Send waits half the cooldown.
	refresh(p) {
		if (!p.dead || p.ghost !== "SpiritGuide" || this.comms || !this.ready(p)) return;
		this.cool(p, this.s.SpiritGuideCooldown / 2);
	}

	// ---- Detective: where a suspect was when a case's victim died ----
	interrogate(p, v, c) {
		const snap = this.snaps.get(c), asked = p.asked.get(c) || [];
		if (p.dead || p.role !== "Detective" || this.comms || this.now < (p.askAt || 0) - 250 || !p.cases.includes(c) || !snap) return;
		if (asked.length >= this.s.DetectiveSuspectLimit || asked.includes(v) || !this.target(p, v, TOUCH)) return;
		asked.push(v);
		p.asked.set(c, asked);
		// Where they were (not here: dead or gone already, or in no room at all).
		const at = snap.get(v), t = this.h.players.get(v);
		this.h.io.send(p.id, { t: "suspect", c, v, as: t.shiftAs ?? v, x: at?.x ?? null, y: at?.y ?? null });
	}

	// ---- Judge: in the voting, once a game, with enough of their tasks done ----
	judgeReady(p) {
		const need = Math.ceil((p.tasks.length * this.s.JudgeTaskRequirement) / 100);
		return p.done.size >= need;
	}

	overrule(p, v) {
		const h = this.h, t = h.players.get(v);
		if (h.phase !== "voting" || p.dead || p.role !== "Judge" || p.judged || p.vote !== undefined || this.commsMeeting || !this.judgeReady(p)) return;
		if (!t || t === p || t.dead || t.gone) return;
		this.overrules.push({ by: p.id, v });
		h.vote(p, v); // others see an ordinary vote
	}

	// The voting's end: the first Overrule decides (the target if they're an
	// impostor, else the Judge); later Judges keep theirs for another meeting.
	verdict() {
		const first = this.overrules[0];
		if (!first) return null;
		const judge = this.h.players.get(first.by), t = this.h.players.get(first.v);
		judge.judged = true;
		for (const o of this.overrules.slice(1)) this.h.io.send(o.by, { t: "overrule", late: true });
		return t && !t.gone && t.imp ? t.id : judge.id;
	}

	// ---- the game's moments ----
	// Can k kill victim at all (a vanished Phantom can't; nor anyone in a vent).
	mayKill(k, victim) { return !k.vanished && !this.h.inVent.has(victim.id); }

	// A kill about to land: a shield stops it (and the killer's cooldown is
	// halved). True if it was stopped.
	blocked(k, victim) {
		if (!victim.shield) return false;
		this.protectedSince = true;
		k.killAt = this.now + this.s.killCooldown * 500;
		this.h.io.broadcast({ t: "blocked", k: k.id, v: victim.id, cool: this.s.killCooldown / 2 });
		return true;
	}

	// Someone was killed: where everyone was (the Detective's cases), the
	// Noisemaker's alert, the Viper's acid, a ghost role maybe.
	killed(k, victim, x, y) {
		const snap = new Map();
		for (const p of this.h.living) {
			const pos = this.h.io.posOf(p.id);
			if (pos) snap.set(p.id, { x: pos[0], y: pos[1], as: p.shiftAs ?? p.id });
		}
		snap.set(victim.id, { x, y, as: victim.id });
		this.snaps.set(victim.id, snap);
		this.unshield(victim);
		if (victim.role === "Noisemaker" && !this.comms) this.h.io.broadcast({ t: "noise", v: victim.id, x, y, left: this.s.NoisemakerAlertDuration });
		if (k.role === "Viper") this.dissolving.set(victim.id, this.now + this.s.ViperDissolveTime * 1000);
		this.died(victim);
	}

	// A crewmate dying (killed or ejected) may get a ghost role, each rolled
	// at its chance while there are fewer than its # of Role.
	died(p) {
		this.untrack(p, false);
		if (p.imp || p.ghost) return;
		// Tests can pick ghost roles (amongusTest.ghosts: { id: key }).
		const forced = globalThis.amongusTest?.ghosts?.[p.id];
		for (const r of ghostRolesOf(this.h.values)) {
			const [n, chance] = quotaOf(this.s, r.key);
			const have = [...this.h.players.values()].filter((x) => x.ghost === r.key).length;
			if (forced ? forced !== r.key : have >= n || !(chance > 0) || Math.random() * 100 >= chance) continue;
			p.ghost = r.key;
			p.ready = this.now + roundCooldown(this.s, r.key, false) * 1000;
			this.h.io.send(p.id, { t: "ghostRole", role: r.key, cool: roundCooldown(this.s, r.key, false) });
			return;
		}
	}

	// Comms going down: Engineers out of the vents, Trackers lose their mark.
	commsDown() {
		for (const p of this.h.players.values()) {
			this.untrack(p, true);
			if (p.role === "Engineer" && this.h.inVent.has(p.id)) this.h.ventOut(p, true);
		}
	}

	tick(now) {
		if (this.h.phase !== "play") return;
		for (const p of this.h.players.values()) {
			if (p.shield && now >= p.shield.until) this.unshield(p);
			if (p.tracking != null && now >= p.trackUntil) this.untrack(p, true);
			if (p.shiftAs != null && p.shiftUntil && now >= p.shiftUntil) this.unshift(p, true);
			if (p.vanished && now >= p.vanishUntil) this.appear(p, true);
			if (p.ventUntil && now >= p.ventUntil && this.h.inVent.has(p.id)) this.h.ventOut(p, false);
		}
		for (const [v, at] of [...this.dissolving]) {
			if (now < at) continue;
			this.dissolving.delete(v);
			if (!this.h.bodies.delete(v)) continue;
			this.snaps.delete(v); // nothing left for a Detective to go on
			this.h.io.broadcast({ t: "dissolve", v });
		}
	}

	// A meeting called: shields, disguises, invisibility and tracking end,
	// each Detective gets a case for everyone dead since the last one (whose
	// body didn't dissolve). The meeting message says whether a Guardian Angel
	// protected someone.
	meeting(fresh) {
		this.commsMeeting = this.comms;
		this.dissolving.clear(); // the bodies go anyway
		for (const p of this.h.players.values()) {
			this.unshield(p);
			this.untrack(p, false);
			this.unshift(p, false, true);
			this.appear(p, false, true);
		}
		const cases = fresh.filter((v) => this.snaps.has(v));
		for (const p of this.h.players.values()) {
			if (p.role !== "Detective" || p.gone) continue;
			p.cases.push(...cases.filter((c) => !p.cases.includes(c)));
			if (cases.length) this.h.io.send(p.id, { t: "cases", c: p.cases });
		}
		const notice = !!this.protectedSince;
		this.protectedSince = false;
		return { protected: notice, comms: this.commsMeeting };
	}
}
