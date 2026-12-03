// The game's full-screen moments, drawn on the HUD layer from its prefabs:
// the intro ("Shhhhh!", team and role), the meeting alert (emergency or body report),
// the kill seen by the victim, the ejection and the end (Victory/Defeat).
// Each is started with what to show and drawn every frame until done.
import { UiScene, at } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";
import { frameAt } from "./world.js";
import { pack } from "./text.js";
import { IMPOSTOR_RED } from "./meeting.js";
import { shhhLength } from "./rules.js";
import { dress } from "./cosmetics.js";

export const CREW_BLUE = [0.549, 0.902, 1, 1]; // Palette.CrewmateBlue
const BLACK = [0, 0, 0, 1];
const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const colorsOf = (c) => { const [, body, back] = COLORS[c] || COLORS[0]; return { body: rgba(body), back: rgba(back) }; };
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const sfx = (ctx) => ctx.A.manifest.values.sounds || {}; // the game's sounds (values.sounds)
const rot = (a, s = 1) => [Math.cos(a) * s, Math.sin(a) * s, -Math.sin(a) * s, Math.cos(a) * s, 0, 0];

// A Unity AnimationCurve ([time, value, in slope, out slope] keys) at t.
export function curveAt(keys, t) {
	if (!keys?.length) return t;
	if (t <= keys[0][0]) return keys[0][1];
	for (let i = 0; i + 1 < keys.length; i++) {
		const [t0, v0, , o0] = keys[i], [t1, v1, i1] = keys[i + 1];
		if (t > t1) continue;
		const d = t1 - t0, s = (t - t0) / d, s2 = s * s, s3 = s2 * s;
		return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * d * o0 + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * d * i1;
	}
	return keys.at(-1)[1];
}

// Soft shapes the game's gradient materials draw (their shaders aren't in
// the export, so these are matched to screenshots of the real game).
export function gradients(gfx) {
	if (gfx._grads) return gfx._grads;
	const make = (w, h, alpha) => {
		const c = document.createElement("canvas");
		c.width = w; c.height = h;
		const g = c.getContext("2d"), img = g.createImageData(w, h);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
			const i = (y * w + x) * 4;
			img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
			img.data[i + 3] = Math.round(255 * alpha((x + 0.5) / w * 2 - 1, (y + 0.5) / h * 2 - 1));
		}
		g.putImageData(img, 0, 0);
		const tex = gfx.texture(c);
		return { tex, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };
	};
	gfx._grads = {
		// BackgroundBar (HortGradient): a glow brightest along its middle line,
		// fading out toward its top and bottom and toward the screen's sides.
		band: make(256, 64, (x, y) => (1 - x * x) * (1 - Math.abs(y)) ** 2),
		// A star (Stars.mat): a round dot.
		dot: make(16, 16, (x, y) => clamp01((1 - Math.hypot(x, y)) * 4)),
		// Everything outside a circle (a round sprite mask's edge: the clip
		// rectangle keeps what's inside its corners).
		ring: make(256, 256, (x, y) => clamp01((Math.hypot(x, y) - 1) * 128 + 0.5)),
		square: { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 },
	};
	return gfx._grads;
}

// The meeting alert's streaks (SpeedLines.mat): the material's own noise
// texture stretched sideways into lines, the brighter parts kept.
async function speedLines(A, gfx) {
	const sl = A.manifest.values.speedLines, file = sl?.tex != null && A.manifest.textures[sl.tex]?.file;
	if (!file) return null;
	const bmp = await createImageBitmap(await (await fetch(A.url(file))).blob());
	const src = document.createElement("canvas");
	src.width = bmp.width; src.height = bmp.height;
	const sg = src.getContext("2d");
	sg.drawImage(bmp, 0, 0);
	bmp.close();
	const noise = sg.getImageData(0, 0, src.width, src.height);
	const W = 1024, H = noise.height * 2, c = document.createElement("canvas");
	c.width = W; c.height = H;
	const g = c.getContext("2d"), img = g.createImageData(W, H);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		// 1024 columns from 40 of the noise's (long streaks), its rows three
		// times over (thin ones); only the brighter parts make a line.
		const nx = (x / W) * 40, x0 = Math.floor(nx), f = nx - x0, ny = (y * 3) >> 1;
		const at = (xx) => noise.data[((ny % noise.height) * noise.width + (xx % noise.width)) * 4] / 255;
		const n = at(x0) * (1 - f) + at(x0 + 1) * f;
		const i = (y * W + x) * 4;
		img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
		img.data[i + 3] = Math.round(255 * clamp01((n - 0.5) / 0.3) ** 1.5);
	}
	g.putImageData(img, 0, 0);
	return { tex: gfx.texture(c), base: sl.base, line: sl.line, speed: sl.speed || -10 };
}

