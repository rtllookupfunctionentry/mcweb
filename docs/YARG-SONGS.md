# YARG song library (from Google Drive)

Players press **Songs** on YARG (beside Play), then **Add** or **Add all**. Songs download
into their browser before the game starts, and the game picks them up when it does.

## One-time setup (owner)

1. A Drive API key as in [BALATRO-MODS.md](BALATRO-MODS.md), steps 1-4 (one key serves both).
2. Put your songs in one Drive folder. Subfolders are fine. Share it > **Anyone with the
   link** (Viewer).
3. Paste the folder's link in **Admin > Site > YARG songs folder**. It works for every
   copy of the site at once. If the key isn't saved yet, from `mcweb/` save it on each site you
   deploy to (paste it at the prompt):

   ```powershell
   npx wrangler pages secret put DRIVE_API_KEY --project-name mcweb
   ```

   The other project names are `PROJECTS` in
   `tools/deploy-site.mjs`. No database change is needed.
4. Deploy as usual. A new secret counts from the next deploy.

**Only put songs in the folder that you're allowed to share.** Everyone who can play YARG
can download all of it. A free download or a ripped game song isn't permission.

## Building the song list

**Admin > Site > YARG song list > Build song list.** Do it after the first deploy, after
changing the folder, and after adding songs. Keep the page open. It saves as it goes: if
Google pauses it (the reason is shown) or you leave, **Continue** carries on. Folders inside
that aren't shared with everyone are skipped and counted. It needs the site's R2 bucket
(`mcweb-games`). Up to 60,000 songs are listed.

## Files

- **Song folders:** any folder with a chart (`notes.chart`, `notes.mid` or another
  `.chart`) directly in it is one song: its chart, audio, `song.ini` and pictures. Upload an
  extracted pack as it is. Videos and other files are left out.
- `.zip` (one song or a pack) and `.sng`. A `.ch` file is read by what's inside it, so it
  works only if it is really a zip or an sng. Charts need their audio beside them.
- Not read: `.rar`, `.7z`, password zips, zips inside zips, Rock Band folder layouts
  (`songs.dta` with subfolders).
- Up to 500 MB a song. Folder shortcuts are followed; shortcuts to single files are not.
  New files show up after the list is rebuilt.

## How it works

`server/yargsongs.js` (routes `yarg_songs`, `yarg_song_file`), the window in
`web/launcher/yarg-songs.js`, unpacking in `web/games/guitarhero/play/songpack.js`.
Players name only a file from the listing and must be allowed to play YARG.
