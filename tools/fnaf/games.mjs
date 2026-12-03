// The FNAF Collection's games: each is a game of its own on the site (its own
// page /games/<id>/, game file and install), listed together in the launcher
// as "FNAF Collection" (web/launcher/launcher.js GROUPS).
//   id     the site's game id (D1 games row, page path, caches)
//   dir    the FNAFPort work folder name (FNAFPort/tools/run_all.sh)
//   name   the full name; label: its name in the collection's dropdown
//   file   the game file's name before _<build>.fnafgame
//   exe    the game's .exe under "Downloads\Five Nights at Freddy’s"
//   about  one line for its page
export const FNAF_GAMES = [
  { id: "fnaf1", dir: "fnaf1", name: "Five Nights at Freddy's", label: "FNAF 1", file: "FNAF1",
    exe: "Five Nights at Freddy’s/FiveNightsatFreddys.exe",
    about: "The first game: five nights in the office at Freddy Fazbear's Pizza, with the doors, lights and cameras." },
  { id: "fnaf2", dir: "fnaf2", name: "Five Nights at Freddy's 2", label: "FNAF 2", file: "FNAF2",
    exe: "Five Nights at Freddy’s 2/FiveNightsatFreddys2.exe",
    about: "No doors this time: the mask, the flashlight and the music box." },
  { id: "fnaf3", dir: "fnaf3", name: "Five Nights at Freddy's 3", label: "FNAF 3", file: "FNAF3",
    exe: "Five Nights at Freddy’s 3/FiveNightsatFreddys3.exe",
    about: "Thirty years later at Fazbear's Fright, with the audio, camera and vent systems." },
  { id: "fnaf4", dir: "fnaf4", name: "Five Nights at Freddy's 4", label: "FNAF 4", file: "FNAF4",
    exe: "Five Nights at Freddy’s 4/FiveNightsatFreddys4.exe",
    about: "A bedroom, a flashlight and listening at the doors." },
  { id: "fnaf4he", dir: "fnaf4he", name: "FNaF 4: Halloween Edition", label: "FNAF 4: Halloween Edition", file: "FNAF4HalloweenEdition",
    exe: "Five Nights at Freddy’s 4/HalloweenEdition.exe",
    about: "FNAF 4's Halloween update as its own game." },
  { id: "fnafworld", dir: "world", name: "FNaF World", label: "FNaF World", file: "FNaFWorld",
    exe: "FNaF World/fnaf-world.exe",
    about: "The role-playing game: build a party and explore." },
  { id: "fnafsl", dir: "sl", name: "Sister Location", label: "Sister Location", file: "SisterLocation",
    exe: "Five Nights at Freddy’s Sister Location/SisterLocation.exe",
    about: "Five nights of work at Circus Baby's Entertainment and Rental." },
  { id: "fnafucn", dir: "ucn", name: "Ultimate Custom Night", label: "Ultimate Custom Night", file: "UltimateCustomNight",
    exe: "Ultimate Custom Night/Ultimate Custom Night.exe",
    about: "Pick from 50 animatronics and set each one's difficulty." },
];
export const fnafGame = (id) => FNAF_GAMES.find((g) => g.id === id);
