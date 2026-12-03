import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const L = JSON.parse(readFileSync("list.json"));
const P = {
  angrybirds: { hero: 0, grid: 0, logo: 0, icon: 0 },
  angrybirdsspace: { hero: 0, grid: 0, logo: 1, icon: 0 },
  angrybirdsstarwars: { hero: 0, grid: 0, logo: 0, icon: 0 },
  angrybirdsstarwars2: { hero: 0, grid: 0, logo: 0, icon: 0 },
  angrybirdsgo: { hero: 0, grid: 0, logo: 1, icon: 2 },
  badpiggies: { hero: 0, grid: 1, logo: 0, icon: 3 },
};
// The picks already in CREDITS.txt are found by asset number (the list's order changes over time).
const PINNED = Object.fromEntries([...readFileSync(new URL("CREDITS.txt", import.meta.url), "utf8").matchAll(/^(\S+): steamgriddb asset (\d+)/gm)].map((m) => [m[1], +m[2]]));
mkdirSync("full", { recursive: true });
const jobs = [], credits = [];
for (const [id, p] of Object.entries(P)) for (const [type, k] of Object.entries(p)) {
  const list = L[`${id}-${type}`], pin = PINNED[`${id}-${type}`];
  const a = pin ? list.find((x) => x.id === pin) : list[k];
  if (!a) throw new Error(`${id}-${type}: asset ${pin} isn't in the list`);
  jobs.push([`${id}-${type}`, a]);
}
await Promise.all(jobs.map(async ([name, a]) => {
  const ext = a.url.split(".").pop().split("?")[0];
  writeFileSync(`full/${name}.${ext}`, Buffer.from(await (await fetch(a.url)).arrayBuffer()));
  credits.push(`${name}: steamgriddb asset ${a.id}${a.author ? " by " + a.author : ""}`);
}));
writeFileSync("full/credits.txt", credits.sort().join("\n") + "\n");
console.log(jobs.length);
