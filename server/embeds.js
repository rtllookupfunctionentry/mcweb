// Link embeds in chat (the user, 2026-11-15): POST /api/embed {url} -> what the
// link is, so the chat can show it under the message like Discord does.
//   {type: "image" | "video", url}            a picture or a video file
//   {type: "page", url, title, desc, image, site, color}   a web page's own preview (its og:/twitter: tags)
//   {type: "none"}                             nothing to show
// Pictures and videos are shown straight from their own site (web/social/ui.js);
// this only reads what a link is. Answers are kept in Cloudflare's cache for 6 hours.
import { fail, json } from "./util.js";

const TTL = 6 * 3600;
const READ_MAX = 512 * 1024;
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[.*\])$/i;

export function linkOk(raw) {
  let u;
  try { u = new URL(String(raw || "")); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || PRIVATE_HOST.test(u.hostname) || u.username || u.password) return null;
  return u;
}

const decode = (s) => String(s || "").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39|nbsp);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === "#") { const n = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }
  return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[k] ?? m;
}).replace(/\s+/g, " ").trim();

function metaTags(html) {
  const out = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attr = (n) => { const m = new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag); return m ? (m[2] ?? m[3] ?? m[4]) : null; };
    const key = (attr("property") || attr("name") || attr("itemprop") || "").toLowerCase();
    const content = attr("content");
    if (key && content != null && !(key in out)) out[key] = decode(content);
  }
  const title = /<title[^>]*>([\s\S]{0,400}?)<\/title>/i.exec(html);
  if (title) out["<title>"] = decode(title[1]);
  return out;
}

// YouTube shows no preview tags to other sites' fetches, so its videos come from its oEmbed.
async function youtube(u) {
  if (!/(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname)) return null;
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u.href)}`);
    if (!res.ok) return null;
    const o = await res.json();
    return { type: "page", url: u.href, title: String(o.title || "").slice(0, 256), desc: o.author_name ? String(o.author_name).slice(0, 100) : "",
      image: o.thumbnail_url || null, big: true, site: "YouTube", color: "#ff0000" };
  } catch { return null; }
}

async function lookUp(u) {
  const yt = await youtube(u);
  if (yt) return yt;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);
  try {
    const res = await fetch(u.href, { redirect: "follow", signal: ac.signal,
      headers: { "user-agent": "Mozilla/5.0 (compatible; MCWebLinkPreview/1.0; +embeds)", accept: "text/html,application/xhtml+xml,image/*,video/*;q=0.9,*/*;q=0.5" } });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    const at = res.url || u.href;
    if (!res.ok) { res.body?.cancel(); return { type: "none" }; }
    if (type.startsWith("image/")) { res.body?.cancel(); return { type: "image", url: at }; }
    if (type.startsWith("video/")) { res.body?.cancel(); return { type: "video", url: at }; }
    if (!type.includes("html")) { res.body?.cancel(); return { type: "none" }; }
    // Only the start of the page: its <head> has the preview tags.
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < READ_MAX) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (/<\/head>/i.test(new TextDecoder().decode(value))) break;
    }
    reader.cancel().catch(() => {});
    const all = new Uint8Array(size);
    let pos = 0;
    for (const ch of chunks) { all.set(ch, pos); pos += ch.length; }
    const html = new TextDecoder().decode(all);
    const t = metaTags(html);
    const abs = (v) => { if (!v) return null; try { const x = new URL(v, at); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
    const title = t["og:title"] || t["twitter:title"] || t["<title>"] || "";
    const desc = t["og:description"] || t["twitter:description"] || t.description || "";
    const image = abs(t["og:image"] || t["og:image:url"] || t["og:image:secure_url"] || t["twitter:image"] || t["twitter:image:src"] || "");
    const site = t["og:site_name"] || new URL(at).hostname.replace(/^www\./, "");
    const color = /^#[0-9a-f]{6}$/i.test(t["theme-color"] || "") ? t["theme-color"] : null;
    const big = /summary_large_image/i.test(t["twitter:card"] || "") || !!t["og:image:width"];
    if (!title && !desc && !image) return { type: "none" };
    return { type: "page", url: at, title: title.slice(0, 256), desc: desc.slice(0, 350), image, big, site: site.slice(0, 100), color };
  } catch {
    return { type: "none" };
  } finally {
    clearTimeout(timer);
  }
}

export const embedRoutes = {
  async embed(c, body) {
    const u = linkOk(body.url);
    if (!u) return fail("That isn't a link.");
    const key = new Request(`https://embed-cache.mcweb/${encodeURIComponent(u.href)}`);
    const cache = globalThis.caches?.default;
    const hit = cache && await cache.match(key).catch(() => null);
    if (hit) return json(await hit.json());
    const out = await lookUp(u);
    if (cache) {
      const keep = new Response(JSON.stringify(out), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${out.type === "none" ? 900 : TTL}` } });
      c.waitUntil ? c.waitUntil(cache.put(key, keep)) : await cache.put(key, keep).catch(() => {});
    }
    return json(out);
  },
};
