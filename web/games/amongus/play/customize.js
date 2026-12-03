// The wardrobe (LobbyPlayerCustomizationMenu): its Colors, Hats, Skins and
// Visors tabs (the others, pets, nameplates and cubes, aren't in the
// rebuild). Colors: the colour chips on the left (PlayerTab: four a row);
// colours other players have are shaded and can't be picked. Hats, skins and
// visors: the free ones, a chip each (HatChip, InventoryTab: five a row) in a
// list that scrolls. Your crewmate on the right shows what's under the
// pointer with its name, "Equipped" when it's what you have on; a click puts
// it on. Stars drift down behind (StarGen).
import { UiScene } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";
import { pack } from "./text.js";
import { gradients } from "./cutscenes.js";
import { Cosmetics, dress } from "./cosmetics.js";

const HIDDEN = ["Header/Tabs/PetsTab", "Header/Tabs/NameplateTab", "Header/Tabs/CubesTab",
	"PetsGroup", "CubeGroup", "NameplateGroup", "CosmicubeMenuHolder", "Bottom Gradient",
	"Background/RightPanel/PlayerVoteArea", "Background/RightPanel/Equip", "Background/RightPanel/CubeView", "Background/RightPanel/AprilFoolsText",
	"Background/RightPanel/PoolablePlayer/Names"];
// Each tab: its button and its group (PlayerCustomizationMenu.Tabs).
const TABS = [
	{ kind: "color", button: "Header/Tabs/ColorTab/ColorButton/Tab Background", group: "ColorGroup" },
	{ kind: "hat", button: "Header/Tabs/HatsTab/Hat Button/Tab Background", group: "HatsGroup" },
	{ kind: "skin", button: "Header/Tabs/SkinsTab/Skin Button/Tab Background", group: "SkinGroup" },
	{ kind: "visor", button: "Header/Tabs/VisorTab/Visor Button/Tab Background", group: "VisorGroup" },
];
const PREVIEW = "Background/RightPanel/PoolablePlayer";
const Z = -100; // in front of the lobby's screen
const WHEEL = 0.005; // list units per wheel pixel
const CHIP_HALF = 0.5; // half a chip's height (its box, at the chip's scale)
const TAB_WIDTH = 0.08; // the tabs' AspectSize: a tab's button this much of the screen's width

export class Customize {
	static async load(ctx) {
		const [menu, chip, item] = await Promise.all(["customize", "colorChip", "hatChip"].map((k) => ctx.A.screen(k)));
		return new Customize(ctx, menu, chip, item);
	}

