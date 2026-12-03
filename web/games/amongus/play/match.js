// One round on a ship, as this page sees it: your role, your tasks (the
// list, the consoles they're done at and their screens), the HUD buttons
// (Use, Report, Kill, Sabotage), bodies, ghosts, the map (and the impostors'
// sabotage map, and the admin table's), sabotages and the screens the host's
// messages bring up (intro, alerts, meeting, ejection, the end). On the host's
// page it also runs the rules (rules.js).
import { HostRules, KILL_DISTANCES, TIMES, DEFAULTS, VENT_REACH, introLength } from "./rules.js";
import { Sabotage } from "./sabotage.js";
import { ShipMap } from "./shipmap.js";
import { ShipDoors } from "./doors.js";
import { MeetingScreen } from "./meeting.js";
import { Intro, Alert, KillOverlay, Exile, EndScreen } from "./cutscenes.js";
import { UiScene } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";
import { frameAt } from "./world.js";
import { pack } from "./text.js";
import { Task, allTasks, taskName } from "./tasks.js";
import { TaskHud } from "./taskhud.js";
import { openMinigame } from "./minigame.js";
import { RoleState } from "./abilities.js";
import { roleOf } from "./roles.js";
import "./minigames/all.js";

const DISABLED = [1, 1, 1, 0.3]; // Palette.DisabledClear
const WHITE = [1, 1, 1, 1];
const IMPOSTOR_NAME = "#ff1919";
// Where the bottom-right buttons sit in their grid (cells of 1 x 1 from the
// corner, x leftwards, y up). From memory of the game; to check against it.
const CREW_GRID = { UseButton: [0, 0], ReportButton: [0, 1], AbilityButton: [1, 0], SecondaryAbilityButton: [1, 1] };
const IMP_GRID = { UseButton: [0, 0], SabotageButton: [0, 0], KillButton: [1, 0], ReportButton: [0, 1], VentButton: [1, 1], AbilityButton: [2, 0] };
const S_VERDICT = 4100; // "The verdict is in..."

const RED_TEXT = "#FF1919FF"; // Palette.ImpostorRed
const S = { killEveryone: 9, fakeTasks: 10, deadCrew: 7, deadImp: 8, exiledImp1: 12, exiledNotImp1: 13, exiledImp: 14, exiledNotImp: 15, skipped: 16, tie: 17, remainS: 18, remainP: 19, ejected: 274 };
const COUNT_EVERY = 0.1; // MapCountOverlay counts the rooms this often
const VOTE_TICKS = 10; // voting's last seconds tick (a guess: the code didn't export)
const ARROW_RED = [1, 0, 0, 1];
const VENT_RED = 0xff1919ff; // a vent's outline (Palette.ImpostorRed, packed)
const VENT_BLUE = 0xffffff8c; // an Engineer's (Palette.CrewmateBlue)
// Vent.SetButtons: the arrows to joined vents sit this far out (the vent's
// units) and a little down; a press this near one takes it.
const VENT_ARROW = { out: 0.7, down: 0.08, reach: 0.3 };
// Ship systems anyone may look at, ghosts too (cameras, the door log, vitals).
const SYSTEM_MG = /^(SurvMinigame|PlanetSecurity|SecurityLogGame|VitalsMinigame)$/;
const DOOR_PANEL_R = 1; // DoorConsole (its UsableDistance is set at run time: MY GUESS)
const MEETING_HUD_Z = -30; // the task bar over a meeting's phone (behind the map)

// Every screen the round uses, loaded once.
export async function loadScreens(ui) {
	const [meeting, intro, alert, kill, exile, end, buttons, tasks, map] = await Promise.all([
		MeetingScreen.load(ui), Intro.load(ui), Alert.load(ui), KillOverlay.load(ui), Exile.load(ui), EndScreen.load(ui), ui.A.screen("hudButtons"), TaskHud.load(ui), ShipMap.load(ui),
	]);
	// Each ship's own map (ShipMap, HqMap, PbMap), loaded once each.
	const keys = [...new Set(Object.values(ui.A.manifest.maps || {}).length ? ["ShipMap", "HqMap", "PbMap"] : ["ShipMap"])].filter((k) => ui.A.manifest.values.minigames?.[k]);
	const maps = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, k === (ui.A.manifest.values.ship?.map || "ShipMap") ? map : await ShipMap.load(ui, k)])));
	return { meeting, intro, alert, kill, exile, end, buttons, tasks, map, maps };
}

