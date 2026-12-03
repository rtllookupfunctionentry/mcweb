# Games that could come to the site

Written 2026-11-29. Routes and verdicts follow the engine table in `PORTING-GUIDE.md` section 4.

**How sure** says how well the engine and build type are known:

- **Checked here**: `node tools/porting/port.mjs detect` was run on the copy installed on this PC.
- **Sourced**: a page found today names the engine (links at the end). The exact build type may still need checking.
- **From memory**: not checked today. Run `port.mjs detect` on a real copy before promising it.

For Unity, Mono and IL2CPP decide everything: Mono has `<Game>_Data/Managed/Assembly-CSharp.dll`. For GameMaker, VM (code in `data.win`) and YYC (no code) decide it. Any GameMaker port is also a large job, because there's no web runtime for it yet.

Effort: **hours** (the toolkit does most of it), **days**, **weeks**.
Chromebook: **good** (should run well on 4 GB), **ok** (should run with care), **heavy** (likely too much).

## Ranked list

| # | Game | Engine / build | Route | Effort | Chromebook | Online | Why players want it | Notes | How sure |
|--:|------|----------------|-------|--------|------------|--------|---------------------|-------|----------|
| 1 | Friday Night Funkin' | HaxeFlixel; has an official HTML5 build | HTML5 page | hours | good | no | Everyone knows it; short songs, replayable | Open source. Use the official web build | From memory |
| 2 | OMORI | RPG Maker MV | auto (page + shim) | days | ok | no | Huge with teens | Game data is encrypted; Steam check to stub; about 3 GB | Sourced (MV) |
| 3 | Fear & Hunger | RPG Maker MV | auto | hours | good | no | Popular horror, lots of videos | Very mature content: decide first whether it belongs on a school-age site | Sourced |
| 4 | Fear & Hunger 2: Termina | RPG Maker MV | auto | hours | ok | no | Same as above | Same content warning | Sourced (series) |
| 5 | Buckshot Roulette | Godot 4 | auto | days | ok | yes (added later) | Short, tense rounds; very popular | Online uses Steam: stub it or use the site relay. 3D, so test the GPU load | Sourced |
| 6 | Halls of Torment | Godot (3 or 4: check) | auto | hours to days | ok | no | Survivors-like with short runs | Steam calls to stub | Sourced (Godot) |
| 7 | WEBFISHING | Godot 3.5 with GodotSteam | auto + networking | days | ok | yes (Steam lobbies) | Relaxed hangout with friends | Lobbies must move to the site relay. GDWeave suggests 3.5; confirm | Sourced (Godot) |
| 8 | Cassette Beasts | Godot 3 | auto | days | ok / heavy | co-op on one screen | Pokemon-like, long play | About 1 GB; 3D world | Sourced |
| 9 | Cruelty Squad | Godot 3 | auto | days | ok | no | Cult hit | Small. Crude content | From memory |
| 10 | SNKRX | LÖVE | auto (love.js) | hours | good | no | Cheap, quick roguelite | Open source too | From memory |
| 11 | Moonring | LÖVE | auto | hours | good | no | Free retro RPG | Slower audience | From memory |
| 12 | Papers, Please | OpenFL, later Unity | check the copy | days | good | no | Famous, short days | The route depends on which build you have | From memory |
| 13 | Doki Doki Literature Club | Ren'Py | semi (RenPyWeb) | days | good | no | Very well known | Horror content; the Plus version is Unity, so use the original | From memory |
| 14 | OneShot (original) | RPG Maker XP | manual (mkxp-z) | weeks | good | no | Loved story game | The route is untried here | From memory |
| 15 | To the Moon (original) | RPG Maker XP | manual (mkxp-z) | weeks | good | no | Story classic | The newer release is a different engine | From memory |
| 16 | Yume Nikki | RPG Maker 2003 | semi (EasyRPG) | hours | good | no | Cult classic, free | EasyRPG is built for this | From memory |
| 17 | Bad Ice-Cream / classic Flash hits | Flash | auto (Ruffle) | hours each | good | some (same keyboard) | Instant, short, two players on one keyboard | Many Flash games could ship as one collection | Route proven here |
| 18 | Fancy Pants Adventures (Flash) | Flash | auto | hours | good | no | Remembered platformer | Part of the collection above | From memory |
| 19 | Fireboy and Watergirl series | Flash / HTML5 | auto | hours | good | same keyboard | Two-player school favourite | Check each version's licence | From memory |
| 20 | The Binding of Isaac (original Flash) | Flash | auto (Ruffle) | days | ok | no | Huge roguelike | Only the old Flash game; Rebirth is its own C++ engine | From memory |
| 21 | Super Meat Boy (Flash, Meat Boy) | Flash | auto | hours | good | no | Hard platformer | The Flash prototype only | From memory |
| 22 | Celeste | .NET XNA/FNA | manual (FNA wasm) | days to weeks | ok | no | Top platformer | A community browser build (celeste-wasm) shows it works with FNA. FMOD audio is the main job. About 1 GB | Sourced (FNA/MonoGame) |
| 23 | TowerFall Ascension | .NET XNA/FNA | manual | weeks | good | same screen, 4 players | Great party game | Same route as Terraria | From memory |
| 24 | SpeedRunners | .NET XNA | manual | weeks | ok | yes (Steam) | Short races with friends | Online needs the relay | From memory |
| 25 | Bastion | .NET FNA (listed) | manual | weeks | ok | no | Well loved action RPG | Check the build; large audio | Sourced (weak) |
| 26 | FEZ | .NET FNA (reported) | manual | weeks | ok | no | Puzzle classic | Engine only reported by players | Sourced (weak) |
| 27 | A Short Hike | Unity (Mono expected) | semi (AssetRipper to WebGL) | days | good | no | Short, relaxing, small | Small 3D with simple shaders: a good Unity test | From memory |
| 28 | Muck | Unity Mono | semi + networking | weeks | ok / heavy | yes (Steam) | Free co-op survival | Mods copy DLLs from Muck_Data/Managed, so likely Mono | Sourced (likely Mono) |
| 29 | R.E.P.O. | Unity (BepInEx mods) | semi + networking | weeks | heavy | yes | Very popular co-op | Check Mono and the render pipeline first; 3D and voice are heavy | Sourced (Unity only) |
| 30 | Content Warning | Unity (BepInEx mods) | semi + networking | weeks | heavy | yes | Funny co-op videos | Same checks as R.E.P.O. | Sourced (Unity only) |
| 31 | Untitled Goose Game | Unity (Mono expected) | semi | days to weeks | ok | same screen | Everyone knows the goose | Custom look: shaders are the risk | From memory |
| 32 | Enter the Gungeon | Unity Mono | semi | weeks | ok | same screen | Top roguelite | Big content, Wwise audio | From memory |
| 33 | Hollow Knight | Unity Mono | semi | weeks | heavy | no | Extremely wanted | About 9 GB installed: likely too big for most Chromebooks | From memory |
| 34 | Cuphead | Unity Mono | semi | weeks | heavy | same screen | Very wanted | Huge animation textures and memory | From memory |
| 35 | Undertale | GameMaker VM | manual | weeks (new runtime) | good | no | Still huge with teens | Needs a GameMaker web runtime. It would unlock others too | From memory |
| 36 | Deltarune | GameMaker | manual | weeks | good | no | Very wanted | Shares that runtime job (the Roblox port did one in Luau) | From memory |
| 37 | Pizza Tower | GameMaker (VM or YYC: check), FMOD | manual | weeks | ok | no | Big with teens | If it's YYC, there's no code to convert | Sourced (GameMaker) |
| 38 | Nubby's Number Factory | GameMaker (check) | manual | weeks | good | no | Cheap, addictive | Same runtime job | From memory |
| 39 | Rabbit and Steel | GameMaker (data.win) | manual | weeks | ok | yes | Co-op roguelite | Installed on this PC | Checked here |