const WHITE = [1, 1, 1, 1];
const lerp = (a, b, t) => a + (b - a) * t;
// FloatRange.ExpOutLerp: fast at first, settling at the end.
const expOut = (t) => 1 - 2 ** (-10 * clamp01(t));

// The game's player prefab (PoolablePlayer), drawn wherever it's needed: the
// normal body in a player's colours (or a ghost) with what they wear, the
// name under the feet.
class Crew {
	constructor(ctx, def) {
		this.ctx = ctx;
		const s = (this.scene = new UiScene(ctx, def));
		for (const n of s.nodes) if (n.path.startsWith("BodyForms/")) n.on = n.path === "BodyForms/Normal";
		s.show("Names/ColorBlindText", false);
		this.body = s.get("BodyForms/Normal");
		this.name = s.get("Names/NameText_TMP");
		// Where the intro's own players have their names: under the feet, and
		// in front of every body in a line-up (a name is never covered).
		this.name.local = [1, 0, 0, 1, 0, -0.614];
		this.name.dz = -20;
	}

	draw({ m, z = 0, color = 0, look = null, flip = false, ghost = false, name = null, nameColor = WHITE, alpha = 1 }) {
		const { body, scene } = this, colors = colorsOf(color);
		Object.assign(body, colors);
		dress(scene, "", look, colors, { flip, ghost, alpha: alpha * (ghost ? 0.5 : 1) });
		body.sprite = ghost ? "ghost0001" : undefined;
		body.local = flip ? [-1, 0, 0, 1, 0, 0] : undefined;
		body.color = [1, 1, 1, alpha * (ghost ? 0.5 : 1)];
		scene.show("Names", !!name);
		if (name) { this.name.text = name; this.name.color = [nameColor[0], nameColor[1], nameColor[2], alpha]; }
		scene.draw({ m, z });
	}
}

// Players lined up as IntroCutscene and EndGameManager place them: the first
// in front in the middle, then alternating left and right, each pair further
// back, higher, closer together and smaller (eight places deep).
function lineup(crew, list, { z = -2, size = 0.9, alpha = 1 } = {}) {
	const depth = 8;
	list.forEach((p, i) => {
		const side = i % 2 === 0 ? -1 : 1, k = (i + 1) >> 1, t = k / depth;
		const scale = lerp(1, 0.65, t) * size;
		const x = side * k * lerp(1, 0.75, t) * size, y = lerp(-1.125, 0, k / (depth - 1)) * size;
		crew.draw({ m: [scale, 0, 0, scale, x, y], z: z + (i === 0 ? -8 : -1 + k * 0.01), color: p.color, look: p.look, flip: i % 2 === 0, ghost: p.ghost, name: p.name, nameColor: p.nameColor, alpha });
	});
}

// Black, with the team colour's glow band where the players stand
// (BackgroundBar: full width, 2 high, centred 0.68 below the middle).
function backdrop(ctx, color, { band = true } = {}) {
	const { gfx } = ctx, g = gradients(gfx), v = gfx.hudView;
	gfx.sprite(g.square, { hud: true, m: [v.halfW * 2 + 1, 0, 0, v.halfH * 2 + 1, 0, 0], z: 20, tint: pack(BLACK) });
	if (band) gfx.sprite(g.band, { hud: true, m: [v.halfW * 2, 0, 0, 2, 0, -0.68], z: 1, tint: pack([color[0], color[1], color[2], 0.8]) });
}

// FrontMost: black over everything, fading out as a screen begins.
function fadeIn(ctx, a) {
	if (a <= 0) return;
	const { gfx } = ctx, g = gradients(gfx), v = gfx.hudView;
	gfx.sprite(g.square, { hud: true, m: [v.halfW * 2 + 1, 0, 0, v.halfH * 2 + 1, 0, 0], z: -40, tint: pack([0, 0, 0, clamp01(a)]) });
}

