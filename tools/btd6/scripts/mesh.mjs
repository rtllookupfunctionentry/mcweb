// Mesh objects -> plain arrays: positions, normals, colours, UVs, skin
// (bone indexes + weights), indexes, submeshes, bind poses.
// Unity's vertex data: channels (0 position, 1 normal, 2 tangent, 3 colour,
// 4-11 uv0-7, 12 blend weights, 13 blend indices), each {stream, offset,
// format, dimension}; streams follow each other, each 16-byte aligned.
const SIZE = [4, 2, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4];
const NAMES = ["position", "normal", "tangent", "color", "uv0", "uv1", "uv2", "uv3", "uv4", "uv5", "uv6", "uv7", "weights", "bones"];

function half(h) {
	const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
	if (e === 0) return s * f * 2 ** -24;
	if (e === 31) return f ? NaN : s * Infinity;
	return s * (1 + f / 1024) * 2 ** (e - 15);
}

function readComponent(dv, o, fmt) {
	switch (fmt) {
		case 0: return dv.getFloat32(o, true);
		case 1: return half(dv.getUint16(o, true));
		case 2: return dv.getUint8(o) / 255;
		case 3: return Math.max(dv.getInt8(o) / 127, -1);
		case 4: return dv.getUint16(o, true) / 65535;
		case 5: return Math.max(dv.getInt16(o, true) / 32767, -1);
		case 6: return dv.getUint8(o);
		case 7: return dv.getInt8(o);
		case 8: return dv.getUint16(o, true);
		case 9: return dv.getInt16(o, true);
		case 10: return dv.getUint32(o, true);
		case 11: return dv.getInt32(o, true);
	}
	throw new Error(`vertex format ${fmt}`);
}

export function readMesh(A, ref) {
	const m = A.read(ref);
	if (m.m_MeshCompression) throw new Error(`mesh ${m.m_Name}: compressed meshes not supported yet`);
	const vd = m.m_VertexData, n = vd.m_VertexCount;
	let data = vd.m_DataSize; // the typeless vertex bytes (Unity names this node m_DataSize)
	if ((!data || !data.length) && m.m_StreamData.size) data = ref.sf.stream(m.m_StreamData, ref.sf.bundle);
	const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
	// stream offsets and strides
	const streams = [];
	const nStreams = Math.max(0, ...vd.m_Channels.map((c) => (c.dimension ? c.stream + 1 : 0)));
	let off = 0;
	for (let s = 0; s < nStreams; s++) {
		let stride = 0;
		for (const c of vd.m_Channels) if (c.dimension && c.stream === s) stride = Math.max(stride, c.offset + SIZE[c.format] * (c.dimension & 0xf));
		streams.push({ off, stride });
		off = (off + n * stride + 15) & ~15;
	}
	const out = { name: m.m_Name, vertexCount: n };
	vd.m_Channels.forEach((c, i) => {
		const dim = c.dimension & 0xf;
		if (!dim) return;
		const st = streams[c.stream], intFmt = c.format >= 6;
		const arr = intFmt ? new Uint32Array(n * dim) : new Float32Array(n * dim);
		for (let v = 0; v < n; v++) {
			const base = st.off + v * st.stride + c.offset;
			for (let k = 0; k < dim; k++) arr[v * dim + k] = readComponent(dv, base + k * SIZE[c.format], c.format);
		}
		out[NAMES[i]] = { dim, data: arr };
	});
	// one influence per vertex: Unity keeps only the bone index (weight 1)
	if (out.bones && !out.weights) out.weights = { dim: 1, data: new Float32Array(n).fill(1) };
	const vbw = m.m_VariableBoneCountWeights?.m_Data;
	if (vbw && vbw.length) throw new Error(`mesh ${m.m_Name}: variable bone counts not supported yet`);
	const ib = m.m_IndexBuffer;
	out.indices = m.m_IndexFormat === 1 ? new Uint32Array(ib.buffer.slice(ib.byteOffset, ib.byteOffset + ib.byteLength)) : new Uint16Array(ib.buffer.slice(ib.byteOffset, ib.byteOffset + ib.byteLength));
	const isz = m.m_IndexFormat === 1 ? 4 : 2;
	out.submeshes = m.m_SubMeshes.map((s) => ({ first: s.firstByte / isz, count: s.indexCount, topology: s.topology, baseVertex: s.baseVertex }));
	out.bindPoses = m.m_BindPose.map((b) => [b.e00, b.e10, b.e20, b.e30, b.e01, b.e11, b.e21, b.e31, b.e02, b.e12, b.e22, b.e32, b.e03, b.e13, b.e23, b.e33]); // column-major
	out.boneNameHashes = Array.from(m.m_BoneNameHashes);
	out.rootBoneNameHash = m.m_RootBoneNameHash;
	out.aabb = m.m_LocalAABB;
	return out;
}
