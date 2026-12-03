// Sabotage on the host's page (the game's SabotageSystemType with the
// Skeld's reactor, life support, lights, comms and doors systems): what
// impostors set off, what fixes it, the countdowns and the cooldowns. The
// state goes to everyone as one message whenever it changes.
//
// To the host: sabotage {k: reactor|o2|lights|comms|doors, room}, fix {k,
// c (console id), on (a hand on the scanner or off), i (a light switch)}.
// From the host: sab {k (what's on, or null), left (s to a meltdown), cool
// (s until the next sabotage), hands (how many on the scanners), pads (O2
// keypads done), sw/ex (light switches as they are / as they should be),
// code (O2's), doors: [[room, s closed, s cooling]]}.

// The Skeld's numbers: 30 s to fix a critical one (ReactorSystemType,
// LifeSuppSystemType), 10 s before the first sabotage and 30 s between them,
// doors shut for 10 s and each room's ready again 30 s after.
export const SAB = { critical: 30, first: 10, cooldown: 30, doorShut: 10, doorCool: 30 };
const CRITICAL = new Set(["reactor", "o2"]);
// Which consoles fix what (TaskTypes): reset reactor, fix lights, comms, O2.
export const FIX_TYPE = { reactor: 16, lights: 17, comms: 19, o2: 20 };
// Each ship's own (its SpecialTasks): Polus's seismic stabilizers are a
// reactor kind with type 35; MIRA HQ's comms is two keypads (HqHudOverrideTask).
const KIND = { ReactorTask: "reactor", ElectricTask: "lights", HudOverrideTask: "comms", HqHudOverrideTask: "comms", NoOxyTask: "o2" };
export function shipFix(ship) {
	const special = ship?.special;
	if (!special?.length) return FIX_TYPE;
	const out = {};
	for (const t of special) if (KIND[t.kind]) out[KIND[t.kind]] = t.type;
	return out;
}
// Seconds to fix a critical one, per ship (MY GUESS: not in the export;
// ReactorSystemType gets it from the ship at run time).
const CRITICAL_S = { SkeldShip: 30, MiraShip: 45, PolusShip: 60 };
export const criticalOf = (map) => CRITICAL_S[map?.name] ?? SAB.critical;
// MIRA HQ's comms: a keypad stays done this long (HqHudSystemType.ActiveTime).
export const HQ_ACTIVE = 10;
export const isHq = (ship) => !!ship?.special?.some((t) => t.kind === "HqHudOverrideTask");
const SWITCHES = 5;
const SLACK = 0.6; // positions are a moment old

export class SabotageRules {
	// rules: the HostRules (players, phase, positions, the win).
	constructor(rules, map) {
		this.rules = rules;
		this.map = map;
		this.consoles = map.consoles || [];
		this.FIX = shipFix(map.ship);
		this.critS = criticalOf(map);
		this.hq = isHq(map.ship);
		this.active = new Map(); // MIRA comms: keypad console id -> ms it stays done
		// Rooms whose doors shut (not decontamination's own doors). Skeld's
		// open on their own after 10 s (AutoOpenDoor); Polus's stay shut till
		// someone opens them at the door's panel (DoorBreakerGame) or a meeting.
		const decon = new Set((map.decon || []).flatMap((d) => [d.upper, d.lower]));
		this.doorRooms = new Set((map.doors || []).filter((d, i) => d.room != null && !decon.has(i)).map((d) => d.room));
		this.autoOpen = (map.doors || []).every((d) => d.kind !== "PlainDoor");
		this.k = null; // what's sabotaged
		this.until = 0; // ms: a critical one's deadline
		this.cool = SAB.first; // s until impostors can sabotage again
		this.hands = new Map(); // reactor: console id -> player id holding it
		this.pads = new Set(); // O2: keypads done
		this.code = 0;
		this.ex = Math.floor(Math.random() * 32); // lights: how the switches should be
		this.sw = this.ex; // and how they are
		this.doors = new Map(); // room -> { shut: ms until, cool: ms until }
		this.last = 0;
	}

	get io() { return this.rules.io; }
	// Doors shut anywhere keep the other sabotages back, and the other way round (the Skeld).
	// (Doors that stay shut only hold them back their first 10 s.)
	doorsShut(now) { for (const d of this.doors.values()) if (d.shut > now && d.at + SAB.doorShut * 1000 > now) return true; return false; }
	// A sabotage that stops the emergency button (all but doors).
	get crisis() { return this.k != null; }

	tick(now) {
		const dt = this.last ? (now - this.last) / 1000 : 0;
		this.last = now;
		if (this.rules.phase !== "play") return;
		let changed = false;
		if (!this.k && !this.doorsShut(now) && this.cool > 0) {
			const was = Math.ceil(this.cool);
			this.cool = Math.max(0, this.cool - dt);
			if (Math.ceil(this.cool) !== was) changed = true;
		}
		for (const d of this.doors.values()) if (d.shut && d.shut <= now) { d.shut = 0; changed = true; }
		if (this.k && CRITICAL.has(this.k) && now >= this.until) return this.rules.sabotageWin(this.k);
		if (changed) this.send(now);
	}