export class Match {
	// app: { session, me, others (id -> Player), world, ui, screens, painter,
	// chat, toast(text), feet, onPlayAgain, onQuit (the end screen's buttons) }
	constructor(app, players) {
		Object.assign(this, app);
		this.A = app.ui.A;
		this.V = this.A.manifest.values || {};
		this.players = new Map(players.map((p) => [p.id, { ...p }])); // id -> { id, name, color }
		this.s = { ...DEFAULTS };
		this.imp = false;
		this.mates = new Set();
		this.count = 1;
		this.dead = new Set();
		this.bodies = new Map(); // victim id -> { x, y, color, t }
		this.phase = "intro";
		this.phaseEnds = 0;
		this.killAt = 0;
		this.meetingAt = 0;
		this.meetingsLeft = 0;
		this.target = null; // kill target
		this.body = null; // reportable body
		this.usable = null; // what Use would use: a console ({ console }) or a ship system (map.usables)
		this.tasks = []; // this player's tasks (tasks.js)
		this.mg = null; // the task screen that's up
		this.taskList = allTasks(this.V);
		this.consoles = this.world.map.consoles || [];
		this.sab = new Sabotage({ A: this.A, world: this.world, sound: (k, o) => app.sound?.(k, o) });
		this.special = new Map((this.V.ship?.special || []).map((t) => [t.type, t]));
		// MIRA HQ's and Polus's decontamination and MIRA's balcony doors.
		this.doorLogList = [];
		this.shipDoors = new ShipDoors({
			world: this.world, sound: (k, o) => app.sound?.(k, o),
			people: () => [[this.me.x, this.me.y + this.feet], ...[...this.others.values()].filter((p) => !this.dead.has(p.id) && p.vent == null).map((p) => [p.x, p.y + this.feet])],
		});
		this.mgApp = {
			// The Detective's notes: a room off the map (null: closed without one).
			pickRoom: (done) => { this.map.onPick = done; this.map.open("detective", this.world.map.mapScale); },
			ui: app.ui,
			sound: (k, o) => app.sound?.(k, o),
			stopSound: (k) => app.stopSound?.(k),
			me: app.me,
			sab: this.sab, // the fixing screens watch the sabotage
			fix: (m) => this.session.ask({ t: "fix", ...m }),
			// Polus: a shut door opened at its panel.
			openDoor: (room) => this.session.ask({ t: "openDoor", room }),
			// MIRA HQ's door log, and who someone is (their colour and look).
			doorLog: () => this.doorLogList,
			playerInfo: (id) => this.players.get(id),
			roomAt: (x, y) => this.roomAt(x, y),
			doorShut: (room) => !!(this.sab.doors.get(room)?.shut > performance.now()),
			// Security's cameras: the ship drawn from each one, and watching them.
			world: this.world,
			drawWorld: (gfx) => { this.world.draw(gfx); this.drawWorld(gfx, false); },
			camsOn: (on) => this.session.ask({ t: "cams", on }),
			// The emergency button's screen: what it says, and pressing it (no
			// meetings while a sabotage is on, doors aside).
			emergency: () => ({ name: this.nameOf(this.session.me), left: this.meetingsLeft, wait: Math.max(0, (this.meetingAt - performance.now()) / 1000), crisis: !!this.sab.crisis }),
			callMeeting: () => { this.meetingsLeft--; this.session.ask({ t: "emergency" }); },
			// Clean Vent: the vent open on this player's screen.
			cleanVent: (v, on) => this.session.ask({ t: "clean", v, on }),
			stepDone: (task, finished) => this.stepDone(task, finished),
			closed: (g) => { if (this.mg === g) this.mg = null; },
		};
		// The ship's map: yours, the impostors' sabotage map, the admin table's.
		this.map = app.screens.maps?.[this.V.ship?.map] || app.screens.map;
		this.map.close();
		this.map.onSabotage = (k, room) => this.session.ask({ t: "sabotage", k, room });
		this.countT = 0;
		this.dt = 0;
		this.vents = new Map((this.world.map.vents || []).map((v) => [v.id, v]));
		this.vent = null; // a vent in reach (impostors)
		this.cleaning = new Set(); // vents being cleaned: no way in
		this.me.vent = null;
		this.me.ventAnim = null;
		this.roles = new RoleState(this);
		this.screens.tasks.reset();
		this.buttons = new UiScene(app.ui, app.screens.buttons);
		for (const n of this.buttons.nodes) if (n.n === "InputDisplayGlyph") n.on = false; // controller glyphs
		this.buttons.get("UseButton").click = () => this.use();
		this.buttons.get("ReportButton").click = () => this.report();
		this.buttons.get("KillButton").click = () => this.kill();
		this.buttons.get("SabotageButton").click = () => this.toggleMap();
		this.buttons.get("VentButton").click = () => this.useVent();
		this.buttons.get("AbilityButton").click = () => this.ability("first");
		this.buttons.get("SecondaryAbilityButton").click = () => this.ability("second");
		this.buttonMats = new Map(); // a text node -> the material it was made with
		this.rules = null;
		if (this.session.isHost) {
			const s = this.session;
			this.rules = new HostRules([...this.players.keys()], app.settings || {}, this.world.map, this.V, {
				send: (id, m) => s.tell(id, m),
				broadcast: (m) => s.tellAll(m),
				posOf: (id) => {
					const p = s.pos.get(id);
					return p ? [p[0], p[1] + this.feet] : null;
				},
				now: () => performance.now(),
				end: () => s.endGame(),
			});
			this.rules.start();
		}
	}

	get meDead() { return this.dead.has(this.session.me); }
	get canMove() { return this.phase === "play" && !this.screens.kill.on && !this.mg && !this.opening && !(this.map.on && this.map.stops) && this.me.vent == null && !this.roles.frozen; }
	// Impostors use the vents, and Engineers.
	get canVent() { return (this.imp || this.roles.key === "Engineer") && !this.meDead; }
	// Everyone chats in meetings; while playing, only ghosts (to ghosts).
	get canChat() { return this.phase === "discussion" || this.phase === "voting" || this.phase === "results" || (this.meDead && this.canMove); }
	// The HUD's corner buttons (settings) show while playing and in meetings, not over a cutscene.
	get hudShown() { return (this.phase === "play" && !this.screens.kill.on) || this.phase === "discussion" || this.phase === "voting" || this.phase === "results"; }
	colorOf(id) { return this.players.get(id)?.color ?? 0; }
	lookOf(id) { return this.players.get(id)?.look ?? null; }
	nameOf(id) { return this.players.get(id)?.name ?? "?"; }

