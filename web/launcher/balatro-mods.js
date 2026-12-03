// Balatro's Mods window, opened by the Mods button on Balatro in every layout
// (launcher.js openMods; loaded only when it's pressed). Mods are kept in this
// browser per account (games/balatro/mods.js); the game adds them when it starts.
import { addMod, disableAll, listMods, removeMod, setEnabled } from "/games/balatro/mods.js";

const CSS = `
/* (its own size: as tall as what's in it, never the fixed height the wide dialogs have) */
.ls-modal.bm-modal { display: flex; flex-direction: column; width: min(680px, 100%); height: auto; max-height: calc(100 * var(--lx-vh, 1vh) - 32px); overflow: hidden; }
.bm-modal > .ls-modal-head { flex: none; padding: 20px 20px 20px 28px; }
.bm-modal > .ls-modal-head h2 { font-size: 20px; }
.bm { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 30px; padding: 24px 28px 30px; }
.bm > * { flex: none; }
.bm-info { display: flex; gap: 14px; align-items: flex-start; padding: 16px 18px; border-radius: calc(14px * var(--sq, 1)); background: #4b8dff1a; box-shadow: inset 0 0 0 1px #4b8dff3d; font-size: 13.5px; line-height: 1.6; }
.bm-info svg { flex: none; margin-top: 2px; color: #8db6ff; }
.bm-info p { margin: 0; }
.bm-head { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; }
.bm-head h3 { margin: 0; font-size: 12.5px; font-weight: 800; letter-spacing: .09em; text-transform: uppercase; opacity: .72; }
.bm-count { min-width: 22px; padding: 2px 8px; border-radius: calc(10px * var(--sq, 1)); background: #ffffff1a; font-size: 12px; font-weight: 700; text-align: center; }
.bm-list { display: flex; flex-direction: column; gap: 12px; }
.bm-card { display: flex; gap: 18px; align-items: center; min-width: 0; padding: 18px 20px; border-radius: calc(16px * var(--sq, 1)); background: #ffffff0d; box-shadow: inset 0 0 0 1px #ffffff17; }
.bm-card.off .bm-ic, .bm-card.off .bm-words { opacity: .55; }
.bm-ic { flex: none; display: grid; place-items: center; width: 52px; height: 52px; border-radius: calc(14px * var(--sq, 1)); background: linear-gradient(135deg, #e5484d, #2f6fd6); color: #fff; }
.bm-words { flex: 1; min-width: 0; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 5px; }
.bm-words b { font-size: 16px; line-height: 1.3; }
.bm-words .bm-line { font-size: 13.5px; line-height: 1.5; opacity: .85; }
.bm-words .bm-meta { font-size: 12px; line-height: 1.5; opacity: .6; }
.bm-words a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.bm-acts { flex: none; display: flex; gap: 10px; align-items: center; }
.bm-acts .ls-btn { min-width: 84px; justify-content: center; }
.bm-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 30px 24px; border-radius: calc(16px * var(--sq, 1)); border: 1px dashed #ffffff2b; text-align: center; }
.bm-empty-ic { display: grid; place-items: center; width: 48px; height: 48px; margin-bottom: 4px; border-radius: 50%; corner-shape: round; background: #ffffff12; opacity: .85; }
.bm-empty b { font-size: 15px; }
.bm-empty span { font-size: 13px; line-height: 1.55; opacity: .65; max-width: 380px; }
.bm-empty .ls-btn { margin-top: 8px; }
.bm-foot { flex: none; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 18px 28px 22px; border-top: 1px solid #ffffff17; }
.bm-foot .bm-off { margin-left: auto; }
.bm-note { flex-basis: 100%; margin: 0; font-size: 13px; line-height: 1.5; }
.bm-note:empty { display: none; }
@media (max-width: 560px) {
	.bm { padding: 18px 16px 22px; gap: 24px; }
	.bm-modal > .ls-modal-head { padding-left: 16px; }
	.bm-card { flex-wrap: wrap; padding: 16px; gap: 14px; }
	.bm-acts { flex-basis: 100%; justify-content: flex-end; }
	.bm-foot { padding: 14px 16px 18px; }
}
`;

const sizeText = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

