// The co-op areas: Game.coopLayouts in Global.unity (CoopAreaDivisionTypes).
// Each child is a CoopAreaDivisionType (the maps' coopMapDivisionType) with a
// CoopAreaLayout per player count (layout 0 = two players, 1 = four, 2 = free
// for all), and under that a CoopArea per player: its PolygonArea and the Tag
// (CoopAreaMark) where the player's icon goes (CoopAreaIndicators).
//   sim space = (x, -z) of Unity's world, as the maps (map.mjs)
import { mat4FromTRS, mat4Mul, mat4Point } from "./math.mjs";

const round = (x) => +x.toFixed(3);

// -> { [divisionType]: { [layout]: [{ player, polys: [[[x, y], …]], tag: [x, y] | null }] } }
export function exportCoop(A, sf) {
	let game = null;
	for (const o of sf.ofClass(114)) {
		const d = A.read({ sf, obj: o });
		if (A.scriptName(sf, d) === "Assets.Scripts.Unity.Game") { game = d; break; }
	}
	const root = game && A.ref(sf, game.coopLayouts);
	if (!root) return null;
	const goOf = (r) => (r.obj.classID === 1 ? r : A.ref(r.sf, A.read(r).m_GameObject));
	// a GameObject's scripts (by short name), Transform and children
	const node = (goR) => {
		const go = A.read(goR), scripts = {};
		let tr = null;
		for (const c of go.m_Component) {
			const cr = A.ref(goR.sf, c.component);
			if (!cr) continue;
			if (cr.obj.classID === 4) tr = { r: cr, d: A.read(cr) };
			else if (cr.obj.classID === 114) { const d = A.read(cr); scripts[A.scriptName(cr.sf, d).split(".").pop()] = d; }
		}
		const kids = (tr?.d.m_Children || []).map((ch) => { const t = A.ref(tr.r.sf, ch); return A.ref(t.sf, A.read(t).m_GameObject); });
		const local = tr ? mat4FromTRS(tr.d.m_LocalPosition, tr.d.m_LocalRotation, tr.d.m_LocalScale) : null;
		return { scripts, kids, local };
	};
	const sim = (p) => [round(p[0]), round(-p[2])];
	const out = {};
	const walk = (goR, world, at) => {
		const n = node(goR), w = n.local ? mat4Mul(world, n.local) : world;
		const s = n.scripts;
		if (s.CoopAreaDivisionType) at = { div: (out[s.CoopAreaDivisionType.divisionType] ||= {}) };
		else if (s.CoopAreaLayout && at?.div) at = { ...at, layout: (at.div[s.CoopAreaLayout.layout] ||= []) };
		else if (s.CoopArea && at?.layout) { const a = { player: s.CoopArea.player, polys: [], tag: null }; at.layout.push(a); at = { ...at, area: a }; }
		if (at?.area) {
			if (s.PolygonArea) for (const pg of s.PolygonArea.polygons || []) at.area.polys.push(pg.points.map((p) => sim(mat4Point(w, [p.x, p.y, p.z]))));
			if (s.CoopAreaMark) at.area.tag = sim([w[12], w[13], w[14]]);
		}
		for (const k of n.kids) walk(k, w, at);
	};
	walk(goOf(root), mat4FromTRS({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 1, y: 1, z: 1 }), null);
	return out;
}