	// ---- from the host ----
	message(m) {
		const now = performance.now(), me = this.session.me;
		if (m.t === "role") {
			this.imp = !!m.imp;
			this.mates = new Set(m.mates || []);
			this.count = m.count || 1;
			this.s = { ...DEFAULTS, ...m.settings };
			this.meetingsLeft = this.s.meetings;
			this.tasks = (m.tasks || []).filter((i) => this.taskList[i]).map((i) => new Task(this.taskList[i], i, this.consoles));
			this.screens.tasks.set({ barMode: this.s.taskBar });
			this.roles.set(m.role);
			const ids = [...this.players.keys()];
			const team = (this.imp ? ids.filter((id) => this.mates.has(id)) : ids).sort((a, b) => (a === me ? -1 : b === me ? 1 : 0));
			this.screens.intro.start({ team: team.map((id) => ({ color: this.colorOf(id), look: this.lookOf(id) })), imp: this.imp, count: this.count, length: introLength(this.V), role: this.roles.role });
			this.phase = "intro";
		} else if (m.t === "phase") {
			this.phase = m.p;
			this.phaseEnds = now + (m.left || 0) * 1000;
			if (m.p === "play") this.backToPlay(now, m);
			else if (m.p === "discussion" || m.p === "voting") {
				this.screens.alert.on = false;
				if (!this.screens.meeting.open) this.openMeeting();
				this.screens.meeting.setPhase(m.p);
			}
		} else if (this.roles.message(m)) return;
		else if (m.t === "bar") this.screens.tasks.setBar(m.done, m.total, m.crew);
		else if (m.t === "sab") this.sab.set(m);
		else if (m.t === "decon") this.shipDoors.set(m);
		else if (m.t === "log") this.doorLogList.push({ id: m.id, at: m.at | 0 });
		else if (m.t === "vent") this.ventMessage(m);
		else if (m.t === "cams") this.camLights(m.n);
		else if (m.t === "cleaning") this.cleaning = new Set(m.v || []);
		else if (m.t === "kill") {
			const newKill = !this.dead.has(m.v);
			this.dead.add(m.v);
			// A Viper's victim: acid, dissolving over that many seconds.
			this.bodies.set(m.v, { x: m.x, y: m.y, color: this.colorOf(m.v), t: 0, acid: m.acid ?? null });
			if (m.k === me) {
				if (newKill) {
					this.achievement("kill");
					this.killsBeforeMeeting = (this.killsBeforeMeeting || 0) + 1;
					if (this.killsBeforeMeeting === 3) this.achievement("award", ["three_kills_before_meeting"]);
					if (this.sab.k === "lights") this.achievement("award", ["kill_during_lights"]);
				}
				this.sound?.(this.V.sounds?.kill, { volume: 0.8 }); // PlayerControl.KillSfx, for the killer
				// The killer jumps to where the victim stood.
				this.me.x = m.x; this.me.y = m.y - this.feet; this.me.hop++;
				this.killAt = now + this.s.killCooldown * 1000;
			}
			if (m.v === me) {
				this.me.dead = true;
				this.mg?.forceClose();
				this.map.close();
				this.screens.kill.start({ killer: this.roles.looksLike(m.k)?.color ?? this.colorOf(m.k), victim: this.colorOf(me), kind: m.acid != null ? "mg:KillViperAnimation" : null });
			}
		} else if (m.t === "meeting") {
			this.killsBeforeMeeting = 0;
			this.phase = "called";
			this.mg?.forceClose();
			this.map.close();
			this.bodies.clear();
			for (const id of m.dead || []) this.dead.add(id);
			this.screens.kill.on = false;
			this.roles.meeting();
			this.meetingComms = !!m.comms; // no Overrule (nor Notes) this meeting
			this.meetingCall = m;
			this.screens.alert.start({ report: m.body != null, color: this.colorOf(m.body != null ? m.body : m.by), length: m.called });
		} else if (m.t === "voted") {
			this.screens.meeting.hasVoted(m.id);
			// Your own vote locks in; anyone else's is a click (MeetingHud).
			this.sound?.(m.id === me ? this.V.sounds?.voteLockin : this.V.sounds?.vote);
			const p = this.players.get(m.id);
			if (p && m.left != null) this.chat?.voted(p.name, p.color, m.left, p.look);
		}
		else if (m.t === "results") {
			this.phase = "results";
			this.phaseEnds = now + TIMES.results * 1000;
			if (!this.screens.meeting.open) this.openMeeting();
			this.screens.meeting.showResults(m.votes || [], { judge: !!m.judge, late: this.roles.overruleLate });
		} else if (m.t === "exile") {
			this.phase = "exile";
			this.screens.meeting.close();
			this.map.close();
			if (m.id != null) {
				this.dead.add(m.id);
				if (m.id === me) this.me.dead = true;
			}
			this.screens.exile.start({ player: m.id != null ? { color: this.colorOf(m.id), look: this.lookOf(m.id) } : null, text: this.exileText(m), sub: m.left != null ? this.A.str(m.left === 1 ? S.remainS : S.remainP, m.left) : null, length: TIMES.exile, ship: this.world.map.name });
		} else if (m.t === "resume") {
			this.screens.exile.on = false;
			this.phase = "play";
			this.backToPlay(now, m, true);
		} else if (m.t === "over") {
			const firstResult = this.phase !== "over";
			this.phase = "over";
			this.mg?.forceClose();
			this.map.close();
			for (const k of ["intro", "alert", "kill", "exile"]) this.screens[k].on = false;
			this.screens.meeting.close();
			const imps = new Set(m.imps || []);
			if (firstResult && m.why !== "gone" && imps.has(me) !== m.crew) {
				this.achievement("map", this.session.map);
				const awarded = [];
				if (m.crew && !this.meDead) awarded.push("survive_crewmate");
				if (m.crew && m.why === "tasks") awarded.push("win_all_tasks");
				if (!m.crew && m.why === "kill") awarded.push("win_kills");
				if (!m.crew && m.why === "vote") awarded.push("win_impostor_vote");
				if (!m.crew && !["kill", "vote"].includes(m.why)) awarded.push("win_sabotage");
				if (!m.crew && imps.size === 2 && [...imps].every((id) => !this.dead.has(id))) awarded.push("survive_two_impostors");
				this.achievement("award", awarded);
			}
			const winners = [...this.players.keys()].filter((id) => imps.has(id) !== m.crew).sort((a, b) => (a === me ? -1 : b === me ? 1 : 0));
			this.screens.end.start({
				won: imps.has(me) !== m.crew, crew: m.crew,
				winners: winners.map((id) => ({ color: this.colorOf(id), look: this.lookOf(id), ghost: this.dead.has(id), name: this.players.get(id)?.name, imp: imps.has(id) })),
				onPlayAgain: () => this.onPlayAgain?.(), onQuit: () => this.onQuit?.(),
				disconnect: m.why === "gone", // the impostors left
			});
		}
	}

	achievement(kind, data) {
		if (this.session.code && !globalThis.amongusTest && parent !== self) parent.AmongUsHost?.achievement?.(kind, data);
	}

