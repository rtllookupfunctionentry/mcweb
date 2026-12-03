// Walls for the Among Us rebuild: line segments in a grid, used to keep
// players out of walls (circle vs segments) and to cut the vision area
// (rays vs segments).

export class Walls {
	// segs: flat [x1, y1, x2, y2, ...] in world units.
	constructor(segs, cell = 2) {
		this.segs = Float64Array.from(segs);
		this.cell = cell;
		this.grid = new Map();
		for (let i = 0; i < this.segs.length; i += 4) {
			const [x1, y1, x2, y2] = this.segs.subarray(i, i + 4);
			const cx0 = Math.floor(Math.min(x1, x2) / cell), cx1 = Math.floor(Math.max(x1, x2) / cell);
			const cy0 = Math.floor(Math.min(y1, y2) / cell), cy1 = Math.floor(Math.max(y1, y2) / cell);
			for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
				const k = cx * 65536 + cy;
				let list = this.grid.get(k);
				if (!list) this.grid.set(k, (list = []));
				list.push(i);
			}
		}
		this.mark = new Uint32Array(this.segs.length / 4);
		this.stamp = 0;
	}

	// Segment offsets near a box (each once).
	near(x0, y0, x1, y1) {
		const c = this.cell, out = [];
		const s = ++this.stamp;
		for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++) for (let cy = Math.floor(y0 / c); cy <= Math.floor(y1 / c); cy++) {
			const list = this.grid.get(cx * 65536 + cy);
			if (!list) continue;
			for (const i of list) if (this.mark[i / 4] !== s) { this.mark[i / 4] = s; out.push(i); }
		}
		return out;
	}

	// Moves a circle (x, y, radius r) by (dx, dy), sliding along walls.
	// Returns the new position.
	move(x, y, r, dx, dy) {
		const len = Math.hypot(dx, dy);
		const steps = Math.max(1, Math.ceil(len / (r * 0.5)));
		for (let s = 0; s < steps; s++) {
			x += dx / steps;
			y += dy / steps;
			for (let iter = 0; iter < 3; iter++) {
				let pushed = false;
				for (const i of this.near(x - r, y - r, x + r, y + r)) {
					const g = this.segs;
					const ax = g[i], ay = g[i + 1], bx = g[i + 2], by = g[i + 3];
					const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
					let t = l2 ? ((x - ax) * ex + (y - ay) * ey) / l2 : 0;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					const px = ax + ex * t, py = ay + ey * t;
					let nx = x - px, ny = y - py;
					const d = Math.hypot(nx, ny);
					if (d >= r) continue;
					if (d < 1e-6) { nx = -ey; ny = ex; } // exactly on the line: push sideways
					const nl = Math.hypot(nx, ny) || 1;
					x = px + (nx / nl) * r;
					y = py + (ny / nl) * r;
					pushed = true;
				}
				if (!pushed) break;
			}
		}
		return [x, y];
	}

	// Is the straight line from a to b clear of walls?
	clear(ax, ay, bx, by) {
		for (const i of this.near(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by))) {
			if (hit(ax, ay, bx - ax, by - ay, this.segs, i) < 1) return false;
		}
		return true;
	}

	// The area seen from (x, y) within radius: a fan of points around the
	// eye [x0, y0, x1, y1, ...], cut where walls block the view.
	vision(x, y, radius, rays = 180) {
		const near = this.near(x - radius, y - radius, x + radius, y + radius);
		const angles = [];
		for (let k = 0; k < rays; k++) angles.push((k / rays) * Math.PI * 2);
		// Aim at wall ends too, just either side, so corners stay sharp.
		for (const i of near) for (const j of [0, 2]) {
			const px = this.segs[i + j] - x, py = this.segs[i + j + 1] - y;
			if (px * px + py * py > radius * radius) continue;
			const a = Math.atan2(py, px);
			angles.push(a - 1e-4, a + 1e-4);
		}
		angles.sort((a, b) => a - b);
		const out = new Float32Array(angles.length * 2);
		angles.forEach((a, k) => {
			const dx = Math.cos(a) * radius, dy = Math.sin(a) * radius;
			let t = 1;
			for (const i of near) t = Math.min(t, hit(x, y, dx, dy, this.segs, i));
			out[k * 2] = x + dx * t;
			out[k * 2 + 1] = y + dy * t;
		});
		return out;
	}
}

// Where the ray (ox, oy) + t * (dx, dy) crosses segment i, as t in 0..1
// (Infinity if it doesn't).
function hit(ox, oy, dx, dy, g, i) {
	const ax = g[i], ay = g[i + 1], ex = g[i + 2] - ax, ey = g[i + 3] - ay;
	const den = dx * ey - dy * ex;
	if (Math.abs(den) < 1e-12) return Infinity;
	const wx = ax - ox, wy = ay - oy;
	const t = (wx * ey - wy * ex) / den;
	const u = (wx * dy - wy * dx) / den;
	return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : Infinity;
}
