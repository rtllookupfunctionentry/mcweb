// Screens tied to a ship's systems on MIRA HQ and Polus: MIRA's comms
// keypads (AuthGame), its door log (SecurityLogGame), Polus's cameras
// (PlanetSurveillanceMinigame) and its door panels (DoorBreakerGame).
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";
import { dressPlayer } from "../meeting.js";
import { COLORS } from "../players.js";
import { pack } from "../text.js";
import { HQ_ACTIVE } from "../sabrules.js";
import { roomName } from "../tasks.js";

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const WHITE_QUAD = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };

// ---- MIRA HQ comms (AuthGame) ----
// Both keypads show the same code; type it and press the tick. A keypad
// that took the code stays done for 10 s (its timer bar runs down, our
// light green); once both are done at once, comms is back. The other
// keypad's state is written under it ("Office ACTIVE" / "Comms NOT ACTIVE").
// MIRA's keypads: console 0 is Comms', 1 is the Office's (by where they are).
const OTHER = { 0: { ok: 171, on: 173, off: 175 }, 1: { ok: 172, on: 174, off: 176 } };
const BAD = 384, OK = 387;
const MAX_DIGITS = 5;
const WAIT = 0.1;
const RED = [1, 0, 0, 1], GREEN = [0, 1, 0, 1]; // the lights (set in code: MY GUESS)

class AuthGame extends Minigame {
	begin() {
		const f = this.f;
		this.clue = this.node(f.TargetText);
		this.display = this.node(f.NumberText);
		this.other = this.node(f.OtherStatusText);
		this.our = this.node(f.OurLight);
		this.their = this.node(f.TheirLight);
		this.bar = this.node(f.TimeBar);
		this.barM = this.bar?.m ? [...this.bar.m] : null;
		this.accept = this.s.get("admin_keypad_check");
		this.clear = this.s.get("admin_keypad_x");
		this.digits = [];
		for (let i = 1; i <= 10; i++) this.digits.push(this.s.get(`reactorButton${String(i).padStart(2, "0")}`));
		for (const n of this.s.nodes) if (/^ControllerHighlight/.test(n.n)) n.on = false;
		this.typed = "";
		this.animating = false;
		this.display.text = "";
	}

	get active() { return this.app.sab?.k === "comms"; }
	get mine() { return this.app.sab?.activeLeft?.(this.consoleId) || 0; }
	get theirs() { return this.app.sab?.activeLeft?.(this.consoleId ? 0 : 1) || 0; }

	grab() { return [...this.digits, this.clear, this.accept]; }

	release(x, y, held) {
		if (!held || this.state !== "open" || !this.s.contains(held, x, y + this.y)) return;
		const i = this.digits.indexOf(held);
		if (i >= 0) this.press1((i + 1) % 10);
		else if (held === this.clear) { if (!this.animating) { this.typed = ""; this.display.text = ""; } this.sound(this.f.ButtonSound); }
		else if (held === this.accept && !this.animating) this.start(this.enter());
	}

	press1(d) {
		if (this.animating) return;
		this.sound(this.f.ButtonSound);
		if (this.typed.length >= MAX_DIGITS) return;
		this.typed += d;
		this.display.text = this.typed;
	}

	*enter() {
		this.animating = true;
		const right = this.typed !== "" && Number(this.typed) === this.app.sab?.code;
		this.sound(right ? this.f.AcceptSound : this.f.RejectSound);
		if (right && this.active) this.app.fix?.({ k: "comms", c: this.consoleId, code: Number(this.typed) });
		const word = this.str(right ? OK : BAD);
		for (let k = 0; k < 3; k++) {
			this.display.text = word;
			yield WAIT;
			this.display.text = "";
			yield WAIT;
		}
		this.typed = "";
		this.animating = false;
	}

	update() {
		const sab = this.app.sab, code = sab?.code;
		this.clue.text = code != null ? String(code).padStart(MAX_DIGITS, "0") : "";
		const o = OTHER[this.consoleId] || OTHER[0];
		const mine = this.mine, theirs = this.theirs;
		if (!this.active) {
			this.other.text = this.str(o.ok);
			if (this.our) this.our.color = GREEN;
			if (this.their) this.their.color = GREEN;
			if (this.state === "open") this.closeSoon(0.75);
		} else {
			this.other.text = this.str(theirs > 0 ? o.on : o.off);
			if (this.our) this.our.color = mine > 0 ? GREEN : RED;
			if (this.their) this.their.color = theirs > 0 ? GREEN : RED;
		}
		// The timer bar shrinks from its right while ours stays done.
		if (this.bar && this.barM) {
			const k = Math.max(0, Math.min(1, mine / HQ_ACTIVE)), m = this.barM;
			this.bar.on = k > 0;
			this.bar.local = [m[0] * k, m[1] * k, m[2], m[3], m[4] - (m[0] * (1 - k)) / 2, m[5]];
		}
	}
}
registerMinigame("AuthGame", AuthGame);

