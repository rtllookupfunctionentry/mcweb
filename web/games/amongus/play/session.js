// One online game: the host's page keeps the roster and the game's state and
// passes positions between players; everyone moves their own crewmate (as in
// the game) and sends where it is 20 times a second.
//
// Messages (JSON). To the host: hi {name, color, look}, p {x, y, f, m, h} (often,
// unreliable), color {c}, look {l} (hat, visor, skin). From the host: welcome {you, phase, map, roster,
// settings}, roster {roster}, settings {s}, P {l: [[id, x, y, flags, hop],
// ...]} (often, unreliable), count {s}, start {map, order}, end. In a game, everything else is the
// match's own (rules.js): ask() goes to the host's rules, tell()/tellAll()
// come back from them.
import { Room, MAX_PLAYERS } from "./net.js";
import { COLORS, NAME_MAX } from "./players.js";
import { DEFAULTS, SHIP_KEYS } from "./rules.js";

const SEND_MS = 50;
export const COUNTDOWN_S = 5; // "Starting in 5"

export const cleanName = (name) => String(name || "").replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX) || "Player";

export class Session {
	constructor(room, hooks) {
		this.room = room;
		this.hooks = hooks;
		this.isHost = room.isHost;
		this.code = room.code;
		this.me = this.isHost ? 0 : null;
		this.roster = new Map(); // id -> { id, name, color, look, slot }
		this.pos = new Map(); // host: id -> [x, y, flags, hop]
		this.phase = "lobby";
		this.map = "lobby";
		this.sentAt = 0;
		this.countTimer = null;
		this.settings = { ...DEFAULTS }; // the lobby's game settings (the host's)
	}

	// clean(look): what's worn, with only what the pack has (Cosmetics.clean).
	static async host(name, color, look, hooks) {
		let s = null;
		const early = [];
		const room = await Room.host((e) => (s ? s.onEvent(e) : early.push(e)));
		s = new Session(room, hooks);
		s.roster.set(0, { id: 0, name: cleanName(name), color: s.freeColor(color), look: hooks.clean(look), slot: 0 });
		for (const e of early) s.onEvent(e);
		return s;
	}

	static async join(code, name, color, look, hooks) {
		let s = null;
		const early = [];
		const room = await Room.join(code, (e) => (s ? s.onEvent(e) : early.push(e)));
		s = new Session(room, hooks);
		for (const e of early) s.onEvent(e);
		room.send(0, { t: "hi", name: cleanName(name), color, look });
		return s;
	}

	get players() { return [...this.roster.values()]; }

	freeColor(want) {
		const used = new Set([...this.roster.values()].map((p) => p.color));
		if (Number.isInteger(want) && want >= 0 && want < COLORS.length && !used.has(want)) return want;
		for (let c = 0; c < COLORS.length; c++) if (!used.has(c)) return c;
		return 0;
	}

	freeSlot() {
		const used = new Set([...this.roster.values()].map((p) => p.slot));
		for (let k = 0; k < MAX_PLAYERS; k++) if (!used.has(k)) return k;
		return 0;
	}

	onEvent(e) {
		if (e.type === "lost") return this.hooks.left("Lost connection to the host.");
		if (e.type === "relay-lost") return; // only stops new players finding the lobby
		if (this.isHost) {
			if (e.type === "leave") {
				this.roster.delete(e.peer);
				this.pos.delete(e.peer);
				this.sendRoster();
				if (this.phase === "game") this.hooks.gone?.(e.peer);
				if (this.countTimer && this.roster.size < this.minPlayers) this.cancelCount();
			} else if (e.type === "msg") this.fromPlayer(e.peer, e.data);
		} else if (e.type === "msg" && e.peer === 0) this.fromHost(e.data);
	}

	// ---- host ----
	fromPlayer(id, m) {
		if (!m || typeof m !== "object") return;
		const known = this.roster.get(id);
		if (m.t === "hi" && !known) {
			this.roster.set(id, { id, name: cleanName(m.name), color: this.freeColor(m.color), look: this.hooks.clean(m.look), slot: this.freeSlot() });
			this.room.send(id, { t: "welcome", you: id, phase: this.phase, map: this.map, roster: this.players, settings: this.settings });
			this.sendRoster(id);
			this.hooks.roster(this.players);
		} else if (!known) return;
		else if (m.t === "p") {
			const x = Number(m.x), y = Number(m.y);
			if (!Number.isFinite(x) || !Number.isFinite(y)) return;
			this.pos.set(id, [x, y, (m.f ? 1 : 0) | (m.m ? 2 : 0), m.h | 0]);
			this.hooks.pos(id, performance.now(), x, y, !!m.f, !!m.m, m.h | 0);
		} else if (m.t === "color" && this.phase === "lobby") {
			known.color = this.freeColor(m.c | 0) === (m.c | 0) ? m.c | 0 : known.color;
			this.sendRoster();
		} else if (m.t === "look" && this.phase === "lobby") {
			known.look = this.hooks.clean(m.l);
			this.sendRoster();
		} else if (typeof m.t === "string") this.hooks.request?.(id, m);
	}

