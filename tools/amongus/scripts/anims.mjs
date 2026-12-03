// Sprite animations (AnimationClip m_Sprite curves) into the rebuild's form:
// { fps, length, loop, frames: [spriteKey, ...], times: [t, ...], events: [[t, name], ...] }.
// With nodes: also nodes: [[x0, y0, x1, y1], ...] per frame, the body's
// SpriteAnimNodes (m_node0: where the hat sits, m_node1: the visor), in the
// sprite's local units (the curves are pixels, y down).
import { num } from "./unity-yaml.mjs";

export function readAnim(index, packer, ref, { nodes = false } = {}) {
	if (!ref?.guid) return null;
	const doc = index.main(ref.guid);
	if (!doc || doc.type !== "AnimationClip") return null;
	const d = doc.data;
	const curve = (d.m_PPtrCurves || []).find((c) => c.attribute === "m_Sprite") || (d.m_PPtrCurves || [])[0];
	if (!curve) return null;
	const keys = curve.curve || [];
	const frames = [], times = [];
	for (const k of keys) {
		const s = packer.sprite(k.value);
		if (!s) continue;
		frames.push(s);
		times.push(round(num(k.time)));
	}
	const settings = d.m_AnimationClipSettings || {};
	const a = {
		name: d.m_Name,
		fps: num(d.m_SampleRate, 24),
		length: round(num(settings.m_StopTime) - num(settings.m_StartTime)),
		loop: settings.m_LoopTime === "1",
		frames, times,
		events: (d.m_Events || []).map((e) => [round(num(e.time)), e.data || e.functionName]),
	};
	if (nodes) {
		const float = (attr) => (d.m_FloatCurves || []).find((c) => c.attribute === attr)?.curve?.m_Curve || [];
		// The key in force at t (the clips' node keys are stepped).
		const at = (ks, t, scale) => {
			let v = null;
			for (const k of ks) if (num(k.time) <= t + 1e-4) v = num(k.value);
			return v == null ? null : round(v * scale);
		};
		const curves = [["m_node0.x", 0.01], ["m_node0.y", -0.01], ["m_node1.x", 0.01], ["m_node1.y", -0.01]].map(([attr, s]) => [float(attr), s]);
		if (curves.some(([ks]) => ks.length)) a.nodes = times.map((t) => curves.map(([ks, s]) => at(ks, t, s)));
	}
	return a;
}

const round = (v) => Math.round(v * 10000) / 10000;

// A whole clip's curves by the node they move (its path under the animated
// object): { name, length, loop, tracks: [{ path, k, t: [times], v: [values] }] },
// k one of pos ([x, y]), rot (degrees about z), scale ([x, y]), sprite,
// on (m_IsActive) and alpha (a sprite's or text's colour alpha).
export function readClip(index, packer, ref) {
	if (!ref?.guid) return null;
	const doc = index.main(ref.guid);
	if (!doc || doc.type !== "AnimationClip") return null;
	const d = doc.data, tracks = [];
	const add = (c, k, pick) => {
		const keys = c.curve?.m_Curve || c.curve || [];
		if (!Array.isArray(keys) || !keys.length) return;
		tracks.push({ path: c.path || "", k, t: keys.map((x) => round(num(x.time))), v: keys.map((x) => pick(x.value)) });
	};
	for (const c of d.m_PositionCurves || []) add(c, "pos", (v) => [round(num(v.x)), round(num(v.y))]);
	for (const c of d.m_EulerCurves || []) add(c, "rot", (v) => round(num(v.z)));
	for (const c of d.m_ScaleCurves || []) add(c, "scale", (v) => [round(num(v.x)), round(num(v.y))]);
	for (const c of d.m_FloatCurves || []) {
		if (c.attribute === "m_IsActive") add(c, "on", (v) => num(v));
		else if (c.attribute === "m_Color.a" || c.attribute === "m_fontColor.a") add(c, "alpha", (v) => round(num(v)));
	}
	for (const c of d.m_PPtrCurves || []) {
		if (c.attribute !== "m_Sprite") continue;
		const keys = c.curve || [];
		tracks.push({ path: c.path || "", k: "sprite", t: keys.map((x) => round(num(x.time))), v: keys.map((x) => packer.sprite(x.value)) });
	}
	const settings = d.m_AnimationClipSettings || {};
	return { name: d.m_Name, length: round(num(settings.m_StopTime) - num(settings.m_StartTime)), loop: settings.m_LoopTime === "1", tracks };
}
