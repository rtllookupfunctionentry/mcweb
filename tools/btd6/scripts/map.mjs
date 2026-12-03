// A map scene -> the map's data (path points and areas in sim space) and
// its graph (terrain, props) through the packer.
//   sim space = (x, -z) of Unity's world (Vector3.ToSimulationSpace)
import { mat4FromTRS, mat4Mul, mat4Point } from "./math.mjs";

// opts.graph: the map's graph number already in a pack (the graph is not built again: tools/btd6/repack-maps.mjs)
export function exportMap(A, P, bundleName, opts = {}) {
	const b = A.bundle(bundleName);
	const node = b.nodes.find((n) => n.flags & 4 && !n.name.endsWith(".sharedAssets"));
	const sf = A.file(node.name);
	// every GameObject with its Transform and world matrix
	const trs = new Map();
	for (const o of sf.ofClass(4)) trs.set(o.pathID, sf.read(o));
	const world = new Map();
	const worldOf = (pid) => {
		if (world.has(pid)) return world.get(pid);
		const t = trs.get(pid);
		const local = mat4FromTRS(t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale);
		const w = t.m_Father.m_PathID === 0n ? local : mat4Mul(worldOf(t.m_Father.m_PathID), local);
		world.set(pid, w);
		return w;
	};
	const goTr = new Map(); // GameObject pathID -> Transform pathID
	for (const [pid, t] of trs) goTr.set(t.m_GameObject.m_PathID, pid);
	const scriptsOn = (goPid) => {
		const go = sf.read(sf.objects.get(goPid));
		return go.m_Component.map((c) => A.ref(sf, c.component)).filter((r) => r && r.obj.classID === 114).map((r) => ({ r, d: A.read(r), name: A.scriptName(r.sf, A.read(r)).split(".").pop() }));
	};
	const name = (goPid) => sf.read(sf.objects.get(goPid)).m_Name;
	const sim = (p) => [round(p[0]), round(-p[2])];
	const pos = (trPid) => { const w = worldOf(trPid); return [w[12], w[13], w[14]]; };

	// paths: each Path component; its children in order are LineNodes (a
	// point), BezierLineNodes (control points, a cubic every 3, 60 samples) or
	// CurvedLineNodes (a spline through its children, samplesPer100Units).
	// A node's PathPointInfo holds from there on (scale, invulnerable, speed).
	const paths = [];
	const areas = [];
	const splitRaw = new Map(); // Splitter MonoBehaviour pathID -> its script
	let shipRaw = null;
	const remRaw = [], evRaw = [], areaIx = new Map(); // (area GameObject pathID -> index in areas)
	let mapGo = null;
	// BaseArea: the area type wherever no Area is (land, or water on Lotus Island, unplaceable on Sanctuary…)
	let base = 2;
	for (const [goPid, trPid] of goTr) {
		for (const s of scriptsOn(goPid)) {
			if (s.name === "Path") {
				const pts = [], marks = [];
				// (every node's PointInfo: its PathPointInfo, else the defaults; PointSource.CreatePointInfo)
				let anyInfo = false;
				const mark = (at, tp) => { const pi = scriptsOn(trs.get(tp).m_GameObject.m_PathID).find((x) => x.name === "PathPointInfo"); if (pi) anyInfo = true; marks.push([at, pi ? pi.d : null]); };
				// The Path's own *LineNodes script turns its plain point children (no nested group) into
				// the line: PolyLineNodes straight, BezierLineNodes a cubic every 3, CurvedLineNodes a
				// spline (Four Circles, High Finance, In The Loop… hold their curves this way). A child
				// that is itself a group (its own script and points) is one segment as before.
				const ownS = scriptsOn(goPid), ownBez = ownS.some((x) => x.name === "BezierLineNodes"), ownCurved = ownS.find((x) => x.name === "CurvedLineNodes");
				const run = (kids, bez, curved) => {
					const cp = kids.map(pos), at = pts.length;
					if (bez) {
						for (let i = 0; i + 3 < cp.length; i += 3) for (let k = 0; k < 60; k++) pts.push(bezier(cp[i], cp[i + 1], cp[i + 2], cp[i + 3], k / 59));
						kids.forEach((k, j) => mark(Math.min(pts.length - 1, at + Math.round((j / 3) * 60)), k));
					} else if (curved) {
						const starts = [];
						pts.push(...curve(cp, curved.d.samplesPer100Units || 100, starts));
						kids.forEach((k, j) => mark(at + starts[j], k));
					} else { pts.push(...cp); kids.forEach((k, j) => mark(at + j, k)); }
				};
				// (groups nest: Encrypted's polyline holds curve groups that hold more points)
				const walk = (kidPids, bez, curved) => {
					let plain = [];
					const flush = () => { if (plain.length) run(plain, bez, curved); plain = []; };
					for (const cpid of kidPids) {
						const cs = scriptsOn(trs.get(cpid).m_GameObject.m_PathID), kids = trs.get(cpid).m_Children.map((k) => k.m_PathID);
						if (!(kids.length > 0 && cs.some((x) => /LineNodes$/.test(x.name)))) { plain.push(cpid); continue; }
						flush();
						walk(kids, cs.some((x) => x.name === "BezierLineNodes"), cs.find((x) => x.name === "CurvedLineNodes"));
					}
					flush();
				};
				walk(trs.get(trPid).m_Children.map((c) => c.m_PathID), ownBez, ownCurved);
				const sp = pts.map(sim), cum = [0];
				for (let i = 1; i < sp.length; i++) cum[i] = cum[i - 1] + Math.hypot(sp[i][0] - sp[i - 1][0], sp[i][1] - sp[i - 1][1]);
				// info (only when a node has a PathPointInfo): each node's [distance, bloon scale, MOAB scale,
				// bloons invulnerable, MOABs invulnerable, speed, no path targeting]; between two nodes the
				// numbers blend and a flag holds only if both have it (Path.DistanceToExtraPointInfoBloon)
				const info = !anyInfo ? [] : marks.filter(([at]) => at >= 0 && at < sp.length).sort((a, b) => a[0] - b[0]).map(([at, d]) => d ? [round(cum[at]), round(d.bloonScale), round(d.moabScale), d.bloonsInvulnerable ? 1 : 0, d.moabsInvulnerable ? 1 : 0, round(d.bloonSpeedMultiplier), d.disablePathTargeting ? 1 : 0] : [round(cum[at]), 1, 1, 0, 0, 1, 0]);
				paths.push({ name: name(goPid), active: s.d.isActive ? 1 : 0, hidden: s.d.isHidden ? 1 : 0, points: sp, heights: pts.map((p) => round(p[1])), info, $mb: String(s.r.obj.pathID), $entry: String(s.d.entrySplitter?.m_PathID ?? 0), $exit: String(s.d.exitSplitter?.m_PathID ?? 0) });
			} else if (/Splitter$/.test(s.name)) splitRaw.set(String(s.r.obj.pathID), s);
			else if (s.name === "Removeable") remRaw.push({ goPid, trPid, s });
			else if (s.name === "MapEvent") evRaw.push(s);
			else if (s.name === "ShipCaptureController") shipRaw = s;
			else if (s.name === "Area") {
				const w = worldOf(trPid);
				if (!areaIx.has(goPid)) areaIx.set(goPid, areas.length);
				areas.push({
					name: name(goPid), type: s.d.type, blocker: s.d.isBlocker ? 1 : 0, disabled: s.d.isDisabled ? 1 : 0, height: round(w[13]),
					polygons: s.d.polygons.map((pg) => pg.points.map((p) => sim(mat4Point(w, [p.x, p.y, p.z])))),
					circles: (s.d.blockerCircles || []).map((c) => ({ ...c })),
				});
			} else if (s.name === "BaseArea") base = s.d.type;
			else if (s.name === "Map") {
				mapGo ??= goPid;
				var mapInfo = { border: s.d.drawMapBorder ? s.d.mapBorderThickness : 0, borderColor: s.d.mapBorderColor, borderOutline: s.d.mapBorderOutlineColor };
			}
		}
	}
	// spawning (MapLoader.GatherMapBloonPathSpawners): the first active,
	// enabled PathSpawner under the Map (GetComponentInChildren), its
	// splitters, and each path's entry and exit splitters, as indexes
	const pIx = new Map(paths.map((p, i) => [p.$mb, i]));
	const splitters = [], sIx = new Map();
	const splitter = (id) => {
		if (!id || id === "0") return -1;
		if (sIx.has(id)) return sIx.get(id);
		const s = splitRaw.get(id);
		if (!s) return -1;
		const d = s.d, k = splitters.length;
		sIx.set(id, k);
		const o = { k: s.name, paths: (d.paths || []).map((p) => pIx.get(String(p.m_PathID)) ?? -1), boss: pIx.get(String(d.overrideBossPath?.m_PathID)) ?? -1 };
		if (s.name === "AlternateRoundSplitter") Object.assign(o, { per: d.roundsPerPath, off: d.currentRoundOffset, noLoop: d.doesNotLoop ? 1 : 0 });
		else if (s.name === "BloonTagOnlySplitter") o.tags = [...(d.tagOnlyPath || [])];
		else if (s.name === "MoabOnlySplitter") o.moab = Array.from(d.moabOnlyPath || []);
		else if (s.name === "AlternateRoundMultiPathSplitter") o.groups = Array.from(d.groupPaths || []);
		else if (s.name === "RuleSplitter") o.rules = (d.pathsRules || []).map((r) => { const x = A.ref(sf, r); return x ? A.scriptName(x.sf, A.read(x)).split(".").pop() : ""; });
		splitters.push(o);
		return k;
	};
	const findSpawner = (tp) => {
		const t = trs.get(tp);
		if (!t) return null; // (a RectTransform)
		if (!sf.read(sf.objects.get(t.m_GameObject.m_PathID)).m_IsActive) return null;
		const ps = scriptsOn(t.m_GameObject.m_PathID).find((x) => x.name === "PathSpawner" && x.d.m_Enabled);
		if (ps) return ps;
		for (const c of t.m_Children) { const r = findSpawner(c.m_PathID); if (r) return r; }
		return null;
	};
	const ps = mapGo !== null ? findSpawner(goTr.get(mapGo)) : null;
	const spawner = ps ? { fwd: splitter(String(ps.d.forwardSplitter?.m_PathID ?? 0)), rev: splitter(String(ps.d.reverseSplitter?.m_PathID ?? 0)) } : null;
	for (const p of paths) { p.entry = splitter(p.$entry); p.exit = splitter(p.$exit); delete p.$mb; delete p.$entry; delete p.$exit; }

	// removables (pay to clear an obstacle: Map.SellRemoveable). The graph's
	// node numbers: the packer's order, roots in file order, then children
	// depth first (RectTransforms too)
	const allTr = new Map(trs);
	for (const o of sf.ofClass(224)) allTr.set(o.pathID, sf.read(o));
	const nodeOf = new Map();
	{
		let k = 0;
		const walk = (tp) => { const t = allTr.get(tp); if (!t) return; nodeOf.set(t.m_GameObject.m_PathID, k++); for (const c of t.m_Children) walk(c.m_PathID); };
		for (const [tp, t] of trs) if (t.m_Father.m_PathID === 0n) walk(tp);
	}
	// a field pointing at a component or GameObject -> its GameObject's pathID; at a MonoBehaviour -> { name, d, go }
	const goOf = (p) => { const r = p && A.ref(sf, p); if (!r) return null; if (r.obj.classID === 1) return r.obj.pathID; return A.read(r).m_GameObject?.m_PathID ?? null; };
	const mb = (p) => { const r = p && A.ref(sf, p); if (!r || r.obj.classID !== 114) return null; const d = A.read(r); return { name: A.scriptName(r.sf, d).split(".").pop(), d, go: d.m_GameObject.m_PathID }; };
	const nodeAt = (p) => { const g = goOf(p); return g === null ? -1 : nodeOf.get(g) ?? -1; };
	const subtree = (tp, out = []) => { if (!trs.has(tp)) return out; out.push(tp); for (const c of trs.get(tp).m_Children) subtree(c.m_PathID, out); return out; };
	const xyz = (v) => [round(v.x), round(v.y), round(v.z)];
	const remIx = new Map(remRaw.map((x, i) => [x.goPid, i]));
	const removables = remRaw.map(({ goPid, trPid, s }) => {
		const d = s.d, objGo = goOf(d.removeableObject);
		const o = {
			name: d.menuName || name(goPid), node: nodeOf.get(goPid) ?? -1, obj: objGo === null ? -1 : nodeOf.get(objGo) ?? -1, cost: d.removealCost, type: d.defaultTerrianType, destroy: d.destroyArea ? 1 : 0, active: d.isActive ? 1 : 0,
			// its areas: the Areas on it and below it
			areas: subtree(trPid).map((t) => areaIx.get(trs.get(t).m_GameObject.m_PathID)).filter((x) => x !== undefined),
			fx: [],
		};
		// what happens on it and its object when it is sold (the *OnRemoveableSold scripts)
		const at = [...subtree(trPid), ...(objGo !== null && goTr.has(objGo) ? subtree(goTr.get(objGo)) : [])];
		for (const tp of new Set(at)) for (const x of scriptsOn(trs.get(tp).m_GameObject.m_PathID)) {
			const e = x.d;
			if (x.name === "HideObjectOnRemoveableSold") o.fx.push(["hide", nodeAt(e.obj), round(e.delay || 0)]);
			else if (x.name === "CreateObjectOnRemoveableSold") o.fx.push(["show", nodeAt(e.obj), round(e.delay || 0)]);
			else if (x.name === "PlayAnimationOnRemoveableSold") o.fx.push(["anim", nodeAt(e.animator), e.triggerId || "", nodeAt(e.animationPrefab), e.useGameObjectPosition ? null : xyz(e.position), xyz(e.rotation), round(e.clipLength || 0)]);
		}
		return o;
	});
	// the map events a sale sets off (MapEvent with a RemoveableSoldTrigger): their actions
	const action = (a, out) => {
		const x = mb(a);
		if (!x) return;
		const e = x.d, area = (p) => areaIx.get(goOf(p)) ?? -1, path = (p) => pIx.get(String(p?.m_PathID)) ?? -1, rem = (p) => remIx.get(goOf(p)) ?? -1;
		switch (x.name) {
			case "DestroyAreaAction": out.push(["area", area(e.area), 0]); break;
			case "CreateAreaAction": out.push(["area", area(e.area), 1]); break;
			case "DestroyAreasAction": for (const p of e.areas || []) out.push(["area", area(p), 0]); break;
			case "CreateAreasAction": for (const p of e.areas || []) out.push(["area", area(p), 1]); break;
			case "SetAreaActiveAction": out.push(["area", area(e.area), e.setActive ?? e.active ? 1 : 0]); break;
			case "ToggleSplitterAction": out.push(["paths", (e.pathsToActivate || []).map(path), (e.pathsToDeactivate || []).map(path)]); break;
			case "PathActiveAction": { const on = e.setActiveToo ?? e.setActive; out.push(["paths", on ? [path(e.path)] : [], on ? [] : [path(e.path)]]); break; }
			case "RemovableActiveAction": out.push(["remActive", rem(e.removeable), e.setActiveToo ?? 1 ? 1 : 0]); break;
			case "SellRemoveableAction": out.push(["sell", rem(e.removeable)]); break;
			case "EnableGameObjectAction": if (e.turnOn !== e.turnOff) out.push(["show", (e.gameObjects || []).map(nodeAt), e.turnOn ? 1 : 0, round(e.delay || 0)]); break;
			// (and its postTriggerLabel once that has played: the state it stays in)
			case "PlayAnimationAction": if (e.triggerLabel) out.push(["trigger", nodeAt(e.anim), e.triggerLabel, e.postTriggerLabel && e.postTriggerLabel !== e.triggerLabel ? e.postTriggerLabel : ""]); break;
			case "TriggerMapActionsAction": { const m = mb(e.mapActions); if (m) for (const b of [...(m.d.actions || []), ...(m.d.unityActions || [])]) action(b, out); break; }
			// (CycleAreasAction: one of its areas there each step of roundsPerRotate rounds, or all but one if invert)
			case "CycleAreasAction": out.push(["cycle", (e.areas || []).map(area), e.invert ? 1 : 0, e.fromStartingRound ? 1 : 0, e.roundsPerRotate || 1]); break;
			// (RotateAreaAction: the area and the towers on it turn by rotation° over duration s about its
			// pivot, its RotateModelActions' models with it, x their speedOffset)
			case "RotateAreaAction": {
				const ar = mb(e.area), pv = ar ? goOf(ar.d.pivotPoint) ?? ar.go : null;
				const models = (e.rotateModelActions || []).map(mb).filter(Boolean).map((x) => [nodeOf.get(x.go) ?? -1, x.d.speedOffset ?? 1, xyz(x.d.rotationAxis)]);
				out.push(["rotate", area(e.area), e.rotation, e.duration, pv !== null && goTr.has(pv) ? sim(pos(goTr.get(pv))) : [0, 0], models]);
				break;
			}
			case "MapEventActiveAction": { const r = A.ref(sf, e.mapEvent); out.push(["evActive", r ? evIx.get(String(r.obj.pathID)) ?? -1 : -1, e.setToActive ? 1 : 0]); break; }
		}
	};
	const acts = (s) => {
		const out = [];
		for (const a of [...(s.d.actions || []), ...(s.d.unityActions || [])]) action(a, out);
		return out.filter((a) => !a.slice(1).some((v) => v === -1));
	};
	// the other events the sim runs: at the start, on a round's start or end, before a
	// bloon with a tag spawns, in Reverse ([kind, …] each; any one of them sets it off)
	const trigOf = (t) => {
		const e = t.d;
		switch (t.name) {
			case "StartMapTrigger": case "OnMapCreatedTrigger": return ["start"];
			case "ReverseModeTrigger": return ["reverse"];
			case "AfterRoundTrigger": return ["after", e.round, e.everyNthRound || 0, e.usePrimeNumbers ? 1 : 0, e.triggerOnceIfRoundMissed ? 1 : 0];
			case "StartRoundTrigger": return ["round", e.round, e.everyNthRound || 0, e.usePrimeNumbers ? 1 : 0, e.countFromStartRound ? 1 : 0];
			case "PreBloonSpawnTrigger": return ["spawn", e.bloonTag || ""];
		}
		return null;
	};
	const events = [], evIx = new Map(), evList = [];
	for (const s of evRaw) {
		const ts = (s.d.triggers || []).map(mb).filter(Boolean), on = ts.map(trigOf).filter(Boolean);
		if (!on.length || (s.d.allTriggersRequired && on.length < ts.length)) continue;
		evIx.set(String(s.r.obj.pathID), events.length);
		events.push({ on, once: s.d.oneTimeEvent ? 1 : 0, off: s.d.inactiveByDefault ? 1 : 0, all: s.d.allTriggersRequired && on.length > 1 ? 1 : 0, acts: [] });
		evList.push(s);
	}
	evList.forEach((s, i) => (events[i].acts = acts(s)));
	for (const s of evRaw) {
		const on = (s.d.triggers || []).map(mb).filter((t) => t?.name === "RemoveableSoldTrigger").map((t) => remIx.get(goOf(t.d.removeable))).filter((i) => i !== undefined);
		if (!on.length) continue;
		const a = acts(s);
		for (const i of on) removables[i].ev = [...(removables[i].ev || []), ...a];
	}
	// Ship Capture: the side ships and their planks (Animators) and the paths
	// over them (ShipCaptureController)
	const ships = shipRaw && ["left", "right"].map((k) => {
		const d = shipRaw.d, pv = (p) => pIx.get(String(p?.m_PathID)) ?? -1;
		return { ship: nodeAt(d[k + "ShipAnimator"]), planks: nodeAt(d[k + "PlanksAnimator"]), paths: (d[k + "Paths"] || []).map(pv).filter((i) => i >= 0) };
	});
	// the whole scene as one graph (roots in file order)
	const roots = [...trs.entries()].filter(([, t]) => t.m_Father.m_PathID === 0n).map(([, t]) => A.ref(sf, t.m_GameObject));
	const graph = opts.graph ?? P.graph(null, roots);
	const gn = opts.graph === undefined ? P.index?.graphs?.[graph]?.nodes : null;
	if (gn) for (const [g, k] of nodeOf) if (gn[k]?.name !== name(g)) throw new Error(`map graph order: node ${k} is ${gn[k]?.name}, counted ${name(g)}`);
	return { paths, areas, splitters, spawner: spawner && spawner.fwd >= 0 ? spawner : null, removables, events, ...(ships ? { ships } : {}), map: { ...mapInfo, base }, graph };
}

