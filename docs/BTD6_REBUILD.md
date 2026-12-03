# Bloons TD 6 rebuild

Started 2026-10-24. Bloons TD 6 can't be ported. Its code is IL2CPP: the C# is
compiled to Windows machine code in `GameAssembly.dll`, so there's nothing to
rebuild for the web. So it's a **rebuild**, done the same way as Among Us
(`docs/AMONGUS_REBUILD.md`): new browser code that plays like BTD6. The art,
maps, models and **the game's own numbers** come from each player's
Steam copy. Nothing of the game is hosted. Each player builds a private game
file from their own copy and loads it on the game page. The site already
has a "soon" row for it (`friends/migrate-16.sql`, id `btd6`).

## What comes from the player's copy, and where it is

Install facts (this PC): Unity **6000.3.23f1**, IL2CPP (metadata v39), Steam
build 25951298. The appmanifest's TargetBuildID is 26040455, so an update is
queued. Everything is in Addressables bundles,
`BloonsTD6_Data/StreamingAssets/aa/StandaloneWindows64/{Full,Half}/`
(Half = half-size textures for low-end devices, fewer bundles). Internal map
names differ from the menu: Monkey Meadow is `Tutorial` (`map_tutorial_*`).

- **The game's numbers: `game_model_assets_all_*.bundle` → TextAsset
  `sim_model.bytes` (17 MB).** This is the whole GameModel: every tower at
  every upgrade combination (`TowerModel` per tier set, e.g. DartMonkey-520),
  their attacks, weapons, projectiles and behaviours, upgrades and prices,
  bloons and their children, Monkey Knowledge (the 134 ModModels), powers,
  paragon degrees. **Decoded in full** (`tools/btd6/scripts/simmodel.mjs`,
  1.3 s, all 354 277 objects, ends on the file's last byte). Checked: Dart
  Monkey 200 cash, range 32, rate 0.95 s, pierce 2; base costs of every
  tower; Red..BAD health and speeds (MOAB 200, BFB 700, ZOMG 4000, DDT 400,
  BAD 20 000; Red 25 → Pink 87.5 units/s).
  - Nothing is hard-coded per game version: the file's layout is the list of
    calls in Ninja Kiwi's generated `GameModelLoader.Load`, read from the
    player's own `GameAssembly.dll` (`loadops.mjs`: 2102 calls, 0.3 s), and
    every class's fields come from the player's own `global-metadata.dat`
    (v39; `il2cpp.mjs`, `schema.mjs`). An update that adds fields or types
    keeps working. Checked against the reads in the game code for 1039 of
    the 1048 `Set_v_*_Fields` methods (the other 9 inline a base class).
  - Layout: int32 object count; `CreateArraySet/ListSet/DictionarySet<T>`
    (count, then a length per collection); `Read_a_/Read_l_<T>` and
    `Read_<K>_v_<V>_Dictionary` (count, then each collection's values);
    999 `Create_Records<T>` (a count each); 999 `Set_v_<T>_Fields` (start,
    count, then a pass over those objects per class, base class first);
    `LinkArray/LinkList/LinkDictionary<T>` (count, then per collection its
    object index and its element indexes; a dictionary also has its entry
    count and plain-string keys); then the GameModel's index. Every
    collection and record takes the next object slot; index 0 is null.
  - Fields: those that are public or `[DataMember]`/`[SerializeField]`,
    not `[NonSerialized]`, in declaration order. A string field is a null
    byte then a .NET 7-bit-length string (no null byte inside a struct);
    a one-field struct (SpriteReference, PrefabReference, AudioClipReference)
    is that string; `Nullable<T>` is a has-value byte then T; references
    are int32 indexes; enums use their underlying type. TargetType is id +
    isActionable, Keyframe 6 floats.
  - Asset references are guids (prefabs, found in `asset_references`) or
    `Atlas[Name]` sprites.
- **Difficulties and modes: `Data/GameplayMods/*.asset`** in the same data
  bundle as the rounds, plain YAML lists of mutator mods: Easy, Medium,
  Hard, Impoppable (start round 6, 1 life, cost ×1.12, end round 100,
  Monkey Money ×1.5, no mana shield…), `Clicks` (= CHIMPS), Deflation,
  Apopalypse, Reverse, HalfCash, DoubleMoabHealth, AlternateBloonsRounds,
  PrimaryOnly, MilitaryOnly, MagicOnly, Sandbox, co-op cash sets.
- **Assets are read by my own code, not AssetRipper** (2026-10-24):
  `unityfs.mjs` (UnityFS bundles, LZ4 blocks decompressed on demand),
  `serialized.mjs` (SerializedFile v22, every object through its type tree,
  incl. [SerializeReference]; the type-tree common strings come from the
  player's UnityPlayer.dll), `catalog.mjs` (Addressables 2.9.1 binary
  `aa/catalog.bin`: guid/address -> asset path + bundle), `assets.mjs`
  (bundles by CAB name, PPtrs across files). All 733 581 objects of the
  555 MB Half `asset_references` read back with exact sizes in 10 s and
  ~350 MB of RAM. `texture.mjs` (DXT1/DXT5/RGBA32/RGB24/Alpha8 + a PNG
  writer), `mesh.mjs` (vertex channels, skin, bind poses).
  - A model guid resolves through the catalog; the first location wins
    (towers: `Assets/Generated/…` in `generated_assets`, a baked "FlatSkin"
    mesh + 1024² atlas; projectiles in `asset_library`).
  - Towers: a 3D rig (Dart: 27-bone skinned mesh, dart mesh, blinking
    eyelids, `RadialShadow` sprite), an Animator (controller states e.g.
    DartIdle/AttackIdle/Attack/Fall/Look/Scratch; params `State`, `Idle`
    ints, `AttackReady` trigger; clips are hermite "streamed" curves +
    constants, bound by CRC32 path hashes named in the controller's TOS).
    Shaders are Ninja Kiwi's: `SimpleUnlitOutline`, `BTD6/LitMonkey`,
    `BTD6/Shadow`, `BTD6/UnlitWithDiffuse` (to be written as GLSL).
  - Bloons are sprites (one SpriteRenderer, `Sprites/Default`), late-bound to
    the `Bloons` SpriteAtlas (one 2048² RGBA page, tight packing); MOABs are
    3D meshes (diffuse + stencil + outline materials) with a spinning
    propeller.
  - Camera (`Assets/Scenes/Global.unity`): orthographic, size 100.46, pitched
    60° about X. Sim space = (x, −z, height); `Vector3.ToSimulationSpace`
    shifts y by height / tan 60°.
  - Monkey Meadow: terrain = one 470×332 quad with a 2048² DXT1 texture;
    `Path` = LineNodes and `BezierLineNodes` (control points, every 3 a
    cubic; `Math.MakeBezierPoints` takes 60 points, t = i/59); `Area`
    polygons are local to their transform; props are animated (trees,
    grass, butterfly) plus date-based seasonal sets.
  - Screens are uGUI scenes in `ui_scenes_all`: `InGameUi`,
    `DifficultySelectUI`, `ModeSelectUI`, `MapSelectUI`, `VictoryUI`,
    `DefeatUI`, `TowerUpgradesUI`…
- **Rounds: `game_data_assets_all_*.bundle` → `Data/RoundSets/*.asset`**,
  plain YAML. `DefaultRoundSet` has 140 rounds of bloon groups (bloon, count,
  start, duration), e.g. round 1 = 20 Red over 17.51 s. Alternate,
  Accelerated, MOAB Madness, Endurance and quest sets are there too, plus
  FreeplayGroupData. `Data/GameData.asset` links everything else (map set,
  modes, coop data, audio jukebox, bloon overlays…).
- **Maps: `map_<name>_scenes_all_*.bundle`** (92 maps). Monkey Meadow's scene
  (`Maps/AssetBundleMaps/MonkeyMeadow/Tutorial.unity`) holds:
  - `Path` (Path + PolyLineNodes scripts, 32 point transforms);
  - `Area` polygons, each with a `type` (AreaType: track 0, water 1, land 2,
    unplaceable 3, ice 4, removable 5, …) and blocker flags;
  - `Map` (border thickness and colours);
  - the terrain (a mesh plus `MonkeyMeadowTerrainTexture`, 18 MB PNG) and its
    props: trees, hedges and grass with animation joints;
  - seasonal props (gifts, snow patches, fireworks, bats), which are shown by
    date like Among Us's DateHide ones.
- **Towers, bloons, projectiles, effects: `asset_references_assets_all`**
  (885 MB, one bundle). These are prefabs found by the guids in the model:
  `101-DartMonkey.prefab`… one per tier set, 3D models with animations, and
  MOAB-class prefabs. Bloon cosmetics (hats, MOAB skins) are paid or earned
  items there and are left out.
- **UI:** `ui_scenes_all` (144 MB, the in-game HUD, upgrade panel and
  menus as uGUI scenes), `sprite_atlases_assets_all` (82 MB), `ui_assets_all`,
  `localization_assets_all` (English text).
- **Sounds and music:** in the bundles above, plus `music_assets_*` (one per
  track). Not used: the user had every sound taken out (2026-10-25).

Only free content. Paid things the rebuild leaves out: heroes and skins that
are bought, trophy-store items, bloon and tower cosmetics, power-ups. Ask the
user when unsure.

## How it runs

- **Page** `web/games/btd6/` like the other games: load the game file once,
  it's unpacked into this browser, then PLAY. The game itself is in
  `web/games/btd6/play/`.
- **Engine: data-driven from the GameModel.** The rebuild doesn't hard-code
  tower stats. It runs the decoded models: a tower is its `TowerModel` for
  its current tiers; its `AttackModel`s, `WeaponModel`s, emissions and
  `ProjectileModel`s, with their behaviour models, are carried out by one
  small function per behaviour type. A new tower is mostly "implement the
  behaviour types it uses that aren't done yet", and its numbers are always
  the real ones. The pack keeps only the models the page uses (as compact
  JSON or binary). The full 17 MB never ships.
- **Simulation:** a fixed tick at the game's own rate (bloon speeds are
  `speedFrames`, per frame at 60 fps), so 1x/3x speed is just ticks per
  frame. The sim is deterministic (seeded random, fixed order), which co-op
  needs later.
- **Drawing:** WebGL2, no engine. The map is drawn once into a texture
  (terrain + static props from the scene); only animated props are drawn
  each frame. Towers, bloons and projectiles come from the game's own models
  and sprites, drawn instanced. How towers are drawn (real 3D with GPU
  skinning, or frames rendered ahead into an atlas) is decided in stage 1 once
  the prefabs are exported. The camera matches the game's.
- **Screens:** every screen is the game's own prefab (the in-game HUD,
  tower shop, upgrade panel, round/defeat/victory screens), drawn from the
  UI scene's node tree the way Among Us's `ui.js` does (sliced sprites,
  TextMeshPro text, anchors). No HTML look-alikes.

## Speed rules (the user: "super duper optimized … as much as possible")

The target is a Chromebook at 60 fps on 3x speed with late-round crowds:
round 40's ceramics and MOAB, 1000+ bloons, 40+ towers, and every projectile
on screen. Never CPU-throttle a tab to test this.

- No per-bloon or per-projectile JS objects. Bloons, projectiles and effects
  are structure-of-arrays in typed arrays (Float32Array/Int32Array), with
  free lists. **No allocation in the tick or the frame**: no closures,
  arrays or strings per tick, and no GC pauses.
- Bloons move by distance along the path. The path is pre-sampled into a
  distance→(x, y, angle) table, so a bloon's position is one lookup, not
  segment maths.
- Targeting (first/last/close/strong) uses the bloons sorted by path
  distance, kept nearly sorted each tick (insertion pass), plus a uniform
  grid for range checks. Projectile hits use the same grid, rebuilt once per
  tick into flat arrays.
- Tower behaviours are compiled once per TowerModel into flat parameter
  records. The tick never walks the model tree.
- Drawing: one instanced draw per atlas per layer, a static map texture,
  texture atlases built at pack time, no per-frame uploads except one
  instance buffer. The pixel ratio is capped (1.0 on low-end), with a
  render-scale setting.
- Pops: pop effects and sounds are capped per frame like the real game
  (sounds pooled, the "POP" sprites pooled).
- The pack is sized for Chromebooks: textures at the size they're drawn
  (the game's Half variant where it has one), WebP where lossless isn't
  needed, audio as Opus/OGG, and models trimmed to what the page uses.
- A `?bench` page (spawn N bloons of a type, place towers, run at 3x) prints
  ms per tick and per frame. It's the check before anything is called
  "fast".

## Stages

0. **Decode `sim_model.bytes`** (`tools/btd6/scripts/simmodel.mjs`): object
   table, pools, records by schema; dump JSON per tower/bloon and check it
   against the real game's known numbers (Dart Monkey 200 cash, range 32,
   1 damage, 2 pierce; Red bloon speed; MOAB 200 health…).
1. **Export and pack the slice's assets** (`tools/btd6/build-pack.mjs`): copy
   only the bundles needed (hardlinks into a folder, as the probe did), run
   AssetRipper, then pack Monkey Meadow (path, areas, terrain, props), the
   slice's towers/bloons/projectiles, the in-game UI, sounds and English text.
   Decide how towers are drawn.
2. **Game frame:** map drawn, path, bloons from the real round list moving
   with their real speeds, layers popping into their children, lives, cash,
   end of round, camo/regrow.
3. **Towers:** place (footprint, areas, blockers), target modes, attacks
   from the models, upgrades on all three paths with crosspath rules (5-2-0)
   and prices, sell (70 %), abilities.
4. **Screens and sounds:** the game's own HUD, shop, upgrade panel, round
   start/fast-forward, victory/defeat; music and sounds.
5. **Speed pass** with `?bench` on this PC and then the user's Chromebook.
6. **Builder** (`tools/btd6/build.ps1` → `build.mjs`, like Among Us: tools,
   export, pack, file `.btd6game`), the site page, launcher wiring, patch
   note, Drive copy. Only when the user OKs it. The game file is named
   `BTD6_<build>.btd6game` (the user's rule for every game, 2026-10-24),
   in the exporter's default, the page's help text, Downloads and Drive.
7. **Later, in an order to agree:** more towers (all 24 + their paths),
   heroes (free ones only: Quincy, and any that are owned can't be checked,
   so ask), more maps, Medium/Hard (Fortified, BFB, ZOMG, up to round 80),
   modes (Primary Only, Deflation, Apopalypse, Reverse, CHIMPS…), freeplay,
   the main menu and map select, **co-op** (2-4 players through the site's
   relay with an invite code, host runs the sim, others send actions).

## First playable slice (agreed with the user 2026-10-24)

I proposed Monkey Meadow, Easy, four or five starter towers, with all
upgrades unlocked. The user chose much more:

- **Towers: all of them** (every tower in the game's model, all three paths
  to tier 5 with crosspaths). Monkey Meadow has no water, so Monkey Sub and
  Monkey Buccaneer can't be placed there (as in the real game). A water map
  is needed to play them.
- **Difficulties and modes: all of them**, up to Impoppable and CHIMPS:
  Easy (Standard, Primary Only, Deflation), Medium (Standard, Military Only,
  Apopalypse, Reverse), Hard (Standard, Magic Monkeys Only, Double HP MOABs,
  Half Cash, Alternate Bloons Rounds, Impoppable, CHIMPS), each with the
  game's own rules from its mode data. So bloons go up to round 100 and its
  BAD: Fortified, BFB, ZOMG, DDT, BAD, with camo and regrow versions.
- **Upgrades unlock with tower XP**, as in the real game (each upgrade's
  `xpCost` from the model), saved per player.
- **Map:** Monkey Meadow. **Screens:** the game's own in-game HUD, shop,
  upgrade panel, round, victory and defeat screens, plus the difficulty and
  mode select. The main menu and map select come later.
- **Not in it yet:** heroes, paragons, Monkey Knowledge, powers, co-op,
  other maps, freeplay past the mode's last round, saving mid-game.
- The user, after that: "Just make it 1:1 the real game … i dont care how
  long it takes". So anything left open follows the real game: player rank
  locks towers as in the game, XP and rank are kept per player (in the
  browser first, then the site's account data), and in the end every map,
  hero, paragon and mode the player can have in the real game comes too.

Order inside the slice: engine + map + bloons + rounds first, then a few
towers (Dart, Boomerang, Bomb, Tack, Ninja) to make it playable early, then
the remaining towers in batches by the behaviour types they share, then
modes, XP and screens. Speed is checked with `?bench` at every step, not at
the end.

## Rules read from the game's code (GameAssembly.dll + metadata)

Found by disassembling the methods (dev scripts in the session scratchpad:
method/field lookup, string-literal references, callers). The rebuild
follows these exactly.

**Decompiling (2026-10-24, the user OK'd the Cutter download):** Cutter
2.5.0's rizin + rz-ghidra live in `~/.mcweb/btd6/cutter/`. Run
`node tools/btd6/scripts/rznames.mjs ~/.mcweb/btd6/cutter/names.rz` once per
game update. It names all 174k methods, including 54k generic instances from
the registration's genericMethodTable, plus 105k metadata-usage slots
(`ti.`/`mi.`/`str.`).
Then `node tools/btd6/scripts/rzdec.mjs <Class.Method[#n]> [Class …]` prints
`pdg` C with `arg1` typed as the method's class. The listed classes are laid
out from the field-offset tables, so field reads print as `arg1->weaponModel->…`.
Virtual calls still show as vtable offsets.

- **Rounds** (`RoundData.GetRoundDef`, `BloonGroupModel.GetEmissions`): a
  group {bloon, count, start, duration} becomes frames start·scale·60 to
  (start+duration)·scale·60 (scale 1 for the default and alternate sets).
  One bloon sits mid-window; n bloons are at start + i·span/(n−1).
  `Spawner.Process` emits each when its frame ≤ frames since the round
  began.
- **Paths** (`Path.InitEntryExits`, CacheDistance 0.01): spawnDist / leakDist
  are the first / last 0.01-step sample inside the map rectangle
  (|x| ≤ 150, |y| ≤ 116); −1 when a router handles entry/exit.
- **Spawning** (`Spawner.Emit`): a bloon starts at spawnDist − 1.25·radius
  (bosses: spawnDist + 40). Its rotation starts at 0 if it turns with the
  path, else 180.
- **Moving** (`Bloon.Process`, `UpdatePositionAlongTrack`): dist +=
  speedFrames (speed/60) × path-point and mutator multipliers. It leaks when
  dist − radius ≥ leakDist (or at the path's end). It never sits behind
  spawnDist − 1.25·radius. Turning bloons: rot = LerpAngle(rot, path angle,
  speedFrames·0.5).
- **Rotation conventions:** sim rotation r is the heading (sin r, cos r),
  i.e. atan2(dx, dy). Display angle = 180 − r. 3D displays get
  AngleAxis(angle, up), so MOAB noses (+Z) point along the path. Sprites get
  Euler(60°, 0, −angle): camera-parallel, regular bloons upright.
- **Display space:** sim (x, y, height h) → world (x, h, −y − h/tan 60°).
  Raising by h slides the point along the camera ray, so the screen position
  stays the same and only the depth changes. The camera's ortho size 100.46
  = 116·sin 60°, so the screen shows sim y ±116 exactly.
- **Animation scripts:**
  - `CustomRotationSimple`: angle += dt·speed·360; the target's local
    rotation = AngleAxis(angle + start, axis). Used for MOAB propellers
    (axis z, speed 2).
  - `CustomAnimationComponent` / `CustomRotationAnimator`: elapsed +=
    dt/duration·speed; rotation = AngleAxis(curve(elapsed % 1) ·
    rotationsPerDuration·360 + offset, axis). The offset is a random 0–359
    and the speed a random 0.8–1.2 when the flags ask for it. Used for the
    flowers.
  - `PlayableAnimatorSimple`: one clip on game time. Its speed is random in
    randomSpeedRange, and it starts at a random normalized time. Used for
    the trees ("Wave").
- **Damage** (`Bloon.Damage` → `BloonDegradeStepper.UpdateDamageResult` →
  `Bloon.Degrade` → `SpawnChildren.CreatedChildren`), in `sim.js`:
  - If the damage's immune properties match the bloon's (Lead 1, Black 2,
    White 4, Purple 8, Frozen 16), nothing happens and the projectile is
    stopped.
  - Layer health above the damage: it loses that much. Otherwise the layer
    pops. If the damage distributes and the bloon's
    `distributeDamageToChildren` is set (MOAB classes: not set), each child
    takes what is left, all the way down. Every child takes the same
    remainder.
  - What is left becomes the first child, which keeps the parent's object
    and id. The others are new bloons at distance d − k·spacing (never
    below 0), spacing = min(26.7 / count, 8.6). Children keep the parent's
    spawn round.
  - Cash: each popped layer pays its `DistributeCashModel` cash × the
    income-set multiplier of the bloon's spawn round × the mode's cash
    multiplier.
  - A projectile can't hit a bloon whose lineage (its id and its
    ancestors') holds one it already hit
    (`Projectile.HaveAlreadyCollidedWithBloonInLineage`).
- **Leaks** (`Bloon.Leaked`, `BloonModel.GetTotalLeakDamage`): lives lost =
  leakDamageSet if set, else leakDamage + each child's total, times
  leakDamageMultiplier, Mathf.Round. Checked: ceramic 104, MOAB 616, BFB
  3164, ZOMG 16656, DDT 816, BAD 55760.
- **Weapons** (`Weapon.Process`, `CalcRateFrames`), counted in frames:
  - rateFrames = Mathf.Round(rate·60), at least 1. Rates under 0.1 s round
    up and keep a missed-rate remainder.
  - When lastEmission + rateFrames ≤ now and the attack finds a target: the
    weapon's animation starts, lastEmission = now, and the target's position
    is stored.
  - animationOffset·60 frames later, the projectile is emitted (SpawnDart).
    A new throw that starts while one is pending emits the pending one
    first.
- **Emissions** (`Emission.BaseEmit`, `GetDirection`; `Vector2.Rotate` turns
  clockwise, and `get_Rotation` = atan2(x, y), so a heading r is (sin r, cos r)):
  - SingleEmission aims at the target.
  - ArcEmission sends Count projectiles at towerRotation − offsetStart +
    offset + i·SliceSize. `set_Count` sets these: with Count 1 the slice and
    start are 0. Otherwise slice = angle / (Count if angle ≈ 360, else
    Count − 1) and offsetStart = angle / 2. Tack: 8 at 45° apart.
- **Projectiles** (`Projectile.CollideBloon`, `CollisionChecker.Process`):
  - Per-frame values are speed·(1/60) as a float (`set_Speed`).
  - Lifespans: TravelStrait uses (int)(lifespan·60 + 0.5); Age uses
    Math.Round(lifespan·60). The projectile expires when its age reaches
    that.
  - A hit adds the bloon to collidedWith, then runs the on-hit behaviours in
    order (Damage, CreateProjectileOnContact…).
  - Pierce is a float. The projectile is spent when pierce − 1 < 1, unless
    ignorePierceExhaustion.
  - Damage on an immune bloon destroys the projectile unless
    ignoreImmunityDestroy. So an explosion that touches a black bloon ends.
  - With hasDamageModifiers:
    roundEven((damage + additive)·mult), capped at maxDamage, plus
    roundEven(mult·overMax).
  - DamageModifierForTag applies if the bloon has any of its tags. "Camo"
    also counts a camo bloon. ignoreTag inverts it.
  - CreateProjectileOnContact emits its projectile at the bloon, or at the
    projectile if the bloon is gone. A new projectile starts colliding on
    the next tick.
  - FollowPath (boomerang): the model's points with x negated (x negated
    again if the tower's flip toggle is on), walked speedFrames a frame,
    turned by the throw's rotation and added to the start point. It ends
    past the path's length if destroyAtEndOfPath.
  - Rotate spins only the display: rotationFrames a frame.
- **Modes** are the game's own mod lists (data.json, from the GameplayMods
  assets). A difficulty's list is applied, then each mode's on top. CHIMPS
  is "Clicks". So far: starting cash/lives, max lives, sell rate, global
  cost and bloon speed, end-of-round bonus (base + round × multiple), start
  and end round, all-cash multiplier, round set, per-round and per-tag
  bloon health. Tower prices are rounded to 5.
- **Placement** (as read so far): area types are track 0, water 1, land 2,
  unplaceable 3, ice 4, removable 5, waterMermonkey 6, shallowWater 7.
  Land is wherever no area is. A tower's footprint must sit inside the map
  rectangle, clear of other footprints and of any track/unplaceable area.
- **Rounds, ages, collision passes** (sim worker, 2026-10-25):
  - Age.OnRoundPassed: gone if roundsLeft < 1, else roundsLeft−1, so rounds 1
    lives through one round end. Projectile.RoundEnd clears collidedWith.
  - A projectile behaviour runs only if its collisionPass is in
    ProjectileModel.collisionPasses, in that order.
  - Offset.ProjectilesCreated: rotation += rand(0..1000)·range/1000 − range/2 +
    angleOffset. RandomAngleOffset: rand·(max − min) − (max − min)/2.
  - CreateProjectileOnExhaustFraction also fires when the projectile expires.
- **Selling**: Tower.SaleValue = floor(float32(spent · float32(sell rate))),
  with the rate capped at 0.95. So a $170 Dart sells for $119.
- **XP** (InputManager.DistributeXp):
  - The round's XP is (max(0, r−49)·50 + (max(0, r−19) + 2 + r)·20) × the
    difficulty rating (GameModel 0x40) × a 4-float map-difficulty table.
    The table's values aren't read yet; the sim takes 1 (opts.xpRating,
    opts.mapXp).
  - Towers share it by what was spent on them. Past the mode's end round
    they get ×0.3, or ×0.1 capped at 3000 from round 100.
- **Heroes**:
  - Simulation.DistributeXpToHeroes gives each hero the round's uncut XP
    divided by the hero count.
  - Hero.AddXp multiplies by HeroModel.xpScale. CheckForLevelUp levels up
    while the stored XP ≥ the next level's UpgradeModel.xpCost. Quincy's
    first costs are 180, 460, 1000, 1860, 3280.
  - Hero.GetCostToLevelUp = max(11, XP left × costPerXpToLevel).
- **Weapon rate modifiers** (each GetRate divides the rate):
  - LifeBasedAttackSpeed: rate / (1 + base + min(lives lost since attached,
    lifeCap) × ratePerLife). Lives when attached are capped at max health.
  - Standoff: rate / (1 + bonus). bonus = maxRateIncrease, less
    rateDecreasePerBloon for each visible bloon after the first, at least 0.
  - BloonDistanceRateBonus: rate / (1 + rateBonusPerRange·min(distance to
    target, rangeMax)). With no target, distance = rangeMax.
  - VagrantWeaponBehavior: rate / (1 + max(0, noTowersRateBonus − towers in
    range × towerRangeBonusReduction)), then / (1 + min(bloons in range ×
    bloonInRangeAttackSpeedBuff, maxBloonAttackSpeedBuff)).
  - CritRollWithDistance: crit chance + round(distance) × bonusPerDistance.
- **Other behaviours**:
  - PierceFromLivesGained: each new projectile gets pierce + trunc(pierce ×
    min(lives gained, cap) × percent), carrying the fraction over.
  - StartOfRoundRateBuff: at each round start the tower gets the rate
    mutator for durationFrames.
  - ResetRateOnInitialise: the named weapon's lastEmission becomes int.Min,
    so it fires at once.
  - Accelerate: speedFrames ± acceleration/3600 a frame up to maxSpeed/60.
    The turn rate goes up by turnRateChange/3600 up to maxTurnRate/60.
  - TravelStraitSlowdown: speed − slowdownSpeed a frame down to minSpeed.
    Gone at maxDistance.
  - FallToGround changes only the height. It expires on landing only if
    expireOnContact.
  - Lightning: every delay, BloonManager.GetTargets picks up to `splits`
    bloons in splitRange that its lineage hasn't hit. It goes to the first;
    each other one gets a copy with the same pierce, sharing the hit list.
  - CloseTargetTrack: the closest visible in-range track point, jittered
    ±maxOffset/2 on each axis. SmartTargetTrack and AutoTargetTrack follow
    the first bloon (FindSegAlongPath, FindSegmentWithFirstBloon). Mode names
    are "CloseTrack", "SmartTrack", "AutoTrack".
  - FilterIfAttackHasTarget: a bloon passes only if the named attack has no
    target.
  - Mutator matching: an id like "Ice:Regular:Freeze" also matches its key
    "Ice". Used by FilterMutatedTarget and RemoveMutatorsFromBloon (keys).
- Economy and support rules (sim round 2, 2026-10-25):
  - Trade Empire counts Buccaneers with tiers[2] exactly 3 or exactly 4, up
    to its cap. Each counted ship gets +$10 or +$20 per round, plus damage
    and ceramic/MOAB damage.
  - ProjectileSpeedSupport: speed x (1 + mult); lifespan stays the same.
  - Flagship: water or amphibious towers and Monkey Aces get rate x 0.8
    everywhere on the map.
  - Monkey City: AddFreeTowers adds up across rounds; free towers cost $0.
- Brews: Berserker Brew adds damageUp and pierceUp, multiplies rate by
  (1 - rateUp) and adds base range x rangeUp. It lasts maxCount shots or
  lifespan seconds, and a blocker stops a re-brew for rebuffBlockTime.
  Brews go to the closest tower in range (GetClosestTowerInRange).
- LineProjectileEmission: the line is 400 long, or reaches the target. With
  useLengthSpeed it grows lengthPerFrame each frame, and emitFromTarget
  starts it at the target. Bloons on the line are hit nearest first; then
  the end projectile fires with the pierce that is left.
- Mortar ignores Black, Zebra and DDT bloons unless one of these mutators
  is on the bloon: MibMutator, Striker:Level9BlackBuff, HitBlack, TakeAim.
- AddHeatToBloon only affects bosses that have an OverheatTrigger.
- SubTowerFilter is a weapon behaviour: the carrier launches no plane while
  it already has maxNumberOfSubTowers planes.

## How the game draws (URP, read from its shaders and pipeline assets)

- **Gamma colour space** (PlayerSettings m_ActiveColorSpace = 0). WebGL
  needs no sRGB conversion. `_GlobalMipBias` is 0 on PC.
- **Shaders are ported from their compiled D3D11 code:**
  `tools/btd6/shader-dump.mjs <name regex>` writes each pass's programs as
  assembly (through `dxbc-disasm.ps1`, Windows' own d3dcompiler_47). Names
  of the constant-buffer values come from the shader's parameter tables.
  `web/games/btd6/play/shaders.js` has the ports:
  - UnlitWithDiffuse: tex × _Color.
  - 3DMoab, 3DMoabOverlay, BTD6/Lit: tex.
  - Shadow, SimpleUnlitOutline: premultiplied tex.
  - URP Unlit: _BaseMap × _BaseColor, with alpha only when _Surface is 1.
  - Gradient_3Color on uv.y.
  - Sprites/Default.
  - Outline passes: the vertex moves out along its view-space normal in
    clip space by (P00, P11) × width. 3DMoabOutline uses
    _OutlineThickness; SimpleUnlitOutline uses 0.7 × _OutlineColor.a ×
    vertex alpha.
- **Pass states come from the shader** (cull, ZWrite, ZTest, blend, colour
  mask, stencil, offset). The material fills in the states that name a
  property.
  - MOABs draw in three queues: body 1999 (stencil ≠ 3), stencil-only
    2000 (writes 3), outline 2001 (stencil ≠ 3). So outlines show only
    outside every MOAB body.
  - Tower outlines (LightMode "Outline") are drawn by the URP renderer
    feature "Tower Outlines" after the opaques.
  - DepthOnly, DepthNormals and MotionVectors passes aren't drawn.
  - The built-in "Standard" shader isn't drawn under URP (only the editor
    path-line helpers use it).
- **Order:** opaque (queue ≤ 2500) by queue, then front to back. Then the
  outline feature. Then transparent by sorting layer, order, queue, back to
  front. Front faces are clockwise. Mirrored matrices flip culling. A
  material past the mesh's submesh count draws the last submesh again.
- **Open:** the ground is drawn with ZWrite at y = 0, yet the game's bloon
  sprites (centred on the ground, camera-parallel, ZTest LEqual) show whole.
  Bloon sprites are drawn without a depth test until the display-height rule
  is found.

## Status

- 2026-10-24: research. Probe in `Downloads\Claude\.btd6-home\probe`
  (hardlinks to the bundles, AssetRipper exports `out` and `code`).
  Found where the data is and how `sim_model.bytes` is laid out (above).
  Plan written; slice agreed with the user the same day.
- 2026-10-24: stage 0 done: `sim_model.bytes` decodes in full from the
  player's own game code and metadata; numbers checked (above). Modes found
  as YAML. Next: stage 1 (export and pack the slice's assets).
- 2026-10-24/25: stages 1–2 base, on the dev server (`btd6-dev`, port 8850,
  `/games/btd6/play/`).
  - `tools/btd6/build-pack.mjs` writes the pack (~/.mcweb/btd6/pack, about
    10 s): Monkey Meadow, 235 bloon displays, meshes, textures, sprites,
    materials and shader states, and clips.
  - The page draws the map with its tree and flower animation, regular
    bloons (one instanced draw) and MOAB-class bloons as their 3D models
    with stencil outlines and spinning propellers.
  - Bloons follow the real round lists, spawn, move and leak by the game's
    rules.
  - Dev options: `?round=N`, `?bench=N` (N bloons), `?moabs=N`,
    `?only=Moab|Bfb`.
  - On this PC, 300 bloons + 10 MOABs + the map: about 1.1 ms CPU a frame.
  - Next: instancing repeated meshes (trees, MOABs), then stage 3 (towers).
- 2026-10-24: stage 3 started.
  - The pack has every tower's displays: 94 tower files, 3295 graphs, about
    400 MB. The size must come down before it can become a game file.
  - Each graph is now a file of its own, loaded when first shown. The index
    went from 20 MB to 1.4 MB.
  - The sim does damage, children, lineage, cash, full-RBE leaks, a
    collision grid, projectiles and weapons by the rules above. Modes come
    from the game's mod lists (`?mode=Easy|Medium|Hard`, `?modes=…`).
  - Base Dart Monkey works end to end: placed (`?towers=DartMonkey@x,y;…`
    or [1] + click), turns to its target, plays its throw, and the dart
    flies and pops.
  - Round 1 on Easy ends with $771 (650 + 20 pops + 101 bonus), as in the
    real game.
  - 30 base Dart Monkeys: no leaks to round 24. The camo green (round 24)
    and the leads (rounds 28–29) get through, as they must. About 0.007 ms
    a tick.
  - Tower animation (`MonkeyAnimator`): states in the display's order
    (main, placement, attack-idle, idle variants). The switching rules are
    a first reading, to be checked against the game's code.
  - Behaviour types the first towers still need: CreateProjectileOnContact,
    CreateEffectOnContact, ArcEmission, FollowPath, Rotate, Age,
    DamageModifierForTag. Across every tower file there are 781 model
    types.
- 2026-10-24 (evening): the base Boomerang, Bomb, Tack and Ninja work, using
  the rules above (read with Cutter's decompiler).
  - None of the five base towers has an unsupported behaviour left.
    Contact effects and sounds wait for the display/sound pass. Explosions
    have no visual yet.
  - Test: one of each tower, rounds 1–12 with no leaks. Tacks fan out at
    45°, and the boomerang curves out and back in about 55 frames.
  - 41 mixed base towers through round 39: about 0.004 ms a tick on this
    PC.
  - Approximation: the game processes root objects in creation order, and
    its CollisionChecker is one of them. The rebuild still runs bloons,
    then weapons, then projectiles (move, then collide) each tick.
  - The live unlock moved to 7:00 MDT on 2026-10-25 (the user's request).
    The site page went live the same night (see below).
- 2026-10-24 (night): the site page `/games/btd6/` and the builder are
  DEPLOYED (Pages e64dc071, patch note btd6 build 1).
  - `.	oolstd6uild.ps1` (build.mjs) runs build-pack with the five
    base towers, then scripts/game-file.mjs writes `BTD6_<n>.btd6game`
    ("BTD6GAM1" container, gzip 6; 24 MB, 119 MB unpacked). Bump
    GAME_FILE_BUILD in build.mjs with each new game file.
  - The page (index.html, btd6.js, install-worker.js, sw.js) is the Among
    Us pattern. Tested on the dev server: unpacks in 3.5 s, and the play
    frame runs from the installed copy. PLAY needs sign-in, so the full
    page flow was not tried signed in.
  - Frame keys: 1-5 pick a tower, Space starts a round or pauses, F speeds
    up. P is left to the site social key.
- 2026-10-25 03:32: build 2 DEPLOYED (Pages 4750dcdc, dist/site-btd6-2):
  menus, every tower and hero, 88 maps, modes, Monkey Knowledge (part).
  The live unlock is 12:00 MDT 2026-10-25 (D1 games.unlocks 1792951200000).
- 2026-10-25 (morning): build 3 work.
  - Sounds and music (FSB5 Vorbis rebuilt from FMOD's setup tables), the
    Settings sliders, and Powers (main-menu buy screen and in-game
    PowersMenu; Pro, collab and event powers left out; none in CHIMPS).
  - Sim round 2 (Banana Farm, Village, Alchemist, Ice/Glue, laser, Sub,
    carrier planes; see the notes above). Beast Handler: Great White grab
    (MOABs held by Orca/Megalodon, thrash projectiles) and the Gyrfalcon
    birds (grab by pierce cost, grip damage). Pops of sub-towers credit
    the parent (CreditPopsToParentTowerModel).
  - Displays: attack DisplayModels (Dartling guns, sentries, Robo arms,
    tentacles, turrets) and tower/ability DisplayModels (the Tech Bot's
    head) are drawn as extras on the tower, turned with their attack.
  - Animator defaults: packer reads each AnimatorController (and override)
    to the default state chain (`n.anim.play`), and anim.js plays it on
    nodes no MonkeyAnimationController drives.
  - Placement: an area's polygons nested in its others are holes
    (even-odd), the highest area wins (height), blockers (isBlocker) only
    block line of sight, as the game's "Blocking" vs "NonPlace" names say.
  - Paths: map.mjs now reads CurvedLineNodes groups (a Catmull-Rom spline
    through the children, samplesPer100Units) and other *LineNodes groups.
    Before, each such group was one point: 26 maps cut corners (Resort,
    Dark Path, Geared, Park Path, Scrapyard, The Cabin, Spillway…) and
    Ascent and Infernal (one point per path) crashed.
  - Ability icons: build-pack registers every AbilityModel's icon.
  - Removables (map.mjs `removables`): each Removeable's cost, area
    changes (destroy: the area goes or takes defaultTerrianType, towers
    that can't stand there are sold, as RemoveTowersOnArea) and its
    removal effects (hide/show, Animator triggers, the removal prefab
    placed and played, sounds). The game's RemovablePanel opens on a
    click (hud.js loadRemovable); Confirm greys out without the cash.
    Flat cost (no difficulty scaling). The removal prefab is the scene's
    one copy moved there, so one removal plays at a time.
  - Map events (map.mjs `events`, sim.fireEvents): MapEvent triggers
    start/Reverse/StartRound/AfterRound (nth, primes,
    triggerOnceIfRoundMissed)/PreBloonSpawn (tag), and the actions
    Destroy/CreateArea, SetAreaActive, ToggleSplitter, PathActive,
    RemovableActive, SellRemoveable, EnableGameObject, PlayAnimation
    (trigger, then postTriggerLabel after the trigger's first clip),
    PlaySound, TriggerMapActions, CycleAreas, MapEventActive,
    RotateArea (Geared: polygons, towers and the gear models turn about
    the pivot over the duration). From a later start round nothing is
    caught up (CheckIfTriggered only marks rounds).
  - Ship Capture (map.mjs `ships`, sim.updateShips): the decompiled
    ShipCaptureControllerModel schedule (10-round cycle, 15-round from
    round 39); status 2 opens the two paths over that ship's planks.
    Leaving snaps (only the arrive clips are in the pack).
  - Clips now switch GameObjects on and off (m_IsActive curves, type 1):
    The Cabin's lightning, headlights and many effects are hidden by their
    idle states as in the game.
  - Shaders: FakeLit (Geared), UnlitScrolling, UnlitWithDiffuseScrolling
    and MoonDistort ported from their D3D11 code; the other map shaders
    are drawn as texture x colour (Lerp, Unlit/Texture, WPOShadow,
    Dissolve, Flag…) or approximated (Waterfall, WaterRipples, Pool,
    Cloud1, GodRay). Not drawn: TextMeshPro world text (no mesh: built at
    runtime), lightning strips, Cloud02 fog, WindBoost, beams, FireballCore,
    untextured URP/Lit and Standard placeholders.
  - Not in: map easter eggs (InteractableClick sequences, EmitProjectile),
    UpdatePathPointsAfterRemovingRemovable.
- 2026-10-25 08:18: build 4 DEPLOYED (Pages 5a437624, BTD6_4): the game's
  particle systems (play/js/particles.js, packed by scripts/particles.mjs),
  explosions, hits, muzzle flashes and placement puffs, the Dartling beams.
- 2026-10-25 09:28: build 5 DEPLOYED (Pages ea7ff9ba, BTD6_5, pack
  ~/.mcweb/btd6/pack13, dev server btd6-dev5 on 8854).
  - Static batching: a MeshRenderer's m_StaticBatchInfo ->
    `n.mr.sb = [firstSubMesh, count]`. Its mesh is the scene's combined
    mesh, in scene space, so it is drawn with the instance's root matrix,
    not its node's. Town Centre and Another Brick were black, and Three
    Mines Around, Tree Stump, Bazaar and Karts N Darts had parts misplaced.
  - playOnAwake off -> `ps.wake = 0`. Instance.asScene() (maps, the menu's
    world) drops those systems: they wait for a script's Play() (easter
    eggs). Before, X Factor started with a flash.
  - TrailRenderer (class 96) -> `n.trail`, drawn by particles.js Trail as a
    camera-facing ribbon. A projectile graph with a trail draws as a graph
    (model.js spriteOf). Projectiles keep their instance while they live:
    the sim gives each one a `pid`, and ProjDraw keys its live map by it.
  - Not drawn: PS_SKIP shaders (GodRay, Puke). Mesh particles (psr.mode
    4, not a plane/quad/disc mesh) draw as their mesh. pack.meshData has
    the first submesh on the CPU, and Emitter.writeMesh writes one
    triangle per quad slot. Opaque ones write depth.
  - Checked: every tower tier, sub-tower and hero level (1665 models, 1934
    graphs) and all 235 bloons draw something, with no missing shaders.
    The 7 projectile graphs that draw nothing are sprites or empty in the
    game too. All 88 maps were looked at.
- 2026-10-25 09:46: build 6 DEPLOYED (Pages 251b02f1, BTD6_6, pack ~/.mcweb/btd6/pack14, dev server btd6-dev6 on
  8855).
  - Sub-emitters: `ps.subs = [{ node, type (0 birth, 2 death), props, p }]`.
    Instance.linkSubs() links them after instantiate. A started system emits
    only for its parent, keeps its particles in world space and steps first.
    Birth: the child's bursts go off at the particle's start, then its rate
    and rate-over-distance follow the particle. Death: its bursts go off,
    or rate x duration if it has none (at most 64). Inherits colour (1),
    size (2) and rotation (4).
  - Noise: `ps.noise`, as a sum-of-sines field (cheaper than Unity's), added
    to the velocity. Damping divides the strength by the frequency.
  - Particle trails (TrailModule, Particles mode): `ps.trail` and the
    renderer's second material `psr.tmat`. Each particle keeps 16 points
    (Emitter.trailStep), and PTrails draws them with their own item
    (prep key "pt" + node).
  - A system that draws nothing but starts others (a geyser burst, missile
    smoke) is stepped hidden (`e.hidden`). Instance.asScene keeps a started
    system, and a system's trails, with the system that starts them. Sub
    links never loop.
  - Tested: forced effect graphs (cluster explosions, missile pods, Druid
    cyclone, Psi), a 12-tower round 80 on Logs at x3 (about 1.6 ms CPU a
    frame, no errors), Sulfur Springs, Frozen Over, the menu, and the
    BTD6_6 install (19181 files, about 976 MB, 42 s).
- 2026-10-25 10:06: build 7 DEPLOYED (Pages fb27a375) (site only, no new game file; BTD6_6 still works): Paragons.
  - Unlock (profile.js paragonState / unlockParagon): UpgradeModel "<base> Paragon"
    (path -1), open once the tower's three tier 5 upgrades are unlocked, then
    bought with its xpCost in TowerUpgradesUI's ParagonContainer (picked as
    selUp path -1).
  - In game (hud.js): a tier 5 path's next button offers model.paragon(base)
    once it is unlocked, at sim.price(cost) with no discounts. It can be
    bought only while sim.paragonReady(t): all three paths' tier 5s of that
    base on the map, and no Paragon of it yet. A Paragon shows ParagonDetails
    (name, description, Degree) in place of the paths.
  - sim.upgradeParagon: absorbs every other tower of the base (sellTower
    with absorbed: no cash), then upgradeTower to "600" with the fixed price.
    The Degree uses ParagonDegreeDataModel (model.paragonDegree). Power is
    min(pops / popsOverX, cap) + min(spent / price x moneySpentOverX, cap)
    + min((tier 5s - 3) x tier5TowersMultByX, cap). Pops count cash earned
    x cashEarnedContributionModifier. The degree is the number of
    powerDegreeRequirements the power reaches.
  - Degree buffs (updateBuffs): rate / (1 + sqrt(attackCooldownReductionX x
    (d - 1)) / 100), pierceMult x (1 + (d - 1) %), pierce + 0.1 (d - 1),
    dmgScale x (1 + (d - 1) %), damage + floor(d / 10).
    - These formulas are my reading of the data's field names, not
      decompiled. The boss bonus, the degree-100 bonus, paying cash into a
      Paragon (investment) and Geraldo's totem are not in.
  - Ability bar: abilities with no icon (Retaliation, Bomb Blitz, the
    Druid's round-end Jungle's Bounty, Primordial Wrath) fire by themselves
    and get no button, as in the game. Before this they drew blank buttons.
  - Tested:
    - All 14 Paragons bought in Sandbox, then a round run with no errors.
    - A degree-41 Boomerang from 5 tier 5s with set pops and cash.
    - The menu unlock (XP 600,000 -> 100,000).
    - Normal upgrades on Logs Easy.
- 2026-10-25 10:16: build 8 DEPLOYED (Pages ec992b81; site only; BTD6_6 still works): the cash pop-ups.
  - CreateTextEffectModel on a cash projectile (bananas, crates, Engineer,
    Heli, Village, Obyn, Sheriff, Sniper) is read into `p.textFx`. The sim
    pushes [effect, landing x, y, amount, tick it goes] to `sim.textOut`.
  - main.js shows the CashUp effect's particles there. hud.floatText draws
    "+$amount" over the landing spot (main toPx: the vp matrix) in
    Btd6FontTitleSDF with Btd6FontTitleSDFOutlineRed. That is the same
    outline and underlay as the prefab's
    Btd6FontTitleSDFOutlineRed_WorldSpace, coloured with the TMP's colour
    (1, 0.848, 0). The size is world-space TMP fontSize 100 x 0.1 = 10
    units.
    - The rise and the fade over its 1 s life are my guess: the prefab has
      no animation.
  - "+$" + the amount is from the game's string literals.
  - Not in: IncreaseWorthTextEffectModel (Buccaneer MOAB takedowns,
    Benjamin's lead to gold).
- 2026-10-25 (afternoon): **no sounds** (the user asked for every sound and
  file out before the BTD6_7 build).
  - Gone: play/js/sound.js and tools/btd6/scripts/audio.mjs (recycled), the
    pack's snd/ folder and ix.sounds, every model `snd` field, the sim's
    "sound" events, the map "sound" actions (map.mjs), the pause screen's
    music/effects/voice rows (off) and the main menu's Settings button (all
    it had was the volumes).
  - Kept: the display-only filter for the CreateSound* behaviours (so the sim
    still skips them).
- 2026-10-25 13:58: build 9 DEPLOYED (Pages 3189ffaf, dist/site-btd6-9, a full
  site stage as the user asked; game file BTD6_9.btd6game, 329 MB, pack
  ~/.mcweb/btd6/pack17, dev server btd6-dev5).
  - The game file number has to be the patch-notes build (9), not 7: the
    launcher shows Update Needed while an install is older than the newest
    newGameFile build.
  - Geraldo's shop (geraldo.js, his panel's Shop button, TSMThemeGeraldo),
    the Paragon cash slider (investment), Insta Monkeys (a random one every
    100 rounds finished, the game's gift popup, placed from the Powers menu)
    and the Store.
  - Store (StoreScreen): the tabs from the cached store settings (DGDATA,
    decoded twice), products by priority, the four product prefabs, and
    StorePopup. Every Buy is locked: no product costs Monkey Money in the real
    game, and the featured Insta's MM price is server-only.
  - Text wrap fix (ui.js layoutText): when a line broke right after a space,
    the next glyph kept the old line's x.
  - Tested on pack17: Store (tabs, horizontal scroll, popup, back, main-menu
    button by real clicks), Geraldo's shop buy + place, round 1 with no
    console errors.
- 2026-10-25 (evening): build 10, **co-op** (2 to 4 players; game file
  BTD6_10.btd6game, 329 MB, pack ~/.mcweb/btd6/pack18 with the co-op areas
  and the CoopManager / co-op menu screens).
  - coop.js: CoopSession (the lobby over net.js: hello / lobby / no / hero /
    ready / start; the host packs the slots in order at the start) and
    Lockstep (each action goes to the host, which stamps it with its tick
    and sends it to all; the others run up to the host's tick and do each
    action at its tick; a hash check every 300 ticks). The host's clock
    waits until every player's game has loaded (90 s at most). A worker
    clock (hiddenTicker) keeps the game going while a tab's frames stop,
    hidden or not (a covered tab can stay "visible" with no frames).
  - main.js: every player action is a command ({k: place, insta, up, sell,
    target, lvl, go, ff, ab, power, item, rem, give, left}): prep() loads its
    models, exec() does it as that player (sim.actor). Alone, act() does the
    same at once.
  - sim.js: a purse per player (the cash/debt getters are the actor's);
    starting cash with the Coop*Cash mods, split floor(cash/N); pop cash and
    round bonuses shared (AddSharedCash); tower income to its owner;
    canPlace checks the player's area (CoopArea polygons; a gone player's
    area is open); playerLeft gives a leaver's cash out evenly and their
    towers by worth (a hero to a player without one).
  - coophud.js: the CoopManager screen (players' cash, Give = all your cash,
    Disconnected), the area icons, the shade on areas you can't build in
    while placing, the message board.
  - coopmenus.js (mixed into Menus): Play Social -> Create Match
    (CoopMapSelectScreen, each map's split) / Join Match (typed or pasted
    code), CoopLobbyScreen (slots, hero, rank, Ready ribbon, code + copy +
    hide, the host's difficulty and mode dropdowns, close/open slots), the
    foreground's Change Hero and CoopLobbyPanel messages. ui.js: n.top draws
    and hit-tests a node over the rest of its screen (a dropdown's list).
  - Rules kept from the game: fast forward only when every player has it on;
    no pausing; the host's Monkey Knowledge for everyone; Double Cash is
    single player only.
  - Not in: Quick Match, public lobbies, emotes, voice, CoopVictory/Defeat
    stats screens (co-op uses the normal end screens, no Restart).
  - Tested on the dev server with two tabs: lobby, join by code, dropdowns,
    Ready start, towers in each area, shared pop cash, FF 3x only when both
    on, can't touch the other player's towers, Give, leave (towers + cash to
    the host), host leaving (the joiner goes back to the menus). No desync
    through round 2. Single player re-checked (place, upgrade, target,
    round, sell, hero, powers, Insta, ability).

## Build 11 (2026-10-26, site-only, Pages 1351eaae)
- Towers unlock by rank: profile.d.towers (fresh: DartMonkey), d.picks (a set per
  "Tower:<set>" rank). menus.queuePicks() shows LevelUpTowerUnlockUI for each pick
  (the popup stays until Unlock; popQ items can take click()). Saves from before
  (no d.towers): applyRanks gives each owed pick to a tower of that set with XP,
  the rest become picks.
- Goal towers (profile.js GOAL_TOWERS: Dartling/BeastHandler/Mermonkey 3M pops,
  Desperado/Skywarden 3.5M, from the store settings' towerUnlocks) open from rank
  30: their gift box on MonkeySelectUI sets d.goal; giveXp() adds sim.pops to it;
  filled -> unlocked, d.goalDone shown as a notice on the next menu.
- Locked towers: the shop shows the lock and startPlacing refuses them;
  MonkeySelectUI shows Locked + "Unlock at level N" (the set's next pick rank).
- Monkey Money (menus.js mmReward, Game.GetMonkeyMoneyReward): Easy 75 / Medium
  125 / Hard 200, Impoppable and CHIMPS x1.5, x map difficulty 1-4; a fifth for a
  repeat win (medal already held) or co-op; Mo' Monkey Money x1.1.
- Heroes: no rank gate; the rank-gift heroes (mm 0) show Free.
- Shop scroll: ui.js gridLayout sizes MinSize (fit 1) grids too (the Sorter had
  height 0); hud.drag scrolls on a vertical drag (cancelPlacing), wheel as before.

## Build 12 (2026-10-30, site-only, Pages ab4d7b81)
Friends' reports: upgrades broken, Heli Pilot dead, upgrades menu ugly.
- Upgrades: model.upgrades() entries carry their path's tiers alone ("010");
  game.upgrade now builds the tower's full tiers, and run.up rejects anything
  that isn't exactly one tier up on one path.
- Targeting input: each player's map pointer is sent (command "aim", 10/s,
  only while one of their towers is on Follow or Pointer) into sim.pointer.
  Heli Follow chases it, Dartling (TargetPointer) aims at it. Set Target (click
  the target box on a Point/Lock/Patrol mode) takes the next map click (Patrol:
  two) as command "pt". A heli put on Lock holds where it is.
- Target names are the english.json TT_ strings (hud TARGET_TT).
- Menu backdrops: MenuBackgrounds (pack.ix.ui.menuBg) drawn with ui shader
  mode 7 (tiled texture x colour x vignette): upgrades, heroes, knowledge.
- Not done: upgrade icons appear late (lazy sprite page). (Set-point marker: build 13.)

## Build 13 (2026-10-30, site-only, Pages afe15b50)
Report: the in-game UPGRADES button didn't open anything, and nothing said when
a monkey could unlock its next upgrade.
- In-game upgrades screen: game.openUpgrades(base, sel) makes a second Menus
  (main.js upScreen) on the game canvas and shows TowerUpgradesUI over the map
  (menus.openInGame, drawOver); single player pauses. Clicks go to it, Back or
  Escape closes it (menus.onLeave). Opens on the selected monkey, else the
  first unlocked one (real InGame.ShowUpgradeTree).
- Upgrade-ready marks (real Btd6Player.CanAcquireUpgrade = towerXP >= cost,
  TowerPurchaseButton.CheckUpgrades, MonkeyButton SeenCount):
  profile.readyPaths(base, paths) counts paths whose first locked upgrade is
  affordable and not in profile.seen (saved as d.seen); paragonReady likewise.
  Shop AbleToUpgradeIcon / ParagonAvailable, the UPGRADES button Icon
  (hud.updateUpgradeMarks, after load and each round's XP), the Monkeys
  screen red SeenCount badge. Opening a monkey's upgrades marks its newly
  affordable ones seen and lights their NewUnlock sparkle.
- Upgrade lists without the 0.5 MB tower files: model caches
  [[name, xpCost] x tiers] x 3 in localStorage "btd6-uplists"
  (upgradeXpPaths / upgradeXpPathsLoad); menus.loadUpLists fills missing ones
  in the background, one at a time.
- Tower panel: an XP-locked next upgrade you can afford shows UnlockIcon (green
  arrow) with the active background (real UpgradeButton.CheckXP status 3);
  clicking it opens the upgrades screen on that upgrade.
- Set-target reticle: hud targetLayer draws MortarTarget (sprite 374) at
  t.targetPoint / patrol points while the tower is selected.

## Build 14 (2026-11-20, site-only)
Report: Powers' projectiles fly the wrong way, the Dartling Gunner doesn't work,
nothing locks in place, freeplay stops at round 141, the upgrades screen doesn't
say what upgrades do.
- Freeplay past 140 (real FreeplayBloonGroupModel sets + the round ramp from
  BloonModel/RoundManager): sim.applyRamp(round index) clones the base bloons
  from round 81 on. Health ramp HEALTH_RAMP (81: +2%/round .. 501+: +5),
  speed SPEED_RAMP/SPEED_STEPS; from 81 regular bloons with 2+ children keep
  only the first; ceramics become Super Ceramics (x6 health, "Super" tag, cash
  x87). Victory screen offers freeplay. Not done: the stun-resistance ramp.
- Dartling: RotateToPointerModel -> a.rotate.pointer; sim.turnToPointer turns
  the barrel with Unity SmoothDampAngle (180 deg/s, Faster Swivel 440) toward
  the pointer / locked point / Independent target before processWeapon; shots
  leave along a.rot. TargetSelectedPointModel -> a.pointSet; switching to
  Point (Locked) takes the current pointer; "pt" checks lockToInsideTowerRange
  (sim.pointAllowed). TargetIndependantModel (BADS) -> mode Independent.
- Mortar default target: the first visible path's spawn + 40 (real
  TargetSelectedPoint default), heli Lock/Patrol unchanged but checked.
- Projectiles: TravelCurvyModel (Rocket Storm etc.) -> p.curvy, a ping-pong
  turn per frame; PickupModel + CollectCashZoneModel: Banana Farmer (and
  power) pulls bananas/crates toward it and collects them.
- Cash Drop power is placed on the map (kind "drop") like the real game,
  not instant. CreateProjectileOnBlockerCollideModel is display-only.
- Upgrades screen: the real HeroDetailsUI DescriptionPopup cloned by the
  selected upgrade button (menus.upgradePopup, UpgradeScreen.ShowPopup):
  name + "<LocsKey> Description", left/right variant by tier; Header/Body
  measure their wrapped height (ui prefSize wrapPref).
- Not done / not checked: stun-resistance ramp, projectiles bursting on
  blockers (x3x rockets), Power effect visuals, no real play test.

## Build 15 (2026-11-21, site-only)
Report: "it was monkey abilities, not powers": ability projectiles fly the wrong path.
- FilterWithTag / FilterWithTags were the wrong way round (FilterWithTag.FilterBloon:
  has = the tag, or the moab/camo/fortified/grow flag's kind; returns inclusive ? !has
  : has). bloonFilter now makes r.tagF [{tags, only: !inclusive, moab, camo, fort,
  grow}], sim.passes checks has === only. Fixes MOAB Assassin's missile (MOABs only),
  Ninja shurikens (not bosses; before: bosses only), Psi, Camo Trap, Mega Mine,
  Mermonkey Trance, the Buccaneer hook's ZOMG/BAD exclusion and more.
- TargetMoab (MOAB Assassin / Eliminator): a.moabOnly, mode = the tower's own target
  type (sim.moabMode), MOAB-class only in findTarget.
- ActivateAttack cancelIfNoTargets: sim.abilityHasTarget; no target -> not used, no
  cooldown.
- MOAB / ZOMG Takedown: TargetGrapplable (a.grapple: Strong = BloonDanger order,
  MOAB-class not already held), GrappleEmission = single, LinearTravel (p.linear: at
  the target at speed, snap + forced hit, gone with the target), TravelTowardsEmitTower
  (p.toTower: back to the emit point at speed after the hit; fl 64 on, 128 snapped).
- Spin (weapon, Blade Maelstrom): wd.spin = rotationPerFrame; w.spinA turns every
  processWeapon, new projectiles turned by -spinA (game angles run the other way).
- Not done: the grapple rope effect (CreateRopeEffect), Buccaneer paragon multi-hook,
  abilities whose own models are still unsupported (Overcharge, Carpet Bomb, hero
  abilities like Drone Swarm, Sword Charge, MOAB Barrage...).

## Build 16 (2026-12-02, not deployed): map paths and in-game rank-ups
- Map paths (scripts/map.mjs): a Path GameObject's own BezierLineNodes / CurvedLineNodes script
  turns its plain point children into the curve (a cubic every 3 points, a spline); before, only a
  child that was itself a group got its curve and a script on the Path GameObject made straight
  lines. Groups nest (Encrypted: a polyline of curve groups of points; a group's own transform
  was being used as a point, drawing a fan of lines through the middle). 41 of the 88 maps' paths
  changed: Four Circles, High Finance, In The Loop, Tree Stump, Alpine Run, Cornfield, Downstream,
  End Of The Road, Frozen Over, Hedge, Haunted, Rake, Spice Islands, Streambed, Underground,
  Muddy Puddles, Off The Coast, Peninsula, Firing Range, Workshop, Encrypted and more.
  Checked with tools/btd6/repack-maps.mjs (re-exports every map's data into a copy of a pack,
  keeping the graphs; a full build-pack gives the same files). A pack build is needed: new game file.
- In-game rank-ups (main.js rankCheck, menus.js rankUpInGame / drawPopup): as each round ends (and
  at the game's end) applyRanks runs, and a new rank shows the menus' own LevelUpUI, its Monkey
  Money / Knowledge popups and the LevelUpTowerUnlockUI pick over the game (held while up, not in
  co-op). The picked tower is in the shop at once (the HUD's lock marks follow the profile).
  The main menu still shows anything not reached in a game. Site-only (play/js).

## To do next
1. A general refine pass ("the game needs refined even more"): ask the user
   what felt off, or play through and compare with the real game.
2. Real game gates co-op at rank 20 (store settings coop.coopUnlockLevel);
   not gated here.
