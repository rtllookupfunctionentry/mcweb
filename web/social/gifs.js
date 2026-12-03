// GIFs for chat: the picker (one search over KLIPY and GIPHY, a column each) and reading GIF
// messages. A GIF message is "::gif::<w>x<h> <url>": the media link exactly as
// the provider's API gave it (server/social.js checks it). Both providers
// require that searches and media loads come from the player's own browser,
// that their results keep their order and stay in their own grid, and that
// they're credited ("Search KLIPY" in the box, "Powered by GIPHY"). The keys
// are set in Admin > Site and reach the page with boot (site.gifs).
(() => {
  const S = (globalThis.LauncherSocial ||= {});
  if (S.gifs) return;
  const PAGE = 30;
  const HOSTS = /^https:\/\/(?:static\d?\.klipy\.com|media\d?\.giphy\.com|i\.giphy\.com)\//;
  const BODY_RE = /^::gif::(\d{1,4})x(\d{1,4}) (\S+)$/;

  /** A GIF message's size and link, or null (not a GIF, or a link from anywhere else). */
  function parse(body) {
    const m = BODY_RE.exec(body || "");
    if (!m || !HOSTS.test(m[3])) return null;
    return { w: +m[1], h: +m[2], url: m[3] };
  }
  const bodyOf = (g) => `::gif::${Math.round(g.w)}x${Math.round(g.h)} ${g.url}`;
  const keys = () => S.core?.boot?.site?.gifs || {};
  const available = () => !!(keys().klipy || keys().giphy);

  const [lang, country] = (navigator.language || "en-US").split("-");
  // Both ask for a stable id per player (for their own ranking); a hash, not the account id.
  let customer = null;
  async function customerId() {
    if (customer) return customer;
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("mcweb-gifs:" + (S.core?.boot?.me?.id ?? "")));
    return (customer = [...new Uint8Array(bytes)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join(""));
  }
  async function getJson(url, init) {
    const res = await fetch(url, init);
    if (res.status === 429) throw new Error("busy");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  // Suggestions (KLIPY's categories, GIPHY's trending searches) change slowly: kept for 6 hours,
  // so opening the picker doesn't spend one of a test key's 100 calls an hour each time.
  async function remembered(name, load) {
    const store = `launcher_gif_${name}`;
    try {
      const saved = JSON.parse(localStorage.getItem(store) || "null");
      if (saved && Date.now() - saved.at < 6 * 3600_000) return saved.list;
    } catch {}
    const list = await load();
    try { localStorage.setItem(store, JSON.stringify({ at: Date.now(), list })); } catch {}
    return list;
  }

  // Each provider: a page of results (n from 0) as {items, more}, its suggestions, and what to
  // tell it when a player sends one. An item: thumb (grid), send (the message), sent (report).
  const PROVIDERS = {
    klipy: {
      label: "KLIPY",
      async page(key, q, n) {
        const params = new URLSearchParams({ page: n + 1, per_page: PAGE, customer_id: await customerId(), locale: (country || "us").toLowerCase(), content_filter: "off" });
        if (q) params.set("q", q);
        const out = await getJson(`https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/${q ? "search" : "trending"}?${params}`);
        const items = [];
        for (const x of out.data?.data || []) {
          const f = x.file || {};
          const pick = (size) => f[size]?.webp || f[size]?.gif;
          const thumb = pick("sm") || pick("xs") || pick("md");
          const full = [f.md?.webp, f.hd?.webp].filter((r) => r?.url).sort((a, b) => (a.size || 0) - (b.size || 0))[0] || pick("md") || pick("hd") || thumb;
          if (!thumb?.url || !full?.url) continue;
          items.push({ title: x.title || "", thumb: thumb.url, tw: thumb.width, th: thumb.height, send: { url: full.url, w: full.width, h: full.height }, sent: { slug: x.slug, q } });
        }
        return { items, more: !!out.data?.has_next };
      },
      suggestions: (key) => remembered("klipy_categories", async () => {
        const out = await getJson(`https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/categories?locale=${encodeURIComponent(`${lang}_${(country || "US").toUpperCase()}`)}`);
        return (out.data?.categories || []).map((c) => c.query || c.category).filter(Boolean).slice(0, 40);
      }),
      async sent(key, item) {
        if (!item.sent?.slug) return;
        await fetch(`https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/share/${encodeURIComponent(item.sent.slug)}`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customer_id: await customerId(), q: item.sent.q || "" }),
        });
      },
    },
    giphy: {
      label: "GIPHY",
      async page(key, q, n) {
        const params = new URLSearchParams({ api_key: key, limit: PAGE, offset: n * PAGE, rating: "r" });
        if (q) params.set("q", q), params.set("lang", lang || "en");
        const out = await getJson(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}?${params}`);
        const items = [];
        for (const x of out.data || []) {
          const i = x.images || {};
          const thumb = i.fixed_width_downsampled || i.fixed_width;
          const full = i.fixed_height || i.downsized;
          if (!thumb?.url || !full?.url) continue;
          items.push({ title: x.title || "", thumb: thumb.webp || thumb.url, tw: +thumb.width, th: +thumb.height, send: { url: full.webp || full.url, w: +full.width, h: +full.height }, sent: x.analytics?.onsent?.url });
        }
        const p = out.pagination || {};
        return { items, more: items.length > 0 && (p.offset || 0) + (p.count || 0) < Math.min(p.total_count || 0, q ? 4999 : 499) };
      },
      suggestions: (key) => remembered("giphy_trending", async () => ((await getJson(`https://api.giphy.com/v1/trending/searches?api_key=${encodeURIComponent(key)}`)).data || []).slice(0, 40)),
      async sent(key, item) {
        if (!item.sent) return;
        await fetch(`${item.sent}&customer_id=${await customerId()}&ts=${Date.now()}`, { mode: "no-cors" });
      },
    },
  };

  // ---- picker ----
  // One search box asks every provider with a key at once. Each provider keeps its own column
  // (its own grid, in its own order, labeled with its name), side by side; with one provider
  // its results fill both columns.
  function picker(anchor, onPick) {
    for (const old of document.querySelectorAll(".ls-gif-picker")) old.remove();
    const given = keys();
    const names = Object.keys(PROVIDERS).filter((n) => given[n]);
    if (!names.length) return;

    const h = (tag, cls, props = {}) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, props);
    const box = h("div", "ls-emoji-picker ls-gif-picker ls-theme");
    const search = h("input", "ls-input ls-emoji-search", { type: "search", spellcheck: false, placeholder: "Search GIFs" });
    const chips = h("div", "ls-gif-chips");
    const grid = h("div", "ls-gif-grid");
    const status = h("div", "ls-sub ls-emoji-empty");
    const foot = h("div", "ls-gif-foot", { textContent: `Powered by ${names.map((n) => PROVIDERS[n].label).join(" and ")}` });
    const colsBox = h("div", "ls-gif-cols");
    grid.append(colsBox, status);
    box.append(search, chips, grid, foot);
    for (const t of ["keydown", "keyup", "keypress", "mousedown", "pointerdown", "wheel"]) box.addEventListener(t, (e) => e.stopPropagation());
    // (closing, it fades and sinks back toward its button, then goes; inert meanwhile)
    const close = () => {
      removeEventListener("mousedown", away, true); removeEventListener("keydown", esc, true);
      if (!box.isConnected || box.classList.contains("out")) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) { box.remove(); return; }
      box.classList.add("out");
      box.inert = true;
      setTimeout(() => box.remove(), 150);
    };
    const away = (e) => { if (!box.contains(e.target) && e.target !== anchor) close(); };
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };

    // Each provider: its column(s), its paging and its own note (busy, failed, nothing found).
    const both = names.length > 1;
    const sources = names.map((name) => {
      const wrap = h("div", "ls-gif-src");
      const cols = both ? [h("div", "ls-gif-col")] : [h("div", "ls-gif-col"), h("div", "ls-gif-col")];
      const note = h("div", "ls-sub ls-gif-note");
      if (both) wrap.append(h("div", "ls-gif-label", { textContent: PROVIDERS[name].label }));
      wrap.append(h("div", "ls-gif-src-cols"), note);
      wrap.children[both ? 1 : 0].append(...cols);
      colsBox.append(wrap);
      return { name, wrap, cols, note, heights: cols.map(() => 0), next: 0, more: false, loading: false, done: false, found: 0 };
    });

    // One run of results: a query, paged as the grid scrolls. A newer run (another search)
    // makes an older one's late answers land nowhere.
    const pages = new Map(); // "provider|q|n" -> promise of a page, for going back and forth while open
    let run = 0, query = "";
    const fetchPage = (name, q, n) => {
      const k = `${name}|${q}|${n}`;
      if (!pages.has(k)) pages.set(k, PROVIDERS[name].page(given[name], q, n).catch((e) => { pages.delete(k); throw e; }));
      return pages.get(k);
    };
    const cell = (item, provider) => {
      const b = h("button", "ls-gif-cell", { type: "button", title: item.title });
      const pic = h("img", "", { src: item.thumb, alt: item.title || "GIF", loading: "lazy", decoding: "async" });
      if (item.tw && item.th) { pic.width = item.tw; pic.height = item.th; }
      // (each GIF fades in over its placeholder as it arrives, instead of popping in; a broken one shows its placeholder)
      pic.className = "ls-gif-wait";
      const shown = () => pic.classList.remove("ls-gif-wait");
      pic.addEventListener("load", shown, { once: true });
      pic.addEventListener("error", shown, { once: true });
      b.append(pic);
      b.onclick = () => {
        close();
        onPick(item.send);
        PROVIDERS[provider].sent(given[provider], item).catch(() => {});
      };
      return b;
    };
    // The "nothing at all" line, once every provider has answered its first page.
    const paintStatus = () => {
      const waiting = sources.some((s) => s.next === 0 && !s.done);
      const empty = sources.every((s) => s.done && !s.found);
      status.textContent = waiting && sources.every((s) => !s.found) ? "Loading GIFs…"
        : empty && sources.every((s) => !s.note.textContent) ? (query ? `No GIFs for "${query}".` : "No GIFs right now.") : "";
    };
    // A column whose bottom is within 400px of the visible part asks for its next page.
    const needsMore = (s) => s.wrap.getBoundingClientRect().bottom < grid.getBoundingClientRect().bottom + 400;
    async function loadMore(s) {
      if (s.loading || !s.more) return;
      s.loading = true;
      const mine = run;
      try {
        const page = await fetchPage(s.name, query, s.next);
        if (mine !== run) return;
        // Each GIF goes under the shorter column, so they stay even and keep the provider's order.
        for (const item of page.items) {
          let c = 0;
          for (let i = 1; i < s.cols.length; i++) if (s.heights[i] < s.heights[c]) c = i;
          s.cols[c].append(cell(item, s.name));
          s.heights[c] += item.tw && item.th ? item.th / item.tw : 1;
        }
        s.found += page.items.length;
        s.next++;
        s.more = page.more;
        s.done = !s.more;
        s.note.textContent = both && s.next === 1 && !page.items.length ? "None here." : "";
        s.loading = false;
        paintStatus();
        // A short page doesn't fill the grid, so no scroll would ever ask for the next.
        if (s.more && needsMore(s)) loadMore(s);
      } catch (e) {
        if (mine !== run) return;
        s.loading = false;
        s.more = false;
        s.done = true;
        s.note.textContent = e.message === "busy" ? `${PROVIDERS[s.name].label} is busy right now. Try again in a few minutes.` : `Couldn't load ${PROVIDERS[s.name].label}. Check your connection.`;
        paintStatus();
      }
    }
    function start(q) {
      query = q.trim();
      run++;
      for (const s of sources) {
        Object.assign(s, { next: 0, more: true, loading: false, done: false, found: 0 });
        s.heights.fill(0);
        for (const c of s.cols) c.replaceChildren();
        s.note.textContent = "";
      }
      grid.scrollTop = 0;
      paintChips();
      paintStatus();
      for (const s of sources) loadMore(s);
    }
    grid.addEventListener("scroll", () => { for (const s of sources) if (needsMore(s)) loadMore(s); }, { passive: true });

    // Suggestions from every provider, merged (first provider's first), without repeats.
    // A mouse wheel scrolls the row sideways.
    chips.addEventListener("wheel", (e) => { if (!e.deltaX) { chips.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    let chipList = [];
    function paintChips() {
      chips.replaceChildren(...chipList.map((q) => {
        const c = h("button", "ls-gif-chip" + (q.toLowerCase() === query.toLowerCase() ? " on" : ""), { type: "button", textContent: q });
        c.onclick = () => { search.value = q; start(q); };
        return c;
      }));
      chips.hidden = !chipList.length;
    }
    Promise.all(names.map((n) => PROVIDERS[n].suggestions(given[n]).catch(() => []))).then((lists) => {
      const seen = new Set();
      chipList = lists.flat().filter((q) => { const k = String(q).toLowerCase(); return !seen.has(k) && seen.add(k); }).slice(0, 40);
      paintChips();
    });
    let typing = 0;
    search.oninput = () => { clearTimeout(typing); typing = setTimeout(() => start(search.value), 450); };
    search.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(typing); start(search.value); } };

    document.body.append(box);
    const r = anchor.getBoundingClientRect();
    const w = Math.min(420, innerWidth - 16);
    box.style.width = w + "px";
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + "px";
    const below = innerHeight - r.bottom;
    // (it grows out of the corner by its button)
    if (below > 460 || below > r.top) { box.style.top = Math.max(8, Math.min(innerHeight - 8 - 440, r.bottom + 6)) + "px"; box.style.transformOrigin = "right top"; }
    else { box.style.bottom = innerHeight - r.top + 6 + "px"; box.style.transformOrigin = "right bottom"; }
    start("");
    setTimeout(() => { addEventListener("mousedown", away, true); addEventListener("keydown", esc, true); if (!matchMedia("(hover: none)").matches) search.focus(); }, 0);
  }

  S.gifs = { parse, bodyOf, available, picker };
})();