function bezier(a, b, c, d, t) {
	const u = 1 - t;
	return [0, 1, 2].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
}
// CurvedLineNodes: a natural cubic spline through the points by their
// distance on the ground (x, z), sampled evenly, (length / 100) ·
// samplesPer100Units samples (CubicSpline.FitParametric); heights follow
// linearly. starts[i]: the sample nearest point i
function curve(p, per100, starts = []) {
	const t = [0];
	for (let i = 1; i < p.length; i++) t[i] = t[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]);
	const L = t[t.length - 1], n = Math.trunc((L / 100) * per100);
	if (p.length < 3 || n < 2 || !(L > 0)) { p.forEach((x, i) => (starts[i] = i)); return p.slice(); }
	const fx = natural(t, p.map((q) => q[0])), fz = natural(t, p.map((q) => q[2]));
	const out = [], dt = L / (n - 1);
	let seg = 0;
	for (let i = 0; i < n; i++) {
		const u = Math.min(i * dt, L);
		while (seg < t.length - 2 && t[seg + 1] < u) seg++;
		const h = t[seg + 1] - t[seg], f = h > 0 ? (u - t[seg]) / h : 0;
		out.push([fx(u, seg), p[seg][1] + (p[seg + 1][1] - p[seg][1]) * f, fz(u, seg)]);
	}
	p.forEach((x, i) => (starts[i] = Math.min(n - 1, Math.round(t[i] / dt))));
	return out;
}
// a natural cubic spline y(t) through (t[i], y[i]): (u, segment) -> y
function natural(t, y) {
	const n = t.length, M = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n);
	// the second derivatives (0 at both ends), the tridiagonal system by Thomas
	for (let i = 1; i < n - 1; i++) {
		const h0 = t[i] - t[i - 1] || 1e-9, h1 = t[i + 1] - t[i] || 1e-9;
		const r = 6 * ((y[i + 1] - y[i]) / h1 - (y[i] - y[i - 1]) / h0), m = 2 * (h0 + h1) - h0 * c[i - 1];
		c[i] = h1 / m;
		d[i] = (r - h0 * d[i - 1]) / m;
	}
	for (let i = n - 2; i >= 1; i--) M[i] = d[i] - c[i] * M[i + 1];
	return (u, i) => {
		const h = t[i + 1] - t[i];
		if (!(h > 0)) return y[i];
		const A = (t[i + 1] - u) / h, B = (u - t[i]) / h;
		return A * y[i] + B * y[i + 1] + (((A * A * A - A) * M[i] + (B * B * B - B) * M[i + 1]) * (h * h)) / 6;
	};
}
const round = (x) => +x.toFixed(4);

