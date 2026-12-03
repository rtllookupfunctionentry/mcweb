// Lists each game's SteamGridDB heroes/grids/logos/icons (the site's public JSON, no API key) into list.json.
// Run in a scratch folder: node list-sgdb.mjs   (then fetch-sgdb.mjs downloads the picks into full/)
import { writeFileSync } from "node:fs";
const GAMES = { angrybirds: 5256824, angrybirdsspace: 2007, angrybirdsstarwars: 34986, angrybirdsstarwars2: 5258600, angrybirdsgo: 5280837, badpiggies: 5265668 };
const L = {};
for (const [id, game] of Object.entries(GAMES)) for (const type of ["hero", "grid", "logo", "icon"]) {
  const body = { asset_type: type, game_id: [game], order: "score_desc", page: 0, limit: 80 };
  const r = await (await fetch("https://www.steamgriddb.com/api/public/search/assets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  L[`${id}-${type}`] = (r.data?.assets || []).filter((a) => !a.nsfw && !a.humor && !a.is_animated && (type !== "grid" || a.width * 3 === a.height * 2))
    .map((a) => ({ id: a.id, url: a.url, thumb: a.thumb, w: a.width, h: a.height, style: a.style, author: a.author?.name, notes: a.notes }));
  console.log(id, type, L[`${id}-${type}`].length);
}
writeFileSync("list.json", JSON.stringify(L, null, 1));
