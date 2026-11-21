// Column-major 4x4 matrices in Float32Arrays (Unity's TRS order), written
// into caller-owned arrays so the frame loop allocates nothing.
export const mat4 = () => new Float32Array(16);

export function fromTRS(o, t, off = 0) {
	// t: [px, py, pz, qx, qy, qz, qw, sx, sy, sz] at off
	const x = t[off + 3], y = t[off + 4], z = t[off + 5], w = t[off + 6], sx = t[off + 7], sy = t[off + 8], sz = t[off + 9];
	const x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
	o[0] = (1 - (yy + zz)) * sx; o[1] = (xy + wz) * sx; o[2] = (xz - wy) * sx; o[3] = 0;
	o[4] = (xy - wz) * sy; o[5] = (1 - (xx + zz)) * sy; o[6] = (yz + wx) * sy; o[7] = 0;
	o[8] = (xz + wy) * sz; o[9] = (yz - wx) * sz; o[10] = (1 - (xx + yy)) * sz; o[11] = 0;
	o[12] = t[off]; o[13] = t[off + 1]; o[14] = t[off + 2]; o[15] = 1;
	return o;
}

export function mul(o, a, b) {
	const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7];
	const a8 = a[8], a9 = a[9], a10 = a[10], a11 = a[11], a12 = a[12], a13 = a[13], a14 = a[14], a15 = a[15];
	for (let c = 0; c < 16; c += 4) {
		const b0 = b[c], b1 = b[c + 1], b2 = b[c + 2], b3 = b[c + 3];
		o[c] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;
		o[c + 1] = a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3;
		o[c + 2] = a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3;
		o[c + 3] = a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3;
	}
	return o;
}

// o[oo..] = a[ao..] * TRS(t[to..]) (a node's world from its parent's), no
// temporaries
export function composeAt(o, oo, a, ao, t, to) {
	const x = t[to + 3], y = t[to + 4], z = t[to + 5], w = t[to + 6], sx = t[to + 7], sy = t[to + 8], sz = t[to + 9];
	const x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
	const b0 = (1 - (yy + zz)) * sx, b1 = (xy + wz) * sx, b2 = (xz - wy) * sx;
	const b4 = (xy - wz) * sy, b5 = (1 - (xx + zz)) * sy, b6 = (yz + wx) * sy;
	const b8 = (xz + wy) * sz, b9 = (yz - wx) * sz, b10 = (1 - (xx + yy)) * sz;
	const b12 = t[to], b13 = t[to + 1], b14 = t[to + 2];
	for (let r = 0; r < 4; r++) {
		const a0 = a[ao + r], a4 = a[ao + 4 + r], a8 = a[ao + 8 + r], a12 = a[ao + 12 + r];
		o[oo + r] = a0 * b0 + a4 * b1 + a8 * b2;
		o[oo + 4 + r] = a0 * b4 + a4 * b5 + a8 * b6;
		o[oo + 8 + r] = a0 * b8 + a4 * b9 + a8 * b10;
		o[oo + 12 + r] = a0 * b12 + a4 * b13 + a8 * b14 + a12;
	}
}

// o[oo..] = a[ao..] * b[bo..]
export function mulAt(o, oo, a, ao, b, bo) {
	for (let c = 0; c < 16; c += 4) {
		const b0 = b[bo + c], b1 = b[bo + c + 1], b2 = b[bo + c + 2], b3 = b[bo + c + 3];
		for (let r = 0; r < 4; r++) o[oo + c + r] = a[ao + r] * b0 + a[ao + 4 + r] * b1 + a[ao + 8 + r] * b2 + a[ao + 12 + r] * b3;
	}
}

// inverse of a rotation + translation (camera)
export function invRigid(o, m) {
	o[0] = m[0]; o[1] = m[4]; o[2] = m[8]; o[3] = 0;
	o[4] = m[1]; o[5] = m[5]; o[6] = m[9]; o[7] = 0;
	o[8] = m[2]; o[9] = m[6]; o[10] = m[10]; o[11] = 0;
	o[12] = -(m[0] * m[12] + m[1] * m[13] + m[2] * m[14]);
	o[13] = -(m[4] * m[12] + m[5] * m[13] + m[6] * m[14]);
	o[14] = -(m[8] * m[12] + m[9] * m[13] + m[10] * m[14]);
	o[15] = 1;
	return o;
}

export function ortho(o, l, r, b, t, n, f) {
	o.fill(0);
	o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n);
	o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1;
	return o;
}

// a perspective camera's projection (fov in degrees, vertical), GL clip space
export function perspective(o, fov, aspect, n, f) {
	const t = 1 / Math.tan((fov * Math.PI) / 360);
	o.fill(0);
	o[0] = t / aspect; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
	return o;
}
