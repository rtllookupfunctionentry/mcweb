// Co-op in the game (UiCoopManager, the CoopManager prefab): the players' panel
// (CoopPlayerSliderPanel, opened with the co-op button: each player's cash, Give
// on the others' to send them all of this player's cash, Disconnected once gone),
// the build areas (CoopAreaIndicators: each player's icon and name on their area,
// at the start and while placing; the areas this player can't build in shaded) and
// the message board (a player left, cash given).
const kid = (n, name) => (n && n.kids.find((k) => k.n === name)) || null;

const money = (v) => "$" + Math.floor(v).toLocaleString("en-US");
const SHADE = [0, 0, 0, 0.4];
const CELL = 2; // the shade's grid, in sim units
const MSG_MS = 3500;

export class CoopHud {
	constructor(hud) {
		this.hud = hud;
		this.game = hud.game;
		this.msgs = [];
		this.msg = null;
		this.shade = null; // [x0, x1, y0, y1] runs of the map this player can't build on
		this.shadeFor = "";
	}
	async load() {
		const H = this.hud, G = this.game, P = G.players;
		const S = (this.S = await H.ui.screen("CoopManager"));
		H.localize(S);
		// (no emotes, voice, cash requests or remaining-monkey counts here)
		for (const n of ["EmoteManager", "EmoteSliderPanel", "EmoticButton", "PlayersButton", "MuteButton", "RequestActionButton", "CashRequestIndicator", "MonkeysRemaining", "WhiteLine1", "WhiteLine2", "Notice", "ButtonGlow", "RemoveButton"]) for (const x of S.all(n)) x.on = false;
		this.icons = [1, 2, 3, 4].map((i) => S.find(`AreaIdicators/PlayerIcon${i}`));
		this.iconSp = this.icons.map((n) => n?.img?.sp ?? null);
		this.panels = [1, 2, 3, 4].map((i) => {
			const n = S.find(`Players/Player${i}Info`);
			return n && { n, amount: S.find("GoldAmountDetail/Amount", n), give: S.find("GoldGiveBtn", n), giveTxt: S.find("GoldGiveBtn/Txt", n), active: kid(n, "CoopActiveDetail"), gone: kid(n, "CoopDisconnectedPanel") };
		});
		this.panels.forEach((p, i) => {
			if (!p) return;
			p.n.on = i < P.length;
			if (i >= P.length) return;
			S.setText(kid(p.n, "PlayerName"), P[i].name);
			const id = kid(p.n, "PlayerId");
			if (id?.img) id.img.sp = this.iconSp[i];
			const host = kid(p.n, "IsHost");
			if (host) host.on = i === 0;
			p.gone.on = false;
			p.give.on = i !== G.me;
			p.give.coopGive = i;
		});
		this.icons.forEach((n, i) => { if (n) { n.on = false; S.setText(kid(n, "NameTxt"), P[i]?.name || ""); } });
		this.slider = S.find("SliderGroup");
		this.slider.on = false;
		this.btn = S.find("SliderPanel/CoopButton");
		this.closeBtn = S.find("SliderGroup/CloseButton");
		this.board = S.find("CoopPopups/CoopMessageboardText");
		this.boardText = this.board && S.find("Animation/Text", this.board);
		this.boardIcon = this.board && S.find("Animation/PlayerIcon", this.board);
		// (ShowYourAreaOnLoadPopup: the areas and where to build, a few seconds)
		this.areasUntil = performance.now() + 6000;
		if (G.sim.coopAreas) this.say(H.str("CoopBuildZoneMessage", "Build your monkey towers in the green area"), G.me);
	}
	say(text, p = -1) { this.msgs.push({ text, p }); }
	// the screen's click; true when it took it
	click(m) {
		if (m === this.btn || (this.btn && m.p >= 0 && this.S.nodes[m.p] === this.btn)) { this.slider.on = !this.slider.on; return true; }
		if (m === this.closeBtn) { this.slider.on = false; return true; }
		if (m.coopGive !== undefined) { this.game.giveCash(m.coopGive, Math.floor(this.game.sim.purse[this.game.me])); return true; }
		return false;
	}
	// a player gone (their panel says so) / cash given (to this player: who from)
	left(p) { this.say(`${this.game.players[p]?.name || ""} ${this.hud.str("CoopPlayerLeftMessage", "has left the game")}`, p); this.shadeFor = ""; }
	given(from, to, v) { if (to === this.game.me) this.say(`+${money(v)}`, from); }
	update() {
		const { sim, me, players } = this.game, S = this.S, H = this.hud;
		players.forEach((pl, i) => {
			const P = this.panels[i];
			if (!P) return;
			const here = sim.present[i];
			P.active.on = here; P.gone.on = !here;
			S.setText(P.amount, money(sim.purse[i]));
			if (i !== me) { P.give.on = here; S.setText(P.giveTxt, `${H.str("CoopGiveCashText", "Give")} ${money(sim.purse[me])}`); }
		});
		const now = performance.now();
		// (the start, until everyone's game has loaded)
		if (this.board && sim.tick === 0 && this.game.lockstep?.waiting) {
			if (!this.waitShown) { this.waitShown = true; S.setText(this.boardText, H.str("CoopWaitingMessage", "Waiting for other players ...")); if (this.boardIcon) this.boardIcon.on = false; }
			this.board.on = true;
		} else if (this.board) {
			if (this.waitShown) { this.waitShown = false; this.board.on = false; }
			if (this.msg && now > this.msg.until) this.msg = null;
			if (!this.msg && this.msgs.length) {
				this.msg = this.msgs.shift();
				this.msg.until = now + MSG_MS;
				S.setText(this.boardText, this.msg.text);
				if (this.boardIcon?.img) { this.boardIcon.img.sp = this.iconSp[this.msg.p] ?? null; this.boardIcon.on = this.boardIcon.img.sp != null; }
			}
			this.board.on = !!this.msg;
		}
		// each player's icon on their area (at its CoopAreaMark): at the start and while placing
		this.showAreas = !!sim.coopAreas && (now < this.areasUntil || !!(H.placing || H.placingInsta || H.placingPower || H.placingItem >= 0));
		const par = this.icons[0] && S.nodes[this.icons[0].p];
		this.icons.forEach((n, i) => {
			if (!n) return;
			const a = this.showAreas && i < players.length && sim.present[i] ? sim.coopAreas.find((x) => x.player === i && x.tag) : null;
			n.on = !!a && !!par?.m;
			if (!n.on) return;
			const [ux, uy] = this.toUi(a.tag[0], a.tag[1]), m = par.m, det = m[0] * m[3] - m[1] * m[2], dx = ux - m[4], dy = uy - m[5];
			n.r[4] = (m[3] * dx - m[2] * dy) / det; n.r[5] = (m[0] * dy - m[1] * dx) / det;
		});
	}
	// sim (x, y) -> UI units (the range circle's projection: hud.js rangeLayer)
	toUi(x, y) {
		const vp = this.hud.world.vp, U = this.hud.ui, z = -y;
		return [((vp[0] * x + vp[8] * z + vp[12] + 1) / 2) * U.w, ((vp[1] * x + vp[9] * z + vp[13] + 1) / 2) * U.h];
	}
	// the runs of grid cells this player can't build on (again once a player goes)
	shadeRuns() {
		const sim = this.game.sim, key = sim.present.join();
		if (this.shade && this.shadeFor === key) return this.shade;
		const runs = [], me = this.game.me;
		for (let y = -136; y < 136; y += CELL) {
			let x0 = null;
			for (let x = -178; x <= 178; x += CELL) {
				const bad = x < 178 && !sim.inCoopArea(x + CELL / 2, y + CELL / 2, me);
				if (bad && x0 === null) x0 = x;
				else if (!bad && x0 !== null) { runs.push([x0, x, y, y + CELL]); x0 = null; }
			}
		}
		this.shadeFor = key;
		return (this.shade = runs);
	}
	// drawn under the HUD: the shade while placing
	get layer() {
		return this._layer ||= {
			visible: true,
			draw: (U) => {
				if (!this.showAreas) return;
				U.clip(null);
				U.setTex(U.G.white);
				for (const [x0, x1, y0, y1] of this.shadeRuns()) U.quad([this.toUi(x0, y1), this.toUi(x1, y1), this.toUi(x1, y0), this.toUi(x0, y0)], 0, 0, 1, 1, SHADE);
			},
		};
	}
}
