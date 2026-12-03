// Friends, parties, presence and chat for the MC-Web site. Talks to /api (a
// Pages Function on D1) and listens on /api/ws for live pushes. Accounts are a
// permanent username plus a password; the browser keeps a session key. The
// username is also the in-game name. Joinable hosts publish their world code;
// Join hands it to the peer-to-peer engine in lan-peer.js and starts the game.
(() => {
  if (globalThis.mcWebFriends) return;
  const KEY_STORE = "mcweb_friends_key";
  const STATUS_LABEL = { online: "Joinable", away: "Away", dnd: "Do not join", invisible: "Invisible", offline: "Offline" };
  const STATUS_HINT = {
    online: "Friends can see you and join your world",
    away: "Shown as away; nobody can join",
    dnd: "Shown as online; nobody can join",
    invisible: "You appear offline",
  };
  const EMOJI = ["👍", "❤️", "😂", "😮", "😢", "🔥"];

  let key = null;
  try { key = localStorage.getItem(KEY_STORE); } catch {}
  let data = null;
  let wantedStatus = null;
  let view = "friends"; // friends | parties | pending | add | settings | chat | newparty
  let chat = null; // {dm: name} | {party: id}
  let msgs = [];
  let lastId = 0;
  let since = 0;
  let seenUpTo = 0;
  let open = false;
  let error = "";
  let syncing = false;
  let setupMode = "create";
  let setupName = "";
  let draft = "";
  let editing = null; // {id, text}
  let picking = null; // message id with the emoji row open
  let showMembers = false;
  let statusMenu = false;
  const typing = new Map(); // chatKey -> Map(name -> until)

  // ---- helpers ----
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const btn = (cls, text, onclick, title) => {
    const b = el("button", cls, text);
    b.type = "button";
    if (title) b.title = title;
    b.onclick = (e) => { e.stopPropagation(); onclick(e); };
    return b;
  };
  const ago = (t) => {
    if (!t) return "a while ago";
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
    return new Date(t).toLocaleDateString();
  };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hue = (name) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const avatar = (who, size, status) => {
    const wrap = el("div", "mf-av");
    wrap.style.width = wrap.style.height = size + "px";
    if (who.avatar) {
      const img = el("img");
      img.src = who.avatar;
      img.alt = "";
      wrap.append(img);
    } else {
      const letter = el("div", "mf-av-letter", (who.name || "?")[0].toUpperCase());
      letter.style.background = `hsl(${hue(who.name || "?")} 55% 45%)`;
      letter.style.fontSize = Math.round(size * 0.45) + "px";
      wrap.append(letter);
    }
    if (status) wrap.append(el("span", "mf-dot mf-" + status));
    return wrap;
  };
  const meName = () => data?.me?.name;
  function statusText(f) {
    if (f.status === "offline") return `Offline · last online ${ago(f.lastSeen)}`;
    const where = f.playingWith ? (f.playingWith === meName() ? "In your world" : `In ${f.playingWith}'s world`)
      : f.worldCode ? "Hosting a world" : "";
    const base = f.status === "away" && f.idleSince ? `Away · idle ${ago(f.idleSince).replace(" ago", "")}`
      : f.status === "online" ? (where ? "" : "Online") : STATUS_LABEL[f.status];
    return [base, where].filter(Boolean).join(" · ");
  }

  async function api(route, body = {}) {
    const res = await fetch("/api/" + route, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) },
      body: JSON.stringify(body),
    });
    let out = {};
    try { out = await res.json(); } catch {}
    if (!res.ok) {
      const err = new Error(out.error || `Request failed (${res.status})`);
      err.status = res.status;
      if (res.status === 401 && key && route !== "login") signedOut();
      throw err;
    }
    return out;
  }
  function setKey(k) {
    key = k;
    try { k ? localStorage.setItem(KEY_STORE, k) : localStorage.removeItem(KEY_STORE); } catch {}
    if (ws) { try { ws.close(); } catch {} }
    if (k) connectWs();
  }
  function signedOut() { setKey(null); data = null; view = "friends"; chat = null; render(); }
  const run = async (fn) => {
    try { error = ""; const out = await fn(); if (out?.me) data = out; } catch (e) { error = e.message; }
    render();
  };

  // ---- lock until a game file is loaded ----
  const unlocked = () => globalThis.mcWebDevRuntimeReady === true;

  // ---- hosting / joining / presence ----
  const lan = () => globalThis.mcWebLan;
  const hostingWorld = () => globalThis.mcWebServer?.hostingWorld?.() === true;
  const myStatus = () => wantedStatus || data?.me?.status || "online";
  let sentCode = null;
  function worldCode() {
    const l = lan();
    if (!l || !data || myStatus() === "invisible" || !hostingWorld()) return null;
    const h = l.hosting();
    if (h.state === "off") l.startHosting().catch(() => {});
    return h.state === "ready" ? h.code : null;
  }
  let joiningName = null;
  let joinedHost = null;

  // auto-away: Joinable shows as Away after no input; still joinable
  const AFK_STORE = "mcweb_friends_afk_minutes";
  let afkMinutes = 5;
  try { const v = localStorage.getItem(AFK_STORE); if (v !== null && [0, 5, 10, 15].includes(Number(v))) afkMinutes = Number(v); } catch {}
  let lastInput = Date.now();
  let wasIdle = false;
  const isIdle = () => afkMinutes > 0 && myStatus() === "online" && Date.now() - lastInput >= afkMinutes * 60_000;
  const shownStatus = () => myStatus() === "invisible" ? "offline" : isIdle() ? "away" : myStatus();
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"]) {
    addEventListener(type, () => {
      lastInput = Date.now();
      if (wasIdle) { wasIdle = false; sync(); }
    }, { capture: true, passive: true });
  }

  async function sync() {
    if (!key || syncing) return;
    syncing = true;
    try {
      const before = data;
      const code = worldCode();
      wasIdle = isIdle();
      data = await api("sync", {
        status: myStatus(), worldCode: code, idleSince: wasIdle ? lastInput : null,
        playingWith: lan()?.joinState?.() === "connected" ? joinedHost : null,
      });
      sentCode = code;
      wantedStatus = null;
      error = "";
      if (before) notifyChanges(before, data);
    } catch (e) {
      error = e.message;
    } finally {
      syncing = false;
      render();
    }
  }

  // ---- live socket (falls back to polling while it's down) ----
  let ws = null;
  let wsUp = false;
  let wsDelay = 2000;
  let syncSoon = null;
  function connectWs() {
    if (!key || ws) return;
    let sock;
    try { sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`, ["k." + key]); } catch { return; }
    ws = sock;
    sock.onopen = () => { wsUp = true; wsDelay = 2000; sync(); loadChat(); };
    sock.onmessage = (e) => {
      if (e.data === "pong" || e.data === '{"type":"PONG"}') return;
      try { onEvent(JSON.parse(e.data)); } catch {}
    };
    sock.onclose = () => {
      if (ws === sock) { ws = null; wsUp = false; }
      if (key) setTimeout(connectWs, wsDelay);
      wsDelay = Math.min(wsDelay * 2, 60_000);
    };
  }
  // (the hub answers this itself without waking: no Durable Object request)
  setInterval(() => { if (wsUp) try { ws.send('{"type":"HEARTBEAT"}'); } catch {} }, 30_000);
  const chatKey = (c) => c ? (c.dm ? "u:" + c.dm : "p:" + c.party) : "";
  const evKey = (ev) => ev.dm ? "u:" + ev.dm : ev.party != null ? "p:" + ev.party : "";
  function onEvent(ev) {
    const here = open && view === "chat" && chatKey(chat) === evKey(ev);
    if (ev.t === "sync") {
      clearTimeout(syncSoon);
      syncSoon = setTimeout(sync, 300);
    } else if (ev.t === "msg") {
      if (here) loadChat(); else sync();
      if (!here && ev.from !== meName()) {
        const party = ev.party != null ? data?.parties.find((p) => p.id === ev.party) : null;
        toast(`💬 ${ev.from}${party ? " in " + party.name : ""} · press ${keyLabel(hotkey)}`);
      }
    } else if (ev.t === "edit" || ev.t === "seen") {
      if (here) loadChat();
    } else if (ev.t === "typing") {
      const k = evKey(ev);
      if (!typing.has(k)) typing.set(k, new Map());
      typing.get(k).set(ev.from, Date.now() + 4000);
      paintTyping();
    } else if (ev.t === "kick") {
      toast(`${ev.from} removed you from their world.`);
      setTimeout(() => location.reload(), 2500);
    }
  }

  // ---- chat ----
  async function loadChat() {
    if (!chat || !open || view !== "chat" || !key) return;
    const want = chatKey(chat);
    try {
      const out = await api("messages", { ...(chat.dm ? { with: chat.dm } : { party: chat.party }), after: lastId, ...(since ? { since } : {}) });
      if (chatKey(chat) !== want) return;
      const byId = new Map(msgs.map((m) => [m.id, m]));
      for (const m of out.messages) {
        if (m.deleted) byId.delete(m.id); else byId.set(m.id, m);
        lastId = Math.max(lastId, m.id);
      }
      msgs = [...byId.values()].sort((a, b) => a.id - b.id);
      since = out.now;
      const seenChanged = out.seenUpTo !== seenUpTo;
      seenUpTo = out.seenUpTo;
      if (chat.dm && data?.unread) delete data.unread[chat.dm];
      if (chat.party != null) { const p = data?.parties.find((x) => x.id === chat.party); if (p) p.unread = 0; }
      if (out.messages.length || seenChanged) render(true);
    } catch (e) {
      if (e.status === 403) { chat = null; view = "friends"; }
      error = e.message;
      render();
    }
  }
  function openChat(c) {
    chat = c;
    msgs = [];
    lastId = since = seenUpTo = 0;
    draft = "";
    editing = picking = null;
    showMembers = false;
    view = "chat";
    render();
    loadChat();
  }
  const target = () => chat.dm ? { to: chat.dm } : { party: chat.party };
  async function send(body) {
    try {
      await api("send", { ...target(), body });
      await loadChat();
    } catch (e) { error = e.message; render(); }
  }
  let typingSent = 0;
  function sendTyping() {
    if (Date.now() - typingSent < 3000) return;
    typingSent = Date.now();
    api("typing", chat.dm ? { with: chat.dm } : { party: chat.party }).catch(() => {});
  }
  let typingEl = null;
  function paintTyping() {
    if (!typingEl || !chat) return;
    const now = Date.now();
    const names = [...(typing.get(chatKey(chat)) || new Map())].filter(([, until]) => until > now).map(([n]) => n);
    typingEl.textContent = names.length ? `${names.join(", ")} ${names.length > 1 ? "are" : "is"} typing…` : "";
  }
  setInterval(paintTyping, 1000);

  // ---- pictures ----
  function shrink(source, w, h, max, quality) {
    const scale = Math.min(1, max / Math.max(w, h));
    const canvas = el("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx, url: canvas.toDataURL("image/jpeg", quality) };
  }
  async function sendPicture(source, w, h) {
    let { url } = shrink(source, w, h, 1280, 0.8);
    if (url.length > 690_000) url = shrink(source, w, h, 960, 0.6).url;
    try {
      const { id } = await api("image", { data: url });
      await send("::img::" + id);
    } catch (e) { error = e.message; render(); }
  }
  function attachPicture() {
    const input = el("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try { const bmp = await createImageBitmap(file); await sendPicture(bmp, bmp.width, bmp.height); }
      catch { error = "That picture couldn't be read."; render(); }
    };
    input.click();
  }
  async function screenshot() {
    const canvas = document.getElementById("minecraft-canvas");
    if (!canvas || canvas.hidden || !globalThis.mcWebFirstFrame) { error = "Start the game to take a screenshot."; return render(); }
    // Copy right after a frame is drawn, before the browser clears it.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    await new Promise((r) => requestAnimationFrame(r));
    const test = shrink(canvas, canvas.width, canvas.height, 64, 0.5);
    const px = test.ctx.getImageData(0, 0, test.canvas.width, test.canvas.height).data;
    let lit = 0;
    for (let i = 0; i < px.length; i += 16) lit += px[i] + px[i + 1] + px[i + 2] > 30 ? 1 : 0;
    if (!lit) { error = "The screenshot came out blank on this renderer. Press F2 in game instead, then send it with 🖼."; return render(); }
    toast("Screenshot sent.");
    await sendPicture(canvas, canvas.width, canvas.height);
  }
  function pickAvatar() {
    const input = el("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const bmp = await createImageBitmap(file);
        const side = Math.min(bmp.width, bmp.height);
        const canvas = el("canvas");
        canvas.width = canvas.height = 256;
        canvas.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
        let url = canvas.toDataURL("image/webp", 0.85);
        if (!url.startsWith("data:image/webp")) url = canvas.toDataURL("image/jpeg", 0.85);
        run(() => api("avatar", { avatar: url }));
      } catch { error = "That picture couldn't be read."; render(); }
    };
    input.click();
  }

  // ---- join ----
  function join(name, code) {
    if (globalThis.mcWebFirstFrame) {
      error = "You're already in Minecraft. Reload the page, then press Join.";
      return render();
    }
    const l = lan();
    if (!l || !code) { error = "That world isn't open right now."; return render(); }
    joiningName = name;
    l.join(code).catch((e) => { toast(e.message); joiningName = null; });
    l.autoJoinWhenReady();
    toast(`Looking for ${name}'s world…`);
    open = false;
    render();
    // Connect first and start the game after, like the old JOIN A FRIEND
    // panel: booting the game while WebRTC negotiates starves the page and
    // made connections time out on Chromebooks.
  }
  // A click-to-play prompt once connected, so fullscreen is still allowed.
  function playPrompt(name) {
    document.querySelector(".mf-play")?.remove();
    const box = el("div", "mf-toast mf-play");
    box.style.cssText += ";display:flex;gap:12px;align-items:center;pointer-events:auto";
    box.append(el("span", null, `Connected to ${name}'s world.`), btn("mf-join", "PLAY", () => {
      box.remove();
      const play = document.getElementById("dev-play-button");
      if (globalThis.mcWebDevRuntimeReady && play && !play.disabled) play.click();
      else toast("Load your game file first, then press PLAY MINECRAFT.");
    }));
    document.body.append(box);
  }
  let lastJoinState = null;
  const watchLan = () => {
    const l = lan();
    if (!l) return;
    l.onChange(() => {
      const st = l.joinState();
      if (joiningName && st !== lastJoinState) {
        if (st === "connecting") toast(`Found ${joiningName}'s world. Connecting…`);
        else if (st === "connected") { joinedHost = joiningName; sync(); if (!globalThis.mcWebFirstFrame) playPrompt(joiningName); }
        else if (st === "could not connect") { toast(l.joinError() || "Couldn't connect. Try again."); joiningName = null; }
        else if (st === "closed") { document.querySelector(".mf-play")?.remove(); toast(`Disconnected from ${joiningName}'s world.`); joiningName = joinedHost = null; sync(); }
      }
      lastJoinState = st;
      const h = l.hosting();
      if (h.state === "ready" && h.code !== sentCode) sync();
    });
  };

  // ---- UI ----
  const style = el("style");
  style.textContent = `
.mf-fab{position:fixed;right:18px;bottom:18px;z-index:120;display:flex;align-items:center;gap:8px;padding:6px 14px 6px 6px;
 border:0;border-radius:999px;background:#2b2d31;color:#f2f3f5;font:600 14px/1 system-ui,Segoe UI,sans-serif;cursor:pointer;
 box-shadow:0 6px 24px rgba(0,0,0,.45);transition:transform .12s,background .12s}
.mf-fab:hover{background:#35373c;transform:translateY(-1px)}
.mf-badge{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#f23f43;color:#fff;font:700 11px/18px system-ui;text-align:center}
.mf-panel{position:fixed;right:18px;bottom:76px;z-index:121;width:min(400px,calc(100vw - 36px));height:min(640px,calc(100vh - 110px));
 display:flex;flex-direction:column;background:#313338;color:#dbdee1;border-radius:14px;overflow:hidden;
 font:14px/1.35 system-ui,Segoe UI,sans-serif;box-shadow:0 12px 48px rgba(0,0,0,.55);border:1px solid #1e1f22}
.mf-panel *{box-sizing:border-box}.mf-panel button{font:inherit}
.mf-head{display:flex;align-items:center;gap:10px;padding:12px;background:#2b2d31;border-bottom:1px solid #1e1f22}
.mf-name{font-weight:700;color:#f2f3f5}.mf-head .mf-name{font-size:15px}
.mf-sub{color:#949ba4;font-size:12px}
.mf-grow{flex:1;min-width:0}.mf-ell{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mf-av{position:relative;flex:none;border-radius:50%}
.mf-av img,.mf-av-letter{width:100%;height:100%;border-radius:50%;object-fit:cover;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700}
.mf-dot{position:absolute;right:-2px;bottom:-2px;width:14px;height:14px;border-radius:50%;border:3px solid #2b2d31}
.mf-online{background:#23a55a}.mf-away{background:#f0b232}.mf-dnd{background:#f23f43}.mf-offline,.mf-invisible{background:#80848e}
.mf-click{cursor:pointer}
.mf-tabs{display:flex;gap:4px;padding:8px 10px;border-bottom:1px solid #1e1f22}
.mf-tab{flex:1;padding:6px 4px;border:0;border-radius:6px;background:none;color:#b5bac1;cursor:pointer;font-weight:600;white-space:nowrap}
.mf-tab:hover{background:#3a3c42;color:#dbdee1}.mf-tab.on{background:#404249;color:#fff}
.mf-tab.add{color:#23a55a}.mf-tab.add.on{background:#23a55a;color:#fff}
.mf-body{flex:1;overflow:auto;padding:8px}
.mf-body::-webkit-scrollbar,.mf-msgs::-webkit-scrollbar{width:8px}.mf-body::-webkit-scrollbar-thumb,.mf-msgs::-webkit-scrollbar-thumb{background:#1a1b1e;border-radius:4px}
.mf-sect{padding:10px 6px 6px;color:#949ba4;font:700 11px system-ui;text-transform:uppercase;letter-spacing:.04em}
.mf-row{display:flex;align-items:center;gap:10px;padding:8px;border-radius:8px}
.mf-row:hover{background:#393b41}
.mf-icon{width:34px;height:34px;flex:none;border:0;border-radius:50%;background:#2b2d31;color:#dbdee1;cursor:pointer;font-size:15px}
.mf-icon:hover{background:#1e1f22;color:#fff}.mf-icon.hot{background:#f23f43;color:#fff;font-weight:700;font-size:12px}
.mf-join{padding:7px 14px;border:0;border-radius:6px;background:#23a55a;color:#fff;font-weight:700;cursor:pointer}
.mf-join:hover{background:#1a8a4a}
.mf-btn{padding:8px 14px;border:0;border-radius:6px;background:#5865f2;color:#fff;font-weight:600;cursor:pointer}
.mf-btn:hover{background:#4752c4}.mf-btn.grey{background:#4e5058}.mf-btn.grey:hover{background:#6d6f78}
.mf-btn.red{background:#da373c}.mf-btn.small{padding:5px 10px;font-size:12px}.mf-btn:disabled{opacity:.5;cursor:default}
.mf-input{width:100%;padding:10px 12px;border:0;border-radius:8px;background:#1e1f22;color:#f2f3f5;font:inherit;outline:none}
.mf-input:focus{box-shadow:0 0 0 2px #5865f2}
.mf-stack>*+*{margin-top:8px}
.mf-err{margin:6px 10px;padding:8px 10px;border-radius:6px;background:rgba(242,63,67,.15);color:#fa777c;font-size:13px}
.mf-empty{padding:40px 20px;text-align:center;color:#949ba4}
.mf-card{padding:18px}.mf-card h2{margin:0 0 6px;color:#f2f3f5;font-size:20px}.mf-card p{margin:0 0 14px;color:#b5bac1}
.mf-warn{padding:10px 12px;margin:0 0 12px;border-radius:8px;background:rgba(240,178,50,.12);color:#f0b232;font-size:13px}
.mf-link{background:none;border:0;padding:0;color:#00a8fc;cursor:pointer}.mf-link:hover{text-decoration:underline}
.mf-status{position:relative}
.mf-menu{position:absolute;top:100%;left:0;z-index:5;width:250px;margin-top:6px;padding:6px;background:#111214;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.mf-opt{display:flex;gap:10px;align-items:flex-start;width:100%;padding:8px;border:0;border-radius:4px;background:none;color:#dbdee1;text-align:left;cursor:pointer}
.mf-opt:hover{background:#5865f2;color:#fff}.mf-opt:hover .mf-sub{color:#e0e3ff}
.mf-opt .mf-dot{position:static;flex:none;margin-top:3px;border:0;width:10px;height:10px}
.mf-msgs{flex:1;overflow:auto;padding:14px 12px 6px;display:flex;flex-direction:column}
.mf-msg{position:relative;display:flex;gap:10px;padding:4px 6px;margin:0 -6px;border-radius:6px}
.mf-msg:hover{background:#2e3035}
.mf-msg.cont{padding-top:1px}.mf-msg.cont .mf-msg-head{display:none}.mf-spacer{width:36px;flex:none}
.mf-msg-head{display:flex;gap:8px;align-items:baseline}
.mf-msg-text{white-space:pre-wrap;word-break:break-word;color:#dbdee1}.mf-msg-text a{color:#00a8fc}
.mf-edited{color:#949ba4;font-size:11px}
.mf-tools{position:absolute;right:6px;top:-12px;display:none;gap:2px;padding:2px;background:#2b2d31;border:1px solid #1e1f22;border-radius:6px}
.mf-msg:hover .mf-tools,.mf-tools.on{display:flex}
.mf-tools button{border:0;background:none;color:#b5bac1;cursor:pointer;padding:2px 6px;border-radius:4px;font-size:14px}
.mf-tools button:hover{background:#404249;color:#fff}
.mf-reacts{display:flex;gap:4px;flex-wrap:wrap;margin-top:4px}
.mf-chip{padding:1px 7px;border:1px solid transparent;border-radius:8px;background:#2b2d31;color:#dbdee1;cursor:pointer;font-size:13px}
.mf-chip.mine{background:rgba(88,101,242,.25);border-color:#5865f2}
.mf-img{display:block;max-width:100%;max-height:260px;margin-top:4px;border-radius:8px;cursor:zoom-in}
.mf-invite{margin-top:4px;padding:12px;border-radius:8px;background:#2b2d31;display:flex;gap:10px;align-items:center}
.mf-seen{align-self:flex-end;color:#949ba4;font-size:11px;padding:2px 4px}
.mf-typing{height:16px;padding:0 14px;color:#b5bac1;font-size:12px}
.mf-compose{display:flex;gap:6px;align-items:center;padding:6px 12px 10px}
.mf-members{max-height:45%;overflow:auto;padding:6px 8px;border-bottom:1px solid #1e1f22;background:#2b2d31}
.mf-check{display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:6px;cursor:pointer}
.mf-check:hover{background:#393b41}
.mf-toast{position:fixed;left:50%;top:16px;z-index:130;transform:translateX(-50%);padding:10px 16px;border-radius:8px;
 background:#111214;color:#f2f3f5;font:14px system-ui;box-shadow:0 8px 24px rgba(0,0,0,.5)}
`;
  const fab = btn("mf-fab", "", () => toggle());
  const panel = el("div", "mf-panel");
  panel.hidden = true;
  // Keep typing and clicks inside the panel away from the game's handlers.
  for (const type of ["keydown", "keyup", "keypress", "mousedown", "mouseup", "wheel", "contextmenu"]) {
    panel.addEventListener(type, (e) => e.stopPropagation());
    fab.addEventListener(type, (e) => e.stopPropagation());
  }
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && open && !editing) { open = false; statusMenu = false; render(); }
  });
  function toggle(force) {
    open = force ?? !open;
    if (open) { sync(); if (view === "chat") loadChat(); }
    render();
  }

  function toast(text) {
    const t = el("div", "mf-toast", text);
    t.style.top = 16 + document.querySelectorAll(".mf-toast").length * 48 + "px";
    document.body.append(t);
    setTimeout(() => t.remove(), 4500);
  }

  // ---- hotkey (default P, rebindable in ⚙) ----
  const HOTKEY_STORE = "mcweb_friends_hotkey";
  let hotkey = "KeyP";
  try { hotkey = localStorage.getItem(HOTKEY_STORE) || hotkey; } catch {}
  let binding = false;
  let swallowUp = null;
  function keyLabel(code) { return code.replace(/^Key|^Digit/, "").replace(/^Numpad/, "Num ").replace(/(Left|Right)$/, " $1"); }
  const editable = (t) => t instanceof Element && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  addEventListener("keydown", (e) => {
    if (binding) {
      e.preventDefault();
      e.stopPropagation();
      binding = false;
      if (e.code !== "Escape") {
        hotkey = e.code;
        try { localStorage.setItem(HOTKEY_STORE, hotkey); } catch {}
        toast(`Friends hotkey set to ${keyLabel(hotkey)}.`);
      }
      swallowUp = e.code;
      return render();
    }
    if (e.code !== hotkey || e.repeat || e.ctrlKey || e.altKey || e.metaKey || editable(e.target)) return;
    const locked = !!document.pointerLockElement;
    // In game with the cursor free means a Minecraft screen (chat, inventory,
    // a sign) is open and may be taking text: leave the key to the game.
    if (globalThis.mcWebFirstFrame && !locked && !open) return;
    e.preventDefault();
    e.stopPropagation();
    swallowUp = e.code;
    if (locked) document.exitPointerLock();
    toggle();
    if (!open) document.getElementById("minecraft-canvas")?.focus({ preventScroll: true });
  }, true);
  addEventListener("keyup", (e) => {
    if (e.code !== swallowUp) return;
    swallowUp = null;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function notifyChanges(before, after) {
    const press = ` · press ${keyLabel(hotkey)}`;
    const had = new Set((before.incoming || []).map((r) => r.name));
    for (const r of after.incoming || []) if (!had.has(r.name)) toast(`👋 ${r.name} sent you a friend request${press}`);
    if (!wsUp) {
      for (const [name, n] of Object.entries(after.unread || {})) {
        if (n > (before.unread?.[name] || 0) && !(open && view === "chat" && chat?.dm === name)) toast(`💬 New message from ${name}${press}`);
      }
    }
  }

  const baseTitle = document.title;
  function renderFab() {
    fab.replaceChildren();
    const unread = Object.values(data?.unread || {}).reduce((a, b) => a + b, 0)
      + (data?.parties || []).reduce((a, p) => a + p.unread, 0) + (data?.incoming?.length || 0);
    document.title = unread ? `(${unread}) ${baseTitle}` : baseTitle;
    fab.append(data?.me ? avatar(data.me, 30, shownStatus()) : avatar({ name: "+" }, 30));
    fab.append(el("span", null, "Friends"));
    if (unread) fab.append(el("span", "mf-badge", String(unread)));
    fab.title = `Friends (${keyLabel(hotkey)})`;
    const hide = !!document.pointerLockElement;
    fab.style.display = hide ? "none" : "";
    panel.style.display = hide ? "none" : "";
  }

  // The start page's player name IS the username once signed in.
  let claimBtn = null;
  function syncPlayerName() {
    const input = document.getElementById("player-name");
    if (!input) return;
    const section = input.closest("section");
    const note = section?.querySelector(".fine-print");
    const title = section?.querySelector("h2");
    if (!claimBtn) {
      claimBtn = btn("mc-button", "CREATE ACCOUNT OR LOG IN", () => {
        setupName = input.value.trim();
        view = "friends";
        toggle(true);
      });
      claimBtn.style.marginTop = "8px";
      input.after(claimBtn);
    }
    const name = data?.me?.name;
    if (name && input.value !== name) {
      input.value = name;
      input.dispatchEvent(new Event("input"));
    }
    input.readOnly = !!key;
    claimBtn.hidden = !!key;
    if (title) title.textContent = key ? "1. Your account" : "1. Your username";
    if (note) note.textContent = key
      ? "This is your permanent username: your in-game name and the name friends add you by. Worlds are saved in this browser under it."
      : "3–16 letters, numbers or underscores. Make an account to keep this name for good and use Friends. Worlds are saved in this browser under this name.";
  }

  function setupView() {
    const card = el("div", "mf-card mf-stack");
    if (!unlocked()) setupMode = "login";
    const creating = setupMode === "create";
    card.append(el("h2", null, creating ? "Create your account" : "Log in"));
    card.append(el("p", null, creating
      ? "Your username is your in-game name too, and friends add you with it. Letters, numbers and _ (3-16)."
      : "Use your username and password."));
    const name = el("input", "mf-input");
    if (creating) name.maxLength = 16; // (renamed accounts can be longer, so signing in has no limit)
    name.placeholder = "Username";
    name.autocomplete = "username";
    const saved = setupName || globalThis.mcWebOfflineProfile?.savedName?.();
    if (saved && saved !== "Player") name.value = saved;
    const pw = el("input", "mf-input");
    pw.type = "password";
    pw.placeholder = "Password (6+ characters)";
    pw.autocomplete = creating ? "new-password" : "current-password";
    const pw2 = el("input", "mf-input");
    pw2.type = "password";
    pw2.placeholder = "Password again";
    pw2.autocomplete = "new-password";
    const go = btn("mf-btn", creating ? "Create account" : "Log in", async () => {
      if (creating && pw.value !== pw2.value) { error = "The passwords don't match."; return render(); }
      if (creating && !confirm(`Create the account "${name.value.trim()}"?

This username is permanent and can never be changed. Make sure it isn't offensive.`)) return;
      go.disabled = true;
      try {
        const out = await api(creating ? "register" : "login", { name: name.value.trim(), password: pw.value });
        data = out;
        setKey(out.key);
        error = "";
        setupName = "";
        toast(`Welcome, ${out.me.name}!`);
      } catch (e) { error = e.message; }
      go.disabled = false;
      render();
    });
    go.style.width = "100%";
    for (const i of [name, pw, pw2]) i.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
    card.append(name, pw);
    if (creating) card.append(pw2);
    card.append(go);
    const swap = el("div", "mf-sub");
    swap.style.marginTop = "16px";
    swap.append(creating ? "Already have an account? " : "New here? ",
      btn("mf-link", creating ? "Log in" : "Create an account", () => { setupMode = creating ? "login" : "create"; setupName = name.value; error = ""; render(); }));
    card.append(unlocked() ? swap : el("div", "mf-sub", "Load your game file to create a new account."));
    setTimeout(() => (name.value ? pw : name).focus(), 0);
    return card;
  }

  function header() {
    const head = el("div", "mf-head");
    const av = avatar(data.me, 40, shownStatus());
    av.classList.add("mf-click");
    av.title = "Change profile picture";
    av.onclick = pickAvatar;
    const info = el("div", "mf-grow mf-status");
    const st = el("div", "mf-sub mf-click", (isIdle() ? "Joinable · auto-away" : STATUS_LABEL[myStatus()]) + " ▾");
    st.onclick = (e) => { e.stopPropagation(); statusMenu = !statusMenu; render(); };
    info.append(el("div", "mf-name mf-ell", data.me.name), st);
    if (statusMenu) {
      const menu = el("div", "mf-menu");
      for (const s of ["online", "away", "dnd", "invisible"]) {
        const o = btn("mf-opt", "", () => { wantedStatus = s; statusMenu = false; sync(); render(); });
        const text = el("div");
        text.append(el("div", null, STATUS_LABEL[s]), el("div", "mf-sub", STATUS_HINT[s]));
        o.append(el("span", "mf-dot mf-" + s), text);
        menu.append(o);
      }
      info.append(menu);
    }
    head.append(av, info,
      btn("mf-icon", "⚙", () => { view = view === "settings" ? "friends" : "settings"; render(); }, "Settings"),
      btn("mf-icon", "✕", () => toggle(false), "Close"));
    return head;
  }

  function tabs() {
    const bar = el("div", "mf-tabs");
    const pending = data.incoming.length;
    const partyUnread = data.parties.reduce((a, p) => a + p.unread, 0);
    const mk = (id, label, cls = "") => btn(`mf-tab ${cls} ${view === id || (id === "parties" && view === "newparty") ? "on" : ""}`, label, () => { view = id; render(); });
    bar.append(mk("friends", "Messages"), mk("parties", partyUnread ? `Parties (${partyUnread})` : "Parties"),
      mk("pending", pending ? `Pending (${pending})` : "Pending"), mk("add", "Add", "add"));
    return bar;
  }

  function friendRow(f, extra) {
    const row = el("div", "mf-row");
    const info = el("div", "mf-grow");
    info.append(el("div", "mf-name mf-ell", f.name), el("div", "mf-sub mf-ell", statusText(f)));
    row.append(avatar(f, 36, f.status), info);
    if (extra) row.append(extra);
    else if (f.worldCode && f.playingWith !== meName()) row.append(btn("mf-join", "Join", () => join(f.name, f.worldCode), "Join their world"));
    if (data.friends.some((x) => x.name === f.name)) {
      const unread = data.unread[f.name];
      if (unread) row.append(el("span", "mf-badge", String(unread)));
      row.classList.add("mf-click");
      row.title = "Message " + f.name;
      row.onclick = () => openChat({ dm: f.name });
    }
    return row;
  }

  function friendsView() {
    const body = el("div", "mf-body");
    if (!data.me.hasPassword) {
      const w = el("div", "mf-warn mf-click", "⚠ Set a password so you can log in on other devices and never lose this account. Click here.");
      w.onclick = () => { view = "settings"; render(); };
      body.append(w);
    }
    const inMine = [...data.friends, ...data.parties.flatMap((p) => p.members)]
      .filter((f, i, all) => f.playingWith === meName() && all.findIndex((x) => x.name === f.name) === i);
    if (inMine.length) {
      body.append(el("div", "mf-sect", `In your world — ${inMine.length}`));
      for (const f of inMine) {
        body.append(friendRow(f, btn("mf-btn grey small", "Kick", () => {
          if (confirm(`Kick ${f.name} from your world?`)) run(() => api("kick", { name: f.name }).then(() => toast(`${f.name} was kicked.`)));
        })));
      }
    }
    if (!data.friends.length) {
      body.append(el("div", "mf-empty", "No friends yet. Add one with their username."));
      return body;
    }
    const order = { online: 0, dnd: 1, away: 2, offline: 3 };
    const list = [...data.friends].sort((a, b) => order[a.status] - order[b.status]
      || (b.worldCode ? 1 : 0) - (a.worldCode ? 1 : 0) || a.name.localeCompare(b.name));
    const on = list.filter((f) => f.status !== "offline");
    const off = list.filter((f) => f.status === "offline");
    if (on.length) body.append(el("div", "mf-sect", `Online — ${on.length}`), ...on.map((f) => friendRow(f)));
    if (off.length) body.append(el("div", "mf-sect", `Offline — ${off.length}`), ...off.map((f) => friendRow(f)));
    return body;
  }

  function partiesView() {
    const body = el("div", "mf-body");
    const make = btn("mf-btn", "＋ New party", () => { view = "newparty"; render(); });
    make.style.cssText = "width:100%;margin-bottom:8px";
    body.append(make);
    if (!data.parties.length) {
      body.append(el("div", "mf-empty", "Parties are group chats. Everyone in one can see each other and join whoever's hosting."));
      return body;
    }
    for (const p of data.parties) {
      const row = el("div", "mf-row mf-click");
      row.onclick = () => openChat({ party: p.id });
      const info = el("div", "mf-grow");
      const online = p.members.filter((m) => m.status !== "offline").length;
      const hosting = p.members.find((m) => m.worldCode);
      info.append(el("div", "mf-name mf-ell", p.name),
        el("div", "mf-sub mf-ell", `${p.members.length + 1} members · ${online} online${hosting ? ` · ${hosting.name} is hosting` : ""}`));
      row.append(avatar({ name: p.name }, 36), info);
      if (p.unread) row.append(el("span", "mf-badge", String(p.unread)));
      body.append(row);
    }
    return body;
  }

  function newPartyView() {
    const card = el("div", "mf-card mf-stack");
    card.append(el("h2", null, "New party"), el("p", null, "Pick friends to add. You can add more later."));
    const name = el("input", "mf-input");
    name.placeholder = "Party name";
    name.maxLength = 32;
    card.append(name);
    const picked = new Set();
    for (const f of data.friends) {
      const row = el("label", "mf-check");
      const box = el("input");
      box.type = "checkbox";
      box.onchange = () => box.checked ? picked.add(f.name) : picked.delete(f.name);
      row.append(box, avatar(f, 28, f.status), el("span", "mf-name", f.name));
      card.append(row);
    }
    if (!data.friends.length) card.append(el("div", "mf-sub", "Add some friends first."));
    const go = btn("mf-btn", "Create party", async () => {
      go.disabled = true;
      try {
        const out = await api("party_create", { name: name.value.trim(), members: [...picked] });
        data = out;
        openChat({ party: out.party });
      } catch (e) { error = e.message; go.disabled = false; render(); }
    });
    go.style.width = "100%";
    card.append(go);
    const wrap = el("div", "mf-body");
    wrap.append(card);
    setTimeout(() => name.focus(), 0);
    return wrap;
  }

  function pendingView() {
    const body = el("div", "mf-body");
    if (!data.incoming.length && !data.outgoing.length) { body.append(el("div", "mf-empty", "No pending requests.")); return body; }
    if (data.incoming.length) body.append(el("div", "mf-sect", `Incoming — ${data.incoming.length}`));
    for (const r of data.incoming) {
      const row = el("div", "mf-row");
      const info = el("div", "mf-grow");
      info.append(el("div", "mf-name mf-ell", r.name), el("div", "mf-sub", "Wants to be friends · " + ago(r.created)));
      row.append(avatar(r, 36), info,
        btn("mf-icon", "✓", () => run(() => api("respond", { name: r.name, accept: true })), "Accept"),
        btn("mf-icon", "✕", () => run(() => api("respond", { name: r.name, accept: false })), "Ignore"),
        btn("mf-icon", "⛔", () => { if (confirm(`Block ${r.name}? They won't be able to find or message you.`)) run(() => api("block", { name: r.name })); }, "Block"));
      body.append(row);
    }
    if (data.outgoing.length) body.append(el("div", "mf-sect", `Sent — ${data.outgoing.length}`));
    for (const r of data.outgoing) {
      const row = el("div", "mf-row");
      const info = el("div", "mf-grow");
      info.append(el("div", "mf-name mf-ell", r.name), el("div", "mf-sub", "Request sent · " + ago(r.created)));
      row.append(avatar(r, 36), info, btn("mf-icon", "✕", () => run(() => api("cancel", { name: r.name })), "Cancel"));
      body.append(row);
    }
    return body;
  }

  function addView() {
    const card = el("div", "mf-card mf-stack");
    card.append(el("h2", null, "Add a friend"), el("p", null, "Type their username. Once they accept, you're friends."));
    const input = el("input", "mf-input");
    input.placeholder = "Username";
    const go = btn("mf-btn", "Send friend request", async () => {
      const name = input.value.trim();
      if (!name) return;
      go.disabled = true;
      try {
        data = await api("request", { name });
        error = "";
        toast(data.friends.some((f) => f.name.toLowerCase() === name.toLowerCase())
          ? `You and ${name} are now friends.` : `Friend request sent to ${name}.`);
        input.value = "";
      } catch (e) { error = e.message; }
      go.disabled = false;
      render();
    });
    input.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
    go.style.width = "100%";
    card.append(input, go);
    setTimeout(() => input.focus(), 0);
    return card;
  }

  function settingsView() {
    const card = el("div", "mf-card");
    card.append(el("h2", null, data.me.name), el("p", null, "Member since " + new Date(data.me.created).toLocaleDateString()));
    const row = el("div");
    row.style.cssText = "display:flex;gap:8px;margin-bottom:18px";
    row.append(btn("mf-btn", "Change picture", pickAvatar));
    if (data.me.avatar) row.append(btn("mf-btn grey", "Remove picture", () => run(() => api("avatar", { avatar: null }))));
    card.append(row);

    card.append(el("div", "mf-sect", data.me.hasPassword ? "Change password" : "Set a password"));
    if (!data.me.hasPassword) card.append(el("div", "mf-warn", "This account has no password yet. Set one to log in on other devices."));
    const pwBox = el("div", "mf-stack");
    const old = el("input", "mf-input");
    old.type = "password";
    old.placeholder = "Current password";
    old.autocomplete = "current-password";
    const pw = el("input", "mf-input");
    pw.type = "password";
    pw.placeholder = "New password (6+ characters)";
    pw.autocomplete = "new-password";
    if (data.me.hasPassword) pwBox.append(old);
    pwBox.append(pw, btn("mf-btn grey", "Save password", () => run(async () => {
      const out = await api("password", { old: old.value, password: pw.value });
      toast("Password saved. Other devices were logged out.");
      return out;
    })));
    pwBox.style.marginBottom = "14px";
    card.append(pwBox);

    card.append(el("div", "mf-sect", "Auto-away"));
    card.append(el("p", null, "When you're Joinable and haven't touched anything for a while, friends see you as Away. They can still join."));
    const afkRow = el("div");
    afkRow.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px";
    for (const m of [5, 10, 15, 0]) {
      afkRow.append(btn(m === afkMinutes ? "mf-btn" : "mf-btn grey", m ? `${m} min` : "Off", () => {
        afkMinutes = m;
        try { localStorage.setItem(AFK_STORE, String(m)); } catch {}
        sync();
      }));
    }
    card.append(afkRow);
    card.append(el("div", "mf-sect", "Friends hotkey"));
    card.append(el("p", null, "Opens this panel, even while you're playing. Doesn't fire while you're typing."));
    card.append(btn("mf-btn grey", binding ? "Press a key… (Esc cancels)" : `Hotkey: ${keyLabel(hotkey)} · change`, () => { binding = true; render(); }));

    if (data.friends.length) {
      card.append(el("div", "mf-sect", "Friends"));
      for (const f of data.friends) {
        const r = el("div", "mf-row");
        r.append(avatar(f, 28), el("div", "mf-grow mf-name mf-ell", f.name),
          btn("mf-btn grey small", "Remove", () => { if (confirm(`Remove ${f.name} from your friends?`)) run(() => api("remove", { name: f.name })); }),
          btn("mf-btn red small", "Block", () => { if (confirm(`Block ${f.name}? This also removes them as a friend.`)) run(() => api("block", { name: f.name })); }));
        card.append(r);
      }
    }
    if (data.blocked.length) {
      card.append(el("div", "mf-sect", "Blocked"));
      for (const n of data.blocked) {
        const r = el("div", "mf-row");
        r.append(el("div", "mf-grow mf-name mf-ell", n), btn("mf-btn grey small", "Unblock", () => run(() => api("unblock", { name: n }))));
        card.append(r);
      }
    }
    const out = btn("mf-btn red", "Log out", async () => {
      if (!data.me.hasPassword && !confirm("This account has no password. If you log out you can't get back in. Log out anyway?")) return;
      try { await api("logout"); } catch {}
      signedOut();
    });
    out.style.marginTop = "18px";
    card.append(out);
    const wrap = el("div", "mf-body");
    wrap.append(card);
    return wrap;
  }

  // Message text with clickable http(s) links.
  function richText(text) {
    const box = el("div", "mf-msg-text");
    for (const part of text.split(/(https?:\/\/[^\s<>"]+)/)) {
      if (/^https?:\/\//.test(part)) {
        const a = el("a", null, part);
        a.href = part;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        box.append(a);
      } else if (part) box.append(part);
    }
    return box;
  }
  function messageBody(m, msgsEl) {
    const box = el("div");
    if (m.body.startsWith("::img::")) {
      const img = el("img", "mf-img");
      img.src = "/api/img/" + m.body.slice(7).replace(/[^0-9a-f]/g, "");
      img.alt = "picture";
      img.onclick = () => window.open(img.src, "_blank", "noopener");
      img.onload = () => { msgsEl.scrollTop = msgsEl.scrollHeight; };
      box.append(img);
    } else if (m.body.startsWith("::invite::")) {
      const code = m.body.slice(10, 16);
      const card = el("div", "mf-invite");
      card.append(el("div", "mf-grow", m.mine ? "🎮 You sent an invite to your world" : `🎮 ${m.from} invited you to their world`));
      if (!m.mine) card.append(btn("mf-join", "Join", () => join(m.from, code)));
      box.append(card);
    } else if (m.body.startsWith("::ask::")) {
      const card = el("div", "mf-invite");
      card.append(el("div", "mf-grow", m.mine ? "🙋 You asked to join" : `🙋 ${m.from} wants to join your world`));
      if (!m.mine && sentCode) card.append(btn("mf-join", "Invite", () => send("::invite::" + sentCode)));
      box.append(card);
    } else if (editing?.id === m.id) {
      const input = el("input", "mf-input");
      input.value = editing.text;
      input.oninput = () => { editing.text = input.value; };
      input.onkeydown = async (e) => {
        if (e.key === "Escape") { e.stopPropagation(); editing = null; render(); }
        if (e.key !== "Enter") return;
        const text = input.value;
        editing = null;
        try { await api("edit", { id: m.id, body: text }); await loadChat(); } catch (err) { error = err.message; render(); }
      };
      box.append(input, el("div", "mf-sub", "Enter to save · Esc to cancel"));
      setTimeout(() => input.focus(), 0);
    } else {
      const t = richText(m.body);
      if (m.edited) t.append(" ", el("span", "mf-edited", "(edited)"));
      box.append(t);
    }
    if (m.reactions.length) {
      const rs = el("div", "mf-reacts");
      for (const r of m.reactions) rs.append(btn("mf-chip" + (r.mine ? " mine" : ""), `${r.emoji} ${r.n}`, () => react(m.id, r.emoji)));
      box.append(rs);
    }
    return box;
  }
  const react = (id, emoji) => api("react", { id, emoji }).then(loadChat).catch((e) => { error = e.message; render(); });

  function chatView(keepFocus) {
    const party = chat.party != null ? data.parties.find((p) => p.id === chat.party) : null;
    const friend = chat.dm ? data.friends.find((f) => f.name === chat.dm) : null;
    if (!party && !friend) { view = chat.party != null ? "parties" : "friends"; chat = null; return null; }
    const frag = document.createDocumentFragment();
    const head = el("div", "mf-head");
    const info = el("div", "mf-grow");
    head.append(btn("mf-icon", "←", () => { view = party ? "parties" : "friends"; chat = null; render(); }, "Back"));
    if (friend) {
      info.append(el("div", "mf-name mf-ell", friend.name), el("div", "mf-sub mf-ell", statusText(friend)));
      const fav = avatar(friend, 34, friend.status);
      fav.classList.add("mf-click");
      fav.title = "Profile";
      fav.onclick = info.onclick = () => { showMembers = !showMembers; render(); };
      info.classList.add("mf-click");
      head.append(fav, info);
      if (friend.worldCode && friend.playingWith !== meName()) head.append(btn("mf-join", "Join", () => join(friend.name, friend.worldCode)));
      else if (sentCode) head.append(btn("mf-btn small", "Invite", () => send("::invite::" + sentCode), "Invite them to your world"));
      else if (friend.status !== "offline") head.append(btn("mf-btn grey small", "Ask to join", () => send("::ask::")));
    } else {
      info.append(el("div", "mf-name mf-ell", party.name), el("div", "mf-sub mf-ell", `${party.members.length + 1} members`));
      head.append(avatar({ name: party.name }, 34), info);
      if (sentCode) head.append(btn("mf-btn small", "Invite", () => send("::invite::" + sentCode), "Invite the party to your world"));
      head.append(btn("mf-icon", "👥", () => { showMembers = !showMembers; render(); }, "Members"));
    }
    frag.append(head);
    if (friend && showMembers) frag.append(banner(friend));
    if (party && showMembers) {
      const box = el("div", "mf-members");
      for (const m of party.members) {
        const row = el("div", "mf-row");
        const i = el("div", "mf-grow");
        i.append(el("div", "mf-name mf-ell", m.name + (m.owner ? " 👑" : "")), el("div", "mf-sub mf-ell", statusText(m)));
        row.append(avatar(m, 30, m.status), i);
        if (m.worldCode && m.playingWith !== meName()) row.append(btn("mf-join", "Join", () => join(m.name, m.worldCode)));
        box.append(row);
      }
      const addable = data.friends.filter((f) => !party.members.some((m) => m.name === f.name));
      if (addable.length) {
        const sel = el("select", "mf-input");
        sel.append(el("option", null, "Add a friend…"));
        for (const f of addable) sel.append(el("option", null, f.name));
        sel.onchange = () => { if (sel.selectedIndex > 0) run(() => api("party_add", { id: party.id, name: sel.value })); };
        sel.style.marginTop = "6px";
        box.append(sel);
      }
      const leave = btn("mf-btn red small", "Leave party", () => {
        if (confirm(`Leave ${party.name}?`)) run(async () => { const out = await api("party_leave", { id: party.id }); chat = null; view = "parties"; return out; });
      });
      leave.style.marginTop = "8px";
      box.append(leave);
      frag.append(box);
    }

    const msgsEl = el("div", "mf-msgs");
    if (!msgs.length) msgsEl.append(el("div", "mf-empty", `This is the start of ${friend ? "your chat with " + friend.name : party.name}.`));
    let prev = null;
    for (const m of msgs) {
      const who = m.mine ? data.me : friend || party.members.find((x) => x.name === m.from) || { name: m.from };
      const cont = prev && prev.from === m.from && m.created - prev.created < 5 * 60_000 && editing?.id !== m.id;
      const row = el("div", "mf-msg" + (cont ? " cont" : ""));
      const text = el("div", "mf-grow");
      const h = el("div", "mf-msg-head");
      h.append(el("b", "mf-name", who.name), el("span", "mf-sub", clock(m.created)));
      text.append(h, messageBody(m, msgsEl));
      row.append(cont ? el("div", "mf-spacer") : avatar(who, 36), text);
      row.title = new Date(m.created).toLocaleString();
      const tools = el("div", "mf-tools" + (picking === m.id ? " on" : ""));
      if (picking === m.id) {
        for (const e of EMOJI) tools.append(btn("", e, () => { picking = null; react(m.id, e); }));
      } else {
        tools.append(btn("", "😊", () => { picking = m.id; render(true); }, "React"));
        if (m.mine && !m.body.startsWith("::")) tools.append(btn("", "✏️", () => { editing = { id: m.id, text: m.body }; render(true); }, "Edit"));
        if (m.mine) tools.append(btn("", "🗑", () => { if (confirm("Delete this message?")) api("delete", { id: m.id }).then(loadChat).catch((e) => { error = e.message; render(); }); }, "Delete"));
      }
      row.append(tools);
      msgsEl.append(row);
      prev = m;
    }
    const last = msgs[msgs.length - 1];
    if (friend && last?.mine && last.id <= seenUpTo) msgsEl.append(el("div", "mf-seen", "Seen"));
    typingEl = el("div", "mf-typing");
    const compose = el("div", "mf-compose");
    const input = el("input", "mf-input");
    input.placeholder = `Message ${friend ? friend.name : party.name}`;
    input.maxLength = 1000;
    input.value = draft;
    input.oninput = () => { draft = input.value; if (draft) sendTyping(); };
    input.onkeydown = (e) => {
      if (e.key !== "Enter" || !input.value.trim()) return;
      const body = input.value;
      input.value = draft = "";
      send(body);
    };
    compose.append(input, btn("mf-icon", "🖼", attachPicture, "Send a picture"));
    if (globalThis.mcWebFirstFrame) compose.append(btn("mf-icon", "📷", screenshot, "Send a screenshot of the game"));
    frag.append(msgsEl, typingEl, compose);
    paintTyping();
    requestAnimationFrame(() => {
      msgsEl.scrollTop = msgsEl.scrollHeight;
      if (!editing && (!keepFocus || !panel.contains(document.activeElement))) input.focus();
    });
    return frag;
  }

  const profiles = new Map();
  function banner(f) {
    const box = el("div", "mf-members");
    box.style.padding = "16px";
    const top = el("div", "mf-row");
    const i = el("div", "mf-grow");
    i.append(el("div", "mf-name", f.name), el("div", "mf-sub", statusText(f)));
    top.append(avatar(f, 72, f.status), i);
    box.append(top);
    const p = profiles.get(f.name);
    if (!p) {
      profiles.set(f.name, null);
      api("profile", { name: f.name }).then((out) => { profiles.set(f.name, out); render(true); }).catch(() => profiles.delete(f.name));
      box.append(el("div", "mf-sub", "Loading…"));
      return box;
    }
    const line = (label, text) => { box.append(el("div", "mf-sect", label), el("div", null, text)); };
    if (p.since) line("Friends since", new Date(p.since).toLocaleDateString());
    line("Worlds played together", p.played.length
      ? p.played.map((w) => `Owned by ${w.host === meName() ? "you" : w.host} · ${ago(w.last)}`).join(", ") : "None yet");
    line(`Mutual friends — ${p.mutual.length}`, p.mutual.join(", ") || "None");
    box.lastChild.style.whiteSpace = "pre-line";
    for (const d of box.querySelectorAll("div:not(.mf-sect):not(.mf-row):not(.mf-grow)")) d.style.whiteSpace = "pre-line";
    return box;
  }

  function render(fromChat) {
    syncPlayerName();
    renderFab();
    panel.hidden = !open;
    if (!open) return;
    const keep = fromChat && view === "chat" && panel.contains(document.activeElement);
    panel.replaceChildren();
    if (!key || !data) {
      if (key && !data) panel.append(el("div", "mf-empty", "Loading…"));
      else panel.append(setupView());
    } else {
      const c = view === "chat" && chat ? chatView(keep) : null;
      if (c) panel.append(c);
      else {
        panel.append(header(), tabs());
        panel.append(view === "pending" ? pendingView() : view === "add" ? addView() : view === "settings" ? settingsView()
          : view === "parties" ? partiesView() : view === "newparty" ? newPartyView() : friendsView());
      }
    }
    if (error) panel.append(el("div", "mf-err", error));
  }

  document.addEventListener("pointerlockchange", renderFab);
  document.addEventListener("click", () => { if (statusMenu || picking) { statusMenu = false; picking = null; render(); } });

  const mount = () => {
    document.head.append(style);
    document.body.append(fab, panel);
    render();
    watchLan();
    connectWs();
    sync();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();

  // Unlock check, presence and fallback polling. With the live socket up,
  // presence is a 45 s heartbeat and chat waits for pushes.
  let wasUnlocked = false;
  let ticks = 0;
  setInterval(() => {
    const ok = unlocked();
    document.documentElement.classList.toggle("mcweb-locked", !ok);
    if (ok !== wasUnlocked) {
      wasUnlocked = ok;
      render();
    }
    ticks++;
    const startHost = hostingWorld() && myStatus() !== "invisible" && lan()?.hosting().state === "off";
    const beat = wsUp ? ticks % 9 === 0 : (open || ticks % 3 === 0);
    if (beat || startHost || isIdle() !== wasIdle) sync();
    if (!wsUp) loadChat();
  }, 5000);
  addEventListener("pageshow", (e) => { if (e.persisted) sync(); });
  addEventListener("pagehide", () => {
    if (!key || !data) return;
    // Let friends see "offline" right away instead of after the 2-minute window.
    try {
      fetch("/api/sync", { method: "POST", keepalive: true,
        headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify({ status: myStatus(), worldCode: null, leaving: true }) });
    } catch {}
  });

  globalThis.mcWebFriends = { sync, open: () => toggle(true) };
})();
