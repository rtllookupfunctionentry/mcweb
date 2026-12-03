// The chat (the HUD's ChatUi, ChatController): the chat button top right
// with its new-message pip, the chat screen (bubbles in a list that scrolls,
// the typing bar with its counter and Send), and the note at the top when a
// message comes in while it's shut (ChatNotification). The game decides who
// may chat when (main.js): everyone in the lobby and in meetings, only
// ghosts while playing, and ghosts' words reach only ghosts.
import { UiScene } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";
import { layout } from "./text.js";
import { dress } from "./cosmetics.js";

export const CHAT_MAX = 100; // TextBoxTMP.characterLimit
export const CHAT_GAP_MS = 3000; // the least time between one player's messages
const S = { tooFast: 287, voted: 192 };
const ROOT = "ChatScreenRoot", BOX = ROOT + "/ChatScreenContainer", FIELD = BOX + "/FreeChatInputField";
// ChatController.AlignAllBubbles: the newest bubble's bottom, the gap
// between bubbles; ChatBubble: where a bubble sits (others' on the left,
// yours on the right), a one-line bubble's height, and the top of its box
// (the height and gap as the game's chat measures).
const LIST_BOTTOM = -1.85, BUBBLE_GAP = 0.2, LEFT_X = -3, RIGHT_X = -2.35, BUBBLE_H = 0.61, BUBBLE_TOP = 0.3625;
// The writer's crewmate in a bubble: bigger than the prefab's and lower, so
// the bubble's edge cuts it off below the visor, as the game shows it.
const PLAYER_SCALE = 0.42, PLAYER_X = 0.05, PLAYER_Y = -0.15;
const NOTE_WIDTH = 0.7; // the note's AspectSize.PercentWidth (of its MaskBackground)
const KEEP = 20; // ObjectPoolBehavior.poolSize
const HALF_WHITE = [1, 1, 1, 0.5]; // a ghost's bubble
const VOTED = [0.0275, 0.6, 0.0275, 1]; // "has voted" in green
const NOTE_MS = 4000, SLIDE_MS = 200; // the note at the top: up, and coming in or going
const WHEEL = 0.005;
// A hex colour as the [r, g, b, a] text takes.
const floats = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255).concat(1);

export class Chat {
	static async load(ctx) {
		const [ui, bubble] = await Promise.all(["chatUi", "chatBubble"].map((k) => ctx.A.screen(k)));
		return new Chat(ctx, ui, bubble);
	}

