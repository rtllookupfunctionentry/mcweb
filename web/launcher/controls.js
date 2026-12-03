// Each game's controls, and the Controls panel (used by the launcher's game
// page and by the social overlay's bar while a game runs). Remaps are saved
// per account (pref "remaps") and applied inside the game frame by
// launcher/frame-shell.js, for the games whose keys pass through the page.
(() => {
  "use strict";
  const S = (globalThis.LauncherSocial ||= {});
  if (S.controls) return;

  // [what it does, keyboard / mouse, key code that can be remapped (or null), controller]
  const K = (what, keys, code = null, pad = "") => ({ what, keys, code, pad });
  const MC = [K("Move", "W A S D", "KeyW", "Left stick"), K("Look", "Mouse or touchpad", null, "Right stick"), K("Jump", "Space", "Space", "A"),
    K("Sneak", "Shift", "ShiftLeft", "B"), K("Sprint", "Ctrl", "ControlLeft", "L3"), K("Attack / break", "Left click", null, "RT"), K("Use / place", "Right click", null, "LT"),
    K("Inventory", "E", "KeyE", "Y"), K("Drop item", "Q", "KeyQ", "X"), K("Chat", "T", "KeyT", ""), K("Debug screen", "F3", "F3", ""), K("Hide the HUD", "F1", "F1", ""),
    K("Screenshot", "F2", "F2", ""), K("Change view", "F5", "F5", "")];
  const FNAF = [K("Everything (cameras, doors, lights)", "Mouse or touchpad", null, "Left stick moves, A clicks")];
  const BIRDS = [K("Pull and launch", "Drag with the mouse or touchpad", null, "Left stick moves, hold A to drag"), K("Bird power", "Click while flying", null, "A")];
  const GAMES = {
    minecraft: MC,
    horizon: MC,
    terraria: [K("Move", "A and D", "KeyA", "Left stick"), K("Jump", "Space", "Space", "A"), K("Use item / attack", "Left click", null, "RT"), K("Interact", "Right click", null, "LT"),
      K("Inventory", "Esc", null, "Y"), K("Grapple", "E", "KeyE", "L3"), K("Quick heal", "H", "KeyH", ""), K("Quick mana", "J", "KeyJ", ""), K("Mount", "R", "KeyR", ""), K("Map", "M", "KeyM", "View")],
    stardew: [K("Move", "W A S D", "KeyW", "Left stick"), K("Use tool", "Left click or C", "KeyC", "X"), K("Check / talk", "Right click or X", "KeyX", "A"),
      K("Menu", "E or Esc", "KeyE", "Y / Menu"), K("Map", "M", "KeyM", ""), K("Journal", "F", "KeyF", ""), K("Emote", "Y", "KeyY", "")],
    gettingoverit: [K("Swing the hammer", "Mouse or touchpad", null, "Left stick moves, right stick scrolls"), K("Menu", "Esc", "Escape", "Menu")],
    amongus: [K("Walk", "W A S D or arrows", "KeyW", "Left stick"), K("Use", "E or Space", "KeyE", "X"), K("Report", "R", "KeyR", "Y"), K("Kill", "Q", "KeyQ", "LB"), K("Map", "Tab or M", "KeyM", "RB / View")],
    stickfight: [K("Move", "A and D", "KeyA", "Left stick"), K("Jump", "W or Space", "KeyW", "A"), K("Crouch", "S", "KeyS", "Left stick down"), K("Aim", "Mouse", null, "Right stick"),
      K("Punch / shoot", "Left click", null, "RT"), K("Block", "Right click (or R in touchpad mode)", null, "LT"), K("Throw weapon", "F", "KeyF", "Y")],
    escapists2: [K("Move", "W A S D", "KeyW", "Left stick"), K("Use / interact", "E", "KeyE", "A"), K("Attack", "Left click", null, "X"), K("Block", "Right click (or R in touchpad mode)", null, "LT"),
      K("Map", "M", "KeyM", "View"), K("Menu", "Esc", "Escape", "Menu")],
    peak: [K("Move", "W A S D", "KeyW", "Left stick"), K("Look", "Mouse", null, "Right stick"), K("Jump", "Space", "Space", "A"), K("Sprint", "Shift", "ShiftLeft", "L3"),
      K("Crouch", "Ctrl or C", "KeyC", "B"), K("Climb / grab", "Left click", null, "RT"), K("Interact", "E", "KeyE", "X"), K("Drop item", "Q", "KeyQ", "")],
    brotato: [K("Move", "W A S D or arrows", "KeyW", "Left stick"), K("Choose", "Enter or click", "Enter", "A"), K("Pause", "Esc", "Escape", "Menu")],
    domekeeper: [K("Move / drill", "W A S D or arrows", "KeyW", "Left stick"), K("Use", "E", "KeyE", "A"), K("Drop carried resources", "Q", "KeyQ", "B"), K("Pause", "Esc", "Escape", "Menu")],
    balatro: [K("Pick cards and buttons", "Mouse or touchpad", null, "D-pad and A"), K("Menu", "Esc", "Escape", "Menu")],
    landlord: [K("Everything", "Mouse or touchpad", null, "Left stick moves, A clicks"), K("Menu", "Esc", "Escape", "B")],
    guitarhero: [K("Frets, green to orange", "D F J K L (or 1 to 5)", "KeyD", "Set in the game"), K("Strum (only with All Taps off)", "Up and down arrows", "ArrowDown", "Set in the game"), K("Star Power", "Backspace", "Backspace", "Set in the game"), K("Pause", "Esc", "Escape", "Set in the game")],
    cookieclicker: [K("Everything", "Mouse or touchpad", null, "Left stick moves, A clicks")],
    henrystickmin: [K("Make choices", "Mouse or touchpad", null, "Left stick moves, A clicks")],
    btd6: [K("Place and pick", "Mouse or touchpad", null, "Left stick moves, A clicks"), K("Cancel", "Esc", "Escape", "B")],
    gardendless: [K("Plant and pick up sun", "Mouse or touchpad", null, "Left stick moves, A clicks"), K("Pause", "Esc", "Escape", "Menu")],
    angrybirds: BIRDS, angrybirdsspace: BIRDS, angrybirdsstarwars: BIRDS, angrybirdsstarwars2: BIRDS,
    angrybirdsgo: [K("Steer", "A and D", "KeyA", "Left stick, LT / RT"), K("Pull back and launch", "Drag with the mouse", null, "Hold RT, let go"), K("Special power", "Click the power button", null, "Y")],
    badpiggies: [K("Place a part", "Drag with the mouse", null, "Right stick points, A holds"), K("Use a part while driving", "Click it", null, "A")],
    fnaf1: FNAF, fnaf2: FNAF, fnaf3: FNAF, fnaf4: [K("Walk and look", "Mouse; hold Ctrl for the flashlight", "ControlLeft", "Left stick moves, A clicks")],
    fnaf4he: FNAF, fnafsl: FNAF, fnafucn: FNAF,
    fnafworld: [K("Move", "W A S D or arrows", "KeyW", "D-pad"), K("Choose", "Click or Enter", "Enter", "A")],
  };
  // Games whose keys go through the page's frame, where remaps work.
  const REMAPPABLE = new Set(["stickfight", "escapists2", "peak", "gettingoverit", "amongus", "terraria", "stardew", "brotato", "domekeeper", "balatro", "landlord", "btd6", "gardendless", "angrybirdsgo", "fnaf4", "fnafworld", "horizon", "minecraft"]);
  // Keys a Chromebook keyboard doesn't have.
  const MISSING = /^(F\d{1,2}|Home|End|Delete|Insert|PageUp|PageDown)$/;
  // Games whose engine draws at the screen's pixel ratio, so "lower settings" has an effect.
  const LOWERABLE = new Set(["stickfight", "escapists2", "peak", "gettingoverit", "brotato", "domekeeper", "terraria", "stardew", "amongus", "angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo"]);

  const label = (code) => (S.core?.keyLabel ? S.core.keyLabel(code) : code);
  const parse = (text) => {
    const out = {};
    for (const part of String(text || "").split(";")) {
      const at = part.indexOf(":");
      if (at > 0) out[part.slice(0, at)] = part.slice(at + 1);
    }
    return out;
  };
  /** This game's remaps ("From>To,..."), also kept in this browser for the game frame. */
  function remapsFor(game) {
    const mine = parse(S.core?.pref("remaps"))[game] || "";
    try { if (S.core?.boot) { if (mine) localStorage.setItem(`lx-remap:${game}`, mine); else localStorage.removeItem(`lx-remap:${game}`); } } catch {}
    return mine;
  }
  async function saveRemaps(game, text) {
    const all = parse(S.core.pref("remaps"));
    if (text) all[game] = text; else delete all[game];
    try { text ? localStorage.setItem(`lx-remap:${game}`, text) : localStorage.removeItem(`lx-remap:${game}`); } catch {}
    await S.core.setPrefs({ remaps: Object.entries(all).map(([g, v]) => `${g}:${v}`).join(";") });
    globalThis.LauncherShell?.applyRemaps();
  }
  const quality = (game) => { try { return localStorage.getItem(`lx-quality:${game}`); } catch { return null; } };

  // Keys drawn as keycaps: "W A S D" is four caps, "Left click or C" is a cap, "or", a cap.
  const SINGLE = /^(?:[A-Z0-9]|F\d{1,2}|Esc|Space|Shift|Ctrl|Tab|Enter)$/;
  function caps(h, text, swapped) {
    const out = h("span.ls-ctl-keys");
    if (swapped) { out.append(h("kbd.ls-kbd.mine", { text: swapped })); return out; }
    for (const [k, part] of String(text).split(/( or | and |; |, )/).entries()) {
      if (k % 2) { out.append(h("span.ls-ctl-or", { text: part.trim().replace(/[;,]/, "") || "then" })); continue; }
      const p = part.replace(/^\(|\)$/g, "").trim();
      if (!p) continue;
      const words = p.split(" ");
      if (words.length > 1 && words.every((w) => SINGLE.test(w))) words.forEach((w) => out.append(h("kbd.ls-kbd", { text: w })));
      else out.append(h(SINGLE.test(p) || p.length <= 14 ? "kbd.ls-kbd" : "span.ls-ctl-text", { text: p }));
    }
    return out;
  }

  /** Opens the panel for one game. */
  function open(game) {
    const { h, btn } = S.ui.helpers;
    const list = GAMES[game];
    const body = h("div.ls-form.ls-ctl");
    let close = null, waiting = null;
    const stop = () => { if (waiting) { removeEventListener("keydown", waiting, true); waiting = null; } };
    const paint = () => {
      stop();
      const mine = Object.fromEntries(remapsFor(game).split(",").filter(Boolean).map((p) => { const [from, to] = p.split(">"); return [to, from]; }));
      const canMap = REMAPPABLE.has(game);
      const rows = list ? [...list].sort((a, b) => (MISSING.test(b.code || "") ? 1 : 0) - (MISSING.test(a.code || "") ? 1 : 0)) : [];
      body.replaceChildren();
      if (!list) body.append(h("div.ls-sub", { text: "This game's controls aren't listed yet." }));
      const grid = h("div.ls-ctl-grid");
      if (rows.length) body.append(grid);
      for (const row of rows) {
        const physical = row.code ? mine[row.code] : null;
        const missing = row.code && MISSING.test(row.code) && !physical;
        const info = h("div.ls-ctl-info", null, h("div.ls-ctl-what", { text: row.what }),
          caps(h, row.keys, physical ? label(physical) : null),
          row.pad ? h("div.ls-ctl-pad", null, S.icon ? S.icon("gamepad", 14) : null, h("span", { text: row.pad })) : null,
          physical ? h("div.ls-sub", { text: `Moved from ${row.keys}` }) : null,
          missing ? h("div.ls-sub.ls-ctl-warn", { text: "Chromebook keyboards don't have this key. Pick another one." }) : null);
        const change = canMap && row.code ? btn("ls-btn.small.grey.ls-ctl-change", "Change key", (e) => {
          stop();
          const b = e.currentTarget;
          b.textContent = "Press a key (Esc cancels)";
          waiting = (ev) => {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            stop();
            if (ev.code === "Escape") { paint(); return; }
            const rest = remapsFor(game).split(",").filter(Boolean).filter((p) => { const [from, to] = p.split(">"); return to !== row.code && from !== ev.code; });
            if (ev.code !== row.code) rest.push(`${ev.code}>${row.code}`);
            saveRemaps(game, rest.join(",")).then(paint, (err) => S.ui.toast(err.message, true));
          };
          addEventListener("keydown", waiting, true);
        }) : null;
        grid.append(h(`div.ls-ctl-tile${physical ? ".moved" : ""}${missing ? ".missing" : ""}`, null, info, change));
      }
      body.append(h("div.ls-ctl-sect", { text: "Options" }));
      if (canMap && remapsFor(game)) body.append(btn("ls-btn.small.grey", "Use the normal keys", () => saveRemaps(game, "").then(paint, (err) => S.ui.toast(err.message, true))));
      body.append(h("label.ls-check", null, h("input", { type: "checkbox", checked: !!S.core.pref("fps"), onchange: (e) => S.core.setPrefs({ fps: e.target.checked }).catch(() => {}) }), h("span", { text: "Show an FPS counter in the corner while playing" })));
      if (game === "gettingoverit") body.append(h("label.ls-check", null, h("input", { type: "checkbox", checked: !!S.core.pref("speedrun"), onchange: (e) => S.core.setPrefs({ speedrun: e.target.checked }).catch(() => {}) }), h("span", { text: "Speedrun timer (1 start or stop, 2 split, 3 reset)" })));
      if (LOWERABLE.has(game)) {
        body.append(h("label.ls-check", null, h("input", { type: "checkbox", checked: quality(game) === "low", onchange: (e) => { try { localStorage.setItem(`lx-quality:${game}`, e.target.checked ? "low" : "keep"); } catch {} } }),
          h("span", { text: "Lower settings on this device (draws fewer pixels; applies the next time the game starts)" })));
      }
    };
    paint();
    const m = S.manage.modal(`Controls: ${S.core.gameName(game)}`, body, { wide: true, onClose: stop });
    close = m.close;
    return close;
  }

  S.controls = { open, remapsFor, LOWERABLE, REMAPPABLE, has: (g) => !!GAMES[g] };
})();
