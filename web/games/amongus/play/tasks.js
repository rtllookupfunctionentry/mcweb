// The crew's tasks, as the game's NormalPlayerTask and its kinds have them:
// which ones each player gets (dealt as ShipStatus does), each one's steps
// and the consoles they're done at, and its line in the task list.

// TaskTypes (the game's enum), the ones The Skeld has.
export const TT = {
	SubmitScan: 0, PrimeShields: 1, FuelEngines: 2, ChartCourse: 3, StartReactor: 4, SwipeCard: 5, ClearAsteroids: 6, UploadData: 7,
	InspectSample: 8, EmptyChute: 9, EmptyGarbage: 10, AlignEngineOutput: 11, FixWiring: 12, CalibrateDistributor: 13, DivertPower: 14,
	UnlockManifolds: 15, ResetReactor: 16, FixLights: 17, CleanO2Filter: 18, FixComms: 19, RestoreOxy: 20, StabilizeSteering: 21, VentCleaning: 60,
};

// Words (the game's string ids): a task kind's name, a room's name.
// The names run in task-kind order from 44, with "Download Data" after
// Upload Data (so 8-13 sit one further on) and none for Divert Power.
const TASK_NAME = { 15: 59, 16: 60, 17: 61, 18: 64, 19: 62, 20: 63, 21: 65, 60: 2225 };
// (Other ships': the pack's table by name, set once loaded: setNames.)
const NAMES = { room: {}, task: {} };
export const setNames = (V) => Object.assign(NAMES, V?.names || {});
export const taskName = (type) => TASK_NAME[type] ?? NAMES.task[type] ?? (type >= 8 && type <= 13 ? 45 : 44) + type;
export const roomName = (room) => NAMES.room[room] ?? 20 + room;
const S = { divertTo: 42, acceptPower: 43, download: 52, upload: 51 };
const GREEN = "#00DD00FF", YELLOW = "#FFFF00FF";

// A ship's tasks in one list: common, long, short. A task is its index here
// (what the host deals and players report back).
export const allTasks = (V) => [...V.tasks.common, ...V.tasks.long, ...V.tasks.short];

// Host: each player's tasks (ids -> [task index]), dealt as ShipStatus.Begin
// does: the same common tasks for everyone; long and short ones off shuffled
// decks shared by all players, each player skipping kinds they already have.
export function dealTasks(V, settings, ids, rnd = Math.random) {
	const list = allTasks(V), nC = V.tasks.common.length, nL = V.tasks.long.length;
	const deck = (from, n) => shuffle(Array.from({ length: n }, (_, k) => from + k), rnd);
	const common = deck(0, nC), long = deck(nC, nL), short = deck(nC + nL, V.tasks.short.length);
	const nCommon = Math.min(settings.commonTasks | 0, common.length), nLong = settings.longTasks | 0;
	// No tasks at all set: everyone still gets a short one.
	const nShort = nCommon + nLong + (settings.shortTasks | 0) === 0 ? 1 : settings.shortTasks | 0;
	const used = new Set(), shared = [];
	const at = { common: 0, long: 0, short: 0 };
	const add = (key, cards, count, out) => {
		for (let got = 0, tries = 0; got < count && cards.length && tries++ < 1000;) {
			if (at[key] >= cards.length) {
				at[key] = 0;
				shuffle(cards, rnd);
				if (cards.every((i) => used.has(list[i].type))) used.clear(); // not enough kinds
			}
			const i = cards[at[key]++];
			if (used.has(list[i].type)) continue;
			used.add(list[i].type);
			out.push(i);
			got++;
		}
	};
	add("common", common, nCommon, shared);
	const out = new Map();
	for (const id of ids) {
		used.clear();
		const mine = [...shared];
		add("long", long, nLong, mine);
		add("short", short, nShort, mine);
		out.set(id, mine);
	}
	return out;
}

