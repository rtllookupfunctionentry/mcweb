import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const out = path.join(root, "dist", "MCWeb Game Porter.exe");
const require = createRequire(import.meta.url);
const { build } = require(process.env.MCWEB_ESBUILD || "esbuild");
fs.mkdirSync(path.dirname(out), { recursive: true });
const work = fs.mkdtempSync(path.join(root, "dist", "porter-build-"));
try {
  const ui = Object.fromEntries(["index.html", "app.css", "app.js"].map(name =>
    [name, fs.readFileSync(path.join(here, "ui", name), "utf8")]));
  ui.icon = fs.readFileSync(path.join(here, "icon.ico")).toString("base64");
  const picker = path.join(work, "ExplorerPicker.exe");
  const compiler = path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  execFileSync(compiler, ["/nologo", "/target:winexe", "/reference:System.Windows.Forms.dll",
    "/out:" + picker, path.join(here, "ExplorerPicker.cs")], { stdio: "inherit" });
  for (const mode of ["folder", "exe", "image"]) execFileSync(picker, [mode, "-", "--check"]);
  ui.picker = fs.readFileSync(picker).toString("base64");
  const shim = path.join(work, "main.cjs");
  const candidate = path.join(work, path.basename(out));
  await build({
    entryPoints: [path.join(here, "server.mjs")], bundle: true, platform: "node",
    format: "cjs", target: "node22", define: { PORTER_UI: JSON.stringify(ui) }, outfile: shim,
  });
  execFileSync(process.execPath, [path.join(root, "tools/build-sea-exe.mjs"), "--node-dir",
    path.dirname(process.execPath), "--shim", shim, "--out", candidate,
    ...(process.env.MCWEB_POSTJECT ? ["--postject", process.env.MCWEB_POSTJECT] : [])], { stdio: "inherit" });
  try {
    fs.renameSync(candidate, out);
    console.log(`Built ${out}`);
  } catch (error) {
    if (!["EACCES", "EBUSY", "EPERM"].includes(error.code)) throw error;
    const alternate = path.join(path.dirname(out), "MCWeb-Game-Porter-Updated.exe");
    fs.renameSync(candidate, alternate);
    console.log(`The current app is open. Built ${alternate}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
