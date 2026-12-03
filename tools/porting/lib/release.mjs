// After a build: patch note, Google Drive copy, the live database, hosting, deploy.
// Every step that changes something live runs only when its flag is given.
import { execSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DOWNLOADS, ROOT, exists, fail, readNotes, say, warn, writeNotes } from "./util.mjs";

const DRIVE = process.env.MCWEB_DRIVE || "G:\\My Drive\\Downloads";

export function addNote(cfg, { title, changes, newFile }) {
	if (!title || !changes.length) fail('a patch note needs --title "..." and at least one --change "..."');
	const notes = readNotes();
	const list = (notes.games[cfg.id] ||= []);
	const build = list.length ? Math.max(...list.map((n) => n.build)) + 1 : 1;
	const nf = newFile === undefined || newFile === true || newFile === "true" ? true : newFile === "false" ? false : newFile;
	if (![true, false, "optional", "recommended"].includes(nf)) fail("--new-file must be true, false, optional or recommended");
	list.unshift({ build, date: new Date().toLocaleDateString("en-CA"), title, newGameFile: nf, changes });
	writeNotes(notes);
	say(`patch note: ${cfg.name} build ${build} "${title}" (newGameFile ${JSON.stringify(nf)}) added to patch-notes.json`);
	if (nf) say(`build the new game file now: node tools/${cfg.id}/build.mjs  (it is named ${cfg.file}_${build}.${cfg.ext})`);
	return build;
}

const hashFile = (p) => createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const run = (cmd, stream) => {
	say(`> ${cmd}`);
	if (!stream) return execSync(cmd, { stdio: "inherit", cwd: ROOT });
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, { shell: true, cwd: ROOT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
		for (const [input, output] of [[child.stdout, say], [child.stderr, warn]]) {
			createInterface({ input }).on("line", output);
		}
		child.on("error", reject);
		child.on("close", code => code === 0 ? resolve() : reject(new Error(`Command stopped with code ${code}.`)));
	});
};

export async function release(cfg, flags) {
	const re = new RegExp(`^${cfg.file}_(\\d+)\\.${cfg.ext}$`, "i");
	const file = flags.file ? path.resolve(flags.file) : (() => {
		const found = fs.readdirSync(DOWNLOADS).filter((n) => re.test(n)).sort((a, b) => +b.match(re)[1] - +a.match(re)[1])[0];
		return found ? path.join(DOWNLOADS, found) : null;
	})();
	const did = [];
	// 1. Google Drive: the new file in, older builds of the same game out (Drive keeps them 30 days in its trash).
	if (flags.drive) {
		if (!file || !exists(file)) fail(`no ${cfg.file}_<build>.${cfg.ext} in ${DOWNLOADS}; build it first (node tools/${cfg.id}/build.mjs)`);
		if (!exists(DRIVE)) fail(`${DRIVE} isn't there: is Google Drive for desktop running? (Or set MCWEB_DRIVE to the folder.)`);
		const target = path.join(DRIVE, cfg.driveFolder || "", path.basename(file));
		fs.mkdirSync(path.dirname(target), { recursive: true });
		say(`drive: copying ${path.basename(file)} (${(fs.statSync(file).size / 1048576).toFixed(0)} MB)`);
		fs.copyFileSync(file, target);
		if (hashFile(target) !== hashFile(file)) fail("the Drive copy doesn't match the file; copy it again");
		for (const n of fs.readdirSync(path.dirname(target))) if (re.test(n) && n !== path.basename(file)) { fs.rmSync(path.join(path.dirname(target), n)); say(`drive: removed the older ${n}`); }
		did.push("drive");
	}
	// 2. The catalog row (first release only).
	if (flags.catalog) {
		const mig = cfg.migration || fail("port.json has no migration; run: npx wrangler d1 execute mcweb-friends --remote --file friends/migrate-N.sql");
		await run(`npx wrangler d1 execute mcweb-friends --remote --file ${mig}`, flags.stream);
		did.push("catalog");
	}
	// 3. Patch notes to the live database. With a new game file, only once that file is out
	//    (players otherwise get "Update Needed" for a file they can't get yet).
	if (flags.notes) {
		const newest = readNotes().games[cfg.id]?.[0];
		if (newest?.newGameFile && !flags.drive && !flags.force) warn("this note asks for a new game file: make sure the file is on Drive first (add --drive), or pass --force");
		await run("node tools/patch-notes.mjs check", flags.stream);
		await run("node tools/patch-notes.mjs sync", flags.stream);
		did.push("notes");
	}
	// 4. Hosting on the site (only games you have a license for: port.json "hosted": true).
	if (flags.host) {
		if (!cfg.hosted) fail(`port.json says "hosted": false. Only set it to true when the game's makers have given you permission in writing to share the game file.`);
		if (file && !exists(path.join(DRIVE, cfg.driveFolder || "", path.basename(file)))) warn("host-files reads from the Drive folder: add --drive first");
		await run(`node tools/host-files.mjs --remote --only ${cfg.id}`, flags.stream);
		did.push("host");
	}
	// 5. Deploy the site (both addresses).
	if (flags.deploy) { await run("node tools/deploy-site.mjs", flags.stream); did.push("deploy"); }
	if (!did.length) say("nothing to do: add --drive, --catalog, --notes, --host and/or --deploy (see the guide, Releasing)");
	else say(`done: ${did.join(", ")}`);
}
