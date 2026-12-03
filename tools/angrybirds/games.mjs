// The Angry Birds Collection's games, in library order. One source of truth for
// tools/angrybirds/pages.mjs (each game's page) and tools/stage-site.mjs.
//
// id:    the site's game id (/games/<id>/, launcher/launcher.js, D1 games.id)
// dir:   the short name in tools/angrybirds/build.mjs (--game <dir>)
// name:  the title on the game page and in D1 games.name
// label: short name on the collection page
// file:  the game file prefix (<file>_<build>.abgame)
// about: one line on the game page
export const AB_GAMES = [
  { id: "angrybirds", dir: "classic", name: "Angry Birds", label: "Angry Birds", file: "AngryBirds",
    about: "Fling the birds at the pigs' towers in the original game." },
  { id: "angrybirdsspace", dir: "space", name: "Angry Birds Space", label: "Space", file: "AngryBirdsSpace",
    about: "Zero-gravity slingshotting around planets and gravity wells." },
  { id: "angrybirdsstarwars", dir: "starwars", name: "Angry Birds Star Wars", label: "Star Wars", file: "AngryBirdsStarWars",
    about: "Lightsabers, Force pushes and blasters across the original trilogy." },
  { id: "angrybirdsstarwars2", dir: "starwars2", name: "Angry Birds Star Wars II", label: "Star Wars II", file: "AngryBirdsStarWars2",
    about: "The prequels, plus playing on the Pork Side." },
  { id: "angrybirdsgo", dir: "go", name: "Angry Birds Go!", label: "Go!", file: "AngryBirdsGo",
    about: "Downhill kart racing on Piggy Island." },
];
export const abGame = (id) => AB_GAMES.find((g) => g.id === id);
