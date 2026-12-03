// Touchpad mode for the game pages (Minecraft's launcher has its own, in dev.js and
// webgpu-host.js): the R key is the right mouse button, for Chromebooks and laptops
// without a mouse. One setting per browser (localStorage mcweb.touchpadMode), shared
// with Minecraft's.
//
// On a game page, this wires the "Touchpad mode" box (#touchpad-mode). In a game
// frame, touchpadR() turns R into right-clicks on the game's canvas.
const KEY = "mcweb.touchpadMode";
// (no choice made yet: on for a Chromebook, as the box below starts)
const isOn = () => { try { const v = localStorage.getItem(KEY); return v === null ? isChromebook() : v === "1"; } catch { return false; } };

/**
 * A Chromebook: "CrOS" in the user agent, or ChromeOS in its client hints (school
 * Chromebooks often have the user agent text changed by an extension or policy; the
 * hints stay). Same test in dev.js and games/horizon/horizon.js.
 */
export const isChromebook = () => /\bCrOS\b/.test(navigator.userAgent || "")
	|| /chrome ?os/i.test(navigator.userAgentData?.platform || "");

const box = document.getElementById("touchpad-mode");
if (box) {
	let saved = null;
	try { saved = localStorage.getItem(KEY); } catch {}
	// (a Chromebook with no choice made yet starts with it on; ticking it either way is remembered)
	const auto = saved === null && isChromebook();
	box.checked = saved === "1" || auto;
	if (auto) try { localStorage.setItem(KEY, "1"); } catch {}
	const hint = document.getElementById("touchpad-hint");
	if (hint && auto) { hint.textContent = "Turned on because this is a Chromebook. Turn it off if you play with a mouse."; hint.hidden = false; }
	box.addEventListener("change", () => {
		if (hint) hint.hidden = true;
		try { localStorage.setItem(KEY, box.checked ? "1" : "0"); } catch {}
	});
}

/**
 * While touchpad mode is on, R presses and holds the right mouse button where the
 * pointer is: tap it to right-click, hold it to hold the button. Load this before the
 * game: its key listener has to run before the game's.
 * @param {object} options
 * @param {() => HTMLElement} options.canvas the element the game reads the mouse from
 * @param {"pointer"|"mouse"} options.events the events the game reads (SDL: pointer, Unity: mouse)
 * @param {() => boolean} [options.typing] true while the game has a text box in use (R types then)
 */
export function touchpadR({ canvas, events, typing = () => false }) {
	let x = 0, y = 0, buttons = 0, held = false;
	// Where the pointer is, and which real buttons are down.
	for (const type of ["pointermove", "pointerdown", "pointerup"]) {
		addEventListener(type, (event) => {
			if (!event.isTrusted) return;
			x = event.clientX;
			y = event.clientY;
			buttons = event.buttons & ~2;
		}, { capture: true, passive: true });
	}
	const send = (down) => {
		held = down;
		const target = canvas();
		if (!target) return;
		const init = {
			bubbles: true, cancelable: true, composed: true, view: self,
			clientX: x, clientY: y, screenX: x, screenY: y,
			button: 2, buttons: down ? buttons | 2 : buttons,
		};
		if (events === "pointer") {
			target.dispatchEvent(new PointerEvent(down ? "pointerdown" : "pointerup", { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }));
		} else {
			target.dispatchEvent(new MouseEvent(down ? "mousedown" : "mouseup", init));
		}
	};
	const ours = (event) => event.code === "KeyR" && !event.ctrlKey && !event.altKey && !event.metaKey
		&& !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target?.isContentEditable);
	addEventListener("keydown", (event) => {
		if (!ours(event) || (!held && (!isOn() || typing()))) return;
		event.stopImmediatePropagation();
		event.preventDefault();
		if (!held && !event.repeat) send(true);
	}, { capture: true });
	addEventListener("keypress", (event) => {
		if (held && event.code === "KeyR") { event.stopImmediatePropagation(); event.preventDefault(); }
	}, { capture: true });
	addEventListener("keyup", (event) => {
		if (!held || event.code !== "KeyR") return;
		event.stopImmediatePropagation();
		event.preventDefault();
		send(false);
	}, { capture: true });
	// A key let go while the game wasn't focused never comes back up.
	addEventListener("blur", () => { if (held) send(false); });
}
