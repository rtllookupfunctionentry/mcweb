// The Roblox page can live on its own address (roblox-lobby/), apart from the site, so the
// Roblox pages it carries never share an origin with the Launcher's own pages and storage.
// That address can't see the site's sign-in cookie, so the site hands out a pass: the player's
// id and an expiry, signed with ROBLOX_PASS_KEY, which both deploys hold. The lobby checks it
// before opening the tunnel (server/wisp.js). The pass reaches the lobby in its address's
// #fragment, which browsers don't send, and from then on only goes to the lobby's tunnel.
//
// Site settings: ROBLOX_LOBBY (the lobby's address, e.g. https://brickhall.pages.dev) and
// ROBLOX_PASS_KEY (a secret). Without both, the Roblox page stays on the site, as before.
import { gameGate } from "./games.js";
import { fail, json } from "./util.js";
import { makePass } from "./roblox-pass-key.js";

export const robloxPassRoutes = {
  /** Where to play Roblox: { url: null } to stay on this site, or the lobby's address with a pass. */
  async roblox_pass(c) {
    const lobby = c.env.ROBLOX_LOBBY, secret = c.env.ROBLOX_PASS_KEY;
    if (!lobby || !secret) return json({ url: null });
    if (!(await gameGate(c.db, c.user, "/games/roblox/")).ok) return fail("Not allowed.", 403);
    const home = new URL(c.request.url).origin;
    const pass = await makePass(secret, c.user.id, c.now);
    return json({ url: `${lobby.replace(/\/$/, "")}/games/roblox/`, hash: new URLSearchParams({ pass, home }).toString() });
  },
};
