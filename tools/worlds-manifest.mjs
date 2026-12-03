// Writes worlds/worlds.json, the list of ready-made worlds the site shows,
// from worlds/sources.json and the world .zip files themselves.
//
//   node tools/worlds-manifest.mjs
//
// worlds/sources.json: {"worlds": [{"file", "name", "seed", "famous"?, "intro"?}]}
// A famous world shows its seed and its hand-written intro. Every world gets
// a description read from its own chunks (tools/world-info.mjs): the biome at
// the spawn, the biomes around it and the structures in the generated area,
// so the text always matches what the player will find.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BLOCKS_BODY, UNSAFE_GROUND, worldInfo } from "./world-info.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DIR = join(ROOT, "worlds");

// Biomes under the surface show up where a cave opens to the sky; they are
// not what the player sees around them.
const UNDERGROUND = new Set(["lush_caves", "dripstone_caves", "deep_dark"]);
const WATER = new Set(["river", "frozen_river", "ocean", "deep_ocean", "cold_ocean", "deep_cold_ocean",
  "lukewarm_ocean", "deep_lukewarm_ocean", "warm_ocean", "frozen_ocean", "deep_frozen_ocean", "beach",
  "snowy_beach", "stony_shore"]);

const BIOME_NAMES = { old_growth_pine_taiga: "old-growth pine taiga", old_growth_spruce_taiga: "old-growth spruce taiga",
  old_growth_birch_forest: "old-growth birch forest", stony_shore: "stony shore", mushroom_fields: "mushroom fields" };
const GROUND_NAMES = { grass_block: "grass", snow_block: "snow", dirt_path: "a path", podzol: "podzol", coarse_dirt: "dirt" };
const biomeName = (id) => BIOME_NAMES[id] || id.replace(/_/g, " ");
// "a dark forest", but "plains", "ice spikes", "snowy slopes".
const aBiome = (id) => {
  const name = biomeName(id);
  return /s$/.test(name) ? name : `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
};

const STRUCTURE_NAMES = {
  village_plains: "a plains village", village_desert: "a desert village", village_savanna: "a savanna village",
  village_snowy: "a snowy village", village_taiga: "a taiga village", pillager_outpost: "a pillager outpost",
  mansion: "a woodland mansion", desert_pyramid: "a desert temple", jungle_pyramid: "a jungle temple",
  swamp_hut: "a witch hut", igloo: "an igloo", monument: "an ocean monument", shipwreck: "a shipwreck",
  shipwreck_beached: "a beached shipwreck", ocean_ruin_cold: "ocean ruins", ocean_ruin_warm: "ocean ruins",
  buried_treasure: "buried treasure", ruined_portal: "a ruined portal", ruined_portal_desert: "a ruined portal",
  ruined_portal_jungle: "a ruined portal", ruined_portal_swamp: "a ruined portal", ruined_portal_mountain: "a ruined portal",
  ruined_portal_ocean: "a ruined portal", ancient_city: "an ancient city", trail_ruins: "trail ruins",
  trial_chambers: "trial chambers", stronghold: "a stronghold",
};
// Structures a player has to dig or find a cave to reach.
const BURIED = new Set(["ancient_city", "trial_chambers", "stronghold"]);
// Shown first: the things a player would walk to.
const ORDER = ["village", "mansion", "pillager_outpost", "ancient_city", "desert_pyramid", "jungle_pyramid",
  "monument", "igloo", "swamp_hut", "trail_ruins", "trial_chambers", "stronghold", "ruined_portal", "shipwreck",
  "ocean_ruin", "buried_treasure"];
const rank = (id) => {
  const at = ORDER.findIndex((prefix) => id.startsWith(prefix));
  return at < 0 ? ORDER.length : at;
};

const list = (items) => items.length <= 1 ? items.join("")
  : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** A short description of the spawn, the biomes around it and the nearest structures. */
export function describe(info) {
  const here = info.standing?.biome;
  const near = info.nearSpawn.filter(([id, share]) => id !== here && share >= 4 && !UNDERGROUND.has(id));
  const land = near.filter(([id]) => !WATER.has(id)).map(([id]) => aBiome(id));
  const water = near.filter(([id]) => WATER.has(id)).map(([id]) => aBiome(id));
  const ground = GROUND_NAMES[info.standing.below] || info.standing.below.replace(/_/g, " ");
  const parts = [`You start on ${ground} in ${aBiome(here)}`
    + (land.length ? `, next to ${list(land.slice(0, 3))}` : "")
    + (water.length ? `${land.length ? " with" : ", with"} ${list(water.slice(0, 2))} nearby` : "") + "."];
  const seen = new Set([here, ...near.map(([id]) => id)]);
  const further = (info.around || info.wholeArea).filter(([id, share]) => !seen.has(id) && share >= 3 && !UNDERGROUND.has(id))
    .map(([id]) => biomeName(id));
  if (further.length) parts.push(`Further out: ${list(further.slice(0, 4))}.`);

  // The nearest of each kind, plus a count of mineshafts (they are everywhere).
  const nearest = new Map();
  let mineshafts = 0;
  // Only the generated square around the spawn (a world also keeps the chunks
  // the game loaded around 0,0 before the player was moved).
  for (const structure of info.structures.filter((s) => s.blocks <= 400)) {
    if (structure.id.startsWith("mineshaft")) { mineshafts++; continue; }
    const name = STRUCTURE_NAMES[structure.id];
    if (name && !nearest.has(name)) nearest.set(name, structure);
  }
  const sights = [...nearest].sort((a, b) => rank(a[1].id) - rank(b[1].id) || a[1].blocks - b[1].blocks)
    .slice(0, 4).map(([name, s]) => {
      const deep = BURIED.has(s.id);
      if (s.blocks < 48) return `${name} ${deep ? "right under" : "right by"} the spawn`;
      return `${name} ${s.blocks} blocks ${s.way}${deep ? " (underground)" : ""}`;
    });
  if (mineshafts) sights.push(mineshafts === 1 ? "a mineshaft underground" : `${mineshafts} mineshafts underground`);
  if (sights.length) parts.push(`${sentence(list(sights))}.`);
  return parts.join(" ");
}

if (process.argv[1] && import.meta.url === new URL(`file:///${resolve(process.argv[1]).replace(/\\/g, "/")}`).href) {
  const sources = JSON.parse(readFileSync(join(DIR, "sources.json"), "utf8")).worlds;
  const worlds = [];
  for (const source of sources) {
    const path = join(DIR, source.file);
    const info = worldInfo(new Uint8Array(readFileSync(path)));
    if (String(info.seed) !== String(source.seed)) throw new Error(`${source.file} has seed ${info.seed}, not ${source.seed}`);
    const { standing } = info;
    if (!standing || UNSAFE_GROUND.test(standing.below) || BLOCKS_BODY.test(standing.feet) || BLOCKS_BODY.test(standing.head)
        || info.playerMode !== 0 || info.gameType !== 0) {
      throw new Error(`${source.file}: the player does not start safely in Survival (${JSON.stringify(info.standing)})`);
    }
    const description = [source.intro, describe(info)].filter(Boolean).join(" ");
    worlds.push({
      id: source.file.replace(/\.zip$/, ""),
      name: source.name,
      file: source.file,
      bytes: statSync(path).size,
      ...(source.famous ? { seed: String(info.seed) } : {}),
      description,
    });
    console.log(`${source.file}: ${description}`);
  }
  writeFileSync(join(DIR, "worlds.json"), `${JSON.stringify({ worlds }, null, 1)}\n`);
  console.log(`wrote worlds/worlds.json (${worlds.length} worlds)`);
}
