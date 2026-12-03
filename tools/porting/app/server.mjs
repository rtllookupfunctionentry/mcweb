import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { createInterface } from "node:readline";

const run = promisify(execFile);
const settingsFile = process.env.MCWEB_PORTER_SETTINGS || path.join(process.env.APPDATA || os.homedir(), "MCWebPorter", "settings.json");
let saved = {};
try { saved = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch {}
const isRepo = directory => typeof directory === "string" && fs.existsSync(path.join(directory, "tools/porting/app/job.mjs"))
  && fs.existsSync(path.join(directory, "patch-notes.json"));
const embedded = typeof PORTER_UI === "undefined" ? null : PORTER_UI;
let root = [process.env.MCWEB_ROOT, saved.root, path.join(path.dirname(process.execPath), "mcweb"),
  path.dirname(process.execPath), path.resolve(path.dirname(process.execPath), ".."),
  path.resolve(path.dirname(process.argv[1] || "."), "../../.."),
  path.join(os.homedir(), "Downloads/Claude/mcweb"), process.cwd()].find(isRepo) || "";
let drive = process.env.MCWEB_DRIVE || saved.drive || "G:\\My Drive\\Downloads";
const token = randomBytes(32).toString("hex");
const logs = [];
const listeners = new Set();
const actions = new Set(["games", "steam", "detect", "new", "build", "stage", "add-app", "note", "release", "art", "remove"]);
let running = false;
let origin;
let appWindow;

function line(text) {
  text = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").slice(0, 2500);
  if (/authorization|api[_ -]?token|credential|password|bearer/i.test(text)) return;
  logs.push(text);
  if (logs.length > 400) logs.shift();
  for (const res of listeners) res.write(`data: ${JSON.stringify(text)}\n\n`);
}

function work(action, input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(root, "tools/porting/app/job.mjs"), {
      workerData: { action, input }, stdout: true, stderr: true,
      env: { ...process.env, MCWEB_ROOT: root, MCWEB_DRIVE: drive, MCWEB_PORTER_JOB: "1" },
    });
    for (const pipe of [worker.stdout, worker.stderr]) createInterface({ input: pipe }).on("line", line);
    worker.on("message", result => result.error ? reject(new Error(result.error)) : resolve(result.value));
    worker.on("error", reject);
    worker.on("exit", code => reject(new Error(`The task stopped (code ${code}). Open Details for more information.`)));
  });
}

let pickerOpen = false;
async function picker({ mode }) {
  if (!["folder", "exe", "image"].includes(mode)) throw new Error("Choose a file or folder.");
  if (pickerOpen) throw new Error("The Windows picker is already open.");
  pickerOpen = true;
  let dir;
  try {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "mcweb-explorer-"));
    const exe = path.join(dir, "ExplorerPicker.exe");
    const result = path.join(dir, "selection.txt");
    if (embedded?.picker) await fs.promises.writeFile(exe, Buffer.from(embedded.picker, "base64"));
    else {
      const compiler = path.join(process.env.SystemRoot || "C:\Windows", "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
      await run(compiler, ["/nologo", "/target:winexe", "/reference:System.Windows.Forms.dll",
        "/out:" + exe, path.join(path.dirname(process.argv[1]), "ExplorerPicker.cs")], { windowsHide: true });
    }
    await run(exe, [mode, result, String(appWindow?.pid || 0)]);
    return fs.existsSync(result) ? await fs.promises.readFile(result, "utf8") : "";
  } catch (error) {
    line(error.message);
    throw new Error("Windows could not open the picker. Check Details for the error.");
  } finally {
    pickerOpen = false;
    if (dir) {
      for (const file of ["ExplorerPicker.exe", "selection.txt"]) await fs.promises.unlink(path.join(dir, file)).catch(() => {});
      await fs.promises.rmdir(dir).catch(() => {});
    }
  }
}

async function settings() {
  const has = name => run("where.exe", [name], { windowsHide: true }).then(() => true, () => false);
  const [node, npm, ffmpeg] = await Promise.all(["node.exe", "npm.cmd", "ffmpeg.exe"].map(has));
  const unity = [process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .some(folder => fs.existsSync(path.join(folder, "Unity Hub/Unity Hub.exe")) || fs.existsSync(path.join(folder, "Programs/Unity Hub/Unity Hub.exe")));
  return { root, drive, node, npm, ffmpeg, unity };
}

function launch(program, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: "ignore", detached: true });
    child.once("error", () => reject(new Error("Windows could not open that window.")));
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

