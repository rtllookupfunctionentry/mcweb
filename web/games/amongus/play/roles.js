// The roles (RoleManager.AllRoles: values.roles, read from the game's role
// prefabs), the host's settings for them and who gets which.
//
// settings.roles: { [role key]: [how many, % chance] } (missing: none);
// each role's own settings are kept by the game's names (ROLE_OPTIONS).

// A role's team (RoleBehaviour.TeamType).
export const CREW = 0, IMPOSTORS = 1;
// The roles' settings and their defaults (RoleOptions), by the game's names.
export const ROLE_OPTIONS = {
	ScientistCooldown: 15, ScientistBatteryCharge: 5,
	EngineerCooldown: 30, EngineerInVentCooldown: 15,
	GuardianAngelCooldown: 60, GuardianAngelDuration: 10, GuardianAngelImpostorSeeProtect: false,
	ShapeshifterLeaveSkin: false, ShapeshifterDuration: 30, ShapeshifterCooldown: 10,
	NoisemakerImpostorAlert: true, NoisemakerAlertDuration: 10,
	PhantomDuration: 30, PhantomCooldown: 15,
	TrackerCooldown: 15, TrackerDelay: 1, TrackerDuration: 30,
	ViperDissolveTime: 15,
	DetectiveSuspectLimit: 3,
	JudgeTaskRequirement: 50,
	SpiritGuideCooldown: 20,
};
// Each role's ability cooldown setting (seconds).
export const COOLDOWNS = {
	Engineer: "EngineerCooldown", Scientist: "ScientistCooldown", GuardianAngel: "GuardianAngelCooldown", Shapeshifter: "ShapeshifterCooldown",
	Phantom: "PhantomCooldown", Tracker: "TrackerCooldown", SpiritGuide: "SpiritGuideCooldown",
};
// After the intro abilities wait as the first kill does (10 s, or less if
// that's their cooldown); after a meeting, their whole cooldown.
export const FIRST_COOLDOWN = 10;
export function roundCooldown(settings, role, first) {
	const secs = settings[COOLDOWNS[role]] ?? 0;
	return first ? Math.min(FIRST_COOLDOWN, secs) : secs;
}
// The Detective's Interrogate waits this long after a meeting (fixed).
export const INTERROGATE_AFTER_MEETING = 10;
// The ghost roles a crewmate can get on dying (Guardian Angel, Influencer), in AllRoles order.
export const ghostRolesOf = (V) => settableRoles(V).filter(isGhostRole);

// A role's # of Role and % Chance (RoleOptionSetting): their ranges and steps.
export const COUNT = { max: 15 }, CHANCE = { step: 10, max: 100 };
// A role a player gets on dying rather than at the start (Guardian Angel,
// Influencer): its own ghost role.
export const isGhostRole = (r) => r.ghost === r.id;

const byKey = new WeakMap();
// A role by its key (e.g. "Engineer"), from the pack's values.
export function roleOf(V, key) {
	let m = byKey.get(V);
	if (!m) byKey.set(V, (m = new Map((V.roles || []).map((r) => [r.key, r]))));
	return m.get(key) || null;
}

// The roles the host can turn on, as the Roles tab lists them: the crew's,
// then the impostors', each in AllRoles order.
export function settableRoles(V) {
	const rs = (V.roles || []).filter((r) => r.settings?.length);
	return [...rs.filter((r) => r.team === CREW), ...rs.filter((r) => r.team === IMPOSTORS)];
}

export const quotaOf = (settings, key) => settings.roles?.[key] || [0, 0];

// Who gets which role (RoleManager.SelectRoles), team by team: each role
// once per its # of Role, every copy at its % chance (a sure one before the
// rest), each to a player of that team still without one; the others keep
// the team's plain role. Ghost roles wait for a death. players: [[id, imp]].
export function selectRoles(V, settings, players, rand = Math.random) {
	const out = new Map();
	for (const team of [CREW, IMPOSTORS]) {
		const free = [...players].filter(([, imp]) => (team === IMPOSTORS) === imp).map(([id]) => id);
		const sure = [], maybe = [];
		for (const r of settableRoles(V)) {
			if (r.team !== team || isGhostRole(r)) continue;
			const [n, chance] = quotaOf(settings, r.key);
			for (let i = 0; i < n; i++) {
				if (chance >= 100) sure.push(r.key);
				else if (chance > 0 && rand() * 100 < chance) maybe.push(r.key);
			}
		}
		for (const list of [sure, maybe]) {
			while (list.length && free.length) {
				const key = list.splice(Math.floor(rand() * list.length), 1)[0];
				out.set(free.splice(Math.floor(rand() * free.length), 1)[0], key);
			}
		}
		for (const id of free) out.set(id, team === IMPOSTORS ? "Impostor" : "Crewmate");
	}
	return out;
}
