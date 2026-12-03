// The lobby's screen, from the game's own HUD: the room pane on the right
// (code, map, capacity, preset, privacy, game settings: Edit for the host,
// View for everyone, which opens the overview beside it), the host and the
// Start button at the bottom (or Waiting For Host, or Starting in 5), and
// the Use button for the dropship's two consoles: the wardrobe (Customize,
// anyone) and the laptop (game settings, the host only).
import { UiScene } from "./ui.js";
import { rgba } from "./gfx.js";
import { COLORS } from "./players.js";
import { MAX_PLAYERS } from "./net.js";
import { layout } from "./text.js";
import { SettingsView } from "./viewsettings.js";
import { dress } from "./cosmetics.js";

const S = { startingIn: 216, coreSettings: 3291, private: 2161 };
const BUTTON_X = -0.21; // the Start button's middle, in the start area
// The host row: from HOST: to the head's edge, the head's half width (body
// sprite x 0.2688), and how far it sits up off the Start button (the game's
// words end a little above it; measured from the wiki's lobby shot).
const HOST_GAP = 0.04, HEAD_HALF = 0.2, HOST_LIFT = 0.05;
const DISABLED = [1, 1, 1, 0.3]; // Palette.DisabledClear
const WHITE = [1, 1, 1, 1];
const COPIED_FOR = 2000; // ms "Room Code Copied!" stays up
const STATES = ["Inactive", "Highlight", "Disabled", "Selected", "Active"];

export class LobbyUi {
	static async load(ctx) {
		const keys = ["lobbyInfo", "gameStart", "hudButtons", "viewHeader", "viewInfo", "viewRoleHeader", "viewRoleInfo", "viewRoleAdvanced"];
		const defs = await Promise.all(keys.map((k) => ctx.A.screen(k)));
		return new LobbyUi(ctx, ...defs);
	}

	constructor(ctx, info, start, buttons, header, panel, roleHeader, roleInfo, roleAdvanced) {
		this.ctx = ctx;
		this.V = ctx.A.manifest.values.lobby || {};
		this.on = false;
		this.defs = { info, start, buttons, view: { header, panel, roleHeader, roleInfo, roleAdvanced } };
	}

