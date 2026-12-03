const token = new URLSearchParams(location.search).get("t");
const $ = id => document.getElementById(id);
const screen = $("screen");
const message = $("message");
const ui = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter(child => child != null));
  return el;
};
const button = (text, onclick, cls = "") => ui("button", { type: "button", textContent: text, onclick: () => safe(onclick), className: cls });
const heading = (text, ...actions) => ui("div", { className: "title" }, ui("h1", { textContent: text }), ui("div", { className: "actions" }, ...actions));
const panel = (...children) => ui("section", { className: "panel" }, ...children);
const field = (label, control) => ui("label", {}, label, control);
const input = (name, value = "", extra = {}) => ui("input", { name, value, ...extra });
const checked = (text, name, value, disabled) => ui("label", { className: "check" }, input(name, "", { type: "checkbox", checked: value, disabled }), text);
const report = (text, error = false) => { message.className = error ? "error" : ""; message.textContent = text; };
const errors = [];
let busy = false;
let unityProgress = false;
const unitySteps = { tools: "Getting tools", export: "Exporting", patch: "Preparing", build: "Building", pack: "Packing" };
const log = $("log");
const events = new EventSource("/events?t=" + token);
events.onmessage = event => {
  const text = JSON.parse(event.data);
  log.textContent = (log.textContent + text + "\n").slice(-45000);
  log.scrollTop = log.scrollHeight;
  if (/error CS\d+/.test(text)) errors.push(text);
  const step = text.match(/^[^:]+:\s+(tools|export|patch|build|pack):/)?.[1];
  if (unityProgress && step) {
    $("progress").max = 5;
    $("progress").value = Object.keys(unitySteps).indexOf(step) + 1;
    report(unitySteps[step]);
  }
};

