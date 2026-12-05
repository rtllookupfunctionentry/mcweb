#!/usr/bin/env node
// One command to put the whole site live: stage the site and the Roblox lobby, deploy the lobby
// (Pages project "brickhall"), then deploy the site to all seven of its Pages projects.
//
//   node tools/ship.mjs
//
// Run it from anywhere; it works from the mcweb folder. Needs `npx wrangler login` once (docs/TEAM_SETUP.md).
import { execSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const run = (cmd, cwd = root) => execSync(cmd, { stdio: "inherit", cwd });
run("node tools/stage-site.mjs");
run("node tools/stage-roblox-lobby.mjs");
console.log("\n== Deploying the lobby (brickhall)");
run("npx wrangler pages deploy --project-name brickhall --branch main --commit-dirty=true", resolve(root, "roblox-lobby"));
console.log("\n== Deploying the site");
run("node tools/deploy-site.mjs --no-stage");
console.log("\nSHIP DONE");
