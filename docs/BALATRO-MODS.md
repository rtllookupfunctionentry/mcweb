# One-press Balatro mods (from Google Drive)

Players press the **Mods** button on Balatro (console homes beside Play, and its game page in
every layout), then **Add**. The site fetches the zip from your Google
Drive and passes it to their browser. Balatro only; nothing else uses the Drive key.

## One-time setup (owner)

1. Open https://console.cloud.google.com/ and create a project.
2. APIs & Services > Library > **Google Drive API** > Enable.
3. APIs & Services > Credentials > Create credentials > **API key**.
4. Edit the key: under **API restrictions** pick only **Google Drive API**. Leave
   **Application restrictions** on **None** (the site's server calls Google, so a website
   restriction would block it). An API key like this can only reach files shared with
   anyone who has the link; it can't see the rest of your Drive.
5. From `mcweb/`, save it as a secret on every site you deploy to. Each project asks for
   the key; paste it at the prompt, never into a file or a chat.

   ```powershell
   foreach ($p in "mcweb","backuplauncher","gamelauncher","studyportal","mathworksheets","readinghub","classarchive") { npx wrangler pages secret put DRIVE_API_KEY --project-name $p }
   ```

   (That list is `PROJECTS` in `tools/deploy-site.mjs`.)
6. Add the table (once):

   ```powershell
   npx wrangler d1 execute mcweb-friends --remote --file friends/migrate-51.sql
   ```

7. Deploy as usual (`node tools/deploy-site.mjs`), after any earlier migrations you still
   owe. A new secret only counts from the next deploy.

## Adding a mod

1. Make sure you may share it (its license, or the author's yes). A free download is not
   enough. Follow the license (credit, license text in the zip if it asks).
2. Upload the mod's `.zip` to Drive. Share > **Anyone with the link** (Viewer).
3. Site: Admin > **Balatro mods**. Paste the link, fill in the fields, tick the box, press
   **Check and add**. The site downloads it and refuses it if it isn't a `.zip` or
   `.tar.gz`, is over 40 MB, or contains `game.love` / `balatro.exe`.
   Steamodded itself can go on the list like any other mod, and so can mods
   that need it (players see "Needs Steamodded" until they add it).
4. Try it in the game yourself. Passing the check does not prove the mod works with this
   Balatro version. The check also can't spot all copied game code or art: look inside.

**A whole folder at once:** share the Drive folder (Anyone with the link, Viewer), paste the
folder's link under **Add a folder of mods**, tick the box, press **Find mods**, then
**Add N mods**. Zips named in `web/games/balatro/mod-catalog.js` get their details filled in;
the rest, and mods with no license, are listed with the reason and left for Add a mod.
Each one is fetched and checked like a single mod, so 40 mods take a few minutes.

Needs the admin permission for the game library.

## Changing, pausing, removing

- **New version:** replace the file in Drive (Manage versions) or upload a new one and use
  **Edit** with its link. Press **Check and save**. Players see **Update**; a mod they had
  switched off stays off.
- **File changed without that:** the site only passes on the exact file you approved. At
  the next fetch from Drive it pauses the mod; press **Check new file** in Admin.
- **Cache:** the site keeps an approved zip cached for up to a day, so for that long
  players may still get the approved version after the Drive file changes or goes away.
  **Hide** and **Delete** take effect at once.
- Players who already added a mod keep their copy after you hide or delete it.

## How it works

`server/balatromods.js` (routes `balatro_mods`, `balatro_mod_file`, `admin_balatro_mod*`),
`friends/migrate-51.sql`, the Mods window in `web/launcher/balatro-mods.js`, the admin page in
`web/launcher/admin-extra.js`. Players send only a mod's number on the list. They never
see the Drive link, file ID or key. They must be signed in and allowed to play Balatro.
Size and SHA-256 are checked on every fetch from Drive.

## Which mods load

The browser has no Lovely injector, so `web/games/balatro/lovely.js` does Lovely 0.10's work
before the game starts: the same mod order, `lovely.toml` and `lovely/*.toml`, pattern, regex
and copy patches, modules, `{{lovely:var}}`, the blacklist and `.lovelyignore`. Patches meant
for files Lovely sees only at run time (Steamodded's own files, shaders) are worked out ahead
and looked up by `lovely-web/runtime.lua` when the game asks.

- **Lovely mods** work on their own.
- **Steamodded** (`smods`) and the mods made for it. `nativefs` is mapped onto the save
  folder (`lovely-web/nativefs.lua`), so Steamodded finds mods in `Mods/` as on a PC.
  Newer Lua syntax some mods use (`goto`, `\x` and `\u{}` escapes, `LL` numbers) is
  rewritten for the browser's Lua 5.1. Integer division `//` and bit operators are not.
- **Balamod** and its mods. `balalib` (Rust on a PC) is rewritten in Lua
  (`lovely-web/balalib.lua`). Its online mod browser does nothing in the browser.
- Restarting the game from a mod's menu reloads the page.

Not possible in the browser: mods that load DLLs or call `ffi` C libraries, and anything
that downloads at run time (Steamodded's update check, Balamod's mod browser).

## Engine errors (play/engine-fix.js)

The love.js build has C++ exception catching turned off, so an engine error (a missing file,
a shader that doesn't compile) used to fall through to Lua's protected-call glue, which took it
for a normal return: Lua went on with its stack half unwound and the game hung, often on a
black screen. `play/engine-fix.js` patches love.js's `invoke_vii` glue as it loads: when a
C++ exception reaches a Lua protected call, that call is marked failed like a Lua error, so
`pcall` returns false and the stack is restored. The message is kept in
`/tmp/love-engine-error.txt`, and `lovely-web/runtime.lua` puts it in place of Lua's
"not enough memory". An engine error the game doesn't catch ends it with that message.

## Tested

2026-11-29, locally, with a stand-in for Google Drive and made-up mods: 34 route checks,
the admin form, Add and Update in the browser (the settings view was unlocked by hand,
because the test install was fake).

**Not tested:** real Google Drive and a real key, a real mod, and playing Balatro with a
mod from this list.