	exileText(m) {
		const A = this.A;
		if (m.id == null) return A.str(m.tie ? S.tie : S.skipped);
		const name = this.nameOf(m.id);
		// A Judge's verdict comes first.
		const lead = m.judge ? A.str(S_VERDICT) + "\n" : "";
		if (m.imp == null) return lead + A.str(S.ejected, name);
		if (this.count === 1) return lead + A.str(m.imp ? S.exiledImp1 : S.exiledNotImp1, name);
		return lead + A.str(m.imp ? S.exiledImp : S.exiledNotImp, name);
	}

	// Someone went into a vent, along the vents, or out (the host's word).
	// Going in or out, the vent opens and they jump; along, only the one
	// moving knows.
	ventMessage(m) {
		const v = this.vents.get(m.v), mine = m.id === this.session.me;
		const p = mine ? this.me : this.others.get(m.id);
		if (!v || !p) return;
		const now = performance.now(), sh = this.V.ship || {};
		if (m.a === "move") {
			p.vent = m.v;
			if (mine) {
				this.me.x = v.x + v.offset[0]; this.me.y = v.y + v.offset[1]; this.me.hop++;
				const moves = sh.ventMove || [];
				this.sound?.(moves[Math.floor(Math.random() * moves.length)]);
			}
			return;
		}
		if (m.boot) this.mg?.booted?.(m.v);
		const going = m.a === "in";
		// An Engineer's time in the vents.
		if (mine && going && this.roles.key === "Engineer") this.roles.ventUntil = this.s.EngineerInVentCooldown > 0 ? performance.now() / 1000 + this.s.EngineerInVentCooldown : 0;
		p.vent = going ? m.v : null;
		p.ventAnim = { key: going ? "enterVent" : "exitVent", t0: now };
		this.world.playLayer(v.o, going ? v.enter : v.exit);
		this.sound?.((going ? sh.ventEnter : sh.ventExit) || sh.ventEnter, { at: [v.x, v.y] });
		if (mine && going) {
			// Into the vent from right over it (PlayerPhysics.CoEnterVent).
			this.me.x = v.x + v.offset[0]; this.me.y = v.y + v.offset[1]; this.me.hop++;
			this.me.moving = false;
		}
	}

	// The vent button: in at the vent in reach, or out of the one you're in.
	useVent() {
		if (!this.canVent || this.phase !== "play" || this.mg) return;
		const me = this.me;
		if (me.vent != null) {
			const busy = me.ventAnim && performance.now() - me.ventAnim.t0 < (this.A.manifest.anims.enterVent?.length ?? 0) * 1000;
			if (!busy) this.session.ask({ t: "vent", v: me.vent, a: "out" });
		} else if (this.vent != null) this.session.ask({ t: "vent", v: this.vent, a: "in" });
	}

	// In a vent: the arrows to the vents joined to it (world positions).
	ventArrows() {
		const v = this.vents.get(this.me.vent);
		if (!v?.arrow) return [];
		const l = this.world.byPath.get(v.o), k = Math.abs(l?.sx ?? 1);
		return v.to.filter((id) => id != null && this.vents.has(id)).map((id) => {
			const t = this.vents.get(id), dx = t.x - v.x, dy = t.y - v.y, len = Math.hypot(dx, dy) || 1;
			return { id, x: v.x + (dx / len) * VENT_ARROW.out * k, y: v.y + ((dy / len) * VENT_ARROW.out - VENT_ARROW.down) * k, rot: Math.atan2(dy, dx), scale: v.arrow.scale * k, s: v.arrow.s, shut: this.cleaning.has(id), cross: v.arrow.x };
		});
	}

	// The round goes on: after the intro, or after a meeting (everyone back
	// around the table).
	backToPlay(now, m, afterMeeting = false) {
		this.screens.intro.on = false;
		for (const p of [this.me, ...this.others.values()]) { p.vent = null; p.ventAnim = null; }
		this.killAt = now + (m.kill ?? this.s.killCooldown) * 1000;
		this.meetingAt = now + this.s.meetingCooldown * 1000;
		if (afterMeeting) {
			const order = m.order || [];
			const k = Math.max(0, order.indexOf(this.session.me));
			[this.me.x, this.me.y] = this.world.spawnAt(k, order.length, { meeting: true, feet: this.feet });
			this.me.hop++;
		}
		this.roles.round(!afterMeeting);
	}

	openMeeting() {
		const m = this.meetingCall || {}, me = this.session.me;
		const players = [...this.players.values()].map((p) => ({ ...p, dead: this.dead.has(p.id), red: this.imp && this.mates.has(p.id) }));
		// The overview only when the meeting opens on time (not for one
		// joined late, at its results).
		const fresh = this.phase === "results" ? [] : m.fresh || [], overview = this.phase === "results" ? 0 : m.overview || 0;
		const roles = this.roles;
		this.screens.meeting.start({
			players, me, caller: m.by ?? me, iAmDead: this.meDead, onVote: (v) => this.session.ask({ t: "vote", v }), fresh, overview,
			protected: !!m.protected && this.phase !== "results",
			// The Judge's Overrule (their line under the votes, and the gavel by a player's vote).
			judge: roles.key === "Judge" && !this.meDead ? { line: () => roles.judgeLine(), can: () => roles.canOverrule, overrule: (v) => roles.ask("overrule", { v }), comms: this.meetingComms } : null,
		});
	}

	// ---- this player's actions ----
	use() {
		const u = this.usable;
		if (!u || !this.canMove) return;
		if (u.fix) return this.openFix(u.fix);
		if (u.console) return this.openTask(u.console);
		if (u.admin) return this.map.open("count", this.world.map.mapScale);
		if (u.deconCtl != null) return this.session.ask({ t: "decon", i: u.deconCtl });
		if (u.doorPanel) return this.openDoorPanel(u.doorPanel);
		if (SYSTEM_MG.test(u.mg || "") || /EmergencyMinigame$/.test(u.mg || "")) return this.openSystem(u);
	}