## Looked at, and not worth it

- **Lethal Company**: Unity 2022.3 Mono, but **HDRP**, which Unity can't build for the web (checked here).
- **Castle Crashers, My Singing Monsters, Worms W.M.D.**: native engines with nothing to translate (checked here). Stream them.
- **Vampire Survivors (current)**: moved to Unity in version 1.6, and a player reports IL2CPP. Only the old pre-1.6 web version could run as HTML5, and it's no longer updated.
- **Phasmophobia, Schedule I, Crab Game**: reported as IL2CPP (from memory). That means a rebuild.
- **Unreal and Source games** (Chained Together, Only Up!, Counter-Strike 2, Left 4 Dead 2, Portal 2): stream only.
- **Godot C# games**: Godot can't export C# to the web.

## Top 10 to do next

1. Friday Night Funkin' (hours, runs anywhere)
2. A Flash collection: Fireboy and Watergirl, Fancy Pants, Bad Ice-Cream and others (hours each, proven route, two players on one keyboard)
3. Halls of Torment (Godot, short runs)
4. Buckshot Roulette (Godot, very popular, short)
5. WEBFISHING (Godot, friends hang out; the site already has rooms)
6. OMORI (MV, huge demand)
7. SNKRX (LÖVE, hours)
8. A Short Hike (small Unity, builds Unity experience)
9. Celeste (known browser route through FNA)
10. A GameMaker web runtime, tried on Undertale first (weeks, but it unlocks Deltarune, Pizza Tower if VM, and many more)

