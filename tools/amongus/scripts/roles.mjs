// The roles: RoleManager.AllRoles (in MainMenu.unity), in that order. Each
// role's prefab (a RoleBehaviour) gives its words, icons, colour, what it may
// do, its ability buttons (AbilityButtonSettings), sounds and settings, plus
// the prefabs only it uses (its screens, kill, body, arrow), packed through
// the task screens' packer. Also the effects RoleManager plays over a player
// (shapeshift, protect, vanish, appear) and the role settings' own screens.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readPrefab } from "./read-prefab.mjs";
import { readAnim } from "./anims.mjs";
import { num } from "./unity-yaml.mjs";

// RoleBehaviour's own fields (the rest are the role's).
const BASE = new Set(["Role", "StringName", "BlurbName", "BlurbNameMed", "BlurbNameLong", "RoleIconSolid", "RoleIconWhite", "RoleIconColor", "RoleScreenshot", "NameColor", "TasksCountTowardProgress", "CanUseKillButton", "CanBeKilled", "CanVent", "AffectedByLightAffectors", "MaxCount", "TeamType", "Ability", "SecondaryAbility", "DefaultGhostRole", "UseSound", "IntroSound", "AllGameSettings", "CustomKillAnimations"]);
const round = (v) => Math.round(v * 10000) / 10000;

// tasks: what extractTasks returned (screenOf, resolver); setting(ref): a
// game setting asset as the settings screen reads it.
export function extractRoles(index, packer, fonts, tasks, setting) {
	const warnings = [];
	const scene = readFileSync(join(index.assets, "MainMenu.unity"), "utf8");
	const at = scene.indexOf("\n  AllRoles:\n");
	if (at < 0) return { roles: [], effects: {}, warnings: ["RoleManager.AllRoles not found"] };
	const block = scene.slice(at, scene.indexOf("\n--- ", at));
	const refs = [...block.matchAll(/^ {2}- \{fileID: (\d+), guid: (\w+)/gm)].map((m) => ({ fileID: m[1], guid: m[2] }));
	const field = (name) => { const m = new RegExp(`^ {2}${name}: \\{fileID: (\\d+), guid: (\\w+)`, "m").exec(block); return m ? { fileID: m[1], guid: m[2] } : null; };

	const sprite = (ref) => (ref?.guid ? packer.sprite(ref) : null);
	const sound = (ref) => (ref?.guid ? packer.sound(ref) : null);
	const color = (c) => ["r", "g", "b", "a"].map((k) => round(num(c?.[k], 1)));
	// An ability button's look (AbilityButtonSettings): image, words, font.
	const button = (ref) => {
		if (!ref?.guid) return null;
		const d = index.main(ref.guid)?.data;
		if (!d) return null;
		const b = { s: sprite(d.Image), text: num(d.Text), mat: fonts.material(d.FontMaterial), type: num(d.AbilityType) };
		if (d.SecondImage?.guid) b.s2 = sprite(d.SecondImage);
		return b;
	};

	const roles = [];
	for (const ref of refs) {
		const path = index.path(ref.guid);
		if (!path) { warnings.push(`role prefab ${ref.guid} not found`); continue; }
		const p = readPrefab(index, path);
		const root = p.objects.find((o) => !o.parent);
		const c = root.components.find((x) => x.script && x.data?.Role != null);
		if (!c) { warnings.push(`${path}: no RoleBehaviour`); continue; }
		const d = c.data;
		const rel = (o) => (o === root ? "" : o.path.slice(root.path.length + 1));
		const { value } = tasks.resolver(p, rel);
		const r = {
			id: num(d.Role), key: root.name.replace(/Role$/, ""), script: c.script,
			name: num(d.StringName), blurb: num(d.BlurbName), blurbMed: num(d.BlurbNameMed), blurbLong: num(d.BlurbNameLong),
			icon: { solid: sprite(d.RoleIconSolid), white: sprite(d.RoleIconWhite), color: sprite(d.RoleIconColor) }, shot: sprite(d.RoleScreenshot),
			color: color(d.NameColor), team: num(d.TeamType), max: num(d.MaxCount, 15), ghost: num(d.DefaultGhostRole),
			tasks: d.TasksCountTowardProgress === "1", kill: d.CanUseKillButton === "1", killable: d.CanBeKilled === "1", vent: d.CanVent === "1", light: d.AffectedByLightAffectors === "1",
			ability: button(d.Ability), ability2: button(d.SecondaryAbility),
			use: sound(d.UseSound), intro: sound(d.IntroSound),
			settings: (d.AllGameSettings || []).filter((s) => s?.guid).map(setting),
			kills: (d.CustomKillAnimations || []).map((k) => value(k)?.screen).filter(Boolean),
		};
		// The role's own fields: sounds, prefabs (as screens), numbers, sprites.
		const own = {};
		for (const [k, v] of Object.entries(d)) if (!BASE.has(k) && !/^m_/.test(k)) own[k] = value(v);
		if (Object.keys(own).length) r.f = own;
		roles.push(r);
	}

	// The effects (RoleEffectAnimation prefabs): where over the player, the
	// animation and its sound.
	const effects = {};
	for (const name of ["shapeshiftAnim", "protectAnim", "protectLoopAnim", "vanish_ChargeAnim", "vanish_PoofAnim", "appear_PoofAnim"]) {
		const ref = field(name), path = ref && index.path(ref.guid);
		if (!path) { warnings.push(`RoleManager.${name} not found`); continue; }
		const p = readPrefab(index, path);
		const root = p.objects.find((o) => !o.parent);
		const e = root.components.find((x) => x.script === "RoleEffectAnimation")?.data;
		const sr = root.components.find((x) => x.type === "SpriteRenderer")?.data;
		effects[name.replace(/Anim$/, "")] = {
			type: num(e?.effectType), m: root.m.map(round), z: round(root.z || 0),
			anim: e?.Clip?.guid ? packer.anim(e.Clip, (r) => readAnim(index, packer, r)) : null,
			s: sr ? sprite(sr.m_Sprite) : null, sound: sound(e?.UseSound),
		};
	}
	return { roles, effects, warnings };
}
