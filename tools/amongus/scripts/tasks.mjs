// A ship's tasks: the task lists (ShipStatus Common/Long/ShortTasks: each
// task's kind, room, steps and screen), the consoles they're done at, the
// rooms (for the room's name at the bottom of the screen), and each task's
// screen: the minigame prefab as a UI screen plus its script's settings,
// with references to its own parts turned into node paths.
import { readPrefab, apply } from "./read-prefab.mjs";
import { extractUi } from "./ui.mjs";
import { readAnim } from "./anims.mjs";
import { num } from "./unity-yaml.mjs";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const int32s = (hex) => (String(hex || "").match(/.{8}/g) || []).map((h) => Buffer.from(h, "hex").readInt32LE(0));
const round = (v) => Math.round(v * 10000) / 10000;
// Screens whose every script's fields are kept (see screenOf), and scripts
// never needed from them (text set by the screens themselves).
const ALL_SCRIPTS = new Set(["ShipMap", "HqMap", "PbMap", "TaskIcon", "PooledIcon", "SurvMinigame", "SwitchMinigame", "ResetReactorMinigame", "KeyPadDisarmMinigame", "RadioMinigame"]);
const SKIP_SCRIPTS = new Set(["TextMeshPro", "TextMeshProUGUI", "TextTranslatorTMP"]);
const SKIP_ROOT = new Set(["TouchpadBehavior", "ObjectPoolBehavior", "AspectSize"]); // never a screen's own script

// Whether a script is one of the game's Minigame kinds (its stub says so).
const minigameScripts = new Map();
function isMinigame(index, name) {
	if (!minigameScripts.has(name)) {
		const cs = join(index.assets, "Scripts", "Assembly-CSharp", name + ".cs");
		minigameScripts.set(name, existsSync(cs) && /class\s+\w+\s*:\s*Minigame\b/.test(readFileSync(cs, "utf8")));
	}
	return minigameScripts.get(name);
}

