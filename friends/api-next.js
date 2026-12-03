// MC-Web friends API (Cloudflare Pages Function, D1 binding DB, Durable
// Object binding RT for live pushes). Accounts are a permanent username and a
// password (PBKDF2); each signed-in browser holds a random session key whose
// SHA-256 is stored. Routes are POST JSON with "Authorization: Bearer <key>",
// except register/login, GET /api/img/<id> and the GET /api/ws socket.

const ONLINE_WINDOW_MS = 120_000;
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const STATUSES = new Set(["online", "away", "dnd", "invisible"]);
const CODE_RE = /^[A-Z0-9]{6}$/;
const AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR = 200_000;
const MAX_IMAGE = 700_000;
const MAX_MESSAGE = 1000;
const EMOJI = new Set(["👍", "❤️", "😂", "😮", "😢", "🔥"]);
const PW_ITERATIONS = 20_000;
const PARTY_MAX = 10;
const DAY = 86_400_000;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
});
const fail = (message, status = 400) => json({ error: message }, status);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const randomKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));

async function pwHash(password, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: PW_ITERATIONS }, base, 256));
}
const pwOk = (pw) => typeof pw === "string" && pw.length >= 6 && pw.length <= 200;

async function authed(request, db, rawKey) {
  const header = request.headers.get("authorization") || "";
  const key = rawKey ?? (header.startsWith("Bearer ") ? header.slice(7).trim() : "");
  if (!/^[0-9a-f]{64}$/.test(key)) return null;
  const tokenHash = await sha256(key);
  const user = await db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?").bind(tokenHash).first()
    || await db.prepare("SELECT * FROM users WHERE token_hash = ?").bind(tokenHash).first();
  return user ? { user, tokenHash } : null;
}

const userByName = (db, name) => db.prepare("SELECT * FROM users WHERE name = ?").bind(String(name || "").trim()).first();
const areFriends = async (db, a, b) => !!(await db.prepare("SELECT 1 FROM friends WHERE a = ? AND b = ?").bind(a, b).first());
const blocked = async (db, a, b) =>
  !!(await db.prepare("SELECT 1 FROM blocks WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)").bind(a, b, b, a).first());
const friendIds = async (db, id) => (await db.prepare("SELECT b FROM friends WHERE a = ?").bind(id).all()).results.map((r) => r.b);
const partyMateIds = async (db, id) => (await db.prepare(
  "SELECT DISTINCT user_id FROM party_members WHERE party_id IN (SELECT party_id FROM party_members WHERE user_id = ?) AND user_id != ?",
).bind(id, id).all()).results.map((r) => r.user_id);

/**
 * What others see: invisible, closed and stale presence all read as offline.
 * Joinable but idle reads as away and stays joinable.
 */
function presence(user, now) {
  const live = !user.left_site && now - user.last_seen < ONLINE_WINDOW_MS;
  const set = !live || user.status === "invisible" ? "offline" : user.status;
  const idle = set === "online" && user.idle_since ? user.idle_since : null;
  return {
    name: user.name,
    avatar: user.avatar || null,
    status: idle ? "away" : set,
    idleSince: idle,
    lastSeen: user.status === "invisible" && live ? null : user.last_seen || null,
    worldCode: set === "online" ? user.world_code || null : null,
    playingWith: set === "offline" ? null : user.playing_with || null,
  };
}
const visible = (p) => JSON.stringify([p.status, !!p.idleSince, p.worldCode, p.playingWith, p.avatar]);

