// Water Plants (WaterPlantsGame, MIRA HQ): two steps on one prefab.
// Step 1 (Storage, Stage1Content): the watering can sits in one of the
// shelf spots (Locations, some behind the boxes); click it, "Watering Can
// Get!" floats up and the step is done.
// Step 2 (Greenhouse, Stage2Content): four dull, washed-out plants; click
// each to water it and it grows taller and takes its colour back (the
// DesatMat, _Desat 0.8 -> 0). All four: done. Watered ones stay watered
// between visits (the game's Watered(x) bits; here task.data).
// The SelectorObject (hand, can, water particles) is controller-only
// (JoystickOnlyObject) and stays hidden, as with a mouse.
// Guessed: the can's spot is picked each time the panel opens; the float
// text's rise (0.6 units over 1 s, fading) and the close after it; the
// grow (1 s, height x1.15 with a little overshoot; sounds: water at the
// click, a grow sound at once, a finish sound at the end). Dry plants are
// washed out (`desat`, the drawer's mode 9), easing back as they're watered.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { canGet: 170 };
const DESAT = 0.8; // DesatMat's _Desat
const GROW_S = 1, TALLER = 1.15;
const FLOAT_S = 1, FLOAT_UP = 0.6;
const pick = (a) => a[Math.floor(Math.random() * a.length)];

class WaterPlantsGame extends Minigame {
	begin() {
		const second = (this.task?.step ?? 0) > 0;
		this.node(this.f.stage1).on = !second;
		this.node(this.f.stage2).on = second;
		this.node(this.f.selectorObject).on = false;
		this.can = this.node(this.f.WaterCan);
		this.floatText = this.node(this.f.FloatText);
		this.plants = this.nodes(this.f.Plants);
		this.second = second;
		this.d = this.task ? (this.task.data ||= { watered: 0 }) : { watered: 0 };
		this.busy4 = new Set(); // plants growing now
		if (!second) {
			const spot = pick(this.nodes(this.f.Locations)), m = this.can.m;
			this.can.local = [m[0], m[1], m[2], m[3], spot.m[4], spot.m[5]];
			this.can.dz = spot.z;
			this.floatText.on = false;
		} else this.plants.forEach((p, i) => this.look(p, this.watered(i) ? 1 : 0));
	}

	watered(i) { return !!(this.d.watered & (1 << i)); }

	// A plant k of the way grown (0 dry, 1 watered).
	look(p, k) {
		const m = p.m, sy = 1 + (TALLER - 1) * k;
		p.local = [m[0], m[1], m[2] * sy, m[3] * sy, m[4], m[5]];
		p.desat = DESAT * (1 - Math.min(1, k));
	}

	grab() { return this.second ? this.plants : [this.can]; }

	press(x, y, held) {
		if (this.state !== "open" || !held) return;
		if (!this.second) {
			if (held !== this.can || this.got) return;
			this.got = true;
			this.start(this.pickCan());
			return;
		}
		const i = this.plants.indexOf(held);
		if (i < 0 || this.watered(i) || this.busy4.has(i)) return;
		this.start(this.grow(i));
	}

	*pickCan() {
		this.sound(this.f.CanGrabSound);
		this.can.on = false;
		const t = this.floatText, x = this.can.local[4], y0 = this.can.local[5];
		t.on = true;
		t.text = this.str(S.canGet);
		for (let k = 0; k < FLOAT_S; k += yield) {
			const f = k / FLOAT_S;
			t.local = [t.m[0], t.m[1], t.m[2], t.m[3], x, y0 + FLOAT_UP * f];
			t.color = [1, 1, 1, f < 0.6 ? 1 : 1 - (f - 0.6) / 0.4];
		}
		t.on = false;
		this.nextStep();
		this.closeSoon(0.25);
	}

	*grow(i) {
		this.busy4.add(i);
		const p = this.plants[i];
		this.sound(this.f.WaterPlantSound);
		this.sound(pick(this.f.PlantGrowSounds || []));
		for (let t = 0; t < GROW_S; t += yield) {
			const f = t / GROW_S, k = f + Math.sin(f * Math.PI) * 0.25; // a little overshoot
			this.look(p, k);
		}
		this.look(p, 1);
		this.sound(pick(this.f.PlantFinishedSounds || []));
		this.d.watered |= 1 << i;
		this.busy4.delete(i);
		if (this.plants.every((_, j) => this.watered(j))) {
			this.nextStep();
			this.closeSoon();
		}
	}
}

registerMinigame("WaterPlantsGame", WaterPlantsGame);