	// code: the room code; isHost; handlers for the buttons (onSettings: Edit,
	// or the laptop).
	start({ code, isHost, onStart, onCustomize, onSettings }) {
		const { ctx, defs, V } = this, A = ctx.A;
		const hideGlyphs = (s) => { for (const n of s.nodes) if (/Glyph/.test(n.n)) n.on = false; return s; };
		this.isHost = isHost;
		this.hot = null;
		this.copiedAt = -Infinity;
		this.countEnds = 0;

		// The room pane (inactive in the scene until GameStartManager shows it).
		const info = (this.info = hideGlyphs(new UiScene(ctx, defs.info)));
		info.show("", true).show("newtabs", false).show("AspectSize/RulesPopOutWindow", false).show("AspectSize/JoystickActivateButton", false);
		info.text("AspectSize/GameCodeSection/GameRoomButtonText_TMP", code);
		info.show("AspectSize/GameCodeSection/LocalLobbyLabel", false);
		if (V.mapIcon) info.get("AspectSize/MapImage").sprite = V.mapIcon;
		info.text("AspectSize/ModeValue/GameModeText", A.str(S.coreSettings));
		// Lobbies here are joined by code only: private, the same for everyone.
		info.show("AspectSize/GameSettingsButtons/Privacy (Interactive)", false).show("AspectSize/GameSettingsButtons/Privacy (Not Interactive)", true);
		info.text("AspectSize/GameSettingsButtons/Privacy (Not Interactive)/PrivacyText", A.str(S.private));
		info.show("AspectSize/GameSettingsButtons/Host Buttons", isHost).show("AspectSize/GameSettingsButtons/Client Buttons", !isHost);
		const copy = info.get("AspectSize/GameCodeSection/CopyGameCodeButton");
		copy.click = () => {
			navigator.clipboard?.writeText(code).catch(() => { });
			this.copiedAt = performance.now();
		};
		info.get("AspectSize/GameSettingsButtons/Host Buttons/Edit").click = () => onSettings?.();
		const view = (this.view = new SettingsView(ctx, info, defs.view));
		for (const path of ["Host Buttons/View", "Client Buttons/Client Button"]) info.get("AspectSize/GameSettingsButtons/" + path).click = () => view.open();

		// The host and the Start button, where the scene has them on the HUD.
		const start = (this.startArea = hideGlyphs(new UiScene(ctx, defs.start)));
		start.show("ShareOnDiscordButton", false);
		if (start.has("GameSizePopup")) start.show("GameSizePopup", false);
		for (const n of start.nodes) {
			if (n.path.includes("PoolablePlayer/BodyForms/")) n.on = n.path.endsWith("BodyForms/Normal");
			if (n.path.endsWith("PoolablePlayer/Names")) n.on = false;
		}
		const hostInfo = "StartGameArea/Host Info/Content";
		this.hostBody = start.get(hostInfo + "/Player Area/PoolablePlayer/BodyForms/Normal");
		// Only the host's head shows, through MaskArea (a SpriteMask of the
		// 1 x 1 "blank" sprite).
		Object.assign(start.get(hostInfo + "/Player Area/MaskArea"), { sr: { s: "blank" }, srOff: true });
		start.get(hostInfo + "/Player Area/PoolablePlayer").clipTo = hostInfo + "/Player Area/MaskArea";
		// The name starts after the head (HostInfoPanel moves it there).
		const name = start.get(hostInfo + "/Name");
		name.tx = { ...name.tx, ha: 1, pv: [0, 0.5], w: 3.2 };
		this.hostRow = { content: start.get(hostInfo), label: start.get(hostInfo + "/Label"), name, area: start.get(hostInfo + "/Player Area") };
		start.show("StartGameArea/StartButton (Host)", isHost).show("StartGameArea/StartButton (Client)", !isHost);
		start.get("StartGameArea/StartButton (Host)").click = () => { if (this.canStart && !this.countEnds) onStart?.(); };

		// The Use button alone, for the consoles.
		const buttons = (this.buttons = hideGlyphs(new UiScene(ctx, defs.buttons)));
		for (const n of buttons.nodes) if (n.p === 0) n.on = n.n === "UseButton";
		this.useIcon = buttons.get("UseButton/Use");
		this.useText = buttons.get("UseButton/Use/Text_TMP");
		this.useMat = this.useText.tx.mat;
		buttons.get("UseButton").click = () => this.use();
		this.usable = null;
		this.onCustomize = onCustomize;
		this.onSettings = onSettings;
		this.on = true;
	}

	close() { this.on = false; this.view?.close(); }

	// roster: [{ id, name, color, look }], host: the host's id; settings: the lobby's.
	update({ roster, host, canStart, settings }) {
		if (!this.on) return;
		this.canStart = canStart;
		this.view.set(settings);
		// The room pane's map logo (GameStartManager.AllMapIcons).
		const icon = this.ctx.A.manifest.values.lobby?.mapIcons?.[settings?.map ?? 0];
		if (icon) this.info.get("AspectSize/MapImage").sprite = icon;
		this.info.text("AspectSize/RoomCount/Text", `${roster.length}/${MAX_PLAYERS}`);
		const h = roster.find((p) => p.id === host);
		const [colorName, body] = COLORS[h?.color ?? 0] || COLORS[0];
		const words = h ? `<color=${body}>${h.name}</color> (${colorName})` : "...";
		const colors = { body: rgba(body), back: rgba((COLORS[h?.color ?? 0] || COLORS[0])[2]) };
		Object.assign(this.hostBody, colors);
		dress(this.startArea, "StartGameArea/Host Info/Content/Player Area/PoolablePlayer", h?.look, colors);
		// HOST:, the head, the name: the row centred over the Start button.
		// The prefab has the head's middle where HOST: ends; it goes after it,
		// a little apart, as in the game (HostInfoPanel lays it out in code).
		const { content, label, name, area } = this.hostRow, fonts = this.ctx.fonts;
		name.text = words;
		const head = 0.25; // from the head's middle to where the name starts
		const headX = label.m[4] + HOST_GAP + HEAD_HALF;
		area.local = [area.m[0], area.m[1], area.m[2], area.m[3], headX, area.m[5]];
		const labelW = layout(fonts.get(label.tx.f), label.tx).w, nameW = layout(fonts.get(name.tx.f), name.tx, words).w;
		const nameX = headX + head, mid = (label.m[4] - labelW + nameX + nameW) / 2;
		name.local = [1, 0, 0, 1, nameX, name.m[5]];
		content.local = [1, 0, 0, 1, BUTTON_X - mid, content.m[5] + HOST_LIFT];
	}