async function state(c) {
  const { db, user, now } = c;
  const id = user.id;
  const [friends, incoming, outgoing, unread, blocks, parties, members, partyUnread] = await db.batch([
    db.prepare("SELECT u.* FROM friends f JOIN users u ON u.id = f.b WHERE f.a = ?").bind(id),
    db.prepare("SELECT u.name, u.avatar, r.created FROM requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? ORDER BY r.created DESC").bind(id),
    db.prepare("SELECT u.name, u.avatar, r.created FROM requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = ? ORDER BY r.created DESC").bind(id),
    db.prepare("SELECT u.name, COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.from_id WHERE m.to_id = ? AND m.party_id IS NULL AND m.seen = 0 AND m.deleted = 0 GROUP BY u.name").bind(id),
    db.prepare("SELECT u.name FROM blocks b JOIN users u ON u.id = b.b WHERE b.a = ?").bind(id),
    db.prepare("SELECT p.id, p.name, p.owner FROM party_members pm JOIN parties p ON p.id = pm.party_id WHERE pm.user_id = ? ORDER BY p.id").bind(id),
    db.prepare("SELECT pm.party_id, u.* FROM party_members pm JOIN users u ON u.id = pm.user_id WHERE pm.user_id != ? AND pm.party_id IN (SELECT party_id FROM party_members WHERE user_id = ?)").bind(id, id),
    db.prepare("SELECT m.party_id, COUNT(*) AS n FROM messages m JOIN party_members pm ON pm.party_id = m.party_id AND pm.user_id = ? WHERE m.id > pm.last_read AND m.from_id != ? AND m.deleted = 0 GROUP BY m.party_id").bind(id, id),
  ]);
  const punread = Object.fromEntries(partyUnread.results.map((r) => [r.party_id, r.n]));
  return {
    me: { name: user.name, avatar: user.avatar || null, status: user.status, created: user.created, hasPassword: !!user.pw_hash },
    now,
    friends: friends.results.map((f) => presence(f, now)),
    incoming: incoming.results,
    outgoing: outgoing.results,
    unread: Object.fromEntries(unread.results.map((r) => [r.name, r.n])),
    blocked: blocks.results.map((r) => r.name),
    parties: parties.results.map((p) => ({
      id: p.id,
      name: p.name,
      mine: p.owner === id,
      members: members.results.filter((m) => m.party_id === p.id).map((m) => ({ ...presence(m, now), owner: m.id === p.owner })),
      unread: punread[p.id] || 0,
    })),
  };
}

const push = (c, ids, event) => { if (ids.length) c.notes.push({ ids, event }); };
const reply = async (c) => json(await state(c));

async function newSession(c, userId) {
  const key = randomKey();
  await c.db.prepare("INSERT INTO sessions (token_hash, user_id, created) VALUES (?, ?, ?)").bind(await sha256(key), userId, c.now).run();
  return key;
}

/** Resolves {with|to} (a friend) or {party} into a chat the caller is in. */
async function chatOf(c, body) {
  if (body.party != null) {
    const id = Number(body.party);
    const ok = Number.isSafeInteger(id) && await c.db.prepare("SELECT 1 FROM party_members WHERE party_id = ? AND user_id = ?").bind(id, c.user.id).first();
    if (!ok) return { error: fail("You're not in that party.", 403) };
    const ids = (await c.db.prepare("SELECT user_id FROM party_members WHERE party_id = ?").bind(id).all()).results.map((r) => r.user_id);
    return { party: id, others: ids.filter((x) => x !== c.user.id) };
  }
  const other = await userByName(c.db, body.with ?? body.to);
  if (!other || !(await areFriends(c.db, c.user.id, other.id))) return { error: fail("You can only chat with friends.", 403) };
  return { other, others: [other.id] };
}
/** Tells everyone in a chat (and the caller's other tabs) that it changed. */
function pushChat(c, chat, event) {
  if (chat.party != null) push(c, [...chat.others, c.user.id], { ...event, party: chat.party });
  else {
    push(c, chat.others, { ...event, dm: c.user.name });
    push(c, [c.user.id], { ...event, dm: chat.other.name });
  }
}
async function chatOfMessage(c, m) {
  if (m.party_id != null) return chatOf(c, { party: m.party_id });
  if (m.from_id !== c.user.id && m.to_id !== c.user.id) return { error: fail("That message is gone.", 404) };
  const otherId = m.from_id === c.user.id ? m.to_id : m.from_id;
  return chatOf(c, { with: (await c.db.prepare("SELECT name FROM users WHERE id = ?").bind(otherId).first())?.name });
}
async function ownMessage(c, id) {
  const m = await c.db.prepare("SELECT * FROM messages WHERE id = ? AND from_id = ? AND deleted = 0").bind(Number(id) || 0, c.user.id).first();
  return m ? { m, chat: await chatOfMessage(c, m) } : null;
}

