// MIRA HQ's and Polus's own doors.
//
// Decontamination (DeconSystem): both doors are shut to start with. A button
// outside (DeconControl.OpenDoor) opens that door for DoorOpenTime; it shuts,
// the room sprays for DeconTime, then the far door opens for DoorOpenTime and
// shuts again. A button inside (OpenFromInside) just opens its own door. The
// host runs it (DeconRules) and tells everyone the steps; each page plays them
// (ShipDoors): doors open and shut (their walls, clips or sprite), the button
// and spray sounds.
//
// MIRA HQ's balcony doors (SensorDoor) slide open while anyone's near: only
// on each page, they never block anyone.
//
// To the host: decon {i (a DeconControl)}. From the host: decon {i (a
// DeconSystem), seq: [[door "u"|"l"|"s" (the spray), from s, for s]], ago}.

const SLACK = 0.6; // positions are a moment old

export class DeconRules {
	// rules: the HostRules; map: the ship's.
	constructor(rules, map) {
		this.rules = rules;
		this.list = (map.decon || []).map(() => ({ seq: null, t0: 0, end: 0 }));
		this.ctl = map.deconControls || [];
		this.map = map;
	}

	get io() { return this.rules.io; }

	press(p, i) {
		const c = this.ctl[i], now = this.io.now();
		if (!c || this.rules.phase !== "play" || p.dead) return;
		const d = this.list[c.decon], def = this.map.decon[c.decon];
		if (!d || !def || now < d.end) return;
		const pos = this.io.posOf(p.id);
		if (!pos || Math.hypot(pos[0] - c.x, pos[1] - c.y) > c.r + SLACK) return;
		const near = c.upper ? "u" : "l", far = c.upper ? "l" : "u", O = def.open ?? 3, T = def.time ?? 3;
		d.seq = c.inside ? [[near, 0, O]] : [[near, 0, O], ["s", O, T], [far, O + T, O]];
		d.t0 = now;
		d.end = now + Math.max(...d.seq.map(([, a, b]) => a + b)) * 1000;
		this.io.broadcast({ t: "decon", i: c.decon, seq: d.seq, ago: 0 });
	}

	// A meeting shuts them all.
	meeting() {
		this.list.forEach((d, i) => {
			if (!d.seq) return;
			d.seq = null;
			d.end = 0;
			this.io.broadcast({ t: "decon", i, seq: null, ago: 0 });
		});
	}
}

export class ShipDoors {
	// app: { world, sound(key, opts), people() -> [[x, y]] (everyone seen, feet) }
	constructor(app) {
		this.app = app;
		const map = app.world.map;
		this.doors = map.doors || [];
		this.decon = (map.decon || []).map((def) => ({ def, seq: null, t0: 0, open: { u: false, l: false, s: false } }));
		this.sensors = this.doors.filter((d) => d.kind === "SensorDoor" && d.sides?.length).map((d) => ({ d, open: false }));
		this.ctl = map.deconControls || [];
		this.apply();
	}

	set(m) {
		const d = this.decon[m.i];
		if (!d) return;
		d.seq = m.seq || null;
		d.t0 = performance.now() - (m.ago || 0) * 1000;
		if (d.seq && m.ago === 0) {
			// The button's beep (the one nearest the door that opens first).
			const c = this.ctl.find((x) => x.decon === m.i);
			if (c?.sound) this.app.sound?.(c.sound, { at: [c.x, c.y] });
		}
	}

	// The doors of decontamination shut now (they block like walls).
	shut() {
		const out = [];
		for (const d of this.decon) for (const k of ["u", "l"]) if (!d.open[k]) { const door = this.doors[k === "u" ? d.def.upper : d.def.lower]; if (door) out.push(door); }
		return out;
	}

	step() {
		const now = performance.now();
		let changed = false;
		for (const d of this.decon) {
			const t = (now - d.t0) / 1000;
			for (const k of ["u", "l", "s"]) {
				const on = !!d.seq?.some(([w, a, b]) => w === k && t >= a && t < a + b);
				if (on === d.open[k]) continue;
				d.open[k] = on;
				changed = true;
				const box = d.def.box, at = box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : null;
				if (k === "s") { if (on && d.def.spray) this.app.sound?.(d.def.spray, { at }); continue; }
				const door = this.doors[k === "u" ? d.def.upper : d.def.lower];
				if (!door) continue;
				this.app.sound?.(on ? door.openSound : door.closeSound, { at: door.segs?.length ? [door.segs[0], door.segs[1]] : at });
			}
		}
		// The balcony's sliding doors.
		const people = this.app.people?.() || [];
		for (const s of this.sensors) {
			const [x, y] = s.d.at, r = s.d.dist ?? 1;
			const open = people.some(([px, py]) => Math.hypot(px - x, py - y) <= r + 0.5);
			if (open === s.open) continue;
			s.open = open;
			changed = true;
			this.app.sound?.(open ? s.d.openSound : s.d.closeSound, { at: s.d.at });
		}
		if (changed) this.apply();
	}

	// The doors as they are: walls, clips, sprites.
	apply() {
		const w = this.app.world;
		for (const d of this.decon) {
			for (const k of ["u", "l"]) {
				const door = this.doors[k === "u" ? d.def.upper : d.def.lower];
				if (!door) continue;
				const open = d.open[k];
				if (door.open || door.close) {
					if (door._shown !== open && door._shown != null) w.playLayer(door.o, open ? door.open : door.close);
				} else w.hideLayer?.(door.image || door.o, open);
				door._shown = open;
			}
		}
		for (const s of this.sensors) for (const p of s.d.sides) w.hideLayer?.(p, s.open);
		w.setDeconShut?.(this.shut());
	}
}

// MIRA HQ's door log (SecurityLogger): the host notes who walks through
// each of the three sensors (once per Cooldown each), and tells everyone.
// From the host: log {id, at (0 North, 1 Southeast, 2 Southwest)}.
const SENSOR_PAD = 0.3; // around a sensor's box (players' feet are a point)
export class DoorLogRules {
	constructor(rules, map) {
		this.rules = rules;
		this.sensors = (map.logSensors || []).filter((s) => s.box);
		this.last = new Map(); // "id:at" -> ms
		this.inside = new Set(); // "id:at" while still in the box
	}

	tick(now) {
		if (!this.sensors.length || this.rules.phase !== "play") return;
		for (const p of this.rules.players.values()) {
			if (p.dead || p.gone || this.rules.inVent?.has(p.id)) continue;
			const pos = this.rules.io.posOf(p.id);
			if (!pos) continue;
			for (const s of this.sensors) {
				const [x0, y0, x1, y1] = s.box, k = p.id + ":" + s.at;
				const inBox = pos[0] >= x0 - SENSOR_PAD && pos[0] <= x1 + SENSOR_PAD && pos[1] >= y0 - SENSOR_PAD && pos[1] <= y1 + SENSOR_PAD;
				if (!inBox) { this.inside.delete(k); continue; }
				if (this.inside.has(k)) continue;
				this.inside.add(k);
				if (now - (this.last.get(k) || -1e9) < (s.cool ?? 5) * 1000) continue;
				this.last.set(k, now);
				this.rules.io.broadcast({ t: "log", id: p.id, at: s.at });
			}
		}
	}
}
