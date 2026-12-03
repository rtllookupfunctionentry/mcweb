// Source edits that turn the decompiled Windows build of Stardew Valley into the
// browser build. Each one says why the browser needs it.
//
// Usage: node webpatch.mjs <port-dir>
// Runs on a fresh copy of the decompile (prepare.mjs makes one). Every rule must
// match: if one doesn't, the decompile differs from the one these were written for
// (another Stardew Valley or ILSpy version) and the script stops. Rules are written
// with \n line ends; files keep their own.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// A map or tile property read with 'out var' (see "PropertyValue" below).
const PROPERTY_OUT_VAR = /(\.(?:TileIndex)?Properties\.TryGetValue\((?:[^()]|\([^()]*\))*?, out )var /g;

// [file, [[from, to], ...], why]
const RULES = [
	// ---- Decompiler slips (the code as ILSpy should have written it) ----
	// "PropertyValue": Stardew's TryGetValue(..., out string) extension, written by
	// ILSpy as 'out var', which then picks xTile's TryGetValue(..., out PropertyValue).
	["StardewValley/StardewValley/GameLocation.cs", [
		['tile.Properties.TryGetValue("Action", out var value) || !value.Contains("Warp")', 'tile.Properties.TryGetValue("Action", out string value) || !value.Contains("Warp")'],
		["map.Properties.TryGetValue(propertyName, out var value))", "map.Properties.TryGetValue(propertyName, out string value))"],
		["Map.Properties.TryGetValue(propertyName, out var value))", "Map.Properties.TryGetValue(propertyName, out string value))"],
		// The rest of them (the three above are older, exact rules). Without this, a
		// right-click on a tile with no Action made a PropertyValue holding null, which
		// isn't null itself, so the game ran an empty tile action and crashed.
		[PROPERTY_OUT_VAR, "$1string "],
		// Two captured variables (an Object and a TerrainFeature) merged into one 'value'.
		[/delegate\(Vector2 corner\)\n(\t+)\{\n\t+if \(objects\.TryGetValue\(corner, out value\)[\s\S]*?\n\1\}\)\)/,
			(block) => block.replace("out value", "out Object obj").replace(/\bvalue\b/g, "obj")],
	], "ILSpy slips: PropertyValue, and two closure variables merged into one"],
	["StardewValley/StardewValley/InteriorDoor.cs", [
		['Tile.Properties.TryGetValue("Action", out var text)', 'Tile.Properties.TryGetValue("Action", out string text)'],
	], "ILSpy slip: PropertyValue"],
	["StardewValley/StardewValley/Locations/MovieTheater.cs", [[PROPERTY_OUT_VAR, "$1string "]], "ILSpy slip: PropertyValue"],
	["StardewValley/StardewValley/Locations/VolcanoDungeon.cs", [[PROPERTY_OUT_VAR, "$1string "]], "ILSpy slip: PropertyValue"],
	["StardewValley/StardewValley/Pathfinding/PathFindController.cs", [
		['tile.TileIndexProperties.TryGetValue("Action", out var value)', 'tile.TileIndexProperties.TryGetValue("Action", out string value)'],
	], "ILSpy slip: PropertyValue"],
	["StardewValley/StardewValley/ItemContextTagManager.cs", [
		// The "(O)" case's last lines, which ILSpy put after the "(H)" case.
		["\t\t\t\t\tbreak;\n\t\t\t\t}\n\t\t\t\tIL_0207:\n\t\t\t\tif (!objectData.CanBeGivenAsGift)\n\t\t\t\t{\n\t\t\t\t\tvalue.Add(\"not_giftable\");\n\t\t\t\t}\n\t\t\t\tbreak;\n",
			"\t\t\t\t\tbreak;\n\t\t\t\t}\n"],
		["\t\t\t\tvalue.Add(\"geode\");\n\t\t\t\tgoto IL_0207;\n",
			"\t\t\t\tvalue.Add(\"geode\");\n\t\t\t\tIL_0207:\n\t\t\t\tif (!objectData.CanBeGivenAsGift)\n\t\t\t\t{\n\t\t\t\t\tvalue.Add(\"not_giftable\");\n\t\t\t\t}\n\t\t\t\tbreak;\n"],
	], "ILSpy slip: a case's ending placed in the next case"],

	// ---- The browser ----
	// No Steam, GOG or WeGame in a browser: the site takes their place
	// (project/Shims/BrowserSDKHelper.cs: co-op by farm code, achievements). Their
	// folders and libraries are left out of the build.
	["StardewValley/StardewValley/Program.cs", [
		["using StardewValley.SDKs.Steam;\n", ""],
		["_sdk = new SteamHelper();", "_sdk = new StardewValley.SDKs.Browser.BrowserSDKHelper();"],
	], "no Steam: the site's SDK helper"],
	["StardewValley/StardewValley/Game1.cs", [
		["using StardewValley.SDKs.Steam;\n", ""],
		["Program.sdk is SteamHelper steamHelper && steamHelper.IsRunningOnSteamDeck()", "false"],
	], "no Steam: never a Steam Deck"],
	["StardewValley/StardewValley/Options.cs", [
		["using StardewValley.SDKs.Steam;\n", ""],
		["Program.sdk is SteamHelper steamHelper && steamHelper.IsRunningOnSteamDeck() && ", "false && "],
	], "no Steam: never a Steam Deck"],
	["StardewValley/StardewValley/Menus/TextBox.cs", [
		[/\n(\t+)if \(Program\.sdk is SteamHelper \{ active: not false \} steamHelper\)\n\1\{\n\t+steamHelper\.CancelKeyboard\(\);\n\1\}/, ""],
		[/using StardewValley\.SDKs\.Steam;\n/, ""],
	], "no Steam: no Steam on-screen keyboard"],
	["StardewValley/StardewValley/Network/GameServer.cs", [
		["using StardewValley.SDKs.Steam;\n", ""],
		[/\n(\t+)if \(Program\.sdk\.Networking is SteamNetHelper steamNetHelper\)\n\1\{\n\t+servers\.Add\(steamNetHelper\.CreateSteamServer\(this\)\);\n\1\}/, ""],
		// Browsers have no UDP: no LAN server (co-op goes through the site's server).
		["\t\tservers.Add(Game1.multiplayer.InitServer(new LidgrenServer(this)));\n", ""],
	], "no Steam lobby server, no LAN server"],
	// No LAN or IP joining (browsers have no UDP): joining is by farm code.
	["StardewValley/StardewValley/Menus/CoopMenu.cs", [
		["\t\t\tmenuSlots.Add(new LanSlot(this));\n", ""],
	], "no LAN join"],
	// The screenshot folder: the page lists the screenshots to download.
	["StardewValley/StardewValley/Game1.cs", [
		[/(\tpublic void BrowseScreenshots\(\)\n\t\{\n)[\s\S]*?\n\t\}\n/, "$1\t\tStardewValley.SDKs.Browser.BrowserLink.Post(StardewValley.SDKs.Browser.BrowserLink.OutScreenshots, 0, default);\n\t}\n"],
	], "screenshot folder on the page"],
	// The clipboard: SDL's (FNA's SDL3), not TextCopy, which only knows desktop systems.
	["StardewValley/StardewValley/DesktopClipboard.cs", [
		["using TextCopy;\n", ""],
		["output = ClipboardService.GetText();", "output = SDL3.SDL.SDL_GetClipboardText() ?? \"\";"],
		["ClipboardService.SetText(text);", "SDL3.SDL.SDL_SetClipboardText(text);"],
	], "clipboard through SDL3"],
	// Typed text: the TextInput path the game takes on Windows and Linux. The browser's
	// .NET reports neither, and the other path hooks Windows messages.
	["StardewValley/StardewValley/KeyboardDispatcher.cs", [
		["Environment.OSVersion.Platform == PlatformID.Unix || Environment.OSVersion.Platform == PlatformID.Win32NT", "true"],
	], "text input through FNA's TextInput"],

	// ---- Speed ----
	// The save file readers (XmlSerializers for the save, farmers, locations...) were
	// built while the game was set up, before the title screen: Game1's statics make
	// SerializableDictionaries, whose static setup asks SaveSerializer, and Mono AOT
	// sets up SaveGame's statics (all five readers) as soon as a method that mentions
	// them starts. That was 9 of the 13 seconds of "Loading Stardew Valley…" on a fast
	// PC, minutes on a Chromebook. Each reader is now built the first time it's used
	// (loading or saving a farm), as are the dictionaries' own.
	["StardewValley/StardewValley/SaveGame.cs", [
		[/\tpublic static XmlSerializer (\w+) = (new XmlSerializer\([\s\S]*?\));\n/g, (_, name, make) =>
			`\tpublic static XmlSerializer ${name} => ${name}Lazy.Value;\n\n\tprivate static readonly Lazy<XmlSerializer> ${name}Lazy = new Lazy<XmlSerializer>(() => ${make});\n`],
	], "save file readers built when first used"],
	["StardewValley/StardewValley/SerializableDictionary.cs", [
		["\tprivate static XmlSerializer _keySerializer;\n\n\tprivate static XmlSerializer _valueSerializer;\n",
			"\tprivate static readonly Lazy<XmlSerializer> _keySerializerLazy = new Lazy<XmlSerializer>(() => SaveSerializer.GetSerializer(typeof(TKey)));\n\n" +
			"\tprivate static readonly Lazy<XmlSerializer> _valueSerializerLazy = new Lazy<XmlSerializer>(() => SaveSerializer.GetSerializer(typeof(TValue)));\n\n" +
			"\tprivate static XmlSerializer _keySerializer => _keySerializerLazy.Value;\n\n\tprivate static XmlSerializer _valueSerializer => _valueSerializerLazy.Value;\n"],
		["\tstatic SerializableDictionary()\n\t{\n\t\t_keySerializer = SaveSerializer.GetSerializer(typeof(TKey));\n\t\t_valueSerializer = SaveSerializer.GetSerializer(typeof(TValue));\n\t}\n\n", ""],
	], "dictionary readers built when first used"],
	// Start-up timing lines ("[boot] ...") in the console, for slow devices.
	["StardewValley/StardewValley/GameRunner.cs", [
		["\t\tProgram.sdk.EarlyInitialize();\n\t\tif (!Program.releaseBuild)\n",
			"\t\tStardewValley.SDKs.Browser.BootSteps.Step(\"game window (FNA)\");\n\t\tProgram.sdk.EarlyInitialize();\n\t\tStardewValley.SDKs.Browser.BootSteps.Step(\"site link\");\n\t\tif (!Program.releaseBuild)\n"],
		["\t\tGame1.graphics = new GraphicsDeviceManager(this);\n", "\t\tGame1.graphics = new GraphicsDeviceManager(this);\n\t\tStardewValley.SDKs.Browser.BootSteps.Step(\"Game1's statics\");\n"],
		["\t\tLocalMultiplayer.Initialize();\n\t\tItemRegistry.RegisterItemTypes();\n",
			"\t\tLocalMultiplayer.Initialize();\n\t\tStardewValley.SDKs.Browser.BootSteps.Step(\"split screen setup\");\n\t\tItemRegistry.RegisterItemTypes();\n"],
		["\t\tDebugTools.GameConstructed(this);\n\t}\n", "\t\tDebugTools.GameConstructed(this);\n\t\tStardewValley.SDKs.Browser.BootSteps.Step(\"rest of the game's constructor\");\n\t}\n"],
	], "start-up timing"],
];

export function apply(port) {
	let edits = 0;
	for (const [file, pairs, why] of RULES) {
		const p = path.join(port, file);
		const raw = fs.readFileSync(p, "utf8");
		const crlf = raw.includes("\r\n");
		let src = raw.replace(/\r\n/g, "\n");
		for (const [from, to] of pairs) {
			const before = src;
			src = typeof from === "string" ? src.split(from).join(to) : src.replace(from, to);
			if (src === before) throw new Error(`webpatch: no match in ${file} (${why}): ${String(from).slice(0, 80)}`);
			edits++;
		}
		fs.writeFileSync(p, crlf ? src.replace(/\n/g, "\r\n") : src, "utf8");
	}
	return { edits, rules: RULES.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const { edits, rules } = apply(process.argv[2]);
	console.log(`webpatch: ${edits} edits from ${rules} rules`);
}
