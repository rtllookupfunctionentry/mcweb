// Scan Boarding Pass (BoardPassGame): press the little tab on the left and
// your pass slides out (your name, a photo of a crewmate in your colour);
// press the big arrow on it to flip it over, then drag it onto the scanner
// and hold it there while it reads: the scanner goes green.
import { Minigame, registerMinigame } from "../minigame.js";

const OUT_X = -1.9; // where the pass stops once pulled (guess, by the art)
const PULL_S = 0.35, FLIP_S = 0.25; // guesses
const BLINKS = 3, BLINK_S = 0.2; // the scanner's reading flashes (guess)

class BoardPassGame extends Minigame {
	begin() {
		const f = this.f;
		this.pass = this.node(f.pass);
		this.pull = this.node(f.pullButton);
		this.flip = this.node(f.flipButton);
		this.scanner = this.node(f.Scanner);
		this.sensor = this.node(f.Sensor);
		this.qr = this.node(f.renderer); // the front's QR code: made at run time, not drawn yet
		this.front = [this.node(f.ImageBg), this.node(f.NameText), this.flip, this.qr];
		this.node(f.NameText).text = this.app.me?.name || "Player";
		const photo = this.node(f.Image);
		photo.sprite = f.Photos?.[Math.floor(Math.random() * f.Photos.length)]?.sprite ?? photo.sr.s;
		Object.assign(photo, this.playerColors()); // the crewmate in the photo wears your colour
		this.at = [this.pass.m[4], this.pass.m[5]];
		this.sx = 1;
		this.placePass();
		this.stage = "pocket"; // pocket, pulling, front, flipping, back, scanning, done
		this.scanner.sprite = f.ScannerWaiting?.sprite;
	}

	placePass() { const m = this.pass.m; this.pass.local = [m[0] * this.sx, m[1], m[2] * this.sx, m[3], this.at[0], this.at[1]]; }

	grab() {
		if (this.stage === "pocket") return [this.pull];
		if (this.stage === "front") return [this.flip];
		if (this.stage === "back") return [this.pass];
		return [];
	}

	press(x, y, held) {
		if (this.state !== "open" || !held) return;
		if (held === this.pull && this.stage === "pocket") this.start(this.pullPass());
		else if (held === this.flip && this.stage === "front") this.start(this.flipPass());
		else if (held === this.pass && this.stage === "back") this.off = [this.at[0] - x, this.at[1] - y];
	}

	drag(x, y, held) {
		if (held !== this.pass || this.stage !== "back") return;
		this.at = [clamp(x + this.off[0], -2.3, 2.3), clamp(y + this.off[1], -1.2, 1.2)];
		this.placePass();
		if (this.overSensor()) this.start(this.scan());
	}

	overSensor() {
		const p = this.pass.box, s = this.sensor.box, m = this.sensor.m;
		return Math.abs(this.at[0] + p[0] - (m[4] + s[0])) < (p[2] + s[2]) / 2 && Math.abs(this.at[1] + p[1] - (m[5] + s[1])) < (p[3] + s[3]) / 2;
	}

	// CoPullPass: out of its pocket.
	*pullPass() {
		this.stage = "pulling";
		this.sound(this.f.slideinSound);
		this.pull.on = false;
		const x0 = this.at[0];
		for (let t = 0; t < PULL_S; t += yield) { this.at[0] = ease(x0, OUT_X, t / PULL_S); this.placePass(); }
		this.at[0] = OUT_X;
		this.placePass();
		this.stage = "front";
	}

	// CoFlipPass: squeezed edge-on, then opened out showing its back.
	*flipPass() {
		this.stage = "flipping";
		this.sound(this.f.flipSound);
		for (let t = 0; t < FLIP_S / 2; t += yield) { this.sx = 1 - t / (FLIP_S / 2); this.placePass(); }
		this.pass.sprite = this.f.passBack?.sprite;
		for (const n of this.front) n.on = false;
		for (let t = 0; t < FLIP_S / 2; t += yield) { this.sx = t / (FLIP_S / 2); this.placePass(); }
		this.sx = 1;
		this.placePass();
		this.stage = "back";
	}

	// Held on the scanner: it reads (flashing, a boop each time), then goes
	// green. Moved off part way: back to waiting.
	*scan() {
		this.stage = "scanning";
		this.sound(this.f.scanStartSound);
		for (let i = 0; i < BLINKS; i++) {
			this.scanner.sprite = this.f.ScannerScanning?.sprite;
			yield BLINK_S;
			if (!this.overSensor()) return this.unscan();
			this.scanner.sprite = this.f.ScannerWaiting?.sprite;
			this.sound(this.f.scanSound);
			yield BLINK_S;
			if (!this.overSensor()) return this.unscan();
		}
		this.stage = "done";
		this.held = null;
		this.scanner.sprite = this.f.ScannerAccept?.sprite;
		this.nextStep();
		this.closeSoon();
	}

	unscan() {
		this.stage = "back";
		this.scanner.sprite = this.f.ScannerWaiting?.sprite;
	}

	// Dragging goes on while it reads.
	update() {
		if (this.stage === "scanning" && this.held === this.pass && this.pointer) {
			this.at = [clamp(this.pointer[0] + this.off[0], -2.3, 2.3), clamp(this.pointer[1] + this.off[1], -1.2, 1.2)];
			this.placePass();
		}
	}
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (a, b, t) => { t = Math.min(1, Math.max(0, t)); t = 1 - (1 - t) * (1 - t); return a + (b - a) * t; };

registerMinigame("BoardPassGame", BoardPassGame);