async function api(action, payload = {}) {
  const response = await fetch("/api/" + action, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Porter-Token": token }, body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result.value;
}
async function safe(action) {
  try { await action(); } catch (error) { report(error.message, true); }
}
async function task(action, data, status, unity = false) {
  if (busy) throw new Error("Wait for the current task to finish.");
  busy = true;
  unityProgress = unity;
  errors.length = 0;
  $("progress").removeAttribute("value");
  $("progress").hidden = false;
  report(status);
  try { return await api(action, data); }
  finally { busy = unityProgress = false; $("progress").hidden = true; }
}
function show(...children) { screen.replaceChildren(...children); report(""); }
function form(children, label, submit) {
  return ui("form", { onsubmit: event => {
    event.preventDefault();
    safe(() => submit(Object.fromEntries(new FormData(event.currentTarget))));
  } }, ...children, ui("div", { className: "actions" }, ui("button", { className: "primary", textContent: label })));
}
function image(file, alt = "") {
  const picture = ui("img", { alt, loading: "lazy", src: "/image/" + file + "?t=" + token + "&v=" + Date.now() });
  picture.onerror = () => { picture.hidden = true; };
  return picture;
}
async function library() {
  const settings = await api("settings");
  if (!settings.root) return settingsPage(settings);
  const games = await api("games");
  show(heading("Your games", button("Add a new game", chooseGame, "primary"), button("Add an application", addAppPage),
    button("Build website", async () => {
      const output = await task("stage", {}, "Building the website.");
      report("Website saved to " + output.site);
    })),
    ui("div", { className: "grid" }, ...games.map(game =>
      ui("button", { className: "game", onclick: () => gamePage(game) }, image("logos/" + game.id + "-icon.png"), game.name))));
}
async function browsePath(mode = "folder") {
  report("Opening the Windows picker.");
  const selected = await api("pick", { mode });
  report("");
  return selected;
}

function addAppPage() {
  const source = input("folder", "", { required: true });
  show(heading("Add an application", button("All games", library)), panel(form([
    field("Installed EXE or application folder", source),
    button("Open File Explorer", () => api("explorer")),
    ui("div", { className: "actions" }, button("Choose EXE", async () => {
      source.value = await browsePath("exe") || source.value;
    }), button("Choose folder", async () => {
      source.value = await browsePath() || source.value;
    })),
  ], "Check application", ({ folder }) => checkGame(folder.trim().replace(/^"(.*)"$/, "$1"), true))));
}
async function chooseGame() {
  const games = await api("steam");
  const choices = ui("select", {}, ui("option", { value: "", textContent: "Choose an installed Steam game" }),
    ...games.map(game => ui("option", { value: game.dir, textContent: game.name })));
  const folderPath = input("folder", "", { placeholder: "C:\\Games\\My Game" });
  const browse = button("Choose a folder", async () => {
    browse.disabled = true;
    try {
      const folder = await browsePath();
      if (folder) { folderPath.value = folder; await checkGame(folder); }
    } finally { browse.disabled = false; }
  });
  show(heading("Pick the game"),
    panel(ui("div", { className: "picker-fields" }, field("Find my Steam game", choices),
      ui("div", { className: "actions" }, button("Check Steam game", () => {
        if (!choices.value) throw new Error("Choose a Steam game first.");
        return checkGame(choices.value);
      }, "primary")))),
    panel(form([field("Game folder", folderPath), ui("div", { className: "actions" }, browse)], "Check folder", ({ folder }) => {
      const value = folder?.trim().replace(/^"(.*)"$/, "$1");
      if (!value) throw new Error("Choose a folder or paste its path.");
      return checkGame(value);
    })));
}
async function checkGame(folder, application = false) {
  const detected = await task("detect", { folder }, "Checking the game…");
  const verdict = {
    auto: "Ready. This game can be added automatically.",
    semi: "Mostly automatic. Some files may need fixes.",
    manual: "Big project. Use the porting guide for the remaining work.",
    rebuild: "This game needs a rebuild.",
    no: "This game has no browser build route.",
  };
  show(heading(detected.name || "Game check", button("Choose another", application ? addAppPage : chooseGame)),
    panel(ui("p", { className: "badge " + detected.verdict, textContent: verdict[detected.verdict] || "No supported game was found." }),
      detected.notes?.length ? ui("section", {}, ui("h2", { textContent: "Things to know" }),
        ui("ul", {}, ...detected.notes.map(note => ui("li", { textContent: note })))) : null,
      detected.canMake ? button(application ? "Application details" : "Game details", () => gameDetails(folder, detected, application), "primary")
        : button("Open porting guide", () => api("open", { file: "docs/PORTING-GUIDE.md" }))),
    detected.handoff ? handoffPanel(detected.handoff) : null);
}
function handoffPanel(prompt) {
  const text = ui("textarea", { value: prompt, readOnly: true, rows: 12 });
  return panel(ui("h2", { textContent: "AI handoff" }),
    field("Prompt for your coding assistant", text),
    button("Copy prompt", async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        report("Prompt copied.");
      } catch {
        text.focus();
        text.select();
        report("Press Ctrl+C to copy the selected prompt.");
      }
    }, "primary"));
}
function gameDetails(folder, detected, application = false) {
  const shortName = value => value.toLowerCase().replace(/^[^a-z]+/, "").replace(/[^a-z0-9]/g, "").slice(0, 24);
  const id = input("id", shortName(detected.name || ""), { required: true, pattern: "[a-z][a-z0-9]{1,23}", maxLength: 24 });
  id.oninput = () => { id.dataset.edited = "true"; };
  const name = input("name", detected.name || "", { required: true, maxLength: 100 });
  name.oninput = () => { if (!id.dataset.edited) id.value = shortName(name.value); };
  show(heading(application ? "Application details" : "Game details"), panel(form([
    field("Name", name), field("Short name", id), field("Made by", input("developer", "", { maxLength: 100 })),
    field("One-line description", input("tagline", "", { maxLength: 120 })),
    field("Longer description", ui("textarea", { name: "about", maxLength: 1500 })),
    field("Colour", input("color", "#6253a3", { type: "color" })),
    checked("I have written permission to share this game's file", "hosted", false, false),
    ui("small", { textContent: "Only tick this if the game's makers gave you permission in writing." }),
    ui("details", {}, ui("summary", { textContent: "More options" }), field("Drive subfolder", input("driveFolder"))),
  ], "Create and build", async data => {
    const result = await task(application ? "add-app" : "new", { ...data, folder, hosted: Object.hasOwn(data, "hosted") }, "Making the game page…");
    const game = { id: data.id, name: data.name, unity: detected.route === "unity" };
    made(game, result);
    await buildPage(game, false, true);
  })));
}
const artSlots = {
  hero: ["Hero", "art", "-hero.webp"], capsule: ["Cover", "art", "-capsule.webp"],
  logo: ["Logo (PNG)", "logos", ".png"], logoWeb: ["Logo (WebP)", "logos", ".webp"],
  icon: ["Icon (PNG)", "logos", "-icon.png"], iconWeb: ["Icon (WebP)", "logos", "-icon.webp"],
};
function made(game, result) {
  const checklist = result.left.map((line, index) => {
    const file = line.split(":")[0];
    return ui("div", { className: "row" }, checked(line, "item" + index, false, false),
      button("Open file", () => api("open", { file })));
  });
  const warnings = result.results.filter(([state]) => state !== "ok");
  show(heading(game.name), panel(ui("h2", { textContent: "Game page made" }),
    ui("p", { textContent: "Check the remaining text and images before building." }),
    warnings.length ? ui("p", { className: "error", textContent: "Some library links need attention. Open Details for the affected files." }) : null,
    button("Build game file", () => buildPage(game), "primary")),
    panel(ui("h2", { textContent: "Still to do" }), ...checklist),
    ui("div", { className: "grid" }, ...Object.entries(artSlots).map(([slot, [label, dir, suffix]]) => {
      const file = dir + "/" + game.id + suffix;
      const preview = ui("div", {}, image(file));
      return ui("section", { className: "panel art" }, ui("h2", { textContent: label }), preview,
        button("Replace image", async () => {
          const source = await browsePath("image");
          if (!source) return;
          await task("art", { id: game.id, slot, file: source }, "Replacing the image…");
          preview.replaceChildren(image(file));
          report("Image replaced.");
        }));
    })));
}
async function buildPage(game, resume = false, keepChecklist = false) {
  if (!keepChecklist) show(heading(game.name), panel(ui("h2", { textContent: "Build game file" }), button("Open game folder", () => api("open", { file: "tools/" + game.id }))));
  try {
    const output = await task("build", { id: game.id, resume }, "Building the game file and website.", game.unity);
    report("Game file saved to " + output.gameFile + ". Website saved to " + output.site);
  } catch (error) {
    if (!game.unity || !errors.length) throw error;
    screen.append(panel(ui("h2", { textContent: "Fix these, then press Continue" }),
      ui("pre", { textContent: errors.slice(-30).join("\n") }), button("Continue", () => buildPage(game, true), "primary")));
    report("The build stopped at code errors.", true);
  }
}
function gamePage(game) {
  show(heading(game.name, button("All games", library)), ui("div", { className: "actions" },
    game.custom ? button("Build new file", () => buildPage(game), "primary") : null,
    button("Add patch note", () => notePage(game)), button("Release", () => releasePage(game)),
    button("Open folder", () => api("open", { file: "tools/" + game.id })),
    game.custom ? button("Remove from Launcher", async () => {
      if (!window.confirm("Remove " + game.name + " from the local Launcher project? Porter will save a backup.")) return;
      const result = await task("remove", { id: game.id, confirmed: true }, "Removing the local project.");
      await library();
      report("Removed " + game.name + ". Backup saved to " + result.backup);
    }) : null),
    ui("h2", { textContent: "Patch notes" }), ...game.history.map(item =>
      panel(ui("h2", { textContent: item.title }), ui("p", { textContent: "Build " + item.build + " · " + item.date }),
        ui("ul", {}, ...(item.changes || []).map(change => ui("li", { textContent: change }))))));
}
function notePage(game) {
  const rows = ui("div");
  const add = () => {
    const entry = input("change", "", { required: true, placeholder: "Describe a change" });
    const row = ui("div", { className: "row" }, entry, button("Remove", () => { if (rows.children.length > 1) row.remove(); }));
    rows.append(row);
  };
  add();
  const choices = [["true", "Players need the new file"], ["optional", "New file offered, not required"],
    ["recommended", "Recommended update"], ["false", "Website only, no new file"]];
  show(heading("Add patch note", button("Back", () => gamePage(game))), panel(form([
    field("Title", input("title", "", { required: true })), rows, button("Add a change", add),
    field("Game file", ui("select", { name: "newFile" }, ...choices.map(([value, textContent]) => ui("option", { value, textContent })))),
  ], "Save patch note", async ({ title, newFile }) => {
    const changes = [...rows.querySelectorAll("input")].map(entry => entry.value.trim()).filter(Boolean);
    await task("note", { id: game.id, name: game.name, title: title.trim(), changes, newFile }, "Saving the note…");
    const updated = (await api("games")).find(item => item.id === game.id);
    gamePage(updated);
    report("Patch note saved.");
  })));
}
const steps = {
  drive: "Copy the game file to Google Drive", catalog: "Add to the site's library",
  notes: "Send patch notes to the site", host: "Put the file on the site's storage", deploy: "Publish the website",
};
function releasePage(game) {
  const first = game.migration && !game.catalogDone;
  show(heading("Release " + game.name, button("Back", () => gamePage(game))), panel(form([
    checked(steps.drive, "drive", false, !game.custom),
    ...(first ? [checked(steps.catalog, "catalog", true, false)] : []),
    checked(steps.notes, "notes", false, false),
    checked(steps.host, "host", false, !game.hosted),
    checked(steps.deploy, "deploy", false, false),
  ], "Review release", async data => {
    const selected = Object.keys(steps).filter(key => Object.hasOwn(data, key));
    if (!selected.length) throw new Error("Choose at least one release step.");
    $("steps").replaceChildren(...selected.map(key => ui("li", { textContent: key === "drive"
      ? steps[key] + " and remove older files for this game from that folder" : steps[key] })));
    const dialog = $("confirm");
    dialog.returnValue = "cancel";
    const confirm = new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }));
    dialog.showModal();
    if (!await confirm) return;
    await task("release", { id: game.id, confirmed: true, ...Object.fromEntries(selected.map(key => [key, true])) }, "Running the release steps…");
    gamePage((await api("games")).find(item => item.id === game.id));
    report("Selected release steps finished.");
  })));
}
async function settingsPage(data) {
  const cfg = data || await api("settings");
  const folder = (label, name) => {
    const entry = input(name, cfg[name], { required: true });
    return field(label, ui("div", { className: "row" }, entry, button("Choose folder", async () => {
      entry.value = await browsePath() || entry.value;
    })));
  };
  const checks = [
    ["Node and npm", cfg.node && cfg.npm, "winget install OpenJS.NodeJS.LTS", "https://nodejs.org/en/download"],
    ["FFmpeg", cfg.ffmpeg, "winget install Gyan.FFmpeg", "https://ffmpeg.org/download.html"],
    ["Unity Hub", cfg.unity, "winget install Unity.UnityHub", "https://unity.com/download"],
  ];
  show(heading("Settings"), panel(form([folder("MC-Web project folder", "root"), folder("Google Drive downloads folder", "drive")],
    "Save settings", async data => { await api("settings", data); await library(); })),
    panel(ui("h2", { textContent: "Tools" }), ...checks.map(([name, found, command, href]) =>
      ui("p", {}, name + (found ? " is ready." : " needs to be installed. "),
        !found ? ui("a", { href, target: "_blank", rel: "noopener", textContent: "Install " + name }) : null,
        !found ? ui("code", { textContent: " · " + command }) : null)),
      button("Sign in to Cloudflare", () => api("login"))));
}

$("home").onclick = () => safe(library);
$("settings").onclick = () => safe(() => settingsPage());
$("quit").onclick = () => safe(async () => {
  await api("quit");
  events.close();
  window.close();
  show(heading("Game Porter closed"));
});
safe(library);
