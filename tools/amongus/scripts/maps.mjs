// Turns a map prefab (e.g. SkeldShip) into the rebuild's map data: the art
// as positioned sprites, walls (what players bump into), shadow lines (what
// blocks vision), doors, and the ship's own values.
import { readPrefab, apply } from "./read-prefab.mjs";
import { num } from "./unity-yaml.mjs";
import { readAnim } from "./anims.mjs";

// Layers (ProjectSettings/TagManager): what players collide with
// (Physics2DSettings) and what blocks vision.
const LAYER = { Default: 0, IgnoreRaycast: 2, UI: 5, Players: 8, Ship: 9, Shadow: 10, Objects: 11, ShortObjects: 12, IlluminatedBlocking: 13 };
const BLOCKS_PLAYERS = new Set([0, 1, 2, 3, 6, 7, 9, 11, 12, 13]);

export function extractMap(index, packer, prefabPath) {
	const p = readPrefab(index, prefabPath);
	const layers = [], walls = [], shadows = [], doors = [], dated = [], usables = [], meshes = [], warnings = [];
	// A ship (ShipStatus) or the lobby's dropship (LobbyBehaviour).
	const owner = (re) => p.objects.find((o) => o.components.some((c) => re.test(c.script || "")));
	const ship = owner(/ShipStatus$/) || owner(/^LobbyBehaviour$/);
	const statusComp = ship.components.find((c) => /ShipStatus$|^LobbyBehaviour$/.test(c.script || ""));
	const status = statusComp.data, isLobby = statusComp.script === "LobbyBehaviour";
	let stars = null;
	const doorObjects = new Set();
	for (const o of p.objects) if (o.components.some((c) => /Door$/.test(c.script || ""))) doorObjects.add(o);
	const inDoor = (o) => { for (let x = o; x; x = x.parent) if (doorObjects.has(x)) return x; return null; };
	// Party decorations etc. show only between two dates (DateHide).
	const dateHides = new Map();
	for (const o of p.objects) {
		const dh = o.components.find((c) => c.script === "DateHide")?.data;
		if (dh) dateHides.set(o, [num(dh.MonthStart), num(dh.DayStart), num(dh.HourStart), num(dh.MonthEnd), num(dh.DayEnd), num(dh.HourEnd), dh.IsYearly === "1" ? 1 : 0, num(dh.YearStart), num(dh.YearEnd)]);
	}
	const dateOf = (o) => { for (let x = o; x; x = x.parent) if (dateHides.has(x)) return dateHides.get(x); return null; };
	// Consoles only there in freeplay (SystemConsole.FreeplayOnly), like the task laptop.
	const freeplay = new Set(p.objects.filter((o) => o.components.some((c) => c.script === "SystemConsole" && c.data.FreeplayOnly === "1")));
	const freeplayOnly = (o) => { for (let x = o; x; x = x.parent) if (freeplay.has(x)) return true; return false; };

	for (const o of p.objects) {
		if (!o.active) continue;
		for (const c of o.components) {
			const d = c.data;
			if (d.m_Enabled === "0") continue;
			if (c.script === "StarGen") {
				// The lobby's moving starfield, drawn by the game itself.
				const [x, y] = apply(o.m, 0, 0);
				stars = { x: round(x), y: round(y), z: round(o.z), n: num(d.NumStars), length: num(d.Length), width: num(d.Width), maxR: num(d.MaxStarRadius), dir: [num(d.Direction?.x), num(d.Direction?.y)], rates: [num(d.Rates?.min), num(d.Rates?.max)] };
			}
			if (c.script === "SystemConsole" && !freeplayOnly(o)) {
				// Something to use (the emergency button, sabotage fixes...): where,
				// how close (usableDistance) and the screen it opens.
				const [x, y] = apply(o.m, 0, 0);
				const mg = d.MinigamePrefab?.guid ? index.path(d.MinigamePrefab.guid)?.split("/").pop().replace(/.prefab$/, "") : null;
				usables.push({ k: c.script, x: round(x), y: round(y), r: num(d.usableDistance, 1), mg, icon: num(d.useIcon), o: o.path });
			}
			if (c.type === "SpriteRenderer") {
				const key = packer.sprite(d.m_Sprite);
				if (!key) continue;
				if (num(d.m_DrawMode) !== 0) warnings.push(`${o.path}: sprite draw mode ${d.m_DrawMode} drawn as simple`);
				const [x, y] = apply(o.m, 0, 0);
				const sx = Math.hypot(o.m[0], o.m[1]) * Math.sign(o.m[0] * o.m[3] - o.m[1] * o.m[2] || 1);
				const sy = Math.hypot(o.m[2], o.m[3]);
				const r = Math.atan2(o.m[1], o.m[0]) * (sx < 0 ? -1 : 1);
				const col = d.m_Color || {};
				const tint = [num(col.r, 1), num(col.g, 1), num(col.b, 1), num(col.a, 1)];
				const entry = { s: key, x: round(x), y: round(y), z: round(o.z) };
				if (Math.abs(Math.abs(sx) - 1) > 1e-4 || sx < 0) entry.sx = round(sx);
				if (Math.abs(sy - 1) > 1e-4) entry.sy = round(sy);
				if (Math.abs(r) > 1e-4) entry.rot = round(r);
				if (d.m_FlipX === "1") entry.flip = true;
				if (d.m_FlipY === "1") entry.sy = -(entry.sy ?? 1);
				if (tint.some((v) => v !== 1)) entry.c = tint.map(round);
				if (num(d.m_SortingOrder)) entry.order = num(d.m_SortingOrder);
				const door = inDoor(o);
				if (door) entry.door = door.path;
				const when = dateOf(o);
				if (when) entry.when = when;
				if (freeplayOnly(o)) entry.freeplay = true;
				// Looping props (e.g. the dropship's engine flames) play their clip.
				const spriteAnim = o.components.find((sc) => sc.script === "SpriteAnim")?.data;
				const anim = spriteAnim && packer.anim(spriteAnim.m_defaultAnim, (ref) => readAnim(index, packer, ref));
				if (anim) entry.anim = anim;
				// The engines' steam puffs again after a pause (SteamBehaviour.PlayRate).
				const steam = o.components.find((sc) => sc.script === "SteamBehaviour")?.data;
				if (anim && steam) entry.replay = [num(steam.PlayRate?.min), num(steam.PlayRate?.max)];
				// Its clip's sound events go up to the engine (PowerTools' _Anim
				// events: SendMessageUpwards), which plays its steam / shock sound.
				let eng = o;
				while (eng && !eng.components.some((sc) => sc.script === "EngineBehaviour")) eng = eng.parent;
				const e = anim && eng?.components.find((sc) => sc.script === "EngineBehaviour").data;
				if (e) entry.sounds = { PlaySteamSound: packer.sound(e.SteamSound), PlayElectricSound: packer.sound(e.ElectricSound), far: num(e.SoundDistance, 5) };
				entry.o = o.path;
				layers.push(entry);
			}
			if (c.type === "MeshRenderer" && ((/^0+f0+$/.test(d.m_Materials?.[0]?.guid || "") && d.m_Materials[0].fileID === "10754") || (index.path(d.m_Materials?.[0]?.guid || "") || "").endsWith("/ColorVertices.mat"))) {
				// A mesh drawn in its vertex colours (Sprites-Default, or ColorVertices),
				// like the Skeld's hull under all the rooms and Polus's snow and cliffs.
				const mesh = readMesh(index, o.components.find((x) => x.type === "MeshFilter")?.data.m_Mesh);
				if (mesh) meshes.push({ ...mesh, m: o.m.map(round), z: round(o.z), o: o.path });
				else warnings.push(`${o.path}: mesh not read`);
			}
			if (/Collider2D$/.test(c.type)) {
				// A door's own box is a trigger while it's open (PlainDoor.SetDoorway
				// makes it solid when it shuts); its shadow edge blocks sight.
				const door = inDoor(o);
				const doorBox = door === o && d.m_IsTrigger === "1";
				if (d.m_IsTrigger === "1" && !doorBox) continue;
				if (freeplayOnly(o)) { warnings.push(`${o.path}: freeplay-only collider left out`); continue; }
				const segs = colliderSegments(c.type, d, o.m);
				if (!segs) { warnings.push(`${o.path}: ${c.type} not read`); continue; }
				const when = dateOf(o);
				if (door) doors.push({ o: door.path, layer: o.layer, segs, box: doorBox });
				else if (when) dated.push({ when, shadow: o.layer === LAYER.Shadow, segs: segs.map(round) });
				else if (o.layer === LAYER.Shadow) shadows.push(...segs);
				else if (BLOCKS_PLAYERS.has(o.layer)) walls.push(...segs);
			}
		}
	}
	const v2 = (v) => ({ x: num(v?.x), y: num(v?.y) });
	// The lobby has no darkness and fixed spawn points; ships spawn on a ring.
	const map = isLobby ? {
		name: ship.name, lobby: true,
		layers, walls: walls.map(round), shadows: shadows.map(round), doors, dated,
		spawns: (status.SpawnPositions || []).map(v2),
		stars,
	} : {
		name: ship.name,
		layers, meshes, walls: walls.map(round), shadows: shadows.map(round), doors, dated,
		spawn: { ...v2(status.InitialSpawnCenter), r: num(status.SpawnRadius) },
		meeting: v2(status.MeetingSpawnCenter),
		usables,
		light: { max: num(status.MaxLightRadius), min: num(status.MinLightRadius) },
		mapScale: num(status.MapScale),
	};
	return { map, prefab: p, warnings };
}

