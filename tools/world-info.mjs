// What a world .zip holds, read from its own data: name, seed, spawn, how many
// chunks are fully generated, the surface biomes and the structures in them.
// With --spawn-near it also picks a safe spawn (dry ground, open sky) closest
// to a point and writes a copy of the world with that spawn.
//
//   node tools/world-info.mjs worlds/some-world.zip [--near CHUNKS]
//   node tools/world-info.mjs in.zip --spawn-near X,Z [--radius R] --write out.zip [--name "World name"]
//
// Used to check pre-generated worlds before they are published and to write
// their descriptions from what is really there. Reads both forms of a world:
// Java Edition's (gzipped .dat) and the browser build's (plain .dat), with
// zlib, gzip, LZ4 or uncompressed chunks, in the 26.x folder layout or the
// older one.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync, inflateRawSync, inflateSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

// The page's zip writer and LZ4/xxHash code, so both sides share one copy.
vm.runInThisContext(readFileSync(fileURLToPath(new URL("../web/dev/world-files.js", import.meta.url)), "utf8"));
const { xxh32, writeZip } = globalThis.mcWebWorlds._internal;

/** Zip entries by name, each a function returning the entry's bytes. */
export function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = bytes.byteLength - 22; at >= 0; at--) {
    if (view.getUint32(at, true) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error("not a zip archive");
  const entries = new Map();
  let at = view.getUint32(eocd + 16, true);
  while (at + 46 <= bytes.byteLength && view.getUint32(at, true) === 0x02014b50) {
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + compressed);
    if (!name.endsWith("/")) {
      entries.set(name, () => {
        if (method === 0) return raw;
        if (method === 8) return new Uint8Array(inflateRawSync(raw));
        throw new Error(`${name}: zip method ${method}`);
      });
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/**
 * Named binary tag reader (big-endian Java NBT); returns the root payload.
 * Long arrays come back as BigInt64Array. `onTag(path, type, offset)` is
 * told where each compound child's payload starts, for in-place patches.
 */
export function readNbt(buffer, onTag) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const text = () => {
    const length = view.getUint16(at);
    at += 2;
    const value = new TextDecoder().decode(bytes.subarray(at, at + length));
    at += length;
    return value;
  };
  const payload = (type, path) => {
    switch (type) {
      case 1: return view.getInt8(at++);
      case 2: { const v = view.getInt16(at); at += 2; return v; }
      case 3: { const v = view.getInt32(at); at += 4; return v; }
      case 4: { const v = view.getBigInt64(at); at += 8; return v; }
      case 5: { const v = view.getFloat32(at); at += 4; return v; }
      case 6: { const v = view.getFloat64(at); at += 8; return v; }
      case 7: { const n = view.getInt32(at); at += 4; const v = bytes.subarray(at, at + n); at += n; return v; }
      case 8: return text();
      case 9: {
        const element = view.getInt8(at++);
        const n = view.getInt32(at);
        at += 4;
        const list = [];
        for (let i = 0; i < n; i++) list.push(payload(element, path));
        return list;
      }
      case 10: {
        const compound = {};
        for (;;) {
          const tag = view.getInt8(at++);
          if (tag === 0) return compound;
          const name = text();
          onTag?.([...path, name], tag, at);
          compound[name] = payload(tag, onTag ? [...path, name] : path);
        }
      }
      case 11: { const n = view.getInt32(at); at += 4; const v = []; for (let i = 0; i < n; i++, at += 4) v.push(view.getInt32(at)); return v; }
      case 12: {
        const n = view.getInt32(at);
        at += 4;
        const v = new BigInt64Array(n);
        for (let i = 0; i < n; i++, at += 8) v[i] = view.getBigInt64(at);
        return v;
      }
      default: throw new Error(`unknown NBT tag ${type} at ${at}`);
    }
  };
  const type = view.getInt8(at++);
  text();
  return payload(type, []);
}

const isGzip = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b;
/** A .dat file's NBT bytes, whichever form the world is in. */
export const datBytes = (bytes) => (isGzip(bytes) ? new Uint8Array(gunzipSync(bytes)) : bytes);

/** lz4-java's LZ4Block stream (region format 4), checksums verified. */
export function lz4Decode(bytes) {
  const parts = [];
  let at = 0;
  for (;;) {
    if (at + 21 > bytes.length || bytes[at] !== 0x4c || bytes[at + 7] !== 0x6b) {
      throw new Error("LZ4 stream ended without its end block");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset + at, 21);
    const method = bytes[at + 8] & 0xf0;
    const compressed = view.getInt32(9, true);
    const original = view.getInt32(13, true);
    const check = view.getInt32(17, true);
    at += 21;
    if (original === 0) break;
    const body = bytes.subarray(at, at + compressed);
    at += compressed;
    const block = method === 0x10 ? body : lz4Block(body, original);
    if ((xxh32(block, 0x9747b28c) & 0x0fffffff) !== check) throw new Error("LZ4 block checksum mismatch");
    parts.push(block);
  }
  return new Uint8Array(Buffer.concat(parts));
}

function lz4Block(src, size) {
  const out = new Uint8Array(size);
  let ip = 0;
  let op = 0;
  const more = (value) => {
    for (let b = 255; b === 255; value += b) b = src[ip++];
    return value;
  };
  for (;;) {
    const token = src[ip++];
    let literals = token >> 4;
    if (literals === 15) literals = more(15);
    out.set(src.subarray(ip, ip + literals), op);
    ip += literals;
    op += literals;
    if (ip >= src.length) break;
    const offset = src[ip] | (src[ip + 1] << 8);
    ip += 2;
    let length = token & 15;
    if (length === 15) length = more(15);
    for (let end = op + length + 4; op < end; op++) out[op] = out[op - offset];
  }
  if (op !== size || ip !== src.length) throw new Error("LZ4 block is malformed");
  return out;
}

export function* regionChunks(bytes) {
  if (bytes.length < 8192) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < 1024; i++) {
    const location = view.getUint32(i * 4);
    if (location === 0) continue;
    const at = (location >>> 8) * 4096;
    const length = view.getUint32(at);
    const kind = bytes[at + 4];
    const body = bytes.subarray(at + 5, at + 4 + length);
    if (kind & 0x80) throw new Error("chunk stored in its own .mcc file; not read here");
    if (kind === 1) yield new Uint8Array(gunzipSync(body));
    else if (kind === 2) yield new Uint8Array(inflateSync(body));
    else if (kind === 3) yield body;
    else if (kind === 4) yield lz4Decode(body);
    else throw new Error(`chunk compression ${kind} is not supported`);
  }
}

/** Value `index` of a packed long array whose values never span two longs. */
function packed(longs, bits, index) {
  const perLong = Math.floor(64 / bits);
  const word = BigInt.asUintN(64, longs[Math.floor(index / perLong)]);
  return Number((word >> BigInt((index % perLong) * bits)) & ((1n << BigInt(bits)) - 1n));
}

/** The first free height above the heightmap's top block in column (x, z) of a chunk. */
function heightAt(chunk, type, x, z) {
  const heights = chunk.Heightmaps?.[type];
  return heights ? packed(heights, 9, (z << 4) | x) + (chunk.yPos ?? -4) * 16 : null;
}

function blockAt(chunk, x, y, z) {
  const section = (chunk.sections || []).find((s) => s.Y === Math.floor(y / 16));
  const states = section?.block_states;
  if (!states?.palette?.length) return { Name: "minecraft:air" };
  if (states.palette.length === 1 || !states.data) return states.palette[0];
  const bits = Math.max(4, Math.ceil(Math.log2(states.palette.length)));
  return states.palette[packed(states.data, bits, ((y & 15) << 8) | (z << 4) | x)];
}

function biomeAt(chunk, x, y, z) {
  const section = (chunk.sections || []).find((s) => s.Y === Math.floor(y / 16));
  const biomes = section?.biomes;
  if (!biomes?.palette?.length) return null;
  if (biomes.palette.length === 1 || !biomes.data) return biomes.palette[0];
  const bits = Math.max(1, Math.ceil(Math.log2(biomes.palette.length)));
  return biomes.palette[packed(biomes.data, bits, (((y & 15) >> 2) << 4) | ((z >> 2) << 2) | (x >> 2))];
}

function findKey(value, key) {
  if (!value || typeof value !== "object") return undefined;
  if (key in value) return value[key];
  for (const child of Object.values(value)) {
    const found = findKey(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

const short = (id) => String(id).replace(/^minecraft:/, "");
// Liquids and hazards, and building blocks (a spawn on a village roof is not one).
export const UNSAFE_GROUND = /water|lava|magma|cactus|powder_snow|fire|campfire|dripstone|bubble|kelp|seagrass|leaves|berry|ice$|_slab|_stairs|_planks|fence|_wall$|glass|_log$|_wood$|bell|chest|barrel|furnace|table|bed$|carpet|wool|lantern|torch|hay_block/;
export const BLOCKS_BODY = /leaves|water|lava|cactus|berry|powder_snow|fire|cobweb|vine|log|wood/;

/**
 * Opens a world zip. Chunks are parsed one at a time and reduced to a
 * summary; `keep(x, z, world)` chooses the chunks whose full data stays
 * loaded (`world` has the level and player already read).
 */
function openWorld(zipBytes, keep = () => false) {
  const entries = readZipEntries(zipBytes);
  const names = [...entries.keys()];
  const levelPath = names.filter((n) => n === "level.dat" || n.endsWith("/level.dat"))
    .sort((a, b) => a.split("/").length - b.split("/").length)[0];
  if (!levelPath) throw new Error("no level.dat");
  const prefix = levelPath.slice(0, -"level.dat".length);
  const level = readNbt(datBytes(entries.get(levelPath)())).Data || {};
  const playerPath = names.find((n) => n.startsWith(`${prefix}players/data/`) && n.endsWith(".dat"));
  const player = playerPath ? readNbt(datBytes(entries.get(playerPath)())) : level.Player;
  let seed = null;
  const settings = names.find((n) => n === `${prefix}data/minecraft/world_gen_settings.dat`
    || n === `${prefix}data/world_gen_settings.dat`);
  if (settings) {
    const value = findKey(readNbt(datBytes(entries.get(settings)())), "seed");
    if (value !== undefined) seed = String(value);
  }
  if (seed === null && level.WorldGenSettings?.seed !== undefined) seed = String(level.WorldGenSettings.seed);

  const regionDir = names.some((n) => n.startsWith(`${prefix}dimensions/minecraft/overworld/region/`))
    ? `${prefix}dimensions/minecraft/overworld/region/` : `${prefix}region/`;
  const chunks = new Map();
  const kept = new Map();
  for (const name of names) {
    if (!name.startsWith(regionDir) || !name.endsWith(".mca") || name.slice(regionDir.length).includes("/")) continue;
    for (const raw of regionChunks(entries.get(name)())) {
      const chunk = readNbt(raw);
      const status = short(chunk.Status || "?");
      const summary = { x: chunk.xPos, z: chunk.zPos, status, biome: null, starts: [] };
      if (status === "full") {
        const top = heightAt(chunk, "WORLD_SURFACE", 8, 8);
        summary.biome = top === null ? null : biomeAt(chunk, 8, top - 1, 8);
        for (const [id, start] of Object.entries(chunk.structures?.starts || {})) {
          if (start?.id && start.id !== "INVALID") summary.starts.push(short(id));
        }
        if (keep(chunk.xPos, chunk.zPos, { level, player })) kept.set(`${chunk.xPos},${chunk.zPos}`, chunk);
      }
      chunks.set(`${chunk.xPos},${chunk.zPos}`, summary);
    }
  }
  return { entries, names, prefix, levelPath, playerPath, level, player, seed, chunks, kept };
}

const DIRECTIONS = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
const direction = (dx, dz) => DIRECTIONS[(Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) + 8) % 8];

/** Where the player stands (or the world spawn), as a block position. */
function standingBlock({ level, player }) {
  const spawn = level.spawn?.pos || [level.SpawnX, level.SpawnY, level.SpawnZ];
  return player?.Pos ? player.Pos.map(Math.floor) : spawn;
}

export function worldInfo(zipBytes, { near = 6 } = {}) {
  const chunkOf = (block) => [Math.floor(block[0] / 16), Math.floor(block[2] / 16)];
  const world = openWorld(zipBytes, (x, z, meta) => {
    const [sx, sz] = chunkOf(standingBlock(meta));
    return x === sx && z === sz;
  });
  const { level, player } = world;
  const position = player?.Pos;
  const spawn = level.spawn?.pos || [level.SpawnX, level.SpawnY, level.SpawnZ];
  const at = standingBlock(world);
  const spawnChunk = chunkOf(at);
  const statuses = new Map();
  const all = new Map();
  const close = new Map();
  const around = new Map();
  const structures = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const chunk of world.chunks.values()) {
    statuses.set(chunk.status, (statuses.get(chunk.status) || 0) + 1);
    if (chunk.status !== "full") continue;
    minX = Math.min(minX, chunk.x); maxX = Math.max(maxX, chunk.x);
    minZ = Math.min(minZ, chunk.z); maxZ = Math.max(maxZ, chunk.z);
    for (const id of chunk.starts) {
      const dx = chunk.x * 16 + 8 - at[0];
      const dz = chunk.z * 16 + 8 - at[2];
      structures.push({ id, at: [chunk.x * 16 + 8, chunk.z * 16 + 8], blocks: Math.round(Math.hypot(dx, dz)), way: direction(dx, dz) });
    }
    if (!chunk.biome) continue;
    const biome = short(chunk.biome);
    all.set(biome, (all.get(biome) || 0) + 1);
    if (Math.max(Math.abs(chunk.x - spawnChunk[0]), Math.abs(chunk.z - spawnChunk[1])) <= near) {
      close.set(biome, (close.get(biome) || 0) + 1);
    }
    if (Math.max(Math.abs(chunk.x - spawnChunk[0]), Math.abs(chunk.z - spawnChunk[1])) <= 16) {
      around.set(biome, (around.get(biome) || 0) + 1);
    }
  }
  const share = (map) => {
    const total = [...map.values()].reduce((a, b) => a + b, 0) || 1;
    return [...map].sort((a, b) => b[1] - a[1]).map(([biome, n]) => [biome, Math.round((n / total) * 100)]);
  };
  let standing = null;
  const here = world.kept.get(spawnChunk.join(","));
  if (here) {
    const lx = at[0] & 15;
    const lz = at[2] & 15;
    standing = {
      below: short(blockAt(here, lx, at[1] - 1, lz).Name),
      feet: short(blockAt(here, lx, at[1], lz).Name),
      head: short(blockAt(here, lx, at[1] + 1, lz).Name),
      biome: short(biomeAt(here, lx, at[1], lz)),
    };
  }
  return {
    name: level.LevelName ?? null,
    seed: world.seed,
    worldSpawn: spawn,
    player: position ? position.map((v) => +v.toFixed(2)) : null,
    playerMode: player?.playerGameType ?? null,
    gameType: level.GameType ?? null,
    difficulty: level.difficulty_settings?.difficulty ?? level.Difficulty ?? null,
    commands: level.allowCommands ?? null,
    standing,
    fullChunks: statuses.get("full") || 0,
    otherChunks: Object.fromEntries([...statuses].filter(([s]) => s !== "full")),
    fullSpan: Number.isFinite(minX) ? [maxX - minX + 1, maxZ - minZ + 1] : [0, 0],
    nearSpawn: share(close),
    // Within 16 chunks (256 blocks) of the spawn: the area a pre-generated world covers.
    around: share(around),
    wholeArea: share(all),
    structures: structures.sort((a, b) => a.blocks - b.blocks),
  };
}

/** Chunks in the square [x0..x1] x [z0..z1] (chunk coordinates) that are not fully generated. */
export function missingChunks(zipBytes, [x0, z0, x1, z1]) {
  const { chunks } = openWorld(zipBytes);
  const missing = [];
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      if (chunks.get(`${x},${z}`)?.status !== "full") missing.push([x, z]);
    }
  }
  return missing;
}

