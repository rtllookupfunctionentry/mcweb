// Small 2D physics for the task screens with things that fall and bump
// (Clean O2 Filter, Empty Garbage): balls against the screen's walls.

// A screen's walls (its edge colliders) as segments [x0, y0, x1, y1].
export function wallsOf(s) {
	const out = [];
	for (const n of s.nodes) for (const w of n.walls || []) for (let i = 0; i + 3 < w.length; i += 2) out.push([w[i], w[i + 1], w[i + 2], w[i + 3]]);
	return out;
}

// Pushes a ball (pos, radius r) out of a segment; the direction it was
// pushed ([nx, ny]) or null if it wasn't touching. Walls work from both
// sides, like Unity's edge colliders.
export function outOfWall(pos, r, [ax, ay, bx, by]) {
	const ex = bx - ax, ey = by - ay, len2 = ex * ex + ey * ey || 1;
	const t = Math.max(0, Math.min(1, ((pos[0] - ax) * ex + (pos[1] - ay) * ey) / len2));
	const cx = ax + ex * t, cy = ay + ey * t;
	const nx = pos[0] - cx, ny = pos[1] - cy, d = Math.hypot(nx, ny);
	if (d >= r || d < 1e-9) return null;
	pos[0] = cx + (nx / d) * r;
	pos[1] = cy + (ny / d) * r;
	return [nx / d, ny / d];
}

// Pushes a ball out of a box [x0, y0, x1, y1] the shortest way; the
// direction it was pushed or null.
export function outOfBox(pos, r, [x0, y0, x1, y1]) {
	const qx = Math.max(x0, Math.min(x1, pos[0])), qy = Math.max(y0, Math.min(y1, pos[1]));
	const dx = pos[0] - qx, dy = pos[1] - qy, d = Math.hypot(dx, dy);
	if (d >= r) return null;
	if (d > 1e-9) {
		pos[0] = qx + (dx / d) * r;
		pos[1] = qy + (dy / d) * r;
		return [dx / d, dy / d];
	}
	// The centre is inside: out through the nearest side.
	const out = [[x0 - r - pos[0], 0], [x1 + r - pos[0], 0], [0, y0 - r - pos[1]], [0, y1 + r - pos[1]]];
	const [mx, my] = out.reduce((a, b) => (Math.abs(a[0] + a[1]) <= Math.abs(b[0] + b[1]) ? a : b));
	pos[0] += mx;
	pos[1] += my;
	return [Math.sign(mx), Math.sign(my)];
}

// A ball stops moving into whatever pushed it (no bounce).
export function stopInto(vel, n) {
	if (!n) return;
	const vn = vel[0] * n[0] + vel[1] * n[1];
	if (vn < 0) { vel[0] -= vn * n[0]; vel[1] -= vn * n[1]; }
}
