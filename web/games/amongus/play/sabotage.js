// Sabotage as each page sees it (from the host's sab messages, sabrules.js):
// the red flash and alarm of a critical one (HudManager.CoReactorFlash), the
// sabotage's line in the task list, its arrows (red and yellow by turns, like
// the line), the lights
// dimming and coming back (SwitchSystem's Value), doors shutting, and the
// cooldowns on the impostors' sabotage map.
import { SAB, shipFix } from "./sabrules.js";
import { pack } from "./text.js";

const S = { reactor: 60, lights: 61, comms: 62, o2: 63 };
const SEISMIC = 246; // "Reset Seismic Stabilizers"
const FLASH = [1, 0, 0, 0.37254903]; // HudManager.FullScreen's colour
const FLASH_S = 1; // on a second, off a second, the alarm each time
const LIGHT_STEP = 0.03, LIGHT_DELTA = 3; // SwitchSystem: 3 of 255 every 0.03 s
const WHITE_QUAD = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };
const CRITICAL = new Set(["reactor", "o2"]);
const BLINK_MS = 500; // the task line and arrows swap red and yellow this often

export class Sabotage {
	// app: { A, sound(key, opts), world }
	constructor(app) {
		this.app = app;
		this.A = app.A;
		this.V = this.A.manifest.values || {};
		this.k = null;
		this.deadline = 0; // ms
		this.coolUntil = performance.now() + SAB.first * 1000;
		this.hands = []; this.pads = []; this.sw = 0; this.ex = 0; this.code = null;
		this.doors = new Map(); // room -> { shut: ms, cool: ms }
		this.light = 255; // SwitchSystem.Value
		this.lightT = 0;
		this.flashT = 0;
		this.flashOn = false;
		this.shutRooms = new Set();
		this.special = new Map((this.V.ship?.special || []).map((t) => [t.type, t]));
		this.FIX = shipFix(this.V.ship);
		// Polus's reactor kind is the seismic stabilizers (its own words).
		this.seismic = this.FIX.reactor === 35;
		this.act = []; // MIRA HQ comms: [console id, s it stays done]
	}

	// The host's state.
	set(m) {
		const now = performance.now();
		const was = this.k;
		this.k = m.k || null;
		this.deadline = m.left != null ? now + m.left * 1000 : 0;
		this.coolUntil = now + (m.cool || 0) * 1000;
		this.hands = m.hands || [];
		this.pads = m.pads || [];
		this.sw = m.sw | 0;
		this.ex = m.ex | 0;
		this.code = m.code;
		this.act = (m.act || []).map(([c, s]) => [c, now + s * 1000]);
		const doors = new Map();
		for (const [room, shut, cool] of m.doors || []) doors.set(room, { shut: now + shut * 1000, cool: now + cool * 1000 });
		this.doors = doors;
		if (CRITICAL.has(this.k) && !CRITICAL.has(was)) { this.flashT = 0; this.flashOn = false; }
		this.updateDoors(now);
	}

	get critical() { return CRITICAL.has(this.k); }
	// No emergency meetings meanwhile (doors don't count).
	get crisis() { return this.k != null; }
	// The red half of the line's and arrows' blink.
	get red() { return Math.floor(performance.now() / BLINK_MS) % 2 === 0; }
	get comms() { return this.k === "comms"; }
	get left() { return this.deadline ? Math.max(0, (this.deadline - performance.now()) / 1000) : 0; }
	// The lights' level, 0..1 (crewmates' vision goes with it).
	get level() { return this.light / 255; }