	// The task screen for the first of this player's tasks done at a console.
	async openTask(c) {
		const task = this.tasks.find((t) => t.valid(c));
		if (!task || this.mg || this.opening) return;
		this.opening = true;
		this.map.close();
		const dead = this.meDead;
		try {
			const g = await openMinigame(this.mgApp, task.mg, task, c.id);
			if (!g) this.toast(`"${this.A.str(taskName(task.type))}" comes with a later update of the rebuild.`);
			else if (this.phase === "play" && this.meDead === dead) this.mg = g;
		} finally {
			this.opening = false;
		}
	}

	// Polus: a shut door's panel (DoorBreakerGame), for that door's room.
	async openDoorPanel(dc) {
		const door = this.world.map.doors?.[dc.door];
		if (!door || !dc.mg || this.mg || this.opening) return;
		this.opening = true;
		this.map.close();
		try {
			const g = await openMinigame(this.mgApp, dc.mg, null, door.room);
			if (g && this.phase === "play" && !this.meDead) this.mg = g;
			else g?.forceClose();
		} finally {
			this.opening = false;
		}
	}

	// A ship system's screen (Security's cameras).
	async openSystem(u) {
		if (this.mg || this.opening) return;
		this.opening = true;
		this.map.close();
		const dead = this.meDead;
		try {
			const g = await openMinigame({ ...this.mgApp, roles: this.roles }, u.mg, null, 0);
			if (g && this.phase === "play" && this.meDead === dead) this.mg = g;
			else g?.forceClose();
		} finally {
			this.opening = false;
		}
	}

	// The cameras' red lights blink while anyone alive watches them.
	camLights(n) {
		for (const c of this.world.map.cams || []) this.world.playLayer(c.o, n > 0 ? c.on : c.off);
	}

	// A sabotage's screen at one of the consoles that fix it.
	async openFix(c) {
		const def = this.sab.def;
		if (!def?.mg || this.mg || this.opening) return;
		this.opening = true;
		this.map.close();
		try {
			const g = await openMinigame(this.mgApp, def.mg, null, c.id);
			if (!g) this.toast("This sabotage's screen comes with a later update of the rebuild.");
			else if (this.phase === "play" && !this.meDead) this.mg = g;
		} finally {
			this.opening = false;
		}
	}

	// The map button (and the impostors' Sabotage button): the impostors'
	// map is the sabotage map, dead or alive. In a meeting it's everyone's
	// plain map, over the phone.
	toggleMap() {
		if (this.map.on) return this.map.close();
		const meeting = this.screens.meeting.open;
		if ((this.phase !== "play" && !meeting) || this.mg || this.screens.kill.on) return;
		this.map.open(this.imp && !meeting ? "sabotage" : "normal", this.world.map.mapScale);
		this.roles.mapOpened();
	}

	// A step of a task done on its screen; a finished task goes to the host
	// (an impostor's fake tasks never finish).
	stepDone(task, finished) {
		// NormalPlayerTask.NextStep: a chime for a step, a bigger one when it's done
		// (not for every asteroid or leaf of a many-step task).
		if (finished) this.sound?.(this.V.sounds?.taskComplete);
		else if (task.def.steps <= 5) this.sound?.(this.V.sounds?.taskUpdate);
		if (!finished) return;
		this.screens.tasks.taskComplete();
		if (!this.imp) {
			this.completedForAchievements ||= new Set();
			if (!this.completedForAchievements.has(task.i)) {
				this.completedForAchievements.add(task.i);
				this.achievement("task");
			}
			this.session.ask({ t: "task", i: task.i }); this.roles.taskDone();
		}
	}

	// The role's buttons (AbilityButton, SecondaryAbilityButton).
	ability(which) {
		if (!this.canMove && this.me.vent == null) return;
		const b = this.roles.buttons()[which];
		if (b?.ok) b.press();
	}

	report() {
		if (this.body == null || this.phase !== "play" || this.meDead || this.roles.vanished.has(this.session.me)) return;
		this.session.ask({ t: "report", b: this.body });
	}

	kill() {
		if (this.target == null || !this.imp || this.meDead || this.phase !== "play" || performance.now() < this.killAt || this.roles.vanished.has(this.session.me)) return;
		this.session.ask({ t: "kill", v: this.target });
	}

	key(code) {
		if (this.map.mode === "detective") return this.map.key(code) || true;
		if (this.mg) return this.mg.onKey(code) || true;
		if (this.map.key(code)) return true;
		if (code === "Tab") this.toggleMap();
		else if (this.map.on) return false; // the buttons are hidden meanwhile
		else if (this.roles.onKey(code)) return true;
		else if (code === "KeyV") this.useVent();
		else if (code === "KeyQ") this.kill();
		else if (code === "KeyR") this.report();
		else if (code === "KeyE" || code === "Space") this.use();
		else return false;
		return true;
	}

	// A click on the canvas at a HUD point; true if the round used it.
	click(x, y) {
		if (this.screens.meeting.open) return this.map.click(x, y) || this.map.on || this.screens.meeting.click(x, y);
		if (this.phase !== "play") return true;
		if (this.map.mode === "detective") return this.map.click(x, y) || true;
		if (this.mg) return this.mg.down(x, y);
		if (this.map.click(x, y)) return true;
		if (!this.map.on && this.roles.panelClick(x, y)) return true;
		const hit = !this.map.on && this.buttons.hit(x, y);
		if (hit) { hit.click(); return true; }
		// In a vent: an arrow takes you to the vent it points at (the HUD and
		// the ship share units; the camera is the HUD's middle).
		if (this.me.vent != null) {
			const wx = this.cam.x + x, wy = this.cam.y + y;
			const a = this.ventArrows().find((r) => !r.shut && Math.hypot(r.x - wx, r.y - wy) <= VENT_ARROW.reach);
			if (a) { this.session.ask({ t: "vent", v: a.id, a: "move" }); return true; }
		}
		return !this.map.on && this.screens.tasks.click(x, y);
	}

	// The pointer moving or let go (dragging on a task's screen).
	pointerMove(x, y) { this.mg?.move(x, y); }
	pointerUp() { this.mg?.up(); }

