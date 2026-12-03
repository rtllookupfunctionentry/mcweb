-- Past patch notes (2026-10-22), written from docs/PORT_STATUS.md and the build history.
-- INSERT OR IGNORE: running it again never overwrites notes edited on the site.
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 1, 'First playable build', '- Minecraft Java Edition 26.2 runs in a web browser
- Reaches the title screen and creates Survival, Creative and superflat worlds
- Walking, swimming, breaking and placing blocks, the inventory, chat and commands work
- Worlds, your hotbar and your options are saved in the browser and are still there after a page reload
- No Microsoft sign-in: you choose a player name and play offline
- Uses WebGPU graphics; at this point it had only been run on a desktop PC', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 2, 'Freeze work and one-file install', '- New: install the game from a single game file (about 390 MB with sounds), so it can be carried to another device
- Every part of the game file is checked as it installs, and PLAY works without the PC that built it
- Per-frame graphics and sound calls no longer create throwaway objects, aimed at the short freezes when flying into new terrain
- Network data between the game and its built-in server moves on a leaner path
- The built-in server drops a thread-safety check the browser doesn''t need', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 3, 'WebGL2 graphics and multiplayer with friends', '- New: WebGL2 graphics for devices without WebGPU, such as Chromebooks; it is picked automatically
- Fixed: the volume sliders now change the game''s volume
- Fixed: the underwater sound stops when you leave the water, and looping sounds follow their volume and position as you move
- New: friends can join your world from their browser. INVITE FRIENDS on the pause menu gives an invite code, and friends answer through JOIN A FRIEND on the start page
- The host''s browser runs the world; no server program is needed', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 4, 'World codes and chunk generation off the tick', '- Hosting now gives one 6-character world code, and any number of friends can type the same code to join
- The long manual codes still work as a fallback
- Friends are dropped when the host leaves the world or closes the tab, and notice a vanished host after about 5 seconds
- Terrain generation moved out of the server tick, so the world keeps running while new chunks generate
- On devices with 4 or fewer cores, the frame rate is held to 30 while the server catches up
- Startup errors now show the full error text
- Graphics change aimed at the Chromebook bug where only text was visible
- The start page is now a plain how-to page', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 5, 'Light settings for weak devices', '- Weak devices (4 or fewer cores, or 4 GB of memory or less) start once with light video settings: render distance 5, flat lighting, fast leaves, no clouds, minimal particles
- After that your own video settings are kept between launches; render distance is no longer reset every time
- On weak devices Fancy and Fabulous graphics fall back to the light settings, since Fancy could run out of memory
- Weak devices draw the world at 75% resolution and lower it further on their own when the frame rate drops
- The ` (backquote) key works as F3 for keyboards without F keys
- Importing the game file is faster, and PLAY is ready while sounds are still importing
- Faraway mobs with no target think every other tick
- Chests, signs and other block entities draw at a shorter distance on weak devices
- The loading screen waits until the terrain around you is visible', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 6, 'Less overhead per frame', '- More of the game''s per-frame calls to the page use the faster path, with less memory churn
- Sound listener updates and frame reports moved to the faster path too
- Fewer log messages during play
- Added an optional performance readout for troubleshooting slow devices', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 7, 'Fast terrain renderer for Chromebooks', '- New: with WebGL2 graphics (used on Chromebooks), plain full blocks are drawn by a faster terrain renderer
- Water, plants, slabs, stairs, glass, leaves, mobs and block entities are still drawn the normal way
- It only runs with Smooth Lighting off, which is the weak-device default
- If the fast renderer fails, the game goes back to normal drawing on its own
- Smooth lighting and the chunk fade-in are not part of the fast renderer', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 8, 'Fast terrain fix', '- Fixed: the fast terrain renderer drew nothing because of a depth-test mistake
- Removed graphics readbacks that ran every frame (about 16 ms a frame on the test Chromebook)
- Known issue: walking into new terrain in a normal world could run out of memory and crash the tab (fixed in build 9)', 1792152000000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 9, 'Graphics overhaul and crash fix', '- Fixed: the out-of-memory crash when walking into new chunks
- Graphics buffers are no longer copied back from the graphics chip every frame
- Far fewer graphics calls per frame: settings that haven''t changed are not sent again
- Game data reaches the graphics code in bigger pieces
- Graphics error checks run every 2 seconds instead of stalling each frame
- Leaves and glass now use the fast terrain renderer
- Far-away terrain is freed from memory sooner
- On the test Chromebook: about 20 FPS in a normal world and 30 FPS on superflat, up from about 6.5 FPS', 1792238400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 10, 'Faster chunk loading and touchpad mode', '- Weak devices build chunk meshes every frame instead of waiting for spare time
- Chunks made only of fast-terrain blocks skip the normal block-by-block pass
- Each terrain layer is drawn in one call where the browser supports it
- Weak devices ask the server for more chunks per tick
- The server gives terrain generation more time on weak devices
- Terrain in the direction you face is generated ahead of time, just past your view distance
- New: Touchpad mode (checkbox under PLAY). R works as the right mouse button for placing, using, eating, drawing a bow or blocking; clicks stay left-click', 1792238400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 11, 'Speed test build', '- Test build made with a higher compiler optimization setting, used only to compare speed
- It was not faster (about 2% slower per frame in the PC test), so build 12 went back to the usual setting
- No gameplay changes', 1792238400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 12, 'Plants and small blocks on fast terrain', '- Grass, flowers, ferns, crops, slabs, stairs, fences, walls, rails, torches and other small blocks now use the fast terrain renderer
- They follow the same flat-lighting rules as normal drawing, including the random offsets of flowers and grass
- Blocks with see-through parts, block entities or water inside them still draw the normal way
- In a test world on a PC, entering a new world took about 18 seconds instead of 27
- Screenshots with the fast renderer on and off matched', 1792238400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 13, 'Structures fixed, ready-made worlds', '- Fixed: villages, outposts, mansions, ruined portals, trial chambers, ancient cities, igloos, shipwrecks and fossils were generated empty in every earlier build
- Worlds made before this build keep empty structures in chunks that were already generated; new chunks are fine
- New: ten ready-made worlds on the site, from famous seeds and picked spawns, each with Add to my worlds and a download link
- Fixed: a world imported while the game was running was deleted again on reload
- Known issue: new players spawn at 0 0, which can be in the ocean
- Known issue: the pause menu does not pause the world
- Known issue: saving with a structure block doesn''t work yet', 1792238400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 14, 'Faster world generation', '- Terrain noise is calculated with faster code; the terrain itself is unchanged
- Biome lookups are faster
- Opening a world no longer works out every stronghold up front; each one is placed when you get near it, or when you use /locate or an eye of ender
- Surface block rules run with less overhead
- The game no longer throws two hidden errors every frame while running queued tasks
- Fewer graphics state queries, and no index-data readback every frame
- Checked block for block against build 13: same terrain and biomes', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 15, 'Test build', '- Work-in-progress build of the world generation and graphics speed-ups finished in build 16
- No separate changes are recorded for it', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 16, 'Precompiled terrain math', '- The overworld''s terrain formulas are precompiled, so new chunks generate faster with identical terrain
- Data moves between the game and the page 128 bytes at a time instead of 4
- Graphics uploads per frame went from about 844 KB to 73 KB
- On the test Chromebook this build held about 30 FPS, but new chunks still took a long time to appear', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 17, 'Shorter simulation distance', '- Simulation distance can now go down to 2
- Weak devices now default to render distance 3 and simulation distance 3 (applied once to existing installs), about half the chunks to generate
- While terrain around you is missing, the server spends more time generating it
- An informational graphics notice no longer shows on screen
- Known issue: chunks showed up later on the Chromebook; the extra generation time was undone in build 18', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 18, 'Chunk timing reverted, stats box', '- Undid build 17''s extra generation time, which delayed chunks on the Chromebook; the distance 3 defaults stay
- New: an optional stats box with FPS, server speed, how much time goes to generation, and chunk loading progress
- New: a Chunk test button in the stats box that times loading a fresh 5x5 area far away', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 19, 'Safe spawns and server speed-ups', '- New worlds look for a dry-land spawn, searching outward past oceans, rivers and beaches, instead of always starting at 0 0
- Chunk loading now gets time on every server step, aimed at views that stalled partway while the server was behind
- Weak devices run at up to 60 FPS with VSync off, instead of dropping to 30
- While chunks are still loading, weak devices cap the frame rate at 24 so the server gets more time
- Weak devices spawn mobs every second tick; mob caps and rules are unchanged
- Biome lookups, ore placement, random ticks, mob AI and entity tracking do less work
- The server no longer idles a few milliseconds between steps while it is behind
- Weak devices re-save changed chunks at most every 30 seconds instead of 10', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 20, 'Faster terrain generation loops', '- Underground water and lava pockets (aquifers) are worked out faster
- Terrain blending around structures such as villages is worked out faster
- The core terrain fill and surface steps do less work per block
- Mob spawning reuses one lookup to pick a mob and check where it can go
- Every change gives exactly the same terrain as before, checked on millions of values', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 21, 'Generation uses idle time', '- Leftover time between server ticks now goes to generating queued terrain
- Temperature and vegetation are worked out once per block column instead of 96 times
- Deep stone and deepslate skip the full surface rule checks
- Terrain is unchanged, checked against the previous build', 1792324800000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 22, 'Battery cap and more generation speed', '- Deep surface blocks, mostly deepslate, are written more directly during generation
- Features, caves and structures read nearby blocks faster while generating
- The water and lava checks every mob runs each tick are faster
- Ores, trees and plants are placed with less overhead
- Mob spawning looks up structures and biomes faster
- Terrain generation gets a little more of each tick
- On battery, weak devices cap the frame rate at 30 to save power
- Mob spawning runs every tick on all devices again (build 19''s every-second-tick setting is off)', 1792411200000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 23, 'Skins, autosave and the new launcher', '- New: account skins. Upload a 64x64 or 64x32 skin or copy a Java player''s skin by username, pick Classic or Slim arms, and it shows in game with this build''s game file
- Minecraft now has its own page in the new launcher''s game library
- Join friends'' worlds from your friends list instead of swapping codes
- Your world autosaves every 5 minutes and when you switch away from the tab, with a Saving/Saved indicator
- The page warns you before closing while a save is still being written
- Worlds take less storage, and saves only write the files that changed
- Joining now connects first and then shows a PLAY prompt, instead of timing out while the game boots
- Matchmaking for joins uses the site''s own server, with the public service as a backup
- Removed: the stats box and Chunk test button
- Removed: the ready-made worlds list; importing and exporting your own world zips still works', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('minecraft', 24, 'Block breaking fix and speed round', '- Fixed: blocks break on the first try instead of popping back
- Chunks load faster: world generation and the server''s chunk lookups do less work
- Leaf decay and mob pathfinding do less work each tick
- Water, glass and other see-through blocks are now drawn by the fast terrain renderer on Chromebooks
- Mobs hidden behind nearby walls are no longer drawn; players and named mobs always are
- Saves and world loading use less memory and finish faster
- Smoother multiplayer with friends: the host sends game data in fewer, larger messages
- The game starts faster, and textures unpack faster
- Fixed joining a friend when the backup matchmaking service was used
- New: the MC-Web Server, a real always-on server, appears in everyone''s Multiplayer list', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('gardendless', 1, 'Gardendless arrives on the launcher', '- New: PvZ2 Gardendless, the fan-made Plants vs. Zombies 2 remake, runs in the browser from your own download
- Download the Windows version from pvzge.com and pick the .exe with LOAD GAME FILE; you don''t run it, the page only reads the game out of it
- Nothing from the game is uploaded or hosted, and you can delete the .exe once it''s loaded
- The game plays without sound and its pictures are stored compactly, so the install is about 220 MB instead of 1.46 GB
- A stopped install picks up where it stopped
- Each launcher account keeps its own save in this browser; Back up save and Restore save move it to another device
- Your in-game name comes from your launcher account, and saves still called New Player are renamed
- PLAY opens fullscreen; Quit shows when playing in a window
- Press P while playing to open chat and friends', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('gardendless', 2, 'Official logo and icon', '- The game page and library banner show the official Gardendless title logo
- The sidebar uses the game''s own app icon
- Library tiles use plain colours instead of drawn artwork', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('gardendless', 3, 'Speed and memory update', '- Plants and zombies no longer rebuild their materials every frame, which cuts work during levels
- On devices with 4 GB of memory or less, or screens 900 px tall or less, animation sheets are stored at half size and use a quarter of the graphics memory
- Existing installs on those devices are converted once from the browser''s copy; the .exe is not needed
- When the game can''t keep up, animations update every other frame until the next scene so the game keeps its speed
- Cameras with nothing to draw are skipped each frame
- Pictures decode in the background, and big ones are freed from memory once they''re on the graphics chip
- No 2-second splash wait: on the test PC the main menu appears in about 4 seconds instead of 6.5
- Game files load from the install much faster (each lookup used to search the whole cache)
- Installing no longer unpacks the whole music archive into memory, and uses more workers on multi-core devices', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('gardendless', 4, 'Faster pages and Install button', '- The game page''s scripts and styles are cached by the browser, so it opens faster on later visits
- Fonts no longer hold up the page while they load
- The library shows a blue INSTALL button, and greys out the name, when the game isn''t installed in this browser', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('terraria', 1, 'Terraria arrives on the launcher', '- New: Terraria 1.4.5 runs in the browser, built from your own copy of the game
- On a Windows PC with Terraria from Steam, the MC-Web tools make one game file (about 600 MB); load it on the Terraria page with LOAD GAME FILE
- Nothing from Terraria is uploaded or hosted; the page unpacks the file into this browser
- Characters and worlds are saved per account in this browser; back them up as a .zip, or add .plr and .wld files from a PC
- New: Host & Play shows a world code at the bottom of the screen; friends type it under Join via IP, or press Join next to your name in their friends list
- Players connect directly between browsers, matched up through the site''s own server
- Typing works in game, for chat and names
- Menus use a fixed time step and take far less work per frame
- PLAY opens fullscreen; hold Esc to leave it, and press P for chat and friends', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('terraria', 2, 'Official logo and icon', '- The Terraria page and library banner show the official title logo
- The library tile is sky blue so the logo stands out
- The sidebar uses Terraria''s own app icon', 1792670400000, 1792725194820, 1792725194820, NULL);
INSERT OR IGNORE INTO patch_notes (game_id, build, title, body, released, created, updated, by) VALUES ('terraria', 3, 'Faster pages and Install button', '- The site''s pages, including the Terraria page, have their scripts and styles cached by the browser, so they open faster on later visits
- Fonts no longer hold up the page while they load
- The library shows a blue INSTALL button, and greys out the name, when Terraria isn''t installed in this browser', 1792670400000, 1792725194820, 1792725194820, NULL);
