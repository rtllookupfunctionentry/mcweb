// Chart Course (CourseMinigame): a dotted path from the ship through three
// waypoints to the destination; drag the ship along it, each waypoint
// lighting up as it's reached.
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";

const REACH = 0.95; // how far along a leg reaches its end
const STAR_SPIN = 30; // degrees a second (CourseStarBehaviour)
const SCROLL = 1; // the path's dashes

class CourseMinigame extends Minigame {
	static async extras(A, def) {
		const [star, dot] = await Promise.all([A.screen("mg:" + def.f.StarPrefab.screen), A.screen("mg:" + def.f.DotPrefab.screen)]);
		return { star, dot };
	}

	begin() {
		const n = this.f.NumPoints || 5, X = this.f.XRange, Y = this.f.YRange;
		// Evenly across, zigzagging up and down.
		const flip = Math.random() < 0.5 ? 1 : -1;
		this.points = Array.from({ length: n }, (_, i) => {
			const y = i === 0 ? (Math.random() * 2 - 1) * Y.max * 0.5 : flip * (i % 2 ? -1 : 1) * (0.25 + Math.random() * 0.75) * Y.max;
			return [X.min + ((X.max - X.min) * i) / (n - 1), y];
		});
		this.ship = this.node(this.f.Ship);
		this.dest = this.node(this.f.Destination);
		const last = this.points[n - 1];
		this.dest.local = [1, 0, 0, 1, last[0], last[1]];
		this.path = this.node(this.f.Path);
		this.path.pts = this.points.flat();
		const ex = this.extras || {};
		this.stars = this.points.slice(1, -1).map(([x, y]) => ex.star && { s: new UiScene(this.app.ui, ex.star), x, y });
		this.dots = this.points.map(([x, y]) => ex.dot && { s: new UiScene(this.app.ui, ex.dot), x, y });
		for (const d of this.dots) if (d) d.s.root.on = true;
		for (const s of this.stars) if (s) s.s.root.on = true;
		this.leg = 0;
		this.at = 0; // how far along the current leg (0..1)
		this.placeShip();
		this.lit(0);
		this.offset = 0;
	}

	lit(i) { const d = this.dots[i]; if (d) d.s.root.sprite = this.f.DotLight?.sprite; }

	placeShip() {
		const a = this.points[this.leg], b = this.points[Math.min(this.leg + 1, this.points.length - 1)];
		const x = a[0] + (b[0] - a[0]) * this.at, y = a[1] + (b[1] - a[1]) * this.at;
		const r = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(r), s = Math.sin(r);
		this.ship.local = [c, s, -s, c, x, y];
	}

	grab() { return [this.ship]; }

	update(dt) {
		this.offset -= dt * SCROLL;
		this.path.lnOffset = this.offset;
		// The waypoints and the destination turn slowly.
		const r = (this.t * STAR_SPIN * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
		const spin = (n) => { n.local = [cs, sn, -sn, cs, n.m[4], n.m[5]]; };
		for (const st of this.stars) if (st) for (const k of st.s.root.kids) spin(k);
		for (const k of this.dest.kids) spin(k);
		if (this.held !== this.ship || !this.pointer || this.state !== "open" || this.leg >= this.points.length - 1) return;
		// The ship slides along the current leg toward the pointer.
		const [px, py] = this.pointerIn(this.ship);
		const a = this.points[this.leg], b = this.points[this.leg + 1];
		const vx = b[0] - a[0], vy = b[1] - a[1], len2 = vx * vx + vy * vy;
		this.at = Math.max(this.at, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / len2));
		if (this.at >= REACH) {
			this.leg++;
			this.at = 0;
			this.lit(this.leg);
			const end = this.leg >= this.points.length - 1;
			this.sound(end ? this.f.SetCourseLastSound : this.f.SetCourseSound);
			if (end) {
				this.leg = this.points.length - 2;
				this.at = 1;
				this.placeShip();
				this.leg = this.points.length - 1;
				this.nextStep();
				this.closeSoon();
				return;
			}
		}
		this.placeShip();
	}

	draw() {
		super.draw();
		if (this.state === "closed") return;
		const m = this.s.root.world, z = this.s.root.wz;
		// Over the chart, under the ship and its path (the prefabs' own depths
		// put a waypoint 15 in front of its root).
		for (const d of this.dots) if (d) d.s.draw({ m: mul(m, [1, 0, 0, 1, d.x, d.y]), z: z + 1.5 });
		for (const st of this.stars) if (st) st.s.draw({ m: mul(m, [1, 0, 0, 1, st.x, st.y]), z: z + 17 });
	}
}

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

registerMinigame("CourseMinigame", CourseMinigame);
