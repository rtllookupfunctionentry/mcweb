// Record Temperature (TempMinigame; Laboratory = RecordAirTemperature, cold;
// Outside = RecordLavaTemperature, hot): the LOG number on the left starts in
// LogRange, the READING on the right in ReadingRange; press or hold the up /
// down buttons until LOG matches READING.
// Guessed: holding repeats after 0.4 s, then faster down to the script's
// CHANGE_NUMBER_UPDATE_THRESHOLD_MIN (0.05 s).
import { Minigame, registerMinigame } from "../minigame.js";

const FIRST_REPEAT = 0.4, REPEAT = 0.15, MIN_REPEAT = 0.05, SPEED_UP = 0.85;
const int = (r, d) => { const a = Math.ceil(r?.min ?? d[0]), b = Math.floor(r?.max ?? d[1]); return a + Math.floor(Math.random() * (b - a + 1)); };

class TempMinigame extends Minigame {
	begin() {
		this.logText = this.node(this.f.LogText);
		this.readText = this.node(this.f.ReadingText);
		this.btnUp = this.s.nodes.find((n) => n.n === "panel_temp_buttonDown"); // the top one (unflipped: arrow up)
		this.btnDn = this.s.nodes.find((n) => n.n === "panel_temp_button"); // the bottom one (flipped)
		this.reading = int(this.f.ReadingRange, [-40, -10]);
		do this.log = int(this.f.LogRange, [0, 20]); while (this.log === this.reading);
		this.dir = 0;
		this.show();
	}

	show() {
		if (this.logText) this.logText.text = String(this.log);
		if (this.readText) this.readText.text = String(this.reading);
	}

	grab() { return [this.btnUp, this.btnDn]; }

	press(x, y, held) {
		if (this.state !== "open" || this.finished) return;
		const dir = held === this.btnUp ? 1 : held === this.btnDn ? -1 : 0;
		if (!dir) return;
		this.dir = dir;
		this.wait = FIRST_REPEAT;
		this.every = REPEAT;
		this.change(dir);
	}

	release() { this.dir = 0; }

	change(dir) {
		this.log += dir;
		this.sound(this.f.ButtonSound);
		this.show();
		if (this.log === this.reading) {
			this.finished = true;
			this.dir = 0;
			this.nextStep();
			this.closeSoon();
		}
	}

	update(dt) {
		if (!this.dir || this.finished) return;
		this.wait -= dt;
		if (this.wait > 0) return;
		this.change(this.dir);
		this.every = Math.max(MIN_REPEAT, this.every * SPEED_UP);
		this.wait += this.every;
	}
}

registerMinigame("TempMinigame", TempMinigame);
