// Generate Launcher icons from the advancement definitions and textures in a licensed client jar.
// node tools/minecraft-achievement-art.mjs <client.jar> [path to sharp]
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readZip } from "./achievements.mjs";

const jar = process.argv[2];
if (!jar) throw new Error("Pass the Minecraft client jar.");
const sharp = createRequire(import.meta.url)(process.argv[3] || "sharp");
const zip = readZip(jar);
const names = new Set(zip.names);
const out = new URL("../web/social/minecraft-achievements/", import.meta.url);
mkdirSync(out, { recursive: true });
const texture = name => `assets/minecraft/textures/${name}.png`;
const json = name => {
  const file = `assets/minecraft/${name.replace("minecraft:", "")}.json`;
  return names.has(file) ? JSON.parse(zip.text(file)) : {};
};
const read = name => sharp(zip.bytes(texture(name)));
// The vanilla frame is 26 px and its item slot is 16 px. Keep both on the
// same pixel grid so the 52 px launcher card can display exact 2x pixels.
const artScale = 4;
const itemSize = 16 * artScale;

function inheritedModel(name) {
  const model = json("models/" + name);
  const parent = model.parent ? inheritedModel(model.parent) : {};
  return { ...parent, ...model, textures: { ...parent.textures, ...model.textures } };
}

function textureName(key, textures) {
  while (key.startsWith("#")) {
    const resolved = textures[key.slice(1)];
    if (!resolved || resolved === key) throw new Error("Unresolved model texture " + key);
    key = resolved;
  }
  return key.replace("minecraft:", "");
}

const cuboid = (from, to, top, front, side) => ({
  from, to, faces: Object.fromEntries(Object.entries({ up: top, south: front, east: side })
    .filter(([, uv]) => uv).map(([name, uv]) => [name, { uv, texture: "#skin" }])),
});
const modeledItems = {
  chest: () => ({
    textureSize: 64, textures: { skin: "entity/chest/normal" },
    elements: [
      cuboid([1, 1, 1], [15, 11, 15], null, [42, 33, 56, 43], [28, 33, 42, 43]),
      cuboid([1, 11, 1], [15, 16, 15], [28, 0, 42, 14], [42, 14, 56, 19], [28, 14, 42, 19]),
      cuboid([7, 9, 15], [9, 13, 16], [3, 0, 5, 1], [3, 1, 5, 5], [2, 1, 3, 5]),
    ],
  }),
  shield: () => ({
    textureSize: 64, yaw: 24, textures: { skin: "entity/shield/shield_base_nopattern" },
    elements: [cuboid([3, -2, 7], [13, 18, 8], [1, 0, 11, 1], [1, 1, 11, 21], [0, 1, 1, 21])],
  }),
  wither_skeleton_skull: () => ({
    textureSize: 64, textures: { skin: "entity/skeleton/wither_skeleton" },
    elements: [cuboid([1, 1, 1], [15, 15, 15], [8, 0, 16, 8], [8, 8, 16, 16], [16, 8, 24, 16])],
  }),
  dragon_head: () => ({
    textureSize: 256, textures: { skin: "entity/enderdragon/dragon" },
    elements: [
      cuboid([2, 4, 1], [14, 15, 11], [128, 32, 144, 48], [128, 48, 144, 64], [144, 48, 160, 64]),
      cuboid([4, 4, 11], [12, 9, 16], [192, 44, 204, 60], [192, 60, 204, 65], [204, 60, 220, 65]),
      cuboid([4, 1, 9], [12, 3, 16], [192, 88, 204, 104], [192, 104, 204, 108], [204, 104, 220, 108]),
      cuboid([3, 15, 4], [5, 18, 8], [114, 40, 116, 44], [114, 44, 116, 48], [116, 44, 120, 48]),
      cuboid([11, 15, 4], [13, 18, 8], [114, 40, 116, 44], [114, 44, 116, 48], [116, 44, 120, 48]),
    ],
  }),
};