	// The host pressed Start: Starting in 5... (0: called off).
	countdown(s) { this.countEnds = s ? performance.now() + s * 1000 : 0; }

	// The console in reach of the player's feet (x, y), if any.
	reach(x, y, isHost) {
		const r = 1; // OptionsConsole.UsableDistance
		this.usable = (this.V.consoles || []).find((c) => (!c.hostOnly || isHost) && Math.hypot(c.x - x, c.y - y) <= r) || null;
	}

	use() {
		const c = this.usable;
		if (!c) return;
		if (c.hostOnly) this.onSettings?.();
		else this.onCustomize?.();
	}

	// Escape closes the overview; E uses a console.
	key(code) {
		if (!this.on) return false;
		if (code === "Escape" && this.view.on) { this.view.close(); return true; }
		if (code === "KeyE") { this.use(); return true; }
		return false;
	}

	hover(x, y) {
		if (!this.on) return;
		this.view.hover(x, y);
		this.hot = this.info.hit(x, y) || this.startArea.hit(x, y);
	}

	click(x, y) {
		if (!this.on) return false;
		const n = this.info.hit(x, y) || this.startArea.hit(x, y) || this.buttons.hit(x, y);
		if (n) { n.click(x, y); return true; }
		return false;
	}

	release() { this.view?.release(); }

	wheel(dy) { return !!this.on && this.view.wheel(dy); }

	draw() {
		if (!this.on) return;
		const { info, startArea: start, buttons, hot } = this, now = performance.now();
		const look = (scene, path, state) => {
			for (const n of scene.nodes) {
				const k = n.path.slice(path.length + 1);
				if (n.path.startsWith(path + "/") && STATES.includes(k)) n.on = k === state;
			}
		};
		const hovered = (scene, path) => hot && hot === scene.get(path);

		// The room pane: the code's copy button lights up under the pointer.
		info.show("AspectSize/GameCodeSection/CopiedGameCode", now - this.copiedAt < COPIED_FOR);
		look(info, "AspectSize/GameCodeSection/CopyGameCodeButton", hovered(info, "AspectSize/GameCodeSection/CopyGameCodeButton") ? "Active" : "Inactive");
		for (const path of ["Host Buttons/Edit", "Host Buttons/View", "Client Buttons/Client Button"]) {
			const p = "AspectSize/GameSettingsButtons/" + path;
			look(info, p, hovered(info, p) ? "Highlight" : "Inactive");
		}
		info.draw({ z: -30 });
		this.view.draw(hot);

		// Start (cyan; lighter under the pointer; grey until enough players),
		// or the countdown in its place.
		const left = this.countEnds ? Math.ceil((this.countEnds - now) / 1000) : 0;
		start.show("StartGameArea/GameStarting", left > 0);
		if (left > 0) start.text("StartGameArea/GameStarting/StartText_TMP", this.ctx.A.str(S.startingIn, left));
		const host = "StartGameArea/StartButton (Host)";
		start.show(host, this.isHost && left <= 0).show("StartGameArea/StartButton (Client)", !this.isHost && left <= 0);
		// Two parts are called Disabled: the grey cube (the one shown) and an
		// unused CTA one.
		look(start, host, this.canStart ? (hovered(start, host) ? "Highlight" : "Inactive") : null);
		if (!this.canStart) for (const n of start.nodes) if (n.path === host + "/Disabled") n.on = n.sr?.s !== "CTAInactive";
		start.get(host + "/FontPlacer/Text_TMP").color = this.canStart ? null : [0.0392, 0.2353, 0.2, 0.5];
		const [sx, sy] = this.V.startAt || [0, 0];
		start.draw({ m: [1, 0, 0, 1, sx, sy], z: -30 });

		// The Use button, greyed out until a console is in reach.
		const c = this.usable, icon = c && this.V.useIcons?.[c.use];
		if (icon !== this.icon) {
			// The console's own icon and word (UseButtonSettings), e.g. CUSTOMIZE.
			this.icon = icon;
			this.useIcon.sprite = icon?.s;
			this.useText.text = icon ? this.ctx.A.str(icon.text) : undefined;
			this.useText.tx = { ...this.useText.tx, mat: icon?.mat || this.useMat };
		}
		for (const n of buttons.nodes) if (n.path.startsWith("UseButton")) n.color = c ? WHITE : DISABLED;
		buttons.draw({ z: -20 });
	}
}
