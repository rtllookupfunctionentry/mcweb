// Among Us rebuild: the game frame. Menu -> lobby (the dropship, everyone
// walking around, invite code, Start) -> The Skeld: roles, tasks, kills,
// bodies, meetings and votes, the map, sabotage and vents (match.js). How it
// works and what is still guessed: docs/AMONGUS_REBUILD.md.
import { Gfx } from "./gfx.js";
import { loadAssets } from "./assets.js";
import { Input } from "./input.js";
import { World } from "./world.js";
import { Player, Painter, COLORS } from "./players.js";
import { Session, cleanName } from "./session.js";
import { Hud } from "./hud.js";
import { loadFonts } from "./text.js";
import { MeetingScreen } from "./meeting.js";
import { Match, loadScreens } from "./match.js";
import { LobbyUi } from "./lobbyui.js";
import { hoverSounds } from "./ui.js";
import { Customize } from "./customize.js";
import { GameSettings } from "./gamesettings.js";
import { Chat, CHAT_MAX, CHAT_GAP_MS } from "./chat.js";
import { GameMenu } from "./menu.js";
import { Task, allTasks, setNames } from "./tasks.js";
import { openMinigame } from "./minigame.js";
import { Sounds } from "./sound.js";
import { ShipSounds } from "./ambience.js";
import { Cosmetics } from "./cosmetics.js";

const canvas = document.getElementById("game");
const status = document.getElementById("status");
const gfx = new Gfx(canvas);
const say = (t) => { status.textContent = t || ""; };
const params = new URLSearchParams(location.search);
const debug = params.has("debug");
// On the site, the game page (../amongus.js) that holds this frame: the
// account's name, and what to tell it.
const site = (() => { try { return parent !== window ? parent.AmongUsHost || null : null; } catch { return null; } })();

const STEP = 1 / 60;

// Name, colour and what you wear are remembered in this browser.
const saved = {
	get(k, d) { try { return localStorage.getItem("amongus." + k) ?? d; } catch { return d; } },
	set(k, v) { try { localStorage.setItem("amongus." + k, String(v)); } catch { } },
};