function decoratedPot(icon) {
  const patterns = icon.components?.["minecraft:pot_decorations"] || [];
  const sideTexture = index => {
    const sherd = patterns[index]?.replace("minecraft:", "");
    return "entity/decorated_pot/" + (sherd?.endsWith("_pottery_sherd")
      ? sherd.replace("_pottery_sherd", "_pottery_pattern") : "decorated_pot_side");
  };
  const body = cuboid([1, 0, 1], [15, 14, 15], [0, 12, 14, 26], [1, 0, 15, 16], [1, 0, 15, 16]);
  body.faces.south.texture = "#front";
  body.faces.east.texture = "#side";
  return {
    textureSize: 32,
    textures: { skin: "entity/decorated_pot/decorated_pot_base", front: sideTexture(3), side: sideTexture(1) },
    elements: [
      body,
      cuboid([4, 14, 4], [12, 16, 12], null, [0, 8, 8, 10], [8, 8, 16, 10]),
      cuboid([3, 16, 3], [13, 18, 13], [8, 0, 16, 8], [0, 10, 8, 12], [8, 10, 16, 12]),
    ],
  };
}

function rotatePoint(point, { origin, angle, axis, rescale }) {
  const axes = { x: [1, 2], y: [2, 0], z: [0, 1] };
  const [a, b] = axes[axis];
  const radians = angle * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const u = point[a] - origin[a], v = point[b] - origin[b];
  const scale = rescale ? 1 / cos : 1;
  const rotated = [...point];
  rotated[a] = origin[a] + (u * cos - v * sin) * scale;
  rotated[b] = origin[b] + (u * sin + v * cos) * scale;
  return rotated;
}

