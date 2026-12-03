// Reads a Unity prefab from an AssetRipper export into a flat list of game
// objects with world transforms, the components on each, and the class name
// of each MonoBehaviour's script.
import { num } from "./unity-yaml.mjs";

// 2D affine [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.
const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export function readPrefab(index, path) {
	const docs = index.docs(path);
	const byId = (ref) => (ref && ref.fileID && ref.fileID !== "0" ? docs.get(String(ref.fileID)) : null);
	const objects = new Map(); // GameObject fileID -> object
	for (const [id, d] of docs) {
		if (d.type !== "GameObject") continue;
		objects.set(id, { id, name: d.data.m_Name, layer: num(d.data.m_Layer), selfActive: d.data.m_IsActive !== "0", comps: (d.data.m_Component || []).map((c) => String(c.component?.fileID)), tr: null, parent: null, children: [] });
	}
	const trOf = new Map(); // transform fileID -> GameObject id
	const owner = new Map(); // component fileID -> object
	for (const o of objects.values()) {
		for (const cid of o.comps) {
			owner.set(cid, o);
			const c = docs.get(cid);
			if (c && (c.type === "Transform" || c.type === "RectTransform")) { o.tr = c.data; trOf.set(cid, o.id); }
		}
	}
	for (const o of objects.values()) {
		const pid = trOf.get(String(o.tr?.m_Father?.fileID));
		if (pid) { o.parent = objects.get(pid); o.parent.children.push(o); }
	}
	const scriptName = new Map();
	const scriptOf = (ref) => {
		if (!ref?.guid) return null;
		if (!scriptName.has(ref.guid)) {
			const p = index.path(ref.guid);
			scriptName.set(ref.guid, p ? p.split("/").pop().replace(/\.cs$/, "") : null);
		}
		return scriptName.get(ref.guid);
	};
	// World transforms, top down.
	const local = (tr, parent) => {
		const p = tr?.m_LocalPosition || {}, q = tr?.m_LocalRotation || {}, s = tr?.m_LocalScale || {};
		const angle = 2 * Math.atan2(num(q.z), num(q.w, 1));
		const sx = num(s.x, 1), sy = num(s.y, 1);
		// A half turn about x or y mirrors the other axis.
		const fx = Math.abs(num(q.y)) > 0.7 ? -1 : 1, fy = Math.abs(num(q.x)) > 0.7 ? -1 : 1;
		const cos = Math.cos(angle), sin = Math.sin(angle);
		let x = num(p.x), y = num(p.y);
		// A RectTransform's place comes from its anchors in the parent's rect
		// (its saved local position can be stale): the pivot sits at
		// anchoredPosition from the anchor point.
		if (tr?.m_AnchoredPosition) {
			const pw = parent?.rect?.w || 0, ph = parent?.rect?.h || 0, pp = parent?.rect?.pivot || [0.5, 0.5];
			const amin = tr.m_AnchorMin || {}, amax = tr.m_AnchorMax || {}, piv = tr.m_Pivot || {};
			const ax = num(amin.x, 0.5) + (num(amax.x, 0.5) - num(amin.x, 0.5)) * num(piv.x, 0.5);
			const ay = num(amin.y, 0.5) + (num(amax.y, 0.5) - num(amin.y, 0.5)) * num(piv.y, 0.5);
			x = (ax - pp[0]) * pw + num(tr.m_AnchoredPosition.x);
			y = (ay - pp[1]) * ph + num(tr.m_AnchoredPosition.y);
		}
		return { m: [cos * sx * fx, sin * sx * fx, -sin * sy * fy, cos * sy * fy, x, y], z: num(p.z) };
	};
	// A RectTransform's own size (anchors stretched over the parent, plus sizeDelta).
	const rectOf = (tr, parent) => {
		if (!tr?.m_SizeDelta) return null;
		const pw = parent?.rect?.w || 0, ph = parent?.rect?.h || 0;
		const amin = tr.m_AnchorMin || {}, amax = tr.m_AnchorMax || {};
		return {
			w: (num(amax.x, 0.5) - num(amin.x, 0.5)) * pw + num(tr.m_SizeDelta.x),
			h: (num(amax.y, 0.5) - num(amin.y, 0.5)) * ph + num(tr.m_SizeDelta.y),
			pivot: [num(tr.m_Pivot?.x, 0.5), num(tr.m_Pivot?.y, 0.5)],
		};
	};
	const out = [];
	const visit = (o, pm, pz, active, path) => {
		const l = local(o.tr, o.parent);
		o.local = l;
		o.rect = rectOf(o.tr, o.parent);
		o.m = mul(pm, l.m);
		o.z = pz + l.z;
		o.active = active && o.selfActive;
		o.path = path ? path + "/" + o.name : o.name;
		o.components = o.comps.map((cid) => docs.get(cid)).filter(Boolean).map((c) => ({ type: c.type, data: c.data, script: c.type === "MonoBehaviour" ? scriptOf(c.data.m_Script) : null }));
		out.push(o);
		for (const ch of o.children) visit(ch, o.m, o.z, o.active, o.path);
	};
	for (const o of objects.values()) if (!o.parent) visit(o, [1, 0, 0, 1, 0, 0], 0, true, "");
	// The object a reference points at: a GameObject, or the one holding a component.
	const objectOf = (ref) => objects.get(String(ref?.fileID)) || owner.get(String(ref?.fileID)) || null;
	return { objects: out, byId, docs, objectOf };
}
