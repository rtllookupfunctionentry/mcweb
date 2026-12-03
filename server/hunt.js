// The secret hunt behind the Konami code (docs/SECRET-PLAN.md; table vx, migrate-53).
// Everything that would give an answer away lives here on the server: the browser
// (web/launcher/secret.js) only ever gets the logs a player has opened, the clue
// for the lock they're on, and yes/no on a guess. This file isn't served to anyone.
import { addNotice } from "./notices.js";
import { adminPerms } from "./auth.js";
import { HEAD_ADMIN_ID, fail, int, json, limit, text } from "./util.js";


const LAST = 16;
// The prize: finishing adds this game to the player's library (game_access), and it's the only way
// in. Its games row is added when the port is ready (open_to_all = 0); until then nothing shows.
export const PRIZE_GAME = "guitarhero";
export const SECRET_GAMES = new Set([PRIZE_GAME]);
const HINT_GAP = 7 * 86_400_000; // one hint a week
const PLAY_NEED = 3 * 60_000; // lock 7: this much play time in the test game
const norm = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const squash = (v) => norm(v).replace(/ /g, "");

// ---- the story: one log per lock opened (log n appears when lock n opens) ----
// I. Varga built the launcher's first version, and a 3D one called Lantern that was never shipped.
const LOGS = {
  0: ["maint/README", "Maintenance console. Most files are sealed.\nThe first password has been in the oldest note since day one.\nRead it the way you'd read a list, not a sentence."],
  1: ["maint/log-01", "Build 1 is out. One game, one page, no accounts.\nStarted something else on the side. A room you can walk around in, with the games on the walls.\nCalling it Lantern for now.\nThe rest of my notes are going to the maintenance inbox, not here."],
  3: ["maint/log-03", "Varga. Writing my name down because nobody else will remember it.\nThe old pages never got deleted. They're still on the site, just not linked from anywhere.\nEvery page here lives after the # in the address bar. Mine lived on drive b0.\nStart at the top of it and look around. Only one folder is worth reading."],
  4: ["maint/log-04", "Lantern has a color pass now. I lit it the way an evening goes.\n\n  First the sky goes orange and the sun sits low.\n  Then the dark, almost nothing in it, just black.\n  Then the small lights come out and drift.\n  Last, the green and violet curtains, right before morning.\n  (And after that, the white room with no windows.)\n\nWear them in that order and you'll see what I saw."],
  5: ["maint/log-05", "Put a copy of the old build in the library. build0.exe. It mostly doesn't run.\nIf you open it, read what survives."],
  6: ["maint/log-06", "Every build I tested Lantern against the same thing: the first game this site ever ran.\nIf it ran beside that, it ran.\nGo play it a while. The console notices."],
  7: ["maint/log-07", "Made a switch for the old look. Settings, at the bottom. Legacy mode.\nThe first page had a list of ready-made worlds. I hid a test world in it.\nIts seed was the only number I ever needed."],
  8: ["maint/log-08", "Somebody asked what you get for keeping at this. A list.\nThe card with no name, on your achievements. It reads you back to yourself.\nOldest first."],
  9: ["maint/log-09", "In the tile view, one cabinet never sat straight. Turn it over.\nThere's a second one leaning too. It's lying."],
  10: ["maint/log-10", "If you've got this far, tell them it still works. Use the feedback page. Say it plainly:\n  the room still works\nI'll know."],
  11: ["maint/log-11", "Got your message. Thank you.\nOne more thing before the last part. Say it where people can see. Put this on your status:\n  still here"],
  12: ["maint/log-12", "The last log is in two halves. I gave one half to you and the other half to whoever comes next.\nFind each other. Type: shard <their code>\nIf there's nobody, type: solo"],
  13: ["maint/log-13", "Found these on the old drive, out of order. Each one has the build it was written in.\nPut them in order and read down the first letters.\nType: timeline (to see them again)"],
  14: ["maint/log-14", "You've read everything now. Three questions, so I know you did.\nType: answer"],
  15: ["maint/log-15", "It was never broken. It ran at nine frames a second on the machines most of you use, so I put it away.\nThe site got faster since. It might run now.\nI ended every note to myself the same way. Type it.\n\nlights on."],
  16: ["maint/log-16", "You found it. Lantern isn't coming back. It was a room, and rooms are slow.\nBut the one cabinet in it that people actually played, the one with the four arrows on the floor, still works.\nI've put it in your library. Nobody gets it any other way.\n- I.V."],
};

