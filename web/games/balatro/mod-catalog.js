// What Admin > Balatro mods fills in when a whole Drive folder of mod zips is added
// (server/balatromods.js, admin_balatro_mod_folder). Keyed by the zip's file name.
// A mod with license "" (none found, and no word from its author) is left out by the
// folder import; it can go on by hand once its author says yes.
// The list and what was tested: docs/BALATRO-MOD-LIST.md.

const gh = (path) => `https://github.com/${path}`;
const GPL = "GPL-3.0 license", MIT = "MIT license", APACHE = "Apache-2.0 license";
// (no license file: each author told the owner it can go on the list)
const YES = "The author said yes (2026-11-30)";

export const MOD_CATALOG = {
	"Steamodded_smods.zip": { title: "Steamodded", author: "Steamodded team", source: gh("Steamodded/smods"), license: GPL, about: "The mod loader most mods need. Add it first." },
	"SpectralPack_Talisman.zip": { title: "Talisman", author: "SpectralPack", source: gh("SpectralPack/Talisman"), license: GPL, about: "Lets scores go past the usual limit and can turn off scoring animations." },
	"nh6574_JokerDisplay.zip": { title: "JokerDisplay", author: "nh6574", source: gh("nh6574/JokerDisplay"), license: GPL, about: "Shows each Joker's current bonus under it." },
	"larswijn_CardSleeves.zip": { title: "CardSleeves", author: "larswijn", source: gh("larswijn/CardSleeves"), license: GPL, about: "Adds sleeves that change your deck at the start of a run." },
	"cg-223_toomanyjokers.zip": { title: "Too Many Jokers", author: "cg223", source: gh("cg-223/toomanyjokers"), license: MIT, about: "A searchable collection screen for Jokers and other cards." },
	"Eremel_Malverk.zip": { title: "Malverk", author: "Eremel", source: gh("Eremel/Malverk"), license: GPL, about: "Loads and switches texture packs." },
	"stupxd_Cartomancer.zip": { title: "Cartomancer", author: "stupxd", source: gh("stupxd/Cartomancer"), license: GPL, about: "Quality of life changes, such as a tidier deck view and Joker stacking." },
	"stupxd_Blueprint.zip": { title: "Blueprint", author: "stupxd", source: gh("stupxd/Blueprint"), license: GPL, about: "Blueprint and Brainstorm show the Joker they copy." },
	"GauntletGames-2086_Flower-Pot.zip": { title: "Flower Pot", author: "ItsFlowwey", source: gh("GauntletGames-2086/Flower-Pot"), license: MIT, about: "Keeps more stats about your runs and shows them." },
	"SleepyG11_HandyBalatro.zip": { title: "Handy", author: "SleepyG11", source: gh("SleepyG11/HandyBalatro"), license: GPL, about: "More controls and keybinds, such as quick buy and sell." },
	"WilsontheWolf_DebugPlus.zip": { title: "DebugPlus", author: "WilsontheWolf", source: gh("WilsontheWolf/DebugPlus"), license: "MPL-2.0 license", about: "Extra debug tools on top of the game's own." },
	"Breezebuilder_DismissAlert.zip": { title: "DismissAlert", author: "Breezebuilder", source: gh("Breezebuilder/DismissAlert"), license: GPL, about: "Lets you clear the ! alerts on the menus." },
	"bus693_NoTilt.zip": { title: "NoTilt", author: "bus693", source: gh("bus693/NoTilt"), license: "AGPL-3.0 license", about: "A calmer game over screen." },
	"Breezebuilder_SystemClock.zip": { title: "SystemClock", author: "Breezebuilder", source: gh("Breezebuilder/SystemClock"), license: GPL, about: "A clock on the game screen you can move and resize." },
	"kasimeka_balatro-typist-mod.zip": { title: "typist", author: "kasimeka", source: gh("kasimeka/balatro-typist-mod"), license: GPL, about: "Play the whole game from the keyboard." },
	"Tyvation_Zoomer.zip": { title: "Zoomer", author: "Tyvation", source: gh("Tyvation/Zoomer"), license: YES, about: "Scales the game's interface." },
	"PixeledLobster_Balatro-Alternative-Speed-Toggle.zip": { title: "Alternative Speed Toggle", author: "PixeledLobster", source: gh("PixeledLobster/Balatro-Alternative-Speed-Toggle"), license: GPL, about: "A checkbox during runs that switches the game speed." },
	"PixeledLobster_Quick-Hand-Selector.zip": { title: "Quick Hand Selector", author: "PixeledLobster", source: gh("PixeledLobster/Quick-Hand-Selector"), license: GPL, about: "Buttons that pick out a hand type from your cards." },
	"akashrtd_BalatroMuteUnFocus.zip": { title: "Mute When Unfocused", author: "akashrtd", source: gh("akashrtd/BalatroMuteUnFocus"), license: MIT, about: "Mutes the game while you're in another window or tab." },
	"blazingulag_Unjankify.zip": { title: "Unjankify", author: "blazingulag", source: gh("blazingulag/Unjankify"), license: YES, about: "Fixes small interface problems." },
	"SirMaiquis_Balatro-Stickers-Always-Shown.zip": { title: "Stickers Always Shown", author: "SirMaiquis", source: gh("SirMaiquis/Balatro-Stickers-Always-Shown"), license: MIT, about: "Shows win stickers on Jokers all the time." },
	"MeraGenio_UnBlind.zip": { title: "UnBlind", author: "MeraGenio", source: gh("MeraGenio/UnBlind"), license: MIT, about: "Shows the upcoming blinds while you shop." },
	"Fantom-Balatro_Fantoms-Preview.zip": { title: "Fantom's Preview", author: "Fantom", source: gh("Fantom-Balatro/Fantoms-Preview"), license: YES, about: "Shows a hand's score before you play it." },
	"DVPreview_v4.1.2.zip": { title: "Divvy's Preview", author: "DivvyCr", source: gh("DivvyCr/Balatro-Preview"), license: GPL, about: "Shows the score and money a hand will give before you play it." },
	"Balatro-Paperback_paperback.zip": { title: "Paperback", author: "PaperMoon", source: gh("Balatro-Paperback/paperback"), license: MIT, about: "New Jokers and more, in the style of the base game." },
	"Trif3ctal_Lucky-Rabbit.zip": { title: "Lucky Rabbit", author: "Trif3ctal", source: gh("Trif3ctal/Lucky-Rabbit"), license: MIT, about: "New Jokers, blinds and a new kind of consumable." },
	"kcgidw_kcvanilla.zip": { title: "kcvanilla", author: "kcgidw", source: gh("kcgidw/kcvanilla"), license: YES, about: "A small set of Jokers that look and play like the base game." },
	"the-Astra_Maximus.zip": { title: "Maximus", author: "the-Astra", source: gh("the-Astra/Maximus"), license: MIT, about: "New Jokers, decks and more, close to the base game." },
	"RainDance2871_RainyDays.zip": { title: "RainyDays", author: "RainDance2871", source: gh("RainDance2871/RainyDays"), license: MIT, about: "A small set of Jokers in the base game's style." },
	"IcebergLettuce0_Plantain.zip": { title: "Plantain", author: "IcebergLettuce", source: gh("IcebergLettuce0/Plantain"), license: MIT, about: "New Jokers that stay close to the base game." },
	"ABuffZucchini_Greener-Jokers.zip": { title: "Greener Jokers", author: "ABuffZucchini", source: gh("ABuffZucchini/Greener-Jokers"), license: YES, about: "80 Jokers, 10 challenges and 8 decks." },
	"thefaketh30ne_grab-bag.zip": { title: "Grab Bag", author: "thefaketh30ne", source: gh("thefaketh30ne/grab-bag"), license: APACHE, about: "Over 135 Jokers and other new cards." },
	"SDM0_Joker-Evolution.zip": { title: "Joker Evolution", author: "SDM0", source: gh("SDM0/Joker-Evolution"), license: YES, about: "Some Jokers can evolve into stronger ones." },
	"ItsGraphax_reddit-bonanza.zip": { title: "Reddit Bonanza", author: "ItsGraphax", source: gh("ItsGraphax/reddit-bonanza"), license: APACHE, about: "Jokers based on ideas posted on Reddit." },
	"neatoqueen_Cosmos.zip": { title: "Cosmos", author: "neatoqueen", source: gh("neatoqueen/Cosmos"), license: YES, about: "New content in the style of the base game." },
	"GauntletGames-2086_D6-Jokers.zip": { title: "D6 Jokers", author: "ItsFlowwey", source: gh("GauntletGames-2086/D6-Jokers"), license: MIT, about: "Jokers that roll dice." },
	"JeffVi_DX-Tarots.zip": { title: "DX Tarots", author: "JeffVi", source: gh("JeffVi/DX-Tarots"), license: GPL, about: "Stronger deluxe versions of tarot and other consumables." },
	"0fficialHalo_Gemstones.zip": { title: "Gemstones", author: "0fficialHalo", source: gh("0fficialHalo/Gemstones"), license: MIT, about: "Adds gemstones, a new kind of card modifier." },
	"InertSteak_Pokermon.zip": { title: "Pokermon", author: "InertSteak", source: gh("InertSteak/Pokermon"), license: GPL, about: "A full content mod where every Joker is a Pokemon." },
	"nh6574_JoyousSpring.zip": { title: "JoyousSpring", author: "nh6574", source: gh("nh6574/JoyousSpring"), license: GPL, about: "A Yu-Gi-Oh! content mod." },
};
