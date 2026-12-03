// The settings button top right and the menu it opens (OptionsMenuBehaviour's
// General tab: the SFX and Music sliders, Return To Game, Leave Game), in
// the lobby and in a round.
// Escape opens and shuts it too. In a round the map button sits beside it.
import { UiScene } from "./ui.js";

const GREEN = [0, 1, 0, 1]; // ButtonRolloverHandler's OverColor
const Z = { button: -40, menu: -460 }; // the menu covers the chat's screen too
const STATES = ["Inactive", "Highlight", "Disabled", "Selected", "Active"];
const SLIDE = [-1.5, 1.5]; // SlideBar.Range: where the dot sits along the bar
const SLIDERS = { sfx: "GeneralTab/SoundGroup/SFXSlider", music: "GeneralTab/SoundGroup/MusicSlider" };

export class GameMenu {
	static async load(ctx) {
		const [top, menu] = await Promise.all(["topRight", "optionsMenu"].map((k) => ctx.A.screen(k)));
		return new GameMenu(ctx, top, menu);
	}

	constructor(ctx, topDef, menuDef) {
		this.ctx = ctx;
		const top = (this.top = new UiScene(ctx, topDef));
		for (const n of top.nodes) if (/Glyph/.test(n.n)) n.on = false;
		// Match info is for other modes; the map button shows in a round.
		top.show("MapButton", false).show("MatchInfoButton", false).show("MenuButton", true);
		top.get("MenuButton").click = () => { this.open = !this.open; };
		top.get("MapButton").click = () => this.onMap?.();
		this.mapOpen = false;
		const menu = (this.menu = new UiScene(ctx, menuDef));
		menu.show("", true);
		for (const path of ["GraphicsButton", "HelpButton", "GraphicsTab", "HelpTab", "AU_ControlMapper", "GeneralTab/MiscGroup", "GeneralTab/ChatGroup"]) if (menu.has(path)) menu.show(path, false);
		for (const n of menu.nodes) if (/^GeneralTab\/(ControlGroup|CrossplayGroup|InviteGroup)$/.test(n.path)) n.on = false;
		menu.get("GeneralTab/ReturnToGameButton").click = () => { this.open = false; };
		menu.get("GeneralTab/LeaveGameButton").click = () => { this.open = false; this.onLeave?.(); };
		menu.get("Background/CloseBackground").click = () => { this.open = false; };
		menu.get("Background").click = () => { }; // clicks on the menu itself stay in it
		// A press on a slider's bar moves its dot there, and dragging keeps it
		// following (SlideBar); hovering colours the dot (ButtonRolloverHandler).
		this.sliding = null;
		this.sliders = Object.entries(SLIDERS).map(([kind, path]) => {
			const bar = menu.get(path + "/Bar"), dot = menu.get(path + "/Bar/Dot");
			const sl = { kind, bar, dot };
			bar.click = (x, y) => { this.sliding = sl; this.slide(x, y); };
			return sl;
		});
		this.visible = false;
		this.open = false;
		this.hot = null;
	}

	// The button shows (and the menu can open) only when visible; onLeave
	// for Leave Game; map: the map button shows (onMap when it's pressed,
	// mapOpen while the map is up); sounds: whose volumes the sliders set;
	// chat: the chat button shows to its left, and its frame
	// (IMAGE-ButtonPanelLeft, two buttons wide) backs both, so this button's
	// own one (IMAGE-ButtonPanelRight) is off.
	set({ visible, onLeave, map, onMap, mapOpen, sounds, chat }) {
		if (sounds) this.sounds = sounds;
		if (chat != null) this.top.show("MenuButton/Background", !chat);
		if (onLeave) this.onLeave = onLeave;
		if (onMap) this.onMap = onMap;
		if (map != null) this.top.show("MapButton", map);
		if (mapOpen != null) this.mapOpen = mapOpen;
		if (visible != null) this.visible = visible;
		if (!this.visible) this.open = false;
	}

	key(code) {
		if (!this.visible || code !== "Escape") return false;
		this.open = !this.open;
		this.sliding = null;
		return true;
	}

	hit(x, y) { return !this.visible ? null : this.open ? this.menu.hit(x, y) : this.top.hit(x, y); }

	hover(x, y) {
		this.hot = this.hit(x, y);
		if (this.sliding) this.slide(x, y);
	}

	release() { this.sliding = null; }

	// The held slider's dot to the pointer, and its volume with it.
	slide(x, y) {
		const { kind, dot } = this.sliding;
		const [lx] = this.menu.toParent(dot, x, y);
		this.sounds?.level(kind, (Math.min(SLIDE[1], Math.max(SLIDE[0], lx)) - SLIDE[0]) / (SLIDE[1] - SLIDE[0]));
	}

	// True if the menu took the click (it takes every click while it's up).
	click(x, y) {
		const n = this.hit(x, y);
		n?.click(x, y);
		return !!n || (this.visible && this.open);
	}

	draw() {
		if (!this.visible) return;
		const { top, menu, hot } = this;
		const state = (hot && hot === top.get("MenuButton")) || this.open ? "Active" : "Inactive";
		for (const n of top.get("MenuButton").kids) if (STATES.includes(n.n)) n.on = n.n === state;
		const mapState = (hot && hot === top.get("MapButton")) || this.mapOpen ? "Active" : "Inactive";
		for (const n of top.get("MapButton").kids) if (STATES.includes(n.n)) n.on = n.n === mapState;
		top.draw({ z: Z.button });
		if (!this.open) return;
		for (const path of ["GeneralTab/ReturnToGameButton", "GeneralTab/LeaveGameButton"]) menu.get(path + "/Background").color = hot === menu.get(path) ? GREEN : null;
		for (const sl of this.sliders) {
			const v = this.sounds?.levels[sl.kind] ?? 1, d = sl.dot.m;
			sl.dot.local = [d[0], d[1], d[2], d[3], SLIDE[0] + (SLIDE[1] - SLIDE[0]) * v, d[5]];
			sl.dot.color = hot === sl.bar || this.sliding === sl ? GREEN : null;
		}
		menu.draw({ z: Z.menu });
	}
}
