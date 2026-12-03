// The secret hunt (docs/SECRET-PLAN.md, server/hunt.js). Loaded by launcher.js only for players who
// entered the Konami code. The answers aren't in here: the server checks every guess.
// Parts: the maintenance console, the small changes on the site for the lock a player is on,
// and Legacy mode (the first launcher page). Finishing adds the prize game to the player's library.
(() => {
  globalThis.LauncherSecret = ({ h, core, toast }) => {
    const api = async (name, body = {}) => {
      const res = await fetch("/api/" + name, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-launcher": "1" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The console lost its connection.");
      return data;
    };
    const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
    const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    let st = null; // the hunt as the server last said
    let lastPal = core.pref("palette") || "deepblue";
    let pollAt = 0;

    const refresh = async (quiet) => {
      const before = st?.lock;
      st = await api("vx");
      if (before && st.lock > before && !quiet) toast("New log in the console.");
      return st;
    };
    const take = (s) => { const before = st?.lock; st = s; if (before && s.lock > before) toast("New log in the console."); };

    // ---------- the glitch ----------
    function glitch(ms = 900) {
      if (calm()) return Promise.resolve();
      const g = h("div.vx-glitch", { "aria-hidden": "true" });
      document.body.append(g);
      return new Promise((ok) => setTimeout(() => { g.remove(); ok(); }, ms));
    }

    // ---------- the console ----------
    const BAIT = {
      "passwords.txt": "old passwords (do not use)\n\nlantern2\nhunter2\npassword\nadmin\nb0b0b0\nletmein\nvarga1\n12345678\nqwerty\narcade1",
      "backup.zip": "backup.zip is encrypted.\nType: unzip backup.zip",
      "do_not_open.log": "[build 7] coffee machine on floor 2 is broken again\n[build 8] still broken\n[build 9] fixed. it was unplugged",
    };
    let term = null;
    function openConsole() {
      if (term?.isConnected) { term.querySelector("input")?.focus(); return; }
      const out = h("div.vx-out", { role: "log", "aria-live": "polite" });
      const input = h("input.vx-in", { type: "text", spellcheck: "false", autocomplete: "off", autocapitalize: "off", "aria-label": "Console input" });
      const close = () => { term.remove(); term = null; removeEventListener("keydown", esc, true); };
      const esc = (e) => { if (e.key === "Escape" && term) { e.preventDefault(); e.stopPropagation(); close(); } };
      addEventListener("keydown", esc, true);
      term = h("div.vx-term", { role: "dialog", "aria-label": "Maintenance console" },
        h("div.vx-bar", null, h("span", { text: "lx-recovery" }), h("button.vx-x", { type: "button", "aria-label": "Close", onclick: close, text: "exit" })),
        out, h("form.vx-line", { onsubmit: (e) => { e.preventDefault(); const v = input.value; input.value = ""; run(v); } }, h("span.vx-ps", { text: "$" }), input));
      document.body.append(term);
      term.addEventListener("click", (e) => { if (!e.target.closest("button, a")) input.focus(); });
      const say = (t, cls = "") => { out.append(h("pre.vx-p" + cls, { text: t })); out.scrollTop = out.scrollHeight; };
      const files = () => {
        const f = (st.logs || []).map((l) => l.name);
        if (st.build0Tile || st.lock === 6) f.push("build0.exe");
        if (st.lock === 14) f.push("timeline");
        return [...f, ...Object.keys(BAIT)];
      };
      const logByName = (n) => (st.logs || []).find((l) => l.name === n || l.name.split("/").pop() === n);
      const showState = () => {
        if (st.head && !st.finishNo) say("Head admin: everything is open, nothing is counted.\nType help for the admin commands.");
        else if (st.done) say(`All sixteen locks are open.  #${st.finishNo}\n${st.traps} traps · ${st.hints} hints · ${dur(st.finished - st.started_at)}\nYour prize is in your library.`);
        else say(`Lock ${st.lock} of 16 is closed.`);
      };
      async function run(raw) {
        const line = raw.trim();
        if (!line) return;
        say("$ " + line, ".vx-me");
        const [cmd, ...rest] = line.split(/\s+/);
        const arg = rest.join(" ");
        try {
          switch (cmd.toLowerCase()) {
            case "help": say("ls            list files\ncat <file>    read a file\nunlock <word> try the current lock\nhint          a nudge (one a week)\nstatus        where you are\nclear         clear the screen\nquiet         stop the site changing (the code turns it back on)\nexit          leave"
              + (st.head ? "\n\nhead admin:\nadmin         everyone's progress\ngoto <1-17>   test from a lock (goto 0: everything open again)" : "")); break;
            case "ls": say(files().join("\n")); break;
            case "cat": case "open": case "run": {
              if (!arg) { say("cat what?"); break; }
              const log = logByName(arg);
              if (log) say(log.text);
              else if (BAIT[arg]) say(BAIT[arg]);
              else if (arg === "build0.exe" && st.build0) say(st.build0.join("\n"));
              else if (arg === "timeline" && st.timeline) say(st.timeline.map((t) => `[build ${t.build}] ${t.text}`).join("\n"));
              else say(`${arg}: no such file`);
              break;
            }
            case "timeline": if (st.timeline) say(st.timeline.map((t) => `[build ${t.build}] ${t.text}`).join("\n")); else say("timeline: sealed"); break;
            case "unzip": say("password:"); pending = async (pw) => { const r = await api("vx_try", { answer: pw }); say(r.trap ? r.msg : "Wrong password."); }; break;
            case "boot": { const r = await api("vx_try", { answer: "boot " + arg }); if (r.fake) { close(); fakeRoom(); } else say(r.msg || "boot: nothing to boot"); break; }
            case "unlock": case "try": {
              if (!arg) { say("unlock what?"); break; }
              const r = await api("vx_try", { answer: arg });
              if (r.ok) { take(r.state); say("ACCESS GRANTED.", ".vx-ok"); await glitch(300); showNew(); }
              else say(r.msg || "ACCESS DENIED.", r.trap ? ".vx-trap" : ".vx-bad");
              break;
            }
            case "shard": {
              if (st.lock !== 13) { say("shard: nothing to fit it to"); break; }
              if (!arg) { say(`Your half: ${st.shard}\nGive it to someone at this lock. Type: shard <their code>`); break; }
              const r = await api("vx_shard", { code: arg });
              if (r.ok) { take(r.state); say("The halves fit.", ".vx-ok"); showNew(); } else say(r.msg, ".vx-bad");
              break;
            }
            case "solo": {
              if (st.lock !== 13) { say("solo: not now"); break; }
              const r = st.board ? { state: st } : await api("vx_solo", {});
              take(r.state);
              close(); slidePuzzle();
              break;
            }
            case "answer": {
              if (st.lock !== 15) { say("answer: no questions"); break; }
              const got = [];
              const ask = (i) => { say(st.questions[i]); pending = async (a) => { got.push(a); if (i < 2) ask(i + 1); else {
                const r = await api("vx_try", { answers: got });
                if (r.ok) { take(r.state); say("ACCESS GRANTED.", ".vx-ok"); showNew(); } else say(r.msg || "ACCESS DENIED.", ".vx-bad");
              } }; };
              ask(0);
              break;
            }
            case "hint": { const r = await api("vx_hint"); say(r.ok ? r.hint + "\n(next hint in 7 days)" : `One hint a week. Next one in ${r.wait > 86_400_000 ? Math.ceil(r.wait / 86_400_000) + " days" : Math.ceil(r.wait / 3_600_000) + " hours"}.`); break; }
            case "status": showState(); break;
            case "whoami": say(core.boot?.me?.name || "?"); break;
            case "clear": out.replaceChildren(); break;
            case "quiet": await api("vx_pause", { paused: true }); core.boot.vx = { ...(core.boot.vx || {}), paused: true }; say("The site is back to normal. Enter the code again to pick this up."); unpaint(); break;
            case "exit": case "quit": close(); break;
            case "sudo": say("Nice try."); break;
            case "admin": {
              const r = await api("vx_admin");
              if (!r.rows.length) { say("Nobody has entered the code yet."); break; }
              const pad = (s, n) => String(s).padEnd(n).slice(0, n);
              say([`${pad("player", 18)}${pad("lock", 7)}${pad("hints", 7)}${pad("traps", 7)}${pad("started", 12)}finished`,
                ...r.rows.map((x) => `${pad(x.name, 18)}${pad(x.lock > 16 ? "done" : x.lock + "/16", 7)}${pad(x.hints, 7)}${pad(x.traps, 7)}${pad(new Date(x.started).toLocaleDateString(), 12)}${x.n ? `#${x.n}  ${dur(x.finished - x.started)}` : x.paused ? "(quiet)" : ""}`)].join("\n"));
              say(`${r.rows.length} started · ${r.rows.filter((x) => x.n).length} finished`);
              break;
            }
            case "goto": {
              if (!st.head) { say("goto: command not found"); break; }
              take(await api("vx_goto", { lock: Number(arg) || 0 }));
              say(Number(arg) ? `Testing from lock ${arg}. (goto 0 puts everything back to open.)` : "Back to everything open.");
              break;
            }
            default:
              // (a bare word at the prompt is a guess too)
              if (rest.length === 0 && !st.done) {
                const r = await api("vx_try", { answer: line });
                if (r.ok) { take(r.state); say("ACCESS GRANTED.", ".vx-ok"); showNew(); }
                else if (r.fake) { close(); fakeRoom(); }
                else say(r.trap ? r.msg : `${cmd}: command not found`, r.trap ? ".vx-trap" : "");
              } else if (norm(line) === "lights on" && !st.done) {
                const r = await api("vx_try", { answer: line });
                if (r.ok) { take(r.state); await glitch(1400); finale(); } else say(r.msg, ".vx-bad");
              } else say(`${cmd}: command not found`);
          }
        } catch (e) { say(e.message, ".vx-bad"); }
      }
      let pending = null;
      const runRaw = run;
      run = async (v) => { if (pending) { const p = pending; pending = null; say("> " + v, ".vx-me"); try { await p(v.trim()); } catch (e) { say(e.message, ".vx-bad"); } return; } return runRaw(v); };
      const showNew = () => { const l = st.logs?.[st.logs.length - 1]; if (l) say(`new file: ${l.name}`); };
      say("lx-recovery 0.1  (maintenance)\nType help.");
      showState();
      if ((st.logs || []).length === 1) say("new file: maint/README");
      input.focus();
    }
    const norm = (v) => String(v).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    const dur = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); const d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60); return d ? `${d}d ${hh}h` : hh ? `${hh}h ${m % 60}m` : `${m}m`; };

    // ---------- an overlay page (old addresses, build0.exe, flipped tiles) ----------
    const B0 = /^#\/?b0(?:\/|$)/;
    function sheet(title, body, cls = "") {
      document.querySelectorAll(".vx-sheet-back").forEach((x) => x.remove());
      const close = () => { back.remove(); if (B0.test(location.hash)) history.replaceState(null, "", "#/library"); };
      const back = h("div.vx-sheet-back" + cls, { onclick: (e) => { if (e.target === back) close(); } },
        h("div.vx-sheet", { role: "dialog", "aria-label": title }, h("div.vx-bar", null, h("span", { text: title }), h("button.vx-x", { type: "button", onclick: close, text: "close" })),
          typeof body === "string" ? h("pre.vx-p", { text: body }) : body));
      document.body.append(back);
    }
    // The old drive: #/b0 is a folder listing you can click around; the folders open from there.
    function listing(note) {
      const row = (href, name, size, when) => h("a.vx-ls-row", { href }, h("span", { text: name }), h("span", { text: size }), h("span", { text: when }));
      return h("div.vx-ls", null,
        note ? h("pre.vx-p.vx-bad", { text: note }) : null,
        h("pre.vx-p", { text: "Index of /b0/   (not linked from anywhere)" }),
        row("#/b0/notes", "notes/", "-", "build 3"),
        row("#/b0/room2", "room2/", "-", "build 6"),
        row("#/b0/build0", "build0.exe", "1.2 MB", "build 1"),
        row("#/b0/readme", "readme.txt", "1 KB", "build 1"));
    }
    async function address() {
      if (!B0.test(location.hash)) return;
      const m = location.hash.match(/^#\/?b0\/([a-z0-9]+)/);
      if (!m) return sheet("b0/", listing());
      if (m[1] === "readme") return sheet("b0/readme.txt", "This drive is from before the site had accounts.\nNothing on it is linked anymore. Most of it is junk.\n- I.V.");
      if (m[1] === "build0") return sheet("build0.exe", st.build0 ? st.build0.join("\n") : "....ERR 0x1F .... nothing readable. (come back later)", ".vx-broken");
      const r = await api("vx_event", { e: "addr", v: m[1] });
      if (r.state) take(r.state);
      if (r.page) sheet("b0/" + m[1], r.page);
      else if (m[1] === "notes") sheet("b0/notes", "Access denied. Not yet.");
      else sheet("b0/", listing(`b0/${m[1]}: no such folder`));
    }
    addEventListener("hashchange", () => { if (st && !core.boot.vx?.paused) address(); });

    // ---------- the changes on the site for the lock you're on ----------
    let tourWatch = null;
    function watchTour() {
      if (tourWatch || !st?.tourLine) return;
      let sawLine = false;
      tourWatch = new MutationObserver(() => {
        const t = document.querySelector(".tr-back");
        if (!t) {
          if (sawLine) { sawLine = false; api("vx_event", { e: "tour" }).then((r) => { if (r.state) take(r.state); }).catch(() => {}); }
          return;
        }
        const n = Number(t.querySelector(".tr-count b")?.textContent);
        const body = t.querySelector(".tr-body-in:last-child");
        if (n === 3 && body && !body.querySelector(".vx-tourline")) { body.append(h("p.vx-tourline", { text: st.tourLine })); sawLine = true; }
      });
      tourWatch.observe(document.body, { childList: true, subtree: true });
    }
    const GAMEHREF = (id) => `a[href="#/library/${id}"]`;
    let tileClick = null;
    function tiles(app) {
      const real = app.querySelector(GAMEHREF("stardew")), fake = app.querySelector(GAMEHREF("terraria"));
      real?.classList.add("vx-crooked"); fake?.classList.add("vx-crooked", "vx-lean");
      if (tileClick) return;
      tileClick = (e) => {
        if (st?.lock !== 10 || core.boot.vx?.paused) return;
        const a = e.target instanceof Element && e.target.closest(".vx-crooked");
        if (!a) return;
        e.preventDefault(); e.stopPropagation();
        if (!a.classList.contains("vx-lean")) sheet("(the back of the cabinet)", "Written in pencil:\n\n  keep it QUIET until it runs everywhere\n\n- I.V.");
        else { sheet("(the back of the cabinet)", "not this one."); api("vx_event", { e: "fake" }).catch(() => {}); }
      };
      addEventListener("click", tileClick, true);
    }
    function build0Tile(app) {
      if (app.querySelector(".vx-b0")) return;
      const first = app.querySelector('a[href^="#/library/"]:not([href*="/achievements"])');
      if (!first) return;
      const t = h("a.vx-b0", { href: "#/b0/build0", title: "build0.exe" }, h("span.vx-b0-ic", { text: "b0" }), h("span.vx-b0-name", { text: "build0.exe" }));
      first.parentElement.insertBefore(t, first);
    }
    function achCard(app, r) {
      if (!(r.page === "library" && r.rest[1] === "achievements") || app.querySelector(".vx-ach")) return;
      const main = app.querySelector("#lx-main") || app.querySelector("main");
      if (!main) return;
      const a = st.ach;
      const card = h("div.vx-ach", null, h("div.vx-ach-ic", { text: "???" }), h("div", null, h("b", { text: "???" }),
        a?.need ? h("div", { text: `Earn ${a.need} more achievement${a.need === 1 ? "" : "s"} on any game.` })
          : h("div", null, ...a.list.flatMap((x, i) => [i ? ", " : "", ...boldFirst(x.name)]))));
      main.prepend(card);
    }
    const boldFirst = (name) => { const m = String(name).match(/^(\W*\w+)(.*)$/); return m ? [h("b", { text: m[1] }), m[2]] : [name]; };
    function settingsBits(app, r) {
      if (r.page !== "settings" || app.querySelector(".vx-set")) return;
      const pane = [...app.querySelectorAll(".lx-pane")].pop() || app.querySelector("#lx-main");
      if (!pane) return;
      const rows = [];
      if (st.lock >= 8) rows.push(toggleRow("Legacy mode", "The launcher as it first looked.", store.get("vx-legacy") === "1", (on) => { store.set("vx-legacy", on ? "1" : null); legacy(on); }));
      if (rows.length) pane.append(h("div.vx-set", null, ...rows));
    }
    function toggleRow(name, sub, on, change) {
      const b = h("button.vx-tog" + (on ? ".on" : ""), { type: "button", role: "switch", "aria-checked": String(on), "aria-label": name,
        onclick: () => { on = !on; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); change(on); } }, h("i"));
      return h("div.vx-row", null, h("div", null, h("div.vx-row-t", { text: name }), h("div.vx-row-s", { text: sub })), b);
    }
    function unpaint() {
      document.querySelectorAll(".vx-crooked").forEach((x) => x.classList.remove("vx-crooked", "vx-lean"));
      document.querySelectorAll(".vx-b0, .vx-ach, .vx-set, .vx-legacy").forEach((x) => x.remove());
      document.documentElement.classList.remove("vx-old");
    }

    function paint(app, r) {
      if (!st) { refresh(true).then(() => paint(app, r)).catch(() => {}); return; }
      if (!st.started || core.boot.vx?.paused) return;
      // (a theme picked while on lock 5: the server checks it against the saved one)
      const pal = core.pref("palette") || "deepblue";
      if (pal !== lastPal) {
        lastPal = pal;
        if (st.lock === 5) api("vx_event", { e: "theme", v: pal }).then((x) => { if (x.flash) flashOld(); if (x.state) take(x.state); }).catch(() => {});
      }
      if (st.tourLine) watchTour();
      if (st.lock === 6) build0Tile(app);
      if (st.lock === 9 && st.ach) achCard(app, r);
      if (st.lock === 10) tiles(app);
      settingsBits(app, r);
      if (st.lock >= 8 && store.get("vx-legacy") === "1") legacy(true);
      // (the locks the server checks by itself: play time, feedback, status)
      if ([7, 11, 12].includes(st.lock) && Date.now() - pollAt > 45_000) { pollAt = Date.now(); refresh().catch(() => {}); }
      if (B0.test(location.hash)) address();
    }
    function flashOld() {
      if (calm()) return;
      const f = h("div.vx-flash", { "aria-hidden": "true" });
      document.body.append(f); setTimeout(() => f.remove(), 1600);
    }

    // ---------- Legacy mode: the first launcher page, still working ----------
    function legacy(on) {
      document.querySelector(".vx-legacy")?.remove();
      document.documentElement.classList.toggle("vx-old", on);
      if (!on) return;
      const me = core.boot?.me?.name || "Player";
      const go = (hash) => { location.hash = hash; };
      const world = (name, seed, size, text, extra) => h("div.vx-w", null, h("div.vx-w-top", null, h("b", { text: name }), h("span", { text: `Seed ${seed} · ${size}` })), h("p", { text }),
        h("div.vx-w-act", null, h("button", { type: "button", onclick: () => go("#/library/minecraft"), text: "ADD TO MY WORLDS" }), h("a", { href: "#/library/minecraft", text: "download .zip" })), extra || null);
      const page = h("div.vx-legacy", null, h("div.vx-l-in", null,
        h("h1", { text: "MC-Web launcher" }),
        h("p.vx-l-sub", { text: "Minecraft Java 26.2 in the browser, built from your own game files. Do the steps in order; steps 1 and 2 are only needed once per browser." }),
        h("section", null, h("h2", { text: "1. Choose a player name" }), h("label", { text: "Player name" }), h("input", { type: "text", value: me, readonly: true }),
          h("small", { text: "3–16 letters, numbers or underscores. Worlds are saved in this browser under this name." }), h("p.vx-l-ok", { text: `Player: ${me}.` })),
        h("section", null, h("h2", { text: "2. Get the game" }),
          h("div.vx-l-btns", null, ...["LOAD GAME FILE", "REBUILD GAME", "INSTALL IN THIS BROWSER", "EXPORT GAME FILE"].map((t) => h("button", { type: "button", onclick: () => go("#/library/minecraft"), text: t }))),
          h("p.vx-l-ok", { text: "Build: ready." }), h("small", { text: "The game file is Minecraft built from your own copy. Keep it to yourself." })),
        h("section", null, h("h2", null, "Ready-made worlds ", h("span", { text: "(optional)" })),
          world("Ancient City Below", "7980363013909395816", "12.8 MB", "An ancient city lies deep under the snowy peaks beside the spawn."),
          world("Pale Garden Mansion", "6942819957569141", "13.6 MB", "A woodland mansion on the edge of a pale garden."),
          ...(st.legacy ? [world(st.legacy.name, st.legacy.seed, "0.1 MB", st.legacy.text)] : [])),
        h("p.vx-l-foot", null, h("button", { type: "button", onclick: () => { store.set("vx-legacy", null); legacy(false); }, text: "Back to the current launcher" }))));
      document.body.append(page);
    }

    // ---------- lock 13 alone: the sliding puzzle ----------
    function slidePuzzle() {
      const b = [...st.board];
      let moves = "";
      const grid = h("div.vx-slide");
      const back = h("div.vx-sheet-back", null, h("div.vx-sheet", { role: "dialog", "aria-label": "The other half" },
        h("div.vx-bar", null, h("span", { text: "half 2 of 2" }), h("button.vx-x", { type: "button", onclick: () => back.remove(), text: "close" })), grid,
        h("p.vx-p", { text: "Put the pieces back in order, 1 to 8. Arrow keys work too." })));
      const draw = () => grid.replaceChildren(...b.map((v, i) => h("button.vx-tile" + (v ? "" : ".gap"), { type: "button", text: v || "", onclick: () => tap(i) })));
      const move = (m) => {
        const z = b.indexOf(0), d = { U: -3, D: 3, L: -1, R: 1 }[m], t = z + d;
        if (t < 0 || t > 8 || ((m === "L" || m === "R") && Math.floor(t / 3) !== Math.floor(z / 3))) return;
        [b[z], b[t]] = [b[t], b[z]]; moves += m; draw();
        if (b.join() === "1,2,3,4,5,6,7,8,0") api("vx_solo", { moves }).then((r) => { if (r.ok) { take(r.state); back.remove(); toast("The halves fit. New log in the console."); } }).catch((e) => toast(e.message, true));
      };
      const tap = (i) => { const z = b.indexOf(0); const m = i === z - 3 ? "U" : i === z + 3 ? "D" : i === z - 1 ? "L" : i === z + 1 ? "R" : null; if (m) move(m); };
      back.addEventListener("keydown", (e) => { const m = { ArrowUp: "D", ArrowDown: "U", ArrowLeft: "R", ArrowRight: "L" }[e.key]; if (m) { e.preventDefault(); move(m); } });
      draw(); document.body.append(back); grid.querySelector("button")?.focus();
    }

    // ---------- the fake ending (a trap) ----------
    function fakeRoom() {
      api("vx_event", { e: "fake" }).catch(() => {});
      const v = h("div.vx-room.vx-fake", null, h("div.vx-fake-msg", { text: "LANTERN 0.0.1" }));
      document.body.append(v);
      setTimeout(() => { v.classList.add("crash"); }, 9000);
      setTimeout(() => { v.remove(); openConsole(); term?.querySelector(".vx-out")?.append(h("pre.vx-p.vx-trap", { text: "nice try." })); }, 10000);
    }
    // The end: the last log, your number, and the prize.
    async function finale() {
      // (the library picks up the new game on the next boot)
      try { const b = await fetch("/api/boot", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-launcher": "1" }, body: "{}" }).then((r) => r.json()); if (b?.games) { core.boot.games = b.games; core.boot.site = b.site || core.boot.site; } } catch {}
      const out = term?.querySelector(".vx-out");
      const say = (x, cls = "") => { out?.append(h("pre.vx-p" + cls, { text: x })); if (out) out.scrollTop = out.scrollHeight; };
      say("LIGHTS ON.", ".vx-ok vx-big");
      say(st.finishNo ? `You were the ${ordinal(st.finishNo)} person to find it. Your number is next to your name now.` : "Head admin run. Nothing counted.", ".vx-ok");
      const last = st.logs?.[st.logs.length - 1];
      if (last) say(last.text);
      say("A new game is in your library.", ".vx-trap");
    }
    const ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

    return {
      paint,
      async konami() {
        try {
          if (core.boot.vx?.paused) { await api("vx_pause", { paused: false }); core.boot.vx.paused = false; }
          await glitch(1100);
          st = await api("vx_start");
          if (st.off) { toast("Nothing happens. Yet."); return; }
          core.boot.vx = { lock: st.lock, paused: false };
          openConsole();
        } catch (e) { toast(e.message, true); }
      },
    };
  };
})();