// The DM that opens lock 2: half garbled; its capitals spell REPLAY THE TOUR.
const DM2 = "fwd from old notes ...... dRaft never sEnt ... Please ... the Launcher hAs a walkthrough ... Yours, i.varga ...... "
  + "...the oT her one ...Hm... dEcided ... sTop ... cOpy... yoU... Rest later";

// Lock 13 timeline (true order by build spells SHELVED); shown shuffled.
const TIMELINE = [
  [14, "Very hard to say what it's for, if it can't run where people are."],
  [2, "Started the room tonight. Four walls and one cabinet."],
  [21, "Decided. It goes in the drawer, not the bin."],
  [9, "Every frame counted on the Chromebook. It still dropped half of them."],
  [5, "Have the cabinets showing the real game art now."],
  [17, "Everyone else's launcher was quicker. Mine walked."],
  [11, "Lights on the whole room cost more than all the games together."],
];

const HINTS = {
  1: "The oldest note is the first patch note of the first game. Read the first letter of each line.",
  2: "The capital letters in the message aren't typos. The site has a walkthrough you can play again from Settings.",
  3: "Replay the whole tour. One step has a line that wasn't there before.",
  4: "Look at the address bar on any page: it ends in #/something. Put b0 there instead.",
  5: "Five lines, four themes. One of them isn't real. Switch between them in the order the evening goes.",
  6: "It's a game on this site. More than one fits. Only one is the right one.",
  7: "The first game this site ever ran is the first one in the patch notes. Play it for a few minutes.",
  8: "Settings, at the very bottom. The worlds list on the old page has one extra world.",
  9: "Open any game's achievements. The card with no name lists four of yours. Sort them by when you got them.",
  10: "Switch to the Tiles layout (or look closely at Classic and Row). One tile is crooked.",
  11: "Settings has a Feedback page. Send the exact sentence.",
  12: "Set your custom status to the exact words.",
  13: "Anyone at this lock has a code. Or type solo for a puzzle instead.",
  14: "Sort by the build number. Smallest first. First letter of each.",
  15: "The room's name, what it was for, and why it was put away. All three are in the logs.",
  16: "The last line of the last log.",
};

// Wrong answers that are planted on purpose (counted as traps).
const TRAPS = {
  1: { cabinet: "ACCESS DENIED. Close." },
  6: { peak: "That one climbs too. Not this one." },
  any: {
    lantern2: "ACCESS DENIED.", hunter2: "ACCESS DENIED.", password: "ACCESS DENIED.", admin: "ACCESS DENIED.", b0b0b0: "ACCESS DENIED.",
    letmein: "ACCESS DENIED.", varga1: "ACCESS DENIED.", "12345678": "ACCESS DENIED.", qwerty: "ACCESS DENIED.", arcade1: "ACCESS DENIED.",
  },
};

const ANSWERS = {
  1: (a) => squash(a) === "arcade",
  3: (a) => squash(a) === "varga" || squash(a) === "ivarga",
  6: (a) => squash(a) === "gettingoverit",
  8: (a) => squash(a) === "8104",
  10: (a) => squash(a) === "quiet",
  14: (a) => squash(a) === "shelved",
  16: (a) => norm(a) === "lights on",
};

// Lock 5: dusk to dawn.
const THEME_ORDER = ["sunset", "midnight", "starfield", "aurora"];

