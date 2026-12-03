// The green signal lines on the sabotage screens (RadioWaveBehaviour and
// FlatWaveBehaviour): a line of points across Width that scrolls left by
// Skip points every TickRate, new points coming in on the right. The game
// draws them as a one-pixel line strip (LineMaterial's green), so here they
// go on their node as a line about that thin.
const GREEN = [0.5345, 0.9338, 0, 1];
const LINE_PX = 1.5;

class Wave {
	// node: the UiScene node to draw on; d: the behaviour's fields.
	constructor(node, d) {
		this.node = node;
		this.d = d;
		this.n = d.NumPoints;
		this.ys = new Float32Array(this.n);
		this.timer = 0;
		this.tick = 0;
		this.node.ln = { pts: [], w: 0.01, c: GREEN };
		this.node.pts = new Array(this.n * 2);
		for (let i = 0; i < this.n; i++) this.ys[i] = this.next(i);
	}

	step(dt) {
		this.timer += dt;
		if (this.timer < this.d.TickRate) return;
		this.timer = 0;
		this.tick++;
		const skip = Math.min(this.d.Skip, this.n);
		this.ys.copyWithin(0, skip);
		for (let i = this.n - skip; i < this.n; i++) this.ys[i] = this.next(this.tick * skip + i);
	}

	// Lays the points out across the width; gfx for the line's thickness.
	place(gfx) {
		const { min, max } = this.d.Width, pts = this.node.pts;
		for (let i = 0; i < this.n; i++) {
			pts[i * 2] = min + ((max - min) * i) / (this.n - 1);
			pts[i * 2 + 1] = this.ys[i];
		}
		const m = this.node.world, k = m ? Math.hypot(m[2], m[3]) || 1 : 1;
		this.node.lineW = (LINE_PX * gfx.hudView.halfH * 2) / Math.max(1, gfx.canvas.height) / k;
	}
}

// A sine wave, with as much noise mixed in as NoiseLevel (0..1).
export class RadioWave extends Wave {
	constructor(node, d) {
		super(node, d);
		this.noise = d.NoiseLevel;
	}

	next(i) {
		const s = Math.sin((i / this.n) * this.d.Frequency * Math.PI * 2);
		const v = s + ((Math.random() * 2 - 1) - s) * (this.noise ?? this.d.NoiseLevel);
		const { min, max } = this.d.Height;
		return min + (v * 0.5 + 0.5) * (max - min);
	}
}

// A flat line at Center, with a little jitter now and then (NoiseP).
export class FlatWave extends Wave {
	constructor(node, d) {
		super(node, d);
		this.center = d.Center;
	}

	next() {
		const { min, max } = this.d.Delta;
		return (this.center ?? this.d.Center) + (Math.random() < this.d.NoiseP ? min + Math.random() * (max - min) : 0);
	}
}
