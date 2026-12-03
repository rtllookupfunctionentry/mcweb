// Inspect Sample (SampleMinigame): press start and the dropper adds reagent
// to the five tubes, then the tray sinks for a minute (the timer runs on
// with the panel shut: "go grab a coffee"). Come back, and one tube has gone
// red: press its button. The wrong one means starting again.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { pressToStart: 207, addingReagent: 208, selectAnomaly: 209, thankYou: 210, eta: 361, badResult: 364 };
const WAITING = [317, 316, 318, 319]; // take a break, grab a coffee, don't need to wait, do something else
const PANEL_S = 0.75; // the tray rising or sinking
const DROPPER_S = 0.3; // the dropper moving to the next tube
const BLUE = [0, 0, 1, 1], RED = [1, 0, 0, 1], GREEN = [0, 1, 0, 1], WHITE = [1, 1, 1, 1], GRAY = [0.5, 0.5, 0.5, 1];

class SampleMinigame extends Minigame {
	begin() {
		this.upper = this.node(this.f.UpperText);
		this.lower = this.node(this.f.LowerText);
		this.panel = this.node(this.f.CenterPanel);
		this.dropper = this.node(this.f.Dropper);
		this.tubes = this.nodes(this.f.Tubes);
		this.buttons = this.nodes(this.f.Buttons).filter((n) => n?.n.startsWith("medBay_sampleButton"));
		this.confirm = this.node(this.f.LowerButtons[0]);
		this.platform = this.f.platformY;
		// What it's at, kept with the task between visits (the game's Data bytes).
		this.d = this.task ? (this.task.data ||= { state: "new", anomaly: 0 }) : { state: "new", anomaly: 0 };
		const st = this.d.state;
		if (st === "new") this.start(this.panelUp(true));
		else if (st === "processing" && this.task?.timer > 0) {
			this.setPanel(this.platform.min);
			this.lower.text = this.str(WAITING[Math.floor(Math.random() * WAITING.length)]);
		} else if (st === "processing" || st === "selection" || st === "rising") this.toSelection(st === "processing");
		else this.awaitStart(); // ready to start (or shut while the reagent went in)
	}

	setPanel(y) { const p = this.panel; p.local = [p.m[0], p.m[1], p.m[2], p.m[3], p.m[4], y]; }

	awaitStart() {
		this.d.state = "ready";
		this.setPanel(this.platform.max);
		for (const t of this.tubes) t.color = WHITE;
		for (const b of this.buttons) b.color = WHITE;
		this.confirm.color = GREEN;
		this.upper.text = ""; // (older builds left the prefab's "ETA {0}" showing here)
		this.lower.text = this.str(S.pressToStart) + "  -->";
	}

	*panelUp(first) {
		this.sound(this.f.PanelMoveSound);
		for (let t = 0; t < PANEL_S; t += yield) this.setPanel(lerp(this.platform.min, this.platform.max, t / PANEL_S));
		this.setPanel(this.platform.max);
		if (first) this.awaitStart();
		else {
			this.d.state = "selection";
			this.lower.text = this.str(S.selectAnomaly);
		}
	}

	*panelDown() {
		this.sound(this.f.PanelMoveSound);
		for (let t = 0; t < PANEL_S; t += yield) this.setPanel(lerp(this.platform.max, this.platform.min, t / PANEL_S));
		this.setPanel(this.platform.min);
	}

	// The minute is up: one tube has gone wrong.
	toSelection(rising) {
		this.d.state = rising ? "rising" : "selection";
		if (rising) this.d.anomaly = Math.floor(Math.random() * this.tubes.length);
		this.tubes.forEach((t, i) => { t.color = i === this.d.anomaly ? RED : BLUE; });
		for (const b of this.buttons) b.color = GREEN;
		this.confirm.color = GRAY;
		this.upper.text = "";
		if (rising) this.start(this.panelUp(false));
		else {
			this.setPanel(this.platform.max);
			this.lower.text = this.str(S.selectAnomaly);
		}
	}

	*addReagent() {
		this.d.state = "dropping";
		this.confirm.color = GRAY;
		this.lower.text = this.str(S.addingReagent);
		const dx = this.f.dropperX, d = this.dropper;
		let x = d.local?.[4] ?? d.m[4];
		for (let i = 0; i < this.tubes.length; i++) {
			const to = lerp(dx.min, dx.max, i / (this.tubes.length - 1)), from = x;
			for (let t = 0; t < DROPPER_S; t += yield) { x = lerp(from, to, t / DROPPER_S); d.local = [d.m[0], d.m[1], d.m[2], d.m[3], x, d.m[5]]; }
			x = to;
			d.local = [d.m[0], d.m[1], d.m[2], d.m[3], x, d.m[5]];
			this.tubes[i].color = BLUE;
			this.sound(this.f.DropSounds?.[Math.floor(Math.random() * this.f.DropSounds.length)]);
			yield 0.1;
		}
		this.lower.text = this.str(WAITING[Math.floor(Math.random() * WAITING.length)]);
		yield* this.panelDown();
		if (this.task) this.task.timer = this.f.TimePerStep || 60;
		this.d.state = "processing";
	}

	grab() { return [...this.buttons, this.confirm]; }

	// ButtonBehavior OnUp: the buttons count when let go.
	release(x, y, held) {
		if (this.state !== "open" || !held) return;
		if (held === this.confirm) {
			if (this.d.state !== "ready") return this.sound(this.f.FailSound);
			this.sound(this.f.ButtonSound);
			this.start(this.addReagent());
			return;
		}
		const i = this.buttons.indexOf(held);
		if (i < 0) return;
		if (this.d.state !== "selection") return this.sound(this.f.FailSound);
		this.sound(this.f.ButtonSound);
		if (i === this.d.anomaly) {
			this.d.state = "done";
			this.lower.text = this.str(S.thankYou);
			this.nextStep();
			this.closeSoon();
		} else {
			// Wrong: start over.
			this.sound(this.f.FailSound);
			if (this.task) this.task.timer = null;
			this.awaitStart();
			this.lower.text = this.str(S.badResult);
		}
	}

	update() {
		if (this.d.state !== "processing") return;
		const left = this.task?.timer ?? 0;
		if (left > 0) this.upper.text = this.str(S.eta, String(+left.toPrecision(7)));
		else this.toSelection(true);
	}

	// Shut while the reagent was going in: it'll need starting again.
	onClose() { if (this.d.state === "dropping") this.d.state = "ready"; }
}

const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));

registerMinigame("SampleMinigame", SampleMinigame);