	sendRoster(except = -1) {
		this.room.broadcast({ t: "roster", roster: this.players }, true, except);
		this.hooks.roster(this.players);
	}

	// The host changed the game settings.
	setSettings(settings) {
		if (!this.isHost || this.phase !== "lobby") return;
		this.settings = { ...DEFAULTS, ...settings };
		this.room.broadcast({ t: "settings", s: this.settings });
		this.hooks.settings?.(this.settings);
	}

	get minPlayers() { return this.hooks.minPlayers?.() ?? 4; }
	get canStart() { return this.isHost && this.phase === "lobby" && !this.countTimer && this.roster.size >= this.minPlayers; }

	startCountdown() {
		if (!this.canStart) return false;
		this.room.playing = true; // no one joins once it's starting
		this.room.broadcast({ t: "count", s: COUNTDOWN_S });
		this.hooks.countdown(COUNTDOWN_S);
		this.countTimer = setTimeout(() => {
			this.countTimer = null;
			// Spawn order: the roster, shuffled.
			const order = this.players.map((p) => p.id).sort(() => Math.random() - 0.5);
			this.phase = "game";
			this.map = SHIP_KEYS[this.settings.map] || "skeld";
			const msg = { t: "start", map: this.map, order };
			this.room.broadcast(msg);
			this.hooks.start(msg.map, order);
		}, COUNTDOWN_S * 1000);
		return true;
	}

	cancelCount() {
		clearTimeout(this.countTimer);
		this.countTimer = null;
		this.room.playing = false;
		this.room.broadcast({ t: "count", s: 0 });
		this.hooks.countdown(0);
	}

	endGame() {
		if (!this.isHost || this.phase !== "game") return;
		this.phase = "lobby";
		this.map = "lobby";
		this.room.playing = false;
		this.room.broadcast({ t: "end" });
		this.hooks.end();
	}

	// ---- joined page ----
	fromHost(m) {
		if (!m || typeof m !== "object") return;
		if (m.t === "welcome") {
			this.me = m.you;
			this.phase = m.phase;
			this.map = m.map;
			this.settings = { ...DEFAULTS, ...m.settings };
			this.setRoster(m.roster);
			this.hooks.welcome(this);
		} else if (m.t === "roster") this.setRoster(m.roster);
		else if (m.t === "settings") { this.settings = { ...DEFAULTS, ...m.s }; this.hooks.settings?.(this.settings); }
		else if (m.t === "P") {
			const now = performance.now();
			for (const [id, x, y, flags, hop] of m.l || []) if (id !== this.me) this.hooks.pos(id, now, x, y, !!(flags & 1), !!(flags & 2), hop);
		} else if (m.t === "count") this.hooks.countdown(m.s | 0);
		else if (m.t === "start") { this.phase = "game"; this.map = m.map; this.hooks.start(m.map, m.order || []); }
		else if (m.t === "end") { this.phase = "lobby"; this.map = "lobby"; this.hooks.end(); }
		else if (typeof m.t === "string") this.hooks.game?.(m);
	}

	setRoster(list) {
		this.roster = new Map((list || []).map((p) => [p.id, p]));
		this.hooks.roster(this.players);
	}

	// ---- both ----
	// Called every frame with this page's crewmate.
	tick(now, me) {
		if (now - this.sentAt < SEND_MS || this.me == null) return;
		this.sentAt = now;
		if (!this.isHost) {
			this.room.send(0, { t: "p", x: round(me.x), y: round(me.y), f: me.flip ? 1 : 0, m: me.moving ? 1 : 0, h: me.hop }, false);
			return;
		}
		this.pos.set(0, [me.x, me.y, (me.flip ? 1 : 0) | (me.moving ? 2 : 0), me.hop]);
		const l = [];
		for (const [id, [x, y, flags, hop]] of this.pos) if (this.roster.has(id)) l.push([id, round(x), round(y), flags, hop]);
		this.room.broadcast({ t: "P", l }, false);
	}

	// The match's messages: to the host's rules, and from them to one or all.
	ask(m) {
		if (this.isHost) queueMicrotask(() => this.hooks.request?.(0, m));
		else this.room.send(0, m);
	}

	tell(id, m) {
		if (id === this.me) queueMicrotask(() => this.hooks.game?.(m));
		else this.room.send(id, m);
	}

	tellAll(m) {
		this.room.broadcast(m);
		queueMicrotask(() => this.hooks.game?.(m));
	}

	pickColor(c) {
		if (this.isHost) {
			const me = this.roster.get(0);
			if (this.freeColor(c) === c) { me.color = c; this.sendRoster(); }
		} else this.room.send(0, { t: "color", c });
	}

	pickLook(look) {
		if (this.isHost) {
			this.roster.get(0).look = this.hooks.clean(look);
			this.sendRoster();
		} else this.room.send(0, { t: "look", l: look });
	}

	leave() {
		clearTimeout(this.countTimer);
		this.room.close();
	}
}

const round = (v) => Math.round(v * 1000) / 1000;
