// Measure Weather (WeatherMinigame, MIRA HQ Balcony): press BEGIN and the
// three bars on the left screen fill while "ETA: Ns" counts down; when they're
// full the task is done. The balloons bob on their strings all the while
// (BalloonBehaviour), the anemometer spins (its SpriteAnim).
// Guessed: the bars fill together and evenly over Duration (5 s; the wiki says
// "six seconds", which fits 5 s plus the close wait); BEGIN hides while it
// runs; the ETA rounds up; the balloons' Period is radians per second on a
// sine (Origin + sin(t*Period)*Magnitude); shutting it mid-way starts it over.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { eta: 164, complete: 165 };
// BalloonBehaviour per balloon (from the prefab): Origin, PeriodX/Y, MagnitudeX/Y.
const BALLOONS = {
	weatherBalloon: [1.39, 0.788, 1, 0.6, 0.25, 0.2],
	"weatherBalloon (1)": [-0.398, 1.915, 0.5, 0.3, 0.1, 0.1],
	"weatherBalloon (2)": [-2.158, 0.942, 0.75, 0.45, 0.175, 0.15],
};

class WeatherMinigame extends Minigame {
	begin() {
		this.bars = [this.f.destGauge1, this.f.destGauge2, this.f.destGauge3].map((r) => this.node(r).kids.find((k) => typeof k.mk === "string"));
		this.button = this.node(this.f.StartButton);
		this.eta = this.node(this.f.EtaText);
		this.balloons = Object.entries(BALLOONS).map(([path, b]) => [this.s.get(path), b]);
		this.duration = this.f.Duration || 5;
		this.running = false;
		this.timer = 0;
		for (const b of this.bars) this.gauge(b, 0);
	}

	grab() { return [this.button]; }

	// StartStopFill (the button's OnClick).
	press(x, y, held) {
		if (held !== this.button || this.running || this.state !== "open") return;
		this.running = true;
		this.timer = 0;
		this.button.on = false;
		this.eta.on = true;
		this.hum = this.sound(this.f.StartSound);
	}

	update(dt) {
		for (const [n, [ox, oy, px, py, mx, my]] of this.balloons) {
			const m = n.m;
			n.local = [m[0], m[1], m[2], m[3], ox + Math.sin(this.t * px) * mx, oy + Math.sin(this.t * py) * my];
		}
		if (!this.running) return;
		this.timer = Math.min(this.duration, this.timer + dt);
		const k = this.timer / this.duration;
		for (const b of this.bars) this.gauge(b, k);
		if (k < 1) { this.eta.text = this.str(S.eta, Math.ceil(this.duration - this.timer)); return; }
		this.running = false;
		this.eta.text = this.str(S.complete);
		this.nextStep();
		this.closeSoon();
	}

	onClose() { if (this.running) this.hum?.stop?.(); }
}

registerMinigame("WeatherMinigame", WeatherMinigame);
