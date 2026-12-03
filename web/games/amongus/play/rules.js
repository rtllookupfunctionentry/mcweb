// The game's rules, run on the host's page: who the impostors are, kills,
// bodies and reports, the emergency button, meetings and votes, ejections
// and who wins. Everyone else asks the host and is told what happened.
//
// To the host: kill {v}, report {b}, emergency, vote {v (-1 skip)}, chat {text},
// task {i} (finished one of their tasks), vent {v, a: in|move|out}, cams {on}
// (watching Security's cameras), clean {v, on} (Clean Vent's screen open at vent v);
// sabotage and fix (sabrules.js); ability {k, ...} (rolerules.js).
// From the host: role {imp, mates, role, settings, tasks}, bar {done, total, crew}
// (all the crew's tasks), kill {k, v, x, y}, meeting {by,
// body, called, disc, vote, dead, fresh (died since the last meeting),
// overview (its seconds), protected (a Guardian Angel saved someone), comms
// (down as it began)}, phase {p, left}, voted {id, left}, results {votes,
// exiled, tie, judge}, exile {id, imp, left, judge}, resume {order}, over {crew, imps, why},
// chat {from, text, dead}, vent {id, v, a, boot} (boot: thrown out by a
// cleaner), cams {n} (how many living players watch the cameras), cleaning
// {v: [vent ids]} (the vents being cleaned), sab {...} (sabrules.js).

import { dealTasks } from "./tasks.js";
import { SabotageRules } from "./sabrules.js";
import { DeconRules, DoorLogRules } from "./doors.js";
import { ROLE_OPTIONS } from "./roles.js";
import { RoleRules } from "./rolerules.js";

// Lobby settings (GameOptions); the game's own ranges are noted.
// The ships a round can be on, by MapNames (the map picker's ids).
export const SHIP_KEYS = { 0: "skeld", 1: "mira", 2: "polus" };

export const DEFAULTS = {
	map: 0, // MapNames: 0 The Skeld, 1 MIRA HQ, 2 Polus
	impostors: 1, // 1-3
	killCooldown: 25, // 10-60 s, steps of 2.5
	killDistance: 1, // Short, Medium, Long
	meetings: 1, // emergency meetings each, 0-9
	meetingCooldown: 15, // 0-60 s
	discussion: 15, // 0-120 s
	voting: 120, // 15-300 s (0 = unlimited)
	confirmEjects: true,
	anonymousVotes: false,
	speed: 1, // 0.5-3
	crewVision: 1, // 0.25-5
	impostorVision: 1.5, // 0.25-5
	taskBar: 0, // Always, Meetings, Never
	commonTasks: 1, // 0-2
	longTasks: 1, // 0-3
	shortTasks: 2, // 0-5
	visualTasks: true,
	roles: {}, // each role's # and % chance (roles.js)
	...ROLE_OPTIONS,
};
// The game's name for each (ClassicModeSettingsList), as the settings screen lists them.
export const SETTING_KEYS = {
	GameNumImpostors: "impostors", GameKillCooldown: "killCooldown", GameImpostorLight: "impostorVision", GameKillDistance: "killDistance",
	GamePlayerSpeed: "speed", GameCrewLight: "crewVision",
	GameNumMeetings: "meetings", GameEmergencyCooldown: "meetingCooldown", GameDiscussTime: "discussion", GameVotingTime: "voting", GameAnonymousVotes: "anonymousVotes", GameConfirmImpostor: "confirmEjects",
	GameTaskBarMode: "taskBar", GameCommonTasks: "commonTasks", GameLongTasks: "longTasks", GameShortTasks: "shortTasks", GameVisualTasks: "visualTasks",
};
export const KILL_DISTANCES = [1, 1.8, 2.5];
export const FIRST_KILL_COOLDOWN = 10; // after the intro, whatever the setting
export const VENT_REACH = 0.75; // Vent.UsableDistance
// Seconds each part takes (the game's cutscene lengths, near enough).
export const TIMES = { intro: 7, called: 3, results: 5, exile: 8, over: 6 };
// The meeting's opening overview (MeetingIntroAnimation) before discussion
// starts: longer when someone died since the last meeting (guesses; its
// timings are in code the export doesn't have).
export const OVERVIEW = { dead: 3, none: 1.5 };
// The "Shhhhh!" emblem before the intro (ShhhBehaviour): its delay, the hand
// and words coming in together, the pulse and the hold.
export const shhhLength = (values) => { const h = values?.shhh; return h ? h.delay + Math.max(h.duration, h.textDuration) + h.pulse[0] + h.hold : 0; };
export const introLength = (values) => shhhLength(values) + TIMES.intro;
// Slack for positions being a moment old over the network.
const SLACK = 0.6;

