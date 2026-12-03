// Player-hosted Minecraft servers: vanilla Java, each run on its host's own PC by
// the host kit (web/launcher/hostkit/).
//
// The same shape as the owner's Java server (mcserver.js), one per row of
// hosted_servers instead of one built into the site:
//   - the PC has no open ports; it runs a Cloudflare quick tunnel and checks in
//     with its address, signed with a key pair it made when it was linked;
//   - the game dials s<code>.play.mcweb; the Java socket route (mcserver.js)
//     sees that name and comes here;
//   - who may see or join a server is decided here, on every list and every join,
//     and a join carries a one-time ticket that the PC trades for the account name.
// Horizon has no player hosting (the owner's call): The Sequel (hzserver.js) is
// its server and shares nothing with this.
import { accountBlock, adminPerms } from "./auth.js";
import { HEAD_ADMIN_ID, audit, avatarUrl, fail, gameName, int, json, limit, randomKey, sameHex, setting, sha256, userByName } from "./util.js";

export const HOSTED_HOST = /^s([a-z0-9]{8})\.play\.mcweb$/;
/** The Minecraft version the in-browser Java game speaks. */
export const JAVA_VERSION = "26.2";
const PER_ACCOUNT = 2;
const MAX_ONLINE_DEFAULT = 10;
const PEOPLE_MAX = 100;
/** The PC checks in every 30 s; three missed and it's offline. */
const OFFLINE_AFTER_MS = 100_000;
const LINK_MS = 24 * 3_600_000;
const TICKET_MS = 60_000;
const CLOCK_SKEW_MS = 5 * 60_000;
const QUICK_TUNNEL = /^https:\/\/[a-z0-9-]{3,80}\.trycloudflare\.com$/;
const LOCAL_TUNNEL = /^http:\/\/127\.0\.0\.1:\d{2,5}$/;
const NAME_MAX = 40;
const ACCESS = ["list", "friends", "server", "public"];

// ---- settings: everything a host can change from the site ----
const choice = (def, ...all) => ({ def, ok: (v) => (all.includes(v) ? v : undefined) });
const flag = (def) => ({ def, ok: (v) => (typeof v === "boolean" ? v : undefined) });
const range = (def, min, max) => ({ def, ok: (v) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined) });
export const SETTINGS = {
  gamemode: choice("survival", "survival", "creative", "adventure", "spectator"),
  difficulty: choice("normal", "peaceful", "easy", "normal", "hard"),
  hardcore: flag(false),
  maxPlayers: range(10, 2, 20),
  pvp: flag(true),
  keepInventory: flag(false),
  mobGriefing: flag(true),
  daylightCycle: flag(true),
  weatherCycle: flag(true),
  flight: flag(false),
  commandBlocks: flag(false),
  forceGamemode: flag(false),
  spawnProtection: range(0, 0, 64),
  viewDistance: range(5, 2, 12),
  simulationDistance: range(4, 2, 10),
  // (these three count when a world is made: at the first start, or after "New world")
  worldType: choice("normal", "normal", "flat", "large_biomes", "amplified"),
  seed: { def: "", ok: (v) => (typeof v === "string" && v.length <= 64 && !/[\r\n\\]/.test(v) ? v.trim() : undefined) },
  structures: flag(true),
};

export function settingsOf(raw) {
  let stored = {};
  try { stored = typeof raw === "string" ? JSON.parse(raw || "{}") : raw || {}; } catch {}
  return Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, s.ok(stored[k]) ?? s.def]));
}

/** One line of text with control and direction-flipping characters made spaces. */
const line = (v, max) => [...String(v ?? "").replace(/[\x00-\x1f\x7f-\x9f​‌‎‏‪-‮⁠-⁤⁦-⁯﻿￹-￻§]/g, " ").replace(/\s+/g, " ").trim()].slice(0, max).join("");

/** "<username>'s Server", and "<username>'s Server 2" for their second. */
const defaultName = (username, nth) => `${username}'s Server${nth > 1 ? ` ${nth}` : ""}`;