async function main() {
	say("Loading…");
	const A = await loadAssets(gfx, (p) => say(`Loading… ${Math.round(p * 100)}%`));
	const V = A.manifest.values || {};
	setNames(V); // rooms' and tasks' names on every ship
	const sounds = new Sounds(A);
	sounds.preload([A.manifest.values.sounds?.lobbyTheme]);
	const sound = (k, o) => sounds.play(k, o), stopSound = (k) => sounds.stop(k);
	const maps = {};
	const mapData = async (id) => (maps[id] ||= await A.json(A.manifest.maps[id]));
	await Promise.all(Object.keys(A.manifest.maps).map(mapData));
	const fonts = await loadFonts(A);
	const ui = { A, gfx, fonts, sound, stopSound }; // what the game's screens draw (and sound) with
	const shipSounds = new ShipSounds(sounds, A);
	const screens = await loadScreens(ui);
	const lobbyUi = await LobbyUi.load(ui);
	const wardrobe = await Customize.load(ui);
	const gameSettings = await GameSettings.load(ui);
	const chat = await Chat.load(ui);
	chat.set({ visible: false, onSend: (text) => session?.ask({ t: "chat", text }) });
	const gameMenu = await GameMenu.load(ui);
	gameMenu.set({ visible: false, onLeave: () => toMenu(), onMap: () => match?.toggleMap(), sounds });
	// Colours the other players have (they can't be picked).
	const taken = () => session.players.filter((p) => p.id !== session.me).map((p) => p.color);
	const painter = new Painter(gfx, A);
	const hud = new Hud(A);
	const input = new Input(canvas);
	const speed = V.speed ?? 2.5, radius = V.colliderRadius ?? 0.1564, feet = V.colliderOffsetY ?? -0.2545;
	let match = null; // the round being played
	// The end screen stays up over the lobby until Play Again; pressed before
	// the host is back in the lobby, it waits for that.
	let backToLobby = false;
	const playAgain = () => {
		if (match) { backToLobby = true; screens.end.buttons = false; }
		else screens.end.close();
	};

	let world = new World(A, maps.lobby);
	let session = null;
	let canMove = false;
	const cosmetics = Cosmetics.of(A);
	const savedLook = () => { try { return JSON.parse(saved.get("look", "{}")); } catch { return {}; } };
	const me = new Player(0, cleanName(saved.get("name", "") || site?.account?.name), Number(saved.get("color", 0)) % COLORS.length, cosmetics.clean(savedLook()));
	const others = new Map(); // id -> Player
	const cam = { x: 0, y: 0 };

	// Puts this page's crewmate on a map at spawn point k of n.
	const enter = (id, k, n) => {
		const map = maps[id] || maps.skeld;
		// A ship's own task lists and ship values (the pack's are The Skeld's).
		if (map.tasks) Object.assign(V, { tasks: map.tasks, ship: map.ship, taskArrow: map.taskArrow ?? V.taskArrow });
		world = new World(A, map);
		[me.x, me.y] = world.spawnAt(k, n);
		me.hop++;
		me.moving = false;
		cam.x = me.x; cam.y = me.y;
		for (const p of others.values()) p.snaps.length = 0;
	};

	const toMenu = (message) => {
		session?.leave();
		session = null;
		match = null;
		sounds.stopAll();
		shipSounds.reset();
		heardRoster = false;
		screens.end.close();
		lobbyUi.close();
		wardrobe.close();
		gameSettings.close();
		chat.clear();
		gameMenu.set({ visible: false });
		others.clear();
		canMove = false;
		world = new World(A, maps.lobby);
		cam.x = 0; cam.y = 0.4;
		hud.showMenu({ name: me.name === "Player" ? "" : me.name, code: params.get("code"), onHost: host, onJoin: join });
		if (message) hud.menuStatus(message, true);
	};

	let heardRoster = false; // (the players already there when you join don't pop in)
	const lobby = () => {
		const mine = session.roster.get(session.me);
		enter("lobby", mine?.slot ?? 0, 1);
		sound(V.sounds?.lobbySpawn);
		canMove = true;
		document.activeElement?.blur?.(); // out of the name/code boxes, so keys walk
		canvas.focus();
		hud.showLobby();
		lobbyUi.start({
			code: session.code, isHost: session.isHost,
			onStart: () => session.startCountdown(),
			onCustomize: () => wardrobe.open({
				color: me.color, look: me.look, taken: taken(),
				onPick: (c) => { saved.set("color", c); session.pickColor(c); },
				onLook: (look) => { saved.set("look", JSON.stringify(look)); me.look = look; session.pickLook(look); },
			}),
			onSettings: () => session.isHost && gameSettings.open({ settings: session.settings, onChange: (s) => session.setSettings(s) }),
		});
		syncLobby();
	};

	const syncLobby = () => {
		if (!session) return;
		wardrobe.update({ color: me.color, look: me.look, taken: taken() });
		lobbyUi.update({ roster: session.players, host: 0, canStart: session.canStart, settings: session.settings });
	};

	// The host passes chat on: anyone's in the lobby and in meetings; while
	// playing only ghosts', and ghosts' words go only to ghosts.
	const chatAt = new Map(); // id -> when they last wrote
	const relayChat = (id, m) => {
		const text = String(m.text || "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, CHAT_MAX);
		const now = performance.now(), rules = match?.rules;
		const dead = (q) => !!rules?.players.get(q)?.dead;
		if (!text || !session.roster.has(id) || now - (chatAt.get(id) ?? -Infinity) < CHAT_GAP_MS - 250) return;
		if (rules && !dead(id) && !["discussion", "voting", "results"].includes(rules.phase)) return;
		chatAt.set(id, now);
		const msg = { t: "chat", from: id, text, dead: dead(id) };
		for (const p of session.players) if (!msg.dead || dead(p.id)) session.tell(p.id, msg);
	};
	const showChat = (m) => {
		const p = session?.roster.get(m.from);
		if (p) chat.add({ name: p.name, color: p.color, look: p.look, text: String(m.text || ""), dead: !!m.dead, mine: m.from === session.me, imp: !!match?.imp && match.mates.has(m.from) });
	};

	const hooks = {
		minPlayers: () => (debug ? 1 : V.minPlayers ?? 4),
		clean: (look) => cosmetics.clean(look),
		roster(list) {
			const ids = new Set(list.map((p) => p.id));
			for (const id of others.keys()) if (!ids.has(id)) { others.delete(id); sound(V.sounds?.disconnect); }
			for (const p of list) {
				if (p.id === session?.me) { me.name = p.name; me.color = p.color; me.look = cosmetics.clean(p.look); continue; }
				if (!others.has(p.id) && !match && heardRoster) sound(V.sounds?.lobbySpawn); // LobbyBehaviour.SpawnSound
				const o = others.get(p.id) || others.set(p.id, new Player(p.id, p.name, p.color)).get(p.id);
				o.name = p.name;
				o.color = p.color;
				o.look = cosmetics.clean(p.look);
			}
			heardRoster = true;
			syncLobby();
		},
		pos(id, now, x, y, flip, moving, hop) { others.get(id)?.heard(now, x, y, flip, moving, hop); },
		countdown(s) {
			// The start timer's clip runs with the count (GameStartManager.gameStartSound).
			if (s && !lobbyUi.countEnds) sound(V.sounds?.gameStart);
			else if (!s) stopSound(V.sounds?.gameStart);
			lobbyUi.countdown(s);
			syncLobby();
		},
		settings(s) {
			if (session && !session.isHost && !match) sound(V.sounds?.settingsChange); // the host changed something
			gameSettings.update(s);
			syncLobby();
		},
		welcome() { if (session.phase === "lobby") lobby(); else toMenu("That lobby is in a game right now."); },
		start(map, order) {
			const k = Math.max(0, order.indexOf(session.me));
			enter(map, k, order.length);
			me.dead = false;
			backToLobby = false;
			lobbyUi.close();
			wardrobe.close();
			gameSettings.close();
			chat.clear();
			match = new Match({ session, settings: session.settings, chat, me, others, world, cam, ui, screens, painter, feet, sound, stopSound, toast: (t) => hud.toast(t), onPlayAgain: playAgain, onQuit: () => toMenu() }, session.players);
			hud.showGame();
		},
		end() {
			match = null;
			sounds.stopAll();
			shipSounds.reset();
			chat.clear();
			me.dead = false;
			if (backToLobby || !screens.end.on) screens.end.close();
			backToLobby = false;
			lobby();
		},
		game(m) { if (m.t === "chat") showChat(m); else match?.message(m); },
		request(id, m) { if (m.t === "chat") relayChat(id, m); else match?.rules?.from(id, m); },
		gone(id) { match?.rules?.left(id); },
		left(reason) { toMenu(reason); },
	};

	// Hosting or joining: one at a time from the menu.
	let opening = false;
	const open = async (text, make) => {
		if (opening || session) return null;
		opening = true;
		saved.set("name", me.name);
		hud.menuBusy(true, text);
		try {
			return (session = await make());
		} catch (e) {
			hud.menuBusy(false);
			hud.menuStatus(e.message, true);
			return null;
		} finally {
			opening = false;
		}
	};
	async function host(name) {
		me.name = cleanName(name);
		if (await open("Opening a lobby…", () => Session.host(me.name, me.color, me.look, hooks))) lobby();
	}
	async function join(code, name) {
		me.name = cleanName(name);
		if (await open(`Joining ${code}…`, () => Session.join(code, me.name, me.color, me.look, hooks))) hud.menuStatus("Joined. Waiting for the host…");
	}

	// Debug: one of the game's screens on its own, with made-up players: ?screen=meeting
	let preview = null;
	const L = cosmetics.lists, demoLook = (k) => ({ hat: L.hat[(k * 7 + 3) % L.hat.length]?.id, visor: L.visor[k % L.visor.length]?.id, skin: L.skin[(k * 3 + 1) % L.skin.length]?.id });
	if (debug && params.get("screen") === "meeting") {
		preview = await MeetingScreen.load(ui);
		const names = ["Red", "Blue", "Lime", "Pink", "Orange", "Yellow", "Black", "White", "Purple", "Cyan"];
		const players = names.map((name, k) => ({ id: k, name, color: [0, 1, 11, 3, 4, 5, 6, 7, 8, 10][k], look: demoLook(k), dead: k === 6 || k === 8, red: k === 2 }));
		preview.start({ players, me: 0, caller: 3, iAmDead: false, onVote: (v) => console.log("vote", v) });
		preview.setPhase(params.get("phase") || "voting");
		preview.setTimer(87);
		for (const k of [1, 4]) preview.hasVoted(k);
		if (params.get("phase") === "results") preview.showResults([[0, 2], [1, 2], [3, 2], [4, -1], [5, 1], [7, 2], [9, -1]]);
	}
	// ?screen=intro|alert|report|exile|end (&imp, &lost): a cutscene on a loop.
	const cut = debug && { intro: "intro", alert: "alert", report: "alert", exile: "exile", end: "end" }[params.get("screen")];
	if (cut) {
		const sc = screens[cut], imp = params.has("imp"), names = ["Matt", "Bluey", "Limey", "Pinky", "Orange", "Yellow", "Black", "White", "Purple", "Cyan"];
		const team = [1, 0, 11, 3, 4, 5, 6, 7, 8, 10].map((color, k) => ({ color, look: demoLook(k), name: names[k], ghost: k === 3 || k === 6, imp: imp && k < 2 }));
		const run = () => {
			if (cut === "intro") sc.start({ team: imp ? team.slice(0, 2) : team, imp, count: imp ? 2 : 1, length: 7 });
			else if (cut === "alert") sc.start({ report: params.get("screen") === "report", color: 1, length: 3 });
			else if (cut === "exile") sc.start({ player: { color: 0, look: demoLook(1) }, text: "Matt was The Impostor.", sub: "0 Impostors remain.", length: 8, ship: params.get("ship") || "SkeldShip" });
			else sc.start({ won: !params.has("lost"), crew: !imp, winners: imp ? team.slice(0, 2) : team.slice(0, 8), onPlayAgain: () => console.log("play again"), onQuit: () => console.log("quit") });
		};
		run();
		let at = performance.now();
		preview = { click: (x, y) => sc.click?.(x, y) ?? true, draw() { const now = performance.now(); sc.step(Math.min(0.1, (now - at) / 1000)); at = now; if (!sc.on || (cut === "end" && sc.t > 12)) run(); sc.draw(); } };
		globalThis.auCut = sc;
	}

	// ?mg=WireMinigame: a task's screen on its own, over The Skeld, again
	// each time it closes (&step=1: a later step).
	const mgKey = debug && params.get("mg");
	// The ship it's on (&solo=mira, or the first with that screen).
	const has = (m) => [...m.tasks.common, ...m.tasks.long, ...m.tasks.short].some((t) => [t.mg, V.minigames[t.mg]?.f?.DistributePrefab?.screen, V.minigames[t.mg]?.f?.ReceivePrefab?.screen].includes(mgKey))
		|| (m.ship?.special || []).some((t) => t.mg === mgKey) || (m.systems || []).some((u) => u.mg === mgKey);
	const mgShip = mgKey && (params.get("solo") || Object.keys(maps).find((id) => maps[id].tasks && has(maps[id])) || "skeld");
	if (mgKey) {
		enter(mgShip, 0, 1); // its task lists and ship values
		const def = allTasks(V).find((t) => t.mg === mgKey || (V.minigames[t.mg]?.f?.DistributePrefab?.screen === mgKey && !+params.get("step")) || (V.minigames[t.mg]?.f?.ReceivePrefab?.screen === mgKey && +params.get("step")));
		const mgApp = { ui, me, sound, stopSound, stepDone: (t, done) => console.log("task step", t?.step, done), closed: () => setTimeout(run, 600) };
		// Security's screen: the ship as its cameras see it (&comms: static).
		Object.defineProperty(mgApp, "world", { get: () => world });
		Object.assign(mgApp, { drawWorld: (g) => { world?.draw(g); painter.draw(me); }, camsOn: (on) => console.log("cams", on), cleanVent: (v, on) => console.log("clean", v, on) });
		// The emergency button's screen (&left=0, &wait=15, &crisis).
		Object.assign(mgApp, { emergency: () => ({ name: me.name || "Player", left: params.has("left") ? +params.get("left") : 1, wait: +params.get("wait") || 0, crisis: params.has("crisis") }), callMeeting: () => console.log("meeting called") });
		if (params.has("comms")) mgApp.sab = { k: "comms", comms: true };
		// A sabotage's screen: a made-up sabotage on, fixed here as the host would.
		const special = (V.ship?.special || []).find((t) => t.mg === mgKey);
		if (special) {
			const k = { 16: "reactor", 17: "lights", 19: "comms", 20: "o2" }[special.type];
			const ex = 21, sab = (mgApp.sab = { k, sw: ex ^ 13, ex, code: 4217, pads: [], hands: [], level: 0.3 });
			mgApp.fix = (m) => {
				console.log("fix", JSON.stringify(m));
				if (k === "reactor" && m.on) setTimeout(() => { if (sab.k) sab.k = null; }, 2000); // a second user joins
				else if (k === "o2" && m.code === sab.code) sab.pads.push(m.c);
				else if (k === "comms") sab.k = null;
			};
			mgApp.closed = () => setTimeout(() => { Object.assign(sab, { k, sw: ex ^ 13, pads: [] }); run(); }, 600);
		}
		const run = async () => {
			const task = def ? new Task(def, 0, maps[mgShip].consoles || []) : null;
			if (task) for (let k = +params.get("step") || 0; k > 0; k--) task.next();
			preview.g = await openMinigame(mgApp, def?.mg || mgKey, task, task?.consoleNow(maps[mgShip].consoles || [])?.id ?? 0);
			if (!preview.g) say("No such task screen built: " + mgKey);
		};
		let at = performance.now();
		preview = {
			g: null,
			click: (x, y) => preview.g?.down(x, y) ?? true,
			move: (x, y) => preview.g?.move(x, y),
			up: () => preview.g?.up(),
			draw() {
				const now = performance.now(), dt = Math.min(0.1, (now - at) / 1000), t = preview.g?.task;
				at = now;
				if (t?.timer > 0) t.timer = Math.max(0, t.timer - dt); // as the match runs task timers
				preview.g?.step(dt);
				preview.g?.draw();
			},
		};
		run();
	}

	say("");
	if (params.has("solo") || mgKey) {
		// Walk a map alone, no menu (testing): ?solo=skeld
		enter(mgShip || params.get("solo") || "skeld", 0, 1);
		// &at=x,y: start there instead (testing a spot on the ship).
		const at = params.get("at")?.split(",").map(Number);
		if (at?.length === 2 && at.every(Number.isFinite)) { [me.x, me.y] = at; cam.x = me.x; cam.y = me.y; }
		canMove = true;
	} else toMenu();
	canvas.focus();
	// For the page's Quit: are others playing in this lobby?
	globalThis.amongUsState = () => ({ hosting: !!session?.isHost, code: session?.code || null, players: session ? session.players.length : 0, playing: !!match });
	// The site's Join buttons (Looking for Group, friends, invites): join that lobby from the menu.
	globalThis.amongUsJoin = (code) => {
		if (session || match || opening || !code) return false;
		join(String(code).toUpperCase(), me.name);
		return true;
	};
	site?.started?.();
	if (site?.joinCode && !params.has("solo") && !mgKey) globalThis.amongUsJoin(site.joinCode);

	// Clicks and keys go to the round first (HUD buttons, the meeting).
	input.onPress = (px, py) => {
		const [x, y] = gfx.toHud(px, py);
		if (preview) return preview.click(x, y);
		if (gameMenu.open) return gameMenu.click(x, y);
		if (chat.click(x, y) || gameMenu.click(x, y)) return true;
		if (!match && screens.end.on) return screens.end.click(x, y);
		if (!match && gameSettings.on) return gameSettings.click(x, y);
		if (!match && wardrobe.on) return wardrobe.click(x, y);
		if (!match && lobbyUi.on) return lobbyUi.click(x, y);
		return !!match?.click(x, y);
	};
	// Escape shuts whatever is open over the game, else opens the menu.
	input.onKey = (code) => {
		if (gameMenu.open) return code === "Escape" ? gameMenu.key(code) : true;
		if (match) return !!match.key(code) || gameMenu.key(code);
		return !screens.end.on && (gameSettings.key(code) || wardrobe.key(code) || lobbyUi.key(code) || gameMenu.key(code));
	};
	input.onMove = (px, py) => hoverSounds(sound, () => {
		const [x, y] = gfx.toHud(px, py);
		preview?.move?.(x, y);
		match?.pointerMove(x, y);
		gameMenu.hover(x, y);
		chat.hover(x, y);
		if (gameSettings.on) gameSettings.hover(x, y);
		else if (wardrobe.on) wardrobe.hover(x, y);
		else lobbyUi.hover(x, y);
	});
	input.onRelease = () => { gameMenu.release(); gameSettings.release(); wardrobe.release(); lobbyUi.release(); chat.release(); match?.pointerUp(); preview?.up?.(); };
	input.onWheel = (px, py, dy) => chat.wheel(dy) || (!match && (gameSettings.on ? gameSettings.wheel(...gfx.toHud(px, py), dy) : wardrobe.on ? wardrobe.wheel(...gfx.toHud(px, py), dy) : lobbyUi.wheel(dy)));

	let last = performance.now(), acc = 0, fps = 0, frames = 0, fpsAt = last;
	if (debug) globalThis.au = { me, others, cam, get world() { return world; }, get session() { return session; }, get match() { return match; }, get preview() { return preview; }, A, gfx, hud, screens, lobbyUi, wardrobe, gameSettings, chat, gameMenu, sounds, shipSounds };
	function frame(now) {
		const dt = Math.min(0.25, (now - last) / 1000);
		acc += dt;
		last = now;
		while (acc >= STEP) {
			acc -= STEP;
			const walking = canMove && !chat.open && !gameMenu.open && (match ? match.canMove : !screens.end.on && !wardrobe.on && !gameSettings.on);
			const [dx, dy] = walking ? input.direction(me.x - cam.x, me.y - cam.y, gfx.view) : [0, 0];
			me.moving = dx !== 0 || dy !== 0;
			if (me.moving) {
				if (dx) me.flip = dx < 0;
				// Ghosts float through walls, a little faster.
				const v = (me.dead ? V.ghostSpeed ?? 3 : speed) * (match?.s.speed ?? 1) * STEP;
				if (me.dead) { me.x += dx * v; me.y += dy * v; }
				else {
					const [nx, ny] = world.walls.move(me.x, me.y + feet, radius, dx * v, dy * v);
					me.x = nx;
					me.y = ny - feet;
				}
			}
			me.t += STEP;
			world.step(STEP);
			// The camera eases after the player, like the game's follower camera.
			if (canMove) {
				cam.x += (me.x - cam.x) * 0.15;
				cam.y += (me.y - cam.y) * 0.15;
			}
		}
		for (const p of others.values()) p.follow(now, dt);
		sounds.listener = [me.x, me.y + feet];
		session?.tick(now, me);
		match?.step(dt);
		// The ship's hum, rooms' hums, footsteps and engines; the dropship's hum.
		const where = match ? (match.phase === "play" ? "ship" : null) : session && !screens.end.on && !preview ? "lobby" : null;
		shipSounds.update(dt, { world, me, feet, where });
		if (!match) screens.end.step(dt);

		const dark = !!world.map.light;
		gfx.begin(cam.x, cam.y, 3);
		world.draw(gfx);
		if (match) match.drawWorld(gfx, dark);
		else {
			if (session || canMove) painter.draw(me);
			for (const p of others.values()) if (p.snaps.length) painter.draw(p, { seen: dark });
		}
		const lightR = match ? match.lightRadius() : dark ? world.map.light.max : null;
		if (dark && lightR != null) gfx.setVision(me.x, me.y + feet, world.shadows.vision(me.x, me.y + feet, lightR), world.map.shadowColor || [0, 0, 0, 0.75]);
		match?.drawHud();
		if (!match && !screens.end.on && session) {
			lobbyUi.reach(me.x, me.y + feet, session.isHost);
			if (gameSettings.on) gameSettings.draw(); // these cover the lobby's screen
			else if (wardrobe.on) wardrobe.draw();
			else lobbyUi.draw();
		}
		chat.set({ visible: !!session && !screens.end.on && !gameSettings.on && !wardrobe.on && (match ? match.canChat : true) });
		chat.draw();
		gameMenu.set({ visible: !!session && !screens.end.on && !gameSettings.on && !wardrobe.on && (match ? match.hudShown : true), chat: chat.visible, map:!!match && ((match.phase === "play" && !screens.kill.on) || screens.meeting.open), mapOpen: !!match?.map.on });
		gameMenu.draw();
		if (!match) screens.end.draw();
		hud.root.style.visibility = screens.end.on ? "hidden" : "";
		preview?.draw();
		if (params.has("walls")) {
			gfx.lines(world.walls.segs, [1, 0.2, 0.2, 1]);
			gfx.lines(world.shadows.segs, [0.3, 0.6, 1, 1]);
		}
		gfx.flush();
		frames++;
		if (now - fpsAt > 1000) { fps = frames; frames = 0; fpsAt = now; }
		if (debug) say(`${fps} fps · ${me.x.toFixed(2)}, ${me.y.toFixed(2)}${session ? ` · ${session.isHost ? "host" : "rtt " + session.room.rtt()} · ${others.size + 1} here` : ""}`);
		requestAnimationFrame(frame);
	}
	requestAnimationFrame(frame);
}

main().catch((e) => { console.error(e); say("Couldn't start: " + e.message); site?.failed?.(e.message); });