// a scene that isn't a map (the main menu's world): its graph, active objects
// only, and its cameras
export function exportScene(A, P, sf) {
	const roots = [], cams = [];
	for (const o of sf.ofClass(4)) { const t = sf.read(o); if (t.m_Father.m_PathID === 0n) roots.push(A.ref(sf, t.m_GameObject)); }
	for (const o of sf.ofClass(20)) {
		const c = sf.read(o), go = A.deref(sf, c.m_GameObject);
		if (!go.m_IsActive || !c.m_Enabled) continue;
		const tr = A.read(go.m_Component.map((x) => A.ref(sf, x.component)).find((r) => r.obj.classID === 4));
		// world transform: up through the parents
		let w = null;
		for (let t = tr; t; t = t.m_Father.m_PathID === 0n ? null : sf.read(sf.objects.get(t.m_Father.m_PathID))) {
			const l = mat4FromTRS(t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale);
			w = w ? mat4Mul(l, w) : l;
		}
		cams.push({ name: go.m_Name, fov: c["field of view"], ortho: c.orthographic ? 1 : 0, size: c["orthographic size"], near: c["near clip plane"], far: c["far clip plane"], world: [...w].map(round), clear: c.m_BackGroundColor });
	}
	return { graph: P.graph(null, roots, true), cameras: cams };
}
