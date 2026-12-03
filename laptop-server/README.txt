MC-WEB SERVER: RUN IT ON YOUR SPARE LAPTOP
==========================================

What this is: the official Minecraft 26.2 server, plus a small bridge that
lets MC-Web's in-browser game connect to it. It shows up as "MC-Web Server"
at the top of every player's Multiplayer list. Players are logged in under
their MC-Web username automatically.

No router setup and no port forwarding: the laptop connects OUT to
Cloudflare's free tunnel. Your home address stays hidden.

KEEP config.json PRIVATE. It holds this laptop's key. Anyone with it can
pretend to be your server. Don't post it, email it, or put it on a shared drive.


WHAT THE LAPTOP NEEDS
---------------------
- Windows 10 or 11 (a Chromebook with Linux works too, see the end).
- 4 GB of free RAM (8 GB total is comfortable) and a few GB of disk.
- Plugged in and on the internet. Wired or strong Wi-Fi. Upload speed
  matters most: about 1-2 Mbps per player who's moving around.


STEP 1. COPY THIS FOLDER TO THE LAPTOP
--------------------------------------
Copy the whole "laptop-server" folder (USB stick is easiest) to somewhere
like C:\mcweb-server on the laptop. Delete any copy on the USB stick after.


STEP 2. INSTALL THREE FREE PROGRAMS (once)
------------------------------------------
On the laptop, right-click Start > Terminal (or "Windows PowerShell"), then
paste these one at a time, pressing Enter after each:

    winget install --id OpenJS.NodeJS.LTS -e
    winget install --id EclipseAdoptium.Temurin.25.JRE -e
    winget install --id Cloudflare.cloudflared -e

Accept the prompts. Then CLOSE that window (programs only show up in new
windows).

(These are Node.js, Java 25 from Eclipse Adoptium, and Cloudflare's tunnel
program, all from their official publishers.)


STEP 3. RUN SETUP
-----------------
Double-click setup.bat in the folder. It checks the three programs,
downloads the official server from Mojang (and checks Mojang's checksum),
and writes the server settings.


STEP 4. ACCEPT MINECRAFT'S EULA (you have to do this yourself)
--------------------------------------------------------------
Open eula.txt with Notepad. Read Mojang's EULA at https://aka.ms/MinecraftEULA
If you agree, change   eula=false   to   eula=true   and save.


STEP 5. START IT
----------------
Double-click start-server.bat. A window opens with the Minecraft server log.
The first start builds the world and takes a minute or two. When you see

    [MC-Web] Online: the server is in everyone's Multiplayer list.

it's live. Leave the window open: closing it stops the server.

Make yourself an operator: click in that window, type   op YourMCWebName
and press Enter.

Other commands work the same way: kick Name, ban Name, whitelist on,
difficulty normal, and so on. Type   stop   to save and shut down properly.


STEP 6. STOP THE LAPTOP FROM SLEEPING
-------------------------------------
- Settings > System > Power (& battery) > Screen and sleep: set "When
  plugged in, put my device to sleep after" to Never. (Turning the screen
  off is fine.)
- Control Panel > Hardware and Sound > Power Options > "Choose what closing
  the lid does": When plugged in = Do nothing. Save changes.


THE END IS LOCKED UNTIL YOU OPEN IT
-----------------------------------
The Ender Dragon fight is a server event: it should happen when as many
people as possible are online. So the End stays locked until you open it.
Anyone who goes through an End portal before then is sent back to their
spawn point (their bed or respawn anchor, or the world spawn if they have
none), and everyone is told why when they join. The Minecraft page on MC-Web
says so too.

When everyone's on, open it in-game (you need to be an operator, see step 5)
or type it into the server window without the slash:

    /function mcweb:end/open

Everyone online gets a big "The End is open!" message, and the Minecraft page
switches to "The End is open" within a few seconds. To lock it again:

    /function mcweb:end/lock

This lives in the "datapack" folder, which start-server puts into the world
every time it starts. Keep that folder next to run.mjs.

When the server starts with the End locked, the window says whether anyone
had already been to the End on this world, or killed the dragon, before the
lock. If the dragon's already dead, you can bring a new one for the event:
once the End is open, put four End crystals on the exit portal, one on each
side.


OPTIONAL: START AUTOMATICALLY AFTER A RESTART
---------------------------------------------
Press Win+R, type   shell:startup   and press Enter. In the folder that
opens, right-click > New > Shortcut, and point it at start-server.bat.
(It starts when someone signs in to the laptop.)


IF SOMETHING'S WRONG
--------------------
- "Couldn't start Java" / "cloudflared isn't installed": step 2 didn't finish,
  or you need a NEW window. Run setup.bat again: it says what's missing.
- "The site refused the check-in": config.json is from a different setup.
  Copy the folder from the PC again.
- Players see "Can't connect to server": the window isn't open, the laptop
  is asleep, or it's offline. The list shows it as offline within 3 minutes
  of the laptop disappearing.
- The world lives in the "world" folder. To back it up, type   stop   first,
  then copy the folder.
- To update the server settings, edit server.properties (Notepad) while the
  server is stopped. Don't change online-mode, server-ip or server-port:
  the bridge needs them and setup puts them back.


LINUX / CHROMEBOOK (Linux turned on)
------------------------------------
Install Node 20+, Java 25 (Eclipse Temurin: https://adoptium.net) and
cloudflared (https://pkg.cloudflare.com or the .deb from
https://github.com/cloudflare/cloudflared/releases). Then in this folder:

    sh setup.sh
    (edit eula.txt as in step 4)
    sh start-server.sh

Note a Chromebook goes to sleep with the lid closed unless you change that in
its power settings.
