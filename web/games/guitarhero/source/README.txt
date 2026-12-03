The game on this site is a changed build of YARG (GNU LGPL 3.0, see LICENSE.txt).

Original source:
  YARG       https://github.com/YARC-Official/YARG       commit f5bfbe69
  YARG.Core  https://github.com/YARC-Official/YARG.Core  commit 3beb94e526558134145bcd3e409428f759001a40

The changes (made 2026-11-30 and 2026-12-01): audio moved from BASS to Web Audio, no threads, no native
controller drivers, MIDI, Discord, VRM characters, video or 3D venues, and songs added by
the player in the browser.

How to build it:
  1. Clone YARG with --recursive at the commits above (Git LFS on). Restore its NuGet
     packages with NuGetForUnity.Cli.
  2. From the YARG folder, apply game-changes.txt with "git apply". Apply core-changes.txt
     the same way from the YARG.Core folder.
  3. Removed from the project: Assets/Script/Audio/Bass, the folders BassNative,
     DiscordGameSDK, LibUSB, Sqlite3, STB2CSharp and Editor under Assets/Plugins, and
     Assets/Editor/StartScene.cs, CreditsBuilder.cs and SourceIconsBuilder.cs. Remove the
     ManagedBass NuGet packages too, and the MToon renderer feature from
     Assets/Settings/*_Renderer.asset.
  4. Added under Assets/Plugins/WebGL: STB2CSharp.cpp, STB2CSharp.h and stb_image.h (from
     YARG.Core/STB2CSharp) and sqlite3.c (the public domain SQLite amalgamation, 3.39.0).
     In the sqlite-net package's SQLite.cs, set LibraryPath to "__Internal" for WebGL.
     first-edits.txt is the script that made the first round of these edits.
  5. Build with Unity 6000.3.21f1:
     Unity -batchmode -quit -projectPath YARG -buildTarget WebGL
       -executeMethod WebBuild.Build -webOut <folder>

The page around the game (play/main.js, play/songs.js) is served by this site as plain
JavaScript you can read.
