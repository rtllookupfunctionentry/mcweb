// Fix Weather Node, stage 1 (Weather1Game): a maze on the node's screen.
// The grey posts are the prefab's BlockGrid tilemap; the walls between them
// (BarrierMap) are laid when it opens. Drag the yellow control node from the
// top-left gap through the maze to the bottom-right gap: it moves in straight
// lines along free cells (NodeMove), leaving a trail it can't cross. Let go
// before the end and it starts over.
// The tilemaps' tiles aren't in the pack (only screen nodes are), so the
// posts' layout and the tile pictures' places in their texture are written
// here from the prefab and its Tile/Sprite assets.
// Guessed: the maze is a random spanning tree of the 9 x 3 rooms between the
// posts, seeded by the node (each node keeps its own maze, as WeatherNodeTask
// .NodeId picks); walls on the outside edge everywhere but the two gaps;
// up/down walls are the block tile turned 90 degrees; a drag not in line with
// the node goes along its longer side, as far as is free; the circles pulse
// (grow and fade, 1 s).
import { Minigame, registerMinigame } from "../minigame.js";

const MIN_X = -10, MAX_X = 8, MIN_Y = -3, MAX_Y = 3; // Weather1Game's consts
const CELL = 0.31; // BarrierMap's Grid
const START = [-9, 3], END = [7, -3];
// BlockGrid's Grid: cells 0.41 with gaps 0.21 x 0.2; 40 posts at (-7..2, -1..2).
const POST_PITCH = [0.62, 0.61], POST_HALF = 0.205, POSTS = { x: [-7, 2], y: [-1, 2] };
// The tiles' sprites (Weather1 texture, pixels, y up; pivot).
const TILE_SPRITES = {
	panel_weather1_deadsquare: [790, 370, 41, 41, 0.487805, 0.512195],
	panel_weather1_block: [802, 312, 31, 23, 0.5, 0.5],
	Panel_weather1_controlnode: [1, 380, 31, 31, 0.47096774, 0.516129],
	plainfill: [797, 337, 31, 31, 0.5, 0.5],
};
// Which node (NodeId) by the task's name; the nodes' consoles have these ids.
const NODES = ["CA", "TB", "IRO", "PD", "GI", "MLG"];

const key = (x, y) => x + "," + y;
const isPost = (x, y) => (x & 1) === 0 && (y & 1) !== 0;

function mulberry(seed) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// The tile pictures, from the same texture as the panel's background.
function tileSprites(A) {
	const bg = A.sprite("panel_weather1_BG");
	for (const [name, [x, y, w, h, px, py]] of Object.entries(TILE_SPRITES)) {
		if (A.sprite(name) || !bg) continue;
		const tex = bg.tex;
		A.sprites?.set(name, { name, tex, u0: x / tex.w, v0: y / tex.h, u1: (x + w) / tex.w, v1: (y + h) / tex.h, w: w / 100, h: h / 100, px, py, ppu: 100 });
	}
}

class Weather1Game extends Minigame {
	begin() {
		tileSprites(this.A);
		this.map = this.node(this.f.BarrierMap);
		this.postsAt = this.s.get("BlockGrid/Tilemap");
		this.pulses = [this.node(this.f.pulseCircle1), this.node(this.f.pulseCircle2)].filter(Boolean);
		const name = (this.task?.def?.key || "").replace(/^Weather/i, "").toUpperCase();
		this.nodeId = NODES.includes(name) ? NODES.indexOf(name) : this.consoleId ?? 0;
		// The posts.
		for (let r = POSTS.y[0]; r <= POSTS.y[1]; r++)
			for (let c = POSTS.x[0]; c <= POSTS.x[1]; c++)
				this.addTile(this.postsAt, "panel_weather1_deadsquare", c * POST_PITCH[0] + POST_HALF, r * POST_PITCH[1] + POST_HALF);
		this.barriers = this.makeMaze(mulberry(0x5eed + this.nodeId * 7919));
		for (const k of this.barriers) {
			const [x, y] = k.split(",").map(Number);
			this.addTile(this.map, "panel_weather1_block", ...this.cellCentre(x, y), (x & 1) === 0);
		}
		this.trail = [];
		this.control = this.addTile(this.map, "Panel_weather1_controlnode", ...this.cellCentre(...START));
		this.control.z = -0.2;
		this.control.hitR = 0.4;
		this.reset();
	}

	cellCentre(x, y) { return [(x + 0.5) * CELL, (y + 0.5) * CELL]; }

