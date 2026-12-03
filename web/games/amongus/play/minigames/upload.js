// Download / Upload Data (UploadDataGame): press the button and a little
// crewmate in your colour runs files from one folder to the other while the
// bar fills and the "estimated time" jumps about; at 100% it's complete.
// First step: from the room to "My tablet"; second (in Admin): from the
// tablet to "Headquarters".
import { Minigame, registerMinigame } from "../minigame.js";
import { roomName } from "../tasks.js";

const S = { tablet: 307, download: 308, complete: 309, estS: 310, estM: 311, estH: 312, estD: 313, upload: 314, hq: 315 };
const WEEK = 604800; // the longest estimate, seconds
const RUN_S = 1.125; // one run across
const RUN_TO = 1.2; // where a run ends (the right folder)

class UploadDataGame extends Minigame {
	begin() {
		const up = (this.task?.step ?? 0) > 0;
		this.uploading = up;
		this.button = this.node(this.f.Button);
		this.node(this.f.translator).text = this.str(up ? S.upload : S.download);
		this.node(this.f.SourceText).text = up ? this.str(S.tablet) : this.str(roomName(this.task?.def.room ?? 0));
		this.node(this.f.TargetText).text = this.str(up ? S.hq : S.tablet);
		this.tower = this.node(this.f.Tower);
		this.tower.on = up;
		this.status = this.node(this.f.Status);
		this.status.on = false;
		this.runner = this.node(this.f.Runner);
		this.runner.on = false;
		Object.assign(this.runner, this.playerColors());
		this.mask = this.node(this.f.Gauge).kids.find((k) => typeof k.mk === "string");
		this.percent = this.node(this.f.PercentText);
		this.estimate = this.node(this.f.EstimatedText);
		this.count = 0;
		this.running = false;
		this.gauge(this.mask, 0);
	}

	grab() { return [this.button]; }

	press(x, y, held) {
		if (held !== this.button || this.running || this.state !== "open") return;
		this.button.on = false;
		this.status.on = true;
		this.s.play(this.f.LeftFolder.node, this.f.FolderOpen?.anim || "FolderOpen");
		this.running = true;
		this.runner.on = true;
		this.runT = 0;
		this.tick = 0;
		this.text();
	}

	// The next jump of the count and a new made-up estimate.
	text() {
		const left = WEEK / 6 + Math.floor(Math.random() * (WEEK - WEEK / 6));
		const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
		this.estimate.text = d ? this.str(S.estD, d, h, m, s) : h ? this.str(S.estH, h, m, s) : m ? this.str(S.estM, m, s) : this.str(S.estS, s);
		this.percent.text = `${this.count}%`;
		this.gauge(this.mask, this.count / 100);
	}

	update(dt) {
		const t = this.tower;
		if (t?.on) {
			// The tower's waves pulse out.
			const k = (this.t * 1.5) % 1;
			this.s.show("RightFront/Tower/Circle/Middle", k > 0.33).show("RightFront/Tower/Circle/Middle (1)", k > 0.33);
			this.s.show("RightFront/Tower/Circle/OuterMost", k > 0.66).show("RightFront/Tower/Circle/OuterMost (1)", k > 0.66);
		}
		if (!this.running) return;
		// The runner, over and over from the left folder to the right.
		this.runT = (this.runT + dt) % RUN_S;
		const r = this.runner, x = r.m[4] + (RUN_TO - r.m[4]) * (this.runT / RUN_S);
		r.local = [r.m[0], r.m[1], r.m[2], r.m[3], x, r.m[5]];
		this.tick -= dt;
		if (this.tick > 0) return;
		this.tick = 0.003 + Math.random() * 0.297;
		this.count = Math.min(100, this.count + 1 + Math.floor(Math.random() * 3));
		this.text();
		if (this.count >= 100) {
			this.running = false;
			this.runner.on = false;
			this.estimate.text = this.str(S.complete);
			this.s.play(this.f.LeftFolder.node, this.f.FolderClose?.anim || "FolderClose");
			this.nextStep();
			this.closeSoon();
		}
	}
}

registerMinigame("UploadDataGame", UploadDataGame);
