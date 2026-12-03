// The meeting screen (MeetingHud): the phone with a row per player
// (PlayerVoteArea), skip vote, the timer, and the votes shown at the end.
// It opens on the overview (MeetingIntroAnimation): who called it, bottom
// left, and who has died since the last meeting, slammed in under DEAD with
// its sound. It only draws and reports clicks; the match decides what's allowed.
import { UiScene, at } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";
import { curveAt } from "./cutscenes.js";
import { dress } from "./cosmetics.js";

export const IMPOSTOR_RED = [1, 0.098, 0.098, 1]; // Palette.ImpostorRed

const MEETING_TITLE = 187, VOTING_BEGINS = 188, VOTING_ENDS = 189, VOTING_RESULTS = 190, PROCEEDS = 191;
const JUDGE_SPOKE = 4101, JUDGE_LATE = 4108; // the gavel's words (another Judge was first)
const GAVEL_AT = 0.6; // the gavel comes down this long into the results
const COLUMNS = 3;
// VoteSpreader on each row and on the skip tally: votes spread over a range,
// closer together past a count.
const ROW_VOTES = { range: [-0.45, 1.15], y: -0.16, smoosh: 6 }, SKIP_VOTES = { range: [0.7, 2.5], y: 0, smoosh: 7 };
// A vote icon's size against its row, measured off the real game's results
// screen (the prefab's sprite at full size comes out about 40% too big).
const VOTE_SCALE = 0.72;
// The overview: the caller's card where the grid's left column is, the dead
// in the middle (MeetingIntroAnimation.ReporterPos; the dead in rows of the
// grid's spacing). When the dead slam in and how big from are guesses (its
// code isn't in the export); the slam's shape is its SlamCurve.
const PHONE_BUTTON = "MeetingContents/PhoneUI/UI_Phone_Button";
const SLAM_AT = 0.4, SLAM_S = 0.25, SLAM_FROM = 2.5;
// Effects.Bloop: each vote pops in 0.3 s after the one before, springing to
// size over half a second (ElasticOut).
const bloop = (t) => (t <= 0 ? 0 : t >= 0.5 ? 1 : 2 ** (-10 * (t / 0.5)) * Math.sin(((t / 0.5) - 0.075) * (2 * Math.PI) / 0.3) + 1);

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const colorsOf = (c) => { const [, body, back] = COLORS[c] || COLORS[0]; return { body: rgba(body), back: rgba(back) }; };

// The crewmate drawn in a vote row or chat bubble: the normal body in the
// player's colours, with what they wear (PoolablePlayer).
export function dressPlayer(scene, base, color, { name = false, look = null } = {}) {
	const forms = base + "/BodyForms", colors = colorsOf(color);
	for (const n of scene.nodes) if (n.path.startsWith(forms + "/")) n.on = n.path === forms + "/Normal";
	Object.assign(scene.get(forms + "/Normal"), colors);
	dress(scene, base, look, colors);
	if (scene.has(base + "/Names")) scene.show(base + "/Names", name);
}

export class MeetingScreen {
	static async load(ctx) {
		const [hub, area, vote, gavel] = await Promise.all(["meeting", "voteArea", "playerVote", "judgeGavel"].map((k) => ctx.A.screen(k).catch(() => null)));
		return new MeetingScreen(ctx, hub, area, vote, gavel);
	}

	constructor(ctx, hub, area, vote, gavel) {
		this.ctx = ctx;
		this.defs = { hub, area, vote, gavel };
		this.open = false;
	}

