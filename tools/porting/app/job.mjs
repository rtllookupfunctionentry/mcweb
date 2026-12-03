import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { main } from "../port.mjs";
import { detect } from "../lib/detect.mjs";
import { addNote, release } from "../lib/release.mjs";
import { templateFor } from "../lib/scaffold.mjs";
import { makeHandoff } from "./handoff.mjs";
import { removePort } from "./remove.mjs";
import { ROOT, DOWNLOADS, HOME_BASE, exists, fail, readNotes, readConfig, configPath, gameFileBuild, installedSteamGames, isId, steamAppId } from "../lib/util.mjs";

const execute = promisify(execFile);
const { action, input } = workerData;
const { id } = input;
const notes = () => readNotes().games;
const drive = process.env.MCWEB_DRIVE || "G:\\My Drive\\Downloads";
const detectLocal = target => {
  if (typeof target === "string" && /\.exe$/i.test(target) && exists(target) && fs.statSync(target).isFile()) {
    return detect(path.dirname(path.resolve(target)));
  }
  return detect(target);
};
const artwork = {
  hero: ["art", "-hero.webp", "1600:517"], capsule: ["art", "-capsule.webp", "600:900"],
  logo: ["logos", ".png", "640:-2"], logoWeb: ["logos", ".webp", "640:-2"],
  icon: ["logos", "-icon.png", "256:256"], iconWeb: ["logos", "-icon.webp", "256:256"],
};

async function stage() {
  const { stageSite } = await import(pathToFileURL(path.join(ROOT, "tools/stage-site.mjs")).href);
  const dist = path.join(ROOT, "dist");
  fs.mkdirSync(dist, { recursive: true });
  const out = path.join(fs.mkdtempSync(path.join(dist, "porter-")), "site");
  console.log("Building the website locally.");
  const files = stageSite(out, ROOT);
  return { site: out, count: files.length };
}

async function buildAndStage(id, resume) {
  await main(["build"], { _: [id], from: resume ? "build" : "tools" });
  const cfg = readConfig(id);
  const gameFile = path.join(DOWNLOADS, `${cfg.file}_${gameFileBuild(id)}.${cfg.ext}`);
  if (!exists(gameFile)) fail("The builder did not produce the expected game file. Open Details.");
  return { gameFile, ...await stage() };
}

