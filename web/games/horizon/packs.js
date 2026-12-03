// Minecraft: Horizon's resource packs on the page (like the Minecraft page's ADD RESOURCE PACKS):
// pack .zip files go into the game's resourcepacks folder in this browser's private storage
// (OPFS horizon/game/resourcepacks), where Options > Resource Packs finds them. Horizon reads the
// .zip as it is, so nothing is unpacked. While the game runs, its I/O worker owns those files:
// new packs are handed to the game frame (play/page.js HorizonAddPacks), and removing waits.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const toggle = $("hz-pack-toggle");
  const body = $("hz-pack-body");
  const drop = $("hz-pack-drop");
  const list = $("hz-pack-list");
  const input = $("hz-pack-file");
  const note = $("hz-pack-status");
  if (!toggle || !body || !list || !input || !navigator.storage?.getDirectory) return;
  const MAX_BYTES = 1024 * 1024 * 1024;
  const say = (text, bad = false) => {
    note.textContent = text;
    note.classList.toggle("bad", bad);
  };
  const running = () => document.body.dataset.gameActive === "true";
  const frameWindow = () => document.querySelector("#horizon-stage iframe")?.contentWindow || null;
  const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  // The game lists a pack only with pack.mcmeta at the top of its zip; play/packzip.js fixes a
  // zip that has the pack in a folder, and names what isn't a resource pack at all.
  const packzip = () => import("/games/horizon/play/packzip.js");
  const problems = new Map(); // file name -> why the game won't list it

  async function packsDir(create = false) {
    let dir = await navigator.storage.getDirectory();
    for (const part of ["horizon", "game", "resourcepacks"]) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }
  /** A file name the game and OPFS both take: no path parts, ends in .zip. */
  function packName(file) {
    let name = String(file.name || "pack.zip").split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]/g, "_").trim();
    // The game lists packs ending in .zip (lower case), as vanilla does.
    name = /\.zip$/i.test(name) ? name.replace(/\.zip$/i, ".zip") : `${name}.zip`;
    return name.slice(-120) || "pack.zip";
  }

  /** Packs added before the fix (or by hand) with the pack in a folder: fixed in place, once, while the game is closed. */
  async function fixSaved(dir, name, handle) {
    const { inspect, prepare } = await packzip();
    const file = await handle.getFile();
    const info = await inspect(file);
    if (info.problem) return problems.set(name, info.problem);
    problems.delete(name);
    if (info.ok || running()) return;
    const r = await prepare(file);
    if (!r.file) return;
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(r.file);
    await w.close();
    say(`Fixed ${name.replace(/\.zip$/i, "")}: the pack was inside a folder in its zip, so the game didn't list it. It shows in Options > Resource Packs now.`);
  }

  async function refresh() {
    let rows = [];
    try {
      const dir = await packsDir(false);
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === "file" && /\.zip$/i.test(name)) {
          await fixSaved(dir, name, handle).catch(() => {});
          rows.push({ name, size: (await handle.getFile()).size });
        } else if (handle.kind === "directory") rows.push({ name, size: null });
      }
    } catch {}
    rows.sort((a, b) => a.name.localeCompare(b.name));
    list.replaceChildren(...rows.map((pack) => {
      const row = document.createElement("li");
      const label = document.createElement("strong");
      label.textContent = pack.name.replace(/\.zip$/i, "");
      const detail = document.createElement("span");
      detail.textContent = pack.size === null ? "folder" : megabytes(pack.size);
      const problem = problems.get(pack.name);
      if (problem) {
        detail.textContent = "not a resource pack";
        detail.title = `This file ${problem}.`;
        detail.style.color = "var(--bad)";
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "pack-remove";
      remove.textContent = "REMOVE";
      remove.addEventListener("click", () => removePack(pack.name));
      row.append(label, detail, remove);
      return row;
    }));
  }

  async function addPacks(files) {
    const zips = Array.from(files || []).filter((f) => f && f.size > 0);
    if (!zips.length) return;
    const wrong = zips.filter((f) => !/\.zip$/i.test(f.name));
    if (wrong.length === zips.length) return say("Resource packs are .zip files. Pick the pack's .zip.", true);
    const sized = zips.filter((f) => /\.zip$/i.test(f.name) && f.size <= MAX_BYTES);
    if (!sized.length) return say("That pack is too big (over 1 GB).", true);
    const { prepare } = await packzip();
    const good = [];
    const refused = [];
    for (const file of sized) {
      say(`Checking ${file.name}…`);
      const r = await prepare(file);
      if (r.problem) refused.push(`${file.name} ${r.problem}`);
      else good.push(r.file);
    }
    if (!good.length) return say(`Not added: ${refused.join(". ")}.`, true);
    const also = refused.length ? ` Not added: ${refused.join(". ")}.` : "";
    if (running()) {
      const add = frameWindow()?.HorizonAddPacks;
      if (typeof add !== "function" || !add(good)) return say("The game is still starting: try again in a moment.", true);
      say(`Added ${good.length === 1 ? good[0].name : `${good.length} packs`}: pick ${good.length === 1 ? "it" : "them"} in Options > Resource Packs.${also}`, !!also);
      setTimeout(() => refresh().catch(() => {}), 2500);
      return;
    }
    const dir = await packsDir(true);
    let done = 0;
    for (const file of good) {
      say(`Adding ${file.name}…`);
      const w = await (await dir.getFileHandle(packName(file), { create: true })).createWritable();
      try {
        await w.write(file);
        await w.close();
        done++;
      } catch (e) {
        await w.abort().catch(() => {});
        throw e;
      }
    }
    say(`Added ${done === 1 ? good[0].name : `${done} packs`}. In the game, turn ${done === 1 ? "it" : "them"} on in Options > Resource Packs.${also}`, !!also);
    await refresh();
  }

  async function removePack(name) {
    if (running()) return say("Quit the game first, then remove packs. (Or just turn it off in Options > Resource Packs.)", true);
    if (!confirm(`Remove ${name.replace(/\.zip$/i, "")} from this browser?`)) return;
    try {
      await (await packsDir(false)).removeEntry(name, { recursive: true });
      say(`Removed ${name.replace(/\.zip$/i, "")}.`);
    } catch (e) {
      say(`Couldn't remove it (${e?.message || e}).`, true);
    }
    await refresh();
  }

  const run = (files) => addPacks(files).catch((e) => {
    const full = e?.name === "QuotaExceededError";
    say(full ? "This browser is out of storage space for that pack." : `Couldn't add it (${e?.message || e}).`, true);
  });

  toggle.addEventListener("click", () => {
    const open = body.hidden;
    body.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) refresh().catch(() => {});
  });
  $("hz-pack-pick")?.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const files = Array.from(input.files || []);
    input.value = "";
    run(files);
  });
  drop?.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    drop.classList.add("pack-drop-active");
  });
  drop?.addEventListener("dragleave", () => drop.classList.remove("pack-drop-active"));
  drop?.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("pack-drop-active");
    run(e.dataTransfer?.files);
  });
  // Packs saved before the zip fix get fixed before the next game, without opening the list.
  refresh().catch(() => {});
})();
