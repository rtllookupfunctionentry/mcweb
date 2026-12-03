# Balatro mods checked for this site

## The site's mod set (2026-11-30)

These 40 zips are in the owner's Drive folder `Downloads/Balatro Mods`. Admin > Balatro mods >
**Add a folder of mods** adds them in one go: names, authors, links and licenses come from
`web/games/balatro/mod-catalog.js`. Steamodded has to be added first by players; most mods need it.

"Played" means it was run in the browser with Steamodded: the menu, a new run, a blind and
three scored hands. "Loads" means it reached the main menu but the run was not finished.
"Checked" means only the file check (patches apply, no LuaJIT FFI or desktop-only code).

| Mod | Tested | Added by the folder import |
|---|---|---|
| Steamodded | Played | yes |
| Talisman | Played | yes |
| JokerDisplay | Played | yes |
| CardSleeves | Played | yes |
| Too Many Jokers | Played | yes |
| Malverk | Played | yes |
| Cartomancer | Played | yes |
| Blueprint | Played (its Brainstorm shader is skipped; it falls back) | yes |
| Flower Pot | Played | yes |
| Handy | Played | yes |
| DebugPlus | Played | yes |
| DismissAlert | Played | yes |
| NoTilt | Played | yes |
| SystemClock | Played | yes |
| typist | Played | yes |
| Alternative Speed Toggle | Played | yes |
| Quick Hand Selector | Played | yes |
| Mute When Unfocused (BalatroMuteUnFocus) | Played | yes |
| Stickers Always Shown | Played | yes |
| UnBlind | Played | yes |
| Zoomer | Played | yes (author said yes) |
| Unjankify | Played | yes (author said yes) |
| Fantom's Preview | Played | yes (author said yes) |
| Paperback | Loads | yes |
| Lucky Rabbit | Loads | yes |
| Maximus | Loads | yes |
| RainyDays | Loads (its Chinese text file is broken upstream) | yes |
| Plantain | Loads | yes |
| kcvanilla | Loads | yes (author said yes) |
| Greener Jokers | Loads | yes (author said yes) |
| Divvy's Preview 4.1.2 (release zip) | Checked | yes |
| Grab Bag | Checked | yes |
| Reddit Bonanza | Checked | yes |
| D6 Jokers | Checked | yes |
| DX Tarots | Checked | yes |
| Gemstones | Checked | yes |
| Joker Evolution | Checked | yes (author said yes) |
| Cosmos | Checked | yes (author said yes) |
| Pokermon | Checked | no: 56 MB, over the 40 MB pass-through limit |
| JoyousSpring | Checked | no: 47 MB, over the 40 MB pass-through limit |

The seven mods without a license file are listed with their authors' permission, given to the owner on 2026-11-30.

Left out because they can't work in the browser:

- **Cryptid** (0.5.17c and later) needs **Amulet**, which uses LuaJIT FFI (`ffi.cdef`, `ffi.C.PHYSFS_mount`).
- **Kino**: the current version has a Lua error of its own (`...` outside a vararg function in
  `compat_ui.lua`); it fails on PC too.
- **Divvy's Preview from GitHub's repo zip**: its libraries are git submodules and are missing.
  Use the release zip.

Unlock pop-ups ("Blue Deck Unlocked!") can pile up the first time a content mod starts on a
fresh save; each needs Continue before the main menu shows.

## The original survey (2026-11-29)

Made 2026-11-29 from the community mod index (skyline69/balatro-mod-index, 446 entries, no longer
updated) and a GitHub search. **None of these has been run on the site.** The check read each
project's patch files and top-level code only, not code in other folders.

## 1. Try these: Lovely only, nothing found against them (10)

