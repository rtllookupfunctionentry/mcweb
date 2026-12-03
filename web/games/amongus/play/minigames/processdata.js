// Process Data (ProcessDataMinigame, MIRA HQ Office): press Upload, the left
// folder opens and a crewmate in your colour runs off carrying a file while
// the scenery (mountain, trees, road, flowers) scrolls past at depth-scaled
// speeds, the bar fills and file names type themselves out under it; the
// right folder comes into view, shuts, and the task is done.
// From the wiki: about 12 s in all (Duration 10 + the folders), and the file
// names seen in the real game (topic_type.ext, below).
// Guessed: ParallaxController.SetParallax moves each child by x*(1 - z*Scale)
// (Scale 0.3; z=0 moves 1:1, so the right folder at x=19 lands on 0 at the
// SceneRange end -19); the folder clips' timing around the run; a file name
// types at ~30 letters/s and holds 0.5 s before the next; the percent is
// linear; the Letter sits still on the runner (its SpriteAnimNodeSync not
// followed); the "Processing: " prefix stays while only the name types;
// shutting it mid-way starts it over.
import { Minigame, registerMinigame } from "../minigame.js";

const TOPICS = ["internet", "amongis", "cake", "danger", "dirt", "happy_birthday", "important", "lookatthis", "minerals", "mining", "pineapple", "rock", "wut"];
const TYPES = ["growth", "data", "report", "results", "investigation", "finances", "srsbiz"];
const EXTS = ["dat", "jpg", "space", "mira", "png", "doc", "dot", "file", "data", "tiff", "txt", "csv"];
const PARALLAX_SCALE = 0.3; // the prefab's ParallaxController.Scale
const TYPE_S = 1 / 30, HOLD_S = 0.5;
const pick = (a) => a[Math.floor(Math.random() * a.length)];

class ProcessDataMinigame extends Minigame {
	begin() {
		this.button = this.node(this.f.StartButton);
		this.status = this.node(this.f.Status);
		this.status.on = false;
		this.runner = this.node(this.f.Runner);
		this.runner.on = false;
		Object.assign(this.runner, this.playerColors());
		this.percent = this.node(this.f.PercentText);
		this.estimate = this.node(this.f.EstimatedText);
		this.mask = this.node(this.f.Gauge).kids.find((k) => typeof k.mk === "string");
		this.scenery = this.node(this.f.scenery).kids.filter((n) => n.s?.includes("ParallaxChild"));
		this.duration = this.f.Duration || 10;
		this.range = this.f.SceneRange || { min: 0, max: -19 };
		this.running = false;
		this.parallax(this.range.min);
		this.gauge(this.mask, 0);
	}

	// SetParallax: each child shifted by its depth.
	parallax(x) {
		for (const n of this.scenery) {
			const m = n.m;
			n.local = [m[0], m[1], m[2], m[3], m[4] + x * (1 - n.z * PARALLAX_SCALE), m[5]];
		}
	}

	grab() { return [this.button]; }

	press(x, y, held) {
		if (held !== this.button || this.running || this.state !== "open") return;
		this.running = true;
		this.button.on = false;
		this.start(this.run());
		this.start(this.doText());
	}

	*run() {
		// Transition: the left folder opens, then the runner sets off.
		this.s.play(this.f.LeftFolder.node, this.f.OpenFolderClip?.anim || "folderOpen");
		yield 0.5;
		this.status.on = true;
		this.runner.on = true;
		this.percent.text = "0%";
		for (let t = 0; t < this.duration; t += yield) {
			const k = t / this.duration;
			this.parallax(this.range.min + (this.range.max - this.range.min) * k);
			this.gauge(this.mask, k);
			this.percent.text = `${Math.floor(k * 100)}%`;
		}
		this.parallax(this.range.max);
		this.gauge(this.mask, 1);
		this.percent.text = "100%";
		this.runner.on = false;
		this.s.play(this.f.RightFolder.node, this.f.CloseFolderClip?.anim || "folderClose");
		this.running = false;
		yield 0.5;
		this.nextStep();
		this.closeSoon();
	}

	// DoText: a file name at a time, typed out letter by letter.
	*doText() {
		while (this.running) {
			const name = `${pick(TOPICS)}_${pick(TYPES)}.${pick(EXTS)}`;
			for (let i = 1; i <= name.length && this.running; i++) {
				this.estimate.text = `${this.str(366)}: ${name.slice(0, i)}`; // the prefab's "Processing: file.txt"
				yield TYPE_S;
			}
			yield HOLD_S;
		}
	}
}

registerMinigame("ProcessDataMinigame", ProcessDataMinigame);
