// Stardew Valley's sound code is XACT from its own MonoGame build, with changes
// ConcernedApe made (cue definitions mods can replace, reverb settings, and more).
// This copies those classes from the decompiled MonoGame.Framework into FNA, in
// place of FNA's own XACT, so the game's sounds behave exactly as on PC. FNA's
// SoundEffect and SoundEffectInstance carry the few members they need
// (patches/FNA-stardew.patch).
//
// Usage: node fnaxact.mjs [home]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const FILES = [
	"AudioCategory", "AudioEngine", "ClipEvent", "CrossfadeType", "Cue", "CueDefinition", "DspParameter",
	"FilterMode", "MaxInstanceBehavior", "MiniFormatTag", "PlayWaveEvent", "PlayWaveVariant", "ReverbSettings",
	"RpcCurve", "RpcParameter", "RpcPoint", "RpcPointType", "RpcVariable", "SoundBank", "VariationType",
	"VolumeEvent", "WaveBank", "XactClip", "XactHelpers", "XactSoundBankSound",
	"../EventHelpers",
];

// [file, [[from, to], ...], why]
const RULES = [
	["WaveBank.cs", [
		["using RTAudioProcessing;\n", ""],
		[/\tprivate unsafe SoundEffectInstance PlatformCreateStream\(StreamInfo info\)[\s\S]*$/,
			"\tprivate SoundEffectInstance PlatformCreateStream(StreamInfo info)\n\t{\n" +
			"\t\tthrow new NotSupportedException(\"Streaming wave banks are not supported in the browser build.\");\n\t}\n}\n"],
		["\t\tpublic int LoopLength;\n\t}", "\t\tpublic int LoopLength;\n\n\t\tpublic int Duration;\n\t}"],
		["\t\t\t\t\tbinaryReader.ReadInt32();\n\t\t\t\t\tif (waveBankData.EntryMetaDataElementSize >= 8)",
			"\t\t\t\t\tstreamInfo.Duration = (int)((uint)binaryReader.ReadInt32() >> 4);\n\t\t\t\t\tif (waveBankData.EntryMetaDataElementSize >= 8)"],
		["\t\t\t\tStreamInfo streamInfo2 = _streams[m];\n",
			"\t\t\t\tStreamInfo streamInfo2 = _streams[m];\n" +
			"\t\t\t\tif (streamInfo2.FileLength == 0)\n\t\t\t\t{\n" +
			"\t\t\t\t\tDecodeFormat(streamInfo2.Format, out var _, out var silentChannels, out var silentRate, out var _);\n" +
			"\t\t\t\t\t_sounds[m] = new SoundEffect(streamInfo2.Duration, silentChannels, silentRate, streamInfo2.LoopStart, streamInfo2.LoopLength);\n" +
			"\t\t\t\t\tcontinue;\n\t\t\t\t}\n"],
	], "the browser build's game file has no music: those entries keep their length and format but no data (silent sounds), and Stardew never streams a wave bank"],
];

export function importXact(home) {
	const from = path.join(home, "work", "MonoGame.Framework", "Microsoft", "Xna", "Framework", "Audio");
	const to = path.join(home, "src", "FNA", "src", "Audio", "Xact");
	fs.rmSync(to, { recursive: true, force: true });
	fs.mkdirSync(to, { recursive: true });
	for (const name of FILES) {
		fs.copyFileSync(path.join(from, `${name}.cs`), path.join(to, `${path.basename(name)}.cs`));
	}
	let edits = 0;
	for (const [file, pairs, why] of RULES) {
		const p = path.join(to, file);
		let src = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
		for (const [a, b] of pairs) {
			const before = src;
			src = typeof a === "string" ? src.split(a).join(b) : src.replace(a, b);
			if (src === before) throw new Error(`fnaxact: no match in ${file} (${why}): ${String(a).slice(0, 80)}`);
			edits++;
		}
		fs.writeFileSync(p, src, "utf8");
	}
	return { files: FILES.length, edits };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const home = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
	const { files, edits } = importXact(home);
	console.log(`fnaxact: ${files} files, ${edits} edits`);
}
