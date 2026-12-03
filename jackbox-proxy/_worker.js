// Jackbox player proxy (Cloudflare Pages, advanced mode). Serves the jackbox.tv
// player page from this site's own address, so friends whose network blocks
// jackbox.tv can still join a room the host shows on stream.
//
//   /_h/<sub>.jackbox.tv/*        -> https://<sub>.jackbox.tv/*        (bundles, uuid, ...)
//   /_h/<sub>.jackboxgames.com/*  -> https://<sub>.jackboxgames.com/*  (ecast: rooms + the game's WebSocket)
//   /*                            -> https://jackbox.tv/*              (the loader page)
//
// Text files (JS, CSS, HTML, JSON) get every Jackbox host rewritten to /_h/<host>;
// everything else passes through untouched. The page's router reads
// location.pathname, which is why this lives at the root of its own address.
// Jackbox can change things at any time: if joining breaks, grep the newest
// loader/bundles for "jackbox" hosts this doesn't catch.

const SITE = "https://jackbox.tv";
const HOST_RE = /^[a-z0-9-]+\.(jackbox\.tv|jackboxgames\.com)$/;
const TEXT = /^(text\/|application\/(javascript|json|x-javascript|manifest\+json)|image\/svg)/;

// (full addresses on this site, since some code does new URL(x) with no base)
function rewrite(body, self) {
  const ws = self.protocol === "http:" ? "ws:" : "wss:";
  return body
    // the loader's default game server is the bare string "ecast.jackboxgames.com"
    .replace(/(["'])([a-z0-9-]+\.jackboxgames\.com)\1/g, `$1${self.host}/_h/$2$1`)
    // any full URL to a Jackbox subdomain
    .replace(/https:\/\/([a-z0-9-]+\.(?:jackbox\.tv|jackboxgames\.com))/g, `${self.origin}/_h/$1`)
    .replace(/wss:\/\/([a-z0-9-]+\.(?:jackbox\.tv|jackboxgames\.com))/g, `${ws}//${self.host}/_h/$1`)
    // (plain http while testing on localhost: the clients default to wss/https)
    .replace(/this\.scheme="wss"/g, 'this.scheme=location.protocol==="http:"?"ws":"wss"')
    .replace(/scheme:"wss"/g, 'scheme:location.protocol==="http:"?"ws":"wss"')
    .replace(/scheme:"https"/g, 'scheme:location.protocol.slice(0,-1)');
}

/** Where a request goes, or null for a host we won't proxy. */
function target(url) {
  const p = url.pathname;
  if (p.startsWith("/_h/")) {
    const rest = p.slice(4), cut = rest.indexOf("/");
    const host = cut < 0 ? rest : rest.slice(0, cut);
    if (!HOST_RE.test(host)) return null;
    return `https://${host}${cut < 0 ? "/" : rest.slice(cut)}${url.search}`;
  }
  return SITE + p + url.search;
}

const back = (s) => s.replace(/^https:\/\/jackbox\.tv(?=\/|$)/, "").replace(/https:\/\/([a-z0-9-]+\.(?:jackbox\.tv|jackboxgames\.com))/g, "/_h/$1");

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const to = target(url);
    if (!to) return new Response("not found", { status: 404 });
    const headers = new Headers(request.headers);
    // Jackbox's servers expect their own site as the origin.
    headers.set("origin", SITE);
    headers.set("referer", SITE + "/");
    for (const h of ["cookie", "cf-connecting-ip", "x-forwarded-for", "x-real-ip"]) headers.delete(h);

    // The game connection: hand the WebSocket straight through.
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      return fetch(to, { method: "GET", headers });
    }

    const res = await fetch(to, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      redirect: "manual",
    });

    const out = new Headers(res.headers);
    for (const h of ["content-length", "content-encoding", "set-cookie", "x-frame-options", "content-security-policy", "strict-transport-security"]) out.delete(h);
    const loc = out.get("location");
    if (loc) out.set("location", back(loc));
    out.set("access-control-allow-origin", "*");

    const type = out.get("content-type") || "";
    if (!TEXT.test(type) || request.method === "HEAD") return new Response(res.body, { status: res.status, headers: out });
    // (rewritten files are re-checked each time, so a change to these rewrites reaches players at once)
    out.set("cache-control", "no-cache");
    return new Response(rewrite(await res.text(), url), { status: res.status, headers: out });
  },
};
