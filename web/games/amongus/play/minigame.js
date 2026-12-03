// A task's screen (the game's Minigame): the task's own prefab, sliding up
// from the bottom when opened and back down when closed, with its close
// button, a click outside it closing it too, and the player held still
// while it's up. Each task's play is its own class (minigames/*.js), keyed
// by the prefab's script name.
import { UiScene } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";

const SLIDE_S = 0.25, SLIDE_FROM = -8; // Minigame.CoAnimateOpen / CoDestroySelf
const DEPTH = -50;
// The big buttons all round a panel that close it when clicked outside it.
const OUTSIDE = /^(OutsideCloseButton|OutsideCancelButton|BackgroundClose)$/;
export const CLOSE_AFTER = 0.75; // CoStartClose's wait once a task is done

const smooth = (a, b, t) => { t = Math.min(1, Math.max(0, t)); t = t * t * (3 - 2 * t); return a + (b - a) * t; };

export class Minigame {
	// app: { ui, me (the player), sound(key), stepDone(task, finished), closed(game) };
	// def: the manifest's minigames[key] ({ script, f }); task: the player's
	// Task (tasks.js); consoleId: which console it was opened at.
	constructor(app, key, def, screen, task, consoleId) {
		this.app = app;
		this.A = app.ui.A;
		this.key = key;
		this.f = def.f || {};
		this.parts = def.parts || {}; // screens inside it, by node path ({ script, f })
		this.pool = def.pool; // what it spawns, if anything ({ Prefab: { screen }, poolSize })
		this.s = new UiScene(app.ui, screen);
		this.s.root.on = true;
		this.s.root.dz = DEPTH;
		this.task = task;
		this.consoleId = consoleId;
		this.t = 0;
		this.y = SLIDE_FROM;
		this.state = "opening"; // opening, open, waiting (done, about to close), closing, closed
		this.held = null; // the node a press started on (Controller.CheckDrag)
		this.pointer = null; // [x, y] panel units while pressed
		// Controller and touch-only parts.
		for (const n of this.s.nodes) if (/^InputDisplayGlyph|Glyph$/.test(n.n) || n.s?.includes("ActionMapGlyphDisplay") || n.s?.includes("JoystickOnlyObject")) n.on = false;
		this.closeButtons = this.s.nodes.filter((n) => /^[Cc]loseButton$|^OutsideCloseButton$|^OutsideCancelButton$|^BackgroundClose$/.test(n.n));
		this.sound(this.f.OpenSound);
	}

	// A HorizontalGauge / VerticalGauge: its mask squeezed to value (0..1),
	// still lined up with the left / bottom of the full bar.
	gauge(mask, value, vertical = false) {
		const s = typeof mask?.mk === "string" && this.A.sprite(mask.mk);
		if (!s) return;
		const v = Math.min(1, Math.max(0, value)), b = mask.m;
		mask.local = vertical
			? [b[0], b[1], b[2] * v, b[3] * v, b[4] - b[2] * s.py * s.h * (1 - v), b[5] - b[3] * s.py * s.h * (1 - v)]
			: [b[0] * v, b[1] * v, b[2], b[3], b[4] - b[0] * s.px * s.w * (1 - v), b[5] - b[1] * s.px * s.w * (1 - v)];
	}

	// A field naming one of its parts ({ node }) as that node.
	node(ref) { return ref?.node != null ? this.s.get(ref.node) : null; }
	nodes(refs) { return (refs || []).map((r) => this.node(r)); }
	str(id, ...args) { return this.A.str(id, ...args); }
	// A sound (its handle back: { volume } can be changed while it plays).
	sound(ref, opts) { return ref?.sound ? this.app.sound?.(ref.sound, opts) : null; }
	stopSound(ref) { if (ref?.sound) this.app.stopSound?.(ref.sound); }

	// The player's colours, for a crewmate drawn on the panel ({ body, back } for a node).
	playerColors() { const [, body, back] = COLORS[this.app.me?.color ?? 0] || COLORS[0]; return { body: rgba(body), back: rgba(back) }; }

	get busy() { return this.state === "opening" || this.state === "open" || this.state === "waiting"; }

	// ---- for each task's class ----
	begin() {}
	update() {}
	press() {} // (x, y, node) panel units; node: the part pressed (see grab)
	drag() {}
	release() {}
	// Parts that take a press (CheckDrag's colliders), front first.
	grab() { return []; }

	// One step of the task done; true if that finished it.
	nextStep() {
		const t = this.task;
		if (!t) return false;
		// Polus's valves: which ones are done (WaterWayTask).
		if (t.def.kind === "WaterWayTask") (t.data ||= []).push(this.consoleId);
		const finished = t.next();
		this.app.stepDone(t, finished);
		return finished;
	}

	closeSoon(after = CLOSE_AFTER) {
		if (this.state !== "open" && this.state !== "opening") return;
		this.state = "waiting";
		this.closeAt = this.t + after;
	}