// ---- intro: "Crewmate"/"Impostor", then the role ----
// The "Shhhhh!" emblem (ShhhBehaviour, HudManager.ShowEmblem) on black: the
// rays turn, the hand comes up to the lips and the words rise into place,
// landing on the round-start stinger's hit, then a pulse and a hold. That
// the hand and words move together after the delay (and the words fade in
// as they rise) is a guess fitted to that hit; its code isn't in the export.
const MASK_R = 2.5; // the emblem's mask (no_bg, 5 units across)

class Shhh {
	constructor(ctx, def) {
		this.ctx = ctx;
		this.s = new UiScene(ctx, def);
		this.s.root.on = true;
		this.V = ctx.A.manifest.values.shhh;
		this.length = shhhLength(ctx.A.manifest.values);
	}

	draw(t) {
		const { s, V } = this;
		if (!V) return;
		const lerp2 = (r, k) => [lerp(r[0][0], r[1][0], k), lerp(r[0][1], r[1][1], k)];
		const bg = s.get("no_bg"), hand = s.get("no_hand"), words = s.get("no_shhh");
		bg.local = rot((V.rotate * t * Math.PI) / 180);
		const u = clamp01((t - V.delay) / V.duration), w = clamp01((t - V.delay) / V.textDuration);
		const [hx, hy] = lerp2(V.hand, curveAt(V.curves.position, u)), turn = (lerp(V.handTurn[0], V.handTurn[1], curveAt(V.curves.rotation, u)) * Math.PI) / 180;
		hand.local = [...rot(turn).slice(0, 4), hx, hy];
		const [tx, ty] = lerp2(V.text, curveAt(V.curves.text, w));
		words.local = [1, 0, 0, 1, tx, ty];
		words.color = [1, 1, 1, clamp01(w * 2)];
		// The pulse once both land.
		const p = (t - V.delay - Math.max(V.duration, V.textDuration)) / V.pulse[0], k = p > 0 && p < 1 ? 1 + V.pulse[1] * Math.sin(p * Math.PI) : 1;
		backdrop(this.ctx, BLACK, { band: false });
		s.draw({ m: [k, 0, 0, k, 0, 0], z: -10 });
		// The hand only inside the circle (the emblem's SpriteMask is the rays' circle).
		const r = MASK_R * k * 2;
		this.ctx.gfx.sprite(gradients(this.ctx.gfx).ring, { hud: true, m: [r, 0, 0, r, 0, 0], z: hand.wz - 0.5, tint: pack(BLACK) });
	}
}

export class Intro {
	static async load(ctx) {
		const [def, crew, shhh] = await Promise.all([ctx.A.screen("intro"), ctx.A.screen("poolablePlayer"), ctx.A.screen("shhh")]);
		return new Intro(ctx, def, new Crew(ctx, crew), new Shhh(ctx, shhh));
	}
	constructor(ctx, def, crew, shhh) { this.ctx = ctx; this.def = def; this.crew = crew; this.shhh = shhh; this.on = false; }

	// team: players to line up, you first; imp: you're an impostor; count:
	// how many impostors there are. length: seconds, the emblem's included.
	// role: your role (values.roles): its name, blurb and reveal sound.
	start({ team, imp, count, length, role = null }) {
		const { A } = this.ctx, s = (this.scene = new UiScene(this.ctx, this.def));
		for (const n of s.nodes) if (/PoolablePlayer|HnS|HideAndSeek|Background|Foreground|FrontMost/.test(n.n) && n !== s.root) n.on = false;
		const color = imp ? IMPOSTOR_RED : CREW_BLUE;
		s.text("TeamTitle_TMP", A.str(imp ? 80 : 79)).color = color;
		s.text("ImpostorText_TMP", count === 1 ? A.str(77) : A.str(78, count));
		s.show("ImpostorText_TMP", !imp);
		s.get("Role Intro/YouAreText").color = color;
		s.text("Role Intro/RoleText_TMP", A.str(role?.name ?? (imp ? 80 : 79))).color = color;
		s.text("Role Intro/RoleBlurb", A.str(role?.blurb ?? (imp ? 1510 : 1509))).color = color;
		this.roleSound = role?.intro || (imp ? sfx(this.ctx).roleImp : sfx(this.ctx).roleCrew);
		this.team = team;
		this.imp = imp;
		this.length = length;
		this.t = 0;
		this.on = true;
		this.ctx.sound?.(sfx(this.ctx).intro); // IntroCutscene.IntroStinger
		this.roleSaid = false;
	}