	// ---- each frame ----
	step(dt) {
		this.dt = dt;
		for (const k of ["intro", "alert", "kill", "exile", "end"]) this.screens[k].step(dt);
		this.rules?.tick();
		this.sab.step(dt);
		this.shipDoors.step(dt);
		this.roles.step(dt);
		// The admin table's map counts who's in each room.
		if (this.map.on && this.map.stops && (this.countT -= dt) <= 0) {
			this.countT = COUNT_EVERY;
			this.map.setCounts(this.sab.comms ? null : this.roomCounts());
		}
		for (const b of this.bodies.values()) b.t += dt;
		const now = performance.now();
		if (this.screens.meeting.open && this.phaseEnds) this.screens.meeting.setTimer((this.phaseEnds - now) / 1000);
		// The last seconds of voting tick away (MeetingHud.VoteEndingSound).
		if (this.phase === "voting" && this.s.voting > 0) {
			const left = Math.ceil((this.phaseEnds - now) / 1000);
			if (left !== this.tickAt && left > 0 && left <= VOTE_TICKS) this.sound?.(this.V.sounds?.voteEnding);
			this.tickAt = left;
		}
		for (const t of this.tasks) if (t.timer > 0) t.timer = Math.max(0, t.timer - dt);
		this.mg?.step(dt);
		const hud = this.screens.tasks;
		hud.set({ comms: this.sab.comms });
		hud.step(dt, this.screens.meeting.open || this.phase === "called");
		hud.setRoom(this.phase === "play" ? this.roomAt(this.me.x, this.me.y + this.feet) : hud.room);
		this.findTargets();
	}

	// The room a point is in (ShipRoom areas); null in a hallway.
	roomAt(x, y) {
		for (const r of this.world.map.rooms || []) if (r.id !== 0 && inside(r.pts, x, y)) return r.id;
		return null;
	}

	// The task list's words (TaskPanel): impostors' and ghosts' notes first,
	// then the sabotage (with comms down, only that).
	taskText() {
		const A = this.A, lines = [];
		const role = this.roles.taskLine();
		if (role) lines.push(role);
		if (this.imp) {
			lines.push(`<color=${RED_TEXT}>${A.str(this.meDead ? S.deadImp : S.killEveryone)}</color>`);
			lines.push(`<color=${RED_TEXT}>${A.str(S.fakeTasks)}</color>`);
		} else if (this.meDead) lines.push(`<color=${RED_TEXT}>${A.str(S.deadCrew)}</color>`);
		const sab = this.sab.taskLine();
		if (sab) lines.push(sab);
		if (!this.sab.comms) for (const t of this.tasks) lines.push(t.line(A, this.consoles));
		return lines.join("\n");
	}

	// The admin table's counts: living players and bodies, by room.
	roomCounts() {
		const counts = new Map(), add = (x, y) => {
			const r = this.roomAt(x, y);
			if (r != null) counts.set(r, (counts.get(r) || 0) + 1);
		};
		if (!this.meDead) add(this.me.x, this.me.y + this.feet);
		for (const p of this.others.values()) if (p.snaps.length && !this.dead.has(p.id) && !p.vent) add(p.x, p.y + this.feet);
		for (const b of this.bodies.values()) add(b.x, b.y);
		return counts;
	}

	findTargets() {
		const me = this.me, feet = this.feet, walls = this.world.walls;
		const mx = me.x, my = me.y + feet;
		this.target = null; this.body = null; this.usable = null; this.vent = null;
		const lit = new Map();
		this.world.highlight(lit);
		if (this.phase !== "play" || this.mg) return;
		// Impostors (and Engineers): a vent in reach, outlined in their team's
		// colour (Vent.CanUse / SetOutline); from inside one, the one they're
		// in. Nothing else while inside.
		const ventColor = this.imp ? VENT_RED : VENT_BLUE;
		this.roles.findTarget(walls, KILL_DISTANCES[this.s.killDistance] ?? 1.8);
		if (this.canVent) {
			if (me.vent != null) {
				lit.set(this.vents.get(me.vent)?.o, { main: true, c: ventColor });
				return;
			}
			let bestV = VENT_REACH;
			for (const v of this.vents.values()) {
				if (this.cleaning.has(v.id)) continue;
				const d = Math.hypot(v.x - mx, v.y - my);
				if (d <= bestV && walls.clear(mx, my, v.x, v.y)) { bestV = d; this.vent = v.id; }
			}
			if (this.vent != null) lit.set(this.vents.get(this.vent).o, { main: true, c: ventColor });
		}
		// Consoles of this player's tasks: outlined while the player's trigger
		// box overlaps them, and usable within their reach (Console.CanUse).
		let best = null, bestD = Infinity;
		const box = this.V.useBox || [0, 0, 1.2, 1.14];
		const bx = me.x + box[0], by = me.y + box[1], hw = box[2] / 2, hh = box[3] / 2;
		if (!this.imp) for (const c of this.consoles) {
			if ((this.meDead && c.noGhosts) || (c.below && my >= c.y)) continue;
			if (!this.tasks.some((t) => t.valid(c))) continue;
			const d = Math.hypot(c.x - mx, c.y - my);
			const can = d <= c.r && (!c.walls || walls.clear(mx, my, c.x, c.y));
			const near = c.hit && bx + hw >= c.hit[0] && bx - hw <= c.hit[2] && by + hh >= c.hit[1] && by - hh <= c.hit[3];
			if (near || can) lit.set(c.img || c.o, false);
			if (can && d < bestD) { best = { console: c }; bestD = d; }
		}
		// The consoles that fix a sabotage: anyone alive, impostors too.
		if (!this.meDead) for (const c of this.sab.fixConsoles(this.consoles)) {
			const d = Math.hypot(c.x - mx, c.y - my);
			const can = d <= c.r && (!c.walls || walls.clear(mx, my, c.x, c.y));
			const near = c.hit && bx + hw >= c.hit[0] && bx - hw <= c.hit[2] && by + hh >= c.hit[1] && by - hh <= c.hit[3];
			if (near || can) lit.set(c.img || c.o, false);
			if (can && d < bestD) { best = { fix: c, o: c.img || c.o }; bestD = d; }
		}
		// The admin table (ghosts can look too).
		for (const a of this.world.map.admin || []) {
			const d = Math.hypot(a.x - mx, a.y - my);
			if (d > a.r) continue;
			lit.set(a.img || a.o, false);
			if (d < bestD) { best = { admin: a, o: a.img || a.o }; bestD = d; }
		}
		if (this.imp && !this.meDead) {
			const reach = KILL_DISTANCES[this.s.killDistance] ?? 1.8;
			let best = reach;
			for (const p of this.others.values()) {
				if (this.dead.has(p.id) || this.mates.has(p.id)) continue;
				if (p.vent != null || this.roles.alphaOf(p.id) === 0) continue;
				const d = Math.hypot(p.x - me.x, p.y - me.y);
				if (d <= best && walls.clear(mx, my, p.x, p.y + feet)) { best = d; this.target = p.id; }
			}
		}
		if (!this.meDead) {
			let best = this.V.maxReportDistance ?? 3;
			for (const [id, b] of this.bodies) {
				const d = Math.hypot(b.x - mx, b.y - my);
				if (d <= best && walls.clear(mx, my, b.x, b.y)) { best = d; this.body = id; }
			}
		}
		// The emergency button (the living) and Security's cameras (ghosts too).
		// Decontamination's buttons and Polus's door panels (shut doors only): the living.
		if (!this.meDead) {
			(this.world.map.deconControls || []).forEach((c, i) => {
				const d = Math.hypot(c.x - mx, c.y - my);
				if (d > c.r) return;
				lit.set(c.img || c.o, false);
				if (d < bestD) { best = { deconCtl: i, o: c.img || c.o }; bestD = d; }
			});
			for (const dc of this.world.map.doorConsoles || []) {
				const door = this.world.map.doors?.[dc.door];
				if (!door || !this.mgApp.doorShut(door.room)) continue;
				const d = Math.hypot(dc.x - mx, dc.y - my);
				if (d > DOOR_PANEL_R) continue;
				lit.set(dc.o, false);
				if (d < bestD) { best = { doorPanel: dc, o: dc.o }; bestD = d; }
			}
		}
		for (const u of this.world.map.usables || []) {
			if (/EmergencyMinigame$/.test(u.mg || "") ? this.meDead : !SYSTEM_MG.test(u.mg || "")) continue;
			const d = Math.hypot(u.x - mx, u.y - my);
			if (d <= u.r) {
				lit.set(u.o, false);
				if (d < bestD) { best = u; bestD = d; }
			}
		}
		this.usable = best;
		if (best) lit.set(best.console ? best.console.img || best.console.o : best.o, true);
	}

