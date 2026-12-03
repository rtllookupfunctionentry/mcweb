// The collection's games: the site's game id (header.game in the game file) -> how to run it.
// `ready: false` games can be installed but don't run yet.
export const GAMES = {
	angrybirds: { title: 'Angry Birds', short: 'Classic', glue: () => import('./classic.js').then(m => ({ install: m.installClassic, info: m.CLASSIC })), ready: true },
	angrybirdsspace: { title: 'Angry Birds Space', short: 'Space', glue: () => import('./fusion.js').then(m => ({ install: m.installFusion, info: m.SPACE })), ready: true },
	angrybirdsstarwars: { title: 'Angry Birds Star Wars', short: 'Star Wars', glue: () => import('./fusion.js').then(m => ({ install: m.installFusion, info: m.STARWARS })), ready: true },
	angrybirdsstarwars2: { title: 'Angry Birds Star Wars II', short: 'Star Wars II', glue: () => import('./fusion.js').then(m => ({ install: m.installFusion, info: m.STARWARS2 })), ready: true },
	angrybirdsgo: { title: 'Angry Birds Go!', short: 'Go!', glue: () => import('./go.js').then(m => ({ install: m.installGo, info: m.GO })), ready: true },
};
export const GAME_IDS = Object.keys(GAMES);