	step(dt) {
		if (!this.on) return;
		if ((this.t += dt) >= this.length) this.on = false;
		// The role comes up with its RoleBehaviour.IntroSound.
		const e = this.shhh.length;
		if (!this.roleSaid && this.t >= e + (this.length - e) * 0.5) {
			this.roleSaid = true;
			this.ctx.sound?.(this.roleSound);
		}
	}

	draw() {
		if (!this.on) return;
		if (this.t < this.shhh.length) return this.shhh.draw(this.t);
		const s = this.scene, t = this.t - this.shhh.length, L = this.length - this.shhh.length;
		const roleAt = L * 0.5; // the team, then the role
		const role = t >= roleAt, local = role ? t - roleAt : t, part = role ? L - roleAt : roleAt;
		const color = this.imp ? IMPOSTOR_RED : CREW_BLUE;
		// Each part fades in from black (FrontMost) and the words fade up
		// (ExpOutLerp); the end fades back to black.
		const num = local / part, a = expOut(num);
		backdrop(this.ctx, color, { band: !role });
		s.show("TeamTitle_TMP", !role).show("ImpostorText_TMP", !role && !this.imp);
		s.show("Role Intro/YouAreText", role).show("Role Intro/RoleText_TMP", role).show("Role Intro/RoleBlurb", role);
		for (const path of ["TeamTitle_TMP", "Role Intro/YouAreText", "Role Intro/RoleText_TMP", "Role Intro/RoleBlurb"]) {
			const n = s.get(path);
			n.color = [n.color[0], n.color[1], n.color[2], a];
		}
		s.draw({ z: -10 });
		if (role) this.crew.draw({ m: [0.9, 0, 0, 0.9, 0, -1], z: -5, color: this.team[0]?.color, look: this.team[0]?.look, flip: true });
		else lineup(this.crew, this.team, { z: -5 });
		fadeIn(this.ctx, Math.max(1 - num * 3, t > L - 0.5 ? (t - (L - 0.5)) / 0.5 : 0));
	}
}

// ---- the meeting alert: "EMERGENCY MEETING" or "DEAD BODY REPORTED" ----
export class Alert {
	static async load(ctx) {
		const [emergency, report, lines] = await Promise.all([ctx.A.screen("emergency"), ctx.A.screen("report"), speedLines(ctx.A, ctx.gfx).catch(() => null)]);
		return new Alert(ctx, { emergency, report }, lines);
	}
	constructor(ctx, defs, lines) { this.ctx = ctx; this.defs = defs; this.lines = lines; this.on = false; }

	start({ report, color, length }) {
		const s = (this.scene = new UiScene(this.ctx, report ? this.defs.report : this.defs.emergency));
		const parent = report ? "ReportBody" : "EmergencyParent";
		s.show(report ? "ClassicReportBody" : "ClassicEmergency", false);
		const crew = s.get(parent + "/killstabplayerstill");
		Object.assign(crew, colorsOf(color));
		if (!report) Object.assign(s.get(parent + "/killstabplayerstill/Hand"), colorsOf(color));
		this.parent = parent;
		this.report = report;
		this.length = length;
		this.t = 0;
		this.on = true;
		this.ctx.sound?.(report ? sfx(this.ctx).report : sfx(this.ctx).emergency);
	}

	step(dt) { if (this.on && (this.t += dt) >= this.length) this.on = false; }

	draw() {
		if (!this.on) return;
		const { A, gfx } = this.ctx, s = this.scene, v = gfx.hudView, g = gradients(gfx);
		const k = curveAt(A.manifest.values.curves?.crewSlide, clamp01(this.t / this.length));
		// Black, and over the top part (SpeedLines) dark red with red lines
		// streaming past.
		gfx.sprite(g.square, { hud: true, m: [v.halfW * 2 + 1, 0, 0, v.halfH * 2 + 1, 0, 0], z: 31, tint: pack(BLACK) });
		const sl = this.lines, area = s.get(this.parent + "/SpeedLines").m;
		if (sl) {
			const W = v.halfW * 2 + 1, H = area[3], y = area[5];
			gfx.sprite(g.square, { hud: true, m: [W, 0, 0, H, 0, y], z: 30, tint: pack([sl.base[0], sl.base[1], sl.base[2], 0.6]) });
			const u = (((-this.t * sl.speed * 0.025) % 0.5) + 0.5) % 0.5;
			gfx.sprite({ tex: sl.tex, u0: u, v0: 0, u1: u + 0.5, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 }, { hud: true, m: [W, 0, 0, H, 0, y], z: 29, tint: pack([sl.line[0], sl.line[1], sl.line[2], 1]) });
		}
		// The words come in from the left, the crewmate from the right: each
		// from just off its screen edge (AspectPosition) across to the same
		// spot mirrored, slowing through the middle (CrewmateSlide).
		for (const n of [s.get(this.parent + "/Text (TMP)"), s.get(this.parent + "/killstabplayerstill")]) {
			n.local = null;
			const p = s.place(n);
			n.local = [p[0], p[1], p[2], p[3], p[4] * (1 - 2 * k), p[5]];
		}
		s.draw({ z: 0 });
	}
}