const online = (row, now) => !!row.url && now - row.seen <= OFFLINE_AFTER_MS;
const playersOf = (row) => { try { const p = JSON.parse(row.players || "[]"); return Array.isArray(p) ? p : []; } catch { return []; } };

// Every server with its owner, and what links `uid` to it.
const SELECT = `SELECT s.*, u.name AS owner_name, u.avatar AS owner_avatar, u.disabled AS u_disabled, u.banned AS u_banned,
  u.suspended_until AS u_suspended, u.mod_reason AS u_reason,
  (SELECT COUNT(*) FROM hosted_servers o WHERE o.owner = s.owner AND o.id <= s.id) AS nth,
  EXISTS (SELECT 1 FROM hosted_people p WHERE p.server_id = s.id AND p.user_id = ?1 AND p.kind = 'allow') AS allowed,
  EXISTS (SELECT 1 FROM hosted_people p WHERE p.server_id = s.id AND p.user_id = ?1 AND p.kind = 'ban') AS banned_here,
  EXISTS (SELECT 1 FROM friends f WHERE f.a = ?1 AND f.b = s.owner) AS is_friend,
  EXISTS (SELECT 1 FROM blocks b WHERE (b.a = ?1 AND b.b = s.owner) OR (b.a = s.owner AND b.b = ?1)) AS is_blocked,
  EXISTS (SELECT 1 FROM server_members m JOIN server_members o ON o.server_id = m.server_id AND o.user_id = s.owner
          JOIN servers g ON g.id = m.server_id AND g.general = 0
          WHERE m.server_id = s.access_server AND m.user_id = ?1) AS in_server
  FROM hosted_servers s JOIN users u ON u.id = s.owner`;

const ownerGone = (row, now) => !!accountBlock({ disabled: row.u_disabled, banned: row.u_banned, suspended_until: row.u_suspended, mod_reason: row.u_reason }, now);

/** Whether the account behind `row` (read with SELECT for `uid`) may see and join it. */
export function mayJoin(row, uid, now) {
  if (row.disabled || ownerGone(row, now)) return false;
  if (row.owner === uid) return true;
  if (row.banned_here || row.is_blocked) return false;
  if (row.access === "public") return true;
  // (people picked by name always get in, whichever other way is chosen)
  if (row.allowed) return true;
  if (row.access === "friends") return !!row.is_friend;
  if (row.access === "server") return !!row.in_server;
  return false;
}

const nameOf = (row) => row.name || defaultName(row.owner_name, row.nth);

function publicShape(row, uid, now) {
  const on = online(row, now);
  return {
    id: row.id, name: nameOf(row), description: row.description,
    host: `s${row.code}.play.mcweb`, owner: row.owner_name, avatar: avatarUrl(row.owner_name, row.owner_avatar),
    mine: row.owner === uid, access: row.access, online: on, players: on ? playersOf(row).length : 0,
    maxPlayers: settingsOf(row.settings).maxPlayers,
  };
}

async function mine(c, id) {
  const row = await c.db.prepare(`${SELECT} WHERE s.id = ?2 AND s.owner = ?1`).bind(c.user.id, int(id)).first();
  return row || null;
}
const GONE = () => fail("That server isn't there any more.", 404);

async function peopleOf(db, id) {
  const rows = (await db.prepare("SELECT p.kind, u.name FROM hosted_people p JOIN users u ON u.id = p.user_id WHERE p.server_id = ? ORDER BY u.name COLLATE NOCASE").bind(id).all()).results;
  const out = { allow: [], ban: [], op: [] };
  for (const r of rows) out[r.kind]?.push(r.name);
  return out;
}