// Lock 13 solo: a 3x3 sliding puzzle from a stored seed, checked by replaying the moves here.
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const MOVES = { U: -3, D: 3, L: -1, R: 1 };
function slide(board, m) {
  const z = board.indexOf(0), t = z + MOVES[m];
  if (MOVES[m] === undefined || t < 0 || t > 8 || ((m === "L" || m === "R") && Math.floor(t / 3) !== Math.floor(z / 3))) return false;
  [board[z], board[t]] = [board[t], board[z]];
  return true;
}
function scrambled(seed) {
  const b = [1, 2, 3, 4, 5, 6, 7, 8, 0], r = rng(seed);
  for (let i = 0; i < 400; i++) slide(b, "UDLR"[Math.floor(r() * 4)]);
  return b;
}

const SHARD_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newShard = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => SHARD_ABC[b % SHARD_ABC.length]).join("");

async function load(c) {
  const row = await c.db.prepare("SELECT * FROM vx WHERE user_id = ?").bind(c.user.id).first();
  if (!row) return null;
  try { row.d = JSON.parse(row.data || "{}"); } catch { row.d = {}; }
  return row;
}
const save = (c, row) => c.db.prepare("UPDATE vx SET lock = ?, data = ?, lock_at = ?, hints = ?, traps = ?, hint_at = ?, finished = ?, finish_no = ?, shard = ? WHERE user_id = ?")
  .bind(row.lock, JSON.stringify(row.d), row.lock_at, row.hints, row.traps, row.hint_at, row.finished ?? null, row.finish_no ?? null, row.shard ?? null, c.user.id).run();

const systemId = async (db, name) => (await db.prepare("SELECT id FROM users WHERE name = ? AND pw_hash IS NULL AND test_of IS NOT NULL").bind(name).first())?.id || null;
async function dm(c, from, body) {
  const id = await systemId(c.db, from);
  if (!id) return;
  await c.db.prepare("INSERT INTO messages (from_id, to_id, body, created) VALUES (?, ?, ?, ?)").bind(id, c.user.id, body, c.now).run();
  c.notes.push({ ids: [c.user.id], event: { t: "dm", from } });
}

// Lock 9: the player's four oldest achievements (any game), first word of each in earn order.
// (one per distinct unlock time: progress read from a save arrives all at once with one time, and a tie
// can't be sorted. Fewer than four distinct times = "earn more".)
async function oldest4(c) {
  const rows = (await c.db.prepare("SELECT a.name, a.game, u.at FROM unlocks u JOIN achievements a ON a.game = u.game AND a.id = u.ach WHERE u.user_id = ? AND u.game != 'launcher' ORDER BY u.at, u.rowid LIMIT 400")
    .bind(c.user.id).all()).results;
  const out = [];
  for (const r of rows) if (!out.length || out[out.length - 1].at !== r.at) { out.push(r); if (out.length === 4) break; }
  return out;
}
const firstWord = (name) => norm(name).split(" ")[0] || "";

/** Steps that happen on reaching a lock (messages sent, baselines taken). */
async function enter(c, row) {
  row.lock_at = c.now;
  if (row.lock === 2) await dm(c, "lx_maint", DM2);
  if (row.lock === 6) {
    // (lx_backup: a forgotten test account with a confident wrong answer)
    await dm(c, "lx_backup", "Don't trust the maintenance account, it's been wrong before. The game you want is PEAK. Trust me.");
  }
  if (row.lock === 7) {
    const p = await c.db.prepare("SELECT total_ms FROM play_stats WHERE user_id = ? AND game = 'minecraft'").bind(c.user.id).first();
    row.d.play0 = p?.total_ms || 0;
  }
  if (row.lock === 13 && !row.shard) {
    for (let i = 0; i < 5 && !row.shard; i++) {
      const s = newShard();
      if (!(await c.db.prepare("SELECT 1 FROM vx WHERE shard = ?").bind(s).first())) row.shard = s;
    }
    row.d.seed = crypto.getRandomValues(new Uint32Array(1))[0];
  }
  if (row.lock === LAST + 1) {
    await c.db.prepare("INSERT OR REPLACE INTO game_access (user_id, game_id, allowed) VALUES (?, ?, 1)").bind(c.user.id, PRIZE_GAME).run();
  }
  if (row.lock === LAST + 1 && c.user.id === HEAD_ADMIN_ID) { row.finished = c.now; return; } // (testing: no number, no announcement)
  if (row.lock === LAST + 1) {
    const n = await c.db.prepare("SELECT COALESCE(MAX(finish_no), 0) + 1 AS n FROM vx").first();
    row.finished = c.now;
    row.finish_no = n.n;
  }
}
async function advance(c, row) {
  row.lock += 1;
  await enter(c, row);
  await save(c, row);
}