	constructor(ctx, ui, bubble) {
		this.ctx = ctx;
		this.bubbleDef = bubble;
		const s = (this.scene = new UiScene(ctx, ui));
		for (const n of s.nodes) if (/Glyph/.test(n.n)) n.on = false;
		// Free chat only: no quick chat, keyboard or ban buttons.
		for (const p of ["QuickChatMenu", BOX + "/QuickChatPreview", BOX + "/QuickChatButton", BOX + "/OpenKeyboardButton", BOX + "/BanMenuButton", BOX + "/BanMenu"]) s.show(p, false);
		s.show(ROOT, false).show("ChatNotification", false);
		s.get("ChatButton").click = () => (this.open ? this.close() : this.show());
		s.get(ROOT + "/CloseBackground").click = () => this.close();
		s.get(BOX + "/Background").click = () => { };
		s.get(BOX + "/Scroller").click = (x, y) => { this.drag = { y, scroll: this.scroll }; };
		s.get(FIELD + "/Background").click = () => this.focus();
		s.get(FIELD + "/ChatSendButton").click = () => this.send();
		const area = (this.area = s.get(FIELD + "/TextArea"));
		area.tx = { ...area.tx, plain: 1, nowrap: 1, auto: null };
		area.dz = -0.01; // level with the bar's sprite in the prefab; the words go on top
		this.pipe = s.get(FIELD + "/TextArea/Pipe");
		this.pipe.color = [0, 0, 0, 1];
		this.items = s.get(BOX + "/Scroller/Items");
		this.note = s.get("ChatNotification");
		this.noteBody = s.get("ChatNotification/Sizer/PoolablePlayer/BodyForms/Normal");
		for (const n of s.get("ChatNotification/Sizer/PoolablePlayer/BodyForms").kids) n.on = n === this.noteBody;
		s.show("ChatNotification/Sizer/PoolablePlayer/Names", false);
		// The crewmate shows only inside the note's mask (its feet are cut off).
		s.get("ChatNotification/Sizer/PoolablePlayer").clipTo = "ChatNotification/Sizer/MaskArea";
		const noteText = s.get("ChatNotification/Sizer/ChatText (TMP)");
		noteText.tx = { ...noteText.tx, plain: 1 };
		for (const p of ["ChatNotification/Sizer/MaskArea", "ChatNotification/Sizer/MaskBackground"]) s.get(p).srOff = true;

		// The typing goes into a hidden text box, so every keyboard (and a
		// phone's) works; the game draws what's in it.
		const input = (this.input = document.createElement("input"));
		Object.assign(input, { maxLength: CHAT_MAX, autocomplete: "off", spellcheck: false });
		input.setAttribute("aria-label", "Chat");
		Object.assign(input.style, { position: "fixed", left: "0", bottom: "0", width: "1px", height: "1px", opacity: "0", border: "0", padding: "0" });
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") { e.preventDefault(); this.send(); }
			else if (e.key === "Escape") { e.preventDefault(); this.close(); }
		});
		document.body.appendChild(input);

		this.bubbles = []; // oldest first
		this.scroll = 0;
		this.visible = false; // the button shows
		this.open = false;
		this.sentAt = -Infinity;
		this.noteAt = -Infinity;
		this.hot = null;
	}

	// The chat button shows (and the screen can open) only when chatting is
	// allowed; onSend(text) when a message is written.
	set({ visible, onSend }) {
		if (onSend) this.onSend = onSend;
		this.visible = visible;
		if (!visible && this.open) this.close();
	}

	show() {
		if (!this.visible) return;
		this.open = true;
		this.scroll = 0;
		this.scene.show(ROOT, true).show("ChatButton/chatIconNotification", false);
		this.noteAt = -Infinity;
		this.focus();
	}

	close() {
		if (!this.open) return;
		this.open = false;
		this.drag = null;
		this.scene.show(ROOT, false);
		this.input.blur();
		this.ctx.gfx.canvas?.focus?.();
	}

	focus() { setTimeout(() => this.open && this.input.focus(), 0); }

	clear() {
		this.bubbles = [];
		this.scroll = 0;
		this.noteAt = -Infinity;
		this.scene.show("ChatButton/chatIconNotification", false);
		this.close();
	}

	send() {
		const text = this.input.value.replace(/[\u0000-\u001f\u007f<>]/g, "").trim();
		if (!text) return;
		const wait = this.sentAt + CHAT_GAP_MS - performance.now();
		if (wait > 0) {
			this.rate = { text: this.ctx.A.str(S.tooFast, Math.ceil(wait / 1000)), until: performance.now() + 2000 };
			this.ctx.sound?.(this.ctx.A.manifest.values.sounds?.chatWarn); // ChatController.warningSound
			return;
		}
		this.sentAt = performance.now();
		this.input.value = "";
		this.onSend?.(text);
	}

	// A message: { name, color, look, text, dead (a ghost's), mine, imp (an
	// impostor the reader knows: red name) }.
	add(m) {
		const b = this.bubble();
		const { A, fonts } = this.ctx;
		const [, body, back] = COLORS[m.color] || COLORS[0], colors = { body: rgba(body), back: rgba(back) };
		Object.assign(b.get("PoolablePlayer/BodyForms/Normal"), colors);
		dress(b, "PoolablePlayer", m.look, colors);
		b.show("PoolablePlayer/xMark", !!m.dead);
		b.text("NameText (TMP)", m.name).color = m.imp ? [1, 0, 0, 1] : null;
		const text = b.text("ChatText (TMP)", m.text);
		if (m.dead) b.get("Background").color = HALF_WHITE;
		if (m.mine) this.toRight(b);
		// ChatBubble.AlignChildren: the box grows down with the lines.
		const font = fonts.get(text.tx.f);
		const h = BUBBLE_H + (font ? layout(font, text.tx, m.text).h - layout(font, text.tx, "x").h : 0);
		this.push(b, h, m.mine);
		if (!this.open && !m.mine) {
			this.scene.show("ChatButton/chatIconNotification", true).enable("ChatButton/chatIconNotification", true);
			this.notify(m);
			this.ctx.sound?.(this.ctx.A.manifest.values.sounds?.chat); // ChatController.messageSound
		}
	}

	// A line from the game in the chat, e.g. "Matt has voted. 2 remaining."
	voted(name, color, left, look = null) {
		const b = this.bubble();
		const [, body, back] = COLORS[color] || COLORS[0], colors = { body: rgba(body), back: rgba(back) };
		Object.assign(b.get("PoolablePlayer/BodyForms/Normal"), colors);
		dress(b, "PoolablePlayer", look, colors);
		b.show("PoolablePlayer/i_voted", true).show("NameText (TMP)", false);
		const t = b.text("ChatText (TMP)", this.ctx.A.str(S.voted, name, left));
		t.color = VOTED;
		t.local = [1, 0, 0, 1, t.m[4], (b.get("NameText (TMP)").m[5] + t.m[5]) / 2];
		this.push(b, BUBBLE_H, false);
	}

	bubble() {
		const b = new UiScene(this.ctx, this.bubbleDef);
		for (const n of b.nodes) {
			if (n.path.startsWith("PoolablePlayer/BodyForms/")) n.on = n.path.endsWith("/Normal");
			if (/^PoolablePlayer\/(Cosmetics|Names|i_voted|xMark)$/.test(n.path) || n.path === "Colorblind Text") n.on = false;
		}
		const tx = b.get("ChatText (TMP)");
		tx.tx = { ...tx.tx, plain: 1 };
		b.get("MaskArea").srOff = true;
		// The crewmate shows only inside the bubble (its MaskArea).
		const p = b.get("PoolablePlayer");
		p.clipTo = "MaskArea";
		p.local = [PLAYER_SCALE, 0, 0, PLAYER_SCALE, PLAYER_X, PLAYER_Y];
		return b;
	}

	// ChatBubble.SetRight: your own, mirrored to the right.
	toRight(b) {
		const p = b.get("PoolablePlayer"), bg = b.get("Background"), mid = bg.m[4];
		p.local = [-PLAYER_SCALE, 0, 0, PLAYER_SCALE, 2 * mid - PLAYER_X, PLAYER_Y];
		bg.sr = { ...bg.sr, fx: 1 };
		for (const k of ["NameText (TMP)", "ChatText (TMP)"]) {
			const n = b.get(k);
			n.tx = { ...n.tx, ha: 4, pv: [1, n.tx.pv[1]] };
			n.local = [1, 0, 0, 1, 2 * mid - n.m[4], n.local?.[5] ?? n.m[5]];
		}
		b.right = true;
	}

	push(b, h, mine) {
		const bg = b.get("Background"), mask = b.get("MaskArea");
		bg.size = mask.size = [bg.sr.size[0], h];
		bg.local = mask.local = [1, 0, 0, 1, bg.m[4], BUBBLE_TOP - h / 2];
		this.bubbles.push({ scene: b, h });
		if (this.bubbles.length > KEEP) this.bubbles.shift();
		// ChatController.AlignAllBubbles: newest at the bottom, stacked up.
		let y = LIST_BOTTOM;
		for (let i = this.bubbles.length - 1; i >= 0; i--) {
			const e = this.bubbles[i];
			y += e.h;
			e.scene.root.local = [1, 0, 0, 1, e.scene.right ? RIGHT_X : LEFT_X, y];
			y += BUBBLE_GAP;
		}
		const top = y - BUBBLE_GAP + BUBBLE_TOP, view = this.scene.get(BOX + "/Background/MaskArea"); // the oldest's top
		this.maxScroll = Math.max(0, top - (view.m[5] + view.m[3] / 2) + 0.1);
		if (mine || !this.drag) this.scroll = 0;
	}

	// The note at the top: who wrote and the start of what.
	notify(m) {
		const s = this.scene, [colorName, body, back] = COLORS[m.color] || COLORS[0], colors = { body: rgba(body), back: rgba(back) };
		Object.assign(this.noteBody, colors);
		dress(s, "ChatNotification/Sizer/PoolablePlayer", m.look, colors);
		s.text("ChatNotification/Sizer/NameText", m.name).color = floats(body);
		s.text("ChatNotification/Sizer/ColorText", `(${colorName})`);
		s.text("ChatNotification/Sizer/ChatText (TMP)", m.text);
		this.noteAt = performance.now();
	}

	hover(x, y) {
		if (this.drag) this.scrollTo(this.drag.scroll - (y - this.drag.y) / (this.items.world?.[3] || 1));
		this.hot = this.visible ? this.scene.hit(x, y) : null;
	}

	click(x, y) {
		if (!this.visible) return false;
		if (this.open) {
			for (const b of this.bubbles) if (b.scene.hit(x, y)) return true;
		}
		const n = this.scene.hit(x, y);
		n?.click(x, y);
		if (this.open) this.focus();
		return !!n || this.open;
	}

	release() { this.drag = null; }

	wheel(dy) {
		if (!this.open) return false;
		this.scrollTo(this.scroll - dy * WHEEL);
		return true;
	}

	scrollTo(v) { this.scroll = Math.max(0, Math.min(this.maxScroll || 0, v)); }

	draw() {
		const s = this.scene, now = performance.now(), hot = this.hot;
		s.show("ChatButton", this.visible);
		const lit = hot === s.get("ChatButton");
		s.show("ChatButton/Selected", this.open).show("ChatButton/Active", !this.open && lit).show("ChatButton/Inactive", !this.open && !lit);

		// The note slides down from the top and back up.
		const age = now - this.noteAt;
		const showNote = this.visible && !this.open && age < NOTE_MS;
		s.show("ChatNotification", showNote);
		if (showNote) {
			const k = Math.min(1, age / SLIDE_MS, (NOTE_MS - age) / SLIDE_MS);
			const n = this.note, v = this.ctx.gfx.hudView, [, dx, dy] = n.edge;
			n.local = [n.m[0], n.m[1], n.m[2], n.m[3], dx, v.halfH - dy + (1 - k) * 1.5];
			// AspectSize: its box spans 70% of the screen's width (never grown).
			const box = s.get("ChatNotification/Sizer/MaskBackground"), size = Math.min(1, (2 * v.halfW * NOTE_WIDTH) / (box.m[0] * n.m[0]));
			s.get("ChatNotification/Sizer").local = [size, 0, 0, size, 0, 0];
		}

		if (this.open) {
			// The typing bar: what's typed (its end, if it's too long), the
			// caret, the count and Send.
			const typed = this.input.value, font = this.ctx.fonts.get(this.area.tx.f);
			let shown = typed, w = 0;
			if (font) {
				for (w = layout(font, this.area.tx, shown).w; shown && w > this.area.tx.w; w = layout(font, this.area.tx, shown).w) shown = shown.slice(1);
			}
			this.area.text = shown;
			const focused = document.activeElement === this.input;
			this.pipe.on = focused && now % 1000 < 500;
			this.pipe.local = [this.pipe.m[0], 0, 0, this.pipe.m[3], (typed ? w : 0) + 0.02, this.pipe.m[5]];
			s.text(FIELD + "/CharCounter (TMP)", `${typed.length}/${CHAT_MAX}`);
			const send = FIELD + "/ChatSendButton", ready = !!typed.trim(), sendLit = ready && hot === s.get(send);
			s.show(send + "/Normal", ready && !sendLit).show(send + "/Hover", sendLit).show(send + "/Disabled", !ready);
			const rate = this.rate && now < this.rate.until ? this.rate.text : "";
			s.text(BOX + "/RateMessage (TMP)", rate);
			this.items.local = [1, 0, 0, 1, this.items.m[4], this.items.m[5] - this.scroll];
		}
		s.draw({ z: 0 });

		if (!this.open) return;
		const items = this.items, clip = s.boundsOf(s.get(BOX + "/Background/MaskArea"));
		for (const b of this.bubbles) b.scene.draw({ m: items.world, z: items.wz, clip });
	}
}
