// AnimationClip -> the pack's clip format. Built players keep only the
// "muscle clip": curves in three blocks (streamed cubic keys, densely
// sampled frames, constants), and bindings that say which object
// property each run of curves drives (path = CRC32 of the transform path
// below the Animator; attribute 1 position, 2 rotation, 3 scale, 4 euler).
//   { name, start, stop, loop, rate, bindings: [{ path, attr, type, curve }],
//     curves: [{ k: [time, a, b, c, d, ...] } | { s: [samples], t0, rate } | { v }] }
// A streamed key's value at time t is ((a*x + b)*x + c)*x + d, x = t - time,
// until the curve's next key.
import zlib from "node:zlib";

const round = (x) => (Number.isFinite(x) ? +Math.fround(x).toPrecision(7) : x > 0 ? 3.4e38 : -3.4e38);

export function readClip(A, r) {
	const c = A.read(r);
	if (c.m_Legacy) return readLegacy(c);
	const mc = c.m_MuscleClip, data = mc.m_Clip.data;
	const curves = [];
	// streamed: frames of { time, keys: [{ curve index, 4 coefficients }] }
	const st = data.m_StreamedClip, sd = st.data, dv = new DataView(sd.buffer, sd.byteOffset, sd.byteLength);
	const keys = Array.from({ length: st.curveCount }, () => []);
	for (let o = 0; o + 8 <= dv.byteLength; ) {
		const time = dv.getFloat32(o, true), n = dv.getUint32(o + 4, true);
		o += 8;
		for (let i = 0; i < n; i++, o += 20) {
			const ci = dv.getInt32(o, true);
			if (ci >= 0 && ci < keys.length) keys[ci].push(round(time), round(dv.getFloat32(o + 4, true)), round(dv.getFloat32(o + 8, true)), round(dv.getFloat32(o + 12, true)), round(dv.getFloat32(o + 16, true)));
		}
	}
	for (const k of keys) curves.push({ k });
	// dense: frameCount x curveCount samples from beginTime at sampleRate
	const dn = data.m_DenseClip, fc = dn.m_FrameCount, cc = dn.m_CurveCount, sa = dn.m_SampleArray;
	for (let ci = 0; ci < cc; ci++) {
		const s = [];
		for (let f = 0; f < fc; f++) s.push(round(sa[f * cc + ci]));
		curves.push({ s, t0: round(dn.m_BeginTime), rate: dn.m_SampleRate });
	}
	for (const v of data.m_ConstantClip.data) curves.push({ v: round(v) });
	// bindings, in curve order
	const width = (b) => (b.typeID === 4 ? (b.attribute === 2 ? 4 : 3) : 1);
	const bindings = [];
	let at = 0;
	for (const b of c.m_ClipBindingConstant.genericBindings) {
		// object-reference curves (sprite swaps…) live in a list of their own
		if (b.isPPtrCurve) { bindings.push({ path: b.path >>> 0, attr: b.attribute >>> 0, type: b.typeID, pptr: 1 }); continue; }
		bindings.push({ path: b.path >>> 0, attr: b.attribute >>> 0, type: b.typeID, curve: at });
		at += width(b);
	}
	return { name: c.m_Name, start: round(mc.m_StartTime), stop: round(mc.m_StopTime), loop: mc.m_LoopTime ? 1 : 0, rate: c.m_SampleRate, bindings, curves };
}

// A legacy clip (a legacy Animation component's: the TextFloatUp of a CashUp) keeps its
// editor curves: Hermite keys (time, value, in/out slope) on a path below the Animation's
// object. Each becomes streamed-style keys, a cubic per span: ((a*x + b)*x + c)*x + d with
// x = t - time; a stepped span (an infinite slope) holds its value; the curve holds its
// first value before its first key and its last after its last. Bindings as above (path =
// CRC32 of the path; Transform: position 1, rotation 2, scale 3, euler 4; other
// properties: their class and the CRC32 of the property, "m_fontColor.a")
function hermite(keys) {
	const k = [], fin = (s) => typeof s === "number" && Number.isFinite(s);
	if (!keys.length) return { v: 0 };
	if (keys.length === 1) return { v: round(keys[0].v) };
	k.push(-1e9, 0, 0, 0, round(keys[0].v));
	for (let i = 0; i + 1 < keys.length; i++) {
		const p = keys[i], q = keys[i + 1], dt = q.t - p.t;
		if (dt <= 0) continue;
		if (!fin(p.o) || !fin(q.i)) { k.push(round(p.t), 0, 0, 0, round(p.v)); continue; }
		const m0 = p.o, m1 = q.i;
		k.push(round(p.t), round((2 * (p.v - q.v) + dt * (m0 + m1)) / (dt * dt * dt)), round((3 * (q.v - p.v) - dt * (2 * m0 + m1)) / (dt * dt)), round(m0), round(p.v));
	}
	const l = keys[keys.length - 1];
	k.push(round(l.t), 0, 0, 0, round(l.v));
	return { k };
}
const crc = (s) => zlib.crc32(Buffer.from(s, "utf8")) >>> 0;
function readLegacy(c) {
	const bindings = [], curves = [];
	let stop = 0;
	const add = (path, type, attr, comps, cv) => {
		bindings.push({ path: crc(path), attr, type, curve: curves.length });
		const ks = cv.m_Curve || [];
		for (const x of ks) stop = Math.max(stop, x.time);
		for (const comp of comps) curves.push(hermite(ks.map((x) => ({ t: x.time, v: comp ? x.value[comp] : x.value, i: comp ? x.inSlope?.[comp] : x.inSlope, o: comp ? x.outSlope?.[comp] : x.outSlope }))));
	};
	for (const p of c.m_PositionCurves || []) add(p.path, 4, 1, ["x", "y", "z"], p.curve);
	for (const p of c.m_RotationCurves || []) add(p.path, 4, 2, ["x", "y", "z", "w"], p.curve);
	for (const p of c.m_ScaleCurves || []) add(p.path, 4, 3, ["x", "y", "z"], p.curve);
	for (const p of c.m_EulerCurves || []) add(p.path, 4, 4, ["x", "y", "z"], p.curve);
	for (const p of c.m_FloatCurves || []) add(p.path, p.classID, crc(p.attribute), [null], p.curve);
	// (the wrap mode: 2 loops)
	return { name: c.m_Name, start: 0, stop: round(stop), loop: c.m_WrapMode === 2 ? 1 : 0, rate: c.m_SampleRate, bindings, curves };
}