/** Checks the locks the server can see by itself (play time, feedback, status, achievements). */
async function autoCheck(c, row) {
  if (row.lock === 7) {
    const p = await c.db.prepare("SELECT total_ms FROM play_stats WHERE user_id = ? AND game = 'minecraft'").bind(c.user.id).first();
    if ((p?.total_ms || 0) - (row.d.play0 || 0) >= PLAY_NEED) return advance(c, row);
  }
  if (row.lock === 11) {
    const f = await c.db.prepare("SELECT 1 FROM feedback WHERE user_id = ? AND created >= ? AND (lower(title) LIKE '%the room still works%' OR lower(body) LIKE '%the room still works%')")
      .bind(c.user.id, row.lock_at).first();
    if (f) {
      await addNotice({ ...c, user: { id: 0 } }, [c.user.id], "vx", "I.V.: Got your message. There's a new log in the console.");
      return advance(c, row);
    }
  }
  if (row.lock === 12 && norm(c.user.note).includes("still here")) return advance(c, row);
}

/** What the browser gets: logs opened so far and the clue for this lock. Never an answer. */
async function view(c, row) {
  if (!row) return { started: false };
  const logs = [];
  for (let n = 0; n <= Math.min(row.lock - 1, LAST); n++) if (LOGS[n]) logs.push({ n, name: LOGS[n][0], text: LOGS[n][1] });
  const out = { started: true, lock: row.lock, done: row.lock > LAST, logs, hints: row.hints, traps: row.traps, started_at: row.started,
    hintIn: Math.max(0, row.hint_at + HINT_GAP - c.now), finishNo: row.finish_no || null, finished: row.finished || null };
  if (row.lock === 2 || row.lock === 3) out.tourLine = "Before any of this there was one page and one game. I. Varga made it. - from the old notes";
  if (row.lock === 5) out.themes = (row.d.themes || []).length;
  if (row.lock === 6) out.build0 = ["....ERR 0x1F ....... rEAD FAIL ..... changelog (partial):", "- climb ...... nothing but a hammer and a pot", "- every fall .. back to the start ...", "- the mountain ...... doesn't care", "- ......... a man ...... voice in the dark ... talks while you climb", ".... END OF READABLE DATA"];
  if (row.lock >= 6 && row.lock <= 6) out.build0Tile = true;
  if (row.lock === 7) {
    const p = await c.db.prepare("SELECT total_ms FROM play_stats WHERE user_id = ? AND game = 'minecraft'").bind(c.user.id).first();
    out.played = Math.min(1, ((p?.total_ms || 0) - (row.d.play0 || 0)) / PLAY_NEED);
  }
  if (row.lock >= 8) out.legacy = { name: "Lantern test (do not ship)", seed: "8104", text: "Not a world. A room. Four walls, one cabinet, the lights left on. Took it out before release." };
  if (row.lock === 9) {
    const four = await oldest4(c);
    // (shown in a mixed order: sorting them by date is the puzzle)
    out.ach = four.length < 4 ? { need: 4 - four.length } : { list: [3, 0, 2, 1].map((i) => ({ name: four[i].name })) };
  }
  if (row.lock === 10) out.tile = true;
  if (row.lock === 13) {
    out.shard = row.shard;
    if (row.d.solo) out.board = scrambled(row.d.seed);
  }
  if (row.lock === 14) out.timeline = [3, 0, 6, 1, 4, 2, 5].map((i) => ({ build: TIMELINE[i][0], text: TIMELINE[i][1] }));
  if (row.lock === 15) out.questions = ["What was the room called?", "What was it meant to do?", "Why was it put away?"];
  return out;
}