/** The closest column to (x, z) with dry, solid ground and open sky above. */
export function chooseSpawn(zipBytes, x, z, radius = 64) {
  const cx = Math.floor(x / 16);
  const cz = Math.floor(z / 16);
  const reach = Math.ceil(radius / 16) + 1;
  const world = openWorld(zipBytes, (chunkX, chunkZ) => Math.abs(chunkX - cx) <= reach && Math.abs(chunkZ - cz) <= reach);
  const candidates = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (dx * dx + dz * dz <= radius * radius) candidates.push([dx * dx + dz * dz, x + dx, z + dz]);
    }
  }
  candidates.sort((a, b) => a[0] - b[0]);
  for (const [, bx, bz] of candidates) {
    const chunk = world.kept.get(`${Math.floor(bx / 16)},${Math.floor(bz / 16)}`);
    if (!chunk) continue;
    const lx = bx & 15;
    const lz = bz & 15;
    const y = heightAt(chunk, "MOTION_BLOCKING_NO_LEAVES", lx, lz);
    const sky = heightAt(chunk, "WORLD_SURFACE", lx, lz);
    if (y === null || sky === null || sky > y + 2) continue; // only short plants overhead
    const ground = blockAt(chunk, lx, y - 1, lz);
    const feet = blockAt(chunk, lx, y, lz);
    const head = blockAt(chunk, lx, y + 1, lz);
    if (UNSAFE_GROUND.test(short(ground.Name)) || ground.Properties?.waterlogged === "true") continue;
    if (BLOCKS_BODY.test(short(feet.Name)) || BLOCKS_BODY.test(short(head.Name))) continue;
    return { block: [bx, y, bz], ground: short(ground.Name), biome: short(biomeAt(chunk, lx, y, lz)) };
  }
  throw new Error(`no safe spawn within ${radius} blocks of ${x}, ${z}`);
}

