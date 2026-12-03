// Builds the Among Us rebuild's pack folder (what the game file holds) from an
// AssetRipper export of the player's own copy.
//   node tools/amongus/build-pack.mjs <export Assets folder> <pack folder>
import { rmSync, mkdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { ExportIndex } from "./scripts/export-index.mjs";
import { Packer } from "./scripts/pack.mjs";
import { extractMap, readMesh } from "./scripts/maps.mjs";
import { readPrefab, apply } from "./scripts/read-prefab.mjs";
import { readAnim, readClip } from "./scripts/anims.mjs";
import { num } from "./scripts/unity-yaml.mjs";
import { loadStrings, Fonts } from "./scripts/text.mjs";
import { extractUi } from "./scripts/ui.mjs";
import { extractTasks, extractRooms } from "./scripts/tasks.mjs";
import { extractCosmetics, findCatalog } from "./scripts/cosmetics.mjs";
import { extractRoles } from "./scripts/roles.mjs";

const [assets, out] = process.argv.slice(2);
if (!assets || !out) { console.error("usage: build-pack.mjs <export Assets folder> <pack folder>"); process.exit(1); }
const t0 = Date.now();
const home = dirname(dirname(dirname(assets))); // the export's own folder
const index = new ExportIndex(assets, join(home, "index.json"));
console.log(`index: ${index.byGuid.size} assets (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const packer = new Packer(index, out);

// ---- the player ----
const player = readPrefab(index, "GameObject/Player.prefab");
const root = player.objects.find((o) => o.name === "Player" && !o.parent);
const comp = (o, pred) => o.components.find(pred);
const phys = comp(root, (c) => c.script === "PlayerPhysics").data;
const circle = comp(root, (c) => c.type === "CircleCollider2D").data;
const groups = player.objects.flatMap((o) => o.components).find((c) => c.script === "PlayerAnimations").data.animationGroups;
const normal = groups.find((g) => g.BodyType === "0");
for (const [key, field] of [["idle", "IdleAnim"], ["walk", "RunAnim"], ["ghost", "GhostIdleAnim"], ["enterVent", "EnterVentAnim"], ["exitVent", "ExitVentAnim"], ["spawn", "SpawnAnim"]]) {
	const a = readAnim(index, packer, normal[field], { nodes: true });
	if (a) packer.anims[key] = a;
	else packer.warnings.push(`player animation ${field} not read`);
}
const body = player.objects.find((o) => o.path === "Player/BodyForms/Normal");
packer.values = {
	speed: num(phys.Speed, 2.5),
	ghostSpeed: num(phys.GhostSpeed, 3),
	colliderRadius: num(circle.m_Radius) * Math.hypot(root.m[0], root.m[1]),
	colliderOffsetY: num(circle.m_Offset?.y) * Math.hypot(root.m[2], root.m[3]),
	bodyScale: num(normal.defaultPlayerScale?.x, 0.5),
	bodyLocalScale: Math.hypot(body.m[0], body.m[1]),
	runAnimTime: num(normal.RunAnimTime),
};

// ---- the free hats, visors and skins ----
packer.values.cosmetics = extractCosmetics(index, packer, findCatalog(home));

// ---- maps ----
// The ships (GameOptionsMapPicker's order: The Skeld, MIRA HQ, Polus).
const SHIPS = [["skeld", "AssetBundles/5b1dfd10f0e8c1fcef4efcfd17fadae9/Ship/SkeldShip.prefab"], ["mira", "AssetBundles/5b1dfd10f0e8c1fcef4efcfd17fadae9/HeadQuarters/MiraShip.prefab"], ["polus", "AssetBundles/5b1dfd10f0e8c1fcef4efcfd17fadae9/PlanetMap/PolusShip.prefab"]];
const shipMaps = Object.fromEntries(SHIPS.map(([key, path]) => {
	const m = extractMap(index, packer, path);
	packer.warnings.push(...m.warnings);
	return [key, m];
}));
const skeld = shipMaps.skeld;
const lobby = extractMap(index, packer, "GameObject/Lobby.prefab");
packer.map("lobby", { ...lobby.map, rooms: extractRooms(index, packer, readPrefab(index, "GameObject/Lobby.prefab"), packer.warnings) });
packer.warnings.push(...lobby.warnings);

// ---- the HTML menu's font (the game's Barlow) ----
packer.font("Font/Barlow-Bold.ttf", "barlowBold");
packer.font("Font/Barlow-Black.ttf", "barlowBlack");
packer.values.minPlayers = 4; // GameStartManager.MinPlayers

// ---- the game's screens: words, fonts and UI prefabs ----
const strings = loadStrings(index);
packer.strings = packer.data("text/en.json", Object.fromEntries(strings));
const fonts = new Fonts(index, packer);
const screens = [
	["meeting", "GameObject/MeetingHub.prefab"],
	["voteArea", "GameObject/PlayerVoteArea.prefab"],
	["playerVote", "GameObject/playerVote.prefab"],
	["emergency", "GameObject/EmergencyAnimation.prefab"],
	["report", "AssetBundles/5b1dfd10f0e8c1fcef4efcfd17fadae9/GameObject/ReportBodyAnimation.prefab"],
	["intro", "GameObject/IntroCutscene.prefab"],
	["exile", "GameObject/SkeldExileCutscene.prefab"],
	// MIRA HQ's (falling through the clouds) and Polus's (into the lava).
	["exileMira", "GameObject/MiraExileCutscene.prefab"],
	["exilePolus", "GameObject/PbExileCutscene.prefab"],
	["killStab", "GameObject/KillStabAnimation.prefab"],
	["killNeck", "GameObject/KillNeckAnimation_0.prefab"],
	["killTongue", "GameObject/KillTongueAnimation_0.prefab"],
	["chatBubble", "GameObject/ChatBubble.prefab"],
	["hudButtons", "OnlineGame.unity", "Main Camera/Hud/Buttons/BottomRight"],
	["killOverlay", "OnlineGame.unity", "Main Camera/Hud/KillOverlay"],
	["chatButton", "OnlineGame.unity", "Main Camera/Hud/ChatUi/ChatButton"],
	["end", "EndGame/EndGame.unity", "EndGameManager"],
	["endNav", "EndGame/EndGame.unity", "EndGameNavigation"],
	["poolablePlayer", "GameObject/PoolablePlayer.prefab"],
	["lobbyInfo", "OnlineGame.unity", "Main Camera/Hud/LobbyInfoPane"],
	["gameStart", "OnlineGame.unity", "Main Camera/Hud/GameStartManager"],
	["topRight", "OnlineGame.unity", "Main Camera/Hud/Buttons/TopRight"],
	["shhh", "OnlineGame.unity", "Main Camera/Hud/Emblems/ShhhEmblem"],
	["optionsMenu", "OnlineGame.unity", "Main Camera/Hud/Menu"],
	["customize", "GameObject/LobbyPlayerCustomizationMenu.prefab"],
	["colorChip", "GameObject/ColorChip.prefab"],
	["hatChip", "GameObject/HatChip.prefab"],
	["settingsMenu", "GameObject/PlayerOptionsMenu.prefab"],
	["optHeader", "GameObject/CategoryHeaderMasked.prefab"],
	["optNumber", "GameObject/GameOption_Number.prefab"],
	["optString", "GameObject/GameOption_String.prefab"],
	["optCheckbox", "GameObject/GameOption_Checkbox.prefab"],
	["mapButton", "GameObject/MapSelectButton.prefab"],
	["viewInfo", "GameObject/ViewSettingsInfoPanel.prefab"],
	["viewHeader", "GameObject/CategoryHeaderMasked LongDivider.prefab"],
	// Its Roles tab (LobbyViewSettingsPane.DrawRolesTab): a team's header, a
	// role's line (count and chance) and a role's own settings.
	["viewRoleHeader", "GameObject/CategoryHeaderRoleVariant.prefab"],
	["viewRoleInfo", "GameObject/ViewSettingsInfoPanel_Role Variant.prefab"],
	["viewRoleAdvanced", "GameObject/AdvancedRoleViewPanel.prefab"],
	["chatUi", "OnlineGame.unity", "Main Camera/Hud/ChatUi"],
	["chatBubble", "GameObject/ChatBubble.prefab"],
	["taskDisplay", "OnlineGame.unity", "Main Camera/Hud/TaskDisplay"],
	["labels", "OnlineGame.unity", "Main Camera/Hud/SimpleTextLabels"],
	// The Game Settings screen's Roles tab (RolesSettingsMenu): a role's row
	// (count and chance), the list's header, the tab buttons along the top.
	["roleOption", "GameObject/RoleOption.prefab"],
	["roleHeader", "GameObject/CategoryHeaderEditRole.prefab"],
	["roleTab", "GameObject/RoleSettingsTabButton.prefab"],
	["roleTabImp", "GameObject/RoleSettingsTabButtonImpostor Variant.prefab"],
	// The Judge's Overrule striking the meeting (MeetingHud.judgeGavelPrefab).
	["judgeGavel", "GameObject/JudgeGavelAnimation.prefab"],
];
for (const [key, path, rootPath] of screens) {
	const { ui, warnings } = extractUi(index, packer, fonts, strings, path, rootPath);
	packer.screen(key, ui);
	packer.warnings.push(...warnings);
}

// Each ship's tasks, their consoles and screens, and its rooms
// (scripts/tasks.mjs). A ship's task lists and ship values go in its map
// (the page swaps them in for a round there); screens are shared by name.
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const shipTasks = {};
packer.values.minigames = {};
for (const [key, path] of SHIPS) {
	const st = (shipTasks[key] = extractTasks(index, packer, fonts, strings, path));
	const sh = st.ship, m = shipMaps[key].map;
	// Doors: the script's room and animations with the colliders maps.mjs found.
	const doorSegs = (o) => m.doors.filter((d) => d.o === o);
	// A shut door: its box keeps players out, its shadow edge blocks sight.
	// (Decontamination's doors are shut to start with: their box is solid, so it's both.)
	const doors = sh.doors.map((d) => {
		const segs = doorSegs(d.o).filter((x) => x.box).flatMap((x) => x.segs.map(r4)), shadow = doorSegs(d.o).filter((x) => !x.box).flatMap((x) => x.segs.map(r4));
		return { ...d, segs: segs.length ? segs : shadow, shadow };
	});
	const ship = { map: sh.map, special: sh.special, sabotageSound: sh.sabotageSound, ventMove: sh.ventMove, ventEnter: sh.ventEnter, ventExit: sh.ventExit };
	packer.map(key, { ...m, consoles: st.consoles, rooms: st.rooms, doors, vents: sh.vents, cams: sh.cams, admin: sh.admin, systems: sh.systems, doorConsoles: sh.doorConsoles, decon: sh.decon, deconControls: sh.deconControls, logSensors: sh.logSensors, tasks: st.tasks, ship, taskArrow: st.arrow });
	for (const [k, v] of Object.entries(st.minigames)) packer.values.minigames[k] ??= v;
	packer.warnings.push(...st.warnings.map((w) => `${key}: ${w}`));
}
const skeldTasks = shipTasks.skeld;
// The Skeld's (the page starts with these; a round on another ship swaps its own in).
const skeldShip = skeldTasks.ship;
packer.values.ship = { map: skeldShip.map, special: skeldShip.special, sabotageSound: skeldShip.sabotageSound, ventMove: skeldShip.ventMove, ventEnter: skeldShip.ventEnter, ventExit: skeldShip.ventExit };
packer.values.tasks = skeldTasks.tasks;
packer.values.taskArrow = skeldTasks.arrow;
// The task bar's fill (BucketShader.mat: one bucket per task, colours).
const bucket = index.main(index.guid("Material/BucketShader.mat"))?.data?.m_SavedProperties;
const matColor = (props, k) => { const v = props?.m_Colors?.[k] || {}; return [num(v.r), num(v.g), num(v.b), num(v.a, 1)].map((x) => Math.round(x * 1000) / 1000); };
packer.values.taskBar = { empty: matColor(bucket, "_EmptyColor"), full: matColor(bucket, "_FullColor") };
// The player's trigger box: consoles it overlaps are outlined.
const trigger = root.components.find((c) => c.type === "BoxCollider2D" && c.data.m_IsTrigger === "1")?.data;
if (trigger) {
	const sc = Math.hypot(root.m[0], root.m[1]);
	packer.values.useBox = [num(trigger.m_Offset?.x) * sc, num(trigger.m_Offset?.y) * sc, num(trigger.m_Size?.x) * sc, num(trigger.m_Size?.y) * sc].map((v) => Math.round(v * 1e4) / 1e4);
}
// The VCR font of the intro's titles, the voting chat's font, etc. come in
// through the screens; these are used on their own too.
for (const f of ["Resources/fonts & materials/Brook SDF.asset", "Resources/fonts & materials/LiberationSans SDF.asset", "Resources/fonts & materials/VCR SDF.asset"]) fonts.font({ guid: index.guid(f) });
packer.values.materials = Object.fromEntries(["Brook SDF - WhiteOutline", "Brook SDF - RedOutline", "LiberationSans SDF - BlackOutline", "VCR Black Outline", "LiberationSans SDF RadialMenu Material"].map((n) => [n, fonts.material({ guid: index.guid(`Resources/fonts & materials/${n}.mat`) })]));

// A Unity AnimationCurve as [time, value, in slope, out slope] keys.
const curve = (c) => (c?.m_Curve || []).map((k) => [num(k.time), num(k.value), num(k.inSlope), num(k.outSlope)].map((v) => Math.round(v * 1e5) / 1e5));
const scriptData = (path, script) => readPrefab(index, path).objects.flatMap((o) => o.components).find((c) => c.script === script)?.data;
const called = scriptData("GameObject/EmergencyAnimation.prefab", "MeetingCalledAnimation");
const exile = scriptData("GameObject/SkeldExileCutscene.prefab", "SkeldExileController");
const meetingHud = scriptData("GameObject/MeetingHub.prefab", "MeetingHud");
const v3 = (v) => [num(v?.x), num(v?.y), num(v?.z)];
const meetingIntro = scriptData("GameObject/MeetingHub.prefab", "MeetingIntroAnimation");
packer.values.meeting = { voteOrigin: v3(meetingHud.VoteOrigin), voteOffsets: v3(meetingHud.VoteButtonOffsets), crackedGlass: packer.sprite(meetingHud.CrackedGlass), reporterPos: v3(meetingIntro.ReporterPos) };
packer.values.curves = { crewSlide: curve(called.CrewmateSlide), exileLerp: curve(exile.LerpCurve), slam: curve(meetingIntro.SlamCurve) };
packer.values.exile = { duration: num(exile.Duration, 5) };
// The "Shhhhh!" emblem before the intro (ShhhBehaviour): the hand to the
// lips and the words rising, over the rays turning.
const shhh = scriptData("OnlineGame.unity", "ShhhBehaviour");
const v2 = (v) => [num(v?.x), num(v?.y)];
packer.values.shhh = {
	rotate: num(shhh.RotateSpeed), hand: [v2(shhh.HandTarget?.min), v2(shhh.HandTarget?.max)], handTurn: [num(shhh.HandRotate?.min), num(shhh.HandRotate?.max)],
	text: [v2(shhh.TextTarget?.min), v2(shhh.TextTarget?.max)], duration: num(shhh.Duration), delay: num(shhh.Delay), textDuration: num(shhh.TextDuration),
	pulse: [num(shhh.PulseDuration), num(shhh.PulseSize)], hold: num(shhh.HoldDuration),
	curves: { position: curve(shhh.PositionEasing), rotation: curve(shhh.RotationEasing), text: curve(shhh.TextEasing) },
};
// The lobby: the map's logo in the room pane (GameStartManager.AllMapIcons,
// The Skeld first), where the start area sits on the HUD, the two consoles
// (the laptop: game settings, host only; the wardrobe: customize) and the
// Use button's look for each kind of thing used (UseButton.UseSettings).
const online = readPrefab(index, "OnlineGame.unity");
const startManager = online.objects.find((o) => o.path === "Main Camera/Hud/GameStartManager");
const startData = comp(startManager, (c) => c.script === "GameStartManager").data;
const lobbyPrefab = readPrefab(index, "GameObject/Lobby.prefab");
const consoles = lobbyPrefab.objects.filter((o) => comp(o, (c) => c.script === "OptionsConsole")).map((o) => {
	const d = comp(o, (c) => c.script === "OptionsConsole").data, box = comp(o, (c) => c.type === "BoxCollider2D")?.data;
	const sx = Math.hypot(o.m[0], o.m[1]), sy = Math.hypot(o.m[2], o.m[3]);
	return { name: o.path, x: o.m[4] + num(box?.m_Offset?.x) * sx, y: o.m[5] + num(box?.m_Offset?.y) * sy, w: num(box?.m_Size?.x) * sx, h: num(box?.m_Size?.y) * sy, hostOnly: num(d.HostOnly) === 1, use: num(d.CustomUseIcon) };
});
const useButton = online.objects.find((o) => o.path === "Main Camera/Hud/Buttons/BottomRight/UseButton");
const useIcons = {};
for (const ref of comp(useButton, (c) => c.script === "UseButton").data.UseSettings || []) {
	const d = index.main(ref.guid)?.data;
	if (d) useIcons[num(d.ButtonType)] = { name: d.m_Name, s: packer.sprite(d.Image), text: num(d.Text), mat: fonts.material(d.FontMaterial) };
}
// The wardrobe's Colors tab (PlayerTab: chips four a row) and its stars (StarGen).
const customize = readPrefab(index, "GameObject/LobbyPlayerCustomizationMenu.prefab");
const scriptIn = (prefab, script) => prefab.objects.flatMap((o) => o.components).find((c) => c.script === script)?.data;
const tab = scriptIn(customize, "PlayerTab"), stars = scriptIn(customize, "StarGen");
const tabValues = (t) => ({ xMin: num(t.XRange?.min), xMax: num(t.XRange?.max), yStart: num(t.YStart), yOffset: num(t.YOffset), perRow: num(t.NumPerRow, 4) });
packer.values.customize = {
	tab: tabValues(tab),
	// The item tabs (HatsTab, VisorsTab, SkinsTab): chips in a scroller.
	items: tabValues(scriptIn(customize, "HatsTab")),
	scroll: (({ ScrollbarYBounds: b, ScrollWheelSpeed: w }) => ({ bar: [num(b?.min), num(b?.max)], wheel: num(w, 0.25) }))(customize.objects.find((o) => o.path.endsWith("HatsGroup/Scroller")).components.find((c) => c.script === "Scroller").data),
	stars: { count: num(stars.NumStars), length: num(stars.Length), width: num(stars.Width), maxR: num(stars.MaxStarRadius), dir: [num(stars.Direction?.x), num(stars.Direction?.y)], rates: [num(stars.Rates?.min), num(stars.Rates?.max)] },
};
// Rooms' and tasks' names: the string with the same name as the SystemTypes
// / TaskTypes value (TranslationController does this by name).
{
	const enumOf = (file) => Object.fromEntries([...readFileSync(join(index.assets, "Scripts/Assembly-CSharp", file), "utf8").matchAll(/^\s*(\w+) = (-?\d+),?\s*$/gm)].map((m) => [m[1], Number(m[2])]));
	const str = enumOf("StringNames.cs"), sys = enumOf("SystemTypes.cs"), tt = enumOf("TaskTypes.cs");
	const by = (e) => Object.fromEntries(Object.entries(e).filter(([n]) => str[n] != null).map(([n, v]) => [v, str[n]]));
	packer.values.names = { room: by(sys), task: by(tt) };
}
packer.values.lobby = { mapIcon:packer.sprite(startData.AllMapIcons?.[0]?.MapIcon), mapIcons: Object.fromEntries((startData.AllMapIcons || []).map((m) => [num(m.Name), packer.sprite(m.MapIcon)])), startAt: [startManager.m[4], startManager.m[5]], consoles, useIcons };
// The host's Game Settings screen (GameOptionsMenu): the map picker
// (GameOptionsMapPicker: each map's button icon, banner and word art) and each
// category's settings from ClassicModeSettingsList: words, kind (1 checkbox,
// 3 string, 4 float, 5 int), range, step, suffix (1 x, 2 s) and number format.
const optionsMenu = readPrefab(index, "GameObject/PlayerOptionsMenu.prefab");
const picker = scriptIn(optionsMenu, "GameOptionsMapPicker");
const settingsList = index.main(index.guid("MonoBehaviour/ClassicModeSettingsList.asset")).data;
const int32s = (hex) => (String(hex || "").match(/.{8}/g) || []).map((h) => Buffer.from(h, "hex").readInt32LE(0));
const setting = (ref) => {
	const d = index.main(ref.guid).data;
	const o = { key: d.m_Name, title: num(d.Title), type: num(d.Type) };
	if (d.Values) o.values = int32s(d.Values);
	if (d.ValidRange) Object.assign(o, { min: num(d.ValidRange.min), max: num(d.ValidRange.max), step: num(d.Increment), suffix: num(d.SuffixType), format: d.FormatString || null, zeroInf: num(d.ZeroIsInfinity) });
	return o;
};
packer.values.settings = {
	maps: picker.AllMapIcons.map((m) => ({ id: num(m.Name), icon: packer.sprite(m.MapIcon), image: packer.sprite(m.MapImage), name: packer.sprite(m.NameImage) })),
	mapRow: { x: num(picker.StartPosX), dx: num(picker.SpacingX), y: num(picker.MapButtonY) },
	categories: settingsList.AllCategories.map((c) => ({ name: num(c.CategoryName), settings: c.AllGameSettings.map(setting) })),
};

// The roles (scripts/roles.mjs): each one's words, look, settings, ability
// buttons and own screens, and the effects played over a player.
const roleData = extractRoles(index, packer, fonts, skeldTasks, setting);
packer.values.roles = roleData.roles;
packer.values.roleEffects = roleData.effects;
packer.warnings.push(...roleData.warnings);

const playerControl = comp(root, (c) => c.script === "PlayerControl").data;
packer.values.maxReportDistance = num(playerControl.MaxReportDistance, 3);

// The body left behind (DeadBodyA): its sprite and blood splatter, placed
// as the prefab has them, at the victim's feet plus KillAnimation.BodyOffset.
const bodyParts = (path) => {
	const p = readPrefab(index, path), root = p.objects.find((x) => !x.parent);
	return (name) => {
		const o = p.objects.find((x) => x.path === `${root.name}/${name}`);
		// Relative to the body's own position (the prefab's root sits off the origin).
		const m = [...o.m.slice(0, 4), o.m[4] - root.m[4], o.m[5] - root.m[5]];
		const anim = o.components.find((c) => c.script === "SpriteAnim")?.data?.m_defaultAnim;
		const sr = o.components.find((c) => c.type === "SpriteRenderer").data;
		return { m: m.map((v) => Math.round(v * 1e4) / 1e4), z: o.z - root.z, s: packer.sprite(sr.m_Sprite), anim: packer.anim(anim, (ref) => readAnim(index, packer, ref)) };
	};
};
const partOf = bodyParts("GameObject/DeadBodyA.prefab");
packer.values.body = { sprite: partOf("Sprite"), blood: partOf("BloodSplatter"), offset: [0.04, -0.27] };
// A Viper's victim (DeadBodyViper, NormalGameManager.deadBodyPrefab[1]): the
// same parts in acid green with the acid over it, its splash, and the
// stages it dissolves through (ViperDeadBody.dissolveAnims) before it's gone.
{
	const part = bodyParts("GameObject/DeadBodyViper.prefab"), anim = (p) => packer.anim({ guid: index.guid(p) }, (ref) => readAnim(index, packer, ref));
	packer.values.viperBody = {
		sprite: part("Sprite"), blood: part("BloodSplatter"), acid: part("Sprite/Acid"),
		stages: ["AnimationClip/ViperDeadStage1.anim", "AnimationClip/ViperDeadStage2.anim"].map(anim),
		splash: packer.sound({ guid: index.guid("AudioClip/viper_splash.ogg") }),
	};
}

// The Detective's "Near" zones on the Skeld (DetectiveLocation boxes, the
// prefab on the ship at its origin): somewhere in one and in no room is near
// its room. [room, x0, y0, x1, y1]
packer.values.detectiveZones = readPrefab(index, "GameObject/DetectiveLocationsSkeld.prefab").objects.flatMap((o) => {
	const loc = o.components.find((c) => c.script === "DetectiveLocation"), box = o.components.find((c) => c.type === "BoxCollider2D");
	if (!loc || !box) return [];
	const d = box.data, [x, y] = apply(o.m, num(d.m_Offset?.x), num(d.m_Offset?.y)), w = num(d.m_Size?.x) * Math.abs(o.m[0]) / 2, h = num(d.m_Size?.y) * Math.abs(o.m[3]) / 2;
	return [[num(loc.data.associatedRoom), ...[x - w, y - h, x + w, y + h].map((v) => Math.round(v * 1000) / 1000)]];
});

// The Influencer: its 56 images (6 offered at a time, up to 3 sent), the
// wheel they're offered on (SpiritGuidePanel) and the message its target
// sees (SpiritGuideMessage): places in pixels on a 1920 x 1080 canvas
// (CanvasScaler, matched on width), [x, y] or [x, y, degrees].
{
	const SG_BUNDLE = "AssetBundles/5b1dfd10f0e8c1fcef4efcfd17fadae9/";
	const role = readPrefab(index, "GameObject/SpiritGuideRole.prefab"), msg = readPrefab(index, SG_BUNDLE + "GameObject/SpiritGuideMessage.prefab");
	const at = (o, extra = [0, 0]) => {
		const a = o.tr?.m_AnchoredPosition, q = o.tr?.m_LocalRotation;
		const deg = q ? Math.round((2 * Math.atan2(num(q.z), num(q.w, 1)) * 180) / Math.PI * 100) / 100 : 0;
		return [num(a?.x) + extra[0], num(a?.y) + extra[1], deg];
	};
	const comp = (o, script) => o.components.find((c) => c.script === script)?.data;
	const buttons = role.objects.filter((o) => comp(o, "SpiritGuideImageButton"));
	const b0 = comp(buttons[0], "SpiritGuideImageButton"), size = num(buttons[0].tr?.m_SizeDelta?.x, 200);
	const msgRoot = msg.objects.find((o) => comp(o, "SpiritGuideReceivedMessage")), rootAt = at(msgRoot);
	const shown = msg.objects.filter((o) => comp(o, "SpiritGuideReceivedImage"));
	const image = shown[0] && shown[0].components.find((c) => c.script === "Image")?.data;
	const alpha = (c) => Math.round(num(c?.a, 1) * 1000) / 1000;
	packer.values.spirit = {
		canvas: [1920, 1080],
		imgs: Array.from({ length: 56 }, (_, i) => packer.sprite({ fileID: "21300000", guid: index.guid(SG_BUNDLE + "Sprite/sg_img_" + String(i + 1).padStart(3, "0") + ".asset") })),
		wheel: buttons.map((o) => at(o).slice(0, 2)), size,
		on: alpha(b0.selectedColor), off: alpha(b0.unselectedColor),
		select: packer.sound(b0.selectAudio), deselect: packer.sound(b0.deselectAudio),
		msg: shown.map((o) => at(o, rootAt)), msgSize: num(shown[0]?.tr?.m_SizeDelta?.x, 200), msgAlpha: alpha(image?.m_Color),
		popup: packer.sound(comp(msgRoot, "SpiritGuideReceivedMessage").popupSFX),
	};
}

// Whole clips the rebuild plays over a screen's nodes (ui.js animate):
// the Judge's gavel, the Viper's kill (its acid and the splash, under each
// crewmate's body: base path).
packer.values.clips = Object.fromEntries([["judgeGavel", "AnimationClip/JudgeGavel.anim"], ["viperKillImp", "AnimationClip/KillViper_Acid.anim"], ["viperKillVictim", "AnimationClip/KillViper_victim.anim"]].map(([k, p]) => [k, readClip(index, packer, { guid: index.guid(p) })]));

// The meeting alert's moving background (SpeedLines.mat: a lines texture
// scrolling over dark red; its shader isn't in the export, so these are its
// settings for the rebuild's own drawing).
const speed = index.main(index.guid("Material/SpeedLines.mat"))?.data?.m_SavedProperties;
if (speed) {
	const texRef = (speed.m_TexEnvs || {})._MainTex?.m_Texture;
	const c = (k) => { const v = speed.m_Colors?.[k] || {}; return [num(v.r), num(v.g), num(v.b), num(v.a, 1)].map((x) => Math.round(x * 1000) / 1000); };
	packer.values.speedLines = { tex: texRef?.guid ? packer.texture(texRef.guid) : null, base: c("_BaseColor"), line: c("_LineColor"), line2: c("_LineColor2"), speed: num(speed.m_Floats?._Speed) };
}

// The game's sounds beyond the screens' own parts, each from the field the
// game plays it from (a prefab's or a scene's AudioClip field, first one).
const texts = new Map();
const clipIn = (path, field) => {
	if (!texts.has(path)) texts.set(path, readFileSync(join(index.assets, path), "utf8"));
	const m = new RegExp(`^\\s*${field}: \\{fileID: 8300000, guid: (\\w+)`, "m").exec(texts.get(path));
	const key = m ? packer.sound({ guid: m[1] }) : null;
	if (!key) packer.warnings.push(`sound ${field} not found in ${path}`);
	return key;
};
const B = "AssetBundles/5b1dfd10f0e8c1fcef4efcfd17fadae9/";
// The other ships' ejections, by the ship's name.
{
	const mira = scriptData("GameObject/MiraExileCutscene.prefab", "MiraExileController");
	const pb = scriptData("GameObject/PbExileCutscene.prefab", "PbExileController");
	const anim = (ref) => (ref?.guid ? packer.anim(ref, (r) => readAnim(index, packer, r)) : null);
	// Polus's lava: two meshes in a waving colour (ColorWave: _Color, _Freq, _Mag, _Speed).
	const lava = readPrefab(index, "GameObject/PbExileCutscene.prefab").objects.filter((o) => /^(Yellow|Orange)$/.test(o.name)).map((o) => {
		const mf = o.components.find((c) => c.type === "MeshFilter")?.data, mr = o.components.find((c) => c.type === "MeshRenderer")?.data;
		const mat = readFileSync(join(index.assets, index.path(mr.m_Materials[0].guid)), "utf8");
		const f = (k) => num(new RegExp(k + ": (-?[0-9.e-]+)").exec(mat)?.[1]);
		const cm = /_Color: \{r: ([0-9.e-]+), g: ([0-9.e-]+), b: ([0-9.e-]+), a: ([0-9.e-]+)\}/.exec(mat);
		const color = cm ? cm.slice(1, 5).map((v) => Math.round(num(v) * 255)) : [255, 128, 0, 255];
		const mesh = readMesh(index, mf.m_Mesh, color);
		return mesh && { n: o.name, ...mesh, wave: { freq: f("_Freq"), mag: f("_Mag"), speed: f("_Speed") } };
	}).filter(Boolean);
	packer.values.exileShips = {
		MiraShip: { screen: "exileMira", duration: num(mira.Duration, 4), lerp: curve(mira.LerpCurve), text: clipIn("GameObject/MiraExileCutscene.prefab", "TextSound"), clouds: (scriptData("GameObject/MiraExileCutscene.prefab", "CloudGenerator")?.CloudImages || []).map((r) => packer.sprite(r)).filter(Boolean) },
		PolusShip: {
			screen: "exilePolus", duration: num(pb.Duration, 4), lerp: curve(pb.LerpCurve), text: clipIn("GameObject/PbExileCutscene.prefab", "TextSound"),
			splash: clipIn("GameObject/PbExileCutscene.prefab", "SplashSound"), sploosh: anim(pb.Sploosh), goodHand: packer.sprite(pb.GoodHand), badHand: packer.sprite(pb.BadHand), lava,
		},
	};
}
packer.values.sounds = {
	kill: clipIn("GameObject/Player.prefab", "KillSfx"), // PlayerControl.KillSfx (the killer hears it)
	// The kill screens (KillAnimation: music and the kill's own sound).
	killAnims: Object.fromEntries([["killStab", "KillStabAnimation"], ["killNeck", "KillNeckAnimation_0"], ["killTongue", "KillTongueAnimation_0"], ["mg_KillViperAnimation", "KillViperAnimation"]].map(([k, p]) => [k, { stinger: clipIn(`GameObject/${p}.prefab`, "Stinger"), sfx: clipIn(`GameObject/${p}.prefab`, "Sfx") }])),
	// The Viper's kill screen's own sounds (Viper_KillAnim_Helper, played by its
	// clips' events: the spit, the acid's splash, the thud): [seconds, sound].
	viperKill: [[0.1667, "acidSpitSFX"], [0.4167, "acidSplashSFX"], [1.75, "thudSFX"]].map(([t, f]) => [t, clipIn("GameObject/KillViperAnimation.prefab", f)]),
	// The Judge's gavel (JudgeGavel): spinning in, and the slam.
	judgeGavel: { spin: clipIn("GameObject/JudgeGavelAnimation.prefab", "spinAudio"), slam: clipIn("GameObject/JudgeGavelAnimation.prefab", "slamAudio") },
	emergency: clipIn("GameObject/EmergencyAnimation.prefab", "Stinger"),
	report: clipIn(B + "GameObject/ReportBodyAnimation.prefab", "Stinger"),
	vote: clipIn("GameObject/MeetingHub.prefab", "VoteSound"),
	voteLockin: clipIn("GameObject/MeetingHub.prefab", "VoteLockinSound"),
	voteEnding: clipIn("GameObject/MeetingHub.prefab", "VoteEndingSound"),
	playerDead: clipIn("GameObject/MeetingHub.prefab", "PlayerDeadSound"),
	exileText: clipIn("GameObject/SkeldExileCutscene.prefab", "TextSound"),
	exileEject: clipIn("GameObject/SkeldExileCutscene.prefab", "EjectSound"),
	intro: clipIn("GameObject/IntroCutscene.prefab", "IntroStinger"),
	roleCrew: clipIn("GameObject/CrewmateRole.prefab", "IntroSound"),
	roleImp: clipIn("GameObject/ImpostorRole.prefab", "IntroSound"),
	victoryCrew: clipIn("EndGame/EndGame.unity", "CrewStinger"),
	victoryImp: clipIn("EndGame/EndGame.unity", "ImpostorStinger"),
	victoryDisconnect: clipIn("EndGame/EndGame.unity", "DisconnectStinger"),
	taskComplete: clipIn("OnlineGame.unity", "TaskCompleteSound"),
	taskUpdate: clipIn("OnlineGame.unity", "TaskUpdateSound"),
	chat: clipIn("OnlineGame.unity", "messageSound"),
	chatWarn: clipIn("OnlineGame.unity", "warningSound"),
	gameStart: clipIn("OnlineGame.unity", "gameStartSound"),
	settingsChange: clipIn("OnlineGame.unity", "settingsChangeSound"),
	copyCode: clipIn("OnlineGame.unity", "CopyCodeSound"),
	viewOpen: clipIn("OnlineGame.unity", "lobbyViewPanelOpenSound"),
	viewClose: clipIn("OnlineGame.unity", "lobbyViewPanelCloseSound"),
	disconnect: clipIn("OnlineGame.unity", "playerDisconnectSound"),
	click: clipIn("OnlineGame.unity", "ClickSound"),
	hover: clipIn("OnlineGame.unity", "HoverSound"),
	lobbySpawn: clipIn(B + "MatchMaking/Lobby/Lobby.prefab", "SpawnSound"),
	lobbyAmbience: clipIn(B + "MatchMaking/Lobby/Lobby.prefab", "DropShipSound"),
	lobbyTheme: clipIn(B + "MatchMaking/Lobby/Lobby.prefab", "MapTheme"),
	// The ship's hum everywhere (AmbientSoundPlayer, no hit areas: MaxVolume).
	shipAmbience: clipIn(B + "Ship/SkeldShip.prefab", "AmbientSound"),
};
// Screens packed after the ships' loop (the roles' own: Shapeshifter menu,
// Detective notes, ...) went into the Skeld's list only: copy them over too.
for (const st of Object.values(shipTasks)) for (const [k, v] of Object.entries(st.minigames)) packer.values.minigames[k] ??= v;
const done = packer.finish();
console.log(`pack: ${done.textures} textures, ${done.sprites} sprites, ${Object.keys(packer.anims).length} animations, Skeld ${skeld.map.layers.length} sprites / ${skeld.map.walls.length / 4} walls / ${skeld.map.shadows.length / 4} shadow lines / ${skeld.map.doors.length} door parts`);
const { cosmetics, ...shown } = packer.values;
console.log("values", JSON.stringify(shown));
console.log(`cosmetics: ${cosmetics.hats.length} hats, ${cosmetics.visors.length} visors, ${cosmetics.skins.length} skins`);
if (done.warnings.length) console.log(`${done.warnings.length} warnings:\n  ` + [...new Set(done.warnings)].slice(0, 40).join("\n  "));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