	sabotage(p, k, room) {
		const now = this.io.now();
		if (this.rules.phase !== "play" || !p.imp) return;
		if (k === "doors") {
			if (this.k || !this.doorRooms.has(room)) return;
			const d = this.doors.get(room) || { shut: 0, cool: 0 };
			if (d.cool > now) return;
			d.at = now;
			d.shut = this.autoOpen ? now + SAB.doorShut * 1000 : Infinity;
			d.cool = now + SAB.doorCool * 1000;
			this.doors.set(room, d);
		} else {
			if (!this.FIX[k] || this.k || this.cool > 0 || this.doorsShut(now)) return;
			this.k = k;
			this.until = now + this.critS * 1000;
			this.hands.clear();
			this.pads.clear();
			this.active.clear();
			if (k === "o2" || (k === "comms" && this.hq)) this.code = Math.floor(Math.random() * 100000);
			// Lights: some switches flipped the wrong way (at least one).
			if (k === "lights") this.sw = this.ex ^ (1 + Math.floor(Math.random() * 31));
			if (k === "comms") this.rules.roles?.commsDown();
		}
		this.send(now);
	}

	// Someone at a fixing console: only the living, close enough to it.
	fix(p, m) {
		const now = this.io.now();
		if (this.rules.phase !== "play" || p.dead || !this.k || m.k !== this.k) return;
		if (!this.near(p.id, m.c)) return;
		if (this.k === "reactor") {
			if (m.on) this.hands.set(m.c | 0, p.id);
			else if (this.hands.get(m.c | 0) === p.id) this.hands.delete(m.c | 0);
			// Two different players on the two scanners at once.
			if (new Set(this.hands.values()).size >= 2 && this.hands.size >= 2) return this.fixed(now);
		} else if (this.k === "o2") {
			if ((m.code | 0) !== this.code) return;
			this.pads.add(m.c | 0);
			if (this.pads.size >= 2) return this.fixed(now);
		} else if (this.k === "lights") {
			const i = m.i | 0;
			if (i < 0 || i >= SWITCHES) return;
			this.sw ^= 1 << i;
			if (this.sw === this.ex) return this.fixed(now);
		} else if (this.k === "comms" && this.hq) {
			// MIRA HQ: the code typed at both keypads, each done for 10 s.
			if ((m.code | 0) !== this.code) return;
			this.active.set(m.c | 0, now + HQ_ACTIVE * 1000);
			for (const [c, t] of this.active) if (t <= now) this.active.delete(c);
			if (this.active.size >= 2) return this.fixed(now);
		} else if (this.k === "comms") return this.fixed(now);
		this.send(now);
	}

	// Polus: someone opened a shut door at its panel (DoorBreakerGame).
	openDoor(p, room) {
		const now = this.io.now(), d = this.doors.get(room);
		if (this.rules.phase !== "play" || p.dead || !d || !(d.shut > now)) return;
		d.shut = 0;
		this.send(now);
	}

	near(id, consoleId) {
		const pos = this.io.posOf(id);
		if (!pos) return false;
		const type = this.FIX[this.k];
		return this.consoles.some((c) => c.types.includes(type) && c.id === (consoleId | 0) && Math.hypot(c.x - pos[0], c.y - pos[1]) <= c.r + SLACK);
	}

	// Someone let go of the game (left, or died with a hand on a scanner).
	gone(id) {
		let changed = false;
		for (const [c, who] of this.hands) if (who === id) { this.hands.delete(c); changed = true; }
		if (changed) this.send(this.io.now());
	}

	fixed(now) {
		this.k = null;
		this.hands.clear();
		this.pads.clear();
		this.active.clear();
		this.cool = SAB.cooldown;
		this.send(now);
	}

	// A meeting puts out the critical ones and opens the doors (lights and
	// comms stay broken).
	meeting() {
		const now = this.io.now();
		for (const d of this.doors.values()) d.shut = 0;
		if (CRITICAL.has(this.k)) this.fixed(now);
		else this.send(now);
	}

	state(now) {
		const doors = [];
		for (const [room, d] of this.doors) doors.push([room, Math.max(0, Math.min(9999, d.shut - now) / 1000), Math.max(0, (d.cool - now) / 1000)].map((v) => Math.round(v * 100) / 100));
		const act = [];
		for (const [c, t] of this.active) if (t > now) act.push([c, Math.round((t - now) / 10) / 100]);
		return {
			t: "sab", k: this.k, left: this.k && CRITICAL.has(this.k) ? Math.max(0, (this.until - now) / 1000) : null,
			cool: Math.round(this.cool * 100) / 100, hands: [...this.hands.keys()], pads: [...this.pads], sw: this.sw, ex: this.ex, code: this.k === "o2" || (this.k === "comms" && this.hq) ? this.code : null, act, doors,
		};
	}

	send(now = this.io.now()) { this.io.broadcast(this.state(now)); }
}
