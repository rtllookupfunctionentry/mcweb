// Submit Scan (MedScanMinigame): stand on the scanner for ten seconds while
// the bar fills and your details type out: ID, height, weight, colour,
// blood type.
// To come with the visual tasks: queueing behind someone already on the
// scanner ("Waiting for {0}"), walking onto the pad, the scan seen on the ship.
import { Minigame, registerMinigame } from "../minigame.js";
import { COLOR_NAME_IDS } from "../players.js";

const S = { requested: 237, waiting: 238, complete: 239, completeIn: 240, id: 356, c: 357, ht: 358, bt: 359, wt: 360 };
const BLOOD = ["O-", "A-", "B-", "AB-", "O+", "A+", "B+", "AB+"];
const CLOSE_AFTER = 2;

class MedScanMinigame extends Minigame {
	begin() {
		this.status = this.node(this.f.text);
		this.stats = this.node(this.f.charStats);
		this.mask = this.node(this.f.gauge).kids.find((k) => typeof k.mk === "string");
		this.gauge(this.mask, 0);
		this.duration = this.f.ScanDuration || 10;
		this.timer = 0;
		const me = this.app.me || {}, pid = Number(me.id) || 0;
		const color = this.str(COLOR_NAME_IDS[me.color ?? 0] ?? COLOR_NAME_IDS[0]);
		const lines = [
			[this.str(S.id), color.slice(0, 3).toUpperCase() + "P" + pid, "     ", this.str(S.ht), "3' 6\"", "     ", this.str(S.wt), "92lb"],
			[this.str(S.c), color.padEnd(17), this.str(S.bt), BLOOD[(pid * 3) % BLOOD.length]],
		];
		this.full = lines.map((l) => l.join(" ")).join("\n");
		this.stats.text = "";
		this.status.text = this.str(S.requested);
		this.done = !!this.task?.done;
	}

	update(dt) {
		if (this.done || this.state !== "open") return;
		if (this.timer === 0) this.sound(this.f.ScanSound);
		this.timer += dt;
		this.gauge(this.mask, this.timer / this.duration);
		// The details type out a little ahead of the bar.
		const n = Math.floor(Math.min(1, (this.timer / this.duration) * 1.25) * this.full.length);
		if (n > this.stats.text.length) {
			this.stats.text = this.full.slice(0, n);
			if (this.full[n - 1] !== " ") this.sound(this.f.TextSound, { volume: 0.7, pitch: 0.3 });
		}
		if (this.timer >= this.duration) {
			this.done = true;
			this.status.text = this.str(S.complete);
			this.nextStep();
			this.closeSoon(CLOSE_AFTER);
			return;
		}
		this.status.text = this.str(S.completeIn, Math.floor(this.duration - this.timer));
	}
}

registerMinigame("MedScanMinigame", MedScanMinigame);