export function open({ h, btn, S, core, trigger }) {
	if (!document.getElementById("bm-css")) document.head.append(h("style", { id: "bm-css", text: CSS }));
	const account = core.boot.me.id;
	let offered = null, offerFailed = "", busy = 0;

	const note = h("p.bm-note", { role: "status" });
	const mine = h("div.bm-list"), site = h("div.bm-list");
	const input = h("input", { type: "file", accept: ".zip,.toml,.gz,.tgz,.tar", multiple: true, hidden: true });
	const offAll = btn("ls-btn.grey.bm-off", "Turn all off", () => disableAll(account).then(paint).then(() => { note.textContent = "All mods are off."; }));
	const heading = (title) => {
		const count = h("span.bm-count", { hidden: true });
		return { count, el: h("div.bm-head", null, h("h3", { text: title }), count) };
	};
	const yours = heading("Your mods"), more = heading("Mods you can add");
	const setCount = (c, n) => { c.hidden = !n; c.textContent = String(n); };
	const body = h("div.bm", null,
		h("div.bm-info", null, S.icon("alert", 18), h("p", { text: "Mods load the next time Balatro starts. Lovely mods work on their own. Most mods need Steamodded, which is at the top of the list." })),
		h("section", null, yours.el, mine),
		h("section", null, more.el, site));
	const foot = h("div.bm-foot", null, btn("ls-btn.grey", [S.icon("folder", 16), "Add a mod file"], () => { input.value = ""; input.click(); }), offAll, input, note);

	const words = (title, ...lines) => h("div.bm-words", null, h("b", { text: title }), ...lines.filter(Boolean));
	const picture = () => h("span.bm-ic", { "aria-hidden": "true" }, S.icon("puzzle", 26));
	const empty = (title, line, action) => h("div.bm-empty", null, h("span.bm-empty-ic", { "aria-hidden": "true" }, S.icon("puzzle", 22)), h("b", { text: title }), line ? h("span", { text: line }) : null, action || null);

	async function loadOffered() {
		offerFailed = "";
		offered = null;
		paint();
		try { offered = (await core.api("balatro_mods", {}, { quiet: true })).mods; }
		catch (error) { offerFailed = error.message; }
		paint();
	}

	async function addListed(m) {
		busy = m.id;
		note.textContent = `Adding ${m.title}...`;
		paint();
		try {
			const blob = await core.api("balatro_mod_file", { id: m.id }, { blob: true });
			await addMod(account, new File([blob], m.file), { id: m.id, version: m.version, title: m.title });
			note.textContent = `${m.title} was added. It loads the next time Balatro starts.`;
			busy = 0;
		} catch (error) {
			busy = 0;
			note.textContent = `Couldn't add ${m.title}: ${error.message}`;
			if (error.status === 404 || error.status === 502) return loadOffered();
		}
		paint();
	}

	// (one paint at a time, in order: two at once could leave the older list on screen)
	let queue = Promise.resolve();
	function paint() { return (queue = queue.then(draw).catch((error) => { note.textContent = error.message; })); }
	// (the mod loaders stay at the top of both lists: most mods need one of them)
	const isLoader = (m) => !!m.framework || /^steamodded/i.test(m.title || "") || /(^|[_-])(smods|steamodded)([_.-]|$)/i.test(m.file || "");
	const loadersFirst = (list) => [...list.filter(isLoader), ...list.filter((m) => !isLoader(m))];
	async function draw() {
		const have = loadersFirst(await listMods(account));
		offAll.disabled = !have.some((m) => m.enabled);
		mine.replaceChildren(...(have.length ? have.map((m) => {
			const title = m.listed?.title || m.name;
			const loader = (name) => have.some((x) => x.framework === name && x.enabled);
			const kind = m.framework ? "Mod loader" : m.needs === "steamodded" ? "Steamodded mod" : m.needs === "balamod" ? "Balamod mod" : "Lovely mod";
			const missing = m.needs === "steamodded" && !loader("steamodded") ? "Needs Steamodded on to load." : m.needs === "balamod" && !loader("balamod") ? "Needs Balamod on to load." : "";
			const state = `${kind}. ${missing || (m.enabled ? "On." : "Off.")}`;
			const toggle = btn("ls-btn.small" + (m.enabled ? ".green" : ".grey"), m.enabled ? "On" : "Off", () => setEnabled(m, !m.enabled).then(paint));
			toggle.setAttribute("aria-pressed", String(!!m.enabled));
			toggle.setAttribute("aria-label", `${title}: ${m.enabled ? "on" : "off"}`);
			return h("div.bm-card" + (m.enabled ? "" : ".off"), null, picture(), words(title, h("span.bm-line", { text: state })),
				h("div.bm-acts", null, toggle, btn("ls-btn.small.grey", "Remove", () => removeMod(m.key).then(paint))));
		}) : [empty("No mods added yet", "Add one from the list below, or use a mod file of your own.")]));
		setCount(yours.count, have.length);
		setCount(more.count, offered?.length || 0);

		if (offerFailed) site.replaceChildren(empty("Couldn't load the mod list", offerFailed, btn("ls-btn.small", "Try again", loadOffered)));
		else if (!offered) site.replaceChildren(empty("Loading the mod list..."));
		else if (!offered.length) site.replaceChildren(empty("No mods are listed yet", "You can still add a mod file of your own."));
		else site.replaceChildren(...loadersFirst(offered).map((m) => {
			const got = have.find((x) => x.listed?.id === m.id);
			const update = got && got.listed.version !== m.version;
			const label = busy === m.id ? "Adding..." : update ? "Update" : got ? "Added" : "Add";
			const add = btn("ls-btn" + (got && !update ? ".grey" : ""), label, () => addListed(m));
			add.disabled = !!busy || (!!got && !update);
			add.setAttribute("aria-label", `${label} ${m.title}`);
			return h("div.bm-card", null, picture(), words(m.title, m.about ? h("span.bm-line", { text: m.about }) : null,
				h("span.bm-meta", null, `By ${m.author} \u00b7 ${m.license} \u00b7 ${sizeText(m.size)} \u00b7 `, h("a", { href: m.source, target: "_blank", rel: "noopener noreferrer", text: "Source" }))), h("div.bm-acts", null, add));
		}));
	}

	input.addEventListener("change", async () => {
		for (const file of input.files || []) {
			try {
				const mod = await addMod(account, file);
				const have = await listMods(account);
				const without = mod.needs && !have.some((x) => x.framework === mod.needs);
				note.textContent = without ? `${mod.name} was added. It needs ${mod.needs === "steamodded" ? "Steamodded" : "Balamod"} too.` : `${mod.name} was added. It loads the next time Balatro starts.`;
			} catch (error) {
				note.textContent = `Couldn't add ${file.name}: ${error.message}`;
			}
		}
		paint();
	});

	const dialog = S.manage.modal("Balatro mods", body, { onClose: () => trigger?.focus?.({ preventScroll: true }) });
	dialog.card.classList.add("bm-modal");
	dialog.card.append(foot); // (under the part that scrolls, so its buttons are always in reach)
	loadOffered();
	setTimeout(() => dialog.card.querySelector(".bm button")?.focus({ preventScroll: true }), 50);
}