/**
 * Overwrites fixed-size NBT values in place; `values` maps a path to a
 * writer. Paths in `optional` may be absent.
 */
function patchNbt(bytes, values, optional = new Set()) {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  const done = new Set();
  readNbt(out, (path, type, offset) => {
    const key = path.join(".");
    if (values[key] && !done.has(key)) {
      values[key](view, type, offset);
      done.add(key);
    }
  });
  const missing = Object.keys(values).filter((key) => !done.has(key) && !optional.has(key));
  if (missing.length) throw new Error(`NBT has no ${missing.join(", ")}`);
  return out;
}

/**
 * A copy of `bytes` with the string at `key` set to `value`. Compounds and
 * lists hold counts, not byte sizes, so a string can change length in place.
 */
function withString(bytes, key, value) {
  let at = -1;
  readNbt(bytes, (path, type, offset) => {
    if (at < 0 && type === 8 && path.join(".") === key) at = offset;
  });
  if (at < 0) throw new Error(`NBT has no string ${key}`);
  if (/[^\x01-\x7f]/.test(value)) throw new Error("only plain ASCII names are supported");
  const text = new TextEncoder().encode(value);
  const old = new DataView(bytes.buffer, bytes.byteOffset).getUint16(at);
  const out = new Uint8Array(bytes.length - old + text.length);
  out.set(bytes.subarray(0, at));
  new DataView(out.buffer).setUint16(at, text.length);
  out.set(text, at + 2);
  out.set(bytes.subarray(at + 2 + old), at + 2 + text.length);
  return out;
}

