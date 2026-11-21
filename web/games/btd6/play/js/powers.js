// Powers in a game (model/powers.json, the PowerModels a player can buy with
// Monkey Money): the instant ones (Super Monkey Storm, Monkey Boost, Thrive,
// Time Stop), the Cash Drop (its crate where it is dropped), the track items (Road Spikes, Glue Trap, MOAB Mine,
// Camo Trap: a projectile left on the track) and the towers (Banana Farmer,
// Pontoon, Portable Lake, Tech Bot, Energizing Totem). One is used from the
// player's stock (profile) each time: fits() checks it can go there, then apply()
// does it (in co-op, on every player's page at the tick the host gives it).
const FPS = 60;
// how near the track a track item must go (the game's own check is the path's
// collision; this is its width, about)
const ON_TRACK = 9;
// the instant ones apply() knows
const INSTANT = new Set(["SuperMonkeyStorm", "MonkeyBoost", "Thrive", "DartTime"]);
// the map's rectangle (Constants.worldXMin..Max / worldZMin..Max): where a Cash Drop can go
const WORLD_X = 150, WORLD_Y = 116;

export class Powers {
	constructor(sim, model, profile, list) {
		this.sim = sim;
		this.model = model;
		this.profile = profile;
		this.list = list; // pack.ix.game.powers: { id, mm, qty, between, tower, icon }
		this.defs = new Map();
		this.ready = new Map(); // the compiled ones loaded (apply needs its own)
	}
	// the compiled power: { kind: "instant" | "drop" | "track" | "tower", tower, proj, beh }
	async def(id) {
		if (!this.defs.has(id)) this.defs.set(id, this.model.power(id).then((d) => { this.ready.set(id, d); return d; }));
		return this.defs.get(id);
	}
	count(id) { return this.profile.powers(id); }
	// none in CHIMPS (the P), nor in Deflation (its cash is fixed: no Cash Drop or Thrive)
	get allowed() { return !this.sim.rules.chimps && !this.sim.rules.deflation; }
	// the instant ones only during a round
	usable(p) {
		if (!this.allowed || !this.count(p.id)) return false;
		return p.between || this.sim.roundActive;
	}
	onTrack(x, y) {
		for (const p of this.sim.livePaths) {
			const L = p.lut;
			for (let k = 0; k < L.length; k += 2) { const dx = x - L[k], dy = y - L[k + 1]; if (dx * dx + dy * dy <= ON_TRACK * ON_TRACK) return true; }
		}
		return false;
	}
	// can power id be used (at x, y for a track item or tower)? (its def loaded)
	fits(id, x, y) {
		const d = this.ready.get(id);
		if (!d) return false;
		if (d.kind === "instant") return INSTANT.has(id);
		if (d.kind === "track") return this.onTrack(x, y);
		// CashDrop.CheckLocation: anywhere
		if (d.kind === "drop") return Math.abs(x) <= WORLD_X && Math.abs(y) <= WORLD_Y;
		return this.sim.canPlace(d.tower, x, y);
	}
	// power id used (from the stock already): an instant one now, a track item or a tower at
	// (x, y); the placed tower, true, or null
	apply(id, x, y) {
		const d = this.ready.get(id), s = this.sim;
		if (!d || !this.allowed) return null;
		if (d.kind === "instant") {
			const b = d.beh;
			switch (id) {
				// DamageAllModel: every bloon on screen takes amount (what is left goes to its children)
				case "SuperMonkeyStorm": {
					const B = s.bloons, n = B.n;
					for (let i = 0; i < n; i++) if (B.alive[i]) s.damage(i, b.amount, true, 0);
					break;
				}
				// MonkeyBoostModel: every tower's attack rate x rateScale for duration seconds
				case "MonkeyBoost": s.powerEffect("rate", b.rateScale, Math.round(b.duration * FPS)); break;
				// ThriveModel: pops and tower income x cashScale for the rest of this round and the next
				case "Thrive": s.powerEffect("cash", b.cashScale, 0, 2); break;
				// DartTimeModel: bloons at bloonSpeed, towers at towerAttackSpeed, for duration seconds
				case "DartTime": {
					const fr = Math.round(b.duration * FPS);
					s.powerEffect("speed", b.bloonSpeed, fr);
					s.powerEffect("rate", 1 / b.towerAttackSpeed, fr);
					break;
				}
				default: return null;
			}
			return true;
		}
		// CashDrop.Activate: its crate (a CashModel pickup) where it was dropped
		if (d.kind === "drop") {
			if (!this.fits(id, x, y)) return null;
			s.registerProjectiles(d.tower, d.proj);
			s.spawn(d.proj, x, y, 0);
			return true;
		}
		if (d.kind === "track") {
			if (!this.onTrack(x, y)) return null;
			s.registerProjectiles(d.tower, d.proj);
			s.spawn(d.proj, x, y, 0);
			return true;
		}
		if (!s.canPlace(d.tower, x, y)) return null;
		s.registerTower(d.tower);
		const t = s.addTower(d.tower, x, y);
		t.power = id;
		return t;
	}
}
