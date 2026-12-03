// YARG's Songs window, opened by the Songs button on YARG in every layout
// (launcher.js openSongs; loaded only when it's pressed). Songs download into
// this browser, per account, before the game starts; the game reads them when it
// does. The list comes from the owner's Drive folder (server/yargsongs.js), and
// players can add their own files too.
import { openSongStore } from "/games/guitarhero/play/songs.js";
import { unpackSong } from "/games/guitarhero/play/songpack.js";
import { midiKey } from "/games/guitarhero/play/midi.js";
import { perfChoice, perfKey } from "/games/guitarhero/play/perf.js";

const CSS = `
.ls-modal.ys-modal { display: flex; flex-direction: column; width: min(720px, 100%); height: calc(100 * var(--lx-vh, 1vh) - 32px); max-height: 760px; overflow: hidden; }
.ys-modal > .ls-modal-head { flex: none; padding: 20px 20px 14px 28px; }
.ys-modal > .ls-modal-head h2 { font-size: 20px; }
.ys-modal > :not(.ys) { flex: none; }
/* (the search is the dialog's 2nd child, which the shared modal rule turns into a scrolling body: undo that here) */
.ls-modal.ys-modal > .ys-top { flex: none; min-height: max-content; overflow: visible; }
.ys-top { flex: none; min-height: max-content; display: flex; gap: 10px; align-items: center; padding: 0 28px 14px; }
.ys-top input { flex: 1; min-width: 0; padding: 11px 14px; border: 0; border-radius: calc(12px * var(--sq, 1)); background: #ffffff12; box-shadow: inset 0 0 0 1px #ffffff1f; color: inherit; font: inherit; }
.ys { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding: 4px 28px 22px; }
.ys > * { flex: none; }
.ys h3 { margin: 14px 0 4px; font-size: 12.5px; font-weight: 800; letter-spacing: .09em; text-transform: uppercase; opacity: .72; }
.ys-row { display: flex; gap: 14px; align-items: center; padding: 12px 16px; border-radius: calc(14px * var(--sq, 1)); background: #ffffff0d; box-shadow: inset 0 0 0 1px #ffffff17; }
.ys-words { flex: 1; min-width: 0; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 3px; }
.ys-words b { font-size: 14.5px; line-height: 1.35; }
.ys-words span { font-size: 12px; opacity: .6; }
.ys-row .ls-btn { flex: none; min-width: 92px; justify-content: center; }
.ys-empty { padding: 22px; border-radius: calc(14px * var(--sq, 1)); border: 1px dashed #ffffff2b; text-align: center; font-size: 13.5px; line-height: 1.55; opacity: .75; }
.ys-foot { flex: none; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 14px 28px 20px; border-top: 1px solid #ffffff17; }
.ys-foot .ys-all { margin-left: auto; }
.ys-note { flex-basis: 100%; margin: 0; font-size: 13px; line-height: 1.5; }
.ys-note:empty { display: none; }
@media (max-width: 560px) {
	.ys-top, .ys { padding-left: 16px; padding-right: 16px; }
	.ys-modal > .ls-modal-head { padding-left: 16px; }
	.ys-foot { padding: 12px 16px 16px; }
}
`;

const SHOWN = 100;
const sizeText = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const titleOf = (name) => name.replace(/\.(zip|sng|ch)$/i, "");
// (a song folder's name is shown as it is)
const labelOf = (song) => (song.parts ? song.name : titleOf(song.name));

// (kept outside the window: closing it doesn't stop downloads, and reopening shows them)
const queue = [];
let working = null, changed = () => {}, last = "";