const doubles = (list) => (view, type, offset) => {
  if (type !== 9 || view.getInt8(offset) !== 6 || view.getInt32(offset + 1) !== list.length) throw new Error("not a double list");
  list.forEach((v, i) => view.setFloat64(offset + 5 + i * 8, v));
};
const ints = (list) => (view, type, offset) => {
  if (type !== 11 || view.getInt32(offset) !== list.length) throw new Error("not an int array");
  list.forEach((v, i) => view.setInt32(offset + 4 + i * 4, v));
};
const number = (value) => (view, type, offset) => {
  if (type === 1) view.setInt8(offset, value);
  else if (type === 2) view.setInt16(offset, value);
  else if (type === 3) view.setInt32(offset, value);
  else if (type === 5) view.setFloat32(offset, value);
  else if (type === 6) view.setFloat64(offset, value);
  else throw new Error(`tag type ${type} is not a number`);
};

/**
 * A copy of the world whose world spawn and player stand at `block` (feet
 * position), at rest, in Survival. The pre-generation run leaves the player a
 * spectator in the air (the browser server keeps ticking under the pause
 * menu, so a Survival player would fall while the world saves); the game
 * resets abilities from the game mode on load, and they are written to match
 * anyway. The .dat files keep the form they had.
 */
export async function withSpawn(zipBytes, block, { name } = {}) {
  const world = openWorld(zipBytes);
  if (!world.playerPath) throw new Error("the world has no player file to move");
  const [x, y, z] = block;
  const rewrite = (path, values, optional, edit = (nbt) => nbt) => {
    const raw = world.entries.get(path)();
    const patched = edit(patchNbt(datBytes(raw), values, optional));
    return isGzip(raw) ? new Uint8Array(gzipSync(patched)) : patched;
  };
  const replaced = new Map([
    // In singleplayer, /gamemode also sets the world's own game mode (the one
    // the world list shows and a new player starts in), so it goes back too.
    [world.levelPath, rewrite(world.levelPath, { "Data.spawn.pos": ints([x, y, z]), "Data.GameType": number(0) }, undefined,
      (nbt) => (name ? withString(nbt, "Data.LevelName", name) : nbt))],
    [world.playerPath, rewrite(world.playerPath, {
      Pos: doubles([x + 0.5, y, z + 0.5]),
      Motion: doubles([0, 0, 0]),
      fall_distance: number(0),
      OnGround: number(1),
      playerGameType: number(0),
      "abilities.flying": number(0),
      "abilities.mayfly": number(0),
      "abilities.invulnerable": number(0),
      "abilities.mayBuild": number(1),
    }, new Set(["abilities.mayBuild"]))],
  ]);
  // A renamed world also gets its save folder (the zip's top folder) renamed.
  const root = world.levelPath.slice(0, -"level.dat".length);
  const moved = (path) => (name && root && path.startsWith(root) ? `${name}/${path.slice(root.length)}` : path);
  const files = world.names.map((path) => ({ name: moved(path), data: replaced.get(path) || world.entries.get(path)() }));
  return writeZip(files, { deflate: true });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const at = args.indexOf(`--${name}`);
    return at > 0 ? args[at + 1] : undefined;
  };
  const bytes = new Uint8Array(readFileSync(args[0]));
  const target = option("spawn-near");
  if (target) {
    const [x, z] = target.split(",").map(Number);
    const spawn = chooseSpawn(bytes, x, z, Number(option("radius") || 64));
    console.log(`spawn ${spawn.block.join(" ")} on ${spawn.ground} (${spawn.biome})`);
    const out = option("write");
    if (out) {
      writeFileSync(out, await withSpawn(bytes, spawn.block, { name: option("name") }));
      console.log(`wrote ${out}`);
    }
  } else {
    console.log(JSON.stringify(worldInfo(bytes, { near: Number(option("near") || 6) }), null, 1));
  }
}