function shuffle(a, rnd) {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(rnd() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

// One of this player's tasks.
export class Task {
	constructor(def, i, consoles) {
		this.def = def;
		this.i = i; // index in allTasks
		this.step = 0;
		this.stage = 0; // Fuel Engines: can, engine, can, engine
		this.timer = null; // Inspect Sample: seconds left once started (0: ready)
		this.data = null; // what its screen keeps between visits
		// Fix Wiring: three of the wire panels, in their order on the ship.
		if (def.type === TT.FixWiring) {
			const ids = [...new Set(consoles.filter((c) => c.types.includes(TT.FixWiring)).map((c) => c.id))];
			this.data = shuffle(ids, Math.random).slice(0, def.steps).sort((a, b) => a - b);
		}
		// Clean Vent: one of the vents, at random.
		if (def.type === TT.VentCleaning) {
			const ids = consoles.filter((c) => c.types.includes(TT.VentCleaning)).map((c) => c.id);
			this.data = ids[Math.floor(Math.random() * ids.length)] ?? 0;
		}
	}

	get type() { return this.def.type; }
	// The screen for its current step (Polus's weather: the lab's for the second).
	get mg() { return this.step > 0 && this.def.mg2 ? this.def.mg2 : this.def.mg; }
	get done() { return this.step >= this.def.steps; }
	get started() { return this.step > 0 || this.stage > 0 || this.timer != null; }
	get timing() { return this.timer != null && this.timer > 0; }

	// Whether this task's current step is done at console c (ValidConsole).
	valid(c) {
		if (this.done) return false;
		const t = this.type, d = this.def;
		if (t === TT.FixWiring) return c.types.includes(t) && c.id === this.data[this.step];
		if (t === TT.VentCleaning) return c.types.includes(t) && c.id === this.data;
		if (t === TT.AlignEngineOutput) return c.types.includes(t) && c.id === this.step;
		if (t === TT.UploadData) return this.step === 0 ? c.room === d.room && hasStep(c, t, 0) : c.room === d.endAt && c.types.includes(t);
		if (t === TT.DivertPower) return this.step === 0 ? c.types.includes(t) : c.room === d.target && hasStep(c, t, 1);
		if (t === TT.FuelEngines) return hasStep(c, t, this.stage);
		// Polus: its own weather node first, then the lab (WeatherNodeTask).
		if (d.kind === "WeatherNodeTask") return this.step === 0 ? c.types.includes(t) && c.id === d.node : hasStep(c, t, 1);
		// Polus: each of the three valves once (WaterWayTask).
		if (d.kind === "WaterWayTask") return c.types.includes(t) && !(this.data || []).includes(c.id);
		return c.types.includes(t) || hasStep(c, t, this.step);
	}

	// Where its current step is done (the first console that's valid).
	consoleNow(consoles) { return consoles.find((c) => this.valid(c)) || null; }

	// Its line in the task list (AppendTaskText): "Room: Task (1/2)",
	// yellow once started, green when done.
	line(A, consoles) {
		const t = this.type, d = this.def;
		const at = this.consoleNow(consoles);
		const room = A.str(roomName(at ? at.room : this.done && d.endAt != null ? d.endAt : d.room));
		let name;
		if (t === TT.UploadData) name = A.str(this.step === 0 ? S.download : S.upload);
		else if (t === TT.DivertPower) name = this.step === 0 ? A.str(S.divertTo, A.str(roomName(d.target))) : A.str(S.acceptPower);
		else name = A.str(taskName(t));
		let s = `${room}: ${name}`;
		if (d.timer && this.timing) s += ` (${Math.floor(this.timer)}s)`;
		else if (d.showStep) s += ` (${this.step}/${d.steps})`;
		if (this.done) return `<color=${GREEN}>${s}</color>`;
		if (this.started) return `<color=${YELLOW}>${s}</color>`;
		return s;
	}

	// A step done; true when that finished the task.
	next() {
		if (this.done) return false;
		if (this.type === TT.FuelEngines) {
			this.stage++;
			if (this.stage % 2) return false; // filled the can
		}
		this.step++;
		return this.done;
	}
}

const hasStep = (c, t, step) => c.valid.some((v) => v.t === t && v.step === step);