function open(target) {
  return launch(path.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe"), [target]);
}

async function api(action, data) {
  if (action === "settings") {
    if (data.root !== undefined) {
      if (running) throw new Error("Wait for the current task to finish.");
      if (!isRepo(data.root)) throw new Error("Choose the MC-Web project folder.");
      if (typeof data.drive !== "string" || !path.isAbsolute(data.drive)) throw new Error("Choose your Google Drive downloads folder.");
      root = path.resolve(data.root);
      drive = path.resolve(data.drive);
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      fs.writeFileSync(settingsFile, JSON.stringify({ root, drive }, null, 2));
    }
    return settings();
  }
  if (action === "pick") return picker(data);
  if (action === "explorer") return open(os.homedir());
  if (action === "quit") {
    if (pickerOpen) throw new Error("Close the Windows picker first.");
    if (running) throw new Error("Wait for the current task to finish.");
    setTimeout(() => {
      // The dedicated profile makes this process exclusive to the app window.
      if (appWindow && appWindow.exitCode === null) appWindow.kill();
      process.exit(0);
    }, 150).unref();
    return;
  }
  if (!root) throw new Error("Choose the MC-Web project folder in Settings.");
  if (action === "login") {
    const child = spawn("cmd.exe", ["/d", "/k", "npx wrangler login"], { cwd: root, detached: true, stdio: "ignore" });
    child.on("error", error => line(error.message));
    child.unref();
    return;
  }
  if (action === "open") {
    const relative = data.file || "";
    if (!/^(docs\/PORTING-GUIDE\.md|(?:tools|web\/games)\/[a-z][a-z0-9]{1,23}(?:\/[\w.-]+)*\/?)$/.test(relative)
      || relative.split("/").some(segment => segment === ".." || segment === ".")) throw new Error("Choose a project file.");
    let target = path.join(root, relative);
    if (!fs.existsSync(target)) target = path.join(root, "web/games", path.basename(relative));
    if (!fs.existsSync(target)) throw new Error("That file could not be found.");
    return fs.statSync(target).isDirectory() ? open(target) : launch("notepad.exe", [target]);
  }
  if (!actions.has(action)) throw new Error("Choose an action from the app.");
  if (running) throw new Error("Wait for the current task to finish.");
  running = true;
  try { return await work(action, data); } finally { running = false; }
}

const server = http.createServer(async (req, res) => {
  const json = (status, value) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  try {
    if (req.headers.host !== new URL(origin).host) return json(403, { error: "Open the app from its own window." });
    const url = new URL(req.url, origin);
    const name = url.pathname.slice(1) || "index.html";
    if (name === "icon.ico" && req.method === "GET") {
      res.setHeader("Content-Type", "image/x-icon");
      return res.end(embedded?.icon ? Buffer.from(embedded.icon, "base64")
        : fs.readFileSync(path.join(path.dirname(process.argv[1]), "icon.ico")));
    }
    if (name === "font.woff2" && req.method === "GET") {
      const font = path.join(root, "web/fonts/launcher-sans-latin-wght-normal.woff2");
      if (!root || !fs.existsSync(font)) return json(404, {});
      res.setHeader("Content-Type", "font/woff2");
      return fs.createReadStream(font).on("error", () => res.destroy()).pipe(res);
    }
    if (req.method === "GET" && ["index.html", "app.css", "app.js"].includes(name)) {
      if (name === "index.html" && url.searchParams.get("t") !== token) return json(403, { error: "Open the app again." });
      res.setHeader("Content-Type", { "index.html": "text/html", "app.css": "text/css", "app.js": "text/javascript" }[name] + "; charset=utf-8");
      return res.end(embedded?.[name] ?? fs.readFileSync(path.join(path.dirname(process.argv[1]), "ui", name)));
    }
    if (name === "events" && req.method === "GET" && url.searchParams.get("t") === token) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": connected\n\n");
      for (const text of logs) res.write(`data: ${JSON.stringify(text)}\n\n`);
      listeners.add(res);
      res.on("close", () => listeners.delete(res));
      return;
    }
    if (name.startsWith("image/") && req.method === "GET" && url.searchParams.get("t") === token
      && /^image\/(art|logos)\/[a-z][a-z0-9]{1,23}(?:-hero|-capsule|-icon)?\.(png|webp)$/.test(name)) {
      const file = path.join(root, "web/launcher", name.slice(6));
      if (!root || !fs.existsSync(file)) return json(404, {});
      res.setHeader("Content-Type", "image/" + path.extname(file).slice(1));
      return fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    }
    if (!name.startsWith("api/") || req.method !== "POST" || req.headers["x-porter-token"] !== token
      || req.headers.origin !== origin) return json(403, { error: "Open the app again." });
    let raw = "";
    for await (const piece of req) {
      raw += piece;
      if (raw.length > 32768) return json(413, { error: "This form is too long." });
    }
    json(200, { value: await api(name.slice(4), JSON.parse(raw || "{}")) });
  } catch (error) { json(400, { error: error.message }); }
});

server.listen(0, "127.0.0.1", () => {
  origin = `http://127.0.0.1:${server.address().port}`;
  const url = `${origin}/?t=${token}`;
  console.log(url);
  if (process.argv.includes("--no-open")) return;
  const edge = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft/Edge/Application/msedge.exe");
  if (!fs.existsSync(edge)) return open(url).catch(error => console.error(error.message));
  const profile = path.join(path.dirname(settingsFile), "window-" + process.pid);
  appWindow = spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, "--no-first-run"], { detached: true, stdio: "ignore" });
  appWindow.on("error", () => open(url).catch(error => console.error(error.message)));
  appWindow.on("exit", () => { if (!running) process.exit(0); });
  appWindow.unref();
});