/** What the PC runs: sent at every check-in and pushed the moment something changes. */
async function configFor(db, row) {
  // (the name needs the owner's username, which a bare hosted_servers row doesn't carry)
  const named = await db.prepare(`${SELECT} WHERE s.id = ?2`).bind(row.owner, row.id).first();
  const rows = (await db.prepare("SELECT p.kind, u.id, u.name FROM hosted_people p JOIN users u ON u.id = p.user_id WHERE p.server_id = ? AND p.kind IN ('op','ban')").bind(row.id).all()).results;
  const owner = await db.prepare("SELECT id, name FROM users WHERE id = ?").bind(row.owner).first();
  return {
    rev: row.rev, name: nameOf(named), motd: line(row.description, 59) || nameOf(named),
    settings: settingsOf(row.settings), version: JAVA_VERSION,
    // (in-game names, as the tickets give them)
    ops: [...new Set([owner, ...rows.filter((r) => r.kind === "op")].filter(Boolean).map(gameName))],
    bans: rows.filter((r) => r.kind === "ban").map(gameName),
  };
}

/** Asks the host's PC to do something now. Null when it can't be reached. */
async function tellPc(row, now, body, wait = 8000) {
  if (!online(row, now) || !row.control) return null;
  try {
    const res = await fetch(`${row.url}/control`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${row.control}` },
      body: JSON.stringify(body), signal: AbortSignal.timeout(wait), redirect: "manual",
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > 200_000 ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** Saves a change and hands it to the PC if it's on. {sent, restart}: whether it got it, and whether a restart is needed. */
async function pushConfig(c, id) {
  await c.db.prepare("UPDATE hosted_servers SET rev = rev + 1 WHERE id = ?").bind(id).run();
  const row = await c.db.prepare("SELECT * FROM hosted_servers WHERE id = ?").bind(id).first();
  const out = await tellPc(row, c.now, { action: "config", config: await configFor(c.db, row) });
  return { sent: !!out?.ok, restart: !!out?.restartNeeded };
}

async function detail(c, id) {
  const row = await mine(c, id);
  if (!row) return null;
  const sites = (await c.db.prepare("SELECT s.id, s.name FROM server_members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ? AND s.general = 0 ORDER BY s.name COLLATE NOCASE").bind(c.user.id).all()).results;
  const on = online(row, c.now);
  return {
    ...publicShape(row, c.user.id, c.now),
    customName: row.name, defaultName: defaultName(row.owner_name, row.nth),
    settings: settingsOf(row.settings), accessServer: row.access_server, sites,
    people: await peopleOf(c.db, row.id), linked: !!row.pubkey, state: on ? row.state : "", playerNames: on ? playersOf(row) : [],
    version: JAVA_VERSION,
    pending: row.pubkey ? row.rev > row.applied_rev : false,
    disabled: !!row.disabled, disabledWhy: row.disabled ? row.disabled_why : null,
  };
}

const show = async (c, id, extra = {}) => json({ server: await detail(c, id), ...extra });

const needsAdmin = async (c) => {
  const have = await adminPerms(c.db, c.user);
  return have === null || c.user.id === HEAD_ADMIN_ID || have.includes("suspend") ? null : fail("You don't have permission to do that.", 403);
};

export const hostingRoutes = {
  /** The servers I can see, and my own. */
  async hosted_list(c) {
    const rows = (await c.db.prepare(`${SELECT} ORDER BY s.created`).bind(c.user.id).all()).results;
    const seen = rows.filter((r) => mayJoin(r, c.user.id, c.now))
      .map((r) => publicShape(r, c.user.id, c.now))
      // (everyone's public servers only while they're on; ones picked for you stay listed)
      .filter((s) => s.mine || s.online || s.access !== "public");
    seen.sort((a, b) => Number(b.online) - Number(a.online) || b.players - a.players || a.name.localeCompare(b.name));
    const own = rows.filter((r) => r.owner === c.user.id).map((r) => ({ ...publicShape(r, c.user.id, c.now), linked: !!r.pubkey, disabled: !!r.disabled }));
    return json({ mine: own, others: seen.filter((s) => !s.mine).slice(0, 60), list: seen.slice(0, 30), limit: PER_ACCOUNT });
  },

  async hosted_get(c, body) {
    const out = await detail(c, body.id);
    return out ? json({ server: out }) : GONE();
  },

  async hosted_create(c) {
    const have = await c.db.prepare("SELECT COUNT(*) AS n FROM hosted_servers WHERE owner = ?").bind(c.user.id).first();
    if (have.n >= PER_ACCOUNT) return fail(`You can have ${PER_ACCOUNT} servers. Delete one first.`, 409);
    if (!(await limit(c, `hosted-new:${c.user.id}`, 10, 86_400_000))) return fail("That's a lot of new servers. Try again tomorrow.", 429);
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const code = [...bytes].map((b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
    const made = await c.db.prepare("INSERT INTO hosted_servers (code, owner, settings, created) VALUES (?, ?, '{}', ?)").bind(code, c.user.id, c.now).run();
    return show(c, made.meta.last_row_id);
  },

  /** {id, name?, description?, access?, accessServer?, settings?: {key: value}} */
  async hosted_update(c, body) {
    const row = await mine(c, body.id);
    if (!row) return GONE();
    const set = {};
    if (body.name !== undefined) {
      const name = line(body.name, NAME_MAX);
      // (the default is kept as "no name", so it follows the username if that changes)
      set.name = !name || name === defaultName(row.owner_name, row.nth) ? null : name;
    }
    if (body.description !== undefined) set.description = line(body.description, 120);
    if (body.access !== undefined) {
      if (!ACCESS.includes(body.access)) return fail("Pick who can join.");
      set.access = body.access;
    }
    if (body.accessServer !== undefined) {
      // (not the General Server: that's every account, which is what "Everyone" is for)
      const member = await c.db.prepare("SELECT 1 FROM server_members m JOIN servers s ON s.id = m.server_id AND s.general = 0 WHERE m.server_id = ? AND m.user_id = ?").bind(int(body.accessServer), c.user.id).first();
      if (!member) return fail("You're not in that server.");
      set.access_server = int(body.accessServer);
    }
    if ((set.access ?? row.access) === "server" && !(set.access_server ?? row.access_server)) return fail("Pick which server's members can join.");
    if (body.settings !== undefined) {
      const next = settingsOf(row.settings);
      for (const [k, v] of Object.entries(body.settings || {})) {
        if (!Object.hasOwn(SETTINGS, k)) return fail("That isn't a setting.");
        const ok = SETTINGS[k].ok(v);
        if (ok === undefined) return fail("That value isn't allowed.");
        next[k] = ok;
      }
      set.settings = JSON.stringify(next);
    }
    const keys = Object.keys(set);
    if (!keys.length) return show(c, row.id);
    await c.db.prepare(`UPDATE hosted_servers SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...keys.map((k) => set[k]), row.id).run();
    // (who can join is decided here: only what the PC itself runs needs sending)
    const forPc = "name" in set || "description" in set || "settings" in set;
    return show(c, row.id, forPc ? { push: await pushConfig(c, row.id) } : {});
  },

  /** {id, name, kind: "allow" | "ban" | "op", remove?} */
  async hosted_person(c, body) {
    const row = await mine(c, body.id);
    if (!row) return GONE();
    const kind = ["allow", "ban", "op"].includes(body.kind) ? body.kind : null;
    if (!kind) return fail("Pick what to do.");
    const who = await userByName(c.db, body.name);
    if (!who) return fail("There's no account with that name.", 404);
    if (who.id === c.user.id) return fail("That's you. You can always join, and you're always an operator.");
    if (body.remove) {
      await c.db.prepare("DELETE FROM hosted_people WHERE server_id = ? AND user_id = ? AND kind = ?").bind(row.id, who.id, kind).run();
    } else {
      const n = await c.db.prepare("SELECT COUNT(*) AS n FROM hosted_people WHERE server_id = ? AND kind = ?").bind(row.id, kind).first();
      if (n.n >= PEOPLE_MAX) return fail("That list is full.", 409);
      const steps = [c.db.prepare("INSERT OR IGNORE INTO hosted_people (server_id, user_id, kind, added) VALUES (?, ?, ?, ?)").bind(row.id, who.id, kind, c.now)];
      // (a ban takes their place on the other lists)
      if (kind === "ban") steps.push(c.db.prepare("DELETE FROM hosted_people WHERE server_id = ? AND user_id = ? AND kind IN ('allow','op')").bind(row.id, who.id));
      else steps.push(c.db.prepare("DELETE FROM hosted_people WHERE server_id = ? AND user_id = ? AND kind = 'ban'").bind(row.id, who.id));
      await c.db.batch(steps);
    }
    return show(c, row.id, { push: await pushConfig(c, row.id) });
  },

  /** A fresh one-use code for a kit download. Linking a new kit replaces the old one. */
  async hosted_link(c, body) {
    const row = await mine(c, body.id);
    if (!row) return GONE();
    if (!(await limit(c, `hosted-link:${c.user.id}`, 20, 3_600_000))) return fail("That's a lot of downloads. Try again in an hour.", 429);
    const code = randomKey();
    await c.db.prepare("UPDATE hosted_servers SET link_hash = ?, link_expires = ? WHERE id = ?").bind(await sha256(`host-link:${code}`), c.now + LINK_MS, row.id).run();
    return json({ link: { id: row.id, code, site: new URL(c.request.url).origin } });
  },

  /** The running server's status and console. */
  async hosted_console(c, body) {
    const row = await mine(c, body.id);
    if (!row) return GONE();
    const out = await tellPc(row, c.now, { action: "status" }, 6000);
    return json({ online: online(row, c.now), reached: !!out, log: Array.isArray(out?.log) ? out.log.slice(-200).map((l) => String(l).slice(0, 500)) : [],
      state: out?.state ? line(out.state, 160) : "", players: Array.isArray(out?.players) ? out.players.slice(0, 40).map((p) => String(p).slice(0, 16)) : [], restartNeeded: !!out?.restartNeeded });
  },

  /** {id, action: "command" | "restart" | "stop" | "backup" | "newworld" | "kick", arg?} */
  async hosted_action(c, body) {
    const row = await mine(c, body.id);
    if (!row) return GONE();
    const action = ["command", "restart", "stop", "backup", "newworld", "kick"].includes(body.action) ? body.action : null;
    if (!action) return fail("That isn't something the server can do.");
    let arg = String(body.arg ?? "").slice(0, 256);
    if (/[\r\n]/.test(arg)) return fail("One line at a time.");
    if (action === "command") arg = arg.trim().replace(/^\//, "");
    if (action === "command" && !arg) return fail("Type a command first.");
    if (action === "kick" && !/^[A-Za-z0-9_]{3,16}$/.test(arg)) return fail("Pick a player.");
    if (!online(row, c.now)) return fail("The server is off. Start it on the host PC first.", 409);
    const out = await tellPc(row, c.now, { action, arg }, 15_000);
    if (!out) return fail("The host PC didn't answer. Check that its window is still open.", 502);
    if (!out.ok) return fail(line(out.error, 200) || "The server couldn't do that.", 409);
    return json({ ok: true, message: line(out.message, 300) });
  },

  async hosted_delete(c, body) {
    const row = await mine(c, body.id);
    if (!row) return GONE();
    // (the PC is told to stop; its world stays on it)
    await tellPc(row, c.now, { action: "stop" }, 4000);
    await c.db.batch([
      c.db.prepare("DELETE FROM hosted_people WHERE server_id = ?").bind(row.id),
      c.db.prepare("DELETE FROM hosted_servers WHERE id = ?").bind(row.id),
    ]);
    return json({ ok: true });
  },

  // ---- admin ----
  async admin_hosted(c) {
    const deny = await needsAdmin(c);
    if (deny) return deny;
    const rows = (await c.db.prepare(`${SELECT} ORDER BY s.seen DESC LIMIT 200`).bind(c.user.id).all()).results;
    return json({
      maxOnline: Number(await setting(c.db, "hosted.maxOnline")) || MAX_ONLINE_DEFAULT,
      servers: rows.map((r) => ({ id: r.id, name: nameOf(r), description: r.description, owner: r.owner_name, access: r.access,
        online: online(r, c.now), players: online(r, c.now) ? playersOf(r) : [], seen: r.seen, created: r.created, disabled: !!r.disabled, why: r.disabled_why })),
    });
  },

  async admin_hosted_takedown(c, body) {
    const deny = await needsAdmin(c);
    if (deny) return deny;
    const row = await c.db.prepare("SELECT * FROM hosted_servers WHERE id = ?").bind(int(body.id)).first();
    if (!row) return GONE();
    const off = !!body.off;
    if (off) await tellPc(row, c.now, { action: "stop" }, 4000);
    await c.db.prepare("UPDATE hosted_servers SET disabled = ?, disabled_why = ?, url = CASE WHEN ? THEN NULL ELSE url END WHERE id = ?")
      .bind(off ? 1 : 0, off ? line(body.why, 160) || null : null, off ? 1 : 0, row.id).run();
    await audit(c, off ? "hosted.takedown" : "hosted.restore", "hosted_server", row.id);
    return json({ ok: true });
  },
};

// ---- the host's PC (not signed in: it proves itself with its own key) ----

async function importKey(pub) {
  return crypto.subtle.importKey("raw", Uint8Array.from(atob(pub), (ch) => ch.charCodeAt(0)), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

/** {id, kind, ts, payload: JSON text, sig}: sig over "host\n<kind>\n<id>\n<ts>\n<payload>". */
async function fromPc(c, body) {
  const bad = { error: fail("Not signed.", 401) };
  const { id, kind, ts, payload, sig } = body;
  if (typeof payload !== "string" || payload.length > 8000 || !/^[0-9a-f]{128}$/.test(sig || "") || Math.abs(c.now - Number(ts)) > CLOCK_SKEW_MS) return bad;
  const row = await c.db.prepare("SELECT * FROM hosted_servers WHERE id = ?").bind(int(id)).first();
  if (!row?.pubkey) return { error: fail("This kit isn't linked any more. Download it again from the site.", 410) };
  const bytes = Uint8Array.from(sig.match(/../g), (b) => parseInt(b, 16));
  const good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await importKey(row.pubkey), bytes,
    new TextEncoder().encode(`host\n${kind}\n${row.id}\n${ts}\n${payload}`));
  if (!good) return { error: fail("This kit isn't linked any more. Download it again from the site.", 410) };
  try {
    return { row, kind, data: JSON.parse(payload) || {} };
  } catch {
    return { error: fail("Bad request.") };
  }
}

/** A tunnel address the site will connect to. (127.0.0.1 only when the site itself is running locally, for tests.) */
function tunnelOk(c, url) {
  if (QUICK_TUNNEL.test(url)) return true;
  const here = new URL(c.request.url).hostname;
  return (here === "127.0.0.1" || here === "localhost") && LOCAL_TUNNEL.test(url);
}

export const publicHostingRoutes = {
  /** {id, code, pub}: a freshly downloaded kit trades its one-use code for the link. */
  async host_link(c, body) {
    if (!(await limit(c, `host-link:${c.ip}`, 30, 3_600_000))) return fail("Too many tries. Wait an hour.", 429);
    const row = await c.db.prepare("SELECT * FROM hosted_servers WHERE id = ?").bind(int(body.id)).first();
    if (!row?.link_hash || !/^[0-9a-f]{64}$/.test(body.code || "") || !sameHex(row.link_hash, await sha256(`host-link:${body.code}`)) || row.link_expires < c.now) {
      return fail("This download is old or was already used. Download the kit again from the site.", 410);
    }
    const pub = String(body.pub || "");
    try {
      if (!/^[A-Za-z0-9+/]{87}=$/.test(pub)) throw new Error("shape");
      await importKey(pub);
    } catch {
      return fail("Bad key.");
    }
    const control = randomKey();
    const done = await c.db.prepare("UPDATE hosted_servers SET pubkey = ?, control = ?, url = NULL, link_hash = NULL, link_expires = NULL WHERE id = ? AND link_hash = ?")
      .bind(pub, control, row.id, row.link_hash).run();
    if (!done.meta.changes) return fail("This download was already used. Download the kit again from the site.", 410);
    return json({ id: row.id, control });
  },

  /** The PC's signed messages: kind "checkin" or "redeem". */
  async host_call(c, body) {
    const got = await fromPc(c, body);
    if (got.error) return got.error;
    const { row, data } = got;
    if (got.kind === "redeem") {
      if (!/^[0-9a-f]{64}$/.test(data.nonce || "")) return fail("Bad ticket.");
      const ticket = await c.db.prepare("DELETE FROM mc_tickets WHERE nonce_hash = ? RETURNING name, expires")
        .bind(await sha256(`host${row.id}:${data.nonce}`)).first();
      if (!ticket || ticket.expires < c.now) return fail("Unknown or expired ticket.", 404);
      return json({ name: ticket.name });
    }
    if (got.kind !== "checkin") return fail("Not found.", 404);
    const owner = await c.db.prepare("SELECT * FROM users WHERE id = ?").bind(row.owner).first();
    const off = row.disabled ? row.disabled_why || "An admin turned this server off."
      : !owner || accountBlock(owner, c.now) ? "The host's account can't run a server right now." : null;
    let url = typeof data.url === "string" && !off ? data.url : null;
    if (url && !tunnelOk(c, url)) return fail("Not a quick tunnel address.");
    let full = null;
    if (url && !online(row, c.now)) {
      const cap = Number(await setting(c.db, "hosted.maxOnline")) || MAX_ONLINE_DEFAULT;
      const on = await c.db.prepare("SELECT COUNT(*) AS n FROM hosted_servers WHERE url IS NOT NULL AND seen > ? AND id != ?").bind(c.now - OFFLINE_AFTER_MS, row.id).first();
      if (on.n >= cap) { url = null; full = `${cap} hosted servers are already on, which is the most the site runs at once. Yours joins the list when one stops.`; }
    }
    const players = (Array.isArray(data.players) ? data.players : []).filter((p) => /^[A-Za-z0-9_]{3,16}$/.test(p)).slice(0, 40);
    const config = await configFor(c.db, row);
    await c.db.prepare("UPDATE hosted_servers SET url = ?, seen = ?, players = ?, state = ?, applied_rev = ? WHERE id = ?")
      .bind(url, c.now, JSON.stringify(players), line(data.state, 160), Math.max(0, int(data.appliedRev)), row.id).run();
    return json({ listed: !!url, off, full, config });
  },
};

// ---- the game's socket ----

const plain = (message, status) => new Response(message, { status, headers: { "content-type": "text/plain" } });

/**
 * The game dialed a hosted server. Anyone not allowed gets the same answer as for
 * a server that's off, so they can't tell it exists. `auth` is the signed-in
 * account (or null).
 */
export async function hostedSocket({ request, env, code, auth }) {
  const away = () => plain("The server is offline.", 503);
  const now = Date.now();
  if (!auth || accountBlock(auth.user, now)) return away();
  const row = await env.DB.prepare(`${SELECT} WHERE s.code = ?2`).bind(auth.user.id, code).first();
  if (!row || !mayJoin(row, auth.user.id, now) || !online(row, now)) return away();
  if (!QUICK_TUNNEL.test(row.url) && !(LOCAL_TUNNEL.test(row.url) && /^(127\.0\.0\.1|localhost)$/.test(new URL(request.url).hostname))) return away();
  // Only what a WebSocket handshake needs goes to the host's PC: never the session cookie.
  const headers = new Headers({ upgrade: "websocket" });
  for (const name of ["sec-websocket-key", "sec-websocket-version"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const nonce = randomKey();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM mc_tickets WHERE expires < ?").bind(now),
    env.DB.prepare("INSERT INTO mc_tickets (nonce_hash, name, expires) VALUES (?, ?, ?)").bind(await sha256(`host${row.id}:${nonce}`), gameName(auth.user), now + TICKET_MS),
  ]);
  headers.set("x-mcweb-ticket", nonce);
  try {
    return await fetch(`${row.url}/mcweb/socket`, { headers });
  } catch {
    return plain("The server didn't answer.", 502);
  }
}
