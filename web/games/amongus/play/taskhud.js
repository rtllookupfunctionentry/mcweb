// The HUD's task parts: the task list at the top left (TaskPanelBehaviour:
// opens and closes on its tab), the bar of all the crew's tasks
// (ProgressTracker: one segment per crewmate), "Task Completed!" sliding
// through the middle, the name of the room you're in at the bottom
// (RoomTracker) and the yellow arrows to the next step of a task in progress.
import { UiScene } from "./ui.js";
import { pack } from "./text.js";
import { roomName } from "./tasks.js";

const PANEL_TOP = 0.6, PANEL_LEFT = 0.1; // from the screen's top left (measured on the game)
const PAD = [0.15, 0.12]; // the list's background around its text
const TAB_W = 0.3, TAB_H = 1.275;
const OPEN_S = 0.3; // TaskPanelBehaviour.animationTimeSeconds
const DIVIDER = 0.011; // half the black line between the bar's segments (HUD units)
const OVERLAY = { slide: 0.25, hold: 0.75, from: -8, to: 8 }; // HudManager.CoTaskComplete
const ROOM = { fadeIn: 0.25, fadeOut: 0.1, rise: 0.3 };
const ARROW_BACK = 0.6, ARROW_HIDE = 0.3; // ArrowBehaviour: short of the target by; hidden nearer than (x the screen)
const WHITE_QUAD = { tex: null, u0: 0, v0: 0, u1: 1, v1: 1, w: 1, h: 1, px: 0.5, py: 0.5 };
const smooth = (a, b, t) => { t = Math.min(1, Math.max(0, t)); t = t * t * (3 - 2 * t); return a + (b - a) * t; };

export class TaskHud {
	static async load(ui) {
		const [display, labels] = await Promise.all([ui.A.screen("taskDisplay"), ui.A.screen("labels")]);
		return new TaskHud(ui, display, labels);
	}

	constructor(ctx, display, labels) {
		this.ctx = ctx;
		this.A = ctx.A;
		this.V = this.A.manifest.values || {};
		this.d = new UiScene(ctx, display);
		this.d.root.on = true;
		this.d.show("TaskPanel/Tab/InputDisplayGlyph", false);
		this.l = new UiScene(ctx, labels);
		this.l.show("PingTrackerTMP", false);
		this.overlay = this.l.get("TaskCompleteOverlay_TMP");
		this.overlay.on = false;
		this.roomText = this.l.get("RoomTracker_TMP");
		this.roomText.text = "";
		this.roomY = this.roomText.m[5];
		this.open = true;
		this.openT = 1;
		const toggle = () => { this.open = !this.open; };
		this.d.get("TaskPanel/Tab").click = toggle;
		this.d.get("TaskPanel/Background").click = toggle;
		this.text = "";
		this.bar = { done: 0, total: 0, crew: 1, shown: 0, target: 0, visible: true };
		this.room = null;
		this.roomT = 0;
		this.overlayT = -1;
		this.arrows = [];
	}

	// What it shows: text (the list, rich text), the bar's mode (0 always,
	// 1 meetings only, 2 never), comms (sabotaged: the bar shows nothing done).
	set({ text, barMode, comms }) {
		if (text != null) this.text = text;
		if (barMode != null) this.bar.mode = barMode;
		if (comms != null) this.bar.comms = comms;
	}

	// The host's count of the crew's tasks.
	setBar(done, total, crew) {
		Object.assign(this.bar, { done, total, crew: Math.max(1, crew || 1) });
	}

	// The yellow arrows (ArrowBehaviour), one per task in progress that has
	// one, toward the console of its next step. Off screen: at the screen's
	// edge (perc of the way out) in the target's direction, full size. On
	// screen: just short of the target, smaller the nearer it is to the
	// middle, gone when it's close. a: another arrow (a sabotage's).
	drawArrows(targets, cam, a = this.V.taskArrow) {
		const s = a && this.A.sprite(a.s);
		if (!s || !targets.length) return;
		const { gfx } = this.ctx, v = gfx.view, h = gfx.hudView, k = h.halfH / v.halfH;
		const perc = a.perc ?? 0.925, ortho = v.halfH, max = (a.scale ?? 1) * (ortho / 3);
		const clamp1 = (x) => Math.min(1, Math.max(-1, x));
		for (const [tx, ty] of targets) {
			const dx = tx - cam.x, dy = ty - cam.y, len = Math.hypot(dx, dy);
			const near = len / (ortho * perc);
			if (near <= ARROW_HIDE) continue;
			const vx = dx / v.halfW, vy = dy / v.halfH; // -1..1 on screen
			let px, py, scale;
			if (Math.abs(vx) <= 1 && Math.abs(vy) <= 1) {
				px = tx - (dx / len) * ARROW_BACK; py = ty - (dy / len) * ARROW_BACK;
				scale = Math.min(1, near) * max;
			} else {
				px = cam.x + v.halfW * perc * clamp1(vx); py = cam.y + v.halfH * perc * clamp1(vy);
				scale = max;
			}
			gfx.sprite(s, { hud: true, x: (px - cam.x) * k, y: (py - cam.y) * k, rot: Math.atan2(ty - py, tx - px), scale: scale * k, z: 10, tint: pack(a.c) });
		}
	}

