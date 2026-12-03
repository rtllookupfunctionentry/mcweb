// The game page's Skin panel: upload a skin PNG or copy a Java player's
// skin, preview it front and back, and save it to the launcher account.
// The game asks the server for each player's skin (see skin-fetch.js).
(() => {
  const S = globalThis.LauncherSocial;
  if (!S?.core) return;
  const { core } = S;
  const $ = (id) => document.getElementById(id);
  const panel = $("skin-panel");
  if (!panel) return;

  const SCALE = 6;
  let saved = null; // { model, hash, png } on the account
  let draft = null; // { model, png, source } not saved yet
  let busy = false;

  const status = (msg, bad = false) => {
    const el = $("skin-status");
    el.textContent = msg;
    el.classList.toggle("is-bad", bad);
  };

  const loadImage = (src) => new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => bad(new Error("That file isn't an image the browser can open."));
    img.src = src;
  });

  /** Re-encodes through a canvas, so only plain pixels are kept (no metadata). */
  async function cleanPng(img) {
    if (img.naturalWidth !== 64 || (img.naturalHeight !== 64 && img.naturalHeight !== 32)) {
      throw new Error(`Skins are 64×64 pixels (or the older 64×32). This image is ${img.naturalWidth}×${img.naturalHeight}.`);
    }
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img, 0, 0);
    const blob = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
    if (!blob) throw new Error("Couldn't read that image.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { png: btoa(bin), canvas };
  }

  /** Slim skins leave the outer columns of the right arm empty. */
  function looksSlim(canvas) {
    if (canvas.height !== 64) return false;
    const px = canvas.getContext("2d").getImageData(54, 20, 2, 12).data;
    for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) return false;
    return true;
  }

  // ---- preview: the skin's front and back faces, laid out flat ----
  // [u, v] of each part's front face; the back face sits at u + w + d.
  function drawPreview(img, model) {
    const legacy = img?.naturalHeight === 32;
    const aw = model === "slim" && !legacy ? 3 : 4;
    for (const side of ["front", "back"]) {
      const canvas = $(`skin-${side}`);
      const ctx = canvas.getContext("2d");
      canvas.width = 16 * SCALE;
      canvas.height = 32 * SCALE;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!img) continue;
      const back = side === "back";
      const ox = (16 - (8 + 2 * aw)) / 2;
      // part: [u, v, w, h, d, x, y, mirrorFrom]
      const face = (u, v, w, h, d, x, y, mirror = false) => {
        const su = back ? u + w + d : u;
        const dx = (ox + x) * SCALE;
        if (mirror) {
          ctx.save();
          ctx.translate(dx + w * SCALE, y * SCALE);
          ctx.scale(-1, 1);
          ctx.drawImage(img, su, v, w, h, 0, 0, w * SCALE, h * SCALE);
          ctx.restore();
        } else ctx.drawImage(img, su, v, w, h, dx, y * SCALE, w * SCALE, h * SCALE);
      };
      // Seen from behind, the player's right side is on the viewer's right.
      const rArmX = back ? aw + 8 : 0, lArmX = back ? 0 : aw + 8;
      const rLegX = back ? aw + 4 : aw, lLegX = back ? aw : aw + 4;
      face(8, 8, 8, 8, 8, aw, 0);
      face(20, 20, 8, 12, 4, aw, 8);
      face(44, 20, aw, 12, 4, rArmX, 8);
      face(4, 20, 4, 12, 4, rLegX, 20);
      if (legacy) {
        face(44, 20, aw, 12, 4, lArmX, 8, true);
        face(4, 20, 4, 12, 4, lLegX, 20, true);
      } else {
        face(36, 52, aw, 12, 4, lArmX, 8);
        face(20, 52, 4, 12, 4, lLegX, 20);
        face(20, 36, 8, 12, 4, aw, 8);
        face(44, 36, aw, 12, 4, rArmX, 8);
        face(52, 52, aw, 12, 4, lArmX, 8);
        face(4, 36, 4, 12, 4, rLegX, 20);
        face(4, 52, 4, 12, 4, lLegX, 20);
      }
      face(40, 8, 8, 8, 8, aw, 0);
    }
  }

  let shown = null;
  async function paint() {
    const cur = draft || saved;
    const model = cur?.model || "classic";
    for (const r of panel.querySelectorAll("input[name=skin-model]")) r.checked = r.value === model;
    $("skin-save").hidden = !draft;
    $("skin-cancel").hidden = !draft;
    $("skin-remove").hidden = !!draft || !saved;
    $("skin-none").hidden = !!cur;
    const key = cur ? cur.png : "";
    if (shown?.key === key && shown?.model === model) return;
    shown = { key, model };
    try {
      const img = cur ? await loadImage("data:image/png;base64," + cur.png) : null;
      if (shown?.key === key) drawPreview(img, model);
    } catch { drawPreview(null, model); }
  }

  async function useImage(src, model, source) {
    const img = await loadImage(src);
    const { png, canvas } = await cleanPng(img);
    draft = { png, model: model || (looksSlim(canvas) ? "slim" : "classic"), source, legacy: canvas.height === 32 };
    await paint();
    status(`Previewing ${source}. Press SAVE SKIN to use it.`);
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    panel.classList.add("is-busy");
    try { await work(); } catch (e) { status(e.message || String(e), true); } finally {
      busy = false;
      panel.classList.remove("is-busy");
    }
  }

  $("skin-upload").addEventListener("click", () => $("skin-file").click());
  $("skin-file").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    run(async () => {
      if (file.size > 256 * 1024) throw new Error("That file is too big to be a skin.");
      const url = URL.createObjectURL(file);
      try { await useImage(url, null, `"${file.name}"`); } finally { URL.revokeObjectURL(url); }
    });
  });

  $("skin-java-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("skin-java-name").value.trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) { status("Java usernames are 3-16 letters, digits or underscores.", true); return; }
    run(async () => {
      status(`Looking up ${name}…`);
      const out = await core.api("skin-java", { name });
      await useImage("data:image/png;base64," + out.png, out.model, `${out.name}'s skin`);
    });
  });

  for (const r of panel.querySelectorAll("input[name=skin-model]")) {
    r.addEventListener("change", () => {
      if (!r.checked) return;
      if (draft?.legacy && r.value === "slim") { status("Old 64×32 skins only come with Classic arms.", true); paint(); return; }
      const base = draft || saved;
      if (!base) return;
      if (!draft) draft = { png: saved.png, model: r.value, source: "your skin with new arms" };
      else draft.model = r.value;
      paint();
      status("Press SAVE SKIN to keep the change.");
    });
  }

  $("skin-save").addEventListener("click", () => run(async () => {
    const out = await core.api("skin-set", { png: draft.png, model: draft.model });
    saved = out.skin;
    draft = null;
    await paint();
    status("Saved. It shows in game the next time you press PLAY, for you and anyone you play with.");
  }));
  $("skin-cancel").addEventListener("click", () => { draft = null; paint(); status(""); });
  $("skin-remove").addEventListener("click", () => run(async () => {
    await core.api("skin-clear");
    saved = null;
    await paint();
    status("Skin removed. You'll play with a default skin.");
  }));

  async function load() {
    try {
      saved = (await core.api("skin", {}, { quiet: true })).skin;
    } catch { /* signed-out pages redirect away */ }
    paint();
  }
  core.on("boot", load);
  if (core.boot) load();
  paint();
})();