// ---- the kill, as the victim sees it ----
const KILLS = ["killStab", "killNeck", "killTongue"];
// A Viper's victim sees the acid instead (its screen's length).
const VIPER_KILL = "mg:KillViperAnimation", VIPER_LENGTH = 2.5;
export class KillOverlay {
	static async load(ctx) {
		const defs = {};
		await Promise.all(["killOverlay", ...KILLS, VIPER_KILL].map(async (k) => { defs[k] = await ctx.A.screen(k).catch(() => null); }));
		return new KillOverlay(ctx, defs);
	}
	constructor(ctx, defs) { this.ctx = ctx; this.defs = defs; this.on = false; }

	// kind: the kill's screen (a random one of the three if none).
	start({ killer, victim, length = 2.2, kind = null }) {
		if (!kind || !this.defs[kind]) kind = KILLS[Math.floor(Math.random() * KILLS.length)];
		else if (kind === VIPER_KILL) length = VIPER_LENGTH;
		this.frame = new UiScene(this.ctx, this.defs.killOverlay);
		this.frame.show("QuadParent", true);
		this.frame.get("FullScreen").on = false;
		const s = (this.scene = new UiScene(this.ctx, this.defs[kind]));
		for (const n of s.nodes) {
			if (/\/(Horse|Seeker|LongBoiBody|Classic)$/.test(n.path) || /Names|Cosmetics/.test(n.n)) n.on = false;
			if (n.anim) n.t0 = 0;
		}
		// (only the parts drawn with the player material: not the acid, a knife...)
		const paint = (who, color) => { for (const n of s.nodes) if (n.path.startsWith(who + "/") && n.sr?.pm) Object.assign(n, colorsOf(color)); };
		paint("Impostor", killer);
		paint("Victim", victim);
		const k = sfx(this.ctx).killAnims?.[kind.replace(":", "_")] || {};
		this.ctx.sound?.(k.stinger);
		// The Viper's screen sounds as its clips go (spit, splash, thud).
		this.cues = kind === VIPER_KILL ? [...(sfx(this.ctx).viperKill || [])] : [];
		this.viper = kind === VIPER_KILL;
		if (!this.cues.length) this.ctx.sound?.(k.sfx);
		this.length = length;
		this.t = 0;
		this.on = true;
	}

	step(dt) {
		if (!this.on) return;
		this.t += dt;
		this.scene.t = this.t;
		// The Viper's acid flying and the splash (their clips under each body).
		if (this.viper) {
			const c = this.ctx.A.manifest.values.clips || {};
			this.scene.animate(c.viperKillImp, this.t, "Impostor/BodyForms/Normal");
			this.scene.animate(c.viperKillVictim, this.t, "Victim/BodyForms/Normal");
		}
		while (this.cues?.length && this.t >= this.cues[0][0]) this.ctx.sound?.(this.cues.shift()[1]);
		if (this.t >= this.length) this.on = false;
	}

	draw() {
		if (!this.on) return;
		const v = this.ctx.gfx.hudView, g = gradients(this.ctx.gfx);
		// A red flash, then the flames behind the two of them.
		const flash = clamp01(1 - this.t / 0.25);
		if (flash > 0) this.ctx.gfx.sprite(g.square, { hud: true, m: [v.halfW * 2 + 1, 0, 0, v.halfH * 2 + 1, 0, 0], z: -60, tint: pack([1, 0, 0, flash * 0.8]) });
		this.frame.draw({ z: -40 });
		// The kill itself goes in the overlay (as its child in the game), in front of the flames.
		this.scene.draw({ z: -40 + (this.frame.root.z || 0) });
	}
}