export function extractTasks(index, packer, fonts, strings, shipPath) {
	const p = readPrefab(index, shipPath);
	const warnings = [];
	const ship = p.objects.find((o) => o.components.some((c) => /ShipStatus$/.test(c.script || "")));
	const status = ship.components.find((c) => /ShipStatus$/.test(c.script || "")).data;

	// Consoles: where, how close, the room, which tasks (TaskTypes: any step;
	// ValidTasks: one step of one task), and the sprite that lights up.
	const consoles = [];
	for (const o of p.objects) {
		if (!o.active) continue;
		// (A vent's VentCleaningConsole is the console for Clean Vent.)
		const c = o.components.find((x) => x.script === "Console" || x.script === "VentCleaningConsole");
		if (!c) continue;
		const d = c.data, [x, y] = apply(o.m, 0, 0);
		const img = d.Image?.fileID && d.Image.fileID !== "0" ? p.objectOf(d.Image)?.path : null;
		const entry = { x: round(x), y: round(y), r: num(d.usableDistance, 1), room: num(d.Room), id: num(d.ConsoleId), types: int32s(d.TaskTypes), valid: (d.ValidTasks || []).map((v) => ({ t: num(v.taskType), step: num(v.taskStep?.min) })), o: o.path };
		if (c.script === "VentCleaningConsole") entry.vent = o.path;
		if (d.GhostsIgnored === "1") entry.noGhosts = 1;
		if (d.onlyFromBelow === "1") entry.below = 1;
		if (d.checkWalls === "1") entry.walls = 1;
		if (img) entry.img = img;
		// Its colliders' box on the map: a console is outlined while it overlaps
		// the player's trigger box (PlayerControl's itemsInRange).
		const box = colliderBox(o);
		if (box) entry.hit = box.map(round);
		consoles.push(entry);
	}

	// The yellow arrow a task in progress points with (NormalPlayerTask.Arrow).
	let arrow = null;

	// Rooms: id (SystemTypes) and outline, for which room the player is in.
	const rooms = extractRooms(index, packer, p, warnings);

	// A prefab's script fields as the game needs them: numbers, colours,
	// curves, its own parts (node paths, by rel), sprites, animations, sounds
	// and other prefabs (packed as screens).
	const resolver = (mp, rel) => {
		const value = (v, depth = 0) => {
			if (v == null || depth > 6) return v ?? null;
			if (typeof v === "string") return /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(v) ? num(v) : v;
			if (Array.isArray(v)) return v.map((x) => value(x, depth + 1));
			if (typeof v !== "object") return v;
			if ("fileID" in v && !("serializedVersion" in v)) {
				if (v.fileID === "0" && !v.guid) return null;
				if (!v.guid) { const o = mp.objectOf(v); return o ? { node: rel(o) } : null; }
				const ap = index.path(v.guid) || "";
				if (/\.prefab$/.test(ap)) return { screen: screenOf(v) };
				if (/\.anim$/.test(ap)) return { anim: packer.anim(v, (r) => readAnim(index, packer, r)) };
				if (/\.(ogg|wav|mp3)$/i.test(ap)) return { sound: packer.sound(v) };
				const s = packer.sprite(v);
				return s ? { sprite: s } : { asset: ap.split("/").pop() };
			}
			if (v.m_Curve) return { curve: v.m_Curve.map((k) => [num(k.time), num(k.value), num(k.inSlope), num(k.outSlope)].map(round)) };
			const out = {};
			for (const [k, x] of Object.entries(v)) if (!/^m_|^serializedVersion$/.test(k)) out[k] = value(x, depth + 1);
			return out;
		};
		const fieldsOf = (c) => {
			const out = {};
			for (const [k, v] of Object.entries(c?.data || {})) if (!/^m_/.test(k)) out[k] = value(v);
			return out;
		};
		return { value, fieldsOf };
	};

	// The task screens, packed once each.
	const minigames = {};
	const screenOf = (ref) => {
		const path = index.path(ref.guid);
		if (!path) return null;
		const key = path.split("/").pop().replace(/\.prefab$/, "");
		if (key in minigames) return key;
		minigames[key] = null; // being packed
		const mp = readPrefab(index, path);
		const root = mp.objects.find((o) => !o.parent);
		const { ui, warnings: w } = extractUi(index, packer, fonts, strings, path);
		packer.screen("mg:" + key, ui);
		warnings.push(...w);
		// Its Minigame script if it has one (the Shapeshifter's menu has AspectSize first).
		const script = root.components.find((c) => c.script && isMinigame(index, c.script)) || root.components.find((c) => c.script && !SKIP_ROOT.has(c.script));
		const rel = (o) => (o === root ? "" : o.path.slice(root.path.length + 1));
		const { fieldsOf } = resolver(mp, rel);
		minigames[key] = { script: script?.script || null, f: fieldsOf(script) };
		// Screens inside the screen (Fuel Engines' stages): their settings by node path.
		const parts = {};
		for (const o of mp.objects) {
			if (o === root) continue;
			for (const c of o.components) if (c.script && isMinigame(index, c.script)) parts[rel(o)] = { script: c.script, f: fieldsOf(c) };
		}
		if (Object.keys(parts).length) minigames[key].parts = parts;
		// A pool of things it spawns (Clear Asteroids' asteroids): its prefab and size.
		// (The door log's is on its scroller's Inner.)
		const pool = root.components.find((c) => c.script === "ObjectPoolBehavior") || (key === "SecurityLogGame" ? mp.objects.flatMap((o) => o.components).find((c) => c.script === "ObjectPoolBehavior") : null);
		if (pool) minigames[key].pool = fieldsOf(pool);
		// Screens run by several scripts (the ship's map: its overlays, rooms'
		// sabotage buttons, counters): every script's fields by node path.
		if (ALL_SCRIPTS.has(key)) {
			const nodes = {};
			for (const o of mp.objects) for (const c of o.components) {
				if (!c.script || SKIP_SCRIPTS.has(c.script)) continue;
				(nodes[rel(o)] ||= {})[c.script] = fieldsOf(c);
			}
			minigames[key].nodes = nodes;
		}
		return key;
	};

	// The task lists.
	const task = (ref) => {
		const tp = readPrefab(index, index.path(ref.guid));
		const c = tp.objects.flatMap((o) => o.components).find((x) => /Task$/.test(x.script || ""));
		const d = c.data;
		const t = { key: tp.objects.find((o) => !o.parent).name, kind: c.script, type: num(d.TaskType), room: num(d.StartAt), steps: num(d.MaxStep, 1) };
		if (d.ShowTaskStep === "1") t.showStep = 1;
		if (d.ShowTaskTimer === "1") t.timer = 1;
		if (d.EndAt != null && c.script === "UploadDataTask") t.endAt = num(d.EndAt);
		if (d.TargetSystem != null) t.target = num(d.TargetSystem);
		if (d.MinigamePrefab?.guid) t.mg = screenOf(d.MinigamePrefab);
		// Polus's weather nodes: which node (NodeId), and the lab's screen after (Stage2Prefab).
		if (c.script === "WeatherNodeTask") { t.node = num(d.NodeId); if (d.Stage2Prefab?.guid) t.mg2 = screenOf(d.Stage2Prefab); }
		const a = d.Arrow?.fileID && d.Arrow.fileID !== "0" ? tp.objectOf(d.Arrow) : null;
		if (a) {
			t.arrow = 1;
			const sr = a.components.find((x) => x.type === "SpriteRenderer")?.data;
			const ab = a.components.find((x) => x.script === "ArrowBehaviour")?.data;
			if (sr && !arrow) arrow = { s: packer.sprite(sr.m_Sprite), c: ["r", "g", "b", "a"].map((k) => num(sr.m_Color?.[k], 1)), scale: num(ab?.MaxScale, 1), perc: num(ab?.perc, 0.925) };
		}
		return t;
	};
	const tasks = { common: (status.CommonTasks || []).map(task), long: (status.LongTasks || []).map(task), short: (status.ShortTasks || []).map(task) };

	// The ship's own things beyond tasks: vents, doors, cameras, the admin
	// table, the sabotages' tasks and screens, and its sounds.
	const S = resolver(p, (o) => o.path);
	const comps = (re) => p.objects.filter((o) => o.active).flatMap((o) => o.components.filter((c) => re.test(c.script || "")).map((c) => ({ o, c, f: S.fieldsOf(c) })));
	const at = (o) => apply(o.m, 0, 0).map(round);
	const spriteOf = (o) => { const sr = o?.components.find((x) => x.type === "SpriteRenderer")?.data; return sr ? packer.sprite(sr.m_Sprite) : null; };
	const vents = comps(/^Vent$/);
	const ventId = new Map(vents.map(({ o, f }) => [o.path, f.Id]));
	const shipData = {
		vents: vents.map(({ o, f }) => {
			const [x, y] = at(o);
			const arrow = f.Buttons?.[0]?.node ? p.objects.find((a) => a.path === f.Buttons[0].node) : null;
			// The red X on an arrow whose vent is being cleaned (CleaningIndicators, one per button).
			const ix = f.CleaningIndicators?.[0]?.node ? p.objects.find((a) => a.path === f.CleaningIndicators[0].node) : null;
			return {
				id: f.Id, x, y, o: o.path,
				// Connected vents (NearbyVents: Left, Right, Center).
				to: [f.Left, f.Right, f.Center].map((r) => (r?.node ? ventId.get(r.node) ?? null : null)),
				enter: f.EnterVentAnim?.anim || null, exit: f.ExitVentAnim?.anim || null,
				offset: [round(f.Offset?.x || 0), round(f.Offset?.y || 0)],
				arrow: arrow ? { s: spriteOf(arrow), scale: round(Math.hypot(arrow.m[0], arrow.m[1]) / Math.hypot(o.m[0], o.m[1])), r: round(num(arrow.components.find((x) => x.type === "CircleCollider2D")?.data.m_Radius, 0.3)), x: ix ? { s: spriteOf(ix), scale: round(Math.hypot(ix.m[0], ix.m[1]) / Math.hypot(arrow.m[0], arrow.m[1])) } : null } : null,
			};
		}),
		doors: comps(/Door$/).map(({ o, c, f }) => ({ o: o.path, kind: c.script, room: f.Room, open: f.OpenDoorAnim?.anim || null, close: f.CloseDoorAnim?.anim || null, openSound: f.OpenSound?.sound || null, closeSound: f.CloseSound?.sound || null,
			// MIRA HQ's: the balcony's sliding halves (SensorDoor) and decontamination's sprite (ManualDoor).
			...(c.script === "SensorDoor" ? { sides: [f.LeftSide?.node, f.RightSide?.node].filter(Boolean), dist: f.ActivationDistance, at: at(o) } : {}),
			...(c.script === "ManualDoor" ? { image: f.image?.node || o.path } : {}) })),
		// Security's cameras (ShipStatus.AllCameras is filled in at run time:
		// the prefab's order). Each view is centred on the camera's hallway
		// (its parent), not on the camera on the wall: that's where the game's
		// own views are (the code that places them didn't come out of the
		// export), checked against screenshots of Security.
		cams: comps(/^SurvCamera$/).map(({ o, f }) => {
			// (Polus's sit right under the ship: their view is the camera's own spot.)
			const [x, y] = at(o), [vx, vy] = o.parent?.parent ? at(o.parent) : [x, y];
			return { x, y, o: o.path, view: [vx, vy], size: f.CamSize, aspect: f.CamAspect, offset: [f.Offset?.x || 0, f.Offset?.y || 0], on: f.OnAnim?.anim || null, off: f.OffAnim?.anim || null, name: f.NewName };
		}),
		admin: comps(/^MapConsole$/).map(({ o, f }) => { const [x, y] = at(o); return { x, y, r: f.usableDistance, img: f.Image?.node || null, o: o.path, icon: f.useIcon }; }),
		systems: comps(/^SystemConsole$/).filter(({ f }) => !f.FreeplayOnly).map(({ o, f }) => ({ o: o.path, mg: f.MinigamePrefab?.screen || null })),
		map: status.MapPrefab?.guid ? screenOf(status.MapPrefab) : null,
		sabotageSound: S.value(status.SabotageSound)?.sound || null,
		ventMove: (S.value(status.VentMoveSounds) || []).map((v) => v?.sound).filter(Boolean),
		ventEnter: S.value(status.VentEnterSound)?.sound || null,
		ventExit: S.value(status.VentExitSound)?.sound || null,
	};
	// Polus door panels (DoorConsole: its door is found at run time, the
	// nearest one) and their screen (DoorBreakerGame).
	const doorAt = shipData.doors.map((d) => at(p.objects.find((o) => o.path === d.o)));
	shipData.doorConsoles = comps(/^DoorConsole$/).map(({ o, f }) => {
		const [x, y] = at(o);
		let best = -1, bd = 1e9;
		doorAt.forEach(([dx, dy], i) => { const d = Math.hypot(dx - x, dy - y); if (d < bd) { bd = d; best = i; } });
		return { x, y, o: o.path, mg: f.MinigamePrefab?.screen || null, door: best };
	});
	// Decontamination (DeconSystem) and its buttons (DeconControl: OnUse calls
	// OpenDoor(upper) from outside or OpenFromInside(upper)).
	const doorIdx = (node) => shipData.doors.findIndex((d) => d.o === node);
	shipData.decon = comps(/^DeconSystem$/).map(({ o, c, f }) => {
		const area = f.RoomArea?.node ? p.objects.find((a) => a.path === f.RoomArea.node) : null;
		return { o: o.path, system: f.TargetSystem, upper: doorIdx(f.UpperDoor?.node), lower: doorIdx(f.LowerDoor?.node), open: f.DoorOpenTime, time: f.DeconTime, spray: f.SpraySound?.sound || null, box: area ? colliderBox(area) : null };
	});
	shipData.deconControls = comps(/^DeconControl$/).map(({ o, c, f }) => {
		const [x, y] = at(o);
		const call = c.data.OnUse?.m_PersistentCalls?.m_Calls?.[0];
		return { x, y, o: o.path, r: f.usableDistance, decon: shipData.decon.findIndex((d) => d.o === f.System?.node), upper: call?.m_Arguments?.m_BoolArgument === "1", inside: call?.m_MethodName === "OpenFromInside", sound: f.UseSound?.sound || null, img: f.Image?.node || null };
	});
	// Mira door log sensors (SecurityLogger): where, and its box.
	shipData.logSensors = comps(/^SecurityLogger$/).map(({ o, f }) => ({ o: o.path, at: f.MyLocation, cool: f.Cooldown, box: colliderBox(o) }));
	// The sabotages (SpecialTasks): kind, screen, and their red arrow.
	shipData.special = (status.SpecialTasks || []).map((ref) => {
		const tp = readPrefab(index, index.path(ref.guid));
		const root = tp.objects.find((o) => !o.parent);
		const c = tp.objects.flatMap((o) => o.components).find((x) => /Task$/.test(x.script || ""));
		const d = c.data;
		const t = { key: root.name, kind: c.script, type: num(d.TaskType), room: num(d.StartAt), mg: d.MinigamePrefab?.guid ? screenOf(d.MinigamePrefab) : null };
		// One arrow for each console that fixes it (SabotageTask.Arrows), all alike.
		const ref0 = (d.Arrows || [])[0];
		const a = ref0?.fileID && ref0.fileID !== "0" ? tp.objectOf(ref0) : null;
		const sr = a?.components.find((x) => x.type === "SpriteRenderer")?.data;
		const ab = a?.components.find((x) => x.script === "ArrowBehaviour")?.data;
		if (sr) t.arrow = { s: packer.sprite(sr.m_Sprite), c: ["r", "g", "b", "a"].map((k) => num(sr.m_Color?.[k], 1)), scale: num(ab?.MaxScale, 1), perc: num(ab?.perc, 0.925) };
		return t;
	});
	// screenOf and resolver: for other prefabs packed the same way (the roles').
	return { consoles, rooms, tasks, minigames, arrow, ship: shipData, warnings, screenOf, resolver };
}