// A collider's outline as world-space segments [x1, y1, x2, y2, ...].
function colliderSegments(type, d, m) {
	const off = d.m_Offset || {};
	const ox = num(off.x), oy = num(off.y);
	const out = [];
	const line = (pts, closed) => {
		const w = pts.map((pt) => apply(m, num(pt.x) + ox, num(pt.y) + oy));
		for (let i = 0; i + 1 < w.length; i++) out.push(w[i][0], w[i][1], w[i + 1][0], w[i + 1][1]);
		if (closed && w.length > 2) out.push(w.at(-1)[0], w.at(-1)[1], w[0][0], w[0][1]);
	};
	if (type === "EdgeCollider2D") line(d.m_Points || [], false);
	else if (type === "PolygonCollider2D") for (const path of d.m_Points?.m_Paths || []) line(path, true);
	else if (type === "BoxCollider2D") {
		const w = num(d.m_Size?.x) / 2, h = num(d.m_Size?.y) / 2;
		line([{ x: -w, y: -h }, { x: w, y: -h }, { x: w, y: h }, { x: -w, y: h }], true);
	} else if (type === "CircleCollider2D") {
		const r = num(d.m_Radius), pts = [];
		for (let k = 0; k < 12; k++) pts.push({ x: Math.cos((k / 12) * Math.PI * 2) * r, y: Math.sin((k / 12) * Math.PI * 2) * r });
		line(pts, true);
	} else return null;
	return out;
}

