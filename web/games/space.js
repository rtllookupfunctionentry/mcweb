// Help under a game page's install status (#runtime-status), for every game page:
//  - "Not enough space" / "ran out of storage": what each game loaded on this site uses, and numbered steps to fix it.
//  - A game file that changed while being read (still downloading, or syncing from Google Drive): what to do.
//  - "Reading <file>…" for a long time: the same likely cause, said early.
// Page code only sets the status text; this watches it, so no game's installer needs to know about it.
(() => {
  "use strict";
  const GAMES = [
    ["horizon", "Minecraft: Horizon"], ["terraria", "Terraria"], ["stardew", "Stardew Valley"], ["brotato", "Brotato"],
    ["escapists2", "The Escapists 2"], ["peak", "PEAK"], ["gettingoverit", "Getting Over It"],
    ["amongus", "Among Us"], ["stickfight", "Stick Fight"], ["btd6", "Bloons TD 6"], ["gardendless", "Gardendless"], ["fnaf1", "Five Nights at Freddy's"], ["fnaf2", "Five Nights at Freddy's 2"], ["fnaf3", "Five Nights at Freddy's 3"], ["fnaf4", "Five Nights at Freddy's 4"], ["fnaf4he", "FNaF 4: Halloween Edition"], ["fnafworld", "FNaF World"], ["fnafsl", "Sister Location"], ["fnafucn", "Ultimate Custom Night"], ["angrybirds", "Angry Birds"], ["angrybirdsspace", "Angry Birds Space"], ["angrybirdsstarwars", "Angry Birds Star Wars"], ["angrybirdsstarwars2", "Angry Birds Star Wars II"], ["angrybirdsgo", "Angry Birds Go!"], ["balatro", "Balatro"], ["landlord", "Luck be a Landlord"], ["badpiggies", "Bad Piggies"], ["guitarhero", "YARG"], ["domekeeper", "Dome Keeper"], ["cookieclicker", "Cookie Clicker"], ["henrystickmin", "The Henry Stickmin Collection"],
  ];
  const here = (location.pathname.match(/^\/games\/([\w-]+)\//) || [])[1] || "";
  const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  const el = (tag, attrs = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (k === "text") node.textContent = v; else node.setAttribute(k, v);
    node.append(...kids.filter((k) => k != null));
    return node;
  };

  /** Each game loaded on this site, with its install size where its page recorded one; the Java edition by its caches. */
  async function loaded() {
    const names = await caches.keys().catch(() => []);
    const out = [];
    for (const [id, name] of GAMES) {
      let bytes = null;
      if (names.includes(`${id}-meta`)) {
        try {
          const res = await (await caches.open(`${id}-meta`)).match(`/games/${id}/__install.json`);
          const meta = res ? await res.json() : null;
          if (meta) bytes = Number(meta.bytes) || 0;
        } catch {}
      }
      const any = bytes !== null || names.some((n) => n.startsWith(`${id}-`) && n !== `${id}-meta`);
      if (any) out.push({ id, name, bytes });
    }
    if (names.some((n) => /^minecraft-(build|files|framework|runtime)/.test(n))) out.push({ id: "minecraft", name: "Minecraft (Java)", bytes: null, href: "/" });
    return out.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
  }

  async function spacePanel() {
    const est = await navigator.storage?.estimate?.().catch(() => null);
    const games = (await loaded()).filter((g) => g.id !== here);
    const used = est ? est.usage : 0;
    // Little in use but no room: the device's disk is what's full (Chrome lets a site use only part of the free disk).
    const deviceFull = est && used < 1.5e9;
    const box = el("div", { class: "space-help", role: "note" });
    box.append(el("b", { text: "How to make room" }));
    const steps = el("ol");
    if (games.length) {
      const li = el("li", {}, "Remove a game you don't play right now. Open it, press ", el("b", { text: "More" }), " at the bottom, then ",
        el("b", { text: "REMOVE FROM THIS BROWSER" }), ". Loaded on this site:");
      const list = el("ul", { class: "space-games" });
      for (const g of games) {
        list.append(el("li", {}, el("a", { href: g.href || `/games/${g.id}/#free-space` , text: g.name }), g.bytes ? ` ${size(g.bytes)}` : ""));
      }
      li.append(list);
      steps.append(li);
    }
    steps.append(el("li", {}, deviceFull
      ? "This device's disk is nearly full, and the browser only gives a site part of the free space. Free up disk space (Downloads, old videos and installers, the Recycle Bin or Trash). You can delete the game file itself once it's loaded."
      : "Free up disk space on this device (Downloads, old videos and installers, the Recycle Bin or Trash): the browser gives a site only part of the free space."));
    steps.append(el("li", {}, "Use a normal window: Incognito, Private and Guest windows get very little space."));
    steps.append(el("li", {}, "Load the game file again."));
    box.append(steps);
    if (used) box.append(el("p", { class: "space-note", text: `This site uses ${size(used)} in this browser.` }));
    return box;
  }

  function changedPanel() {
    const box = el("div", { class: "space-help", role: "note" });
    box.append(el("b", { text: "The game file changed while it was being read" }));
    box.append(el("ol", {},
      el("li", { text: "It was still downloading or syncing (Google Drive does this). Wait until it has fully downloaded." }),
      el("li", { text: "Copy it to a normal folder on this device, like Downloads (not a Google Drive or OneDrive folder)." }),
      el("li", { text: "Reload this page, then load the copy." })));
    return box;
  }

  function slowPanel() {
    const box = el("div", { class: "space-help", role: "note" });
    box.append(el("b", { text: "Still reading the file?" }));
    box.append(el("p", { text: "Reading the start of a game file takes a moment. If this doesn't move, the file is probably still downloading or syncing from Google Drive. Wait for it to finish, copy it to Downloads, reload this page and load the copy." }));
    return box;
  }

  function watch() {
    const status = document.getElementById("runtime-status");
    if (!status) return;
    let shown = null, slowTimer = 0, last = "";
    const clear = () => { shown?.remove(); shown = null; };
    const show = (node) => { clear(); shown = node; status.after(node); };
    const check = async () => {
      const text = status.textContent || "";
      if (text === last) return;
      last = text;
      clearTimeout(slowTimer);
      if (/not enough space|ran out of storage|out of space|quota/i.test(text)) {
        const panel = await spacePanel();
        if (status.textContent === text) show(panel);
      } else if (/state cached in an interface object|changed since it was read|NotReadableError|could not be read/i.test(text)) {
        show(changedPanel());
      } else if (/^Reading .+…$/.test(text)) {
        clear();
        slowTimer = setTimeout(() => { if (status.textContent === text) show(slowPanel()); }, 20000);
      } else {
        clear();
      }
    };
    new MutationObserver(check).observe(status, { childList: true, characterData: true, subtree: true });
    check();
  }

  // A link from another game's space help: open this page's More panel, where REMOVE FROM THIS BROWSER is.
  function openMore() {
    if (location.hash !== "#free-space") return;
    const more = document.querySelector('details[id$="-more"]');
    if (more) { more.open = true; more.scrollIntoView({ block: "center" }); }
  }

  const style = el("style", { text: `.space-help{margin:10px 0 4px;padding:10px 12px;border-radius:calc(10px * var(--sq, 1));background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);font-size:.9em;line-height:1.45}
.space-help ol{margin:6px 0 0;padding-left:20px}.space-help li{margin:4px 0}.space-help ul{margin:4px 0 0;padding-left:18px}
.space-help a{color:inherit;text-decoration:underline}.space-help .space-note{margin:8px 0 0;opacity:.75}.space-help p{margin:6px 0 0}` });
  // (page chrome, not the game) The header's logo fades in once it has loaded instead of drawing in
  // pieces (site.css .gp-img-wait); never held back more than 3 s, whatever happens.
  function fadeLogo() {
    for (const img of document.querySelectorAll("img.hero-logo")) {
      if (img.complete) continue;
      const done = () => { clearTimeout(timer); img.classList.remove("gp-img-wait"); };
      const timer = setTimeout(done, 3000);
      img.classList.add("gp-img-wait");
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
    }
  }

  const start = () => { document.head.append(style); watch(); openMore(); fadeLogo(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();

// ---- Every game page: drop the game file anywhere, keep installs, install from the site ----
//  - Drag the game file over the page and drop it anywhere: it loads as if picked with LOAD GAME FILE.
//  - Loading a game asks the browser to keep this site's storage (navigator.storage.persist), so it
//    isn't cleared when the device runs low on space (the usual "I have to load it again").
//  - Games whose files the site hosts (functions/api/files/, tools/host-files.mjs): an INSTALL button
//    downloads the file from the site and hands it to the page's own installer, as if it had been
//    picked. The launcher's Install button opens the page with #install, which starts it at once.
(() => {
  "use strict";
  const here = (location.pathname.match(/^\/games\/([\w-]+)\//) || [])[1] || "";
  const keep = () => { try { navigator.storage?.persist?.().catch(() => {}); } catch {} };
  // ---- a download in progress, kept in this browser (IndexedDB "lx-downloads") ----
  // Each 8 MB piece is saved as it comes, so a closed tab or a crash carries on from where it
  // stopped next time. Pieces are for one version of the file (its etag); they're cleared once
  // the game is installed, and pieces older than a week are dropped. The launcher reads the same
  // store to say "stopped at 40%" (launcher.js partialDownloads).
  const DL = (() => {
    const WEEK = 7 * 24 * 3600_000;
    let dbp = null;
    const open = () => (dbp ||= new Promise((ok, no) => {
      const r = indexedDB.open("lx-downloads", 1);
      r.onupgradeneeded = () => { const st = r.result.createObjectStore("parts", { keyPath: "k" }); st.createIndex("game", "game"); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    }));
    const tx = async (mode, fn) => { const db = await open(); return new Promise((ok, no) => { const t = db.transaction("parts", mode); const out = fn(t.objectStore("parts")); t.oncomplete = () => ok(out?.result); t.onerror = t.onabort = () => no(t.error); }); };
    return {
      async parts(game, etag) {
        const all = (await tx("readonly", (st) => st.index("game").getAll(game))) || [];
        const good = all.filter((p) => p.etag === etag && Date.now() - p.at < WEEK).sort((a, b) => a.i - b.i);
        const run = [];
        for (const p of good) { if (p.i !== run.length) break; run.push(p); }
        if (run.length !== all.length) { await this.clear(game); for (const p of run) await this.put(p); }
        return run;
      },
      put: (p) => tx("readwrite", (st) => st.put(p)),
      clear: (game) => tx("readwrite", (st) => { const r = st.index("game").openKeyCursor(IDBKeyRange.only(game)); r.onsuccess = () => { const c = r.result; if (c) { st.delete(c.primaryKey); c.continue(); } }; }),
    };
  })();
  const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`);

  function start() {
    const input = document.getElementById("game-file-input");
    const loadBtn = document.getElementById("load-game-file");
    if (!here || !input || !loadBtn) return;
    const gameName = document.querySelector("img.hero-logo")?.alt || document.title.replace(/\s*[·|-].*$/, "") || "the game";
    const status = document.getElementById("runtime-status");
    const bar = document.getElementById("runtime-progress");
    const barFill = document.getElementById("runtime-progress-bar");
    const barLabel = document.getElementById("runtime-progress-label");
    const playing = () => !!document.body.dataset.gameActive && document.body.dataset.gameActive !== "false";
    input.addEventListener("change", keep);
    let busy = false, ctl = null;

    // Hands a file to the page as if it had been picked with LOAD GAME FILE.
    const give = (file) => {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const exts = (input.getAttribute("accept") || "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => s.startsWith("."));
    const fits = (f) => !exts.length || exts.some((e) => f.name.toLowerCase().endsWith(e));

    // ---- drop anywhere ----
    const veil = document.createElement("div");
    veil.className = "gp-drop";
    veil.setAttribute("aria-hidden", "true");
    const box = document.createElement("div");
    box.className = "gp-drop-box";
    box.innerHTML = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
    const big = document.createElement("b");
    big.textContent = `Drop to load ${gameName}`;
    const small = document.createElement("span");
    small.textContent = exts.length ? `${exts.join(" or ")} file` : "";
    box.append(big, small);
    veil.append(box);
    document.body.append(veil);
    let depth = 0;
    const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    const can = () => !loadBtn.disabled && !playing() && !busy;
    addEventListener("dragenter", (e) => { if (!isFiles(e) || !can()) return; e.preventDefault(); depth++; veil.classList.add("on"); });
    addEventListener("dragover", (e) => { if (!isFiles(e) || !can()) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
    addEventListener("dragleave", (e) => { if (!isFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) veil.classList.remove("on"); });
    addEventListener("drop", (e) => {
      depth = 0;
      veil.classList.remove("on");
      if (e.defaultPrevented || !isFiles(e) || !can()) return; // (a page with its own drop target had it)
      e.preventDefault();
      const file = [...e.dataTransfer.files].find(fits);
      if (!file) { if (status) status.textContent = `That isn't ${gameName}'s game file (${exts.join(" or ")}). Drop that one instead.`; return; }
      give(file);
    });

    // ---- install from the site ----
    fetch("/api/files/index.json", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((idx) => { const entry = idx?.games?.[here]; if (entry) hosted(entry); });

    function hosted(entry) {
      const btn = document.createElement("button");
      btn.id = "install-from-site";
      btn.type = "button";
      btn.className = "mc-button mc-button-green mc-button-big gp-host";
      const play = document.querySelector(".gp-play");
      const update = document.getElementById("update-needed");
      if (play) play.after(btn); else loadBtn.before(btn);
      // A note in "Get the game": no file needed; and the footer no longer says the game isn't hosted.
      const help = document.querySelector(".step-get h2");
      if (help && !document.querySelector(".gp-host-note")) {
        const note = document.createElement("p");
        note.className = "gp-host-note";
        note.textContent = `Easiest: press INSTALL. ${gameName} comes straight from this site (${mb(entry.size)}), no game file needed. Or load your own file with LOAD GAME FILE.`;
        help.after(note);
      }
      for (const p of document.querySelectorAll(".site-footer .credit span")) if (/not hosted here/i.test(p.textContent)) p.textContent = "Hosted on this site with the permission of its makers, and unpacked in your browser.";
      const installed = () => !!play && !play.disabled && !play.hidden;
      const needsUpdate = () => !!update && !update.hidden;
      let partial = 0, cleared = false;
      DL.parts(here, entry.etag).then((p) => { partial = p.reduce((n, x) => n + x.blob.size, 0); sync(); }).catch(() => {});
      const sync = () => {
        if (busy) return;
        // (installed: a finished download's saved pieces aren't needed any more)
        if (installed() && !needsUpdate() && !cleared) { cleared = true; partial = 0; DL.clear(here).catch(() => {}); }
        btn.textContent = partial ? "RESUME" : needsUpdate() ? "UPDATE" : "INSTALL";
        btn.hidden = installed() && !needsUpdate();
        // (while the page's own installer runs, its progress bar is up: no second install)
        btn.disabled = !!bar && !bar.hidden;
      };
      const watch = new MutationObserver(sync);
      for (const n of [play, update, bar].filter(Boolean)) watch.observe(n, { attributes: true, attributeFilter: ["disabled", "hidden"] });
      sync();
      btn.addEventListener("click", () => (busy ? ctl?.abort() : go()));
      // (from the launcher's Install button: start straight away)
      if (location.hash === "#install") {
        history.replaceState(null, "", location.pathname + location.search);
        setTimeout(() => { if (!btn.hidden && !btn.disabled) go(); }, 300);
      }

      async function go() {
        if (busy) return;
        keep();
        busy = true;
        ctl = new AbortController();
        btn.textContent = "CANCEL";
        loadBtn.disabled = true;
        const was = status?.textContent;
        const show = (got) => {
          if (status) status.textContent = `Downloading ${gameName} from the site… ${mb(got)} of ${mb(entry.size)}`;
          if (bar) bar.hidden = false;
          if (barFill) barFill.style.width = `${(got / entry.size) * 100}%`;
          if (barLabel) { barLabel.hidden = false; barLabel.textContent = `${Math.floor((got / entry.size) * 100)}%`; }
        };
        show(0);
        let file = null;
        try {
          file = await download(entry, show, ctl.signal);
        } catch (e) {
          if (status) status.textContent = ctl.signal.aborted ? (was || "") : `The download stopped: ${e.message || e}. Press RESUME to carry on from where it got to.`;
        } finally {
          busy = false;
          loadBtn.disabled = false;
          if (bar) bar.hidden = true;
          if (barLabel) barLabel.hidden = true;
          sync();
        }
        // The page's own installer takes it from here (its progress, its messages).
        if (file) { cleared = false; give(file); }
        else DL.parts(here, entry.etag).then((p) => { partial = p.reduce((n, x) => n + x.blob.size, 0); sync(); }).catch(() => {});
      }
    }

    // Downloads the hosted file into a Blob a few MB at a time (so the browser can keep it on disk
    // rather than in memory), carrying on from where it got to if the connection drops.
    async function download(entry, progress, signal) {
      const url = `/api/files/${here}/${encodeURIComponent(entry.name)}`;
      const blobs = [];
      let chunks = [], held = 0, got = 0, tries = 0;
      // (what an earlier visit already downloaded of this same file)
      try {
        for (const p of await DL.parts(here, entry.etag)) { blobs.push(p.blob); got += p.blob.size; }
        if (got > entry.size) { await DL.clear(here); blobs.length = 0; got = 0; }
      } catch { blobs.length = 0; got = 0; }
      if (got) progress(got);
      const flush = () => {
        if (!chunks.length) return;
        const blob = new Blob(chunks), i = blobs.length;
        blobs.push(blob); chunks = []; held = 0;
        DL.put({ k: `${here}|${i}`, game: here, etag: entry.etag, i, at: Date.now(), blob }).catch(() => {});
      };
      const final = (message) => Object.assign(new Error(message), { final: true });
      while (got < entry.size) {
        try {
          const headers = got ? { range: `bytes=${got}-`, "if-range": `"${entry.etag}"` } : {};
          const res = await fetch(url, { credentials: "same-origin", cache: "no-store", signal, headers });
          if (res.status === 401) throw final("you're signed out. Sign in again");
          if (res.status === 403) throw final("your account can't play this game");
          if (res.status === 404) throw final("this game isn't on the site any more");
          if (got && res.status === 200) { DL.clear(here).catch(() => {}); throw final("the game on the site was updated while downloading. Press INSTALL again"); }
          if (!res.ok || !res.body) throw new Error(`the site answered ${res.status}`);
          const reader = res.body.getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            chunks.push(value);
            held += value.length;
            got += value.length;
            if (held >= 8 << 20) flush();
            progress(got);
          }
          if (got < entry.size) throw new Error("the connection closed early");
        } catch (e) {
          if (signal.aborted || e.final || ++tries > 5) throw e;
          flush();
          await new Promise((r) => setTimeout(r, 800 * tries));
        }
      }
      flush();
      return new File(blobs, entry.name, { type: "application/octet-stream" });
    }
  }

  const style = document.createElement("style");
  style.textContent = ".gp-drop{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;pointer-events:none;opacity:0;transition:opacity .15s;background:rgba(4,8,16,.72)}"
    + ".gp-drop.on{opacity:1}.gp-drop-box{display:flex;flex-direction:column;align-items:center;gap:8px;padding:34px 48px;border-radius:calc(20px * var(--sq, 1));border:2px dashed rgba(255,255,255,.55);color:#fff;font-size:15px;text-align:center;transform:scale(.96);transition:transform .2s}"
    + ".gp-drop.on .gp-drop-box{transform:none}.gp-drop-box b{font-size:20px}.gp-drop-box span{opacity:.7}"
    + ".gp-host-note{margin:4px 0 10px;padding:10px 12px;border-radius:calc(10px * var(--sq, 1));background:rgba(80,180,90,.12);border:1px solid rgba(110,210,120,.3);font-size:.92em;line-height:1.45}"
    + "#install-from-site[hidden]{display:none}";
  const go = () => { document.head.append(style); start(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();
