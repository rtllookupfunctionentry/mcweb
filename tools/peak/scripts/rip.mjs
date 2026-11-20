// Runs AssetRipper 2.0.0 (GUI build, headless, over its local web API) on a
// folder and exports a Unity project, with a memory watchdog.
//
//   node scripts/rip.mjs <AssetRipper exe> <input folder> <out dir> [--shaders yaml|decompile] [--log FILE]
//
// "--shaders yaml" keeps the game's compiled shader programs (for
// shader-dump.mjs); the default "decompile" writes the dummy shaders that
// webpatch's shader step replaces.
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const EXPORT_SETTINGS = {
	BundledAssetsExportMode: "DirectExport", ScriptContentLevel: "Level2", AudioExportFormat: "Default", ImageExportFormat: "Png",
	LightmapTextureExportFormat: "Yaml", SpriteExportMode: "Yaml", ShaderExportMode: "Decompile", TextExportMode: "Parse",
	ScriptLanguageVersion: "AutoSafe", ScriptExportMode: "Hybrid", PreferOriginalTextureExtension: "on",
	DefaultVersion: "0.0.0a0", TargetVersion: "0.0.0a0",
};

function post(port, route, form) {
	const body = new URLSearchParams(form).toString();
	return new Promise((resolve, reject) => {
		const req = http.request({ host: "127.0.0.1", port, path: route, method: "POST", timeout: 0,
			headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } }, (res) => {
			res.resume();
			res.on("end", () => (res.statusCode < 400 ? resolve() : reject(new Error(`AssetRipper ${route}: HTTP ${res.statusCode}`))));
		});
		req.on("error", reject);
		req.end(body);
	});
}

// Free commit memory (what running out of crashes programs; low free RAM
// alone only means paging), in bytes. Windows only; elsewhere free RAM.
export function commitFree() {
	if (process.platform !== "win32") return os.freemem();
	try { return Number(execSync("powershell -NoProfile -c \"(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory\"", { encoding: "utf8" }).trim()) * 1024; } catch { return Infinity; }
}

// AssetRipper holds everything it reads in memory; stop it before Windows
// runs out (minFree bytes of commit left).
export async function rip(exe, input, out, { settings = {}, log, minFree = 1.5 * 2 ** 30, say = console.log } = {}) {
	fs.rmSync(out, { recursive: true, force: true });
	const port = 18000 + Math.floor(Math.random() * 2000);
	const argv = ["--headless", "--port", String(port)];
	if (log) argv.push("--log", "--log-path", log);
	const child = spawn(exe, argv, { stdio: "ignore", windowsHide: true });
	let stopped = null;
	const watchdog = setInterval(() => {
		const free = commitFree();
		if (free > minFree) return;
		stopped = `only ${(free / 2 ** 20).toFixed(0)} MB of memory left`;
		say(`AssetRipper stopped: ${stopped}`);
		child.kill();
	}, 10000);
	try {
		for (let i = 0; ; i++) {
			try { await post(port, "/Settings/Update", { ...EXPORT_SETTINGS, ...settings }); break; } catch (e) {
				if (stopped || i > 120) throw new Error(stopped || `AssetRipper didn't start: ${e.message}`);
				await new Promise((r) => setTimeout(r, 500));
			}
		}
		await post(port, "/LoadFolder", { path: input });
		await post(port, "/Export/UnityProject", { path: out });
	} catch (e) {
		throw new Error(stopped ? `AssetRipper stopped: ${stopped}` : e.message);
	} finally {
		clearInterval(watchdog);
		child.kill();
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [exe, input, out] = process.argv.slice(2);
	const opt = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
	const shaders = opt("--shaders") === "yaml" ? "Yaml" : "Decompile";
	const t0 = Date.now();
	await rip(exe, path.resolve(input), path.resolve(out), { settings: { ShaderExportMode: shaders }, log: opt("--log") });
	console.log(`rip: done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}
