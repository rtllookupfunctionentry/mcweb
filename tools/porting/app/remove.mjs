import fs from "node:fs";
import path from "node:path";
import { ROOT, configPath, exists, fail, isId, readConfig, readNotes, writeNotes } from "../lib/util.mjs";

export function removePort(id) {
  if (!isId(id) || !exists(configPath(id))) fail("Only projects created with Porter can be removed here.");
  const cfg = readConfig(id);
  const notes = readNotes();
  const edits = new Map();
  const update = (relative, fn) => {
    const file = path.join(ROOT, relative);
    if (!exists(file)) return;
    const text = fs.readFileSync(file, "utf8");
    const result = fn(text);
    if (result !== text) edits.set(relative, result);
  };
  const line = new RegExp(`^[ \\t]*(?:${id}|"${id}"):[^\\r\\n]*\\r?\\n`, "gm");
  const property = new RegExp(`[ \\t]+${id}: "(?:[^"\\\\]|\\\\.)*",`, "g");
  for (const file of ["web/launcher/launcher.js", "web/launcher/loading.js", "web/launcher/builds.js", "web/social/core.js", "tools/host-files.mjs"]) {
    update(file, text => text.replace(line, "").replace(property, "").replaceAll(` "${id}",`, ""));
  }
  update("web/social/ui.js", text => text.replace(/const ICON_ART = new Set\(\[[^\r\n]+/g, value => value.replaceAll(` "${id}",`, "")));
  update("web/games/space.js", text => text.replace(new RegExp(`[ \\t]+\\["${id}", "(?:[^"\\\\]|\\\\.)*"\\],`, "g"), ""));
  update("web/site.css", text => text.replaceAll(`.${id}-locked, `, ""));
  update("tools/stage-site.mjs", text => text
    .replace(new RegExp(`^[ \\t]*\\["web/(?:games/${id}/(?:play/)?index\\.html|launcher/logos/${id}(?:-icon)?\\.(?:png|webp))",[^\\r\\n]*\\r?\\n`, "gm"), "")
    .replaceAll(` "games/${id}/play",`, "").replaceAll(` "games/${id}",`, ""));
  update("web/launcher/apps.js", text => {
    const prefix = "globalThis.LauncherExternalApps = ";
    const apps = JSON.parse(text.trim().slice(prefix.length, -1));
    const remaining = apps.filter(app => app.id !== id);
    return remaining.length === apps.length ? text : prefix + JSON.stringify(remaining, null, 2) + ";\n";
  });

  const items = [`web/games/${id}`, `tools/${id}`,
    ...["-hero.webp", "-capsule.webp"].map(s => `web/launcher/art/${id}${s}`),
    ...[".png", ".webp", "-icon.png", "-icon.webp"].map(s => `web/launcher/logos/${id}${s}`)];
  if (/^friends\/migrate-\d+\.sql$/.test(cfg.migration || "") && exists(path.join(ROOT, cfg.migration))) {
    const sql = fs.readFileSync(path.join(ROOT, cfg.migration), "utf8");
    if (sql.includes("(made by tools/porting).") && sql.includes(`VALUES ('${id}',`)
      && (sql.match(/;\s*$/gm) || []).length === 1) items.push(cfg.migration);
  }
  const backupRoot = path.join(ROOT, "mcweb-backups");
  fs.mkdirSync(backupRoot, { recursive: true });
  const backup = fs.mkdtempSync(path.join(backupRoot, `removed-${id}-`));
  const saved = [...edits.keys(), "patch-notes.json"];
  for (const relative of saved) {
    const dest = path.join(backup, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(ROOT, relative), dest);
  }
  const moved = [];
  try {
    for (const relative of items) {
      const src = path.join(ROOT, relative), dest = path.join(backup, relative);
      if (!exists(src)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(src, dest);
      moved.push(relative);
    }
    for (const [relative, result] of edits) fs.writeFileSync(path.join(ROOT, relative), result);
    delete notes.games[id];
    writeNotes(notes);
  } catch (error) {
    for (const relative of moved.reverse()) fs.renameSync(path.join(backup, relative), path.join(ROOT, relative));
    for (const relative of saved) fs.copyFileSync(path.join(backup, relative), path.join(ROOT, relative));
    throw error;
  }
  return { backup };
}
