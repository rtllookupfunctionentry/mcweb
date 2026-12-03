// Clear Asteroids (WeaponsMinigame): asteroids drift across the screen from
// the right; tap to fire (the guns' lines and the reticle jump to where you
// tapped) and tap an asteroid to blow it up. Twenty destroyed and it's done.
// To come with the visual tasks: the guns firing on the ship.
import { Minigame, registerMinigame } from "../minigame.js";
import { UiScene } from "../ui.js";

const S = { destroyed: 212 };
const GONE_D2 = 0.05; // reached the left side (squared distance)
const BREAK_S = 0.2; // a hit asteroid's pieces stay this long
const LAST_GAP = 0.2; // the ones left over go off one by one when it's done
const CLOSE_AFTER = 0.75;

class WeaponsMinigame extends Minigame {
	static async extras(A, def) { return { asteroid: await A.screen("mg:" + def.pool.Prefab.screen) }; }

	begin() {
		const f = this.f;
		this.af = this.A.manifest.values.minigames[this.pool.Prefab.screen]?.f || {};
		this.bg = this.node(f.Background);
		this.score = this.node(f.ScoreText);
		this.reticle = this.node(f.TargetReticle);
		this.lines = this.node(f.TargetLines);
		this.lines.pts = [...this.lines.ln.pts];
		this.asteroids = [];
		this.timer = 0;
		this.wait = rnd(f.TimeToSpawn);
		this.clock = 0;
		this.showScore();
	}

	get max() { return this.task?.def.steps ?? 20; }
	get count() { return this.task?.step ?? 0; }
	get complete() { return !!this.task?.done; }
	showScore() { this.score.text = this.str(S.destroyed, this.count); }

	spawn() {
		const f = this.f, a = this.af, s = new UiScene(this.app.ui, this.extras.asteroid);
		s.root.on = true;
		s.root.dz = 0;
		const img = Math.floor(Math.random() * a.AsteroidImages.length);
		s.root.sprite = a.AsteroidImages[img].sprite;
		this.asteroids.push({
			s,
			img,
			pos: [f.XSpan.max, rnd(f.YSpan)],
			to: [f.XSpan.min, rnd(f.YSpan)],
			speed: rnd(a.MoveSpeed),
			spin: rnd(a.RotateSpeed),
			rot: rnd(a.RotateSpeed), // Reset turns it by one spin's worth to start
			broken: false,
		});
	}

	grab() { return this.asteroids.filter((a) => !a.broken).map((a) => a.s.root).reverse(); }

	// A tap anywhere on the screen fires: the reticle and the guns' lines go there.
	press(x, y) {
		if (this.state !== "open" || !this.s.contains(this.bg, x, y + this.y)) return;
		this.sound(this.f.ShootSound);
		this.reticle.local = [1, 0, 0, 1, x, y];
		this.lines.pts[2] = x;
		this.lines.pts[3] = y;
	}

	// The asteroid's ButtonBehavior fires on OnUp; any others right under it
	// go too (two at once is possible).
	release(x, y, held) {
		const a = this.asteroids.find((o) => o.s.root === held && !o.broken);
		if (!a || this.state !== "open") return;
		const hx = x, hy = y + this.y;
		for (const o of [a, ...this.asteroids.filter((o) => o !== a && !o.broken && this.s.contains(o.s.root, hx, hy))]) this.breakApart(o);
	}

	breakApart(a) {
		this.sound(pick(this.f.ExplodeSounds), { pitch: 0.8 + Math.random() * 0.4 });
		if (this.complete) return;
		this.start(this.coBreak(a));
		const finished = this.nextStep();
		this.showScore();
		if (finished || !this.task) {
			this.start(this.coDestroyRest());
			this.closeSoon(CLOSE_AFTER);
		}
	}

	*coBreak(a) {
		a.broken = true;
		a.s.root.sprite = this.af.BrokenImages[a.img].sprite;
		a.s.enable(this.af.Explosion.node);
		yield BREAK_S;
		this.asteroids.splice(this.asteroids.indexOf(a), 1);
	}

	*coDestroyRest() {
		for (const a of [...this.asteroids]) {
			if (a.broken) continue;
			this.sound(pick(this.f.ExplodeSounds), { pitch: 0.8 + Math.random() * 0.4 });
			this.start(this.coBreak(a));
			yield LAST_GAP;
		}
	}

	update(dt) {
		// The screen glows a little brighter and dimmer.
		this.clock += dt;
		this.bg.color = [1, 1, 1, 0.8 + Math.sin(this.clock * 3) * 0.1];
		for (const a of [...this.asteroids]) {
			if (a.broken) continue;
			a.rot += a.spin * dt;
			const dx = a.to[0] - a.pos[0], dy = a.to[1] - a.pos[1], d2 = dx * dx + dy * dy;
			if (d2 <= GONE_D2) { this.asteroids.splice(this.asteroids.indexOf(a), 1); continue; }
			const k = (a.speed * dt) / Math.sqrt(d2);
			a.pos[0] += dx * k;
			a.pos[1] += dy * k;
		}
		if (this.complete || this.state === "closed") return;
		this.timer += dt;
		if (this.timer < this.wait) return;
		this.timer = 0;
		this.wait = rnd(this.f.TimeToSpawn);
		// Never more on screen than are left to destroy.
		if (this.asteroids.length < this.max - this.count) this.spawn();
	}

	draw() {
		super.draw();
		if (this.state === "closed" || !this.asteroids) return;
		const root = this.s.root, m = root.world, z = root.wz - 1;
		// Shown only on the screen (the asteroids' sprite mask: the green
		// square, its collider, not the corner marks round it).
		const b = this.bg.box, w = this.bg.world;
		const clip = [w[4] + w[0] * (b[0] - b[2] / 2), w[5] + w[3] * (b[1] - b[3] / 2), w[4] + w[0] * (b[0] + b[2] / 2), w[5] + w[3] * (b[1] + b[3] / 2)];
		for (const a of this.asteroids) {
			const r = (a.rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
			a.s.draw({ m: mul(m, [c, s, -s, c, a.pos[0], a.pos[1]]), z, clip });
		}
	}
}

const rnd = (r) => r.min + Math.random() * (r.max - r.min);
const pick = (list) => list?.[Math.floor(Math.random() * list.length)];

const mul = (p, q) => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

registerMinigame("WeaponsMinigame", WeaponsMinigame);