// ---- the ejection (SkeldExileCutscene; MiraExileCutscene, PbExileCutscene) ----
// The Skeld: the crewmate drifts across the stars, spinning. MIRA HQ: across
// the sky over two banks of clouds drifting by (CloudGenerator). Polus: they
// drop from the top into the lava (its two waving layers, ColorWave), it
// splashes (Sploosher) and bubbles.
const LAVA_TOP = -1.75; // Polus: the player's hidden once this far down (the lava's Sprite Mask top)
const DROP = [5, -2.81]; // Polus: from the player's own y to PbExileController.BOTTOM_Y (its sign: MY GUESS)
export class Exile {
	static async load(ctx) {
		const V = ctx.A.manifest.values, ships = V.exileShips || {};
		const defs = { SkeldShip: await ctx.A.screen("exile") };
		for (const [name, e] of Object.entries(ships)) defs[name] = await ctx.A.screen(e.screen).catch(() => null);
		return new Exile(ctx, defs);
	}
	constructor(ctx, defs) { this.ctx = ctx; this.defs = defs; this.def = defs.SkeldShip; this.on = false; }

	// player: { color, look } or null (no one); text: the line typed out; sub: the
	// impostors-left line (or null); ship: the ship's name (SkeldShip, MiraShip, PolusShip).
	start({ player, text, sub, length, ship = "SkeldShip" }) {
		const V = this.ctx.A.manifest.values;
		this.kind = this.defs[ship] && V.exileShips?.[ship] ? ship : "SkeldShip";
		this.ship = V.exileShips?.[this.kind] || null;
		const s = (this.scene = new UiScene(this.ctx, this.defs[this.kind]));
		s.show("ExilePoolablePlayer/Names", false);
		for (const n of s.nodes) if (/\/BodyForms\/(?!Normal$)/.test(n.path)) n.on = false;
		const body = s.get("ExilePoolablePlayer");
		body.on = !!player;
		if (player) {
			const colors = colorsOf(player.color);
			Object.assign(s.get("ExilePoolablePlayer/BodyForms/Normal"), colors);
			dress(s, "ExilePoolablePlayer", player.look, colors, { eject: true });
		}
		s.show("ExilePoolablePlayer/HandSlot", false);
		s.show("ImpostorText_TMP", false);
		this.player = player;
		this.text = text;
		this.sub = sub;
		this.length = length;
		this.duration = this.ship?.duration ?? V.exile?.duration ?? 5;
		this.lerp = this.ship?.lerp || V.curves?.exileLerp;
		this.stars = this.kind === "SkeldShip" ? makeStars() : null;
		this.clouds = this.kind === "MiraShip" ? makeClouds(this.ctx, s) : null;
		this.lava = this.kind === "PolusShip" ? (this.ship.lava || []).map(lavaPart) : null;
		this.splashed = false;
		this.spin = 0;
		this.t = 0;
		this.on = true;
		this.ctx.sound?.(sfx(this.ctx).exileEject);
	}

	step(dt) {
		if (!this.on) { this.typing?.stop(); this.typing = null; return; }
		this.t += dt;
		// TextSound loops while the words type out.
		const num = this.t / this.duration, typing = num >= 0.3 && num < 0.6 && this.text.length > 0;
		if (typing && !this.typing) this.typing = this.ctx.sound?.(this.ship?.text || sfx(this.ctx).exileText, { loop: true });
		else if (!typing && this.typing) { this.typing.stop(); this.typing = null; }
		// StarGen: they drift right at their own rates, wrapping round.
		if (this.stars) for (const st of this.stars) { st.x += st.rate * dt; if (st.x > 4) st.x -= 8; }
		if (this.clouds) for (const bank of this.clouds) for (const c of bank.list) { c.x += bank.dx * c.rate * dt; if (c.x < -bank.half) c.x += bank.half * 2; }
		// The player spins fast, slowing down: (t + 0.75) * 25 / e^(0.75t + 1)
		// degrees a frame at 30 frames a second.
		this.spin += ((this.t + 0.75) * 25) / Math.exp(this.t * 0.75 + 1) * 30 * dt * (Math.PI / 180);
		if (this.t >= this.length) this.on = false;
	}

