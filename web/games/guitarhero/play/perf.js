// How hard YARG tries on this machine. A small device (a Chromebook) draws the game
// smaller, keeps less audio in memory, and lowers the picture further whenever the
// frame rate drops. The player can force either with the Songs window's Graphics button.

export const perfKey = "mcweb-guitarhero-perf"; // "low", "normal", or nothing for automatic

export function perfChoice() {
	try { return localStorage.getItem(perfKey) || "auto"; } catch { return "auto"; }
}

export function isLowEnd() {
	const choice = perfChoice();
	if (choice === "low") return true;
	if (choice === "normal") return false;
	return !!((navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4));
}

// Fractions of the screen's size the game draws at, best to worst.
const LEVELS = [1, 0.85, 0.7, 0.6];

export const startScale = (low) => (low ? 0.7 : Math.min(devicePixelRatio || 1, 1));

/**
 * Watches the frame rate and moves the drawing size a step down when it is low,
 * and back up when there is room. `instance` is the Unity instance.
 */
export function adapt(instance, low) {
	let level = Math.max(0, LEVELS.findIndex((s) => s <= startScale(low) + 0.001));
	const best = low ? 1 : 0; // (a small device never goes above 0.85)
	const apply = () => {
		instance.Module.devicePixelRatio = LEVELS[level];
		window.dispatchEvent(new Event("resize"));
		console.log("[guitarhero] drawing at", Math.round(LEVELS[level] * 100) + "%");
	};
	let frames = 0, since = performance.now(), calm = 0, hold = 0;
	const watch = (now) => {
		frames++;
		if (now - since >= 2000) {
			const fps = (frames * 1000) / (now - since);
			frames = 0;
			since = now;
			if (hold > 0) hold--;
			// (the first seconds are loading: nothing to judge yet)
			else if (!document.hidden && now > 20000) {
				if (fps < 32 && level < LEVELS.length - 1) { level++; apply(); hold = 2; calm = 0; }
				else if (fps > 56 && level > best) { if (++calm >= 4) { level--; apply(); hold = 3; calm = 0; } }
				else calm = 0;
			}
		}
		requestAnimationFrame(watch);
	};
	requestAnimationFrame(watch);
}
