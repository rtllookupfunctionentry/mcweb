// Angry Birds Go!: keyboard steering. The game has two steering schemes, picked on the first race
// (CNotificationSelectControls: left button = Tilt, right button = Buttons; no steering until one is picked):
//   Tilt    - CPlayer::ProcessInput reads the accelerometer: steer = asin(y / max(|a|, 1 g)) / Motion_Steer_Max_Angle,
//             shaped by Motion_Steer_Exponent, clamped to +-1 (+ = right). Only y and |a| count; with
//             getRotationIndex 1 the game takes the sensor's x/y as they are (its rotation table is the identity).
//   Buttons - touches on the left / right half of the screen, plus the gamepad's DPAD_LEFT / DPAD_RIGHT
//             (XGSAndroidGamePadInput takes key events only from AINPUT_SOURCE_GAMEPAD / JOYSTICK).
// So the arrow keys (and A / D) do both: a smoothed tilt that game.tilt() returns (the accelerometer
// stand-in reads it at each sensor event), and DPAD key events from a gamepad source. Whichever scheme
// the player picked uses its own one. Touches stay with the page (main.js).
const G = 9.81;
const DPAD_LEFT = 21, DPAD_RIGHT = 22;
export const AINPUT_SOURCE_GAMEPAD = 0x401;
const SIDE = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };

// opts: target (gets the key events: the frame's window), maxDeg (full lock; saturates the game's own
// max angle), inDegPerSec (steering in), outDegPerSec (back to centre / reversing), pad (DPAD key events
// for the Buttons scheme; needs go.js's key() to take a source), now (clock, ms).
export function installGoInput(game, opts = {}) {
	const target = opts.target || globalThis;
	const maxDeg = opts.maxDeg ?? 35;
	const inRate = opts.inDegPerSec ?? 200;
	const outRate = opts.outDegPerSec ?? 320;
	const pad = opts.pad !== false;
	const now = opts.now || (() => (globalThis.performance ? performance.now() : Date.now()));

	const held = [];          // key codes held, newest last: the newest one steers
	const padDown = new Set();
	let angle = 0, last = null;
	const value = [0, 0, G];

	const dir = () => (held.length ? SIDE[held[held.length - 1]] : 0);
	const padKey = (code, down) => {
		if (!pad || down === padDown.has(code)) return;
		if (down) padDown.add(code); else padDown.delete(code);
		game.key(code, down ? 1 : 0, 0, AINPUT_SOURCE_GAMEPAD);
	};
	const syncPad = () => { const d = dir(); padKey(DPAD_LEFT, d < 0); padKey(DPAD_RIGHT, d > 0); };

	// the accelerometer reading: ramps toward the held direction, faster back to the centre
	const tilt = () => {
		const t = now();
		const dt = last === null ? 0 : Math.min(0.1, Math.max(0, (t - last) / 1000));
		last = t;
		const goal = dir() * maxDeg;
		if (goal !== angle) {
			const back = goal === 0 || goal * angle < 0;
			const d = (back ? outRate : inRate) * dt;
			angle = goal > angle ? Math.min(goal, angle + d) : Math.max(goal, angle - d);
		}
		const r = angle * Math.PI / 180;
		value[0] = 0; value[1] = G * Math.sin(r); value[2] = G * Math.cos(r);
		return value;
	};

	const keydown = (e) => {
		if (!SIDE[e.code] || game.textInput || e.ctrlKey || e.metaKey || e.altKey) return;
		e.preventDefault();
		if (e.repeat && held.includes(e.code)) return;
		const i = held.indexOf(e.code); if (i >= 0) held.splice(i, 1);
		held.push(e.code);
		syncPad();
	};
	const keyup = (e) => {
		const i = held.indexOf(e.code); if (i < 0) return;
		held.splice(i, 1);
		syncPad();
	};
	const release = () => { held.length = 0; syncPad(); };
	const onVisibility = () => { if (globalThis.document?.hidden) release(); };

	const prevTilt = game.tilt;
	game.tilt = tilt;
	target.addEventListener('keydown', keydown);
	target.addEventListener('keyup', keyup);
	target.addEventListener('blur', release);
	globalThis.document?.addEventListener?.('visibilitychange', onVisibility);

	return {
		get angle() { return angle; },
		release,
		detach() {
			release();
			target.removeEventListener('keydown', keydown);
			target.removeEventListener('keyup', keyup);
			target.removeEventListener('blur', release);
			globalThis.document?.removeEventListener?.('visibilitychange', onVisibility);
			if (game.tilt === tilt) game.tilt = prevTilt;
		},
	};
}