async function run() {
  if (action === "games") {
    const history = notes();
    const configs = fs.readdirSync(path.join(ROOT, "tools")).filter(key => isId(key) && exists(configPath(key)));
    return [...new Set([...configs, ...Object.keys(history)])].filter(isId).map(key => {
      const cfg = configs.includes(key) ? readConfig(key) : {};
      const page = path.join(ROOT, "web/games", key, "index.html");
      const title = exists(page) ? fs.readFileSync(page, "utf8").match(/<title>([^<]+)<\/title>/i)?.[1]?.split(/\s+[—–|]\s+/)[0] : null;
      return { id: key, name: cfg.name || title || key, custom: !!cfg.id,
        unity: cfg.route === "unity", hosted: !!cfg.hosted, migration: !!cfg.migration,
        catalogDone: !!cfg.catalogDone, history: history[key] || [] };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }
  if (action === "steam") return installedSteamGames();
  if (action === "stage") return stage();
  if (action === "detect") {
    const det = detectLocal(input.folder);
    const name = steamAppId(det.dir)?.name || path.basename(det.dir);
    return { ...det, canMake: !!templateFor(det) && ["auto", "semi", "manual"].includes(det.verdict),
      name, handoff: makeHandoff(det, { root: ROOT, home: HOME_BASE, downloads: DOWNLOADS, name }) };
  }
  if (!isId(id || "")) fail("Use 2 to 24 lowercase letters or numbers. Start with a letter.");
  if (action === "remove") {
    if (input.confirmed !== true) fail("Confirm removal first.");
    return removePort(id);
  }
  if (action === "new" || action === "add-app") {
    const app = action === "add-app";
    const det = detectLocal(input.folder);
    if (!templateFor(det) || !["auto", "semi", "manual"].includes(det.verdict)) fail("This installation needs a manual port. Open the porting guide.");
    if (!/[A-Za-z0-9]/.test(input.name || "") || /[\r\n]/.test(input.name)) fail("Enter a name with at least one letter or number.");
    if (input.driveFolder && (path.isAbsolute(input.driveFolder) || /[:<>|?*"]/.test(input.driveFolder)
      || input.driveFolder.split(/[\\/]/).some(part => !part.trim() || /^\.+\s*$/.test(part)))) fail("Enter a folder name inside your Drive folder.");
    const file = path.join(ROOT, "web/launcher/apps.js");
    const prefix = "globalThis.LauncherExternalApps = ";
    let apps;
    if (app || (exists(configPath(id)) && exists(file))) {
      const text = fs.readFileSync(file, "utf8").trim();
      if (!text.startsWith(prefix) || !text.endsWith(";")) fail("The Launcher app list could not be read.");
      apps = JSON.parse(text.slice(prefix.length, -1));
      if (app && (["home", "library", "storage", "streaming", "downloads", "backups"].includes(id) || apps.some(entry => entry.id === id && !entry.port))) fail("That app ID is already in use.");
    }
    if (exists(configPath(id))) {
      const saved = readConfig(id);
      const sameFolder = typeof saved.game === "string" && path.resolve(saved.game).toLowerCase() === path.resolve(det.dir).toLowerCase();
      const isApp = apps?.some(entry => entry.id === id && entry.port);
      if (sameFolder && saved.name === input.name.trim() && saved.route === det.route
        && !!isApp === app && exists(path.join(ROOT, "web/games", id, "index.html"))) {
        console.log("Reusing the saved Launcher page and project settings.");
        return { left: [], results: [] };
      }
      fail("That short name belongs to a saved project. Open it from Your games to retry its build, or choose another short name.");
    }
    const created = await main(["new"], { _: [/\.exe$/i.test(input.folder) && fs.statSync(input.folder).isFile() ? det.dir : input.folder], id, name: input.name.trim(), developer: input.developer,
      tagline: input.tagline, about: input.about, color: input.color, hosted: input.hosted === true,
      "drive-folder": input.driveFolder });
    if (app) {
      apps.push({ id, label: input.name.trim(), port: true });
      fs.writeFileSync(file + ".tmp", prefix + JSON.stringify(apps, null, 2) + ";\n");
      fs.renameSync(file + ".tmp", file);
    }
    return created;
  }
  if (action === "note") {
    if (typeof input.title !== "string" || !input.title.trim() || !Array.isArray(input.changes)
      || !input.changes.length || input.changes.some(change => typeof change !== "string" || !change.trim())) {
      fail("Enter a title and at least one change.");
    }
    return addNote({ id, name: input.name || id, ...existingConfig() }, input);
  }
  if (action === "build") return buildAndStage(id, input.resume === true);
  if (action === "art") {
    readConfig(id);
    const item = artwork[input.slot];
    if (!item || !Object.hasOwn(artwork, input.slot)) fail("Choose an image to replace.");
    const target = path.join(ROOT, "web", "launcher", item[0], id + item[1]);
    const temporary = target + ".new" + path.extname(target);
    try {
      await execute("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", "-i", input.file, "-frames:v", "1",
        "-vf", "scale=" + item[2], temporary]);
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
    return;
  }
  if (action === "release") {
    const cfg = { id, name: id, file: id, ext: "game", ...existingConfig() };
    const flags = Object.fromEntries(["drive", "catalog", "notes", "host", "deploy"].map(key => [key, input[key] === true]));
    if (!input.confirmed || !Object.values(flags).some(Boolean)) fail("Choose and confirm the release steps.");
    if (flags.host && cfg.hosted !== true) fail("Site storage needs written permission from the game's makers.");
    if (flags.catalog && (!/^friends\/migrate-\d+\.sql$/.test(cfg.migration || "") || cfg.catalogDone)) fail("This game has no pending library entry.");
    if ((flags.drive || flags.host) && !exists(configPath(id))) fail("This game has no file settings. Use its own release tool.");
    if (flags.notes && notes()[id]?.[0]?.newGameFile && !flags.drive) {
      const current = `${cfg.file}_${gameFileBuild(id)}.${cfg.ext}`;
      if (!exists(path.join(drive, cfg.driveFolder || "", current))) fail("Copy this build to Google Drive before sending its patch notes.");
    }
    if (flags.drive) flags.file = path.join(DOWNLOADS, `${cfg.file}_${gameFileBuild(id)}.${cfg.ext}`);
    // Run each confirmed step using the same release code. Save the completed
    // library step even if a later operation fails.
    for (const key of ["drive", "catalog", "notes", "host", "deploy"]) {
      if (!flags[key]) continue;
      await release(cfg, { [key]: true, file: flags.file, force: flags.drive && key === "notes", stream: true });
      if (key === "catalog") {
        const file = configPath(id);
        cfg.catalogDone = true;
        fs.writeFileSync(file + ".tmp", JSON.stringify(cfg, null, "\t") + "\n");
        fs.renameSync(file + ".tmp", file);
      }
    }
    return;
  }
  fail("Choose an action from the app.");
}

function existingConfig() {
  if (exists(configPath(id))) return readConfig(id);
  if (!Object.hasOwn(notes(), id)) fail("Choose a game from the list.");
  return {};
}

run().then(value => parentPort.postMessage({ value }), error => {
  console.error(error.message);
  parentPort.postMessage({ error: error.name === "Error" && !error.code ? error.message : "This step could not finish. Open Details for the reason." });
});
