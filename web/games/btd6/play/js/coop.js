// Co-op: a match of up to four players (the game's Create Match / Join Match, by
// code). The host's page keeps the lobby (CoopLobbyScreen: the four player slots,
// the map, difficulty and mode, everyone Ready) and, in the game, the clock: each
// player's action goes to the host, which stamps it with the tick it happens on and
// sends it to everyone; every page runs the same sim up to the host's latest tick
// and does each action at its tick (lockstep), so the games stay the same.
import { Room, MAX_PLAYERS } from "./net.js";

const VERSION = 1; // (pages of other versions can't play together)
const HASH_EVERY = 300; // ticks between the host's checks that the games match
const LOAD_WAIT = 90000; // ms the host waits for everyone's game to load before going without them

export class CoopSession {
	// me: { name, hero, rank }; onChange(): the lobby changed; onStart(game); onEnd(reason)
	constructor(me, hooks) {
		this.me = 0; // my slot
		this.self = me;
		this.hooks = hooks;
		this.room = null;
		this.isHost = false;
		this.lobby = { map: null, difficulty: "Easy", mode: "Standard", slots: new Array(MAX_PLAYERS).fill(null), closed: new Array(MAX_PLAYERS).fill(false) };
		this.game = null; // the started game: { map, difficulty, mode, seed, mk, players }
		this.lockstep = null;
		this.loaded = new Set(); // (host) the players whose game has loaded
		this.gone = new Set(); // (host) the players who left the game
		this.early = []; // what came before this page's game was ready (its Lockstep takes it)
	}
	get code() { return this.room?.code || ""; }
	get count() { return this.lobby.slots.filter(Boolean).length; }
	// Create Match: a new lobby with this map, the host in slot 1
	static async host(me, map, hooks) {
		const s = new CoopSession(me, hooks);
		s.isHost = true;
		s.lobby.map = map;
		s.lobby.slots[0] = { peer: -1, name: me.name, hero: me.hero, rank: me.rank, ready: false };
		s.room = await Room.host((e) => s.event(e));
		return s;
	}
	// Join Match: the lobby with this code (rejects if it can't be found, is full or is playing)
	static async join(code, me, hooks) {
		const s = new CoopSession(me, hooks);
		await new Promise((resolve, reject) => {
			s.welcome = { resolve, reject };
			Room.join(code, (e) => s.event(e)).then((room) => {
				s.room = room;
				room.send(0, { t: "hello", v: VERSION, name: me.name, hero: me.hero, rank: me.rank });
			}, reject);
		});
		return s;
	}
	event(e) {
		if (this.isHost) {
			if (e.type === "leave") this.dropPeer(e.peer);
			else if (e.type === "msg") this.fromPeer(e.peer, e.data);
			return;
		}
		if (e.type === "msg") this.fromHost(e.data);
		else if (e.type === "lost") { if (this.welcome) this.welcome.reject(new Error("CoopLobbyNotFound")); else this.hooks.onEnd?.("CoopDisconnected"); }
	}
	slotOf(peer) { return this.lobby.slots.findIndex((p) => p && p.peer === peer); }
	// ---- the host ----
	fromPeer(peer, m) {
		const L = this.lobby;
		if (m.t === "hello") {
			const free = L.slots.findIndex((p, i) => !p && !L.closed[i]);
			if (m.v !== VERSION) { this.room.send(peer, { t: "no", why: "CoopLobbyNotCompatible" }); return; }
			if (this.game) { this.room.send(peer, { t: "no", why: "CoopGameUnavailable" }); return; }
			if (free < 0) { this.room.send(peer, { t: "no", why: "CoopLobbyIsFull" }); return; }
			L.slots[free] = { peer, name: String(m.name || "Player").slice(0, 24), hero: m.hero, rank: m.rank | 0, ready: false };
			this.share();
			return;
		}
		const i = this.slotOf(peer);
		if (i < 0) return;
		if (this.game) {
			// (an action: stamped once its models are loaded here, as the player's)
			if (m.t === "q" && m.c && typeof m.c.k === "string") { m.c.p = i; if (this.lockstep) this.lockstep.fromPlayer(m.c); else this.early.push(m.c); }
			else if (m.t === "loaded") this.loaded.add(i);
			return;
		}
		if (m.t === "hero") { L.slots[i].hero = m.hero; L.slots[i].ready = false; this.share(); }
		else if (m.t === "ready") { L.slots[i].ready = !!m.on; this.share(); this.maybeStart(); }
	}
	dropPeer(peer) {
		const i = this.slotOf(peer);
		if (i < 0) return;
		if (this.game) { this.gone.add(i); if (this.lockstep) this.lockstep.stamp({ k: "left", p: i }); else this.early.push({ k: "left", p: i, now: true }); return; }
		this.lobby.slots[i] = null;
		this.share();
	}
	// the lobby to everyone (each told their slot)
	share() {
		const L = this.lobby, plain = { ...L, slots: L.slots.map((p) => p && { name: p.name, hero: p.hero, rank: p.rank, ready: p.ready }) };
		L.slots.forEach((p, i) => { if (p && p.peer >= 0) this.room.send(p.peer, { t: "lobby", you: i, lobby: plain }); });
		this.hooks.onChange?.();
	}
	setLobby(k, v) {
		if (!this.isHost || this.game) return;
		this.lobby[k] = v;
		for (const p of this.lobby.slots) if (p) p.ready = false;
		this.share();
	}
	// a slot closed or opened (its player, if any, sent away)
	toggleSlot(i) {
		const L = this.lobby;
		if (!this.isHost || i === 0 || this.game) return;
		if (L.slots[i]) { const peer = L.slots[i].peer; L.slots[i] = null; this.room.send(peer, { t: "no", why: "CoopLobbyNotAvailable" }); setTimeout(() => this.room.kick(peer), 200); }
		L.closed[i] = !L.closed[i];
		this.share();
	}
	// everyone Ready (two players at least): the game, on every page at once
	maybeStart() {
		const L = this.lobby, players = L.slots.filter(Boolean);
		if (this.game || players.length < 2 || players.some((p) => !p.ready)) return;
		// (the players in slot order, packed: slot i is player i in the game)
		const order = L.slots.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
		const slots = order.map((i) => L.slots[i]);
		L.slots = new Array(MAX_PLAYERS).fill(null);
		slots.forEach((p, i) => { L.slots[i] = p; });
		const game = { map: L.map, difficulty: L.difficulty, mode: L.mode, seed: (Math.random() * 2 ** 31) >>> 0 || 1, mk: this.self.mk || [], players: slots.map((p) => ({ name: p.name, hero: p.hero })) };
		slots.forEach((p, i) => { if (p.peer >= 0) this.room.send(p.peer, { t: "start", you: i, game }); });
		this.started(game);
	}
	// ---- a joined player ----
	fromHost(m) {
		if (m.t === "no") { if (this.welcome) { this.welcome.reject(new Error(m.why)); this.welcome = null; this.room?.close(); } else this.hooks.onEnd?.(m.why); return; }
		if (m.t === "lobby") {
			this.me = m.you;
			this.lobby = m.lobby;
			if (this.welcome) { this.welcome.resolve(); this.welcome = null; }
			this.hooks.onChange?.();
			return;
		}
		if (m.t === "start") { this.me = m.you; this.started(m.game); return; }
		if (this.lockstep) this.lockstep.fromHost(m);
		else if (this.game) this.early.push(m);
	}
	send(m) { if (this.isHost) this.fromPeer(-1, m); else this.room.send(0, m); }
	setHero(hero) {
		this.self.hero = hero;
		if (this.isHost) { const p = this.lobby.slots[0]; if (p) { p.hero = hero; p.ready = false; } this.share(); }
		else this.room.send(0, { t: "hero", hero });
	}
	setReady(on) {
		if (this.isHost) { this.lobby.slots[0].ready = on; this.share(); this.maybeStart(); }
		else this.room.send(0, { t: "ready", on });
	}
	started(game) {
		this.game = game;
		this.hooks.onStart?.(game);
	}
	leave() { this.room?.close(); this.room = null; this.ticker?.stop(); }
}