	// players: [{ id, name, color, look, dead, red (name shown red: a fellow
	// impostor) }]; caller: who called it (their colour tints the phone).
	// fresh: who died since the last meeting; overview: its seconds (0: none).
	// protected: a Guardian Angel saved someone (said in the overview). judge:
	// you're a Judge ({ line(), can(), overrule(id), comms }).
	start({ players, me, caller, iAmDead, onVote, fresh = [], overview = 0, protected: saved = false, judge = null }) {
		const { A } = this.ctx;
		const s = (this.scene = new UiScene(this.ctx, this.defs.hub));
		const callerColor = colorsOf(players.find((p) => p.id === caller)?.color ?? 0);
		for (const path of ["MeetingContents/PhoneUI/UI_Phone_Button", "MeetingContents/PhoneUI/Background"]) Object.assign(s.get(path), callerColor);
		if (iAmDead) s.get("MeetingContents/PhoneUI/baseGlass").sprite = A.manifest.values.meeting?.crackedGlass;
		for (const path of ["MeetingContents/ButtonStuff/MeetingAbilityButton", "MeetingContents/OverlayParent", "MeetingContents/ProceedButton", "MeetingContents/ButtonStuff/JudgeUses_TMP", "MeetingContents/AbilityUsesRemaining"]) s.show(path, false);
		s.text("MeetingContents/ButtonStuff/TitleText_TMP", A.str(MEETING_TITLE));
		this.me = me;
		this.iAmDead = iAmDead;
		this.onVote = onVote;
		this.phase = "discussion";
		this.voted = new Set();
		this.myVote = undefined;
		this.selected = undefined;
		this.results = null;
		this.judge = judge;
		this.gavel = null;
		// Rows: the living first, in join order, then the dead.
		const order = [...players].sort((a, b) => (a.dead ? 1 : 0) - (b.dead ? 1 : 0));
		const card = (p, red) => {
			const a = new UiScene(this.ctx, this.defs.area);
			dressPlayer(a, "PoolablePlayer", p.color, { look: p.look });
			a.get("PoolablePlayer").clipTo = "MaskArea";
			a.root.dz = 0; // placed by the meeting, like MeetingHud does
			a.text("NameText", p.name);
			if (red) a.get("NameText").color = IMPOSTOR_RED;
			for (const path of ["ColorBlindText", "PlayerLevel", "Buttons", "Buttons/JudgeOverruleButton"]) a.show(path, false);
			a.show("Overlay", !!p.dead).show("deadX_border", !!p.dead);
			a.enable("Megaphone", p.id === caller);
			return a;
		};
		// The overview's cards (the caller's name never red: a fellow
		// impostor calling it isn't given away by the overview).
		const reporter = players.find((p) => p.id === caller);
		this.intro = overview > 0 ? {
			t0: performance.now(), length: overview, sounded: false,
			reporter: reporter && card({ ...reporter, dead: false }, false),
			dead: fresh.map((id) => players.find((p) => p.id === id)).filter(Boolean).map((p) => card({ ...p, dead: true }, false)),
		} : null;
		s.show("MeetingContents/OverlayParent", !!this.intro).show("MeetingContents/OverlayParent/ProtectedRecently", !!this.intro && saved);
		this.rows = order.map((p, i) => {
			const a = card(p, p.red);
			a.get("votePlayerBase").click = () => this.pick(p.id);
			a.get("Buttons/ConfirmButton").click = () => this.confirm();
			a.get("Buttons/CancelButton").click = () => this.pick(undefined);
			// The Judge's gavel by the confirm button: Overrule on this player.
			a.get("Buttons/JudgeOverruleButton").click = () => this.overrule();
			return { p, a, col: i % COLUMNS, row: Math.floor(i / COLUMNS) };
		});
		const skip = "MeetingContents/ButtonStuff/button_skipVoting";
		s.get(skip).click = () => this.pick(-1);
		s.get(skip + "/Buttons/ConfirmButton").click = () => this.confirm();
		s.get(skip + "/Buttons/CancelButton").click = () => this.pick(undefined);
		this.skipPath = skip;
		this.open = true;
		this.setTimer(0);
	}

	get canVote() { return this.open && this.phase === "voting" && !this.iAmDead && this.myVote === undefined; }

	// A row (or -1, skip) tapped: shows its confirm and cancel buttons.
	pick(id) {
		if (!this.canVote) return;
		const row = this.rows.find((r) => r.p.id === id);
		if (row && row.p.dead) return;
		this.selected = this.selected === id ? undefined : id;
		this.refreshButtons();
	}

	confirm() {
		if (!this.canVote || this.selected === undefined) return;
		this.myVote = this.selected;
		this.selected = undefined;
		this.refreshButtons();
		this.onVote?.(this.myVote);
	}

