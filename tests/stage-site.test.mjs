import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cacheFiles, siteFiles, versionRefs } from "../tools/stage-site.mjs";

// The official game logos and app icons are the one exception (the user's choice, 2026-10-22).
const LOGOS = ["launcher/logos/minecraft.png", "launcher/logos/minecraft-icon.png", "launcher/logos/gardendless.png", "launcher/logos/gardendless-icon.png",
  "launcher/logos/terraria.png", "launcher/logos/terraria-icon.png", "launcher/logos/gettingoverit.png", "launcher/logos/gettingoverit-icon.png",
  
  "launcher/logos/amongus.png", "launcher/logos/amongus-icon.png", "launcher/logos/btd6.png", "launcher/logos/btd6-icon.png", "launcher/logos/stickfight-icon.png"];

// Wasm that is a page's own code rather than a game: Scramjet's URL rewriter (the Roblox
// page's proxy) and the Angry Birds page's emulator. The games themselves never ship.
const PAGE_WASM = ["games/roblox/vendor/scramjet.wasm", "games/angrybirds/emu/abemu.wasm"];

test("the public site is only the page shell: no images (but the game logos), Wasm, audio, or game files", () => {
  const published = siteFiles().map((file) => file.to);
  assert.ok(published.includes("index.html") && published.includes("dev/game-file.js"));
  assert.ok(published.includes("LICENSE.txt") && published.includes("NOTICE.md"));
  for (const logo of LOGOS) assert.ok(published.includes(logo), logo);
  for (const path of published.filter((p) => !LOGOS.includes(p) && !PAGE_WASM.includes(p))) {
    assert.doesNotMatch(path, /\.(png|jpe?g|wasm|ogg|zip|jar|mcweb|json)$/i, path);
    assert.doesNotMatch(path, /^(assets|graal|mcweb-audio)\//, path);
  }
});

test("every Tutorial screenshot, library picture and logo copy the launcher shows is published, and they are the only .webp files", () => {
  const published = siteFiles().map((file) => file.to);
  const source = readFileSync(new URL("../web/launcher/launcher.js", import.meta.url), "utf8");
  const shots = [...source.match(/const SHOTS = \{([^}]*)\}/)[1].matchAll(/"?([a-z0-9-]+)"?:\s*\[/g)].map((m) => `launcher/tutorial/${m[1]}.webp`);
  assert.ok(shots.length >= 5, "the SHOTS list was found");
  for (const shot of shots) assert.ok(published.includes(shot), shot);
  const pics = [...source.match(/const ART_PICS = new Set\(\[([^\]]*)\]/)[1].matchAll(/"([a-z0-9]+)"/g)].flatMap((m) => [`launcher/art/${m[1]}-hero.webp`, `launcher/art/${m[1]}-capsule.webp`]);
  assert.ok(pics.length >= 2, "the ART_PICS list was found");
  for (const pic of pics) assert.ok(published.includes(pic), pic);
  // (each logo is also published as a lossless WebP, which the pages use)
  const logoCopies = LOGOS.map((logo) => logo.replace(/\.png$/, ".webp"));
  assert.deepEqual(published.filter((p) => p.endsWith(".webp")).sort(), [...shots, ...pics, ...logoCopies].sort());
});

test("pages load their scripts and styles from versioned copies that can be cached for a year", () => {
  const { files, build } = cacheFiles(siteFiles());
  assert.match(build, /^[0-9a-f]{12}$/);
  const byPath = new Map(files.map((f) => [f.to, f]));
  const launcher = byPath.get("index.html").text;
  assert.ok(launcher.includes(`<script src="/_v/${build}/social/core.js"></script>`));
  assert.ok(launcher.includes(`<link rel="stylesheet" href="/_v/${build}/launcher/launcher.css">`));
  assert.ok(launcher.includes('href="/mcweb-icon.svg"'), "only scripts and styles move");
  // Fonts are self-hosted and keep their own path (stage-site gives .woff2 a long cache).
  assert.ok(launcher.includes('href="/fonts/inter-latin-wght-normal.woff2"'));
  for (const page of files.filter((f) => f.to.endsWith(".html"))) {
    for (const [, ref] of page.text.matchAll(/(?:src|href)="\/_v\/[0-9a-f]+\/([^"]+)"/g)) {
      assert.ok(byPath.has(`_v/${build}/${ref}`), `${page.to} -> ${ref}`);
    }
  }
  // Module scripts stay put: Terraria's imports its game runtime from next to itself.
  assert.ok(byPath.get("games/terraria/play/index.html").text.includes('<script type="module" src="./main.js">'));
  assert.match(byPath.get("_headers").text, /^\/_v\/\*\n  Cache-Control: public, max-age=31536000, immutable$/m);
  const routes = JSON.parse(byPath.get("_routes.json").text);
  assert.deepEqual(routes.include, ["/api/*", "/games/*", "/mcweb/*"]);
  assert.ok(routes.exclude.includes("/games/terraria/terraria.js") && routes.exclude.includes("/games/terraria/play/main.js"));
  assert.ok(!routes.exclude.some((p) => p.endsWith(".html") || !p.startsWith("/games/")), "pages stay behind the sign-in check");
  // A wildcard only covers a folder of scripts: no page under it.
  for (const rule of routes.exclude.filter((p) => p.endsWith("/*"))) {
    const folder = rule.slice(1, -1);
    assert.ok(!files.some((f) => f.to.startsWith(folder) && f.to.endsWith(".html")), rule);
    assert.ok(files.some((f) => f.to.startsWith(folder) && f.to.endsWith(".js")), rule);
  }
  assert.ok(routes.exclude.includes("/games/amongus/play/minigames/*") && routes.exclude.includes("/games/amongus/play/main.js"));
  assert.ok(routes.include.length + routes.exclude.length <= 100);
});

test("versionRefs resolves relative paths and leaves other tags alone", () => {
  const published = new Set(["games/x/a.js", "games/x/s.css"]);
  const html = '<script src="a.js"></script><script src="./a.js?v=1"></script><link rel="stylesheet" href="../x/s.css"><link rel="preload" href="a.js"><script type="module" src="a.js"></script>';
  assert.equal(versionRefs(html, "games/x/index.html", published, "b"),
    '<script src="/_v/b/games/x/a.js"></script><script src="./a.js?v=1"></script><link rel="stylesheet" href="/_v/b/games/x/s.css"><link rel="preload" href="a.js"><script type="module" src="a.js"></script>');
});