// The game's clock and actions, alike on every page. prep(c): an action's models loaded;
// exec(c): it done. The host's page runs freely and sends its tick each frame (the
// frontier); the others run up to it, each action at its tick (all of them ready).
export class Lockstep {
	constructor(session, sim, prep, exec) {
		this.s = session; this.sim = sim; this.prep = prep; this.exec = exec;
		this.due = []; // { at, c, ready } in the host's order
		this.frontier = 0;
		this.hashes = new Map(); // (joined) the host's checks: tick -> hash
		this.desync = false;
		this.sent = -1;
		this.go = false; // (host) everyone's game loaded: the clock runs
		this.since = performance.now();
		session.lockstep = this;
		const early = session.early;
		session.early = [];
		if (this.isHost) for (const c of early) { if (c.now) this.stamp(c); else this.fromPlayer(c); }
		else for (const m of early) this.fromHost(m);
		// (this page's game is ready: the host starts once everyone's is)
		session.send({ t: "loaded" });
	}
	// (host) every player still here has loaded (or it's been too long)
	ready() {
		const s = this.s, n = s.game.players.length;
		for (let i = 0; i < n; i++) if (!s.loaded.has(i) && !s.gone.has(i) && performance.now() - this.since < LOAD_WAIT) return false;
		return true;
	}
	get isHost() { return this.s.isHost; }
	// my own action: the host stamps it now; the others send it to the host
	send(c) { if (this.isHost) this.stamp(c); else this.s.room?.send(0, { t: "q", c }); }
	// (host) a player's action: stamped once ready here
	fromPlayer(c) { this.prep(c).then(() => this.stamp(c), (e) => console.error("btd6 co-op: an action failed to load", e)); }
	// (host) at the tick now (done before the next step), here and everywhere
	stamp(c) {
		const at = this.sim.tick;
		this.s.room?.broadcast({ t: "c", at, c });
		this.due.push({ at, c, ready: true });
	}
	fromHost(m) {
		if (m.t === "f") { if (m.at > this.frontier) this.frontier = m.at; return; }
		if (m.t === "c") {
			const e = { at: m.at, c: m.c, ready: false };
			this.due.push(e);
			this.prep(m.c).then(() => { e.ready = true; }, (err) => { console.error("btd6 co-op: an action failed to load", err); e.ready = true; });
			return;
		}
		if (m.t === "h") this.hashes.set(m.at, m.h);
	}
	// the actions stamped up to this tick, in order; false while one isn't loaded (wait)
	runDue() {
		const t = this.sim.tick;
		while (this.due.length && this.due[0].at <= t) {
			const e = this.due[0];
			if (!e.ready) return false;
			this.due.shift();
			try { this.exec(e.c); } catch (err) { console.error("btd6 co-op: an action failed", e.c, err); }
		}
		return true;
	}
	// the games' check: what most of the sim comes to at a tick
	hash() {
		const s = this.sim, B = s.bloons;
		let h = s.lives * 31 + s.round * 7 + s.towers.length * 131 + s.nextUid * 17 + s.pops;
		for (const c of s.purse) h = (h * 33 + Math.round(c)) | 0;
		for (let i = 0; i < B.n; i += 7) if (B.alive[i]) h = (h * 31 + Math.round(B.dist[i] * 16)) | 0;
		return h | 0;
	}
	check() {
		const t = this.sim.tick;
		if (t % HASH_EVERY) return;
		if (this.isHost) { this.s.room?.broadcast({ t: "h", at: t, h: this.hash() }); return; }
		const want = this.hashes.get(t);
		if (want === undefined) return;
		this.hashes.delete(t);
		if (want !== this.hash() && !this.desync) { this.desync = true; console.error(`btd6 co-op: this game no longer matches the host's (tick ${t})`); }
	}
	// a frame's worth of ticks (ticks: what the clock wants); the ticks run
	advance(ticks) {
		const s = this.sim;
		let n = 0;
		if (this.isHost) {
			if (!this.go && !(this.go = this.ready())) return 0;
			for (; n < ticks; n++) { this.runDue(); this.check(); s.step(); }
			this.runDue();
			if (s.tick !== this.sent) { this.sent = s.tick; this.s.room?.broadcast({ t: "f", at: s.tick }); }
			return n;
		}
		// (behind the host: catch up, quicker the further)
		const behind = this.frontier - s.tick, want = behind > 12 ? Math.min(behind, Math.max(ticks, Math.ceil(behind / 4)), 240) : ticks;
		for (; n < want && s.tick < this.frontier; n++) { if (!this.runDue()) break; this.check(); s.step(); }
		return n;
	}
	get waiting() { return this.isHost ? !this.go : this.sim.tick >= this.frontier; }
}

// A clock that keeps going while the page's frames don't (requestAnimationFrame stops in a
// hidden or covered tab; a worker's timer isn't slowed): fn(dt) about 20 times a second while
// there's been no frame (frame(): one drawn) for a quarter of a second
export function hiddenTicker(fn) {
	let last = performance.now(), seen = last, worker = null, timer = 0;
	const tick = () => { const now = performance.now(), dt = Math.min(1, (now - last) / 1000); last = now; if (document.hidden || now - seen > 250) fn(dt); };
	try {
		const url = URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 50);"], { type: "text/javascript" }));
		worker = new Worker(url);
		URL.revokeObjectURL(url);
		worker.onmessage = tick;
	} catch {
		timer = setInterval(tick, 50);
	}
	document.addEventListener("visibilitychange", () => { last = performance.now(); });
	return { frame: () => { seen = last = performance.now(); }, stop: () => { worker?.terminate(); clearInterval(timer); } };
}
