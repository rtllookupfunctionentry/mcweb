// The ship's own sounds around the player, none of them from a screen: the
// hum everywhere (the ship's AmbientSoundPlayer), each room's own hum,
// louder the nearer you are (SkeldShipRoom.AmbientSound), your footsteps on
// the floor of the room you're in (the walk clip's PlayStepSound events and
// the room's FootStepSounds), the engines' steam and sparks (their clips'
// events, played by EngineBehaviour), and in the lobby the Skeld's theme
// (LobbyBehaviour.MapTheme, on the music slider) then the dropship's hum.
const SHIP_HUM = 0.9; // AmbientSoundPlayer.MaxVolume (no hit areas: everywhere)
const LOBBY_HUM = 1;
const HUM_AFTER_S = 1; // DelayPlayDropshipAmbience's wait (a guess: its code isn't in the export)
const STEP_VOLUME = 1; // the player's FootSteps AudioSource
const SAME_SOUND_S = 0.3; // an engine's sound asked for twice at once plays once (a named sound)

export class ShipSounds {
	constructor(sounds, A) {
		this.sounds = sounds;
		this.A = A;
		this.S = A.manifest.values.sounds || {};
		this.loops = new Map(); // clip -> handle
		this.lastT = null;
		this.recent = new Map(); // engine + sound -> when it last started
		this.now = 0;
		this.was = null; // where the last update was
		this.theme = null;
		this.inLobby = 0; // seconds since arriving in the lobby
	}

	// A looping clip at a volume (about 0: stopped).
	loop(key, volume) {
		if (!key) return;
		let h = this.loops.get(key);
		if (volume <= 0.001) {
			if (h) { h.stop(); this.loops.delete(key); }
			return;
		}
		if (!h) this.loops.set(key, this.sounds.play(key, { loop: true, volume }));
		else h.volume = volume;
	}

	reset() {
		for (const h of this.loops.values()) h?.stop();
		this.loops.clear();
		this.lastT = null;
		this.theme?.stop();
		this.theme = null;
		this.was = null;
	}

	// where: "lobby", "ship" (playing on the ship) or null (quiet: menus,
	// meetings, the end).
	update(dt, { world, me, feet, where }) {
		this.now += dt;
		const want = new Map(); // clip -> volume
		const add = (key, v) => { if (key) want.set(key, Math.max(want.get(key) || 0, v)); };
		const x = me.x, y = me.y + feet;
		// The theme once on arriving in the lobby (each time: the game loads
		// the lobby afresh after a round), the hum a moment later.
		if (where === "lobby" && this.was !== "lobby") {
			this.theme?.stop();
			this.theme = this.S.lobbyTheme ? this.sounds.stream(this.S.lobbyTheme) : null;
			this.inLobby = 0;
		} else if (where !== "lobby" && this.was === "lobby") {
			this.theme?.stop();
			this.theme = null;
		}
		this.was = where;
		if (where === "lobby") {
			this.inLobby += dt;
			if (this.inLobby >= HUM_AFTER_S) add(this.S.lobbyAmbience, LOBBY_HUM);
		}
		if (where === "ship") {
			add(this.S.shipAmbience, SHIP_HUM);
			for (const r of world.map.rooms || []) {
				const a = r.ambient;
				if (!a) continue;
				const d = distToPoly(r.pts, x - a.offset[0], y - a.offset[1]);
				add(a.sound, a.volume * Math.max(0, 1 - d / a.reach));
			}
		}
		for (const key of [...this.loops.keys()]) if (!want.has(key)) this.loop(key, 0);
		for (const [key, v] of want) this.loop(key, v);

		// Footsteps (yours only, not a ghost's) at the walk clip's events.
		const walk = this.A.manifest.anims.walk;
		if (where && walk?.events?.length && me.moving && !me.dead && this.lastT != null && me.t > this.lastT) {
			if (walk.events.some(([et]) => crossed(walk.length, et, this.lastT, me.t))) {
				const room = roomAt(world.map.rooms || [], x, y);
				const steps = room?.steps;
				if (steps?.length) this.sounds.play(steps[Math.floor(Math.random() * steps.length)], { volume: STEP_VOLUME });
			}
		}
		this.lastT = me.t;

		// The engines' steam and sparks, where they are.
		for (const [l, name] of world.fired || []) {
			const key = l.sounds?.[name];
			if (!where || !key) continue;
			const engine = l.o.slice(0, l.o.lastIndexOf("/")) + "|" + name;
			if (this.now - (this.recent.get(engine) ?? -1) < SAME_SOUND_S) continue;
			this.recent.set(engine, this.now);
			this.sounds.play(key, { at: [l.x, l.y], far: l.sounds.far });
		}
	}
}

// Whether a looping clip of length len passes time et between a and b.
export const crossed = (len, et, a, b) => Math.floor((b - et) / len) > Math.floor((a - et) / len);

// The room a point is in: a room before a hallway (they overlap at doors).
function roomAt(rooms, x, y) {
	let hall = null;
	for (const r of rooms) {
		if (!inPoly(r.pts, x, y)) continue;
		if (r.id !== 0) return r;
		hall ||= r;
	}
	return hall;
}

function inPoly(p, x, y) {
	let inside = false;
	for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
		const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

// How far a point is from a room (0 inside it).
function distToPoly(p, x, y) {
	if (inPoly(p, x, y)) return 0;
	let best = Infinity;
	for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
		const ax = p[j], ay = p[j + 1], bx = p[i], by = p[i + 1];
		const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
		const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
		best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
	}
	return best;
}