// ---- Polus door panels (DoorBreakerGame) ----
// Eight switches, some flipped the wrong way (mirrored: handle on the right);
// flip them all back and the door opens. (Which start down is picked each time: MY GUESS, at least two.)
class DoorBreakerGame extends Minigame {
	begin() {
		this.switches = this.nodes(this.f.Buttons).filter(Boolean).map((n) => ({ n, m: [...n.m], down: false }));
		for (const n of this.s.nodes) if (/^ControllerHighlight/.test(n.n)) n.on = false;
		const order = this.switches.map((_, i) => i).sort(() => Math.random() - 0.5);
		const k = 2 + Math.floor(Math.random() * (this.switches.length - 2));
		for (const i of order.slice(0, k)) this.switches[i].down = true;
		this.room = this.consoleId;
		this.show();
	}

	show() { for (const s of this.switches) s.n.local = s.down ? [-s.m[0], -s.m[1], s.m[2], s.m[3], s.m[4], s.m[5]] : s.m; }

	grab() { return this.switches.map((s) => s.n); }

	press(x, y, node) {
		const s = this.switches.find((q) => q.n === node);
		if (!s || this.state !== "open") return;
		s.down = !s.down;
		this.sound(this.f.FlipSound);
		this.show();
		if (this.switches.every((q) => !q.down)) {
			this.app.openDoor?.(this.room);
			this.closeSoon(0.4);
		}
	}

	update() {
		// Opened some other way (another panel, a meeting): it goes.
		if (this.state === "open" && this.app.doorShut && !this.app.doorShut(this.room)) this.closeSoon(0.4);
	}
}
registerMinigame("DoorBreakerGame", DoorBreakerGame);

// ---- Polus's cameras (PlanetSurveillanceMinigame) ----
// One camera at a time on the big screen, the arrows step through them, a
// dot each (lit for the one shown) and its room's name under it. Comms down:
// static and "[ C O M M S   D I S A B L E D ]".
const TEX_H = 256;
const FILL = [0, 0, 0, 0.5];
const STATIC_A = 0.18;
const DOT_GAP = 0.25; // between the dots (laid out in code: MY GUESS)

class PlanetSurveillanceMinigame extends Minigame {
	begin() {
		const N = this.A.manifest.values.minigames[this.key]?.nodes || {};
		this.port = this.node(this.f.ViewPort);
		this.name = this.node(this.f.LocationName);
		this.sabText = this.node(this.f.SabText);
		this.blink = N[this.f.SabText?.node]?.AlphaBlink;
		this.fill = this.node(this.f.FillQuad);
		this.dotParent = this.node(this.f.DotParent);
		this.left = this.s.get("Viewables/arrow_left");
		this.right = this.s.get("Viewables/arrow_right");
		this.noise = []; // (the side screens' Noise meshes aren't unit quads: left out)
		this.cams = this.app.world?.map.cams || [];
		this.i = 0;
		this.app.camsOn?.(true);
	}

	onClose() { this.app.camsOn?.(false); }

	grab() { return [this.left, this.right].filter(Boolean); }

	press(x, y, node) {
		if (this.state !== "open" || !this.cams.length) return;
		if (node === this.left) this.i = (this.i + this.cams.length - 1) % this.cams.length;
		else if (node === this.right) this.i = (this.i + 1) % this.cams.length;
		else return;
		this.sound(this.f.ChangeSound);
	}

	onKey(code) {
		if (code === "ArrowLeft") return this.press(0, 0, this.left), true;
		if (code === "ArrowRight") return this.press(0, 0, this.right), true;
		return super.onKey(code);
	}

	update() {
		const comms = !!this.app.sab?.comms, cam = this.cams[this.i];
		if (this.sabText) {
			this.sabText.on = comms;
			const b = this.blink;
			if (comms && b) this.sabText.color = [1, 0, 0, (this.t % b.Period) / b.Period < b.Ratio ? b.AlphaRange.max : b.AlphaRange.min];
		}
		// The camera's room by name (the game's own labels are set in code).
		if (this.name) { const room = cam ? this.app.roomAt?.(cam.x, cam.y) : null; this.name.text = room != null ? this.str(roomName(room)) : ""; }
	}

	draw() {
		super.draw();
		if (this.state === "closed") return;
		const gfx = this.app.ui.gfx, comms = !!this.app.sab?.comms;
		if (this.fill?.world) gfx.sprite(WHITE_QUAD, { hud: true, m: this.fill.world, z: this.s.root.wz + 1, tint: pack(FILL) });
		const n = this.port, cam = this.cams[this.i];
		if (n?.world) {
			if (comms || !cam) this.drawStatic(gfx, n);
			else {
				const aspect = Math.hypot(n.world[0], n.world[1]) / Math.hypot(n.world[2], n.world[3]) || cam.aspect || 1;
				const w = Math.round(TEX_H * aspect), rt = gfx.target("pcam", w, TEX_H);
				const [vx, vy] = cam.view || [cam.x, cam.y];
				const view = { x: vx + cam.offset[0], y: vy + cam.offset[1], halfH: cam.size, halfW: cam.size * aspect };
				gfx.drawInto(rt, view, () => this.app.drawWorld?.(gfx));
				gfx.sprite({ tex: rt, u0: 0, v0: 1, u1: 1, v1: 0, w: 1, h: 1, px: 0.5, py: 0.5 }, { hud: true, m: n.world, z: n.wz });
			}
		}
		for (const q of this.noise) if (q.world) this.drawStatic(gfx, q);
		// The dots, one per camera, centred on their parent.
		const dp = this.dotParent;
		if (dp?.world) {
			const on = this.A.sprite(this.f.DotEnabled?.sprite), off = this.A.sprite(this.f.DotDisabled?.sprite);
			for (let k = 0; k < this.cams.length; k++) {
				const s = k === this.i ? on : off;
				if (!s) continue;
				gfx.sprite(s, { hud: true, m: mul(dp.world, [1, 0, 0, 1, (k - (this.cams.length - 1) / 2) * DOT_GAP, 0]), z: dp.wz - 0.1 });
			}
		}
	}