// The world box [x0, y0, x1, y1] around an object's 2D colliders, or null.
function colliderBox(o) {
	const pts = [];
	for (const c of o.components) {
		const d = c.data, ox = num(d.m_Offset?.x), oy = num(d.m_Offset?.y);
		if (c.type === "BoxCollider2D") {
			const w = num(d.m_Size?.x) / 2, h = num(d.m_Size?.y) / 2;
			pts.push([ox - w, oy - h], [ox + w, oy - h], [ox + w, oy + h], [ox - w, oy + h]);
		} else if (c.type === "CircleCollider2D") {
			const r = num(d.m_Radius);
			pts.push([ox - r, oy - r], [ox + r, oy - r], [ox + r, oy + r], [ox - r, oy + r]);
		} else if (c.type === "PolygonCollider2D") {
			for (const q of d.m_Points?.m_Paths?.[0] || []) pts.push([num(q.x) + ox, num(q.y) + oy]);
		}
	}
	if (!pts.length) return null;
	const w = pts.map(([x, y]) => apply(o.m, x, y));
	return [Math.min(...w.map((p) => p[0])), Math.min(...w.map((p) => p[1])), Math.max(...w.map((p) => p[0])), Math.max(...w.map((p) => p[1]))];
}

// A ship's (or the dropship's) rooms (PlainShipRoom / SkeldShipRoom): id,
// outline, footsteps and hum.
export function extractRooms(index, packer, p, warnings) {
	const rooms = [];
	for (const o of p.objects) {
		const c = o.components.find((x) => /ShipRoom$/.test(x.script || ""));
		if (!c) continue;
		const area = p.objectOf(c.data.roomArea), col = p.byId(c.data.roomArea);
		if (!area || !col) { warnings.push(`${o.path}: room without an area`); continue; }
		const off = col.data.m_Offset || {}, ox = num(off.x), oy = num(off.y);
		let pts;
		if (col.type === "BoxCollider2D") {
			const w = num(col.data.m_Size?.x) / 2, h = num(col.data.m_Size?.y) / 2;
			pts = [[-w, -h], [w, -h], [w, h], [-w, h]];
		} else pts = (col.data.m_Points?.m_Paths?.[0] || []).map((q) => [num(q.x), num(q.y)]);
		const room = { id: num(c.data.RoomId), pts: pts.flatMap(([px, py]) => apply(area.m, px + ox, py + oy)).map(round) };
		// SkeldShipRoom: its footsteps (a SoundGroup's clips) and its hum,
		// louder the nearer you are.
		const d = c.data, steps = d.FootStepSounds?.guid ? index.main(d.FootStepSounds.guid)?.data?.Clips : null;
		if (steps?.length) room.steps = steps.map((r) => packer.sound(r)).filter(Boolean);
		const amb = d.AmbientSound?.guid ? packer.sound(d.AmbientSound) : null;
		if (amb) room.ambient = { sound: amb, volume: num(d.AmbientVolume, 1), reach: num(d.AmbientMaxDist, 1), offset: [num(d.AmbientOffset?.x), num(d.AmbientOffset?.y)].map(round) };
		rooms.push(room);
	}
	return rooms;
}