	// Vision (ShipStatus.CalculateLightRadius): impostors see further and
	// aren't touched by the lights; crewmates' sight shrinks toward the
	// least as the lights go out; ghosts see everything.
	lightRadius() {
		const L = this.world.map.light;
		if (!L || this.meDead) return null;
		if (this.imp) return L.max * this.s.impostorVision;
		return (L.min + (L.max - L.min) * this.sab.level) * this.s.crewVision;
	}

	// Bodies and crewmates (ghosts only for ghosts).
	drawWorld(gfx, dark) {
		const A = this.A, seen = dark && !this.meDead;
		for (const b of this.bodies.values()) this.drawBody(gfx, b, seen);
		this.roles.drawWorld(gfx, seen);
		const me = this.session.me;
		for (const p of this.others.values()) {
			if (!p.snaps.length) continue;
			const ghost = this.dead.has(p.id);
			if (ghost && !this.meDead) continue;
			p.dead = ghost;
			const alpha = ghost ? 1 : this.roles.alphaOf(p.id);
			if (alpha > 0) this.painter.draw(p, { seen, nameColor: this.imp && this.mates.has(p.id) ? IMPOSTOR_NAME : "#ffffff", as: ghost ? null : this.roles.looksLike(p.id), alpha });
		}
		this.me.dead = this.dead.has(me);
		this.painter.draw(this.me, { nameColor: this.imp ? IMPOSTOR_NAME : "#ffffff", as: this.meDead ? null : this.roles.looksLike(me), alpha: this.meDead ? 1 : this.roles.alphaOf(me) });
		// In a vent: arrows to where it leads, over everything.
		if (this.me.vent != null) for (const a of this.ventArrows()) {
			const s = A.sprite(a.s);
			if (s) gfx.sprite(s, { x: a.x, y: a.y, rot: a.rot, scale: a.scale, z: -5 });
			// Its vent being cleaned: crossed out (CleaningIndicators).
			const x = a.shut && a.cross && A.sprite(a.cross.s);
			if (x) gfx.sprite(x, { x: a.x, y: a.y, rot: a.rot, scale: a.scale * a.cross.scale, z: -5.1 });
		}
	}

	// A body where it fell (a Viper's: green with acid, dissolving in stages
	// over the Dissolve Time).
	drawBody(gfx, b, seen) {
		const A = this.A, acid = b.acid != null, B = acid ? this.V.viperBody : this.V.body;
		if (!B) return;
		const [, body, back] = COLORS[b.color] || COLORS[0];
		const off = this.V.body?.offset || [0, 0];
		const x = b.x + off[0], y = b.y - this.feet + off[1], z = (b.y) / 1000 + 0.0004;
		// The stage it's at, and how far into that stage's animation.
		let sprite = B.sprite, t = b.t;
		if (acid && B.stages?.length) {
			const n = B.stages.length + 1, k = Math.min(n - 1, Math.floor((b.t / Math.max(0.1, b.acid)) * n));
			if (k > 0) { sprite = { ...B.sprite, anim: B.stages[k - 1] }; t = b.t - (k * b.acid) / n; }
		}
		for (const part of acid ? [B.blood, sprite, B.acid] : [B.blood, B.sprite]) {
			if (!part) continue;
			const anim = part.anim && A.manifest.anims[part.anim];
			const s = A.sprite(anim ? frameAt(anim, t) : part.s);
			if (!s) continue;
			const m = part.m, own = part === sprite || part === B.sprite;
			gfx.sprite(s, { m: [m[0], m[1], m[2], m[3], x + m[4], y + m[5]], z: z + part.z * 0.0001, seen, ...(own ? { body: rgba(body), back: rgba(back) } : {}) });
		}
	}

