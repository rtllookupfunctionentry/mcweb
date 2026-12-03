// Keyboard (WASD / arrows) and mouse movement for the Among Us rebuild. As
// in the game on PC: hold the left mouse button and the player walks toward
// the pointer.

const KEYS = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };

export class Input {
	constructor(el) {
		this.el = el;
		this.down = new Set();
		this.mouse = null; // pointer position in canvas pixels while held
		this.onPress = null; // (x, y) canvas pixels -> true if the HUD took the click
		this.onKey = null; // (code) -> true if the game used the key
		addEventListener("keydown", (e) => {
			if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return; // typing a name or code
			if (KEYS[e.code]) { this.down.add(e.code); e.preventDefault(); }
			else if (!e.repeat && this.onKey?.(e.code)) e.preventDefault();
		});
		addEventListener("keyup", (e) => this.down.delete(e.code));
		addEventListener("blur", () => { this.down.clear(); this.mouse = null; });
		el.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			if (this.onPress?.(e.offsetX, e.offsetY)) { el.setPointerCapture(e.pointerId); return; } // a button on the HUD, not a walk
			el.setPointerCapture(e.pointerId);
			this.mouse = [e.offsetX, e.offsetY];
		});
		this.onMove = null; // (x, y) canvas pixels, held or not (for hover looks)
		el.addEventListener("pointermove", (e) => {
			this.onMove?.(e.offsetX, e.offsetY);
			if (this.mouse) this.mouse = [e.offsetX, e.offsetY];
		});
		this.onRelease = null; // the button let go (ends a drag or a held button)
		const up = () => { this.mouse = null; this.onRelease?.(); };
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", up);
		this.onWheel = null; // (x, y, dy) canvas pixels -> true if it scrolled something
		el.addEventListener("wheel", (e) => { if (this.onWheel?.(e.offsetX, e.offsetY, e.deltaY)) e.preventDefault(); }, { passive: false });
	}

	// Unit direction to walk this step. (ox, oy): the player's offset from the
	// camera centre in world units, so the mouse aims from the player.
	direction(ox, oy, view) {
		let x = 0, y = 0;
		for (const k of this.down) { x += KEYS[k][0]; y += KEYS[k][1]; }
		if (!x && !y && this.mouse) {
			const r = this.el.getBoundingClientRect();
			const wx = ((this.mouse[0] / r.width) * 2 - 1) * view.halfW - ox;
			const wy = (1 - (this.mouse[1] / r.height) * 2) * view.halfH - oy;
			if (Math.hypot(wx, wy) > 0.15) { x = wx; y = wy; }
		}
		const l = Math.hypot(x, y);
		return l ? [x / l, y / l] : [0, 0];
	}
}