	draw() {
		if (!this.on) return;
		const { gfx } = this.ctx, s = this.scene, v = gfx.hudView, g = gradients(gfx);
		const k = curveAt(this.lerp, clamp01(this.t / this.duration));
		const body = s.get("ExilePoolablePlayer");
		if (this.stars) {
			// The stars go between the prefab's black (Fullscreen) and the player
			// (the Stars object's depth, under a root at -50).
			for (const st of this.stars) gfx.sprite(g.dot, { hud: true, m: [st.r * 2, 0, 0, st.r * 2, st.x * (v.halfW / 3.5), st.y], z: -46, tint: pack([1, 1, 1, st.a]) });
		}
		if (this.clouds) for (const bank of this.clouds) for (const c of bank.list) {
			if (!c.s) continue;
			gfx.sprite(c.s, { hud: true, m: [c.size * c.flip, 0, 0, c.size, c.x, bank.y + c.y], z: bank.z + c.z });
		}
		if (this.kind === "PolusShip") {
			// Dropped from the top into the lava; a splash as they go in.
			const y = DROP[0] + (DROP[1] - DROP[0]) * k;
			body.local = mul([1, 0, 0, 1, body.m[4], y], rot(this.spin, body.m[0]));
			body.on = !!this.player && y > LAVA_TOP;
			if (this.player && !this.splashed && y <= LAVA_TOP) {
				this.splashed = true;
				this.ctx.sound?.(this.ship.splash);
				if (this.ship.sploosh) s.play("Sploosher", this.ship.sploosh);
			}
			for (const p of this.lava) drawLava(gfx, p, this.t);
		} else {
			// The crewmate drifts across from just off one side to just off
			// the other (LerpCurve over Duration), spinning.
			const x = -v.halfW - 1 + (2 * v.halfW + 2) * k;
			body.local = mul([1, 0, 0, 1, x, body.m[5]], rot(this.spin, body.m[0]));
		}
		// The words type out between 30% and 60% of the way through; then
		// the impostors-left line.
		const num = this.t / this.duration, shown = Math.floor(clamp01((num - 0.3) / 0.3) * this.text.length);
		s.text("StatusText_TMP", this.text.slice(0, shown));
		const subOn = this.sub && num >= 0.6;
		s.show("ImpostorText_TMP", !!subOn);
		if (subOn) s.text("ImpostorText_TMP", this.sub);
		s.draw({ z: 0 });
	}
}

// MIRA HQ's clouds (CloudGenerator): NumClouds of its four pictures, sizes
// and rates in its ranges, spread over 2 x Length along Direction and Width
// across it, drifting along it. (How fast a Rate moves them: MY GUESS.)
const CLOUD_BANKS = [
	{ node: "BackgroundClouds", n: 500, length: 7, width: 2, dx: -0.75, depth: 13.8 },
	{ node: "ForegroundClouds", n: 300, length: 7, width: 3, dx: -1.77, depth: 0 },
];
const CLOUD_SPEED = 3.5;
function makeClouds(ctx, s) {
	const A = ctx.A, sprites = (A.manifest.values.exileShips?.MiraShip?.clouds || []).map((k) => A.sprite(k)).filter(Boolean);
	return CLOUD_BANKS.map((b) => {
		const n = s.get(b.node), half = b.length;
		const list = [];
		for (let i = 0; i < b.n; i++) list.push({ x: (Math.random() * 2 - 1) * half, y: (Math.random() - 0.5) * b.width, z: b.depth ? Math.random() * 0.01 : 0, size: 0.75 + Math.random() * 0.25, rate: (0.15 + Math.random() * 0.05) * CLOUD_SPEED, flip: Math.random() < 0.5 ? -1 : 1, s: sprites[i % (sprites.length || 1)] });
		return { list, half, dx: b.dx, y: n?.m?.[5] ?? 0, z: -50 + (n?.z ?? 0) };
	});
}

// Polus's lava: a mesh in one colour whose top waves (ColorWave: each
// vertex up and down by Mag x sin(x x Freq + time x Speed), more toward the
// top: MY GUESS at the shader's sum).
function lavaPart(l) {
	const ys = l.pts.filter((_, i) => i % 2), lo = Math.min(...ys), hi = Math.max(...ys);
	return { l, lo, hi, z: l.n === "Yellow" ? -49 : -48, y: l.n === "Yellow" ? -3.11 : -2.35, tris: new Float32Array(l.idx.length * 4), cols: new Uint32Array(l.idx.length) };
}
function drawLava(gfx, p, t) {
	const { l } = p, [r, g, b, a] = l.pal[0], col = ((a << 24) | (b << 16) | (g << 8) | r) >>> 0, w = l.wave;
	for (let k = 0; k < l.idx.length; k++) {
		const v = l.idx[k], x = l.pts[v * 2], y = l.pts[v * 2 + 1], up = p.hi > p.lo ? (y - p.lo) / (p.hi - p.lo) : 1;
		p.tris[k * 4] = x;
		p.tris[k * 4 + 1] = y + w.mag * Math.sin(x * w.freq + t * w.speed) * up;
		p.cols[k] = col;
	}
	gfx.sprite({ tex: null, tris: p.tris, vcolors: p.cols }, { hud: true, m: [1, 0, 0, 1, 0, p.y], z: p.z });
}