	// Doors: shut ones go into the walls and block sight; their sprites play
	// shutting and opening.
	updateDoors(now) {
		const shut = new Set();
		for (const [room, d] of this.doors) if (d.shut > now) shut.add(room);
		const same = shut.size === this.shutRooms.size && [...shut].every((r) => this.shutRooms.has(r));
		if (same) return;
		const w = this.app.world;
		for (const d of w.map.doors || []) {
			const isShut = shut.has(d.room), wasShut = this.shutRooms.has(d.room);
			if (isShut === wasShut) continue;
			w.playLayer(d.o, isShut ? d.close : d.open);
			const at = d.segs.length ? [d.segs[0], d.segs[1]] : null;
			this.app.sound?.(isShut ? d.closeSound : d.openSound, { at });
		}
		this.shutRooms = shut;
		w.setDoors((w.map.doors || []).filter((d) => shut.has(d.room)));
	}

	step(dt) {
		const now = performance.now();
		this.updateDoors(now);
		// The lights fade out while any switch is wrong, back in once they're right.
		this.lightT += dt;
		while (this.lightT >= LIGHT_STEP) {
			this.lightT -= LIGHT_STEP;
			this.light = this.sw !== this.ex ? Math.max(0, this.light - LIGHT_DELTA) : Math.min(255, this.light + LIGHT_DELTA);
		}
		// A critical one: the screen flashes red and the alarm sounds each second.
		if (this.critical) {
			this.flashT -= dt;
			if (this.flashT <= 0) {
				this.flashT += FLASH_S;
				this.flashOn = !this.flashOn;
				this.app.sound?.(this.V.ship?.sabotageSound);
			}
		} else this.flashOn = false;
	}

	// Its line in the task list, red and yellow by turns.
	taskLine() {
		if (!this.k) return null;
		const A = this.A, red = this.red;
		let text = A.str(this.k === "reactor" && this.seismic ? SEISMIC : S[this.k]);
		if (this.k === "reactor") text += ` ${Math.ceil(this.left)} (${this.hands.length}/2)`;
		else if (this.k === "o2") text += ` ${Math.ceil(this.left)} (${this.pads.length}/2)`;
		else if (this.k === "lights") text += ` (${Math.floor(this.level * 100)}%)`;
		return `<color=${red ? "#FF0000FF" : "#FFFF00FF"}>${text}</color>`;
	}

	// The consoles that fix it (still to do).
	fixConsoles(consoles) {
		if (!this.k) return [];
		const type = this.FIX[this.k];
		return consoles.filter((c) => c.types.includes(type) && !(this.k === "o2" && this.pads.includes(c.id)) && !this.isActive(c.id));
	}

	// The sabotage task's arrow (its sprite, size and yellow).
	get arrow() { return this.k ? this.special.get(this.FIX[this.k])?.arrow : null; }
	// The sabotage's own task (its screen) as this ship has it.
	get def() { return this.k ? this.special.get(this.FIX[this.k]) : null; }
	// MIRA HQ comms: a keypad that's done (s it stays done, 0 if not).
	activeLeft(c) { const a = this.act.find((x) => x[0] === c); return a ? Math.max(0, (a[1] - performance.now()) / 1000) : 0; }
	isActive(c) { return this.k === "comms" && this.activeLeft(c) > 0; }

	// The impostors' map: how much each button still has to cool (1: not now).
	cooling() {
		const now = performance.now();
		const anyShut = [...this.doors.values()].some((d) => d.shut > now);
		const special = this.k || anyShut ? 1 : Math.min(1, Math.max(0, (this.coolUntil - now) / 1000 / SAB.cooldown));
		const doors = new Map();
		for (const d of this.app.world.map.doors || []) {
			const s = this.doors.get(d.room);
			doors.set(d.room, this.k ? 1 : s ? Math.min(1, Math.max(0, (s.cool - now) / 1000 / SAB.doorCool)) : 0);
		}
		return { special, doors };
	}

	// The red flash over the whole screen.
	drawFlash(gfx) {
		if (!this.flashOn) return;
		const v = gfx.hudView;
		gfx.sprite(WHITE_QUAD, { hud: true, m: [v.halfW * 2, 0, 0, v.halfH * 2, 0, 0], z: 30, tint: pack(FLASH) });
	}
}