	// Overrule (a Judge, a player picked): their vote, the only one that'll count.
	overrule() {
		const j = this.judge;
		if (!this.canVote || this.selected == null || this.selected === -1 || !j?.can() || j.comms) return;
		this.myVote = this.selected;
		this.selected = undefined;
		this.refreshButtons();
		j.overrule(this.myVote);
	}

	refreshButtons() {
		const j = this.judge, gavel = !!j && j.can();
		for (const r of this.rows) {
			r.a.show("Buttons", this.selected === r.p.id);
			r.a.show("Buttons/JudgeOverruleButton", gavel && this.selected === r.p.id && r.p.id !== this.me);
			r.a.show("Buttons/JudgeOverruleButton/CommsDown", !!j?.comms);
		}
		this.scene.show(this.skipPath + "/Buttons", this.selected === -1);
	}

	// From the match: the phase ("discussion", "voting", "results"), seconds left.
	setPhase(phase) {
		this.phase = phase;
		if (phase !== "voting") { this.selected = undefined; this.refreshButtons(); }
		this.scene.show(this.skipPath, phase !== "results" || !this.results);
	}

	setTimer(secs) {
		const { A } = this.ctx, s = Math.max(0, Math.ceil(secs));
		const id = this.phase === "discussion" ? VOTING_BEGINS : this.phase === "voting" ? VOTING_ENDS : PROCEEDS;
		this.scene.text("MeetingContents/ButtonStuff/TimerText_TMP", A.str(id, s));
	}

	// Someone has voted (who, not for whom, until the end): the "I voted" thumb.
	hasVoted(id) {
		this.voted.add(id);
		this.rows.find((r) => r.p.id === id)?.a.enable("VotedIcon", true);
	}

	// The end: votes as [voter, target (-1 skipped)]: each row shows the
	// colours of those who voted for it; skips go by the skip button. judge:
	// a Judge overruled (the gavel comes down; late: yours wasn't the first).
	showResults(votes, { judge = false, late = false } = {}) {
		this.results = votes;
		this.resultsAt = performance.now();
		if (judge && this.defs.gavel) {
			const g = new UiScene(this.ctx, this.defs.gavel);
			g.text("Text", this.ctx.A.str(late ? JUDGE_LATE : JUDGE_SPOKE));
			this.gavel = { s: g, t0: this.resultsAt / 1000 + GAVEL_AT, spun: false, slammed: false };
		}
		this.scene.text("MeetingContents/ButtonStuff/TitleText_TMP", this.ctx.A.str(VOTING_RESULTS));
		// The countdown turns red once the votes are in.
		this.scene.get("MeetingContents/ButtonStuff/TimerText_TMP").color = IMPOSTOR_RED;
		this.setPhase("results");
		for (const r of this.rows) r.a.enable("VotedIcon", false);
		this.scene.show(this.skipPath, false);
		this.scene.show("MeetingContents/ButtonStuff/skippedVotingTally", true);
	}

	// The overview over the phone, while it lasts; true if it's showing.
	drawIntro() {
		const o = this.intro;
		if (!o) return false;
		const s = this.scene, t = (performance.now() - o.t0) / 1000;
		if (t >= o.length) {
			this.intro = null;
			s.show("MeetingContents/OverlayParent", false).show("MeetingContents/ButtonStuff", true).show(PHONE_BUTTON, true);
			return false;
		}
		s.show("MeetingContents/ButtonStuff", false).show(PHONE_BUTTON, false); // not in the overview (the wiki's picture)
		const dead = s.get("MeetingContents/OverlayParent/DeadParent"), slam = (t - SLAM_AT) / SLAM_S;
		dead.on = o.dead.length > 0 && slam >= 0;
		const V = this.ctx.A.manifest.values;
		const k = SLAM_FROM + (1 - SLAM_FROM) * curveAt(V.curves?.slam, Math.min(1, slam));
		dead.local = [k, 0, 0, k, 0, 0];
		if (dead.on && slam >= 1 && !o.sounded) {
			o.sounded = true;
			this.ctx.sound?.(this.ctx.A.manifest.values.sounds?.playerDead);
		}
		s.draw({ z: 0 });
		const overlay = s.get("MeetingContents/OverlayParent");
		const [rx, ry] = V.meeting?.reporterPos || [-2.9, -2];
		if (o.reporter) o.reporter.draw({ m: mul(overlay.world, at(rx, ry)), z: overlay.wz - 0.9 });
		if (dead.on) {
			const [dx, dy] = V.meeting?.voteOffsets || [2.9, -0.76];
			o.dead.forEach((a, i) => {
				const row = Math.floor(i / COLUMNS), inRow = Math.min(COLUMNS, o.dead.length - row * COLUMNS), col = i % COLUMNS;
				a.draw({ m: mul(dead.world, at((col - (inRow - 1) / 2) * dx, row * dy)), z: dead.wz - 0.9 - row * 0.01 });
			});
		}
		return true;
	}