// A mesh asset as { pts: [x, y, ...], pal: [[r, g, b, a] 0-255, ...], ci:
// [palette index per point], idx: [triangle corners] }: Mesh.m_VertexData's
// stream 0 (positions, colours) and its 16- or 32-bit index buffer. Null if
// it has no colours.
const FORMAT_SIZE = [4, 2, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4]; // VertexFormat: Float32, Float16, UNorm8, ...
// (fill: a colour [r, g, b, a] 0..255 for a mesh without vertex colours.)
export function readMesh(index, ref, fill = null) {
	const d = ref?.guid && index.main(ref.guid)?.data;
	const vd = d?.m_VertexData;
	if (!vd?._typelessdata || !d.m_IndexBuffer) return null;
	const ch = (vd.m_Channels || []).map((c) => ({ stream: num(c.stream), offset: num(c.offset), format: num(c.format), dim: num(c.dimension) }));
	const pos = ch[0], col = ch[3];
	const hasCol = col?.dim && col.format === 2 && col.stream === 0;
	if (!pos?.dim || pos.format !== 0 || (!hasCol && !fill)) return null;
	const stride = Math.ceil(Math.max(...ch.filter((c) => c.stream === 0 && c.dim).map((c) => c.offset + FORMAT_SIZE[c.format] * c.dim)) / 4) * 4;
	const b = Buffer.from(vd._typelessdata, "hex"), n = num(vd.m_VertexCount);
	const pts = [], ci = [], pal = [], palAt = new Map();
	for (let i = 0; i < n; i++) {
		const o = i * stride;
		pts.push(Math.round(b.readFloatLE(o + pos.offset) * 1000) / 1000, Math.round(b.readFloatLE(o + pos.offset + 4) * 1000) / 1000);
		const c = hasCol ? [b[o + col.offset], b[o + col.offset + 1], b[o + col.offset + 2], b[o + col.offset + 3]] : fill, k = c.join();
		if (!palAt.has(k)) { palAt.set(k, pal.length); pal.push(c); }
		ci.push(palAt.get(k));
	}
	const ib = Buffer.from(d.m_IndexBuffer, "hex"), wide = num(d.m_IndexFormat) === 1, idx = [];
	for (let i = 0; i < ib.length; i += wide ? 4 : 2) idx.push(wide ? ib.readUInt32LE(i) : ib.readUInt16LE(i));
	return { pts, pal, ci, idx };
}

const round = (v) => Math.round(v * 10000) / 10000;
