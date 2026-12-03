// "Server Hosting" (#/hosting): your own Minecraft Java servers, and the ones you
// can join. A server runs on its host's PC with the host kit (launcher/hostkit/),
// zipped here in the browser with a one-use link inside; everything else about it
// is changed on these pages. Server side: server/hosting.js.
(() => {
  "use strict";
  globalThis.LauncherHosting = (ctx) => {
    const { h, S, core, btn, go, toast, group, setRow, errorState, emptyState, skelRows, avatar, profileLink } = ctx;
    const ic = (name, size) => S.icon(name, size);
    const here = (box) => box.isConnected;

    // ---- the kit download: a plain (uncompressed) zip made here ----
    const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    function zip(files) {
      const enc = new TextEncoder();
      const parts = [], central = [];
      let offset = 0;
      const record = (size) => { const bytes = new Uint8Array(size); return [bytes, new DataView(bytes.buffer)]; };
      for (const [name, text] of files) {
        const id = enc.encode(name), data = enc.encode(text), crc = crc32(data);
        const [local, l] = record(30);
        l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x800, true); l.setUint16(12, 0x21, true);
        l.setUint32(14, crc, true); l.setUint32(18, data.length, true); l.setUint32(22, data.length, true); l.setUint16(26, id.length, true);
        const [dir, d] = record(46);
        d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 0x21, true);
        d.setUint32(16, crc, true); d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, id.length, true); d.setUint32(42, offset, true);
        parts.push(local, id, data);
        central.push(dir, id);
        offset += 30 + id.length + data.length;
      }
      const size = central.reduce((n, x) => n + x.length, 0);
      const [end, e] = record(22);
      e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, offset, true);
      return new Blob([...parts, ...central, end], { type: "application/zip" });
    }
    const KIT = [["Start Server.cmd", "start.cmd"], ["README.txt", "readme"], ["kit/bootstrap.ps1", "bootstrap.ps1"], ["kit/host.mjs", "host.mjs"], ["kit/bridge.mjs", "bridge.mjs"]];
    async function downloadKit(id) {
      const [{ link }, ...texts] = await Promise.all([core.api("hosted_link", { id }),
        ...KIT.map(async ([, from]) => {
          const res = await fetch(`/launcher/hostkit/${from}.txt`, { cache: "no-store" });
          if (!res.ok) throw new Error("Couldn't get the server kit. Try again.");
          return res.text();
        })]);
      const folder = "Minecraft Server";
      const files = KIT.map(([to], i) => [`${folder}/${to}`, texts[i].replace(/\r?\n/g, "\r\n")]);
      files.push([`${folder}/link.json`, JSON.stringify({ id: link.id, code: link.code, site: link.site }, null, 2)]);
      const url = URL.createObjectURL(zip(files));
      const a = h("a", { href: url, download: "Minecraft-Server-Kit.zip" });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }

    // ---- pieces ----
    const pill = (s) => s.disabled ? h("span.pg-pill.down", { text: "Turned off" })
      : s.online ? h("span.pg-pill.up", { text: `On · ${s.players} / ${s.maxPlayers}` }) : h("span.pg-pill.off", { text: "Off" });
    const WHO = { list: "Only people you pick", friends: "Your friends", server: "A server's members", public: "Everyone" };
    // A button that shows it's working, and says what went wrong.
    const act = (cls, label, work) => btn(cls, label, async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await work(); } catch (x) { toast(x.message, true); } finally { b.disabled = false; }
    });
    const page = (cls, ...kids) => h("div.pg.hs" + cls, null, ...kids);

    // ---- the list ----
    let lastList = null;
    function listView() {
      const box = page("");
      const paint = () => {
        const data = lastList;
        const head = h("header.pg-head", null, h("div.ls-grow", null, h("h1", { text: "Server Hosting" }),
          h("p", { text: "Run your own Minecraft Java server on a Windows PC, for people you pick or for everyone. You don't need to own Minecraft to host." })),
          data && data.mine.length < data.limit ? act("ls-btn", [ic("plus", 16), "Host a server"], async () => {
            const out = await core.api("hosted_create", {});
            lastList = null;
            go(`hosting/${out.server.id}`);
          }) : null);
        if (!data) return box.replaceChildren(head, skelRows(3));
        const mine = h("section.pg-card", null, h("h2", null, ic("mcserver", 18), "Your servers"));
        if (!data.mine.length) mine.append(h("div.pg-muted", { text: "You don't have one yet. Press Host a server: it takes a few minutes." }));
        else mine.append(h("div.hs-rows", null, ...data.mine.map((s) => h("a.hs-row", { href: `#/hosting/${s.id}` }, h("span.pg-ic", null, ic("mcserver", 20)),
          h("span.ls-grow", null, h("b", { text: s.name }), h("small", { text: `${WHO[s.access]} can join` })), pill(s), ic("chevronRight", 18)))));
        const others = h("section.pg-card", null, h("h2", null, ic("users", 18), "Servers you can join"));
        if (!data.others.length) others.append(h("div.pg-muted", { text: "None right now. Servers your friends share with you, and public ones that are on, show up here." }));
        else others.append(h("div.hs-rows", null, ...data.others.map((s) => h("div.hs-row", null, avatar({ name: s.owner, avatar: s.avatar }, 44),
          h("span.ls-grow", null, h("b", { text: s.name }), h("small", null, "Hosted by ", profileLink(s.owner), s.description ? ` · ${s.description}` : "")), pill(s)))),
          h("p.pg-muted.hs-foot", null, "To join, open ", h("a.pg-link", { href: "#/library/minecraft", text: "Minecraft: Java Edition" }), " and pick it under Multiplayer. Restart the game if a new one isn't there yet."));
        box.replaceChildren(head, mine, others);
      };
      paint();
      core.api("hosted_list", {}).then((out) => { lastList = out; if (here(box)) paint(); })
        .catch((e) => { if (here(box) && !lastList) box.replaceChildren(errorState("Couldn't load the servers", e.message, () => go("hosting"))); });
      return box;
    }

    // ---- one of yours ----
    const cache = new Map();
    let consoleOpen = false;
    function manageView(id) {
      const box = page(".narrow");
      let s = cache.get(id) || null;
      let logTimer = 0;

      const take = (out) => {
        s = out.server;
        cache.set(id, s);
        lastList = null;
        if (here(box)) paint();
        if (out.push) toast(!out.push.sent ? "Saved. The host PC gets it when the server is on." : out.push.restart ? "Saved. Restart the server to finish." : "Saved. It's applied now.");
      };
      const save = async (patch) => {
        try { take(await core.api("hosted_update", { id, ...patch })); } catch (e) { toast(e.message, true); paint(); }
      };
      const person = async (kind, name, remove) => take(await core.api("hosted_person", { id, kind, name, remove }));
      const action = async (what, arg) => {
        const out = await core.api("hosted_action", { id, action: what, arg });
        toast(out.message || "Done.");
        setTimeout(reload, 2500);
        return out;
      };
      const reload = () => core.api("hosted_get", { id }, { quiet: true }).then((out) => {
        // (never repaint under someone typing)
        s = out.server; cache.set(id, s);
        if (here(box) && !box.contains(document.activeElement?.closest?.("input, textarea, select") || null)) paint();
      }).catch(() => {});

      function nameCard() {
        const input = h("input.ls-input.hs-name", { value: s.name, maxLength: 40, "aria-label": "Server name", "data-focus": "hs-name", placeholder: s.defaultName });
        const saveName = () => { if (input.value.trim() !== s.name) save({ name: input.value }); };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveName(); input.blur(); } });
        const about = h("input.ls-input", { value: s.description, maxLength: 120, "aria-label": "Description", "data-focus": "hs-about", placeholder: "Description (optional). Shows under the name." });
        about.addEventListener("change", () => save({ description: about.value }));
        about.addEventListener("keydown", (e) => { if (e.key === "Enter") about.blur(); });
        return h("section.pg-card", null, h("h2", null, ic("edit", 18), "Name"),
          h("div.hs-line", null, input, act("ls-btn.small", "Rename", async () => saveName()),
            s.customName ? act("ls-btn.small.grey", "Use the default", async () => save({ name: "" })) : null),
          h("div.hs-line", null, about));
      }

      function runCard() {
        const card = h("section.pg-card", null, h("h2", null, ic("play", 18), s.online ? "Running" : "Run it"));
        if (s.disabled) {
          card.append(h("div.pg-muted", { text: `An admin turned this server off.${s.disabledWhy ? ` ${s.disabledWhy}` : ""}` }));
          return card;
        }
        const download = (cls, label) => act(cls, [ic("download", 16), label], async () => { await downloadKit(id); toast("Downloaded. Unzip it, then double-click Start Server."); });
        if (!s.online) {
          card.append(h("ol.hs-steps", null,
            h("li", null, "Download the server kit on the Windows PC that will run it."),
            h("li", null, "Right-click the zip, choose ", h("b", { text: "Extract All" }), ", and open the new folder."),
            h("li", null, "Double-click ", h("b", { text: "Start Server" }), ". The first time, type yes to Mojang's EULA.")),
            h("div.hs-line", null, download("ls-btn", s.linked ? "Download the kit again" : "Download the server kit")),
            h("p.pg-muted.hs-foot", { text: s.linked ? "Already set up? Just double-click Start Server again. Downloading again keeps your world, and the new copy replaces the old one."
              : "It gets everything else by itself. No router setup. The download works once, within a day." }));
          return card;
        }
        card.append(h("div.hs-line", null, h("span.ls-grow.pg-muted", { text: s.pending ? "Some changes apply after a restart." : s.state || "Online" }),
          act("ls-btn.small" + (s.pending ? "" : ".grey"), "Restart", () => action("restart")),
          act("ls-btn.small.grey", "Back up world", () => action("backup")),
          act("ls-btn.small.red", "Stop", async () => { if (await S.manage.confirm("Stop the server", "Everyone playing is disconnected. To start it again, use Start Server on the host PC.", { ok: "Stop", danger: true })) await action("stop"); })));
        card.append(s.playerNames.length ? h("div.hs-rows", null, ...s.playerNames.map((n) => h("div.hs-row.small", null, h("span.lx-online-dot"), h("span.ls-grow", null, h("b", { text: n })),
          act("ls-btn.small.grey", "Kick", () => action("kick", n))))) : h("div.pg-muted", { text: "Nobody is playing right now." }));
        return card;
      }

      // A list of names with a box to add one.
      function people(kind, placeholder, empty) {
        const listId = `hs-friends-${kind}`;
        const input = h("input.ls-input", { placeholder, "aria-label": placeholder, list: listId, autocomplete: "off", "data-focus": `hs-add-${kind}` });
        const add = async () => { const name = input.value.trim(); if (!name) return; await person(kind, name, false); };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add().catch((x) => toast(x.message, true)); } });
        return h("div.hs-people", null,
          h("div.hs-line", null, input, act("ls-btn.small", "Add", add), h("datalist", { id: listId }, ...(core.data?.friends || []).map((f) => h("option", { value: f.name })))),
          s.people[kind].length ? h("div.hs-chips", null, ...s.people[kind].map((n) => h("span.hs-chip", null, n,
            h("button", { type: "button", "aria-label": `Remove ${n}`, onclick: () => person(kind, n, true).catch((x) => toast(x.message, true)) }, ic("x", 12)))))
            : h("div.pg-muted", { text: empty }));
      }

      function whoCard() {
        const pick = (key, label, hint) => h("button.hs-choice" + (s.access === key ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(s.access === key), "data-focus": `hs-who-${key}`,
          onclick: () => {
            if (s.access === key) return;
            if (key === "server") {
              if (!s.sites.length) return toast("You're not in any servers yet. Make or join one in Social.", true);
              return save({ access: key, accessServer: s.accessServer || s.sites[0].id });
            }
            save({ access: key });
          } }, h("b", { text: label }), h("small", { text: hint }));
        return h("section.pg-card", null, h("h2", null, ic("users", 18), "Who can join"),
          h("div.hs-choices", { role: "radiogroup", "aria-label": "Who can join" },
            pick("list", WHO.list, "Add them by name below."),
            pick("friends", WHO.friends, "Everyone on your friends list."),
            pick("server", WHO.server, "Members of a Social server you're in."),
            pick("public", WHO.public, "Public: anyone signed in sees it while it's on.")),
          s.access === "server" ? h("div.hs-line", null, h("select.ls-input", { "aria-label": "Which server's members", "data-focus": "hs-site", onchange: (e) => save({ accessServer: Number(e.target.value) }) },
            ...s.sites.map((x) => h("option", { value: x.id, text: x.name, selected: x.id === s.accessServer })))) : null,
          s.access !== "public" ? h("div", null, h("h3", { text: s.access === "list" ? "People" : "Also let in" }), people("allow", "Their name", s.access === "list" ? "Only you can join until you add someone." : "Nobody extra.")) : null,
          h("h3", { text: "Operators" }), people("op", "Name of someone you trust with commands", "Only you. You're always an operator."),
          h("h3", { text: "Banned" }), people("ban", "Name to ban", "Nobody is banned."));
      }

      const select = (key, ...opts) => h("select.ls-input.lx-inline-select", { "data-focus": `hs-${key}`, onchange: (e) => save({ settings: { [key]: typeof opts[0][0] === "number" ? Number(e.target.value) : e.target.value } }) },
        ...opts.map(([v, label]) => h("option", { value: v, text: label, selected: s.settings[key] === v })));
      const numbers = (from, to, word) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, `${from + i}${word ? ` ${word}` : ""}`]);
      const sw = (key, label, hint) => h("label.ls-perm", null, h("div.ls-grow", null, h("div.lx-row-label", { text: label }), hint ? h("div.ls-sub", { text: hint }) : null),
        h("input.ls-switch", { type: "checkbox", role: "switch", checked: s.settings[key], "data-focus": `hs-${key}`, onchange: (e) => save({ settings: { [key]: e.target.checked } }) }));
      const row = (label, hint, key, control) => { control.setAttribute("aria-label", label); return setRow(label, hint, control); };

      function settingsCards() {
        const seed = h("input.ls-input.hs-seed", { value: s.settings.seed, maxLength: 64, placeholder: "Random", "aria-label": "World seed", "data-focus": "hs-seed" });
        seed.addEventListener("change", () => save({ settings: { seed: seed.value } }));
        return [
          group("Game", null,
            row("Game mode", null, "gamemode", select("gamemode", ["survival", "Survival"], ["creative", "Creative"], ["adventure", "Adventure"], ["spectator", "Spectator"])),
            row("Difficulty", null, "difficulty", select("difficulty", ["peaceful", "Peaceful"], ["easy", "Easy"], ["normal", "Normal"], ["hard", "Hard"])),
            row("Player limit", null, "maxPlayers", select("maxPlayers", ...numbers(2, 20, "players"))),
            sw("pvp", "Players can hurt each other"), sw("keepInventory", "Keep your items when you die"),
            sw("mobGriefing", "Mobs can break blocks", "Creeper craters and the like."),
            sw("daylightCycle", "Day and night pass"), sw("weatherCycle", "Weather changes"),
            sw("hardcore", "Hardcore", "One life each.")),
          group("Server", "Chromebooks run best with a short view distance.",
            row("View distance", "How far players can see, in chunks.", "viewDistance", select("viewDistance", ...numbers(2, 12, "chunks"))),
            row("Simulation distance", "How far away things keep happening.", "simulationDistance", select("simulationDistance", ...numbers(2, 10, "chunks"))),
            row("Spawn protection", "Only operators can build this close to spawn.", "spawnProtection", select("spawnProtection", [0, "Off"], [4, "4 blocks"], [8, "8 blocks"], [16, "16 blocks"], [32, "32 blocks"], [64, "64 blocks"])),
            sw("flight", "Allow flying", "Stops the server kicking players for flying."), sw("forceGamemode", "Put players in the game mode every time they join"), sw("commandBlocks", "Command blocks work")),
          group("World", "These apply to a new world: before the first start, or after New world.",
            row("World type", null, "worldType", select("worldType", ["normal", "Normal"], ["flat", "Flat"], ["large_biomes", "Large biomes"], ["amplified", "Amplified"])),
            setRow("Seed", "Leave empty for a random one.", seed),
            sw("structures", "Villages and other structures"),
            s.online ? setRow("New world", "Starts over. The old world is kept in the backups folder on the host PC.", act("ls-btn.small.grey", "New world", async () => {
              if (await S.manage.confirm("Make a new world", "Everyone is disconnected and a new world is made with the settings above. The old one is kept on the host PC.", { ok: "New world", danger: true })) await action("newworld");
            })) : null),
        ];
      }

      function consoleCard() {
        if (!s.online) return null;
        const card = h("section.pg-card", null, h("h2", null, ic("file", 18), "Console"));
        if (!consoleOpen) {
          card.append(h("div.hs-line", null, h("span.ls-grow.pg-muted", { text: "The server's messages, and a box to type any command." }),
            btn("ls-btn.small.grey", "Show the console", () => { consoleOpen = true; paint(); })));
          return card;
        }
        const log = h("pre.hs-log", { tabIndex: 0, "aria-label": "Server messages", text: "Loading…" });
        const input = h("input.ls-input", { placeholder: "Type a command, like: time set day", "aria-label": "Server command", maxLength: 256, "data-focus": "hs-cmd" });
        const send = async () => { const text = input.value.trim(); if (!text) return; input.value = ""; await core.api("hosted_action", { id, action: "command", arg: text }); await pull(); };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); send().catch((x) => toast(x.message, true)); } });
        // (asked only while the console is open and on screen)
        const pull = async () => {
          clearTimeout(logTimer);
          if (!log.isConnected) return;
          if (!document.hidden) {
            try {
              const out = await core.api("hosted_console", { id }, { quiet: true });
              const bottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
              const text = out.reached ? out.log.join("\n") || "Nothing yet." : "The host PC didn't answer.";
              if (log.textContent !== text) { log.textContent = text; if (bottom) log.scrollTop = log.scrollHeight; }
            } catch {}
          }
          logTimer = setTimeout(pull, 4000);
        };
        card.append(log, h("div.hs-line", null, input, act("ls-btn.small", "Send", send), btn("ls-btn.small.grey", "Hide", () => { consoleOpen = false; paint(); })));
        setTimeout(pull, 0);
        return card;
      }

      function paint() {
        clearTimeout(logTimer);
        const focus = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
        const scroller = box.closest(".lx-content") || document.scrollingElement;
        const top = scroller.scrollTop;
        box.replaceChildren(
          h("header.pg-head", null, h("div.ls-grow", null, h("a.pg-link.hs-back", { href: "#/hosting" }, ic("chevronLeft", 15), "Server Hosting"), h("h1", { text: s.name }),
            h("p", { text: "Minecraft: Java Edition. Changes here save on their own." })), pill(s), act("ls-btn.small.grey", [ic("refresh", 15), "Refresh"], reload)),
          ...[nameCard(), runCard(), consoleCard(), whoCard(), ...settingsCards(),
            h("section.lx-group.lx-danger", null, h("div.lx-danger-row", null, h("span.lx-danger-ic", null, ic("alert", 18)),
              h("div.ls-grow", null, h("h3", { text: "Delete this server" }), h("p.ls-sub", { text: "It leaves everyone's list. The world stays on the host PC." })),
              h("div.lx-danger-btns", null, act("ls-btn.small.red", "Delete", async () => {
                if (!(await S.manage.confirm(`Delete ${s.name}`, "This can't be undone. The world stays on the host PC.", { ok: "Delete", danger: true }))) return;
                await core.api("hosted_delete", { id });
                cache.delete(id); lastList = null;
                go("hosting");
              }))))].filter(Boolean));
        scroller.scrollTop = top;
        if (focus) box.querySelector(`[data-focus="${focus}"]`)?.focus({ preventScroll: true });
      }

      if (s) paint(); else box.replaceChildren(skelRows(5));
      core.api("hosted_get", { id }).then((out) => { s = out.server; cache.set(id, s); if (here(box)) paint(); })
        .catch((e) => { if (here(box)) box.replaceChildren(errorState("Couldn't open that server", e.message, () => go("hosting"))); });
      // While waiting for the host PC to come on, look now and then (not while it's on, or in the background).
      let waits = 0;
      const wait = setInterval(() => {
        if (!here(box)) { if (++waits > 2) clearInterval(wait); return; }
        if (!document.hidden && s && !s.online && !s.disabled) reload();
      }, 15_000);
      return box;
    }

    const view = (rest) => (/^\d+$/.test(rest[0] || "") ? manageView(Number(rest[0])) : listView());
    return { view };
  };
})();
