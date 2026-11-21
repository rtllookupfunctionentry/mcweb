// Builds a Bloons TD 6 game file (.btd6game) for the MC-Web page from the
// player's own copy of the game (Steam, Windows). The page runs MC-Web's own
// rebuild of the game; the file holds what it reads from the player's copy:
// the game's numbers, rounds, maps and art. Nothing of the game is
// downloaded, uploaded or kept anywhere but this PC. The game file is a
// private copy for the person who built it: never publish or host it.
//
//   node tools/btd6/build.mjs [--game DIR] [--out FILE] [--home DIR] [--pack DIR] [--from STEP] [--to STEP]
//
// --game   the game folder (default: found from Steam)
// --out    where the game file goes (default: Downloads\BTD6_<build>.btd6game)
// --home   the private build folder (default: %USERPROFILE%\.mcweb\btd6)
// --pack   the pack folder (default: <home>\pack)
// --from   start at a step: pack, file
// --to     stop after a step
//
// Steps:
//   pack   build-pack.mjs reads the game into the pack: what the page needs
//   file   the game file
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planGameFile, writeGameFile } from "./scripts/game-file.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STEPS = ["pack", "file"];
// The newest build in patch-notes.json that needs a new game file: bump it
// with every build that changes the game file.
const GAME_FILE_BUILD = 10;
const STEAM_APP = 960090;

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "btd6"));
const FROM = value("--from") || "pack";
const TO = value("--to") || "file";
if (!STEPS.includes(FROM)) fail(`--from must be one of: ${STEPS.join(", ")}`);
if (!STEPS.includes(TO)) fail(`--to must be one of: ${STEPS.join(", ")}`);

const say = (text) => console.log(`btd6: ${text}`);
function fail(text) {
	console.error(`btd6: ${text}`);
	process.exit(1);
}
const exists = (p) => fs.existsSync(p);
const PACK = path.resolve(value("--pack") || path.join(HOME, "pack"));

function run(program, argv, log) {
	return new Promise((resolve, reject) => {
		const out = fs.openSync(log, "a");
		const child = spawn(program, argv, { cwd: HOME, stdio: ["ignore", out, out], windowsHide: true });
		child.on("error", (e) => { fs.closeSync(out); reject(e); });
		child.on("exit", (code) => {
			fs.closeSync(out);
			if (code === 0) resolve();
			else reject(new Error(`${path.basename(program)} failed (exit ${code}); see ${log}`));
		});
	});
}

function steamLibraries() {
	const roots = [];
	for (const base of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, "C:\\Program Files (x86)", "C:\\Program Files"]) {
		if (!base) continue;
		const steam = path.join(base, "Steam");
		if (!exists(steam) || roots.includes(steam)) continue;
		roots.push(steam);
		const vdf = path.join(steam, "steamapps", "libraryfolders.vdf");
		if (exists(vdf)) {
			for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) {
				const lib = m[1].replace(/\\\\/g, "\\");
				if (!roots.includes(lib)) roots.push(lib);
			}
		}
	}
	return roots;
}
function findGame() {
	const given = value("--game");
	const candidates = given ? [given] : steamLibraries().map((lib) => path.join(lib, "steamapps", "common", "BloonsTD6"));
	for (const dir of candidates) {
		if (exists(path.join(dir, "BloonsTD6.exe")) && exists(path.join(dir, "BloonsTD6_Data"))) return path.resolve(dir);
	}
	fail(given ? `no "BloonsTD6.exe" and "BloonsTD6_Data" in ${given}` : "couldn't find Bloons TD 6 in your Steam libraries. Install it from Steam, or pass --game \"<game folder>\".");
}
// Steam's build number for the copy, as its version ("" when not from Steam).
function gameVersion(game) {
	const manifest = path.join(game, "..", "..", `appmanifest_${STEAM_APP}.acf`);
	const id = exists(manifest) ? fs.readFileSync(manifest, "utf8").match(/"buildid"\s+"(\d+)"/)?.[1] : null;
	return id ? `Steam build ${id}` : "";
}

async function pack(game) {
	const log = path.join(HOME, "pack.log");
	fs.writeFileSync(log, "");
	say("pack: reading the game (a few minutes)…");
	// every tower, hero and map: a lot to hold at once
	await run(process.execPath, ["--max-old-space-size=12000", path.join(HERE, "build-pack.mjs"), "--game", game, "--out", PACK], log);
}

async function file(game) {
	if (!exists(path.join(PACK, "index.json"))) fail("there's no pack yet: run the pack step first");
	const plan = planGameFile({ pack: PACK, version: gameVersion(game), buildInfo: { number: GAME_FILE_BUILD } });
	const out = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `BTD6_${GAME_FILE_BUILD}.btd6game`));
	say(`file: writing ${out}`);
	await writeGameFile(plan, fs.createWriteStream(out));
	say(`done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB). Load it on the Bloons TD 6 page. Keep it private.`);
}

const step = (name) => STEPS.indexOf(name) >= STEPS.indexOf(FROM) && STEPS.indexOf(name) <= STEPS.indexOf(TO);
fs.mkdirSync(HOME, { recursive: true });
try {
	const game = findGame();
	if (step("pack")) await pack(game);
	if (step("file")) await file(game);
} catch (error) {
	fail(error?.message || String(error));
}
