// The ship's map (MapBehaviour, the ShipMap prefab): the blue map from the
// map button (where you are, your tasks' yellow marks), the impostors' red
// sabotage map (InfectedOverlay: each room's door and sabotage buttons, greyed
// while they cool down) and the admin table's green one (MapCountOverlay: how
// many are in each room, or "COMMS DISABLED"); and the Detective's pick of
// a room for their notes (a pencil by each room's name).
import { UiScene } from "./ui.js";
import { COLORS } from "./players.js";
import { rgba } from "./gfx.js";
import { pack } from "./text.js";

const BLUE = [0.05, 0.2, 1, 1]; // MapBehaviour.ShowNormalMap
const RED = [1, 25 / 255, 25 / 255, 1]; // Palette.ImpostorRed
const GREEN = [0, 1, 0, 1];
const GREY = [0.5, 0.5, 0.5, 1]; // the count map with comms down
const COUNT_EVERY = 0.1; // MapCountOverlay counts this often
const ADMIN_ICON = 7; // the counters' crewmates are drawn white
const PENCIL_BELOW = 0.3; // the Detective's pencil, under a room's name
// A room's sabotage buttons by name: what each does.
const SPECIAL = { meltdown: "reactor", lightsOut: "lights" };

export class ShipMap {
	static async load(ui, key = ui.A.manifest.values.ship?.map || "ShipMap") {
		const V = ui.A.manifest.values;
		const [map, task, count, pencil] = await Promise.all(["mg:" + key, "mg:TaskIcon", "mg:PooledIcon", "mg:DetectiveLocationMapButton"].map((k) => ui.A.screen(k).catch(() => null)));
		return new ShipMap(ui, V.minigames[key], map, task, count, pencil);
	}

	constructor(ctx, def, screen, taskIcon, countIcon, pencil) {
		this.ctx = ctx;
		this.A = ctx.A;
		this.def = def;
		const N = def.nodes || {};
		this.s = new UiScene(ctx, screen);
		this.taskIcon = iconOf(ctx.A, taskIcon);
		this.countIcon = iconOf(ctx.A, countIcon);
		this.taskPulse = this.A.manifest.values.minigames.TaskIcon?.nodes?.[""]?.AlphaPulse;
		this.bgPulse = N.Background?.AlphaPulse || { Offset: 1, Duration: 2, AlphaRange: { min: 0.8, max: 0.9 } };
		this.blink = N["CountOverlay/SabText_TMP"]?.AlphaBlink;
		this.bg = this.s.get("Background");
		this.here = this.s.get("HereIndicatorParent/HereIndicator");
		this.s.get("FadedBackground").on = false;
		this.s.get("HereIndicatorParent/TrackedHereIndicator").on = false;
		this.s.get("CloseButton").click = () => this.close();
		// The sabotage map's buttons: what each one does.
		this.buttons = [];
		for (const room of this.s.get("InfectedOverlay").kids) {
			const id = N[room.path]?.MapRoom?.room;
			for (const b of room.kids) {
				const kind = b.n === "closeDoors" || b.n === "Doors" ? "doors" : SPECIAL[b.n] || (b.n === "bomb" ? (id === 14 ? "comms" : "o2") : null);
				if (!kind) continue;
				b.click = () => this.onSabotage?.(kind, id);
				this.buttons.push({ n: b, kind, room: id });
			}
		}
		// The admin map's counters, by room.
		this.counters = [];
		for (const p of N.CountOverlay?.MapCountOverlay?.CountAreas || []) {
			const c = N[p.node]?.CounterArea;
			if (c) this.counters.push({ n: this.s.get(p.node), room: c.RoomType, x: c.XOffset, y: c.YOffset, w: c.MaxWidth, count: 0 });
		}
		this.sabText = this.s.get("CountOverlay/SabText_TMP");
		// The Detective's pencils, one by each room's name (its text's string: 20 + room).
		this.pencils = pencil ? this.s.nodes.filter((n) => n.path.startsWith("RoomNames") && n.tx?.id >= 20).map((n) => ({ n, room: n.tx.id - 20, s: new UiScene(ctx, pencil) })) : [];
		this.onPick = null; // (room id)
		this.mapScale = 4.4;
		this.mode = null;
		this.t = 0;
		this.countT = 0;
		this.onSabotage = null; // (kind, room)
		this.onClose = null;
	}

	get on() { return this.mode != null; }
	// The admin table's map holds the player still (IsOpenStopped).
	get stops() { return this.mode === "count"; }

	// mode: "normal" (the map button), "sabotage" (an impostor's), "count"
	// (the admin table), "detective" (picking a room: onPick).
	open(mode, mapScale) {
		this.mode = mode;
		this.mapScale = mapScale || this.mapScale;
		this.s.root.on = true;
		this.s.get("InfectedOverlay").on = mode === "sabotage";
		this.s.get("CountOverlay").on = mode === "count";
		this.here.on = mode !== "count";
		this.s.get("HereIndicatorParent/TaskOverlay").on = mode !== "count" && mode !== "detective";
		this.base = mode === "sabotage" ? RED : mode === "count" ? GREEN : BLUE;
		this.countT = 0;
	}

	close() {
		if (!this.mode) return;
		const picking = this.mode === "detective";
		this.mode = null;
		this.s.root.on = false;
		this.onClose?.();
		if (picking) { const done = this.onPick; this.onPick = null; done?.(null); }
	}

