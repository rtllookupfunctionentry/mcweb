// Launcher social core: API calls, the live socket, presence, preferences,
// notifications and shared state. Used by the launcher page and by in-game
// overlays (see ui.js and the game adapters). No UI here.
(() => {
  const S = (globalThis.LauncherSocial ||= {});
  if (S.core) return;

  const LEGACY_KEY = "mcweb_friends_key";
  const listeners = new Map();
  const on = (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type).delete(fn); };
  const emit = (type, detail) => { for (const fn of [...(listeners.get(type) || [])]) { try { fn(detail); } catch (e) { console.error("[social]", type, e); } } };

  const core = {
    boot: null, // {me, head, admin, prefs, games, site}
    data: null, // social state: friends, dms, parties, servers, ...
    conn: null, // this tab's socket id (voice uses it)
    wsUp: false,
    game: null, // adapter from a game page, or null on the launcher
    on, emit,
  };
  S.core = core;

  // ---- Name tags (Admin > Name tags; server/nametags.js) ----
  // S.nametags(name, { max }) -> the tag elements to put right after a name
  // (boot's site.nametags). S.nametag(tag) draws one tag, for the admin preview.
  const hexA = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}, ${a})`; };
  S.nametag = (t) => {
    const el = document.createElement("span");
    el.className = `ls-ntag ls-ntag-${t.style || "filled"}${t.bold ? " bold" : ""}${t.glow ? " glow" : ""}`;
    const bg = t.bg || "#5865f2";
    const fg = t.color || "#ffffff";
    if (t.style === "soft") { el.style.background = hexA(bg, 0.18); el.style.color = fg; }
    else if (t.style === "outline") { el.style.borderColor = bg; el.style.color = fg; }
    else if (t.style === "plain") el.style.color = fg;
    else { el.style.background = bg; el.style.color = fg; }
    if (t.glow) el.style.boxShadow = `0 0 8px ${hexA(bg, 0.7)}`;
    if (t.img) { const im = document.createElement("img"); im.src = t.img; im.alt = ""; im.className = "ls-ntag-img"; el.append(im); }
    else if (t.icon) { const ic = document.createElement("span"); ic.className = "ls-ntag-ic"; ic.textContent = t.icon; el.append(ic); }
    if (t.text) { const tx = document.createElement("span"); tx.textContent = t.text; el.append(tx); }
    if (t.desc || t.text) el.title = t.desc || t.text;
    return el;
  };
  S.nametags = (name, opts = {}) => {
    const nt = core.boot?.site?.nametags;
    const ids = name && nt?.who?.[String(name).toLowerCase()];
    if (!ids?.length) return [];
    const byId = new Map(nt.tags.map((t) => [t.id, t]));
    // (in the order the admin put the tags in)
    const mine = nt.tags.filter((t) => ids.includes(t.id) && byId.has(t.id));
    return mine.slice(0, opts.max || 4).map(S.nametag);
  };

  // ---- Display names (Account > Display name; server/social.js display_name) ----
  // S.shown(name) -> what to call this person: their display name, else the
  // username. The username stays the key everywhere (friends, chat, games).
  S.shown = (name) => {
    if (!name) return name;
    const k = String(name).toLowerCase();
    const mine = core.data?.me || core.boot?.me;
    if (mine && mine.name?.toLowerCase() === k && "displayName" in mine) return mine.displayName || name;
    return (core.data?.displayNames || core.boot?.site?.displayNames)?.[k] || name;
  };

  // A name that is a picture link (renamed or display name, the user 2026-11-15)
  // shows as that picture; anything else stays text. S.nameEl(text) -> a string
  // or an <img>; S.shownEl(username) does it for what S.shown gives.
  S.nameEl = (text) => {
    const t = String(text ?? "");
    if (!/^https?:\/\/\S+$/i.test(t)) return t;
    const img = document.createElement("img");
    img.className = "ls-name-img";
    img.alt = img.title = t;
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.draggable = false;
    img.onerror = () => img.replaceWith(document.createTextNode(t)); // (a link to a page, or a dead picture)
    img.src = t;
    return img;
  };
  S.shownEl = (name) => S.nameEl(S.shown(name));

  // ---- API ----
  let legacy = null;
  try { legacy = localStorage.getItem(LEGACY_KEY); } catch {}
  // Reads that more than one part of a page asks for at once (a profile card
  // drawn again on every repaint, a game's patch notes) share one request
  // while it's out; each caller gets its own copy of the answer.
  const SHARED = new Set(["profile", "patch_notes", "game_stats", "play_stats", "feed", "sessions", "ach_compare"]);
  const inFlight = new Map();
  function api(route, body = {}, opts = {}) {
    if (!SHARED.has(route) || opts.keepalive) return send(route, body, opts);
    const key = `${route}|${opts.quiet ? 1 : 0}|${JSON.stringify(body)}`;
    let p = inFlight.get(key);
    if (!p) {
      p = send(route, body, opts).finally(() => inFlight.delete(key));
      inFlight.set(key, p);
    }
    return p.then((out) => structuredClone(out));
  }
  // Boot and the first sync may already be on their way: the launcher page asks
  // for them in its head, while these scripts load (index.html). Each is used
  // once, by the first call with the same request.
  const early = globalThis.LauncherEarly || {};
  delete globalThis.LauncherEarly;
  function takeEarly(route, body) {
    const p = early[route];
    if (!p) return null;
    delete early[route];
    return legacy || JSON.stringify(body) !== (route === "boot" ? "{}" : '{"idleSince":null}') ? null : p;
  }
  async function send(route, body, opts) {
    const headers = { "content-type": "application/json", "x-launcher": "1" };
    if (legacy) headers.authorization = "Bearer " + legacy;
    let res;
    try {
      res = await (takeEarly(route, body) || fetch("/api/" + route, { method: "POST", credentials: "same-origin", headers, body: JSON.stringify(body), keepalive: !!opts.keepalive }));
    } catch {
      const err = new Error("Can't reach the server. Check your connection.");
      err.status = 0;
      throw err;
    }
    let out = {};
    try { out = await res.json(); } catch {}
    if (res.ok && legacy) {
      // The server has now set the HttpOnly cookie for this same session.
      legacy = null;
      try { localStorage.removeItem(LEGACY_KEY); } catch {}
    }
    if (!res.ok) {
      const err = new Error(out.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.body = out;
      if (res.status === 401 && out.signedOut && !opts.quiet) signedOut(out.error);
      throw err;
    }
    return out;
  }
  core.api = api;

  function signedOut(reason) {
    if (!core.boot && !core.data) return;
    core.boot = core.data = null;
    closeWs();
    emit("signedout", reason || "");
  }
  core.logout = async () => {
    try { await api("voice_leave", { conn: core.conn }); } catch {}
    try { await api("logout", {}, { quiet: true }); } catch {}
    try { localStorage.removeItem(LEGACY_KEY); } catch {}
    core.boot = core.data = null;
    closeWs();
    emit("signedout", "");
  };

  // ---- boot / state ----
  core.start = async (opts = {}) => {
    // The first sync goes out alongside boot, not after it: one round trip
    // instead of two. It leaves out the status, so the saved one (invisible,
    // do not disturb) stays: this page doesn't know it yet. A page that
    // thinks nobody is signed in (opts.signedOut) skips it: it would only be
    // refused, and a boot that works syncs right after.
    const firstBody = syncBody();
    delete firstBody.status;
    const first = opts.signedOut ? null : api("sync", firstBody, { quiet: true }).catch(() => null);
    core.bootStage = "boot";
    try {
      core.boot = await api("boot", {}, { quiet: true });
    } catch (e) {
      if (e.status === 403 && e.body?.suspended) { emit("suspended", e.body); return false; }
      if (e.status === 401 || e.status === 403) { core.boot = null; return false; }
      throw e;
    }
    applyTheme();
    emit("boot", core.boot);
    connectWs();
    core.bootStage = "first-sync";
    const data = await first;
    core.bootStage = "sync";
    if (data?.me) { core.setData(data); emit("error", ""); } else await sync();
    core.bootStage = "done";
    return true;
  };
  core.reboot = async () => {
    try { core.boot = await api("boot"); applyTheme(); emit("boot", core.boot); } catch {}
  };
  core.setData = (d) => {
    if (!d?.me) return;
    const before = core.data;
    core.data = d;
    // (how far this device's clock is from the server's, so "for 12m" timers count from the server's times)
    if (d.now) core.skew = d.now - Date.now();
    notifyChanges(before, d);
    emit("state", d);
  };
  core.skew = 0;
  core.now = () => Date.now() + core.skew;

  // ---- presence patches ----
  // A friend's presence changed: the push carries what they now look like
  // (server/social.js presence(), already cut down to what this viewer may
  // see), so it goes straight into the lists they're in here instead of
  // asking the server for the whole state again. New objects and arrays, so
  // anything comparing them sees the change.
  const PRESENCE_KEYS = ["avatar", "status", "idleSince", "lastSeen", "game", "activity", "since", "worldCode", "playingWith", "note", "noteUntil"];
  core.PRESENCE_KEYS = PRESENCE_KEYS;
  core.mergePresence = (x, p) => {
    const out = { ...x };
    for (const k of PRESENCE_KEYS) out[k] = p[k] ?? null;
    return out;
  };
  function patchPresence(p) {
    const d = core.data;
    if (!d || !p || typeof p.name !== "string" || typeof p.status !== "string") return false;
    let hit = false;
    const list = (arr) => {
      if (!Array.isArray(arr) || !arr.some((x) => x?.name === p.name)) return arr;
      hit = true;
      return arr.map((x) => (x?.name === p.name ? core.mergePresence(x, p) : x));
    };
    const next = { ...d, friends: list(d.friends), dms: list(d.dms) };
    next.parties = (d.parties || []).map((party) => {
      const members = list(party.members);
      return members === party.members ? party : { ...party, members };
    });
    if (hit) { core.data = next; emit("state", next); }
    return hit;
  }
  core.patchPresence = patchPresence;
  // This account's own status or custom status changed (in another tab, or the custom status ran out).
  function patchMe(ev) {
    const d = core.data;
    if (!d?.me) return;
    const me = { ...d.me, note: ev.note || null, noteUntil: ev.noteUntil || null };
    if (typeof ev.status === "string" && !wantedStatus) me.status = ev.status;
    if (me.status === d.me.status && me.note === d.me.note && me.noteUntil === d.me.noteUntil) return;
    core.data = { ...d, me };
    emit("state", core.data);
  }
  core.run = async (route, body) => {
    const out = await api(route, body);
    core.setData(out);
    return out;
  };

  // ---- preferences ----
  const PREF_DEFAULTS = { theme: "dark", hotkey: "KeyP", afk: 5, sounds: true, desktop: false, dmToasts: true, mentionsOnly: false, compact: false, ptt: false, pttKey: "KeyV", voiceGate: false, serverOrder: "" };
  core.pref = (k) => core.boot?.prefs?.[k] ?? PREF_DEFAULTS[k];
  core.setPrefs = async (patch) => {
    if (core.boot) core.boot.prefs = { ...core.boot.prefs, ...patch };
    applyTheme();
    emit("prefs", core.boot?.prefs);
    const out = await api("prefs", { prefs: patch });
    if (core.boot) core.boot.prefs = out.prefs;
  };
  // The last theme shown is remembered in this browser, so the next page
  // starts in it instead of flashing dark until boot comes back.
  const THEME_KEY = "ls-light";
  function applyTheme() {
    const t = core.pref("theme");
    const light = t === "light" || (t === "system" && matchMedia("(prefers-color-scheme: light)").matches);
    document.documentElement.classList.toggle("ls-light", light);
    if (core.boot) try { localStorage.setItem(THEME_KEY, light ? "1" : "0"); } catch {}
  }
  try { if (localStorage.getItem(THEME_KEY) === "1") document.documentElement.classList.add("ls-light"); } catch {}
  matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", applyTheme);
  core.applyTheme = applyTheme;

  // ---- presence ----
  let wantedStatus = null;
  let syncing = false;
  let lastInput = Date.now();
  let wasIdle = false;
  core.myStatus = () => wantedStatus || core.data?.me?.status || "online";
  const isIdle = () => core.pref("afk") > 0 && core.myStatus() === "online" && Date.now() - lastInput >= core.pref("afk") * 60_000;
  core.isIdle = isIdle;
  core.shownStatus = () => (core.myStatus() === "invisible" ? "offline" : isIdle() ? "away" : core.myStatus());
  // Idle is the whole site's, not one tab's: every open tab shares its last
  // input (localStorage), so a launcher tab left in the background doesn't
  // read as idle while the player is busy in a game tab. A game that's running
  // in a visible tab counts as activity too (games in their own frame or with
  // the pointer locked don't always pass input up to this page).
  const INPUT_KEY = "mcweb_last_input";
  let sharedAt = 0;
  const active = (at = Date.now()) => {
    if (at > lastInput) lastInput = at;
    if (lastInput - sharedAt > 5000) { sharedAt = lastInput; try { localStorage.setItem(INPUT_KEY, String(lastInput)); } catch {} }
    if (wasIdle && !isIdle()) { wasIdle = false; sync(); }
  };
  try { lastInput = Math.max(lastInput, Number(localStorage.getItem(INPUT_KEY)) || 0); } catch {}
  addEventListener("storage", (e) => { if (e.key === INPUT_KEY) active(Math.min(Date.now(), Number(e.newValue) || 0)); });
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "focus"]) {
    addEventListener(type, () => active(), { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") active(); });
  const gameRunning = () => {
    if (!core.game || document.visibilityState !== "visible") return false;
    try { return core.game.presence?.()?.playing !== false; } catch { return false; }
  };
  core.setStatus = (s) => {
    wantedStatus = s;
    // (shown at once: the picker, the dots and the lists don't wait for the server)
    if (core.data?.me) { core.data = { ...core.data, me: { ...core.data.me, status: s } }; emit("state", core.data); }
    if (syncing) core.syncSoon(250); else sync();
  };
  /** The custom status: text (empty clears it) and when it clears (ms, or null to keep it). */
  core.setNote = async (text, until) => {
    const out = await api("status_note", { text: String(text || ""), until: until ?? null });
    patchMe({ note: out.note, noteUntil: out.noteUntil });
    return out;
  };
  /** The custom status that's showing: none once it ran out (the server clears it on the next heartbeat). */
  core.noteOf = (p) => (p?.note && (!p.noteUntil || p.noteUntil > core.now()) ? p.note : null);

  // A game page reports its game only while the game runs (presence().playing
  // false: just the page is open), with what the player is doing in it.
  let sentGame = null;
  let sentAt = 0;
  function gameFields() {
    const { playing, activity, ...p } = core.game.presence?.() || {};
    const on = playing !== false;
    return { worldCode: null, playingWith: null, worldName: null, ...p, game: on ? core.game.id : null, activity: on && activity ? String(activity) : null };
  }
  function syncBody() {
    wasIdle = isIdle();
    // (the status goes only when it was just picked here: the server keeps the saved one, so a tab
    // that hasn't heard about a change made in another tab doesn't put the old one back)
    const body = { idleSince: wasIdle ? lastInput : null };
    if (wantedStatus) body.status = wantedStatus;
    if (core.game) Object.assign(body, (sentGame = gameFields()));
    sentAt = Date.now();
    return body;
  }
  // Starting or leaving a game or a world syncs on the next check; a new
  // activity (a BTD6 round) waits for 20 s since the last sync.
  function gameMoved() {
    if (!core.game || !sentGame) return false;
    const g = gameFields();
    if (g.game !== sentGame.game || g.worldCode !== sentGame.worldCode || g.playingWith !== sentGame.playingWith || g.worldName !== sentGame.worldName) return true;
    return g.activity !== sentGame.activity && Date.now() - sentAt > 20_000;
  }
  async function sync() {
    if (!core.boot || syncing) return;
    syncing = true;
    try {
      const body = syncBody();
      const out = await api("sync", body);
      if (wantedStatus === body.status) wantedStatus = null;
      core.setData(out);
      emit("error", "");
    } catch (e) {
      if (e.status !== 401) emit("error", e.message);
    } finally {
      syncing = false;
    }
  }
  core.sync = sync;
  let syncTimer = null;
  core.syncSoon = (ms = 300) => { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); };

  // Other tabs of this site: when a game tab closes while the launcher is
  // still open, it clears its game instead of marking the account offline.
  const tabId = Math.random().toString(36).slice(2);
  const peers = new Map();
  let channel = null;
  try {
    channel = new BroadcastChannel("launcher-tabs");
    channel.onmessage = (e) => {
      if (e.data?.bye) peers.delete(e.data.id); else if (e.data?.id) peers.set(e.data.id, Date.now());
      if (e.data?.hello) channel.postMessage({ id: tabId });
    };
    channel.postMessage({ id: tabId, hello: true });
    setInterval(() => channel.postMessage({ id: tabId }), 20_000);
  } catch {}
  const otherTabs = () => [...peers.values()].some((t) => Date.now() - t < 45_000);
  addEventListener("pagehide", () => {
    try { channel?.postMessage({ id: tabId, bye: true }); } catch {}
    if (!core.boot) return;
    if (core.conn) api("voice_leave", { conn: core.conn }, { keepalive: true }).catch(() => {});
    const body = otherTabs() ? (core.game ? { game: null } : null) : { leaving: true };
    if (body) api("sync", body, { keepalive: true }).catch(() => {});
  });
  addEventListener("pageshow", (e) => { if (e.persisted) sync(); });

  // ---- live socket ----
  let ws = null;
  let wsDelay = 2000;
  function closeWs() {
    const s = ws;
    ws = null;
    core.wsUp = false;
    core.conn = null;
    if (s) { try { s.close(); } catch {} }
  }
  function connectWs() {
    if (!core.boot || ws) return;
    let sock;
    try { sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`); } catch { return; }
    ws = sock;
    sock.onopen = () => { core.wsUp = true; wsDelay = 2000; sync(); emit("socket", true); };
    sock.onmessage = (e) => {
      if (e.data === "pong") return;
      let ev;
      try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.t === "hello") { core.conn = ev.conn; emit("conn", ev.conn); return; }
      onEvent(ev);
    };
    sock.onclose = () => {
      const wasOurs = ws === sock;
      if (wasOurs) { ws = null; core.wsUp = false; core.conn = null; emit("socket", false); }
      if (core.boot && wasOurs) setTimeout(connectWs, wsDelay);
      wsDelay = Math.min(wsDelay * 2, 60_000);
    };
  }
  core.send = (msg) => { if (ws && core.wsUp) { try { ws.send(JSON.stringify(msg)); return true; } catch {} } return false; };
  setInterval(() => { if (core.wsUp) try { ws.send("ping"); } catch {} }, 30_000);

  function onEvent(ev) {
    switch (ev.t) {
      case "sync": core.syncSoon(); if (ev.invite) notify(`${ev.from} invited you to the server ${ev.invite}`, { kind: "invite" }); break;
      // A friend's new presence, patched in place; an old-style push (no presence in it) or one for
      // someone this page doesn't list falls back to a slow sync.
      case "presence": {
        let ok = false;
        try { ok = !!ev.p && ev.p.name === ev.name && patchPresence(ev.p); } catch (e) { console.error("[social] presence", e); }
        if (!ev.p) core.syncSoon(4000);
        else if (!ok) ev.unlisted = true;
        emit("presence", ev);
        break;
      }
      case "me": patchMe(ev); break;
      case "signedout": signedOut("You were signed out."); break;
      case "boot": core.reboot(); break;
      case "site": core.reboot(); break;
      // Feedback (launcher.js): an admin answered yours, or (admins) a player sent some.
      case "feedback":
        if (core.boot && !location.hash.startsWith(`#/feedback/${ev.id}`)) {
          core.boot.feedbackUnread = (core.boot.feedbackUnread || 0) + 1;
          notify(ev.status ? `Your feedback "${ev.title}" is now ${{ open: "open", progress: "in progress", done: "done", declined: "declined" }[ev.status] || ev.status}` : `An admin replied to your feedback "${ev.title}"`, { kind: "feedback" });
          emit("feedbackUnread");
        }
        break;
      case "feedback_new":
        if (!location.hash.startsWith(`#/admin/feedback/${ev.id}`)) notify(ev.reply ? `${ev.from} replied on "${ev.title}" (Admin > Feedback)` : `New feedback from ${ev.from}: "${ev.title}"`, { kind: "feedback" });
        break;
      default: break;
    }
    emit("event", ev);
    emit("ev:" + ev.t, ev);
  }

  // ---- notifications ----
  let audioCtx = null;
  core.beep = (kind = "msg") => {
    if (!core.pref("sounds")) return;
    try {
      audioCtx ||= new AudioContext();
      const t = audioCtx.currentTime;
      // ringback: the soft double tone you hear while your call rings.
      const notes = kind === "mention" ? [880, 1175] : kind === "call" ? [660, 880, 660] : kind === "ringback" ? [440, 440] : kind === "join" ? [523, 784] : kind === "leave" ? [784, 523] : [740];
      const step = kind === "ringback" ? 0.42 : 0.09;
      const len = kind === "ringback" ? 0.34 : 0.16;
      const vol = kind === "ringback" ? 0.035 : 0.08;
      notes.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "sine";
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * step);
        g.gain.exponentialRampToValueAtTime(vol, t + i * step + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * step + len);
        o.connect(g).connect(audioCtx.destination);
        o.start(t + i * step);
        o.stop(t + i * step + len + 0.02);
      });
    } catch {}
  };
  /** In-page toast, plus a desktop notification when the tab is hidden. */
  function notify(text, opts = {}) {
    emit("toast", { text, ...opts });
    if (opts.sound !== false) core.beep(opts.kind === "mention" ? "mention" : opts.kind === "call" ? "call" : "msg");
    if (document.hidden && core.pref("desktop") && "Notification" in globalThis && Notification.permission === "granted") {
      try { new Notification("Launcher", { body: text, tag: opts.tag || undefined, silent: true }); } catch {}
    }
  }
  core.notify = notify;

  function notifyChanges(before, after) {
    if (!before) return;
    const had = new Set((before.incoming || []).map((r) => r.name));
    for (const r of after.incoming || []) if (!had.has(r.name)) notify(`${r.name} sent you a friend request`, { kind: "request" });
    const invHad = new Set((before.serverInvites || []).map((i) => i.id));
    for (const i of after.serverInvites || []) if (!invHad.has(i.id) && !core.wsUp) notify(`${i.by} invited you to ${i.name}`, { kind: "invite" });
  }

  core.unreadTotal = () => {
    const d = core.data;
    if (!d) return 0;
    return Object.values(d.unread || {}).reduce((a, b) => a + b, 0)
      + (d.parties || []).reduce((a, p) => a + p.unread, 0)
      + (d.incoming?.length || 0)
      + (d.servers || []).reduce((a, s) => a + s.mentions, 0)
      + (d.serverInvites?.length || 0);
  };

  // Presence heartbeat; faster while the socket is down.
  let ticks = 0;
  setInterval(() => {
    if (!core.boot) return;
    ticks++;
    if (gameRunning()) active();
    const beat = core.wsUp ? ticks % 9 === 0 : ticks % 3 === 0;
    if (beat || isIdle() !== wasIdle || gameMoved()) sync();
    if (!core.wsUp) emit("poll");
  }, 5000);

  // ---- small shared helpers for the UIs ----
  core.ago = (t) => {
    if (!t) return "a while ago";
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
    return new Date(t).toLocaleDateString();
  };
  core.gameName = (id) => core.boot?.games?.find((g) => g.id === id)?.name || (id ? id[0].toUpperCase() + id.slice(1) : "");
  core.keyLabel = (code) => String(code || "").replace(/^Key|^Digit/, "").replace(/^Numpad/, "Num ").replace(/(Left|Right)$/, " $1");
})();

