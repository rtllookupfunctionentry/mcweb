// Controllers on every game page (loaded in each page's <head>, next to loading.js).
//
// Before a game runs: the D-pad / left stick moves between the page's buttons, A presses,
// B goes back to the Launcher, the right stick scrolls.
//
// While a game runs (body[data-game-active]):
//  - Games that read controllers themselves (NATIVE) are left alone.
//  - Every other game gets a controller mouse, like Steam Input: the left stick moves a
//    pointer drawn over the game, A clicks (hold it to drag), X right-clicks, B is Escape,
//    the right stick scrolls, and so on (PROFILES). Minecraft gets WASD on the left stick and
//    mouse look on the right while the mouse is locked to the game (R3 switches look on and
//    off by hand, for when the browser won't lock it).
//  - Holding View + Menu together turns the controller mouse off or on for that game
//    (remembered in this browser), so it never has to fight a game's own controls.
// Input goes to the game as ordinary pointer, mouse, wheel and key events, into its frame
// (the page's biggest iframe, one nested frame deep), so no game's code has to change.
(() => {
  "use strict";
  // (a game page loaded in the launcher to install or show settings: no controller here, the launcher has it)
  if (document.documentElement.classList.contains("gp-bg") || document.documentElement.classList.contains("gp-options")) return;
  if (window.__lxPad || window.top !== window) return;
  window.__lxPad = true;

  const game = (location.pathname.match(/^\/games\/([\w-]+)\//) || [])[1] || "";
  // Games with their own controller support (or their own controller code): hands off.
  const NATIVE = new Set(["terraria", "stardew", "brotato", "domekeeper", "escapists2", "stickfight", "peak", "balatro", "horizon"]);
  const KEYS = {
    Space: [" ", 32], Escape: ["Escape", 27], Tab: ["Tab", 9], Enter: ["Enter", 13], ShiftLeft: ["Shift", 16], ControlLeft: ["Control", 17],
    ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39],
    KeyW: ["w", 87], KeyA: ["a", 65], KeyS: ["s", 83], KeyD: ["d", 68], KeyQ: ["q", 81], KeyE: ["e", 69], KeyR: ["r", 82], KeyF: ["f", 70], KeyM: ["m", 77],
    Digit1: ["1", 49], Digit2: ["2", 50], Digit3: ["3", 51], Digit4: ["4", 52],
  };
  // Standard-mapping buttons: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View, 9 Menu,
  // 10 L3, 11 R3, 12-15 D-pad up/down/left/right.
  // An action: a key code above, "m0" / "m1" / "m2" (left / middle / right mouse button),
  // "up" / "down" (one wheel step), or "look" (R3: mouse look on/off).
  const CURSOR = { 0: "m0", 1: "Escape", 2: "m2", 3: "Space", 4: "up", 5: "down", 6: "m2", 7: "m0", 8: "Tab", 9: "Escape", 10: "ShiftLeft", 11: "m1",
    12: "ArrowUp", 13: "ArrowDown", 14: "ArrowLeft", 15: "ArrowRight" };
  const PROFILES = {
    default: { menu: CURSOR },
    minecraft: { look: { 0: "Space", 1: "ShiftLeft", 2: "KeyQ", 3: "KeyE", 4: "up", 5: "down", 6: "m2", 7: "m0", 8: "Tab", 9: "Escape", 10: "ControlLeft", 11: "look",
      12: "KeyF", 13: "KeyQ", 14: "up", 15: "down" }, menu: { ...CURSOR, 3: "KeyE", 11: "look" } },
    // Among Us: walk with the left stick, point with the right; X use, Y report, LB kill, RB map.
    amongus: { menu: { ...CURSOR, 2: "KeyE", 3: "KeyR", 4: "KeyQ", 5: "Tab", 8: "KeyM" }, walk: true },
    // Angry Birds Go!: the left stick steers (A / D, which the game's runtime turns into tilt and its
    // gamepad D-pad: games/angrybirds/runtime/go-input.js), the right stick points, A taps.
    // RT pulls the kart back on the slingshot (it pulls further the longer it's held) and letting
    // go launches it; Y presses the special power button (see powerSpot).
    // While driving, the triggers steer: LT left (A), RT right (D, and its touch lands just right of the
    // middle, so the game's touch steering agrees). A touch went where the pointer was before, so LT/RT
    // steered whichever way that happened to be.
    // (aim: how far either stick moves the pull sideways, as a part of the picture's width, on the
    // stick's own side: while driving that touch steers the same way the stick does)
    // (X and R3 do nothing here: as right / middle clicks they were touches where the pointer was, and in a
    // race every touch steers toward its side of the screen. A stays the tap, where the ring is.)
    angrybirdsgo: { menu: { ...CURSOR, 2: null, 3: "power", 6: "steerL", 7: "sling", 11: null }, walk: true, walkWord: "steers",
      sling: { x: 0.53, from: 0.52, to: 0.86, ms: 450, aim: 0.2, key: "KeyD" }, power: [0.133, 0.325] },
  };
  // The Angry Birds games are touch games: any click is a touch where the pointer is, so right and
  // middle clicks (X, LT, R3) were just extra taps. A is the tap; those do nothing.
  const TOUCH = { ...CURSOR, 2: null, 6: null, 11: null };
  for (const g of ["angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "badpiggies"]) PROFILES[g] = { menu: TOUCH };
  // FNAF World: the left stick walks the overworld (its arrow keys), the right stick points.
  PROFILES.fnafworld = { menu: CURSOR, walk: "arrows" };
  const prof = PROFILES[game] || PROFILES.default;
  // Off / on (View + Menu): remembered only for games with their own controller support. For every
  // other game the controller mouse is its only controller, so an off (easily done by accident)
  // lasts just until the page is left: a saved one left the controller dead with no sign why.
  const OFF_KEY = "lx-pad-off:" + game;
  let offNow = null; // (this visit, for the other games)
  const offByUser = () => {
    if (!NATIVE.has(game)) return !!offNow;
    try { const v = localStorage.getItem(OFF_KEY); return v === null ? true : v === "1"; } catch { return true; }
  };
  if (!NATIVE.has(game)) try { localStorage.removeItem(OFF_KEY); } catch {}

  // ---------- the game's frame ----------
  let frameAt = 0, frame = null; // { win, doc, chain: [iframe elements, outermost first] }
  function findFrame(now) {
    if (frame && now - frameAt < 500 && frame.doc?.defaultView) return frame;
    frameAt = now;
    const biggest = (doc) => {
      let best = null, area = 0;
      for (const f of doc.querySelectorAll("iframe")) {
        const r = f.getBoundingClientRect(), a = r.width * r.height;
        if (a > area && r.width > 120 && r.height > 120) { try { if (f.contentDocument) { best = f; area = a; } } catch {} }
      }
      return best;
    };
    const chain = [];
    let doc = document;
    for (let depth = 0; depth < 2; depth++) {
      const f = biggest(doc);
      if (!f) break;
      // (a nested frame only counts when it fills most of its parent)
      if (depth > 0) { const r = f.getBoundingClientRect(); if (r.width * r.height < 0.5 * Math.max(1, doc.defaultView.innerWidth * doc.defaultView.innerHeight)) break; }
      chain.push(f);
      doc = f.contentDocument;
    }
    frame = { doc, win: doc.defaultView, chain };
    return frame;
  }
  // Top-page coordinates -> the frame's own.
  function local(f, x, y) {
    for (const el of f.chain) { const r = el.getBoundingClientRect(); x -= r.left + (el.clientLeft || 0); y -= r.top + (el.clientTop || 0); }
    return [x, y];
  }
  const bigCanvas = (doc) => { let best = null, a = 0; for (const c of doc.querySelectorAll("canvas")) { const r = c.getBoundingClientRect(); if (r.width * r.height > a) { a = r.width * r.height; best = c; } } return best; };

  // ---------- sending input ----------
  let cx = innerWidth / 2, cy = innerHeight / 2, buttons = 0, downOn = null;
  function pointerTarget(f, lx, ly) {
    const el = f.doc.elementFromPoint(lx, ly);
    return el && el !== cursor ? el : bigCanvas(f.doc) || f.doc.body;
  }
  function mouse(type, f, opts = {}) {
    const [lx, ly] = local(f, cx, cy);
    const target = opts.target || pointerTarget(f, lx, ly);
    const base = { bubbles: true, cancelable: true, composed: true, view: f.win, clientX: lx, clientY: ly, screenX: cx, screenY: cy,
      button: opts.button ?? 0, buttons, movementX: opts.mx || 0, movementY: opts.my || 0 };
    const P = f.win.PointerEvent || PointerEvent, M = f.win.MouseEvent || MouseEvent;
    const ptr = { move: "pointermove", down: "pointerdown", up: "pointerup" }[type];
    if (ptr) target.dispatchEvent(new P(ptr, { ...base, pointerId: 1, pointerType: "mouse", isPrimary: true, pressure: buttons ? 0.5 : 0 }));
    const ms = { move: "mousemove", down: "mousedown", up: "mouseup", click: "click", context: "contextmenu", aux: "auxclick" }[type];
    target.dispatchEvent(new M(ms, base));
    return target;
  }
  function wheel(f, dy) {
    const [lx, ly] = local(f, cx, cy);
    const W = f.win.WheelEvent || WheelEvent;
    pointerTarget(f, lx, ly).dispatchEvent(new W("wheel", { bubbles: true, cancelable: true, composed: true, view: f.win, clientX: lx, clientY: ly, deltaY: dy, deltaMode: 0 }));
  }
  function key(f, code, down) {
    const [k, kc] = KEYS[code] || [code, 0];
    const doc = f.doc;
    const target = doc.pointerLockElement || (doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : bigCanvas(doc) || doc.body);
    const K = f.win.KeyboardEvent || KeyboardEvent;
    const ev = new K(down ? "keydown" : "keyup", { key: k, code, bubbles: true, cancelable: true, composed: true, view: f.win, shiftKey: code === "ShiftLeft" && down, ctrlKey: code === "ControlLeft" && down });
    for (const p of ["keyCode", "which"]) { try { Object.defineProperty(ev, p, { get: () => kc }); } catch {} }
    target.dispatchEvent(ev);
    if (down && k.length === 1) {
      const kp = new K("keypress", { key: k, code, bubbles: true, cancelable: true, composed: true, view: f.win });
      for (const p of ["keyCode", "which", "charCode"]) { try { Object.defineProperty(kp, p, { get: () => k.charCodeAt(0) }); } catch {} }
      target.dispatchEvent(kp);
    }
  }
  const MBTN = { m0: [0, 1], m1: [1, 4], m2: [2, 2] };
  // A touch at a place on the game's picture (fractions of its canvas, which can be letterboxed inside
  // the frame), not where the pointer is. It always goes to the canvas, as a held finger stays with what
  // it pressed: a pull that ran past the picture's edge was let go on the page around it, and the game
  // never saw the kart released.
  function touchAt(f, type, fx, fy) {
    const box = f.chain[0]?.getBoundingClientRect() || { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const cvs = bigCanvas(f.doc), r = cvs?.getBoundingClientRect();
    const sx = cx, sy = cy;
    if (r?.width && r?.height) { cx = box.left + r.left + fx * r.width; cy = box.top + r.top + fy * r.height; }
    else { cx = box.left + fx * box.width; cy = box.top + fy * box.height; }
    if (type === "down") buttons |= 1; else if (type === "up") buttons &= ~1;
    try { mouse(type, f, { button: 0, target: cvs || undefined }); } finally { cx = sx; cy = sy; }
  }
  // The slingshot start (Angry Birds Go!): press on the kart, pull it down, let go.
  let sling = null;
  function slingStep(f, t, end) {
    const s = prof.sling;
    const k = end ? sling.k : Math.min(1, (t - sling.t0) / s.ms);
    sling.k = k;
    // (the aim eases toward the stick, so the pull swings over rather than jumping)
    if (!end) sling.x += (s.x + (sling.aim || 0) * (s.aim || 0) - sling.x) * 0.25;
    const sx = sling.x;
    touchAt(f, "move", sx, s.from + (s.to - s.from) * k);
    if (end) { touchAt(f, "up", sx, s.from + (s.to - s.from) * k); if (s.key) key(f, s.key, false); sling = null; buzz(k > 0.6 ? "launch" : "click"); }
  }
  // The special power button. The game lays its race HUD out from the screen's height and pins this
  // button to the right edge: prof.power = [distance from the right edge, distance from the top], both
  // in screen heights, measured on the game's own canvas (which can be letterboxed inside the frame).
  function powerSpot(f) {
    const cvs = bigCanvas(f.doc), r = cvs?.getBoundingClientRect();
    if (!r?.width || !r?.height) return null;
    const [right, top] = prof.power;
    return [1 - (right * r.height) / r.width, top];
  }
  function act(f, action, down) {
    if (action === "sling") {
      if (down && !sling) { sling = { t0: performance.now(), k: 0, x: prof.sling.x, aim: 0 }; touchAt(f, "down", prof.sling.x, prof.sling.from); if (prof.sling.key) key(f, prof.sling.key, true); buzz("select"); }
      else if (!down && sling) slingStep(f, performance.now(), true);
      return;
    }
    if (action === "steerL") { key(f, "KeyA", down); return; }
    if (action === "power") {
      // (pressed while Y is down, let go with it: the game sees a real tap however long Y is held)
      const p = powerSpot(f);
      if (!p) return;
      touchAt(f, down ? "down" : "up", p[0], p[1]);
      if (down) buzz("click");
      return;
    }
    if (action === "look") { if (down) { buzz("toggle"); lookForced = lookForced === null ? !looking(f) : !lookForced; toast(lookForced ? "Look mode: right stick turns" : "Pointer mode: left stick moves the pointer"); } return; }
    if (action === "up" || action === "down") { if (down) wheel(f, action === "up" ? -100 : 100); return; }
    const m = MBTN[action];
    if (m) {
      const [button, bit] = m;
      if (down) { buttons |= bit; downOn = mouse("down", f, { button }); pulse(); buzz("click"); }
      else {
        buttons &= ~bit;
        const t = mouse("up", f, { button });
        if (button === 0 && downOn && (t === downOn || downOn.contains(t))) mouse("click", f, { button, target: t });
        if (button === 2) mouse("context", f, { button, target: t });
        if (button === 1) mouse("aux", f, { button, target: t });
        downOn = null;
      }
      return;
    }
    key(f, action, down);
  }

  // ---------- the pointer drawn over the game ----------
  const cursor = document.createElement("div");
  cursor.setAttribute("aria-hidden", "true");
  cursor.className = "lxp-cursor";
  cursor.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;width:28px;height:28px;pointer-events:none;display:none;will-change:transform";
  cursor.innerHTML = '<span class="lxp-ring"></span><svg viewBox="0 0 24 24" width="28" height="28" style="position:absolute;left:0;top:0;filter:drop-shadow(0 2px 4px rgba(0,0,0,.55))"><path d="M4.5 2.8 L4.5 19 L8.9 15.1 L11.8 21.4 L14.5 20.2 L11.6 14 L17.6 14 Z" fill="#fff" stroke="#0b0f19" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const pulse = () => { const r = cursor.firstChild; r.classList.remove("go"); void r.offsetWidth; r.classList.add("go"); };
  function drawCursor(f, show) {
    // (in fullscreen only what's inside the full-screen element shows: the pointer goes in there)
    let host = document.body, x = cx, y = cy;
    const fs = document.fullscreenElement;
    if (fs) {
      if (fs.tagName === "IFRAME" && f.chain.length) { const [lx, ly] = local(f, cx, cy); const inner = f.doc.fullscreenElement; host = inner && !/^(CANVAS|IFRAME|VIDEO)$/.test(inner.tagName) ? inner : f.doc.body; x = lx; y = ly; }
      else if (!/^(CANVAS|VIDEO)$/.test(fs.tagName)) host = fs;
    }
    if (cursor.parentNode !== host) host.append(cursor);
    cursor.style.display = show ? "block" : "none";
    if (show) cursor.style.transform = `translate(${Math.round(x - 3)}px, ${Math.round(y - 2)}px)`;
  }

  // ---------- notes, the controls card and the legend ----------
  // (a part is text, or ["A"] / ["LB","RB"] for keycaps followed by what they do)
  const keyCap = (k) => { const e = document.createElement("span"); e.className = "lxp-k" + (k.length > 1 ? " w" : ""); e.textContent = k; return e; };
  function fill(el, parts) {
    el.replaceChildren(...parts.map((p) => {
      if (typeof p === "string") { const b = document.createElement("b"); b.textContent = p; return b; }
      const item = document.createElement("span"); item.className = "lxp-i";
      item.append(...p[0].map(keyCap), document.createTextNode(p[1]));
      return item;
    }));
  }
  const hostFor = () => (document.fullscreenElement && !/^(CANVAS|IFRAME|VIDEO)$/.test(document.fullscreenElement.tagName) ? document.fullscreenElement : document.body);
  function panel(cls) { const el = document.createElement("div"); el.className = "lxp-bar " + cls; el.setAttribute("aria-hidden", "true"); return el; }
  let toastEl = null, toastTimer = 0;
  function toast(text, ms = 2600) {
    toastEl ||= panel("lxp-note");
    const host = hostFor();
    if (toastEl.parentNode !== host) host.append(toastEl);
    fill(toastEl, Array.isArray(text) ? text : [[[], text]]);
    requestAnimationFrame(() => toastEl.classList.add("on"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("on"), ms);
  }
  // What the controller does in this game: shown the first time it's used in each game
  // (and again any time L3 + R3 are pressed together).
  function controlsCard(look) {
    const map = look ? prof.look : prof.menu;
    const say = { m0: "Click", m1: "Middle click", m2: "Right-click", up: "Scroll up", down: "Scroll down", look: "Look mode", Space: "Space", Escape: "Esc", Tab: "Tab", Enter: "Enter",
      sling: "Steer right / hold at the start: pull back (a stick aims), let go: launch", steerL: "Steer left", power: "Special power", ShiftLeft: "Shift", ControlLeft: "Ctrl", KeyW: "W", KeyE: "E", KeyQ: "Q", KeyR: "R", KeyF: "F", KeyM: "M", Digit1: "1", Digit2: "2", Digit3: "3", Digit4: "4" };
    const names = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT"];
    const parts = [look ? "Controller: left stick walks, right stick looks" : prof.walk ? `Controller: left stick ${prof.walkWord || "walks"}, right stick moves the pointer` : "Controller: left stick moves the pointer"];
    names.forEach((n, i) => { if (map[i]) parts.push([[n], say[map[i]] || map[i]]); });
    parts.push([["View", "Menu"], "hold both: controller mouse off"]);
    if (toastEl) { clearTimeout(toastTimer); toastEl.classList.remove("on"); } // (the small note gives way)
    const card = (controlsCard.el ||= panel("lxp-card"));
    const host = hostFor();
    if (card.parentNode !== host) host.append(card);
    fill(card, parts);
    requestAnimationFrame(() => card.classList.add("on"));
    clearTimeout(controlsCard.timer);
    controlsCard.timer = setTimeout(() => card.classList.remove("on"), 7000);
  }
  // Before the game runs: what the buttons do on the page.
  let legendEl = null;
  function pageLegend(on) {
    if (!legendEl) { legendEl = panel("lxp-legend"); fill(legendEl, [[["A"], "Select"], [["B"], "Back to Launcher"], [[ "\u2191\u2193" ], "Move"]]); document.body.append(legendEl); }
    legendEl.classList.toggle("on", on);
  }

  // ---------- the page itself (before the game runs) ----------
  const FOCUSABLE = "a[href], button:not([disabled]), input:not([type=hidden]), select, textarea, summary, label:has(> input[type=checkbox]), [tabindex]:not([tabindex='-1'])";
  const shown = (el) => el.getClientRects().length > 0 && !el.closest("[hidden], [inert]") && getComputedStyle(el).visibility !== "hidden";
  // A floating button (the Social button in the corner) is always "below" everything on the page:
  // it's only gone to when nothing on the page itself is that way, and the opposite direction
  // goes back to where it was reached from, never off to the top bar.
  const floating = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === "fixed") return true; return false; };
  const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };
  let cameFrom = null;
  function pageMove(dir) {
    const cur = current();
    if (cur && cameFrom && cameFrom.to === cur && OPPOSITE[cameFrom.dir] === dir && cameFrom.el.isConnected && shown(cameFrom.el)) {
      const back = cameFrom.el;
      cameFrom = null;
      buzz("move");
      return mark(back);
    }
    const all = [...document.querySelectorAll(FOCUSABLE)].filter((el) => el !== cursor && shown(el));
    if (!cur) { const first = all.find((el) => el.matches(".gp-play, .mc-button, .ll-show")) || all[0]; if (first) mark(first); return; }
    const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    const curFloats = floating(cur);
    const found = [];
    for (const el of all) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
      // Only what is really that way counts: it starts past this one's edge, or its middle does
      // (a menu row level with a tall card isn't "below" it because its middle sits a bit lower).
      // Then the nearest that way wins, with being off to the side costing far more than being
      // further on: down from a settings card goes to the next card, not across to the side menu.
      const vert = dir === "up" || dir === "down";
      const fwd = dir === "down" ? b.top >= a.bottom - 8 || by >= a.bottom : dir === "up" ? b.bottom <= a.top + 8 || by <= a.top
        : dir === "right" ? b.left >= a.right - 8 || bx >= a.right : b.right <= a.left + 8 || bx <= a.left;
      if (!fwd || (dir === "down" && by <= ay) || (dir === "up" && by >= ay) || (dir === "right" && bx <= ax) || (dir === "left" && bx >= ax)) continue;
      const gap = Math.max(0, dir === "down" ? b.top - a.bottom : dir === "up" ? a.top - b.bottom : dir === "right" ? b.left - a.right : a.left - b.right);
      const cross = vert ? Math.max(0, b.left - a.right, a.left - b.right) : Math.max(0, b.top - a.bottom, a.top - b.bottom);
      const off = vert ? Math.abs(bx - ax) : Math.abs(by - ay);
      found.push({ el, score: gap + cross * 2.5 + off * 0.05 + (curFloats || !floating(el) ? 0 : 5000) });
    }
    const best = found.length ? found.reduce((p, f) => (f.score < p.score ? f : p)).el : null;
    cameFrom = best && !curFloats && floating(best) ? { el: cur, to: best, dir } : null;
    if (!best) {
      const end = dir === "left" || dir === "right" || (dir === "down" ? innerHeight + scrollY >= document.documentElement.scrollHeight - 2 : scrollY <= 0);
      buzz(end ? "edge" : "move");
      if (dir === "up" || dir === "down") scrollBy({ top: (dir === "up" ? -1 : 1) * innerHeight * 0.4, behavior: "smooth" });
      return;
    }
    buzz("move");
    mark(best);
  }
  const current = () => (document.activeElement && document.activeElement !== document.body ? document.activeElement : marked?.isConnected ? marked : null);
  // (the ring is a class as well as :focus, so it shows even while the window itself isn't focused)
  let marked = null;
  function mark(el) {
    marked?.classList.remove("lxp-focus");
    marked = el;
    el.classList.add("lxp-focus");
    el.focus({ preventScroll: true, focusVisible: true });
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  addEventListener("focusout", (ev) => { if (ev.target === marked && document.hasFocus()) { marked.classList.remove("lxp-focus"); marked = null; } });
  function pageBack() {
    const open = document.querySelector("dialog[open], .ls-modal-back, .ls-pop");
    if (open) { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); return; }
    if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) history.back();
    else location.href = "/#/library";
  }
  const style = document.createElement("style");
  style.textContent = `
html.lx-pad :focus,html.lx-pad .lxp-focus{outline:3px solid #fff!important;outline-offset:3px;scroll-margin:90px 0 90px}
html.lx-pad body:not([data-game-active]) *{cursor:none}
.lxp-ring{position:absolute;left:-10px;top:-10px;width:24px;height:24px;border-radius:50%; corner-shape: round;border:2px solid #fff;opacity:0;transform:scale(.4)}
.lxp-ring.go{animation:lxp-ring .38s ease-out}
@keyframes lxp-ring{0%{opacity:.95;transform:scale(.4)}100%{opacity:0;transform:scale(1.5)}}
.lxp-bar{position:fixed;left:50%;bottom:22px;z-index:2147483646;display:flex;gap:20px;align-items:center;padding:10px 20px;border-radius:calc(10px * var(--sq, 1));transform:translate(-50%,14px);opacity:0;
  background:rgba(8,11,18,.9);color:#fff;font:600 13px/1.25 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),0 14px 36px rgba(0,0,0,.5);
  pointer-events:none;white-space:nowrap;transition:opacity .3s,transform .35s cubic-bezier(.2,.8,.2,1)}
.lxp-bar.on{opacity:1;transform:translate(-50%,0)}
.lxp-note{bottom:auto;top:22px;transform:translate(-50%,-14px)}
.lxp-card{flex-wrap:wrap;justify-content:center;max-width:min(760px,92vw);white-space:normal;border-radius:calc(18px * var(--sq, 1));padding:14px 22px;gap:10px 20px;bottom:auto;top:22px;transform:translate(-50%,-14px)}
.lxp-card.on{transform:translate(-50%,0)}
.lxp-card b{flex-basis:100%;text-align:center;font-size:14px;font-weight:750}
.lxp-i{display:inline-flex;align-items:center;gap:6px}
.lxp-k{display:inline-grid;place-items:center;min-width:22px;height:22px;padding:0 5px;box-sizing:border-box;border-radius:calc(11px * var(--sq, 1));background:#fff;color:#0b0f19;font-size:11px;font-weight:800; corner-shape: round}
.lxp-k.w{border-radius:calc(6px * var(--sq, 1));background:rgba(255,255,255,.18);color:#fff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25);font-size:10.5px}`;
  document.head?.append(style);
  const padMode = (yes) => document.documentElement.classList.toggle("lx-pad", yes);
  addEventListener("mousemove", (ev) => { if (ev.isTrusted && (ev.movementX || ev.movementY)) { padMode(false); lastPad = 0; } }, { passive: true, capture: true });

  // ---------- reading the controller ----------
  const held = new Map();
  let polling = false, prevBtn = [], lastPad = 0, lookForced = null, comboAt = 0, comboDone = false, told = false, lastFrame = 0;
  const looking = (f) => (lookForced !== null ? lookForced : !!(f.doc.pointerLockElement || document.pointerLockElement));
  const dead = (v, d = 0.16) => (Math.abs(v) < d ? 0 : Math.sign(v) * Math.pow((Math.abs(v) - d) / (1 - d), 1.7));
  function repeatPress(name, down, t, fn) {
    const k = held.get(name);
    if (!down) { held.delete(name); return; }
    if (!k) { held.set(name, t + 380); padMode(true); fn(); return; }
    if (t >= k) { held.set(name, t + 110); fn(); }
  }
  let walkKeys = new Set();
  function setWalk(f, x, y) {
    const want = new Set();
    const [U, D, L, R] = prof.walk === "arrows" ? ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] : ["KeyW", "KeyS", "KeyA", "KeyD"];
    if (y < -0.4) want.add(U); if (y > 0.4) want.add(D); if (x < -0.4) want.add(L); if (x > 0.4) want.add(R);
    for (const k of walkKeys) if (!want.has(k)) key(f, k, false);
    for (const k of want) if (!walkKeys.has(k)) key(f, k, true);
    walkKeys = want;
  }
  function releaseAll(f) {
    if (f) {
      for (const k of walkKeys) key(f, k, false);
      prevBtn.forEach((was, i) => { if (was) { const a = (lastMap || {})[i]; if (a) try { act(f, a, false); } catch {} } });
    }
    if (f && sling) try { slingStep(f, performance.now(), true); } catch {}
    sling = null;
    walkKeys = new Set(); prevBtn = []; buttons = 0; downOn = null;
  }
  let lastMap = null, wasActive = false;
  // Rumble: the same feels as the launcher (launcher/console.js FEEL), pulses of [ms, weak, strong].
  // In a game only the controller mouse's own clicks and switches give one: the game's own
  // rumble (where it has any) is left alone.
  const FEEL = {
    move: [[26, 0.4, 0.1]], edge: [[30, 0.12, 0.5], [30, 0.12, 0.42]], select: [[44, 0.62, 0.3]], back: [[34, 0.45, 0.22]],
    launch: [[80, 0.45, 0.3], [170, 0.95, 0.75]], refuse: [[28, 0.2, 0.55], [28, 0.2, 0.55]],
    click: [[22, 0.34, 0.06]], toggle: [[40, 0.55, 0.25], [50, 0.6, 0.3]],
  };
  let curPad = null, buzzSeq = 0;
  function buzz(name) {
    const act = curPad?.vibrationActuator;
    if (!act?.playEffect) return;
    const seq = ++buzzSeq;
    let at = 0;
    (FEEL[name] || FEEL.move).forEach(([ms, weak, strong], i) => {
      setTimeout(() => { if (seq === buzzSeq) try { act.playEffect("dual-rumble", { duration: ms, weakMagnitude: weak, strongMagnitude: strong }); } catch {} }, at);
      at += ms + (i === 0 ? 55 : 45);
    });
  }
  const padsOf = (nav) => { try { return nav?.getGamepads ? [...nav.getGamepads()].filter(Boolean) : []; } catch { return []; } };
  // (the game's frame: its controller events start the reading too)
  const hooked = new WeakSet();
  function hookFrame(f) { const w = f?.win; if (w && w !== window && !hooked.has(w)) { hooked.add(w); try { w.addEventListener("gamepadconnected", start); w.addEventListener("pointerdown", () => { if (padsOf(w.navigator).length) start(); }, { passive: true }); } catch {} } }
  // When the controller's data last changed, on one clock for every frame (each frame's timestamps
  // count from its own start).
  const newest = (list, w) => list.reduce((m, x) => Math.max(m, (w.performance?.timeOrigin || 0) + (x.timestamp || 0)), -1);
  function readPads() {
    let pads = padsOf(navigator);
    // While a game runs, its frame has the focus, and the browser may keep listing the controller to
    // this page with data that no longer changes: whichever of the two saw it change last is used.
    if (document.body?.dataset.gameActive === "true") {
      const f = findFrame(performance.now()); hookFrame(f);
      if (f.win && f.win !== window) { const inner = padsOf(f.win.navigator); if (inner.length && newest(inner, f.win) > newest(pads, window)) pads = inner; }
    }
    return pads;
  }
  // Which controller: the one being used. Some machines list devices that look like controllers but
  // never change (headsets, receivers, lighting): the first standard one isn't necessarily yours.
  const inUse = (x) => x.buttons.some((b) => b.pressed || (b.value || 0) > 0.5) || x.axes.some((v) => Math.abs(v) > 0.35);
  let padKey = "";
  function pickPad(pads) {
    const was = pads.find((x) => `${x.index}:${x.id}` === padKey);
    let p = was && inUse(was) ? was : pads.find(inUse) || was;
    if (!p) p = pads.reduce((a, x) => ((x.timestamp || 0) > (a.timestamp || 0) ? x : a), pads.find((x) => x.mapping === "standard") || pads[0]);
    padKey = `${p.index}:${p.id}`;
    return p;
  }
  function poll(t) {
    const pads = readPads();
    if (!pads.length) { polling = false; held.clear(); return; }
    requestAnimationFrame(poll);
    const dt = Math.min(0.05, (t - (lastFrame || t)) / 1000); lastFrame = t;
    if (document.hidden) return;
    const p = pickPad(pads);
    curPad = p;
    const pressed = (n) => !!p.buttons[n]?.pressed || (p.buttons[n]?.value || 0) > 0.5;
    const active = document.body?.dataset.gameActive === "true";
    if (active !== wasActive) {
      if (!active) { releaseAll(frame); drawCursor(frame || { chain: [] }, false); }
      else { frame = null; const fr = findFrame(t).chain[0]?.getBoundingClientRect(); if (fr) { cx = fr.left + fr.width / 2; cy = fr.top + fr.height / 2; } else { cx = innerWidth / 2; cy = innerHeight / 2; } told = false; }
      wasActive = active; lookForced = null;
    }

    // View + Menu held together: the controller mouse off / on for this game.
    if (active && pressed(8) && pressed(9)) {
      if (!comboAt) comboAt = t;
      if (!comboDone && t - comboAt > 1000) {
        comboDone = true;
        const nowOff = !offByUser();
        if (NATIVE.has(game)) try { localStorage.setItem(OFF_KEY, nowOff ? "1" : "0"); } catch {}
        else offNow = nowOff;
        if (nowOff) { releaseAll(findFrame(t)); drawCursor(findFrame(t), false); }
        buzz("toggle");
        toast(nowOff ? "Controller mouse off (the game's own controls)" : "Controller mouse on");
      }
      prevBtn = p.buttons.map((_, i) => pressed(i)); // (neither button acts on its own while held together)
      return;
    }
    comboAt = 0; comboDone = false;

    // The social overlay over a running game: the controller drives the overlay, not the game.
    const social = globalThis.LauncherSocial?.ui;
    if (active && social?.mode === "overlay" && social.open) {
      releaseAll(findFrame(t));
      drawCursor(findFrame(t), false);
      overlayPad(p, pressed, t, social);
      prevBtn = p.buttons.map((_, i) => pressed(i));
      return;
    }

    if (!active) {
      // The page: move between its buttons.
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      repeatPress("up", pressed(12) || ay < -0.55, t, () => pageMove("up"));
      repeatPress("down", pressed(13) || ay > 0.55, t, () => pageMove("down"));
      repeatPress("left", pressed(14) || ax < -0.55, t, () => pageMove("left"));
      repeatPress("right", pressed(15) || ax > 0.55, t, () => pageMove("right"));
      repeatPress("a", pressed(0), t, () => {
        const el = current();
        if (!el) return pageMove("down");
        buzz(el.matches(".gp-play:not(:disabled)") ? "launch" : "select");
        // (a file picker only opens for a real click or tap: watch for the page asking for one)
        let wanted = false;
        const real = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () { if (this.type === "file") wanted = true; return real.call(this); };
        try { el.click(); } finally { HTMLInputElement.prototype.click = real; }
        if (wanted && !navigator.userActivation?.isActive) buzz("refuse"), toast("Pick the game file with a click or a tap: browsers don't let a controller open files", 4200);
      });
      repeatPress("b", pressed(1), t, () => { buzz("back"); pageBack(); });
      repeatPress("home", pressed(16), t, () => { location.href = "/#/library"; });
      const sy = dead(p.axes[3] || 0, 0.2);
      if (sy) { padMode(true); scrollBy(0, sy * 26); }
      pageLegend(document.documentElement.classList.contains("lx-pad"));
      prevBtn = [];
      return;
    }
    pageLegend(false);
    if (offByUser()) {
      // (said once a visit when the controller is used while the mouse is off, for games without their own controls)
      // (and for games with their own controller support: a word that the controller is theirs)
      if (!told && p.buttons.some((b, i) => pressed(i))) {
        told = true;
        if (NATIVE.has(game)) toast([[[], "Controller connected: the game's own controls"], [["View", "Menu"], "hold both: controller mouse"]], 4200);
        else toast([[["View", "Menu"], "hold both: turn the controller on"]], 4200);
      }
      prevBtn = []; return;
    }

    const f = findFrame(t);
    if (!f.doc?.defaultView) return;
    const look = !!prof.look && looking(f);
    const map = look ? prof.look : prof.menu;
    lastMap = map;
    const lx = dead(p.axes[0] || 0), ly = dead(p.axes[1] || 0), rx = dead(p.axes[2] || 0), ry = dead(p.axes[3] || 0);
    const any = lx || ly || rx || ry || p.buttons.some((b, i) => pressed(i));
    if (any) {
      lastPad = t; padMode(true);
      if (!told) {
        told = true;
        let seen = false;
        try { seen = localStorage.getItem("lx-pad-seen:" + game) === "1"; localStorage.setItem("lx-pad-seen:" + game, "1"); } catch {}
        if (!seen) controlsCard(look);
        else toast([[[], "Controller connected"], [["L3", "R3"], "show the controls"]]);
      }
    }
    if (pressed(10) && pressed(11)) { if (!held.has("help")) { held.set("help", 1); buzz("select"); controlsCard(look); } prevBtn = p.buttons.map((_, i) => pressed(i)); return; }
    held.delete("help");

    // Sticks.
    if (look) {
      setWalk(f, lx, ly);
      if (rx || ry) mouse("move", f, { mx: rx * 1100 * dt, my: ry * 800 * dt });
    } else {
      const walk = !!prof.walk;
      // (while the slingshot is pulled, the sticks aim it instead of steering)
      if (walk && !sling) setWalk(f, lx, ly); else if (walkKeys.size) setWalk(f, 0, 0);
      if (sling) sling.aim = Math.max(-1, Math.min(1, lx || rx));
      const mx = walk ? rx : lx, my = walk ? ry : ly;
      if (mx || my) {
        // (about the screen's width in a second at full tilt; the curve in dead() keeps small pushes precise)
        const speed = Math.max(700, Math.min(1700, innerWidth * 0.95)) * dt;
        const box = f.chain[0]?.getBoundingClientRect() || { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        const nx = Math.max(box.left, Math.min(box.right - 1, cx + mx * speed)), ny = Math.max(box.top, Math.min(box.bottom - 1, cy + my * speed));
        const dx = nx - cx, dy = ny - cy;
        cx = nx; cy = ny;
        mouse("move", f, { mx: dx, my: dy });
      }
      // (the right stick scrolls, a step at a time, quicker the further it's pushed)
      if (!walk) {
        const s = dead(p.axes[3] || 0, 0.3);
        if (s) repeatPress("scroll", true, t, () => wheel(f, Math.sign(s) * 100)); else held.delete("scroll");
      }
    }
    if (sling) slingStep(f, t, false);
    drawCursor(f, !look && t - lastPad < 4000);

    // Buttons: pressed this frame -> down, let go -> up.
    for (let i = 0; i < p.buttons.length; i++) {
      const now = pressed(i), was = !!prevBtn[i];
      if (now === was) continue;
      const a = map[i];
      if (a) act(f, a, now);
    }
    prevBtn = p.buttons.map((_, i) => pressed(i));
  }
  // D-pad / stick: the overlay's next or previous button; A presses it; B closes the overlay.
  function overlayPad(p, pressed, t, social) {
    const step = (dir) => {
      const scope = document.querySelector(".ls-modal-back") || social.host;
      const list = [...scope.querySelectorAll('button, a[href], input, textarea, select, [tabindex="0"]')].filter((el) => !el.disabled && el.getClientRects().length);
      if (!list.length) return;
      const at = list.indexOf(document.activeElement);
      list[at < 0 ? 0 : (at + dir + list.length) % list.length].focus();
      document.documentElement.classList.add("lx-pad");
    };
    const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
    repeatPress("up", pressed(12) || ay < -0.55, t, () => step(-1));
    repeatPress("down", pressed(13) || ay > 0.55, t, () => step(1));
    repeatPress("left", pressed(14) || ax < -0.55, t, () => step(-1));
    repeatPress("right", pressed(15) || ax > 0.55, t, () => step(1));
    repeatPress("a", pressed(0), t, () => document.activeElement?.click?.());
    repeatPress("b", pressed(1), t, () => social.show(false));
  }
  function start() { if (!polling && navigator.getGamepads) { polling = true; requestAnimationFrame(poll); } }
  // ?paddebug on a game page: a readout of what this script sees from controllers (for a browser
  // where the controller does nothing: a screenshot of it says where it stops).
  if (/[?&]paddebug\b/.test(location.search)) {
    const box = document.createElement("pre");
    box.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:2147483647;margin:0;padding:8px 10px;max-width:96vw;white-space:pre-wrap;font:12px/1.35 ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.82);border-radius:calc(8px * var(--sq, 1));pointer-events:none";
    const row = (x) => x ? `${x.id.slice(0, 60)} | ${x.mapping || "no mapping"} | t ${Math.round(x.timestamp)} | btn ${x.buttons.map((b) => (b.pressed ? 1 : 0)).join("")} | axes ${x.axes.map((v) => v.toFixed(2)).join(" ")}` : "-";
    setInterval(() => {
      if (!box.isConnected) document.body?.append(box);
      const f = findFrame(performance.now());
      const inner = f.win && f.win !== window ? padsOf(f.win.navigator) : null;
      box.textContent = [
        `page: ${navigator.userAgent.match(/(Firefox|Edg|OPR|Chrome|Safari)\/[\d.]+/)?.[0] || "?"}  getGamepads: ${!!navigator.getGamepads}  focus: ${document.hasFocus()}  hidden: ${document.hidden}`,
        `game running: ${document.body?.dataset.gameActive === "true"}  reading: ${polling}  mouse off by View+Menu: ${offByUser()}  game frame: ${f.win && f.win !== window ? "found" : "none"}`,
        `page sees: ${padsOf(navigator).map(row).join("\n           ") || "no controllers"}`,
        `frame sees: ${inner ? inner.map(row).join("\n            ") || "no controllers" : "-"}`,
        `using: ${padKey || "-"}  last input ${lastPad ? Math.round(performance.now() - lastPad) + " ms ago" : "never"}`,
      ].join("\n");
    }, 250);
  }
  // (while a game runs and nothing is reading: look in on its frame now and then)
  setInterval(() => { if (!polling && document.body?.dataset.gameActive === "true" && readPads().length) start(); }, 1000);
  addEventListener("gamepadconnected", start);
  addEventListener("pointerdown", () => { if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start(); }, { passive: true });
  if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start();
})();