// How many impostors a lobby this size can have (the game's limits).
export const maxImpostors = (n) => (n <= 6 ? 1 : n <= 8 ? 2 : 3);

export class HostRules {
	// io: { send(id, m), broadcast(m), posOf(id) -> [x, y] | null, clear(ax,
	// ay, bx, by) -> no wall between, now() -> ms }; map: the ship's data.
	constructor(ids, settings, map, values, io) {
		this.s = { ...DEFAULTS, ...settings };
		this.map = map;
		this.values = values;
		this.io = io;
		this.players = new Map(ids.map((id) => [id, { id, imp: false, dead: false, gone: false, meetingsLeft: this.s.meetings, killAt: 0, vote: undefined, tasks: [], done: new Set() }]));
		this.bodies = new Map(); // victim id -> [x, y]
		this.phase = "intro";
		this.until = 0; // when the current phase ends (ms)
		this.meetingAt = 0; // emergency button ready from
		this.sab = new SabotageRules(this, map);
		this.decon = new DeconRules(this, map);
		this.doorLog = new DoorLogRules(this, map);
		this.vents = new Map((map.vents || []).map((v) => [v.id, v]));
		this.inVent = new Map(); // player id -> vent id
		this.watching = new Set(); // living players on Security's cameras
		this.cleaning = new Map(); // player id -> the vent they're cleaning
		this.shown = new Set(); // the dead a meeting has shown (or ejected)
		this.overview = 0;
		this.roles = new RoleRules(this);
	}

	get killReach() { return KILL_DISTANCES[this.s.killDistance] ?? 1.8; }