	// "Task Completed!"
	taskComplete() { this.overlayT = 0; this.overlay.on = true; }

	reset() {
		this.open = true; this.openT = 1;
		this.bar.comms = false;
		this.bar.shown = 0; this.bar.target = 0;
		this.room = null; this.roomText.text = ""; this.roomT = 0;
		this.overlayT = -1; this.overlay.on = false;
		this.arrows = [];
	}

	// The room the player's in (null: a hallway or nowhere).
	setRoom(id) {
		if (id === this.room) return;
		this.room = id;
		this.roomT = 0;
		this.roomFrom = this.roomText.color?.[3] ?? 0;
		this.roomIn = null;
		this.nextRoom = id != null ? this.A.str(roomName(id)) : null;
	}

	click(x, y) {
		const hit = this.d.hit(x, y);
		if (hit) { hit.click(); return true; }
		return false;
	}

	step(dt, meeting) {
		this.openT = Math.min(1, Math.max(0, this.openT + (this.open ? dt : -dt) / OPEN_S));
		// The bar fills smoothly (ProgressTracker lerps it, 2 x a fixed step);
		// with "Meetings" it only moves during a meeting.
		const b = this.bar;
		if (b.comms) b.target = b.shown = 0;
		else if (b.mode !== 1 || meeting) b.target = b.total > 0 ? (b.done / b.total) * b.crew : 0;
		b.shown += (b.target - b.shown) * Math.min(1, dt * 2);
		if (this.overlayT >= 0) {
			this.overlayT += dt;
			if (this.overlayT > OVERLAY.slide * 2 + OVERLAY.hold) { this.overlayT = -1; this.overlay.on = false; }
		}
		// The room's name: the old one fades out, the new one rises in.
		this.roomT += dt;
		const rt = this.roomText;
		if (this.nextRoom != null && this.roomT >= ROOM.fadeOut) {
			rt.text = this.nextRoom;
			this.nextRoom = null;
			this.roomIn = this.roomT;
		}
		if (this.room == null) rt.color = [1, 1, 1, Math.max(0, (this.roomFrom ?? 1) * (1 - this.roomT / ROOM.fadeOut))];
		else if (this.roomIn != null) {
			const k = Math.min(1, (this.roomT - this.roomIn) / ROOM.fadeIn);
			rt.color = [1, 1, 1, k];
			rt.local = [1, 0, 0, 1, rt.m[4], this.roomY - ROOM.rise * (1 - k)];
		} else rt.color = [1, 1, 1, Math.max(0, (this.roomFrom ?? 0) * (1 - this.roomT / ROOM.fadeOut))];
	}

	// The list, the bar and the labels. showList: false while the round's
	// screens cover the HUD or the map is up (with the room's name).
	// z: in front of what (a meeting's phone: the bar shows over it).
	draw({ showList = true, showRoom = true, z = 0 } = {}) {
		const { gfx } = this.ctx, v = gfx.hudView, d = this.d;
		const b = this.bar;
		d.show("ProgressTracker", b.mode !== 2);
		d.show("TaskPanel", showList);
		// The list: its background fits the text, the tab sits on its right.
		const text = d.get("TaskPanel/TaskText_TMP");
		text.text = this.text;
		const lay = text._lay, tw = lay ? lay.w : 0, th = lay ? lay.h : 0;
		const bw = tw + PAD[0] * 2, bh = Math.max(th + PAD[1] * 2, 0.3);
		const rect = text.tx;
		text.local = [1, 0, 0, 1, PAD[0] + rect.w / 2, -PAD[1] - rect.h / 2];
		d.get("TaskPanel/Background").local = [bw, 0, 0, bh, bw / 2, -bh / 2];
		d.get("TaskPanel/Tab").local = [TAB_W, 0, 0, TAB_H, bw + TAB_W / 2, -TAB_H / 2];
		const open = -v.halfW + PANEL_LEFT, closed = -v.halfW - bw;
		d.get("TaskPanel").local = [1, 0, 0, 1, smooth(closed, open, this.openT), v.halfH - PANEL_TOP];
		d.draw({ z });
		// The bar's fill (BucketShader), between its frame and its words.
		const tile = d.get("ProgressTracker/TileParent");
		if (b.mode !== 2 && tile.world) {
			const T = this.V.taskBar || { empty: [0.18, 0.25, 0.18, 1], full: [0.27, 0.85, 0.27, 1] };
			const width = Math.hypot(tile.world[0], tile.world[1]);
			gfx.sprite(WHITE_QUAD, { hud: true, m: tile.world, z: tile.wz - 0.01, tint: pack(T.empty), body: pack(T.full), bucket: [b.crew, b.shown, (DIVIDER / width) * b.crew, 0] });
		}
		// "Task Completed!" slides up from below, waits, and slides on up.
		if (this.overlayT >= 0) {
			const t = this.overlayT, S = OVERLAY;
			const y = t < S.slide ? S.from * (1 - t / S.slide) : t < S.slide + S.hold ? 0 : S.to * ((t - S.slide - S.hold) / S.slide);
			this.overlay.local = [1, 0, 0, 1, 0, y];
		}
		this.roomText.on = showRoom;
		this.l.draw({ z });
	}
}
