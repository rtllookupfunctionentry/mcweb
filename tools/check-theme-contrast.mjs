import { readFileSync } from "node:fs";

const stylesheet = readFileSync(new URL("../web/launcher/themes.css", import.meta.url), "utf8");
const checks = [
  { foreground: "text", background: "surface", minimum: 4.5 },
  { foreground: "text-dim", background: "surface", minimum: 4.5 },
  { foreground: "accent", background: "surface", minimum: 3 },
  { foreground: "accent-text", background: "accent", minimum: 4.5 },
];

function luminance(hex) {
  const expanded = hex.length === 4 ? hex.slice(1).replace(/./g, (c) => c + c) : hex.slice(1);
  const linear = expanded.match(/../g).map((pair) => {
    const value = Number.parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

const palettes = [];
const css = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
for (const match of css.matchAll(/^[ \t]*(?::root|html)(?:\[data-theme="([\w-]+)"\])?[ \t]*\{([^{}]*)\}/gm)) {
  const [, id, declarations] = match;
  if (!id && !/^\s*:root\s*\{/.test(match[0])) continue;
  const colors = new Map();
  for (const declaration of declarations.matchAll(/--t-([\w-]+)\s*:\s*(#[\da-f]{6}|#[\da-f]{3})\s*;/gi)) {
    colors.set(declaration[1], declaration[2]);
  }
  palettes.push({ id: id ?? "default", colors });
}

if (!palettes.some(({ id }) => id === "default")) throw new Error("Missing the default :root palette");
for (const { id, colors } of palettes) {
  for (const { foreground, background, minimum } of checks) {
    if (!colors.has(foreground) || !colors.has(background)) {
      console.error(id + " requires hex values for --t-" + foreground + " and --t-" + background);
      process.exitCode = 1;
      continue;
    }
    const fg = luminance(colors.get(foreground));
    const bg = luminance(colors.get(background));
    const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    console.log(id + " " + foreground + " / " + background + ": " + ratio.toFixed(2) + ":1 (min " + minimum + ":1)");
    if (ratio < minimum) process.exitCode = 1;
  }
}
