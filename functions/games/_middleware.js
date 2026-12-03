// Gate for game pages: /games/<slug>/ opens only for a signed-in account that
// the game registry lets play it. Everyone else goes back to the launcher.
// Only pages are gated. A page's scripts and styles are the same public code
// as the rest of the site, so they skip the account lookup and can be cached
// (the site's _routes.json also keeps the published ones away from here).
import { accountBlock, authed } from "../../server/auth.js";
import { gameGate } from "../../server/games.js";
import { meter, meteredDb } from "../../server/meter.js";

const back = (request, why) => Response.redirect(new URL(`/${why ? `#denied=${why}` : ""}`, request.url).toString(), 302);
const isPage = (pathname) => pathname.endsWith("/") || pathname.endsWith(".html") || !/\.[a-z0-9]+$/i.test(pathname);

export async function onRequest({ request, env, next, waitUntil }) {
  const url = new URL(request.url);
  if (!env.DB || !isPage(url.pathname)) return next();
  const tally = { read: 0, written: 0 };
  const c = { db: meteredDb(env.DB, tally), env, request, now: Date.now(), cookies: [] };
  const auth = await authed(c);
  if (!auth || accountBlock(auth.user, c.now)) return back(request, "");
  const gate = await gameGate(c.db, auth.user, url.pathname);
  // (a page load is a request on the player's Usage numbers: meter.js)
  const due = meter(env.DB, auth.user.id, c.now, tally);
  if (due) waitUntil(due);
  if (!gate.ok) return back(request, gate.game?.id || "game");
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "no-store");
  for (const cookie of c.cookies) out.headers.append("set-cookie", cookie);
  return out;
}