	constructor(ctx, menu, chipDef, itemDef) {
		this.ctx = ctx;
		this.V = ctx.A.manifest.values.customize;
		const s = (this.scene = new UiScene(ctx, menu));
		for (const n of s.nodes) if (/Glyph|^glyph/.test(n.n)) n.on = false;
		for (const path of HIDDEN) if (s.has(path)) s.show(path, false);
		for (const n of s.nodes) if (n.path.startsWith(PREVIEW + "/BodyForms/")) n.on = n.path.endsWith("/Normal");
		s.show("Background/RightPanel/EquippedText", true);
		// The black behind it all (in the prefab it sits in front of the stars
		// and the preview; the game must move or fade it when the menu opens).
		s.get("Tint").dz = 10;
		this.body = s.get(PREVIEW + "/BodyForms/Normal");
		s.get("Header/CloseButton").click = () => this.close();
		s.get("Background/BgBlocker").click = () => { };
		for (const t of TABS) s.get(t.button).click = () => this.openTab(t.kind);
		// A chip per colour, laid out as PlayerTab does.
		const { xMin, xMax, yStart, yOffset, perRow } = this.V.tab;
		this.chips = COLORS.map(([, body], c) => {
			const chip = new UiScene(ctx, chip0(chipDef));
			const root = chip.root, col = c % perRow, row = Math.floor(c / perRow);
			root.local = [root.m[0], root.m[1], root.m[2], root.m[3], xMin + ((xMax - xMin) * col) / (perRow - 1), yStart - row * yOffset];
			root.color = hexColor(body);
			root.click = () => this.pick(c);
			chip.show("ControllerHighlight", false);
			return chip;
		});
		// A chip per hat, skin and visor, as InventoryTab lays them out (the
		// item's picture moved by its ChipOffset).
		const cos = Cosmetics.of(ctx.A), it = this.V.items;
		this.items = {};
		for (const kind of ["hat", "skin", "visor"]) {
			const group = TABS.find((t) => t.kind === kind).group;
			// Dragging the list, or its scrollbar.
			s.get(group + "/Scroller/Hitbox").click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: 1 }; };
			s.get(group + "/UI_Scrollbar").click = (x, y) => { this.drag = { y, scroll: this.scroll, rate: -this.maxScroll / (this.V.scroll.bar[1] - this.V.scroll.bar[0]) }; };
			this.items[kind] = cos.lists[kind].map((item, i) => {
				const chip = new UiScene(ctx, itemDef), root = chip.root, col = i % it.perRow, row = Math.floor(i / it.perRow);
				root.local = [root.m[0], root.m[1], root.m[2], root.m[3], it.xMin + ((it.xMax - it.xMin) * col) / (it.perRow - 1), it.yStart - row * it.yOffset];
				root.click = () => this.wear(kind, item.id);
				const inner = chip.get("HatParent");
				inner.local = [inner.m[0], inner.m[1], inner.m[2], inner.m[3], inner.m[4] + item.chip[0], inner.m[5] + item.chip[1]];
				chip.get("HatParent/ItemImageFront").sprite = item.preview;
				return { item, chip };
			});
		}
		this.stars = new Stars(this.V.stars);
		this.tab = "color";
		this.on = false;
	}

	// color, look: yours; taken: colours other players have; onPick(c),
	// onLook(look) when you change them.
	open({ color, look, taken, onPick, onLook }) {
		Object.assign(this, { color, look, taken: new Set(taken), onPick, onLook, hot: null, hotItem: null, hotTab: null, drag: null, on: true });
		this.openTab("color");
	}

	// The roster changed while it's open.
	update({ color, look, taken }) {
		if (!this.on) return;
		this.color = color;
		this.look = look;
		this.taken = new Set(taken);
	}

	close() { this.on = false; this.drag = null; }

	openTab(kind) {
		this.tab = kind;
		this.scroll = 0;
		this.drag = null;
		this.hotItem = null;
		for (const t of TABS) this.scene.show(t.group, t.kind === kind);
		const list = this.items[kind];
		if (!list) { this.maxScroll = 0; return; }
		// As far as puts the last row inside the list's box.
		const it = this.V.items, rows = Math.ceil(list.length / it.perRow), box = this.scene.get(this.group + "/Scroller/Hitbox").m;
		this.maxScroll = Math.max(0, box[5] - box[3] / 2 + CHIP_HALF - (it.yStart - (rows - 1) * it.yOffset));
	}

	get group() { return TABS.find((t) => t.kind === this.tab).group; }

	pick(c) {
		if (this.taken.has(c) || c === this.color) return;
		this.color = c;
		this.onPick?.(c);
	}

	wear(kind, id) {
		if (this.look?.[kind] === id) return;
		this.look = { ...this.look, [kind]: id };
		this.onLook?.(this.look);
	}

	// The item chip under a HUD point (only inside the list's box).
	itemAt(x, y) {
		const c = this.clip, list = this.items[this.tab];
		if (!list || !c || x < c[0] || x > c[2] || y < c[1] || y > c[3]) return null;
		return list.find((e) => e.chip.hit(x, y)) || null;
	}

	hover(x, y) {
		if (!this.on) return;
		if (this.drag) this.scrollTo(this.drag.scroll + (y - this.drag.y) * this.drag.rate);
		this.hot = null;
		if (this.tab === "color") this.chips.forEach((chip, c) => { if (chip.hit(x, y)) this.hot = c; });
		this.hotItem = this.drag ? null : this.itemAt(x, y);
		const n = this.scene.hit(x, y); // (also its tabs' hover sounds)
		this.hotTab = TABS.find((t) => this.scene.get(t.button) === n)?.kind ?? null;
	}

	click(x, y) {
		if (!this.on) return false;
		if (this.tab === "color") for (const chip of this.chips) { const n = chip.hit(x, y); if (n) { n.click(); return true; } }
		const e = this.itemAt(x, y);
		if (e) { e.chip.root.click(); return true; }
		this.scene.hit(x, y)?.click(x, y);
		return true; // it covers the screen
	}

	release() { this.drag = null; }

	wheel(x, y, dy) {
		if (!this.on) return false;
		this.scrollTo(this.scroll + dy * WHEEL);
		return true;
	}

	scrollTo(v) { this.scroll = Math.max(0, Math.min(this.maxScroll, v)); }

	key(code) {
		if (!this.on) return false;
		if (code === "Escape") this.close();
		return true;
	}

	draw() {
		if (!this.on) return;
		const { ctx, scene: s, V } = this, cos = Cosmetics.of(ctx.A);
		// What's shown: the colour or item under the pointer, else yours.
		const shownColor = this.tab === "color" ? this.hot ?? this.color : this.color;
		const [colorName, body, back] = COLORS[shownColor] || COLORS[0], colors = { body: rgba(body), back: rgba(back) };
		const hotItem = this.hotItem?.item, look = hotItem ? { ...this.look, [this.tab]: hotItem.id } : this.look;
		Object.assign(this.body, colors);
		dress(s, PREVIEW, look, colors);
		s.text("Background/RightPanel/Item Name", this.tab === "color" ? colorName : cos.item(this.tab, look?.[this.tab])?.name ?? "");
		s.show("Background/RightPanel/EquippedText", this.tab === "color" ? shownColor === this.color : !hotItem || hotItem.id === this.look?.[this.tab]);
		// The tabs sized to the screen; the open one's button shown, a faint
		// highlight on the one under the pointer (its PassiveButton's OnMouseOver).
		const tabs = s.get("Header/Tabs"), button = s.get(TABS[0].button), bs = ctx.A.sprite(button.sr.s);
		const k = bs ? (TAB_WIDTH * 2 * ctx.gfx.hudView.halfW) / (bs.w * button.m[0]) : 1;
		tabs.local = [k, 0, 0, k, tabs.m[4], tabs.m[5]];
		for (const t of TABS) {
			s.get(t.button).srOff = t.kind !== this.tab;
			s.get(t.button + "/ControllerHighlight").srOff = t.kind !== this.hotTab;
		}
		// The list scrolled, and the scrollbar's handle to match.
		const list = this.items[this.tab];
		if (list) {
			const g = this.group, inner = s.get(g + "/Scroller/Inner"), bar = s.get(g + "/UI_Scrollbar"), [lo, hi] = V.scroll.bar;
			const f = this.maxScroll ? this.scroll / this.maxScroll : 0;
			inner.local = [1, 0, 0, 1, 0, this.scroll];
			bar.local = [bar.m[0], bar.m[1], bar.m[2], bar.m[3], bar.m[4], hi - f * (hi - lo)];
			s.show(g + "/UI_Scrollbar", this.maxScroll > 0);
		}
		s.draw({ z: Z });

		this.stars.draw(ctx.gfx, Z);

		if (this.tab === "color") {
			const group = s.get("ColorGroup");
			if (!group.world) return;
			this.chips.forEach((chip, c) => {
				chip.show("ForeGround", this.taken.has(c));
				chip.show("SelectionHighlight", c === this.color || c === this.hot);
				chip.show("EquippedForeground", c === this.color);
				chip.draw({ m: group.world, z: group.wz });
			});
			return;
		}
		const inner = s.get(this.group + "/Scroller/Inner");
		const clip = (this.clip = s.boundsOf(s.get(this.group + "/Scroller/Hitbox")));
		if (!inner.world || !clip) return;
		for (const e of list) {
			const { chip, item } = e, worn = this.look?.[this.tab] === item.id, hot = e === this.hotItem;
			chip.show("ForeGround", worn);
			chip.show("Background/SelectedHighlight", worn || hot);
			chip.get("Background/ControllerHighlight").srOff = !hot;
			Object.assign(chip.get("HatParent/ItemImageFront"), item.match ? colors : { body: undefined, back: undefined });
			chip.draw({ m: inner.world, z: inner.wz, clip });
		}
	}
}