	draw() {
		if (!this.open) return;
		if (this.drawIntro()) return;
		const { A, gfx } = this.ctx, s = this.scene;
		// The Judge's line under the votes: Overrule ready, or tasks to go.
		const line = this.judge && this.phase !== "results" ? this.judge.line() : null;
		s.show("MeetingContents/ButtonStuff/JudgeUses_TMP", !!line);
		if (line) s.text("MeetingContents/ButtonStuff/JudgeUses_TMP", line);
		s.draw({ z: 0 });
		const stuff = s.get("MeetingContents/ButtonStuff"), V = A.manifest.values.meeting || {};
		const [ox, oy] = V.voteOrigin || [-3.1, 1.5], [dx, dy] = V.voteOffsets || [2.9, -0.76];
		const voteSprite = A.sprite("playerVoteResults");
		const byTarget = new Map();
		for (const [voter, target] of this.results || []) (byTarget.get(target) || byTarget.set(target, []).get(target)).push(voter);
		const colorOf = (id) => this.rows.find((r) => r.p.id === id)?.p.color ?? 0;
		const since = (performance.now() - (this.resultsAt || 0)) / 1000;
		const spread = (list, m, z, { range, y, smoosh }) => {
			const n = list.length, step = (range[1] - range[0]) / Math.max(1, Math.max(n, smoosh) - 1);
			list.forEach((voter, k) => {
				const size = bloop(since - k * 0.3) * VOTE_SCALE;
				if (size > 0.001) gfx.sprite(voteSprite, { hud: true, m: mul(m, at(range[0] + step * k, y, size)), z: z - 1 - k * 0.01, ...colorsOf(colorOf(voter)) });
			});
		};
		for (const r of this.rows) {
			const m = mul(stuff.world, at(ox + dx * r.col, oy + dy * r.row));
			const z = stuff.wz - 0.9 - r.row * 0.01;
			r.a.draw({ m, z });
			if (this.results && voteSprite) spread(byTarget.get(r.p.id) || [], m, z, ROW_VOTES);
		}
		if (this.results && voteSprite) {
			const tally = s.get("MeetingContents/ButtonStuff/skippedVotingTally");
			spread(byTarget.get(-1) || [], tally.world, tally.wz, SKIP_VOTES);
		}
		this.drawGavel();
	}

	// The gavel spinning in and slamming the glass (JudgeGavel.anim), its
	// words over it.
	drawGavel() {
		const g = this.gavel;
		if (!g) return;
		const t = performance.now() / 1000 - g.t0, V = this.ctx.A.manifest.values, snd = V.sounds?.judgeGavel || {};
		if (t < 0) return;
		if (!g.spun) { g.spun = true; this.ctx.sound?.(snd.spin); }
		if (!g.slammed && t >= 0.7) { g.slammed = true; this.ctx.sound?.(snd.slam); }
		g.s.animate(V.clips?.judgeGavel, t);
		g.s.draw({ z: -60 });
	}

	// A click at a HUD point: runs the tapped button's handler.
	click(x, y) {
		if (!this.open) return false;
		if (this.intro) return true;
		const hits = [this.scene.hit(x, y), ...this.rows.map((r) => r.a.hit(x, y))].filter(Boolean);
		if (!hits.length) return true; // the meeting covers the screen
		hits.sort((a, b) => a.wz - b.wz)[0].click();
		return true;
	}

	close() { this.open = false; this.scene = null; this.rows = []; this.intro = null; }
}