	// A tile as a node of its tilemap (so it's drawn with the prefab).
	addTile(parent, sprite, x, y, turned = false) {
		const n = {
			n: sprite, p: this.s.nodes.indexOf(parent), a: 1, on: true, kids: [], srOff: false, txOff: false,
			m: turned ? [0, 1, -1, 0, x, y] : [1, 0, 0, 1, x, y], z: 0, sr: { s: sprite }, path: parent.path + "/#" + this.s.nodes.length,
		};
		this.s.nodes.push(n);
		parent.kids.push(n);
		return n;
	}

	removeTile(n) {
		const p = this.s.nodes[n.p];
		p.kids.splice(p.kids.indexOf(n), 1);
		n.on = false;
	}

	// Walls: every gap between two posts that the maze doesn't open.
	makeMaze(rnd) {
		const walls = new Set();
		for (let x = MIN_X; x <= MAX_X; x++)
			for (let y = MIN_Y; y <= MAX_Y; y++) {
				const wallH = (x & 1) !== 0 && (y & 1) !== 0; // between rooms above and below
				const wallV = (x & 1) === 0 && (y & 1) === 0; // between rooms left and right
				if (wallH || wallV) walls.add(key(x, y));
			}
		walls.delete(key(...START));
		walls.delete(key(...END));
		// Rooms at odd x, even y; a random depth-first spanning tree.
		const seen = new Set([key(-9, 0)]), stack = [[-9, 0]];
		while (stack.length) {
			const [x, y] = stack[stack.length - 1];
			const next = [[2, 0], [-2, 0], [0, 2], [0, -2]]
				.map(([dx, dy]) => [x + dx, y + dy, x + dx / 2, y + dy / 2])
				.filter(([nx, ny]) => nx >= MIN_X + 1 && nx <= MAX_X - 1 && ny >= MIN_Y + 1 && ny <= MAX_Y - 1 && !seen.has(key(nx, ny)));
			if (!next.length) { stack.pop(); continue; }
			const [nx, ny, wx, wy] = next[Math.floor(rnd() * next.length)];
			walls.delete(key(wx, wy));
			seen.add(key(nx, ny));
			stack.push([nx, ny]);
		}
		return walls;
	}

	reset() {
		for (const t of this.trail) this.removeTile(t);
		this.trail = [];
		this.filled = new Set();
		this.at = [...START];
		this.moveControl();
		this.dragging = false;
	}

	moveControl() {
		const [x, y] = this.cellCentre(...this.at), m = this.control.m;
		this.control.local = [m[0], m[1], m[2], m[3], x, y];
	}

	free(x, y) {
		return x >= MIN_X && x <= MAX_X && y >= MIN_Y && y <= MAX_Y && !isPost(x, y) && !this.barriers.has(key(x, y)) && !this.filled.has(key(x, y));
	}

	cellAtPointer() {
		const p = this.pointerIn(this.control); // the BarrierMap's units
		return p ? [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)] : null;
	}

	grab() { return [this.control]; }

	press() {
		if (this.state !== "open" || this.finished) return;
		const c = this.cellAtPointer();
		if (c && Math.abs(c[0] - this.at[0]) <= 1 && Math.abs(c[1] - this.at[1]) <= 1) this.dragging = true;
	}

	drag() {
		if (!this.dragging || this.finished) return;
		const c = this.cellAtPointer();
		if (!c) return;
		let dx = c[0] - this.at[0], dy = c[1] - this.at[1];
		if (!dx && !dy) return;
		if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0;
		const sx = Math.sign(dx), sy = Math.sign(dy), n = Math.abs(dx + dy);
		let moved = 0;
		for (let k = 1; k <= n; k++) {
			const x = this.at[0] + sx, y = this.at[1] + sy;
			if (!this.free(x, y)) break;
			// The cell left behind becomes trail.
			this.filled.add(key(...this.at));
			const t = this.addTile(this.map, "plainfill", ...this.cellCentre(...this.at));
			t.z = -0.1;
			this.trail.push(t);
			this.at = [x, y];
			moved++;
		}
		if (!moved) return;
		this.moveControl();
		this.sound(this.f.NodeMove);
		if (this.at[0] === END[0] && this.at[1] === END[1]) {
			this.finished = true;
			this.dragging = false;
			this.nextStep();
			this.closeSoon();
		}
	}

	release() { if (this.dragging && !this.finished) this.reset(); }

	update() {
		// The start and end circles pulse.
		const k = (this.t % 1), s = 0.6 + 0.8 * k, a = 0.44 * (1 - k);
		for (const p of this.pulses) {
			const m = p.m;
			p.local = [m[0] * s, m[1] * s, m[2] * s, m[3] * s, m[4], m[5]];
			p.color = [1, 1, 1, a];
		}
	}
}

registerMinigame("Weather1Game", Weather1Game);