// StarGen: dots drifting down at their own rates, wrapping round (behind the
// wardrobe and the game settings).
export class Stars {
	constructor(st) {
		this.st = st;
		this.list = Array.from({ length: st.count }, () => ({ x: (Math.random() - 0.5) * st.width, y: (Math.random() - 0.5) * st.length, r: Math.random() * st.maxR, rate: st.rates[0] + Math.random() * (st.rates[1] - st.rates[0]) }));
		this.last = performance.now();
	}

	draw(gfx, z) {
		const { st } = this, now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000), v = gfx.hudView, dot = gradients(gfx).dot;
		this.last = now;
		for (const star of this.list) {
			star.x += st.dir[0] * star.rate * dt;
			star.y += st.dir[1] * star.rate * dt;
			if (star.y < -st.length / 2) star.y += st.length;
			if (Math.abs(star.x) > v.halfW + 1 || Math.abs(star.y) > v.halfH + 1 || star.r <= 0) continue;
			// MaxStarRadius is about the whole dot's size, judging by the game.
			gfx.sprite(dot, { hud: true, m: [star.r, 0, 0, star.r, star.x, star.y], z, tint: pack([1, 1, 1, 1]) });
		}
	}
}

// The chip prefab with its sprites' own on/off as the builder saved them,
// and SelectionHighlight's renderer switched on (it's shown by being active).
function chip0(def) {
	return { ...def, nodes: def.nodes.map((n) => (n.n === "SelectionHighlight" && n.sr ? { ...n, sr: { ...n.sr, off: 0 } } : n)) };
}

const hexColor = (hex) => { const v = parseInt(hex.slice(1), 16); return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, 1]; };
