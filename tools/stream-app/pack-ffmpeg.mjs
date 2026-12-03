// Packs ffmpeg.exe for the Windows streaming app: gzip, split into parts that fit
// Cloudflare Pages' 25 MiB per-file limit, and a manifest with SHA-256 of every part
// and of the unpacked exe. The app downloads these once from <site>/streaming/ffmpeg/.
//
//   node tools/stream-app/pack-ffmpeg.mjs [path\to\ffmpeg.exe]
//
// Output: tools/stream-app/ffmpeg/ (manifest.json, ffmpeg-<hash>.gz.0.bin, ..., LICENSE.txt,
// SOURCE.txt). The build is GPL v3, so the license and the source pointer ship with it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const exe = process.argv[2] || process.env.LAUNCHER_CAPTURE_FFMPEG
  || join(process.env.ChocolateyInstall || "C:/ProgramData/chocolatey", "lib/ffmpeg/tools/ffmpeg/bin/ffmpeg.exe");
if (!existsSync(exe)) throw new Error(`ffmpeg.exe not found: ${exe}`);
const root = join(dirname(exe), "..");
const out = join(here, "ffmpeg");
const PART = 20 * 1024 * 1024;
const sha = (b) => createHash("sha256").update(b).digest("hex");

const version = execFileSync(exe, ["-hide_banner", "-version"], { encoding: "utf8" }).split(/\r?\n/)[0];
const filters = execFileSync(exe, ["-hide_banner", "-filters"], { encoding: "utf8" });
const encoders = execFileSync(exe, ["-hide_banner", "-encoders"], { encoding: "utf8" });
for (const need of ["gfxcapture", "ddagrab", "scale_d3d11"]) if (!filters.includes(need)) throw new Error(`${exe} has no ${need} filter`);
for (const need of ["h264_nvenc", "h264_amf", "h264_qsv", "h264_mf", "libx264", "libopus"]) if (!encoders.includes(need)) throw new Error(`${exe} has no ${need} encoder`);

const bytes = readFileSync(exe);
const packed = gzipSync(bytes, { level: 9 });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const parts = [];
// (named by content, so an updated FFmpeg never mixes with cached old parts)
const tag = sha(bytes).slice(0, 12);
for (let at = 0, i = 0; at < packed.length; at += PART, i++) {
  const part = packed.subarray(at, at + PART);
  const file = `ffmpeg-${tag}.gz.${i}.bin`;
  writeFileSync(join(out, file), part);
  parts.push({ file, size: part.length, sha256: sha(part) });
}
const manifest = { version, size: bytes.length, sha256: sha(bytes), packedSize: packed.length, parts };
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

const license = join(root, "LICENSE");
if (!existsSync(license)) throw new Error(`no LICENSE next to the FFmpeg build (${license})`);
writeFileSync(join(out, "LICENSE.txt"), readFileSync(license));
const readme = existsSync(join(root, "README.txt")) ? readFileSync(join(root, "README.txt"), "utf8") : "";
const source = readme.match(/^Source Code:.*$/m)?.[0] || "Source Code: https://github.com/FFmpeg/FFmpeg";
const from = readme.split(/\r?\n/)[0] || "FFmpeg static Windows build";
writeFileSync(join(out, "SOURCE.txt"), [
  "Launcher Streaming uses an unmodified FFmpeg build for screen capture and encoding.",
  "",
  from,
  version,
  "License: GPL v3 (see LICENSE.txt)",
  source,
  "",
].join("\r\n"));
console.log(`${version}\n${(bytes.length / 1048576).toFixed(1)} MB -> ${(packed.length / 1048576).toFixed(1)} MB in ${parts.length} parts (${readdirSync(out).length} files in ${out})`);