export async function open({ h, btn, S, core, trigger }) {
	if (!document.getElementById("ys-css")) document.head.append(h("style", { id: "ys-css", text: CSS }));
	const store = await openSongStore("mcweb-guitarhero-songs-" + core.boot.me.id);
	let library = null, failed = "";

	/** Saves one download's songs under their own prefix, all or nothing. */
	async function save(prefix, label, files) {
		await store.remove(prefix);
		read.delete(prefix + ".library");
		try {
			for (const f of files) await store.put(prefix + f.path, new File([f.bytes], f.path.split("/").pop()));
			await store.put(prefix + ".library", new Blob([JSON.stringify({ label, bytes: files.reduce((n, f) => n + f.bytes.length, 0) })]));
		} catch (error) {
			await store.remove(prefix);
			throw error?.name === "QuotaExceededError" ? new Error("This browser has no room for it.") : error;
		}
	}

	const fetchFile = async (body) => new Uint8Array(await (await core.api("yarg_song_file", body, { blob: true })).arrayBuffer());

	/** A library song's files: a zip or .sng unpacked, or a Drive song folder's files one by one. */
	async function download(song) {
		if (!song.parts) return unpackSong(song.name, await fetchFile({ id: song.id }));
		const folder = song.name.replace(/[\\/]/g, "_").replace(/^\.+$/, "song");
		const files = [];
		for (const part of song.parts) files.push({ path: `${folder}/${part}`, bytes: await fetchFile({ id: song.id, part }) });
		return files;
	}

	async function work() {
		if (working) return;
		let done = 0, errors = 0, failure = "";
		while (queue.length) {
			working = queue.shift();
			last = `Downloading ${labelOf(working)}${queue.length ? ` (${queue.length} more waiting)` : ""}...`;
			changed();
			try {
				await save(`library/${working.id}/`, labelOf(working), await download(working));
				done++;
			} catch (error) {
				errors++;
				failure = last = `Couldn't add ${labelOf(working)}: ${error.message}`;
				if (/no room/.test(error.message)) queue.length = 0;
				changed();
			}
			working = null;
		}
		if (errors) last = [done ? `${done} added.` : "", failure, errors > 1 ? `${errors - 1} more failed.` : ""].filter(Boolean).join(" ");
		else if (done) last = `${done === 1 ? "The song was" : `${done} songs were`} added. ${done === 1 ? "It's" : "They're"} in the game the next time it starts.`;
		changed();
	}

	function add(songs) {
		navigator.storage?.persist?.().catch(() => {});
		const waiting = new Set(queue.map((q) => q.id));
		for (const song of songs) if (working?.id !== song.id && !waiting.has(song.id)) queue.push(song);
		changed();
		work();
	}

	const read = new Map(); // (each song's details are read once)
	async function installed() {
		const keys = await store.keys();
		const out = [];
		for (const key of keys.filter((k) => k.endsWith("/.library"))) {
			if (!read.has(key)) read.set(key, JSON.parse(await (await store.get(key)).text()));
			out.push({ prefix: key.slice(0, -".library".length), ...read.get(key) });
		}
		return out.sort((a, b) => a.label.localeCompare(b.label));
	}

	const search = h("input", { type: "search", placeholder: "Search songs", "aria-label": "Search songs" });
	const body = h("div.ys");
	const note = h("p.ys-note", { role: "status" });
	const input = h("input", { type: "file", accept: ".zip,.sng,.ch", multiple: true, hidden: true });
	// (a whole big library is far more than a browser should take by accident)
	const addAll = btn("ls-btn.ys-all", "Add all", () => {
		const bytes = toAdd.reduce((n, s) => n + s.size, 0);
		if ((toAdd.length > 200 || bytes > 2e9) && !confirm(`Download ${toAdd.length} songs (${sizeText(bytes)}) into this browser? That can take a long time and a lot of space.`)) return;
		add(toAdd);
	});
	const stop = btn("ls-btn.grey", "Stop downloads", () => { queue.length = 0; changed(); });
	const folderInput = h("input", { type: "file", multiple: true, hidden: true });
	folderInput.webkitdirectory = true;
	const pick = (el) => () => { el.value = ""; el.click(); };
	// A MIDI keyboard for Pro Keys. Turning it on here asks the browser's permission.
	const midiSetting = midiKey(core.boot.me.id);
	const midiOn = () => localStorage.getItem(midiSetting) === "1";
	const midi = btn("ls-btn.grey", "", async () => {
		if (midiOn()) {
			localStorage.removeItem(midiSetting);
			last = "MIDI keyboard is off.";
		} else if (!navigator.requestMIDIAccess) {
			last = "This browser can't use MIDI keyboards. Use Chrome or Edge.";
		} else {
			try {
				const access = await navigator.requestMIDIAccess();
				localStorage.setItem(midiSetting, "1");
				const names = [...access.inputs.values()].map((i) => i.name).filter(Boolean);
				last = names.length ? `MIDI keyboard is on: ${names.join(", ")}. It's used for Pro Keys the next time the game starts.`
					: "MIDI is on, but no keyboard is plugged in yet. Plug it in any time.";
			} catch {
				last = "The browser didn't allow MIDI. Allow it in the site's settings, then try again.";
			}
		}
		draw();
	});
	// How hard YARG tries: automatic picks by the device; a Chromebook can force the light settings.
	const GRAPHICS = { auto: "Auto", low: "Light", normal: "Full" };
	const graphics = btn("ls-btn.grey", "", () => {
		const next = { auto: "low", low: "normal", normal: "auto" }[perfChoice()];
		try { if (next === "auto") localStorage.removeItem(perfKey); else localStorage.setItem(perfKey, next); } catch {}
		last = `Graphics: ${GRAPHICS[next]}. It applies the next time the game starts.`;
		draw();
	});
	const foot = h("div.ys-foot", null, midi, graphics, btn("ls-btn.grey", [S.icon("folder", 16), "Add my own files"], pick(input)), btn("ls-btn.grey", "Add a song folder", pick(folderInput)), stop, addAll, input, folderInput, note);

	let have = [], toAdd = [];
	const row = (title, line, action) => h("div.ys-row", null, h("div.ys-words", null, h("b", { text: title }), line ? h("span", { text: line }) : null), action);
	const empty = (words) => h("div.ys-empty", { text: words });

	function draw() {
		const find = search.value.trim().toLowerCase();
		const matches = (words) => !find || words.toLowerCase().includes(find);
		const got = new Set(have.map((s) => s.prefix));
		const waitingIds = new Set(queue.map((q) => q.id));
		const mine = have.filter((s) => matches(s.label));
		const offered = (library?.songs || []).filter((s) => !got.has(`library/${s.id}/`) && matches(`${s.name} ${s.folder}`));
		toAdd = offered;
		const parts = [h("h3", { text: `Your songs (${have.length})` })];
		parts.push(...(mine.length ? mine.slice(0, SHOWN).map((s) => row(s.label, sizeText(s.bytes),
			btn("ls-btn.small.grey", "Remove", () => store.remove(s.prefix).then(refresh)))) : [empty(have.length ? "None of your songs match." : "No songs yet.")]));
		if (mine.length > SHOWN) parts.push(empty(`${mine.length - SHOWN} more. Search to find them.`));
		parts.push(h("h3", { text: library?.songs.length ? `Library (${offered.length} to add)` : "Library" }));
		if (failed) parts.push(empty(failed), btn("ls-btn.small", "Try again", load));
		else if (!library) parts.push(empty("Loading the song library..."));
		else if (!library.ready) parts.push(empty(library.unbuilt ? "The song list hasn't been built yet. An admin builds it in Admin, under Site. You can still add your own files." : "The song library isn't set up yet. You can still add your own files."));
		else if (!offered.length) parts.push(empty(library.songs.length ? (find ? "No songs match." : "You have every song in the library.") : "The library is empty."));
		else parts.push(...offered.slice(0, SHOWN).map((s) => {
			const busy = working?.id === s.id, waiting = waitingIds.has(s.id);
			const button = btn("ls-btn.small", busy ? "Adding..." : waiting ? "Waiting" : "Add", () => add([s]));
			button.disabled = busy || waiting;
			button.setAttribute("aria-label", `Add ${labelOf(s)}`);
			return row(labelOf(s), [s.folder, sizeText(s.size)].filter(Boolean).join(" · "), button);
		}));
		if (offered.length > SHOWN) parts.push(empty(`${offered.length - SHOWN} more. Search to find them.`));
		if (library?.cut) parts.push(empty("The library is too large to list in full."));
		const top = body.scrollTop;
		body.replaceChildren(...parts);
		body.scrollTop = top;
		const total = toAdd.reduce((n, s) => n + s.size, 0);
		addAll.hidden = !toAdd.length;
		addAll.textContent = `Add all ${toAdd.length} (${sizeText(total)})`;
		stop.hidden = !queue.length;
		graphics.textContent = `Graphics: ${GRAPHICS[perfChoice()]}`;
		midi.textContent = midiOn() ? "MIDI keyboard: On" : "Use a MIDI keyboard";
		midi.setAttribute("aria-pressed", String(midiOn()));
		note.textContent = last;
	}

	async function refresh() {
		have = await installed();
		draw();
	}

	async function load() {
		failed = "";
		library = null;
		draw();
		try { library = await core.api("yarg_songs", {}, { quiet: true }); }
		catch (error) { failed = error.message; }
		draw();
	}

	search.addEventListener("input", draw);
	input.addEventListener("change", async () => {
		for (const file of input.files || []) {
			try {
				last = `Adding ${file.name}...`;
				draw();
				await save(`own/${file.name}/`, titleOf(file.name), await unpackSong(file.name, new Uint8Array(await file.arrayBuffer())));
				last = `${titleOf(file.name)} was added. It's in the game the next time it starts.`;
			} catch (error) {
				last = `Couldn't add ${file.name}: ${error.message}`;
			}
			await refresh();
		}
	});

	// An unzipped song folder (or a folder of them) from this device.
	folderInput.addEventListener("change", async () => {
		const files = [...folderInput.files].filter((f) => /\.(chart|mid|ini|ogg|opus|mp3|wav|mogg|dta|png|jpe?g)$/i.test(f.name));
		const name = folderInput.files[0]?.webkitRelativePath.split("/")[0];
		if (!name) return;
		const prefix = `own/${name}/`;
		try {
			if (!files.some((f) => /(notes\.mid|\.chart|songs\.dta)$/i.test(f.name))) throw new Error("There's no song chart in that folder.");
			last = `Adding ${name}...`;
			draw();
			await store.remove(prefix);
			try {
				for (const f of files) await store.put(prefix + f.webkitRelativePath, f);
				await store.put(prefix + ".library", new Blob([JSON.stringify({ label: name, bytes: files.reduce((n, f) => n + f.size, 0) })]));
			} catch (error) {
				await store.remove(prefix);
				throw error?.name === "QuotaExceededError" ? new Error("This browser has no room for it.") : error;
			}
			last = `${name} was added. It's in the game the next time it starts.`;
		} catch (error) {
			last = `Couldn't add ${name}: ${error.message}`;
		}
		await refresh();
	});

	const dialog = S.manage.modal("YARG songs", h("div.ys-top", null, search), { onClose: () => { changed = () => {}; trigger?.focus?.({ preventScroll: true }); } });
	dialog.card.classList.add("ys-modal");
	dialog.card.append(body, foot);
	// (the list is redrawn as downloads move on; songs are re-read when one finishes)
	changed = () => { refresh().catch((error) => { note.textContent = error.message; }); };
	await refresh();
	load();
	setTimeout(() => search.focus({ preventScroll: true }), 50);
}
