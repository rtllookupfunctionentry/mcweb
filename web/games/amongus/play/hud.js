// The HTML parts of the screen over the game canvas: the menu (name, host,
// join by code) and short messages. The lobby's own screen is lobbyui.js,
// its wardrobe customize.js; the settings button and its menu menu.js.
import { NAME_MAX } from "./players.js";
import { CODE_LENGTH, cleanCode } from "./net.js";

const el = (tag, props = {}, ...kids) => {
	const e = Object.assign(document.createElement(tag), props);
	for (const k of kids) if (k != null) e.append(k);
	return e;
};

export class Hud {
	constructor(A) {
		this.A = A;
		this.root = el("div", { className: "hud" });
		document.body.append(this.root);
		this.buildMenu();
		this.toastEl = el("div", { className: "toast panel", hidden: true });
		this.root.append(this.toastEl);
	}

	// ---- menu ----
	buildMenu() {
		this.nameIn = el("input", { maxLength: NAME_MAX, placeholder: "Your name", autocomplete: "off", spellcheck: false });
		this.codeIn = el("input", { maxLength: CODE_LENGTH, placeholder: "CODE", autocomplete: "off", spellcheck: false });
		this.codeIn.addEventListener("input", () => { this.codeIn.value = cleanCode(this.codeIn.value).slice(0, CODE_LENGTH); });
		this.hostBtn = el("button", { className: "btn go", textContent: "Host a game" });
		this.joinBtn = el("button", { className: "btn", textContent: "Join" });
		this.menuMsg = el("div", { className: "msg" });
		this.menu = el("div", { className: "menu", hidden: true },
			el("div", { className: "box panel" },
				el("h1", { className: "outlined", textContent: "Among Us" }),
				el("div", { className: "label", textContent: "Name" }), this.nameIn,
				this.hostBtn,
				el("div", { className: "label", textContent: "Join a friend with their code" }),
				el("div", { className: "row" }, this.codeIn, this.joinBtn),
				this.menuMsg));
		this.codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") this.joinBtn.click(); });
		this.root.append(this.menu);
	}

	showMenu({ name, code, onHost, onJoin }) {
		this.hideAll();
		this.menu.hidden = false;
		this.nameIn.value = name || "";
		if (code) this.codeIn.value = cleanCode(code).slice(0, CODE_LENGTH);
		this.menuBusy(false);
		this.hostBtn.onclick = () => onHost(this.nameIn.value);
		this.joinBtn.onclick = () => {
			const c = cleanCode(this.codeIn.value);
			if (c.length !== CODE_LENGTH) return this.menuStatus(`A code is ${CODE_LENGTH} letters.`, true);
			onJoin(c, this.nameIn.value);
		};
		(this.nameIn.value ? this.codeIn : this.nameIn).focus();
	}

	menuStatus(text, error = false) {
		this.menuMsg.textContent = text || "";
		this.menuMsg.classList.toggle("err", !!error);
	}

	menuBusy(busy, text) {
		for (const b of [this.hostBtn, this.joinBtn, this.nameIn, this.codeIn]) b.disabled = busy;
		if (text !== undefined) this.menuStatus(text);
	}

	// ---- lobby and game (drawn by the game; Leave is in its menu) ----
	showLobby() { this.hideAll(); }
	showGame() { this.hideAll(); }

	toast(text, ms = 2200) {
		clearTimeout(this.toastTimer);
		this.toastEl.textContent = text;
		this.toastEl.hidden = false;
		this.toastTimer = setTimeout(() => { this.toastEl.hidden = true; }, ms);
	}

	hideAll() {
		this.menu.hidden = true;
	}
}