| Mod | What it says it does | License |
|---|---|---|
| [Alternative Speed Toggle](https://github.com/PixeledLobster/Balatro-Alternative-Speed-Toggle) | Adds a small draggable checkbox to the in-run HUD that forces the game speed to a | GPL-3.0 |
| [BalatroMuteUnFocus](https://github.com/akashrtd/BalatroMuteUnFocus) | A lightweight Balatro mod that mutes all audio when the game window loses focus and restores it when you switch back. | MIT |
| [DebugPlus](https://github.com/WilsontheWolf/DebugPlus) | DebugPlus is a Balatro mod that adds a bunch of additional debug tools on top of Balatro's built in ones. Below are s... | MPL-2.0 |
| [DismissAlert](https://github.com/Breezebuilder/DismissAlert) | DismissAlert makes it possible to dismiss the new discovery alert icons ( ! ) on the Main Menu, Pause menu and Collec... | GPL-3.0 |
| [Divvy's Preview](https://github.com/DivvyCr/Balatro-Preview) | Simulate the score and the dollars that you will get by playing the selected cards! | GPL-3.0 |
| [NoTilt](https://github.com/bus693/NoTilt/) | A calmer game-over screen. | AGPL-3.0 |
| [Quick Hand Selector](https://github.com/PixeledLobster/Quick-Hand-Selector) | Adds a draggable panel to the in-run HUD with buttons that select a hand or a | GPL-3.0 |
| [SystemClock](https://github.com/Breezebuilder/SystemClock) | SystemClock adds a draggable, resizable, customisable clock to the game screen. | GPL-3.0 |
| [typist](https://github.com/kasimeka/balatro-typist-mod) | a fully keyboard-driven UX mod for Balatro, with a bunch of QoL keybinds. | GPL-3.0 |
| [Zoomer](https://github.com/Tyvation/Zoomer) | A Balatro mod for scaling UI. | none found |

Mods with "none found" under License: ask the author before putting them on your list.

## 2. Lovely only, but likely to break or need changes (6)

| Mod | Problem | License |
|---|---|---|
| [BalatroAudioHotSwitch](https://github.com/robertbsmith/BalatroAudioHotSwitch) | uses LuaJIT FFI, ships a Windows file | MIT |
| [BalatroBuzz](https://github.com/a-e-m/BalatroBuzz) | uses threads or the network | MIT |
| [Brainstorm](https://github.com/OceanRamen/Brainstorm) | uses LuaJIT FFI, uses nativefs (desktop file access) | MPL-2.0 |
| [BU-CB](https://github.com/OceanRamen/BU-CB) | uses LuaJIT FFI, uses nativefs (desktop file access) | none found |
| [imm](https://github.com/frostice482/balatro-imm) |  | GPL-3.0 |
| [mobile essentials](https://github.com/kasimeka/balatro-mobile-essentials-mod) | needs Steamodded (add it too) | GPL-3.0 |

## 3. Mods that use Steamodded (92)

This is where nearly all new Jokers, decks and gameplay mods are. Since 2026-11-29 Steamodded
runs in the browser (docs/BALATRO-MODS.md), so these can go on the list next to Steamodded
itself. Each still needs trying: mods using LuaJIT FFI, `//` or bit operators, or the network
won't load. Tried so far in the build check: Talisman and JokerDisplay (both patch cleanly).

| Mod | What it says it does | License |
|---|---|---|
| [0-ERROR](https://github.com/frangnosquest/0-ERROR) | balatro mod?? | MIT |
| [Ascensio](https://github.com/MarioFan597/Ascensio) | An add-on mod for Balatro's Cryptid mod that aims to add exotic versions of every vanilla and cryptid joker. | MIT |
| [Balatro-Distant-Remnants](https://github.com/GigotSavoureux/Balatro-Distant-Remnants) | A Balatro mod adding 42 custom jokers. Distant Remnants explores the game's existing systems and mechanics in novel w... | none found |
| [Balatro-Hevven](https://github.com/TheAlternateDoctor/Balatro-Hevven) | A mod for Balatro that adds Rhythm Heaven themed cards! | none found |
| [balatro-monarchy](https://github.com/itsmythie/balatro-monarchy) | A Vanilla+ Balatro mod that expands on the base game, and opens new avenues to play. | MIT |
| [Balatro-Planet-Card-Cash-Out-Mod](https://github.com/antler5/Balatro-Planet-Card-Cash-Out-Mod) | "Use" a planet card while the cash-out animations play. | GPL-3.0 |
| [Balatro-Stickers-Always-Shown](https://github.com/SirMaiquis/Balatro-Stickers-Always-Shown) | Welcome to the "Stickers Always Shown" mod repository for Balatro! This mod is designed to enhance your gameplay expe... | MIT |
| [BalatroAP](https://github.com/BurndiL/BalatroAP) | A mod for the game Balatro that allows it to connect to an Archipelago server | MIT |
| [BalatroBakery](https://github.com/BakersDozenBagels/BalatroBakery) | A miscellaneous Balatro mod | GPL-3.0 |
| [Balatromon](https://github.com/ChubbyMeel/Balatromon) | Digimon Balatro Mod | GPL-3.0 |
| [BalatroMultiplayerPvP](https://github.com/Balatro-Multiplayer/BalatroMultiplayerPvP) | A PvP Multiplayer Mod for Balatro | GPL-3.0 |
| [BalatroTCG](https://github.com/BalatroTCG/BalatroTCG) | Balatro Trading card game Mod | none found |
| [BlackHole](https://github.com/Aurelius7309/BlackHole) | Accessibility/Screenreader mod for Balatro | none found |
| [Blueprint](https://github.com/stupxd/Blueprint) | Dynamically changes blueprint and brainstorm texture to the joker they are copying. | GPL-3.0 |
| [Cardsauce](https://github.com/BarrierTrio/Cardsauce) | A Balatro mod made for Vinesauce! | GPL-3.0 |
| [CardSleeves](https://github.com/larswijn/CardSleeves) | CardSleeves Balatro Mod | GPL-3.0 |
| [Cartomancer](https://github.com/stupxd/Cartomancer) | Balatro mod with quality of life improvements and some small optimizations, mainly aimed for better experience with e... | GPL-3.0 |
| [CelesteCardCollection](https://github.com/AuroraKy/CelesteCardCollection) | A balatro mod using steamodded revolving around a celeste card theme | MPL-2.0 |
| [cmykl](https://github.com/comykel/cmykl) | A "Vanilla+" Balatro Mod for jokers you probably won't  use | none found |
| [Cosmos](https://github.com/neatoqueen/Cosmos) | Cosmos is a vanilla-like Balatro mod. | none found |
| [Cryptid](https://github.com/SpectralPack/Cryptid) | An unbalanced Balatro mod | GPL-3.0 |
| [D6-Jokers](https://github.com/GauntletGames-2086/D6-Jokers) | A Balatro mod that adds a new kind of joker, embracing the best thing in the world: GAMBLING | MIT |
| [DebugPlusPlus](https://github.com/jogla-the-wizard/DebugPlusPlus) | A Balatro mod to ease common actions when debugging mods | none found |
| [DX-Tarots](https://github.com/JeffVi/DX-Tarots) | A Balatro mod that adds Deluxe consumables! | GPL-3.0 |
| [Entropy](https://github.com/lord-ruby/Entropy) | An extremely chaotic mod for balatro | GPL-3.0 |
| [ExtraCredit](https://github.com/GuilloryCraft/ExtraCredit) | A small-scale vanilla-style content mod for Balatro University! | none found |
| [Fantoms-Preview](https://github.com/Fantom-Balatro/Fantoms-Preview) | Fantom's Preview is a QoL mod for balatro allowing for a preview of score before submitting the hand. | none found |
| [Finity](https://github.com/frangnosquest/Finity) | A Balatro mod that is all about befriending your foes | GPL-3.0 |
| [Flower Pot](https://github.com/GauntletGames-2086/Flower-Pot) | A mod that improves tracking and displaying of player stats. | MIT |
| [Gem-Pokermon](https://github.com/TGem7/Gem-Pokermon) | An Add On for the Pokermon Balatro mod | GPL-3.0 |
| [Gemstones](https://github.com/0fficialHalo/Gemstones) | A Balatro mod that adds a new Card Modifier - Gemstones | MIT |
| [grab-bag](https://github.com/thefaketh30ne/grab-bag) | Grab Bag is a Balatro mod that currently adds 135+ Jokers, and other miscellaneous content. | Apache-2.0 |
| [Greener-Jokers](https://github.com/ABuffZucchini/Greener-Jokers) | A Balatro mod with 80 Jokers, 10 Challenges, and 8 Decks | none found |
| [HandyBalatro](https://github.com/SleepyG11/HandyBalatro) | Handy - a lovely mod which adds new controls and keybinds to the game | GPL-3.0 |
| [Holotro](https://github.com/RivFalcon/Holotro) | Holotro: A Hololive-themed fanmade Balatro mod | none found |
| [Hot-Potato](https://github.com/Balatro-Potato-Patch/Hot-Potato) | Mod Developer Chaos | MIT |
| [HunggMod](https://github.com/HunggViEn/HunggMod) | Balatroll - A chaotic Vietnamese-flavored Balatro mod | GPL-3.0 |
| [ISAT-Balatro](https://github.com/aNyoomie/ISAT-Balatro) | In Stars and Time themed Balatro Content Mod | none found |
| [Joker Loadouts](https://github.com/cg-223/Joker-Loadouts) | Adds buttons above your Joker slots that act as loadouts. | MIT |
| [Joker-Evolution](https://github.com/SDM0/Joker-Evolution) | A Balatro mod that gives an evolution to a few jokers | none found |
| [JokerDisplay](https://github.com/nh6574/JokerDisplay) | Simple Balatro mod that displays information such as modifiers or relevant hands, ranks or suits under Jokers. | GPL-3.0 |
| [JoyousSpring](https://github.com/nh6574/JoyousSpring) | Yu-Gi-Oh! Mod for Balatro | GPL-3.0 |
| [kcvanilla](https://github.com/kcgidw/kcvanilla) | Balatro mod. A small pack of plausible Jokers with a faithful art style. Intended to look and feel as vanilla as poss... | none found |
| [Kino](https://github.com/icyethics/Kino) | a balatro mod for movie dorks | GPL-3.0 |
| [Lucky-Rabbit](https://github.com/Trif3ctal/Lucky-Rabbit) | Vanilla+ Balatro mod featuring new Jokers, blinds, and a new consumable type! | MIT |
| [Madcap](https://github.com/RGBeet/Madcap) | Mod for Balatro | none found |
| [Magic-the-Jokering](https://github.com/thaeta-of-diamonds/Magic-the-Jokering) | A Balatro mod that adds cards and mechanics from Magic: the Gathering. | none found |
| [Malverk](https://github.com/Eremel/Malverk) | A Balatro mod that handles texture packs | GPL-3.0 |
| [Maximus](https://github.com/the-Astra/Maximus) | A vanilla-inspired mod that brings new ideas to Balatro | MIT |
| [Menthol](https://github.com/wingedcatgirl/Menthol) | A mod for Balatro that adds a bunch of things I found amusing. | custom (read it) |
| [Multi Text Box](https://github.com/RivFalcon/MultiTextBox) | * Notice: This mod is passively supportive, which means: | none found |
| [my_balatro_mods](https://github.com/betmma/my_balatro_mods) | some mods about game Balatro. Use Steamodded (https://github.com/Steamopollys/Steamodded) to load them. | none found |
| [NachosPokermonDip](https://github.com/Eternalnacho/NachosPokermonDip) | This is an add-on mod for Pokermon - an add-on mod for Balatro. | GPL-3.0 |
| [Neuratro](https://github.com/1srscx4/Neuratro) | Neuro Balatro Mod | none found |
| [opandoras-box](https://github.com/ohpahn/opandoras-box) | Opandora's Box - A Balatro mod | none found |
| [paperback](https://github.com/Balatro-Paperback/paperback) | Steamodded v1.0.0+ :: A vanilla centered mod built upon expanding the base game by PaperMoon | MIT |
| [Partner-API](https://github.com/Icecanno/Partner-API) | A Fun-filled Vanilla Balatro Content API Mod | none found |
| [PayasTerribleAdditions](https://github.com/hayaunderscore/PayasTerribleAdditions) | Balatro mod. | GPL-3.0 |
| [Phanta](https://github.com/GhostSalt/Phanta) | Ghost/spiritually-themed Balatro mod pack! Requires Flipbook, get it here: https://github.com/GhostSalt/Flipbook | GPL-3.0 |
| [Plantain](https://github.com/IcebergLettuce0/Plantain) | An aggressively vanilla Balatro content mod | MIT |
| [PokerLeven](https://github.com/DecoXFE/PokerLeven) | An Inazuma Eleven mod for Balatro | none found |
| [Pokermon](https://github.com/InertSteak/Pokermon) | A full content Balatro mod where every joker is a Pokemon. | GPL-3.0 |
| [PokermonPlus](https://github.com/SonfiveTV/PokermonPlus) | This is an add-on mod for Pokermon, an add-on mod for Balatro | GPL-3.0 |
| [Potassium](https://github.com/SpectralPack/Potassium) | Banana-flavored Balatro April Fools mod | none found |
| [Prism](https://github.com/blazingulag/Prism) | Prism is a content mod that aims to enrich the Balatro experience while maintaining the vanilla feel | none found |
| [profiles-plus](https://github.com/DigitalDetective47/profiles-plus) | A Balatro Mod which enhances the profile selection screen | Unlicense |
| [RainyDays](https://github.com/RainDance2871/RainyDays) | A Balatro mod, containing a small collection of Vanilla-style jokers | MIT |
| [re:Unlock All](https://github.com/wingedcatgirl/re-Unlock-All) | Brings back the Unlock All button if you switch mods and need it again. | custom (read it) |
| [reddit-bonanza](https://github.com/ItsGraphax/reddit-bonanza) | A Balatro mod with many Joker ideas suggested on reddit. | Apache-2.0 |
| [RiftRaft](https://github.com/vitellaryjr/RiftRaft) | a balatro mod about negatives and duplication | none found |
| [Rofflatro](https://github.com/MamiKeRiko/Rofflatro) | The Roffle Balatro Mod | none found |
| [Sagatro](https://github.com/HuyTheKiller/Sagatro) | A mod that brings fairy tale elements to Balatro. | GPL-3.0 |
| [sarcpot-mod](https://github.com/SarcPot/sarcpot-mod) | A balatro mod for the girls, gays and indie game fans | Unlicense |
| [Showdown](https://github.com/Mistyk1/Showdown) | A balatro mod made for fun | none found |
| [Silk Touch](https://github.com/HuyTheKiller/SilkTouch) | A Balatro mod that brings mobile version's touch controls as an API to PC/Mac. | GPL-3.0 |
| [Smallpox](https://github.com/cosmeggo/Smallpox) | A collaborative Balatro mod where everyone adds one Joker! | none found |
| [SpectrumFramework](https://github.com/wingedcatgirl/SpectrumFramework) | A mod for Balatro that adds Spectrum hands (five cards, each of a different suit), for use alongside mods that add suits | custom (read it) |
| [sticky-fingers](https://github.com/eramdam/sticky-fingers) | A Balatro mod that brings "touch" controls to Balatro on PC/Mac, making it a bit more fun to play on desktop and impr... | none found |
| [suikalatro](https://github.com/pi-cubed-cat/suikalatro) | Balatro x Suika Game! A mod for Balatro that forgoes playing with cards and poker hands, to playing with balls and co... | GPL-3.0 |
| [The-Binding-of-Jimbo](https://github.com/Maelmc/The-Binding-of-Jimbo) | Balatro mod based on The Binding of Isaac | none found |
| [The-World-Ends-With-Jimbo](https://github.com/parchmentEngineer/The-World-Ends-With-Jimbo) | A mod for Balatro that adds pins and brands from The World Ends With You | none found |
| [TOGAPackBalatro](https://github.com/TheOneGoofAli/TOGAPackBalatro) | A personal timewaster project that is a mod for Balatro. | GPL-3.0 |
| [toomanyjokers](https://github.com/cg-223/toomanyjokers) | An enhanced collection mod for Balatro | MIT |
| [Troubadour](https://github.com/Eternalnacho/Troubadour) | A Quality of Life mod for Balatro | GPL-3.0 |
| [Tsunami](https://github.com/Maratby/Tsunami) | Fusing Splash with Every Joker [REQUIRES FUSION-JOKERS] | GPL-2.0 |
| [TwitchBlinds](https://github.com/SleepyG11/TwitchBlinds) | Balatro mod for interaction with Twitch | none found |
| [UnBlind](https://github.com/MeraGenio/UnBlind) | a Balatro mod. See BLINDS while shopping | MIT |
| [undertale-balatro](https://github.com/WhitetailAni/undertale-balatro) | An Undertale/Deltarune mod for Balatro | MIT |
| [Unjankify](https://github.com/blazingulag/Unjankify) | A Balatro mod that fixes various UI issues | none found |
| [Vietnamese Balatro](https://github.com/HuyTheKiller/VietnameseBalatro) | Adds Vietnamese localization to Balatro. See the in-game description to know which mods also support Vietnamese. | GPL-3.0 |
| [Visibility](https://github.com/GunnableScum/Visibility) | A balatro mod. | CC0-1.0 |
| [Wormhole](https://github.com/Balatro-Potato-Patch/Wormhole) | The mod created during MurphyObv's Sealab Joker Jam! | MIT |
