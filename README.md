# How to run MC-Web locally

MC-Web builds Minecraft 26.2 as a browser WebAssembly image. The build uses
your licensed Minecraft files and keeps them on your computer. This repository
contains the browser platform code, not Minecraft code or assets.

The local Node process serves the browser page. It binds to `127.0.0.1` by
default. There is no sign-in: you pick a player name and play single-player
with a local offline profile.

## Before you start

Use one of these build hosts:

| Host | Support |
| --- | --- |
| macOS on Apple silicon | Native build |
| macOS on Intel | Receive-only. Build on another supported computer. |
| Linux on x64 or arm64 | Native build |
| Windows on x64 | Native build |
| Windows on arm64 | Supported through Windows x64 emulation |

You also need a WebGPU browser and at least 10 GB of RAM available to the
build. A computer with 16 GB of RAM leaves more room for the operating system.
Close memory-heavy applications before you build.

The image build usually takes 9 to 15 minutes after the installer downloads
the inputs.

## Get the source

Clone the repository:

```sh
git clone https://github.com/vano04/mcweb.git
cd mcweb
```

If you do not use Git, download the
[main branch ZIP](https://github.com/vano04/mcweb/archive/refs/heads/main.zip).
Extract it, then open a terminal in `mcweb-main`.

## Build and run on macOS or Linux

Run each command from the repository root:

```sh
./build.sh
sh ./run.sh
```

The commands do separate jobs:

1. `./build.sh` installs and verifies Node.js, Oracle GraalVM, Binaryen, and
   the Minecraft 26.2 inputs under `~/.mcweb`, then builds the browser image.
   A successful build prints
   `BUILD SUCCESSFUL` and writes the output under `build/web-graal` and
   `dist/build`.
2. `./run.sh` starts the page and the integrated Minecraft relay. It does not
   rebuild the image.

Open <http://127.0.0.1:4199/> after `run.sh` prints the local URL.

## Build and run on Windows

Run these commands in Windows PowerShell 5.1 or newer:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1
```

The policy bypass applies only to each PowerShell process. It does not change
the execution policy for your user or computer.

On Windows, `build.ps1` also installs llvm-mingw under
`%USERPROFILE%\.mcweb`. MC-Web presents llvm-mingw to GraalVM through local
`cl.exe` and `vswhere.exe` adapters. You do not need Visual Studio or the
Windows SDK.

Windows arm64 uses native arm64 Node.js. Oracle does not publish an arm64 Web
Image builder for Windows, so MC-Web runs the x64 GraalVM builder through
Windows emulation.

Open <http://127.0.0.1:4199/> after `run.ps1` prints the local URL.

## Use an existing Launcher installation

By default, `build` downloads the public Minecraft 26.2 files from Mojang's
CDNs. It verifies every published hash and size. The installer never reads an
account token during this step.

To use files from the official Launcher or PrismLauncher, pass `--mc-dir` to
the build command.

On macOS:

```sh
./build.sh --mc-dir "$HOME/Library/Application Support/minecraft"
```

On Windows:

```powershell
.\build.ps1 --mc-dir "$env:APPDATA\.minecraft"
```

`--download` and `--download-only` use the CDN cache. They cannot be combined
with `--mc-dir`. When no `--mc-dir` or `--local-only` is supplied, CDN download
is the default.

Use these options when needed:

- `--no-audio` omits the sound files and builds a silent image.
- `--cache-dir PATH` changes the CDN cache directory.
- `--offline` allows only an existing verified cache.
- `--local-only` requires a detected local Launcher installation.

For direct control, run `node tools/build.mjs`. For example:

```sh
node tools/build.mjs --download --cache-dir "$HOME/.mcweb/minecraft" --offline --out dist/build
```

The build writes these files:

```text
build/web-graal/graal/minecraft-client.js
build/web-graal/graal/minecraft-client.js.wasm
build/web-graal/mcweb-audio/
dist/build/graal/minecraft-client.js
dist/build/graal/minecraft-client.js.wasm
dist/build/build-manifest.json
```

`run.sh` and `run.ps1` serve
`build/web-graal/graal/minecraft-client.js.wasm`. The build manifest records
the input JAR hash and the output Wasm hash.

## Player profile and multiplayer

MC-Web has no sign-in. The page asks for a player name and builds a local
offline profile from it, using the same UUID rule as vanilla offline mode.
Nothing reads, uploads, or stores account files or tokens. Worlds and options
are saved in the browser's IndexedDB on this computer.

Multiplayer is not available in this build. The local server refuses every
WebSocket upgrade, so joining a server from the game fails closed.

## Playing on a Chromebook (game file)

A Chromebook cannot build the game, so a PC builds it once and exports one
game file:

- On the PC page, click **Export game file**, or run
  `node tools/game-file.mjs export` (add `--no-audio` to leave out sounds).
  With sounds the file is about 390 MB.
- Copy the `.mcweb` file to the Chromebook (USB stick or Drive).
- Open the MC-Web page on the Chromebook, click **Load game file**, and pick
  it. The page checks every file's size and SHA-256 hash, stores the game in
  the browser, then **Play Minecraft** works with no local server.

The game file is Minecraft built from your own game files. Keep it private:
do not share it or host it anywhere. The page shell (`web/`) contains no game
files, so it can be served on its own. The Chromebook still needs that page
from an HTTPS address (or `localhost`), because WebGPU only runs in a secure
context.

## Toolchain versions

The installer pins these tools:

- Node.js `v24.19.0`
- Oracle GraalVM `25.2.4`, release `25i2`, based on JDK `25.0.4`
- Binaryen `131`
- llvm-mingw `20260616` on Windows

The build requires Oracle GraalVM Web Image 25.1 or newer. A stock OpenJDK does
not include Web Image. `tools/mcweb-install.mjs` contains the archive names and
SHA-256 pins. Binaryen uses the checksum files from its release.

The installer verifies the Minecraft 26.2 client with this SHA-256:

```text
40896ee9f1e2bec3c934daac7e93d41e9e3d9c2f8ae0ca366d52ffbfd1afa290
```

## Troubleshoot a failed build

- If the installer reports `this jar is not the 26.2 client`, use the vanilla
  26.2 Launcher files. The bytecode transforms do not support another version.
- If the installer cannot find Minecraft 26.2, check access to Mojang's CDNs.
  You can also pass `--mc-dir` to a vanilla Launcher directory.
- If `--offline` fails, run `build` without `--offline` to create a verified
  cache first.
- If the installer cannot find Oracle GraalVM Web Image, run `build` again.
  For a manual JDK, set both `GRAALVM_HOME` and `JAVA_HOME` to the Oracle JDK.
- If `wasm-as` is missing, run `build` again or put Binaryen 131 on `PATH`.
- On Windows, if native-image exits with `0xC0000135`, run `build.ps1` again.
  If it still fails, install Microsoft's current x64 Visual C++
  Redistributable. Do not copy an unofficial DLL into the JDK.
- If native-image runs out of memory, make at least 10 GB available. Close
  other applications, then retry the build.
- If `run` reports a missing image, run `build.sh` or `build.ps1` first. Confirm
  that `build/web-graal/graal/minecraft-client.js.wasm` exists.

## Keep generated files private

You can share this source code and your own changes. Do not commit or
redistribute these files:

- `minecraft-26.2-client.jar`
- Launcher libraries
- Staged Minecraft textures or sounds
- Generated JavaScript or Wasm files
- The packaged `dist/build` directory

`.gitignore` excludes these local files. See [NOTICE.md](NOTICE.md) and
[LICENSE](LICENSE) for the license terms. MC-Web's browser platform code is
GPLv3. Minecraft and GraalVM keep their own terms.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/graal/java` | Browser implementations for WebGPU, input, audio, and storage |
| `src/feature` | GraalVM substitutions for JDK code that cannot run in the browser |
| `web/` | The page, workers, and browser host code |
| `tools/build.mjs` | The image builder and packager |
| `tools/dev-server.mjs` | The local HTTP server |
| `build.gradle` | The image build and exact-count bytecode transforms |