async function renderModel({ elements, textures, textureSize = 16, yaw = 0 }) {
  const size = itemSize * 2;
  const pixels = Buffer.alloc(size * size * 4);
  const fragments = Array.from({ length: size * size }, () => []);
  const images = new Map();
  const position = point => {
    const [x, y, z] = yaw ? rotatePoint(point, { axis: "y", origin: [8, 8, 8], angle: yaw }) : point;
    return [(x - z) * Math.SQRT1_2, (x + z) * .354 - y * .866, x + z + y * .816];
  };
  const projected = [];
  for (const { from: [x, y, z], to: [X, Y, Z], faces, rotation } of elements) {
    const planes = {
      up: [[x, Y, z], [X, Y, z], [x, Y, Z], 1, [x, z, X, Z]],
      down: [[x, y, Z], [X, y, Z], [x, y, z], .62, [x, 16-Z, X, 16-z]],
      south: [[x, Y, Z], [X, Y, Z], [x, y, Z], .92, [x, 16-Y, X, 16-y]],
      north: [[X, Y, z], [x, Y, z], [X, y, z], .92, [16-X, 16-Y, 16-x, 16-y]],
      east: [[X, Y, Z], [X, Y, z], [X, y, Z], .79, [16-Z, 16-Y, 16-z, 16-y]],
      west: [[x, Y, z], [x, Y, Z], [x, y, z], .79, [z, 16-Y, Z, 16-y]],
    };
    for (const [face, spec] of Object.entries(faces)) {
      const [a, b, c, shade, defaultUv] = planes[face];
      const [A, B, C] = [a, b, c].map(point => position(rotation ? rotatePoint(point, rotation) : point));
      const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      // Vertex winding is consistent across faces. Keep only the visible side
      // of the model, including the front or back of its zero-thickness planes.
      if (area <= 1e-8) continue;
      projected.push({ A, B, C, shade, uv: spec.uv || defaultUv, spec });
    }
  }
  const corners = projected.flatMap(({ A, B, C }) => [A, B, C, B.map((value, axis) => value + C[axis] - A[axis])]);
  const minX = Math.min(...corners.map(point => point[0])), maxX = Math.max(...corners.map(point => point[0]));
  const minY = Math.min(...corners.map(point => point[1])), maxY = Math.max(...corners.map(point => point[1]));
  const scale = (size - 4) / Math.max(maxX - minX, maxY - minY);
  const fit = ([x, y, z]) => [size / 2 + (x - (minX + maxX) / 2) * scale, size / 2 + (y - (minY + maxY) / 2) * scale, z];
  for (const { A: a, B: b, C: c, shade, uv, spec } of projected) {
    const name = textureName(spec.texture, textures);
    if (!images.has(name)) images.set(name, await read(name).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
    const { data, info } = images.get(name);
    const A = fit(a), B = fit(b), C = fit(c);
    const [ux, uy, uz] = B.map((v, i) => v - A[i]), [vx, vy, vz] = C.map((v, i) => v - A[i]);
    const det = ux * vy - uy * vx;
    const unit = textureSize === 16 ? info.width / 16 : 1;
    const tint = spec.tintindex === 0 ? [127, 178, 56] : [255, 255, 255];
    for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
      const dx = px + .5 - A[0], dy = py + .5 - A[1];
      let u = (dx * vy - dy * vx) / det, v = (ux * dy - uy * dx) / det;
      if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
      const index = py * size + px, d = A[2] + u * uz + v * vz;
      for (let turns = (spec.rotation || 0) / 90; turns > 0; turns--) [u, v] = [v, 1 - u];
      const sx = Math.min(info.width - 1, Math.floor((uv[0] + u * (uv[2] - uv[0])) * unit));
      const sy = Math.min(info.height - 1, Math.floor((uv[1] + v * (uv[3] - uv[1])) * unit));
      const source = (sy * info.width + sx) * 4;
      if (!data[source + 3]) continue;
      fragments[index].push({
        d, alpha: data[source + 3] / 255,
        rgb: tint.map((channel, i) => data[source + i] * shade * channel / 255),
      });
    }
  }
  for (const [index, layers] of fragments.entries()) {
    const rgb = [0, 0, 0];
    let alpha = 0;
    for (const layer of layers.sort((a, b) => a.d - b.d)) {
      for (let i = 0; i < 3; i++) rgb[i] = layer.rgb[i] * layer.alpha + rgb[i] * (1 - layer.alpha);
      alpha = layer.alpha + alpha * (1 - layer.alpha);
    }
    if (!alpha) continue;
    for (let i = 0; i < 3; i++) pixels[index * 4 + i] = Math.round(rgb[i] / alpha);
    pixels[index * 4 + 3] = Math.round(alpha * 255);
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 4 } })
    .resize(itemSize, itemSize, { kernel: "linear" }).png().toBuffer();
}

function idleItemModel(model) {
  switch (model.type) {
    case "minecraft:select": {
      const gui = model.property === "minecraft:display_context" &&
        model.cases.find(entry => [entry.when].flat().includes("gui"));
      return idleItemModel(gui ? gui.model : model.fallback);
    }
    case "minecraft:range_dispatch": return idleItemModel(model.fallback);
    case "minecraft:condition": return idleItemModel(model.on_false);
    default: return model;
  }
}

async function spriteLayers(layers) {
  const canvas = sharp({ create: { width: itemSize, height: itemSize, channels: 4, background: "#00000000" } });
  const images = await Promise.all(layers.map(async ({ image, tint }) => {
    image = image.toColourspace("srgb").ensureAlpha().resize(itemSize, itemSize, {
      fit: "contain", kernel: "nearest", background: "#00000000",
    });
    if (tint != null) {
      const rgb = [16, 8, 0].map(shift => ((tint >>> shift) & 255) / 255);
      const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
      for (let offset = 0; offset < data.length; offset += 4) {
        for (let channel = 0; channel < 3; channel++) data[offset + channel] = Math.round(data[offset + channel] * rgb[channel]);
      }
      image = sharp(data, { raw: info });
    }
    return { input: await image.png().toBuffer() };
  }));
  return canvas.composite(images).png().toBuffer();
}