	start() {
		const now = this.io.now();
		const ids = [...this.players.keys()];
		const n = Math.min(this.s.impostors, maxImpostors(ids.length), Math.max(1, ids.length - 1));
		const shuffled = ids.map((id) => [Math.random(), id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
		// Tests can pick the impostors (amongusTest.impostors on the host's page).
		const forced = globalThis.amongusTest?.impostors?.filter((id) => this.players.has(id));
		const imps = forced?.length ? forced : shuffled.slice(0, n);
		for (const id of imps) this.players.get(id).imp = true;
		// Impostors are dealt tasks too: their fake ones.
		const dealt = dealTasks(this.values, this.s, ids);
		const forcedTasks = globalThis.amongusTest?.tasks; // tests: everyone gets these
		for (const p of this.players.values()) p.tasks = forcedTasks ? [...forcedTasks] : dealt.get(p.id) || [];
		this.roles.assign();
		for (const p of this.players.values()) this.io.send(p.id, { t: "role", imp: p.imp, mates: p.imp ? imps : [], role: p.role, count: n, settings: this.s, tasks: p.tasks });
		this.sendBar();
		this.phase = "intro";
		this.until = now + introLength(this.values) * 1000;
	}

	get living() { return [...this.players.values()].filter((p) => !p.dead && !p.gone); }

	tick() {
		const now = this.io.now();
		this.sab.tick(now);
		this.doorLog.tick(now);
		this.roles.tick(now);
		if (!this.until || now < this.until) return;
		this.until = 0;
		if (this.phase === "intro") this.play(now, FIRST_KILL_COOLDOWN);
		else if (this.phase === "called") {
			// The overview plays first, on top of the phase's own time.
			const plus = (secs) => (secs > 0 ? secs + this.overview : 0);
			if (this.s.discussion > 0) this.setPhase("discussion", plus(this.s.discussion));
			else this.setPhase("voting", plus(this.s.voting || 0));
		}
		else if (this.phase === "discussion") this.setPhase("voting", this.s.voting || 0);
		else if (this.phase === "voting") this.tally();
		else if (this.phase === "results") this.exile();
		else if (this.phase === "exile") { if (!this.checkWin()) this.play(now, this.s.killCooldown, true); }
		else if (this.phase === "over") this.io.end();
	}

	setPhase(p, secs) {
		this.phase = p;
		this.until = secs > 0 ? this.io.now() + secs * 1000 : 0;
		this.io.broadcast({ t: "phase", p, left: secs });
	}

	// Back to playing: impostors' kill timers and the emergency button restart.
	play(now, killCooldown, afterMeeting = false) {
		this.phase = "play";
		for (const p of this.players.values()) p.killAt = now + killCooldown * 1000;
		this.meetingAt = now + this.s.meetingCooldown * 1000;
		this.roles.round(now, !afterMeeting);
		const order = this.living.map((p) => p.id);
		this.io.broadcast({ t: afterMeeting ? "resume" : "phase", p: "play", order, kill: killCooldown });
		this.sab.send(now);
	}

	from(id, m) {
		const p = this.players.get(id);
		if (!p || p.gone) return;
		if (m.t === "kill") this.kill(p, m.v);
		else if (m.t === "report") this.report(p, m.b);
		else if (m.t === "emergency") this.emergency(p);
		else if (m.t === "vote") this.vote(p, m.v);
		else if (m.t === "task") this.taskDone(p, m.i);
		else if (m.t === "sabotage") this.sab.sabotage(p, m.k, m.room | 0);
		else if (m.t === "fix") this.sab.fix(p, m);
		else if (m.t === "openDoor") this.sab.openDoor(p, m.room | 0);
		else if (m.t === "decon") this.decon.press(p, m.i | 0);
		else if (m.t === "vent") this.vent(p, m.v | 0, m.a);
		else if (m.t === "cams") this.cams(p.id, !!m.on && !p.dead && this.phase === "play");
		else if (m.t === "clean") this.clean(p, m.v | 0, !!m.on);
		else if (m.t === "ability") this.roles.from(p, m);
	}

	// Security's cameras blink red while a living player watches (ghosts
	// can watch without lighting them).
	cams(id, on) {
		const n = this.watching.size;
		if (on) this.watching.add(id);
		else this.watching.delete(id);
		if (this.watching.size !== n) this.io.broadcast({ t: "cams", n: this.watching.size });
	}

	// Clean Vent (VentilationSystem's StartCleaning / StopCleaning): while a
	// living crewmate has a vent open nobody can get into it, from outside or
	// along the vents, and whoever is inside is thrown out.
	clean(p, v, on) {
		if (on) {
			if (this.phase !== "play" || p.dead || p.imp || !this.vents.has(v) || this.cleaning.get(p.id) === v) return;
			this.cleaning.set(p.id, v);
			for (const [id, at] of [...this.inVent]) {
				if (at !== v) continue;
				this.inVent.delete(id);
				this.io.broadcast({ t: "vent", id, v, a: "out", boot: true });
			}
		} else if (!this.cleaning.delete(p.id)) return;
		this.io.broadcast({ t: "cleaning", v: [...new Set(this.cleaning.values())] });
	}

	beingCleaned(v) { for (const at of this.cleaning.values()) if (at === v) return true; return false; }

	// Impostors (and Engineers) in the vents (Vent.Use / MoveToVent): in at
	// one in reach, along to one joined to it, out where they are. An
	// Engineer waits out their cooldown to go in (not with comms down) and is
	// put out when their time in the vents is up.
	vent(p, v, a) {
		const to = this.vents.get(v), at = this.inVent.get(p.id), eng = p.role === "Engineer";
		if (this.phase !== "play" || !(p.imp || eng) || p.dead || !to) return;
		if (a !== "out" && this.beingCleaned(v)) return;
		if (a === "in") {
			const pos = this.io.posOf(p.id);
			if (at != null || !pos || Math.hypot(pos[0] - to.x, pos[1] - to.y) > VENT_REACH + SLACK) return;
			if (eng && (!this.roles.ready(p) || this.sab.k === "comms")) return;
			if (eng) p.ventUntil = this.s.EngineerInVentCooldown > 0 ? this.io.now() + this.s.EngineerInVentCooldown * 1000 : 0;
		} else if (a === "move") {
			if (at == null || !this.vents.get(at).to.includes(v)) return;
		} else if (a !== "out" || at !== v) return;
		if (a === "out") return this.ventOut(p, false);
		this.inVent.set(p.id, v);
		this.io.broadcast({ t: "vent", id: p.id, v, a });
	}

	// Out of the vent they're in (boot: thrown out); an Engineer's cooldown starts.
	ventOut(p, boot) {
		const v = this.inVent.get(p.id);
		if (v == null) return;
		this.inVent.delete(p.id);
		this.io.broadcast({ t: "vent", id: p.id, v, a: "out", boot });
		if (p.role === "Engineer") { p.ventUntil = 0; this.roles.cool(p, this.s.EngineerCooldown); }
	}

	// The crew's tasks, done and all (GameData.RecomputeTaskCounts): impostors'
	// don't count, nor those of players who left; ghosts' still do.
	get taskCounts() {
		let done = 0, total = 0, crew = 0;
		for (const p of this.players.values()) {
			if (p.imp || p.gone) continue;
			crew++;
			total += p.tasks.length;
			done += p.done.size;
		}
		return { done, total, crew };
	}

	sendBar() { this.io.broadcast({ t: "bar", ...this.taskCounts }); }

	taskDone(p, i) {
		if (this.phase !== "play" || p.imp || !p.tasks.includes(i) || p.done.has(i)) return;
		p.done.add(i);
		this.sendBar();
		this.checkWin();
	}

	near(a, b, dist) {
		const pa = this.io.posOf(a), pb = this.io.posOf(b);
		return pa && pb && Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) <= dist + SLACK ? [pa, pb] : null;
	}

	kill(k, v) {
		const now = this.io.now(), victim = this.players.get(v);
		if (this.phase !== "play" || !k.imp || k.dead || this.inVent.has(k.id) || now < k.killAt - 250 || !victim || victim.imp || victim.dead || victim.gone) return;
		const at = this.near(k.id, v, this.killReach);
		if (!at || !this.roles.mayKill(k, victim) || this.roles.blocked(k, victim)) return;
		victim.dead = true;
		k.killAt = now + this.s.killCooldown * 1000;
		const [x, y] = at[1];
		this.bodies.set(v, [x, y]);
		// A Viper's victim dissolves (in this many seconds).
		this.io.broadcast({ t: "kill", k: k.id, v, x, y, acid: k.role === "Viper" ? this.s.ViperDissolveTime : undefined });
		this.roles.killed(k, victim, x, y);
		this.sab.gone(v);
		this.cams(v, false);
		this.clean(victim, 0, false);
		this.checkWin();
	}

	report(p, b) {
		if (this.phase !== "play" || p.dead || p.vanished || this.inVent.has(p.id) || !this.bodies.has(b)) return;
		const pos = this.io.posOf(p.id), [bx, by] = this.bodies.get(b);
		if (!pos || Math.hypot(pos[0] - bx, pos[1] - by) > (this.values.maxReportDistance ?? 3) + SLACK) return;
		this.meeting(p.id, b);
	}

	emergency(p) {
		const now = this.io.now();
		// No emergency meetings during a crisis (any sabotage but doors).
		if (this.phase !== "play" || p.dead || p.vanished || this.inVent.has(p.id) || p.meetingsLeft <= 0 || now < this.meetingAt - 250 || this.sab.crisis) return;
		const button = (this.map.usables || []).find((u) => /EmergencyMinigame$/.test(u.mg || ""));
		const pos = this.io.posOf(p.id);
		if (!button || !pos || Math.hypot(pos[0] - button.x, pos[1] - button.y) > button.r + SLACK) return;
		p.meetingsLeft--;
		this.meeting(p.id, null);
	}

	meeting(by, body) {
		this.sab.meeting();
		this.decon.meeting();
		this.inVent.clear(); // everyone comes out to the table
		for (const p of this.players.values()) p.ventUntil = 0;
		for (const id of [...this.watching]) this.cams(id, false);
		if (this.cleaning.size) { this.cleaning.clear(); this.io.broadcast({ t: "cleaning", v: [] }); }
		this.phase = "called";
		this.until = this.io.now() + TIMES.called * 1000;
		this.bodies.clear();
		for (const p of this.players.values()) p.vote = undefined;
		const fresh = [...this.players.values()].filter((p) => p.dead && !p.gone && !this.shown.has(p.id)).map((p) => p.id);
		for (const id of fresh) this.shown.add(id);
		this.overview = fresh.length ? OVERVIEW.dead : OVERVIEW.none;
		const roles = this.roles.meeting(fresh);
		this.io.broadcast({ t: "meeting", by, body, called: TIMES.called, disc: this.s.discussion, vote: this.s.voting, dead: [...this.players.values()].filter((p) => p.dead || p.gone).map((p) => p.id), fresh, overview: this.overview, ...roles });
	}

	vote(p, v) {
		if (this.phase !== "voting" || p.dead || p.vote !== undefined) return;
		if (v !== -1) {
			const t = this.players.get(v);
			if (!t || t.dead || t.gone) return;
		}
		p.vote = v;
		this.io.broadcast({ t: "voted", id: p.id, left: this.living.filter((x) => x.vote === undefined).length });
		if (this.living.every((x) => x.vote !== undefined)) this.tally();
	}

	// Most votes is ejected; a tie, or skipping winning, ejects no one.
	tally() {
		const counts = new Map();
		const votes = [];
		for (const p of this.living) {
			const v = p.vote ?? -1; // no vote counts as a skip
			if (p.vote !== undefined) votes.push([p.id, v]);
			counts.set(v, (counts.get(v) || 0) + (p.vote !== undefined ? 1 : 0));
		}
		let best = -1, top = counts.get(-1) || 0, tie = false;
		for (const [v, c] of counts) {
			if (v === -1) continue;
			if (c > top) { best = v; top = c; tie = false; } else if (c === top && c > 0) tie = true;
		}
		if (tie) best = -1;
		this.exiled = best === -1 ? null : best;
		// A Judge's Overrule: theirs is the only vote that counts.
		const verdict = this.roles.verdict();
		this.judged = verdict != null;
		if (this.judged) { this.exiled = verdict; tie = false; }
		this.phase = "results";
		this.until = this.io.now() + TIMES.results * 1000;
		this.io.broadcast({ t: "results", votes: this.s.anonymousVotes ? votes.map(([, v]) => [-1, v]) : votes, exiled: this.exiled, tie, judge: this.judged || undefined });
	}

	exile() {
		const p = this.exiled != null ? this.players.get(this.exiled) : null;
		if (p) { p.dead = true; this.shown.add(p.id); this.roles.died(p); }
		const left = this.living.filter((x) => x.imp).length;
		this.phase = "exile";
		this.until = this.io.now() + TIMES.exile * 1000;
		this.io.broadcast({ t: "exile", id: p ? p.id : null, imp: this.s.confirmEjects ? !!p?.imp : null, left: this.s.confirmEjects ? left : null, judge: this.judged || undefined });
	}

	left(id) {
		const p = this.players.get(id);
		if (!p) return;
		p.gone = true;
		this.bodies.delete(id);
		this.inVent.delete(id);
		this.roles.unshield(p);
		this.roles.untrack(p, false);
		this.sab.gone(id);
		this.cams(id, false);
		this.clean(p, 0, false);
		if (!p.imp && p.tasks.length) this.sendBar();
		if (this.phase === "voting" && this.living.length && this.living.every((x) => x.vote !== undefined)) this.tally();
		else if (this.phase === "play" || this.phase === "intro") this.checkWin();
	}

	// The reactor melted down or the air ran out: the impostors win.
	sabotageWin(k) {
		if (this.phase === "over") return;
		this.phase = "over";
		this.until = this.io.now() + TIMES.over * 1000;
		this.io.broadcast({ t: "over", crew: false, why: k, imps: [...this.players.values()].filter((p) => p.imp).map((p) => p.id) });
	}

	// Crewmates win when all their tasks are done or no impostor is left;
	// impostors when they're as many as the crew.
	checkWin() {
		if (this.phase === "over") return true;
		if (globalThis.amongusTest?.noEnd) return false; // tests: play on
		const alive = this.living, imps = alive.filter((p) => p.imp).length, crew = alive.length - imps;
		const tasks = this.taskCounts;
		let crewWin = null, why = "";
		if (tasks.total > 0 && tasks.done >= tasks.total) { crewWin = true; why = "tasks"; }
		else if (imps === 0) { crewWin = true; why = this.phase === "exile" ? "vote" : "gone"; }
		else if (imps >= crew) { crewWin = false; why = this.phase === "exile" ? "vote" : "kill"; }
		if (crewWin === null) return false;
		this.phase = "over";
		this.until = this.io.now() + TIMES.over * 1000;
		this.io.broadcast({ t: "over", crew: crewWin, why, imps: [...this.players.values()].filter((p) => p.imp).map((p) => p.id) });
		return true;
	}
}