/** The head admin with no test run going: everything open, nothing counted. */
function headView(c) {
  return { started: true, head: true, lock: LAST + 1, done: true, logs: Object.keys(LOGS).map(Number).sort((a, b) => a - b).map((n) => ({ n, name: LOGS[n][0], text: LOGS[n][1] })),
    hints: 0, traps: 0, started_at: c.now, finished: c.now, finishNo: null, hintIn: 0,
    legacy: { name: "Lantern test (do not ship)", seed: "8104", text: "Not a world. A room. Four walls, one cabinet, the lights left on. Took it out before release." } };
}

async function trapped(c, row, lock, answer) {
  const word = squash(answer);
  const msg = TRAPS[lock]?.[word] || TRAPS.any[word];
  if (!msg) return null;
  row.traps += 1;
  await save(c, row);
  return msg;
}

export const huntRoutes = {
  /** The hunt as this player has it (also runs the checks the server can make by itself). */
  async vx(c) {
    let row;
    try { row = await load(c); } catch { return json({ started: false, off: true }); } // (table missing: migrate-53 not applied yet)
    if (row && row.lock <= LAST) await autoCheck(c, row);
    if (!row && c.user.id === HEAD_ADMIN_ID) return json(headView(c));
    return json({ ...(await view(c, row)), head: c.user.id === HEAD_ADMIN_ID || undefined });
  },
  /** Admin: everyone's progress. */
  async vx_admin(c) {
    const perms = await adminPerms(c.db, c.user);
    if (perms !== null && !perms.length) return fail("Admins only.", 403);
    const rows = (await c.db.prepare("SELECT u.name, v.lock, v.hints, v.traps, v.started, v.lock_at, v.finished, v.finish_no, v.data FROM vx v JOIN users u ON u.id = v.user_id "
      + "ORDER BY (v.finish_no IS NULL), v.finish_no, v.lock DESC, v.lock_at LIMIT 1000").all()).results;
    return json({ rows: rows.map((r) => { let d = {}; try { d = JSON.parse(r.data); } catch {} return { name: r.name, lock: Math.min(r.lock, LAST + 1), hints: r.hints, traps: r.traps,
      started: r.started, lockAt: r.lock_at, finished: r.finished, n: r.finish_no, solo: !!d.solo, paused: !!d.paused }; }) });
  },
  /** Head admin, for testing: jump to a lock (0 = forget my progress). */
  async vx_goto(c, body) {
    if (c.user.id !== HEAD_ADMIN_ID) return fail("Head admin only.", 403);
    const to = Math.max(0, Math.min(LAST + 1, int(body.lock)));
    if (!to) { await c.db.prepare("DELETE FROM vx WHERE user_id = ?").bind(c.user.id).run(); return json(headView(c)); }
    await c.db.prepare("INSERT OR IGNORE INTO vx (user_id, lock, data, started, lock_at) VALUES (?, 1, '{}', ?, ?)").bind(c.user.id, c.now, c.now).run();
    const row = await load(c);
    row.lock = to; row.finished = null;
    await enter(c, row);
    await save(c, row);
    return json({ ...(await view(c, row)), head: true });
  },
  /** The Konami code: starts the hunt (once). */
  async vx_start(c) {
    let row;
    try { row = await load(c); } catch { return json({ started: false, off: true }); } // (migrate-53 not applied yet)
    if (!row && c.user.id === HEAD_ADMIN_ID) return json(headView(c));
    if (!row) {
      await c.db.prepare("INSERT OR IGNORE INTO vx (user_id, lock, data, started, lock_at) VALUES (?, 1, '{}', ?, ?)").bind(c.user.id, c.now, c.now).run();
      row = await load(c);
    }
    return json(await view(c, row));
  },
  /** A typed answer for the current lock. */
  async vx_try(c, body) {
    const row = await load(c);
    if (!row || row.lock > LAST) return fail("Nothing to open.");
    if (!(await limit(c, `vx:${c.user.id}`, 30, 10 * 60_000))) return json({ ok: false, msg: "LOCKED OUT. Too many tries. Wait a few minutes." });
    const answer = text(body.answer, 200);
    // (the fake ending: a grey empty room that crashes; counted as a trap)
    if (squash(answer) === "bootlantern") { row.traps += 1; await save(c, row); return json({ ok: false, trap: true, fake: true, msg: "nice try." }); }
    const trap = await trapped(c, row, row.lock, answer);
    if (trap) return json({ ok: false, trap: true, msg: trap });
    let ok = ANSWERS[row.lock]?.(answer) || false;
    if (row.lock === 9) {
      const four = await oldest4(c);
      ok = four.length === 4 && squash(answer) === squash(four.map((r) => firstWord(r.name)).join(""));
    }
    if (row.lock === 15) {
      const [a, b, cc] = Array.isArray(body.answers) ? body.answers.map((x) => norm(text(x, 200))) : [];
      ok = !!a && a.replace(/^the /, "") === "lantern" && /\b(browse|browsing|walk|library|launcher|pick|choose|games)\b/.test(b || "")
        && /\b(slow|chromebook|chromebooks|lag|laggy|frames?|fps|speed|performance)\b/.test(cc || "");
    }
    if (!ok) return json({ ok: false, msg: "ACCESS DENIED." });
    await advance(c, row);
    return json({ ok: true, state: await view(c, row) });
  },
  /** Things the browser saw the player do: replayed the tour, opened an old address, changed theme. */
  async vx_event(c, body) {
    const row = await load(c);
    if (!row || row.lock > LAST) return json({ ok: false });
    const e = String(body.e || ""), v = text(body.v, 40);
    if (e === "addr") {
      if (v === "room2") {
        row.traps += 1; await save(c, row);
        return json({ ok: true, page: "ROOM 2 - layout draft\n\nA second room behind the first, for multiplayer. Never built. There is nothing past this page." });
      }
      if (v === "notes" && row.lock >= 4) {
        if (row.lock === 4) await advance(c, row);
        return json({ ok: true, page: "b0/notes (scanned)\n\n- the room needs color. see log.\n- don't ship until it runs on the slow machines.\n- if anyone reads this: the console is still there. it always was.", state: await view(c, row) });
      }
      return json({ ok: false });
    }
    if (e === "tour" && row.lock === 2) { await advance(c, row); return json({ ok: true, state: await view(c, row) }); }
    if (e === "theme" && row.lock === 5) {
      // (the saved palette must really be this one: the order is checked against the account, not the page)
      const pal = (() => { try { return JSON.parse(c.user.prefs || "{}").palette || "deepblue"; } catch { return ""; } })();
      if (pal !== v) return json({ ok: false });
      const seq = [...(row.d.themes || []), v].slice(-4);
      row.d.themes = seq;
      if (seq.join() === THEME_ORDER.join()) { await advance(c, row); return json({ ok: true, flash: true, state: await view(c, row) }); }
      await save(c, row);
      return json({ ok: true, state: await view(c, row) });
    }
    if (e === "fake") { row.traps += 1; await save(c, row); return json({ ok: true }); }
    return json({ ok: false });
  },
  async vx_hint(c) {
    const row = await load(c);
    if (!row || row.lock > LAST) return fail("No hint.");
    if (c.now - row.hint_at < HINT_GAP) return json({ ok: false, wait: row.hint_at + HINT_GAP - c.now });
    row.hints += 1; row.hint_at = c.now;
    await save(c, row);
    return json({ ok: true, hint: HINTS[row.lock] });
  },
  /** Lock 13 together: enter someone else's shard. Both of you get through. */
  async vx_shard(c, body) {
    const row = await load(c);
    if (!row || row.lock !== 13) return fail("Not now.");
    if (!(await limit(c, `vxshard:${c.user.id}`, 20, 3_600_000))) return fail("Too many tries. Wait a while.", 429);
    const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const other = await c.db.prepare("SELECT user_id, lock FROM vx WHERE shard = ? AND user_id != ?").bind(code, c.user.id).first();
    if (!other || other.lock < 13) return json({ ok: false, msg: "That half doesn't fit." });
    row.d.partner = other.user_id;
    await advance(c, row);
    // (the other player's half fits too: they get through on their next look, partnered with you)
    const o = await c.db.prepare("SELECT * FROM vx WHERE user_id = ?").bind(other.user_id).first();
    if (o && o.lock === 13) {
      const d = (() => { try { return JSON.parse(o.data || "{}"); } catch { return {}; } })();
      d.partner = c.user.id;
      await c.db.prepare("UPDATE vx SET lock = 14, lock_at = ?, data = ? WHERE user_id = ? AND lock = 13").bind(c.now, JSON.stringify(d), other.user_id).run();
      await addNotice({ ...c, user: { id: 0 } }, [other.user_id], "vx", "Someone found your other half. There's a new log in the console.");
    }
    return json({ ok: true, state: await view(c, row) });
  },
  /** Lock 13 alone: start the sliding puzzle, or hand in the moves that solve it. */
  async vx_solo(c, body) {
    const row = await load(c);
    if (!row || row.lock !== 13) return fail("Not now.");
    if (!row.d.solo) { row.d.solo = 1; await save(c, row); return json({ ok: true, state: await view(c, row) }); }
    const moves = String(body.moves || "").slice(0, 4000);
    const b = scrambled(row.d.seed);
    for (const m of moves) if (!slide(b, m)) return json({ ok: false, msg: "Those moves don't work." });
    if (b.join() !== "1,2,3,4,5,6,7,8,0") return json({ ok: false, msg: "Not solved." });
    await advance(c, row);
    return json({ ok: true, state: await view(c, row) });
  },
  /** Who's finished (admins) / the room's friend list (finishers only). */
  async vx_finishers(c) {
    const row = await load(c);
    if (!row?.finished) return fail("Not yet.", 403);
    const list = (await c.db.prepare("SELECT u.name, v.finish_no AS n FROM vx v JOIN users u ON u.id = v.user_id WHERE v.finish_no IS NOT NULL ORDER BY v.finish_no LIMIT 500").all()).results;
    return json({ list, partner: row.d.partner ? (await c.db.prepare("SELECT name FROM users WHERE id = ?").bind(int(row.d.partner)).first())?.name || null : null });
  },
  /** Breadcrumb for everyone: how many have opened it (404-style counter). */
  async vx_count(c) {
    try { return json({ n: (await c.db.prepare("SELECT COUNT(*) AS n FROM vx WHERE finish_no IS NOT NULL").first()).n }); } catch { return json({ n: 0 }); }
  },
  /** Leave the hunt alone: the effects on the site stop until the code is entered again. */
  async vx_pause(c, body) {
    const row = await load(c);
    if (!row) return json({ ok: true });
    row.d.paused = !!body.paused;
    await save(c, row);
    return json({ ok: true });
  },
};

/** For boot: who has finished, as {lowercase name: finish number} (core.js S.finishBadge). */
export async function huntFinishers(db) {
  try {
    const rows = (await db.prepare("SELECT u.name, v.finish_no AS n FROM vx v JOIN users u ON u.id = v.user_id WHERE v.finish_no IS NOT NULL").all()).results;
    return Object.fromEntries(rows.map((r) => [r.name.toLowerCase(), r.n]));
  } catch { return {}; }
}

/** For boot: whether this player's site should load the hunt's script (and what it needs to change). */
export async function huntBoot(db, userId) {
  if (userId === HEAD_ADMIN_ID) return { lock: LAST + 1, paused: false, head: true };
  try {
    const row = await db.prepare("SELECT lock, data FROM vx WHERE user_id = ?").bind(userId).first();
    if (!row) return null;
    const paused = (() => { try { return !!JSON.parse(row.data || "{}").paused; } catch { return false; } })();
    return { lock: row.lock, paused };
  } catch { return null; }
}