## Poll to put in front of players

Which would you play most? Pick up to 3.

1. Friday Night Funkin'
2. Buckshot Roulette
3. WEBFISHING
4. OMORI
5. Celeste
6. Undertale
7. Deltarune
8. Pizza Tower
9. Hollow Knight
10. Cuphead
11. Halls of Torment
12. Enter the Gungeon
13. Untitled Goose Game
14. A Short Hike
15. Cassette Beasts
16. TowerFall
17. Fireboy and Watergirl (and other old favourites)
18. Doki Doki Literature Club

Leave 9 and 10 out of the poll if you don't want to promise heavy games.

If you like the idea, the Feedback tab's game suggestions could become a vote on this list (not built; say if you want it).

## Sources

- Godot showcase, Buckshot Roulette: https://godotengine.org/article/godot-showcase-buckshot-roulette/
- GDWeave (WEBFISHING mod loader for Godot): https://github.com/NotNite/GDWeave
- WEBFISHING modding wiki: https://notnite.github.io/webfishing-mod-wiki/guides/modding-godot
- Godot showcase, Cassette Beasts: https://godotengine.org/article/godot-showcase-cassette-beasts/
- Halls of Torment developer interview: https://fullcleared.com/?p=16901
- OMORI and RPG Maker MV: https://medium.com/@itsaverymarie/omori-and-rpg-maker-mv-d6e05409b22b
- Fear & Hunger (Wikipedia): https://en.wikipedia.org/wiki/Fear_%26_Hunger
- Pizza Tower on SteamDB: https://steamdb.info/tech/Engine/GameMaker
- Pizza Tower data files: https://tcrf.net/Help:Contents/Finding_Content/Game_Engines/GameMaker:_Studio
- celeste-wasm: https://github.com/MercuryWorkshop/celeste-wasm
- Vampire Survivors moves to Unity: https://www.gamingonlinux.com/2023/08/vampire-survivors-co-op-and-new-game-engine-upgrade-is-live
- Muck mod build notes: https://github.com/Supercolbat/Muck1337
- BepInEx (Mono and IL2CPP): https://github.com/bbepis/BepInEx