	close() {
		if (this.state === "closing" || this.state === "closed") return;
		this.sound(this.f.CloseSound);
		this.state = "closing";
		this.closeT = 0;
		this.onClose?.();
	}

	// Gone at once (a meeting or death closes it).
	forceClose() {
		this.state = "closed";
		this.onClose?.();
		this.app.closed(this);
	}

	// ---- frame ----
	step(dt) {
		this.t += dt;
		this.s.t += dt;
		if (this.state === "opening") {
			this.y = smooth(SLIDE_FROM, 0, this.t / SLIDE_S);
			if (this.t >= SLIDE_S) { this.y = 0; this.state = "open"; }
		} else if (this.state === "closing") {
			this.closeT += dt;
			this.y = smooth(0, SLIDE_FROM, this.closeT / SLIDE_S);
			if (this.closeT >= SLIDE_S) { this.state = "closed"; this.app.closed(this); return; }
		} else if (this.state === "waiting" && this.t >= this.closeAt) this.close();
		if (!this.started) { this.started = true; this.begin(); }
		this.runCoroutines(dt);
		this.update(dt);
	}

	// A coroutine: a generator yielding seconds to wait (nothing: one frame,
	// and the yield gives back that frame's seconds); yield* another to wait for it.
	start(gen) { (this.cos ||= []).push({ gen, wait: 0 }); }

	runCoroutines(dt) {
		if (!this.cos?.length) return;
		for (const c of this.cos) {
			c.wait -= dt;
			while (c.wait <= 0 && !c.done) {
				const r = c.gen.next(dt);
				if (r.done) c.done = true;
				else if (!r.value) { c.wait = 0; break; }
				else c.wait += r.value;
			}
		}
		this.cos = this.cos.filter((c) => !c.done);
	}

	draw() {
		if (this.state === "closed") return;
		this.s.draw({ m: [1, 0, 0, 1, 0, this.y] });
	}

	// ---- input (HUD units) ----
	toPanel(x, y) { return [x, y - this.y]; }
	// The pointer in a part's parent's units (where its local position sits).
	pointerIn(n) { return this.pointer ? this.s.toParent(n, this.pointer[0], this.pointer[1] + this.y) : null; }

	down(x, y) {
		if (this.state === "closing" || this.state === "closed") return true;
		for (const n of this.closeButtons) {
			if (!OUTSIDE.test(n.n) && this.s.visible(n) && this.s.contains(n, x, y)) { this.sound({ sound: n.snd?.c }); this.close(); return true; }
		}
		// Inside the panel (its background) a click does nothing; outside it closes.
		const [px, py] = this.toPanel(x, y);
		const grabbed = this.grab().find((n) => n && this.s.visible(n) && this.s.contains(n, x, y, n.hitR)) || null;
		const inside = grabbed || this.s.nodes.some((n) => n.n === "BackgroundCloseButton" || n.n === "Background" ? this.s.visible(n) && this.s.contains(n, x, y) : false);
		const outside = this.closeButtons.find((n) => OUTSIDE.test(n.n));
		if (!inside && outside && this.s.contains(outside, x, y)) { this.close(); return true; }
		this.held = grabbed;
		this.pointer = [px, py];
		if (grabbed?.snd?.c) this.sound({ sound: grabbed.snd.c }); // its PassiveButton's click
		this.press(px, py, grabbed);
		return true;
	}

	move(x, y) {
		if (!this.pointer) return;
		const [px, py] = this.toPanel(x, y);
		this.pointer = [px, py];
		this.drag(px, py, this.held);
	}

	up(x, y) {
		if (!this.pointer) return;
		const [px, py] = x != null ? this.toPanel(x, y) : this.pointer;
		const held = this.held;
		this.pointer = null;
		this.held = null;
		this.release(px, py, held);
	}

	// (Not "key": that's the screen's prefab name.)
	onKey(code) {
		if (code === "Escape") { this.close(); return true; }
		return false;
	}
}

// The task screens by their script's name.
const KINDS = {};
export const registerMinigame = (script, cls) => { KINDS[script] = cls; };

// Opens the screen for a task (or a ship system); null if that kind isn't built.
export async function openMinigame(app, key, task, consoleId) {
	const all = app.ui.A.manifest.values.minigames || {};
	let def = all[key];
	if (!def) return null;
	// A metagame picks the screen for the step (Divert Power: send, then accept).
	if (def.script === "DivertPowerMetagame") {
		key = (task && task.step > 0 ? def.f.ReceivePrefab : def.f.DistributePrefab)?.screen;
		def = all[key];
		if (!def) return null;
	}
	const cls = KINDS[def.script];
	if (!cls) return null;
	// Some load more prefabs (waypoints, garbage, leaves) first.
	const [screen, extras] = await Promise.all([app.ui.A.screen("mg:" + key), cls.extras?.(app.ui.A, def)]);
	const game = new cls(app, key, def, screen, task, consoleId);
	game.extras = extras || null;
	return game;
}