async function bannerArt(icon) {
  const region = { left: 1, top: 1, width: 20, height: 40 };
  const colours = { cyan: [22, 156, 156], light_gray: [157, 157, 151], gray: [71, 79, 82], black: [29, 29, 33] };
  const overlays = await Promise.all((icon.components?.["minecraft:banner_patterns"] || []).map(async pattern => {
    const mask = await read("entity/banner/" + pattern.pattern.replace("minecraft:", ""))
      .extract(region).ensureAlpha().raw().toBuffer();
    const colour = colours[pattern.color] || [255, 255, 255];
    for (let i = 0; i < mask.length; i += 4) mask.set(colour, i);
    return { input: await sharp(mask, { raw: { width: region.width, height: region.height, channels: 4 } }).png().toBuffer() };
  }));
  const cloth = await read("entity/banner/banner_base").extract(region).png().toBuffer();
  return spriteLayers([{ image: sharp(await sharp(cloth).composite(overlays).png().toBuffer()) }]);
}

async function itemArt(icon) {
  const id = icon.id.replace("minecraft:", "");
  if (modeledItems[id]) return renderModel(modeledItems[id]());
  if (id === "decorated_pot") return renderModel(decoratedPot(icon));
  if (id === "white_banner") return bannerArt(icon);
  const item = idleItemModel(json("items/" + id).model);
  if (item.type === "minecraft:composite") {
    const textures = {}, elements = [];
    for (const part of item.models) {
      const model = inheritedModel(part.model);
      const [dx, dy, dz] = (part.transformation?.translation || [0, 0, 0]).map(value => value * 16);
      const translate = ([x, y, z]) => [x + dx, y + dy, z + dz];
      for (const { from, to, faces } of model.elements) {
        const resolvedFaces = Object.fromEntries(Object.entries(faces).map(([direction, spec]) =>
          [direction, { ...spec, texture: textureName(spec.texture, model.textures) }]));
        elements.push({ from: translate(from), to: translate(to), faces: resolvedFaces });
      }
    }
    return renderModel({ textures, elements, yaw: 18 });
  }
  if (item.type !== "minecraft:model") return null;
  const model = inheritedModel(item.model);
  if (model.elements) {
    const yaw = ["carved_pumpkin", "crafter", "chiseled_bookshelf", "bee_nest", "dried_ghast"].includes(id) ? 180 : 0;
    return renderModel({ ...model, yaw });
  }
  const layers = Object.keys(model.textures).filter(key => /^layer\d+$/.test(key)).sort();
  if (!layers.length) return null;
  return spriteLayers(layers.map((key, index) => ({
    image: read(textureName("#" + key, model.textures)),
    tint: item.tints?.[index]?.default ?? item.tints?.[index]?.value,
  })));
}

let count = 0;
const fallback = [];
for (const file of zip.names.filter(name => /^data\/minecraft\/advancement\/(story|nether|end|adventure|husbandry)\/[a-z0-9_]+\.json$/.test(name))) {
  const display = JSON.parse(zip.text(file)).display;
  if (!display?.icon?.id) continue;
  const [tab, name] = file.slice("data/minecraft/advancement/".length, -5).split("/");
  const art = await itemArt(display.icon);
  if (!art) { fallback.push(`${tab}/${name}: ${display.icon.id}`); continue; }
  const frame = display.frame || "task";
  const frameImage = read(`gui/sprites/advancements/${frame}_frame_obtained`);
  const { width, height } = await frameImage.metadata();
  const background = await frameImage.resize(width * artScale, height * artScale, { kernel: "nearest" }).png().toBuffer();
  await sharp(background).composite([{ input: art, gravity: "centre" }]).webp({ lossless: true })
    .toFile(fileURLToPath(new URL(`${tab}-${name}.webp`, out)));
  count++;
}
console.log(`Wrote ${count} Mojang advancement icons.`);
if (fallback.length) console.log("Use the tab art for:", fallback.join("; "));