	drawStatic(gfx, n) {
		const tex = gfx.noise(), m = n.world;
		const k = gfx.canvas.height / (gfx.hudView.halfH * 2);
		const u = Math.random(), v = Math.random();
		const s = { tex, u0: u, v0: v, u1: u + (Math.hypot(m[0], m[1]) * k) / tex.w, v1: v + (Math.hypot(m[2], m[3]) * k) / tex.h, w: 1, h: 1, px: 0.5, py: 0.5 };
		gfx.sprite(s, { hud: true, m, z: n.wz, tint: pack([1, 1, 1, STATIC_A]) });
	}
}
registerMinigame("PlanetSurveillanceMinigame", PlanetSurveillanceMinigame);

// ---- MIRA HQ's door log (SecurityLogGame) ----
// Who passed which of the three sensors (North, Southeast, Southwest), the
// newest on top, a bar each (LogEntryBar: their crewmate, "{colour}" on the
// sensor's own coloured bar), scrolling when they don't fit. Comms down:
// "[ C O M M S   D I S A B L E D ]" and nothing else.
const LOC_STR = [201, 202, 203];
const PASSED = 177; // "{0} passed the {1} sensor"

class SecurityLogGame extends Minigame {
	static async extras(A, def) { return def.pool?.Prefab?.screen ? { entry: await A.screen("mg:" + def.pool.Prefab.screen).catch(() => null) } : {}; }

	begin() {
		this.sabText = this.node(this.f.SabText);
		this.inner = this.node(this.f.EntryPool);
		this.scroll = 0;
		this.rows = new Map(); // log entry -> its bar
	}

	bar(e) {
		let r = this.rows.get(e);
		if (r || !this.extras?.entry) return r;
		const s = new UiScene(this.app.ui, this.extras.entry);
		const p = this.app.playerInfo?.(e.id) || { color: e.color ?? 0 };
		const pp = s.nodes.find((n) => n.n === "PoolablePlayer");
		if (pp) { dressPlayer(s, pp.path, p.color, { look: p.look }); s.show(pp.path + "/Names", false); }
		for (const n of s.nodes) if (/ColorBlind|PlayerLevel/.test(n.n)) n.on = false;
		const bg = s.nodes.find((n) => n.sr && n !== pp && !n.path.includes("PoolablePlayer"));
		const loc = this.f.LocationBgs?.[e.at]?.sprite;
		if (bg && loc) bg.sprite = this.A.sprite(loc);
		const txt = s.nodes.find((n) => n.tx && !n.path.includes("PoolablePlayer"));
		const colour = COLORS[p.color]?.[0] ?? "";
		if (txt) txt.text = typeof colour === "number" ? this.str(colour) : String(colour || "");
		this.rows.set(e, (r = { s, txt, e }));
		return r;
	}

	onKey(code) {
		if (code === "ArrowUp") { this.scroll = Math.max(0, this.scroll - this.f.EntryHeight); return true; }
		if (code === "ArrowDown") { this.scroll += this.f.EntryHeight; return true; }
		return super.onKey(code);
	}

	wheel(dy) { this.scroll = Math.max(0, this.scroll + Math.sign(dy) * this.f.EntryHeight); }

	update() {
		if (this.sabText) this.sabText.on = !!this.app.sab?.comms;
	}

	draw() {
		super.draw();
		if (this.state === "closed" || this.app.sab?.comms) return;
		const inner = this.inner;
		if (!inner?.world) return;
		const log = (this.app.doorLog?.() || []).slice().reverse();
		const H = this.f.EntryHeight || 0.5, fit = Math.floor((this.f.ScreenHeight || 4.9) / H);
		this.scroll = Math.min(this.scroll, Math.max(0, (log.length - fit) * H));
		const first = Math.floor(this.scroll / H);
		for (let i = first; i < Math.min(log.length, first + fit); i++) {
			const r = this.bar(log[i]);
			if (!r) continue;
			r.s.draw({ m: mul(inner.world, [1, 0, 0, 1, 0, -(i - first) * H]), z: inner.wz - 0.5 });
		}
	}
}
registerMinigame("SecurityLogGame", SecurityLogGame);

export { LOC_STR, PASSED };