// Banners (the site's and a game's own; never the End's) fold away with the chevron on their right and open
// again with it. A folded banner is remembered by its text, so a changed banner always opens again.
(() => {
  if (typeof document === "undefined" || typeof MutationObserver !== "function") return;
  const KEY = "lx-banner-folded";
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };
  const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  const slotOf = (b) => (b.classList.contains("lx-end-banner") ? "end" : "site");
  const textOf = (b) => (b.querySelector(".lx-banner-text")?.textContent || "").trim();
  const svg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
  const style = document.createElement("style");
  // Folded: the banner is gone (no height, no strip); only a small tab in its colour hangs at the
  // top right of where it was, to bring it back.
  style.textContent = ".lx-banner.lx-foldable { position: relative; padding-right: 46px; }"
    + ".lx-banner-fold { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; gap: 4px; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 7px; background: rgba(255,255,255,0.12); color: #fff; cursor: pointer; font-family: inherit; font-size: 11.5px; font-weight: 600; line-height: 1; white-space: nowrap; }"
    + ".lx-banner-fold { transition: background-color 0.12s; }"
    + ".lx-banner-fold:hover { background: rgba(255,255,255,0.22); } .lx-banner-fold:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }"
    + ".lx-banner-fold svg { flex: none; transition: transform 0.15s ease; } .lx-banner-fold:active svg { transform: translateY(1px); }"
    + "@media (prefers-reduced-motion: reduce) { .lx-banner-fold, .lx-banner-fold svg { transition: none; } }"
    + ".lx-banner.lx-folded { height: 0; min-height: 0; margin: 0 !important; padding: 0 !important; border: 0; background: none !important; box-shadow: none !important; overflow: visible; z-index: 30; }"
    + ".lx-banner.lx-folded > :not(.lx-banner-fold) { display: none !important; }"
    + ".lx-banner.lx-folded .lx-banner-fold { top: 0; right: 14px; transform: none; width: auto; height: 22px; padding: 0 8px 0 7px; border-radius: 0 0 8px 8px;"
    + " background: linear-gradient(180deg, #175b90, #0e3657); box-shadow: 0 2px 6px rgba(0,0,0,0.35); }"
    + ".lx-banner.lx-end-banner.lx-folded .lx-banner-fold { background: linear-gradient(180deg, #43205f, #26123a); }"
    + ".lx-banner.lx-folded .lx-banner-fold svg { transform: rotate(180deg); }"
    + ".lx-banner.lx-folded .lx-banner-fold:hover { filter: brightness(1.15); }"
    + ".lx-banner-fold .lx-fold-label { display: none; } .lx-banner.lx-folded .lx-banner-fold .lx-fold-label { display: inline; }";
  (document.head || document.documentElement).append(style);
  function sync(b) {
    const text = textOf(b);
    const folded = !!text && read()[slotOf(b)] === hash(text);
    b.classList.toggle("lx-folded", folded);
    const btn = b.querySelector(":scope > .lx-banner-fold");
    if (btn) { btn.setAttribute("aria-expanded", String(!folded)); btn.title = btn.ariaLabel = folded ? "Show the whole message" : "Fold this message away"; }
  }
  function toggle(b) {
    const all = read();
    const text = textOf(b);
    if (b.classList.contains("lx-folded")) delete all[slotOf(b)];
    else if (text) all[slotOf(b)] = hash(text);
    write(all);
    sync(b);
  }
  function enhance(b) {
    // (the End's banner always shows in full: it can't be folded away)
    if (b._lxFold || b.classList.contains("lx-banner-preview") || b.classList.contains("lx-end-banner")) return;
    b._lxFold = true;
    b.classList.add("lx-foldable");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lx-banner-fold";
    btn.innerHTML = `<span class="lx-fold-label">Show message</span>${svg}`;
    btn.addEventListener("click", (e) => { e.stopPropagation(); toggle(b); });
    b.append(btn);
    sync(b);
    // (a new message in the same banner: it opens again)
    new MutationObserver(() => sync(b)).observe(b.querySelector(".lx-banner-text") || b, { childList: true, characterData: true, subtree: true });
  }
  const scan = (root) => { if (root.matches?.(".lx-banner")) enhance(root); root.querySelectorAll?.(".lx-banner").forEach(enhance); };
  const start = () => {
    scan(document);
    new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n); }).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