function makeStars() {
	const out = [];
	// StarGen: 200 stars over 8 x 7 units, radius up to 0.05, rates 0.25-1.
	for (let i = 0; i < 200; i++) out.push({ x: Math.random() * 8 - 4, y: Math.random() * 7 - 3.5, r: 0.01 + Math.random() * 0.04, rate: 0.25 + Math.random() * 0.75, a: 1 });
	return out;
}

// ---- the end: Victory or Defeat (EndGameManager) ----
export class EndScreen {
	static async load(ctx) {
		const [def, nav, crew] = await Promise.all(["end", "endNav", "poolablePlayer"].map((k) => ctx.A.screen(k)));
		return new EndScreen(ctx, def, nav, new Crew(ctx, crew));
	}
	constructor(ctx, def, nav, crew) { this.ctx = ctx; this.def = def; this.navDef = nav; this.crew = crew; this.on = false; }

	// won: this player's side won; crew: the crew won; winners: [{ color,
	// ghost, name, imp }] with you first if you're among them. onPlayAgain /
	// onQuit: the buttons that come up after a moment.
	start({ won, crew, winners, onPlayAgain, onQuit, disconnect = false }) {
		const { A } = this.ctx, s = (this.scene = new UiScene(this.ctx, this.def));
		const S = sfx(this.ctx);
		this.ctx.sound?.(disconnect ? S.victoryDisconnect : crew ? S.victoryCrew : S.victoryImp);
		for (const path of ["FrontMost", "ForegroundFade", "BackgroundBar", "BackgroundLayer"]) s.show(path, false);
		// Victory in blue (the scene's own colour) or Defeat in red; the glow
		// band behind the winners matches.
		const title = s.text("WinText_TMP", A.str(won ? 81 : 82));
		if (!won) title.color = IMPOSTOR_RED;
		this.title = title;
		this.color = won ? CREW_BLUE : IMPOSTOR_RED;
		// Impostors who won have their names under them, in red.
		this.winners = winners.map((p) => ({ ...p, name: !crew && p.imp ? p.name : null, nameColor: IMPOSTOR_RED }));
		const nav = (this.nav = new UiScene(this.ctx, this.navDef));
		for (const n of nav.nodes) if (n.n === "InputDisplayGlyph") n.on = false;
		nav.get("PlayAgainButton").click = () => onPlayAgain?.();
		nav.get("ExitGameButton").click = () => onQuit?.();
		this.t = 0;
		this.on = true;
	}

	step(dt) { if (this.on) this.t += dt; }

	// The buttons, hidden while waiting to go back to the lobby.
	set buttons(on) { this.hideButtons = !on; }

	draw() {
		if (!this.on) return;
		const s = this.scene, num = Math.min(1, this.t / 3);
		backdrop(this.ctx, this.color);
		// CoBegin: the title fades up while easing down into place (its top
		// from 2.7 to 2.4), the black lifts in the first second.
		const tm = this.title.m;
		this.title.local = [tm[0], tm[1], tm[2], tm[3], tm[4], 2.7 - num * 0.3];
		const c = this.title.color || this.title.tx.c;
		this.title.color = [c[0], c[1], c[2], expOut(num)];
		s.draw({ z: -10 });
		lineup(this.crew, this.winners, { z: -5 });
		const navOn = this.t >= 3 && !this.hideButtons;
		this.nav.show("PlayAgainButton", navOn).show("ExitGameButton", navOn);
		this.nav.draw({ z: -20 });
		fadeIn(this.ctx, 1 - num * 3);
	}

	click(x, y) {
		if (!this.on) return false;
		this.nav.hit(x, y)?.click();
		return true;
	}

	close() { this.on = false; }
}