const routes = {
  async register(c, body) {
    const name = String(body.name || "").trim();
    if (!NAME_RE.test(name)) return fail("Usernames are 3-16 letters, numbers or underscores.");
    if (!pwOk(body.password)) return fail("Passwords need at least 6 characters.");
    if (await userByName(c.db, name)) return fail("That username is taken.", 409);
    const salt = randomKey().slice(0, 32);
    try {
      await c.db.prepare("INSERT INTO users (name, token_hash, pw_hash, pw_salt, status, last_seen, created) VALUES (?, ?, ?, ?, 'online', ?, ?)")
        .bind(name, await sha256(randomKey()), await pwHash(body.password, salt), salt, c.now, c.now).run();
    } catch {
      return fail("That username is taken.", 409);
    }
    c.user = await userByName(c.db, name);
    return json({ key: await newSession(c, c.user.id), ...(await state(c)) });
  },

  async login(c, body) {
    const user = await userByName(c.db, body.name);
    if (!user || !user.pw_hash) {
      return fail(user ? "This account has no password yet. Open Friends on the device you made it on and set one under ⚙." : "Wrong username or password.", 401);
    }
    const fresh = c.now - user.fail_window > 600_000;
    if (!fresh && user.fail_count >= 8) return fail("Too many tries. Wait 10 minutes and try again.", 429);
    if (await pwHash(String(body.password || ""), user.pw_salt) !== user.pw_hash) {
      await c.db.prepare("UPDATE users SET fail_count = ?, fail_window = ? WHERE id = ?")
        .bind(fresh ? 1 : user.fail_count + 1, fresh ? c.now : user.fail_window, user.id).run();
      return fail("Wrong username or password.", 401);
    }
    await c.db.prepare("UPDATE users SET fail_count = 0 WHERE id = ?").bind(user.id).run();
    c.user = user;
    return json({ key: await newSession(c, user.id), ...(await state(c)) });
  },

  async logout(c) {
    await c.db.batch([
      c.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.tokenHash),
      c.db.prepare("UPDATE users SET token_hash = ? WHERE id = ? AND token_hash = ?").bind(await sha256(randomKey()), c.user.id, c.tokenHash),
    ]);
    return json({ ok: true });
  },

  async password(c, body) {
    if (!pwOk(body.password)) return fail("Passwords need at least 6 characters.");
    if (c.user.pw_hash && await pwHash(String(body.old || ""), c.user.pw_salt) !== c.user.pw_hash) return fail("Your current password is wrong.", 403);
    const salt = randomKey().slice(0, 32);
    await c.db.batch([
      c.db.prepare("UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?").bind(await pwHash(body.password, salt), salt, c.user.id),
      c.db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(c.user.id, c.tokenHash),
    ]);
    c.user.pw_hash = "set";
    return reply(c);
  },

  async sync(c, body) {
    const { user, now } = c;
    const before = visible(presence(user, now));
    const status = STATUSES.has(body.status) ? body.status : user.status;
    const leaving = body.leaving === true;
    const code = !leaving && CODE_RE.test(String(body.worldCode || "")) ? body.worldCode : null;
    const idle = Number.isSafeInteger(body.idleSince) && body.idleSince <= now && status === "online"
      ? Math.max(body.idleSince, now - 30 * DAY) : null;
    const playing = !leaving && NAME_RE.test(String(body.playingWith || "")) ? body.playingWith : null;
    if (playing && playing !== user.playing_with) {
      const host = await userByName(c.db, playing);
      if (host) await c.db.prepare("INSERT OR REPLACE INTO played (a, b, host, last) VALUES (?, ?, ?, ?)")
        .bind(Math.min(host.id, user.id), Math.max(host.id, user.id), host.name, now).run();
    }
    await c.db.prepare("UPDATE users SET status = ?, world_code = ?, last_seen = ?, idle_since = ?, left_site = ?, playing_with = ? WHERE id = ?")
      .bind(status, code, now, idle, leaving ? 1 : 0, playing, user.id).run();
    Object.assign(user, { status, world_code: code, last_seen: now, idle_since: idle, left_site: leaving ? 1 : 0, playing_with: playing });
    if (visible(presence(user, now)) !== before) {
      push(c, [...await friendIds(c.db, user.id), ...await partyMateIds(c.db, user.id)], { t: "sync" });
    }
    return leaving ? json({ ok: true }) : reply(c);
  },

  async avatar(c, body) {
    const avatar = body.avatar === null ? null : String(body.avatar || "");
    if (avatar !== null && (avatar.length > MAX_AVATAR || !AVATAR_RE.test(avatar))) return fail("That picture couldn't be used.");
    await c.db.prepare("UPDATE users SET avatar = ? WHERE id = ?").bind(avatar, c.user.id).run();
    c.user.avatar = avatar;
    push(c, [...await friendIds(c.db, c.user.id), ...await partyMateIds(c.db, c.user.id)], { t: "sync" });
    return reply(c);
  },

  async request(c, body) {
    const { db, user, now } = c;
    const other = await userByName(db, body.name);
    if (!other || await blocked(db, user.id, other.id)) return fail("No one has that username.", 404);
    if (other.id === user.id) return fail("That's you.");
    if (await areFriends(db, user.id, other.id)) return fail("You're already friends.");
    const reverse = await db.prepare("SELECT 1 FROM requests WHERE from_id = ? AND to_id = ?").bind(other.id, user.id).first();
    if (reverse) return routes.respond(c, { name: other.name, accept: true });
    const fresh = now - user.req_window > DAY;
    if (!fresh && user.req_count >= 20) return fail("That's 20 friend requests today. Try again tomorrow.", 429);
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO requests (from_id, to_id, created) VALUES (?, ?, ?)").bind(user.id, other.id, now),
      db.prepare("UPDATE users SET req_count = ?, req_window = ? WHERE id = ?").bind(fresh ? 1 : user.req_count + 1, fresh ? now : user.req_window, user.id),
    ]);
    push(c, [other.id], { t: "sync" });
    return reply(c);
  },

  async respond(c, body) {
    const { db, user, now } = c;
    const other = await userByName(db, body.name);
    if (!other) return fail("No one has that username.", 404);
    const pending = await db.prepare("SELECT 1 FROM requests WHERE from_id = ? AND to_id = ?").bind(other.id, user.id).first();
    if (!pending) return fail("That request is gone.", 404);
    const steps = [db.prepare("DELETE FROM requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)")
      .bind(other.id, user.id, user.id, other.id)];
    if (body.accept) {
      steps.push(db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(user.id, other.id, now));
      steps.push(db.prepare("INSERT OR IGNORE INTO friends (a, b, created) VALUES (?, ?, ?)").bind(other.id, user.id, now));
    }
    await db.batch(steps);
    push(c, [other.id], { t: "sync" });
    return reply(c);
  },

  async cancel(c, body) {
    const other = await userByName(c.db, body.name);
    if (other) {
      await c.db.prepare("DELETE FROM requests WHERE from_id = ? AND to_id = ?").bind(c.user.id, other.id).run();
      push(c, [other.id], { t: "sync" });
    }
    return reply(c);
  },

  async remove(c, body) {
    const other = await userByName(c.db, body.name);
    if (other) {
      await c.db.prepare("DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)").bind(c.user.id, other.id, other.id, c.user.id).run();
      push(c, [other.id], { t: "sync" });
    }
    return reply(c);
  },

  async block(c, body) {
    const { db, user } = c;
    const other = await userByName(db, body.name);
    if (!other || other.id === user.id) return fail("No one has that username.", 404);
    await db.batch([
      db.prepare("DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)").bind(user.id, other.id, other.id, user.id),
      db.prepare("DELETE FROM requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)").bind(user.id, other.id, other.id, user.id),
      db.prepare("INSERT OR IGNORE INTO blocks (a, b) VALUES (?, ?)").bind(user.id, other.id),
    ]);
    push(c, [other.id], { t: "sync" });
    return reply(c);
  },

  async unblock(c, body) {
    const other = await userByName(c.db, body.name);
    if (other) await c.db.prepare("DELETE FROM blocks WHERE a = ? AND b = ?").bind(c.user.id, other.id).run();
    return reply(c);
  },

  async messages(c, body) {
    const { db, user } = c;
    const chat = await chatOf(c, body);
    if (chat.error) return chat.error;
    const after = Number.isSafeInteger(body.after) ? body.after : 0;
    const since = Number.isSafeInteger(body.since) ? body.since : c.now;
    const rows = chat.party != null
      ? await db.prepare("SELECT m.*, u.name AS from_name FROM messages m JOIN users u ON u.id = m.from_id WHERE m.party_id = ? AND (m.id > ? OR m.updated > ?) ORDER BY m.id DESC LIMIT 100")
        .bind(chat.party, after, since).all()
      : await db.prepare("SELECT m.*, u.name AS from_name FROM messages m JOIN users u ON u.id = m.from_id WHERE m.party_id IS NULL AND "
        + "((m.from_id = ? AND m.to_id = ?) OR (m.from_id = ? AND m.to_id = ?)) AND (m.id > ? OR m.updated > ?) ORDER BY m.id DESC LIMIT 100")
        .bind(user.id, chat.other.id, chat.other.id, user.id, after, since).all();
    const list = rows.results.reverse();
    let seenUpTo = 0;
    if (chat.party != null) {
      if (list.length) {
        await db.prepare("UPDATE party_members SET last_read = MAX(last_read, ?) WHERE party_id = ? AND user_id = ?")
          .bind(list[list.length - 1].id, chat.party, user.id).run();
      }
    } else {
      const marked = await db.prepare("UPDATE messages SET seen = 1 WHERE from_id = ? AND to_id = ? AND party_id IS NULL AND seen = 0").bind(chat.other.id, user.id).run();
      if (marked.meta?.changes) push(c, [chat.other.id], { t: "seen", dm: user.name });
      seenUpTo = (await db.prepare("SELECT MAX(id) AS id FROM messages WHERE from_id = ? AND to_id = ? AND party_id IS NULL AND seen = 1")
        .bind(user.id, chat.other.id).first())?.id || 0;
    }
    const ids = list.map((m) => m.id);
    const reacts = ids.length ? (await db.prepare(
      "SELECT msg_id, emoji, COUNT(*) AS n, MAX(user_id = ?) AS mine FROM reactions WHERE msg_id IN (SELECT value FROM json_each(?)) GROUP BY msg_id, emoji",
    ).bind(user.id, JSON.stringify(ids)).all()).results : [];
    return json({
      now: c.now,
      seenUpTo,
      messages: list.map((m) => ({
        id: m.id, from: m.from_name, mine: m.from_id === user.id, created: m.created,
        body: m.deleted ? "" : m.body.replace(/^​/, ""), deleted: !!m.deleted, edited: !m.deleted && m.body.startsWith("​"),
        reactions: reacts.filter((r) => r.msg_id === m.id).map((r) => ({ emoji: r.emoji, n: r.n, mine: !!r.mine })),
      })),
    });
  },

  async send(c, body) {
    const { db, user, now } = c;
    const chat = await chatOf(c, { with: body.to, party: body.party });
    if (chat.error) return chat.error;
    const text = String(body.body || "").trim().slice(0, MAX_MESSAGE);
    if (!text) return fail("Empty message.");
    const recent = await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND created > ?").bind(user.id, now - 10_000).first();
    if (recent.n >= 15) return fail("Slow down a little.", 429);
    const res = await db.prepare("INSERT INTO messages (from_id, to_id, party_id, body, created) VALUES (?, ?, ?, ?, ?)")
      .bind(user.id, chat.other?.id ?? 0, chat.party ?? null, text, now).run();
    pushChat(c, chat, { t: "msg", from: user.name });
    return json({ ok: true, id: res.meta?.last_row_id });
  },

  async edit(c, body) {
    const own = await ownMessage(c, body.id);
    const text = String(body.body || "").trim().slice(0, MAX_MESSAGE);
    if (!own || own.chat.error || own.m.body.startsWith("::")) return fail("You can't edit that message.", 403);
    if (!text) return routes.delete(c, body);
    // Edits are marked by a leading U+200B the client strips; reactions also
    // bump "updated", so updated alone can't mean "edited".
    await c.db.prepare("UPDATE messages SET body = ?, updated = ? WHERE id = ?").bind("​" + text, c.now, own.m.id).run();
    pushChat(c, own.chat, { t: "edit" });
    return json({ ok: true });
  },

  async delete(c, body) {
    const own = await ownMessage(c, body.id);
    if (!own || own.chat.error) return fail("You can't delete that message.", 403);
    await c.db.batch([
      c.db.prepare("UPDATE messages SET body = '', deleted = 1, updated = ? WHERE id = ?").bind(c.now, own.m.id),
      c.db.prepare("DELETE FROM reactions WHERE msg_id = ?").bind(own.m.id),
    ]);
    pushChat(c, own.chat, { t: "edit" });
    return json({ ok: true });
  },

  async react(c, body) {
    const { db, user } = c;
    if (!EMOJI.has(body.emoji)) return fail("Unknown reaction.");
    const m = await db.prepare("SELECT * FROM messages WHERE id = ? AND deleted = 0").bind(Number(body.id) || 0).first();
    if (!m) return fail("That message is gone.", 404);
    const chat = await chatOfMessage(c, m);
    if (chat.error) return chat.error;
    const had = await db.prepare("DELETE FROM reactions WHERE msg_id = ? AND user_id = ? AND emoji = ?").bind(m.id, user.id, body.emoji).run();
    const steps = [db.prepare("UPDATE messages SET updated = ? WHERE id = ?").bind(c.now, m.id)];
    if (!had.meta?.changes) steps.push(db.prepare("INSERT INTO reactions (msg_id, user_id, emoji) VALUES (?, ?, ?)").bind(m.id, user.id, body.emoji));
    await db.batch(steps);
    pushChat(c, chat, { t: "edit" });
    return json({ ok: true });
  },

  async typing(c, body) {
    const chat = await chatOf(c, body);
    if (chat.error) return chat.error;
    if (chat.party != null) push(c, chat.others, { t: "typing", party: chat.party, from: c.user.name });
    else push(c, chat.others, { t: "typing", dm: c.user.name, from: c.user.name });
    return json({ ok: true });
  },

  async image(c, body) {
    const data = String(body.data || "");
    if (data.length > MAX_IMAGE || !/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) return fail("That image is too big or not a picture.");
    const recent = await c.db.prepare("SELECT COUNT(*) AS n FROM images WHERE owner = ? AND created > ?").bind(c.user.id, c.now - 3_600_000).first();
    if (recent.n >= 30) return fail("That's a lot of pictures. Try again in a bit.", 429);
    const id = randomKey().slice(0, 32);
    await c.db.prepare("INSERT INTO images (id, owner, data, created) VALUES (?, ?, ?, ?)").bind(id, c.user.id, data, c.now).run();
    return json({ id });
  },

  async profile(c, body) {
    const { db, user } = c;
    const other = await userByName(db, body.name);
    if (!other || !(await areFriends(db, user.id, other.id))) return fail("You can only see friends' profiles.", 403);
    const [mutual, played, since] = await db.batch([
      db.prepare("SELECT u.name FROM friends f1 JOIN friends f2 ON f2.b = f1.b AND f2.a = ? JOIN users u ON u.id = f1.b WHERE f1.a = ? ORDER BY u.name").bind(other.id, user.id),
      db.prepare("SELECT host, last FROM played WHERE a = ? AND b = ? ORDER BY last DESC").bind(Math.min(user.id, other.id), Math.max(user.id, other.id)),
      db.prepare("SELECT created FROM friends WHERE a = ? AND b = ?").bind(user.id, other.id),
    ]);
    return json({ mutual: mutual.results.map((r) => r.name), played: played.results, since: since.results[0]?.created || null, joined: other.created });
  },

  async kick(c, body) {
    const other = await userByName(c.db, body.name);
    if (!other || other.playing_with !== c.user.name) return fail("They aren't in your world.", 404);
    push(c, [other.id], { t: "kick", from: c.user.name });
    return json({ ok: true });
  },

  async party_create(c, body) {
    const { db, user, now } = c;
    const name = String(body.name || "").trim().slice(0, 32);
    if (!name) return fail("Give the party a name.");
    const names = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].slice(0, PARTY_MAX - 1);
    const ids = [];
    for (const n of names) {
      const u = await userByName(db, n);
      if (u && await areFriends(db, user.id, u.id)) ids.push(u.id);
    }
    if (!ids.length) return fail("Pick at least one friend.");
    const res = await db.prepare("INSERT INTO parties (name, owner, created) VALUES (?, ?, ?)").bind(name, user.id, now).run();
    const pid = res.meta.last_row_id;
    await db.batch([user.id, ...ids].map((id) => db.prepare("INSERT OR IGNORE INTO party_members (party_id, user_id) VALUES (?, ?)").bind(pid, id)));
    push(c, ids, { t: "sync" });
    return json({ party: pid, ...(await state(c)) });
  },

  async party_add(c, body) {
    const { db, user } = c;
    const chat = await chatOf(c, { party: body.id });
    if (chat.error) return chat.error;
    const other = await userByName(db, body.name);
    if (!other || !(await areFriends(db, user.id, other.id))) return fail("You can only add your friends.");
    if (chat.others.length + 1 >= PARTY_MAX) return fail(`Parties hold up to ${PARTY_MAX} people.`);
    await db.prepare("INSERT OR IGNORE INTO party_members (party_id, user_id) VALUES (?, ?)").bind(chat.party, other.id).run();
    push(c, [...chat.others, other.id], { t: "sync" });
    return reply(c);
  },

  async party_leave(c, body) {
    const { db, user } = c;
    const chat = await chatOf(c, { party: body.id });
    if (chat.error) return chat.error;
    const steps = [db.prepare("DELETE FROM party_members WHERE party_id = ? AND user_id = ?").bind(chat.party, user.id)];
    if (!chat.others.length) {
      steps.push(db.prepare("DELETE FROM reactions WHERE msg_id IN (SELECT id FROM messages WHERE party_id = ?)").bind(chat.party));
      steps.push(db.prepare("DELETE FROM messages WHERE party_id = ?").bind(chat.party));
      steps.push(db.prepare("DELETE FROM parties WHERE id = ?").bind(chat.party));
    }
    await db.batch(steps);
    push(c, chat.others, { t: "sync" });
    return reply(c);
  },
};