	// The HUD buttons and whichever screen is up.
	drawHud() {
		const sc = this.screens;
		const gfx = this.ui.gfx;
		if (this.phase === "play") {
			// The map hides the list, the room's name and the buttons
			// (MapBehaviour: HudManager.SetHudActive(false)).
			sc.tasks.set({ text: this.taskText() });
			sc.tasks.draw({ showList: !this.map.on, showRoom: !this.map.on });
			// Arrows to the next step of each task in progress (not with comms
			// down), and to the consoles that fix a sabotage, red and yellow by turns.
			const targets = [];
			if (!this.sab.comms) for (const t of this.tasks) {
				if (!t.def.arrow || t.done || !t.started) continue;
				const c = t.consoleNow(this.consoles);
				if (c) targets.push([c.x, c.y]);
			}
			sc.tasks.drawArrows(targets, this.cam);
			const a = this.sab.arrow;
			if (a && !this.meDead) sc.tasks.drawArrows(this.sab.fixConsoles(this.consoles).map((c) => [c.x, c.y]), this.cam, { ...a, c: this.sab.red ? ARROW_RED : a.c });
			this.sab.drawFlash(gfx);
			this.roles.drawHud(gfx, this.cam);
		}
		if (this.phase === "play" && !sc.kill.on && !this.map.on) this.drawButtons();
		const drawMap = () => {
			const marks = this.sab.comms ? [] : this.tasks.filter((t) => !t.done).map((t) => t.consoleNow(this.consoles)).filter(Boolean).map((c) => [c.x, c.y]);
			// The Tracker's mark, in its true colour.
			const tr = this.roles.tracking, tracked = tr && tr.x != null ? { x: tr.x, y: tr.y - this.feet, color: this.colorOf(tr.v) } : null;
			this.map.draw(this.dt, { me: { x: this.me.x, y: this.me.y, color: this.me.color, flip: this.me.flip }, marks, cool: this.map.mode === "sabotage" ? this.sab.cooling() : null, tracked: this.map.mode === "normal" ? tracked : null });
		};
		if (this.map.on && !sc.meeting.open) drawMap();
		this.mg?.draw();
		sc.intro.draw();
		sc.kill.draw();
		sc.alert.draw();
		sc.meeting.draw();
		// In a meeting the crew's task bar stays up over the phone, and the
		// map opens over it.
		if (sc.meeting.open) {
			sc.tasks.draw({ showList: false, showRoom: false, z: MEETING_HUD_Z });
			if (this.map.on) drawMap();
		}
		sc.exile.draw();
		sc.end.draw();
	}

	drawButtons() {
		const b = this.buttons, now = performance.now(), dead = this.meDead;
		const grid = this.imp ? IMP_GRID : CREW_GRID;
		const ab = this.roles.buttons();
		const show = {
			UseButton: !this.imp ? true : !!this.usable,
			ReportButton: !dead,
			KillButton: this.imp && !dead,
			SabotageButton: this.imp && !this.usable,
			VentButton: this.imp && !dead, PetButton: false, SecondaryAbilityButton: !!ab.second, AbilityButton: !!ab.first, "AdminButton (HideNSeek)": false,
		};
		for (const [name, on] of Object.entries(show)) {
			const n = b.get(name);
			n.on = on;
			const cell = grid[name];
			if (on && cell) n.local = [n.m[0], n.m[1], n.m[2], n.m[3], -cell[0], cell[1]];
		}
		const tint = (name, enabled) => {
			const c = enabled ? WHITE : DISABLED;
			for (const n of b.nodes) if (n.path === name || n.path.startsWith(name + "/")) n.color = c;
		};
		tint("UseButton", !!this.usable);
		const hidden = this.roles.vanished.has(this.session.me); // a vanished Phantom can't kill or report
		tint("ReportButton", this.body != null && !hidden);
		const cool = Math.max(0, Math.ceil((this.killAt - now) / 1000));
		tint("KillButton", this.target != null && cool === 0 && !hidden);
		// The Viper's Acid in the Kill button's place.
		const viper = this.roles.key === "Viper" && roleOf(this.V, "Viper")?.f?.killSprite?.sprite;
		b.get("KillButton").sprite = viper || undefined;
		b.text("KillButton/Text_TMP", viper ? this.A.str(4042) : undefined);
		for (const [name, a] of [["AbilityButton", ab.first], ["SecondaryAbilityButton", ab.second]]) if (a) this.abilityLook(b, name, a, tint);
		tint("VentButton", this.vent != null || this.me.vent != null);
		b.text("KillButton/KillTimer_TMP", cool > 0 ? String(cool) : "");
		b.get("KillButton/KillTimer_TMP").color = WHITE;
		tint("SabotageButton", true);
		b.draw({ z: -20 });
	}

	// A role's button as it is now: its picture and words (in the role's
	// outline), cooldown, uses left, and comms' cross.
	abilityLook(b, name, a, tint) {
		b.get(name + "/Ability").sprite = a.sprite;
		const words = b.text(name + "/Ability/Text_TMP", this.A.str(a.text));
		if (a.mat && this.buttonMats.get(words) !== a.mat) { this.buttonMats.set(words, a.mat); words.tx = { ...words.tx, mat: a.mat }; words._tk = null; }
		const cool = Math.ceil(a.cool || 0);
		b.text(name + "/Ability/CooldownTimer_TMP", cool > 0 ? String(cool) : "");
		b.show(name + "/Uses", a.uses != null);
		if (a.uses != null) b.text(name + "/Uses/Text_TMP", String(a.uses));
		b.show(name + "/CommsDown", !!a.comms);
		tint(name, a.ok);
		b.get(name + "/Ability/CooldownTimer_TMP").color = WHITE;
	}
}

// Whether (x, y) is inside a polygon given as [x0, y0, x1, y1, ...].
function inside(pts, x, y) {
	let c = false;
	for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
		const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
	}
	return c;
}
