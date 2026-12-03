import { readFileSync, writeFileSync } from "node:fs";
const L = JSON.parse(readFileSync("list.json")), HE = JSON.parse(readFileSync("he/list.json"));
const P = {
  fnaf1: { hero: 9, grid: 3, logo: 0, icon: 0 }, fnaf2: { hero: 0, grid: 3, logo: 1, icon: 0 },
  fnaf3: { hero: 6, grid: 5, logo: 5, icon: 0 }, fnaf4: { hero: 2, grid: 2, logo: 4, icon: 2 },
  fnafworld: { hero: 1, grid: 5, logo: 0 }, fnafsl: { hero: 0, grid: 0, logo: 0, icon: 0 },
  fnafucn: { hero: 1, grid: 6, logo: 0, icon: 0, slice: ["hero", 9] },
};
const jobs = [], credits = [];
for (const [id, p] of Object.entries(P)) for (const [t, i] of Object.entries(p)) {
  const [type, k] = t === "slice" ? i : [t, i];
  const a = L[`${id}-${type}`][k]; jobs.push([`${id}-${t}`, a]);
}
const byId = (t, n) => HE[t].find((a) => a.id === n);
jobs.push(["fnaf4he-grid", byId("grid", 350573)], ["fnaf4he-logo", byId("logo", 137794)], ["fnaf4he-icon", byId("icon", 59479)], ["fnaf4he-hero", L["fnaf4-hero"][9]]);
await Promise.all(jobs.map(async ([name, a]) => {
  const ext = a.url.split(".").pop();
  writeFileSync(`full/${name}.${ext}`, Buffer.from(await (await fetch(a.url)).arrayBuffer()));
  credits.push(`${name}: steamgriddb asset ${a.id}${a.author ? " by " + a.author : ""}`);
}));
writeFileSync("full/credits.txt", credits.sort().join("\n") + "\n");
console.log(jobs.length);