const hub = (env) => env.RT.get(env.RT.idFromName("hub"));

export async function onRequest({ request, env, params, waitUntil }) {
  const route = Array.isArray(params.path) ? params.path.join("/") : String(params.path || "");
  if (!env.DB) return fail("Friends aren't set up on this server.", 503);

  if (request.method === "GET" && /^img\/[0-9a-f]{32}$/.test(route)) {
    const row = await env.DB.prepare("SELECT data FROM images WHERE id = ?").bind(route.slice(4)).first();
    if (!row) return new Response("not found", { status: 404 });
    const [, type, b64] = row.data.match(/^data:(image\/\w+);base64,(.*)$/);
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    return new Response(bytes, { headers: { "content-type": type, "cache-control": "private, max-age=604800, immutable" } });
  }

  if (request.method === "GET" && route === "relay") {
    if (request.headers.get("upgrade") !== "websocket" || !env.RT) return fail("WebSocket only.", 426);
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!/^mcweb-[A-Za-z0-9-]{4,40}$/.test(id)) return fail("Bad id.", 400);
    return hub(env).fetch("https://hub/relay?id=" + encodeURIComponent(id), { headers: request.headers });
  }

  if (request.method === "GET" && route === "ws") {
    if (request.headers.get("upgrade") !== "websocket" || !env.RT) return fail("WebSocket only.", 426);
    // Browsers can't set headers on a WebSocket, so the key rides in the
    // subprotocol ("k.<key>") rather than the URL, which would end up in logs.
    const proto = (request.headers.get("sec-websocket-protocol") || "").split(",")[0].trim();
    const auth = proto.startsWith("k.") ? await authed(request, env.DB, proto.slice(2)) : null;
    if (!auth) return fail("Signed out.", 401);
    const headers = new Headers(request.headers);
    headers.set("x-uid", String(auth.user.id));
    return hub(env).fetch("https://hub/ws", { headers });
  }

  if (request.method !== "POST") return fail("POST only.", 405);
  const handler = Object.hasOwn(routes, route) ? routes[route] : null;
  if (!handler) return fail("Not found.", 404);
  let body;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const c = { db: env.DB, now: Date.now(), notes: [], user: null, tokenHash: null };
  try {
    if (route !== "register" && route !== "login") {
      const auth = await authed(request, env.DB);
      if (!auth) return fail("Signed out. Log in again.", 401);
      Object.assign(c, auth);
    }
    const res = await handler(c, body);
    if (c.notes.length && env.RT) {
      waitUntil(hub(env).fetch("https://hub/notify", { method: "POST", body: JSON.stringify(c.notes) }).catch(() => {}));
    }
    return res;
  } catch (e) {
    return fail("Server error: " + (e?.message || e), 500);
  }
}