	click(x, y) {
		if (!this.on) return false;
		if (this.mode === "detective") {
			const p = this.pencils.find((p) => p.s.root.world && (p.s.contains(p.s.root, x, y) || this.s.contains(p.n, x, y)));
			if (p) {
				const done = this.onPick;
				this.onPick = null;
				this.ctx.sound?.(p.s.root.snd?.c);
				this.close();
				done?.(p.room);
				return true;
			}
		}
		const hit = this.s.hit(x, y);
		if (hit) { hit.click(); return true; }
		// Inside the map a click does nothing; the rest of the screen is the game's.
		return !!this.s.contains(this.bg, x, y);
	}

	key(code) {
		if (!this.on) return false;
		if (code === "Escape") { this.close(); return true; }
		return false;
	}

	// The admin table's counts: room id -> how many (null: comms are down).
	setCounts(counts) {
		this.comms = counts == null;
		for (const c of this.counters) c.count = counts?.get(c.room) || 0;
	}

	// me: { x, y, color, flip } in the world; marks: [[x, y], ...] task
	// places; cool: { special: 0..1, doors: room -> 0..1 } (1 = can't yet);
	// tracked: { x, y, color } (the Tracker's mark).
	draw(dt, { me, marks = [], cool = null, tracked = null }) {
		if (!this.on) return;
		this.t += dt;
		const { gfx } = this.ctx, A = this.A, t = this.t;
		const k = 1 / this.mapScale;
		// Fits the screen's width (AspectSize: 95% of it, never bigger).
		const halfW = this.bg.sr && A.sprite(this.bg.sr.s) ? A.sprite(this.bg.sr.s).w / 2 : 4.9;
		const scale = Math.min(1, (gfx.hudView.halfW * (this.def.nodes?.[""]?.AspectSize?.PercentWidth ?? 0.95)) / halfW);
		const comms = this.mode === "count" && this.comms;
		const base = comms ? GREY : this.base;
		this.bg.color = [base[0], base[1], base[2], pulse(this.bgPulse, t)];
		// You, in your colours (MapBehaviour.FixedUpdate: position / MapScale).
		if (me) {
			const [, body, back] = COLORS[me.color] || COLORS[0];
			this.here.body = rgba(body);
			this.here.back = rgba(back);
			this.here.local = [me.flip ? -1 : 1, 0, 0, 1, me.x * k, me.y * k];
		}
		// The Tracker's mark: the one they track, in their own colours.
		const mark = this.s.get("HereIndicatorParent/TrackedHereIndicator");
		mark.on = !!tracked;
		if (tracked) {
			const [, body, back] = COLORS[tracked.color] || COLORS[0];
			mark.body = rgba(body);
			mark.back = rgba(back);
			mark.local = [1, 0, 0, 1, tracked.x * k, tracked.y * k];
		}
		for (const b of this.buttons) b.n.cool = cool ? (b.kind === "doors" ? cool.doors?.get?.(b.room) ?? 0 : cool.special ?? 0) : 0;
		this.sabText.on = comms;
		if (comms && this.blink) this.sabText.color = [1, 0, 0, blink(this.blink, t)];
		const m = [scale, 0, 0, scale, 0, 0];
		// (Picking a room it goes over the Detective's notes.)
		const z = this.mode === "detective" ? -120 : -40;
		this.s.draw({ m, z });
		if (this.mode === "detective") for (const p of this.pencils) {
			const w = p.n.world;
			if (w) p.s.draw({ m: [w[0], w[1], w[2], w[3], w[4], w[5] - PENCIL_BELOW * w[3]], z: p.n.wz - 1 });
		}
		// The task marks (MapTaskOverlay's icons), on the indicator's parent.
		const parent = this.s.get("HereIndicatorParent");
		if (this.mode !== "count" && parent.world && this.taskIcon.s) {
			const a = this.taskPulse ? pulse(this.taskPulse, t) : 1;
			const c = this.taskPulse?.baseColor || { r: 1, g: 0.93, b: 0 };
			for (const [x, y] of marks) gfx.sprite(this.taskIcon.s, { hud: true, m: mul(parent.world, [1, 0, 0, 1, x * k, y * k]), z: parent.wz - 0.5, tint: pack([c.r, c.g, c.b, a]) });
		}
		// The admin map's crewmates: rows of icons centred on each counter,
		// MaxWidth to a row, rows going up (CounterArea.UpdateCount). The
		// offsets are world units and the icons keep their own size (they
		// don't take the overlay's scale); their pulse is switched off.
		if (this.mode === "count" && !comms && this.countIcon.s) {
			const [, body, back] = COLORS[ADMIN_ICON];
			for (const c of this.counters) {
				const w = c.n.world;
				if (!w) continue;
				for (let i = 0; i < c.count; i++) {
					const col = i % c.w, row = Math.floor(i / c.w);
					const x0 = ((Math.min(c.count - row * c.w, c.w) - 1) * c.x) / -2;
					gfx.sprite(this.countIcon.s, { hud: true, m: [scale, 0, 0, scale, w[4] + (x0 + col * c.x) * scale, w[5] + row * c.y * scale], z: c.n.wz - 1, body: rgba(body), back: rgba(back) });
				}
			}
		}
	}
}

// AlphaPulse: alpha between AlphaRange's ends, |cos| over Duration.
function pulse(p, t) {
	const k = Math.abs(Math.cos(((p.Offset + t) * Math.PI) / p.Duration));
	return p.AlphaRange.min + (p.AlphaRange.max - p.AlphaRange.min) * k;
}

// AlphaBlink: on for Ratio of each Period.
function blink(b, t) { return (t % b.Period) / b.Period < b.Ratio ? b.AlphaRange.max : b.AlphaRange.min; }

function iconOf(A, screen) {
	const n = screen?.nodes?.[0];
	return { s: n?.sr ? A.sprite(n.sr.s) : null };
}

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
