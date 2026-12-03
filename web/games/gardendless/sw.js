// Serves Gardendless to its game frame (/games/gardendless/play/) from the
// files unpacked into this browser by the game page. Only the frame is
// controlled; the game's own absolute paths (/assets/..., /cocos-js/...) are
// looked up the same way. Anything not in the install goes to the network.
const PLAY = "/games/gardendless/play/";
const OWN = "/games/gardendless/";
const META_CACHE = "gardendless-meta";
const META_URL = "/games/gardendless/__install.json";
const BRIDGE = '<script src="/games/gardendless/bridge.js"></script>';
// Every frame the game sets each plant's and zombie's colours (hurt flash,
// chill, gold...) on its material and assigns that same material again. The
// engine's DragonBones and Spine components then throw away their copies of it
// and build new ones (shader state, GPU buffers) at the next draw: dozens to
// hundreds a frame in a busy level. Assigning the same material again here
// copies its new values into the copies they already have, the way the engine
// builds a copy (PassInstance), and only rebuilds when anything else changed.
const SET_MATERIAL = "set:function(t){this._customMaterial=t,this.updateMaterial(),this.markForUpdateRenderData()}";
const REFRESH_MATERIAL = `set:function(t){if(t&&t===this._customMaterial&&self.GardendlessRefreshMaterial(this._materialCache,t))return this.markForUpdateRenderData();this._customMaterial=t,this.updateMaterial(),this.markForUpdateRenderData()}`;
// The engine steps every DragonBones animation each frame, about half of the
// game's work per frame in a busy level. When the device can't keep up because
// of that work (after a scene's first 240 frames, frames come over 15% further
// apart than the frame rate asks for, and the game's own work fills most of
// each), it steps them every other frame by twice the time instead: poses
// change half as often, while everything still moves and draws every frame.
// That lasts until the next scene. Real time, not the game's (which the speed
// button scales): a screen that only shows 30 frames a second, or a slow
// graphics chip, doesn't count. New animations and new characters get their
// first pose straight away either way (the engine does that itself).
const STEP_ANIMATIONS = "i.update=function(t){this._dragonBones.advanceTime(t)}";
const STEP_ANIMATIONS_WHEN_SLOW = "i.update=function(t){self.GardendlessStepAnimations(this._dragonBones,t)}";
// Each of the game's cameras costs a pass of the engine's renderer every
// frame, drawn or not, and a level has eleven. Left out of the frame:
// - one on the screen that has nothing to draw and clears no colour, when the
//   next one on the screen clears depth and stencil itself (or there is none),
//   so nothing it does lasts;
// - one that draws a picture of its own (the game draws some layers into one
//   first, then that picture onto the screen: the see-through plant that shows
//   where a plant will go is a 2048x1280 one), when the picture is see-through
//   and it still has nothing to draw, which is most of the time; and with it,
//   drawing that empty picture onto the screen. It is cleared once first.
// (A picture that size is over half a screen of reads and writes a frame on a
// Chromebook's graphics chip, which shares the memory.) After the cameras are
// sorted, just before the frame is drawn.
const BEFORE_RENDER = "t.emit(e.EVENT_BEFORE_RENDER),this._pipeline.render(i)";
const SKIP_IDLE_CAMERAS = "t.emit(e.EVENT_BEFORE_RENDER),self.GardendlessSkipIdleCameras(i),this._pipeline.render(i)";
const FRAME_HELPERS = `<script>
self.GardendlessSkipIdleCameras = (function () {
  var blank = new WeakMap();
  function draws(camera, scene) {
    var batches = scene.batches, models = scene.models, j;
    for (j = 0; j < batches.length; j++) if (camera.visibility & batches[j].visFlags) return true;
    for (j = 0; j < models.length; j++) if (models[j].enabled !== false && (models[j].visFlags === undefined || camera.visibility & models[j].visFlags)) return true;
    return false;
  }
  return function (cameras) {
    for (var i = cameras.length - 1; i >= 0; i--) {
      var camera = cameras[i], scene = camera.scene, win = camera.window, flags = camera.clearFlag, j;
      if (!scene || !win) continue;
      if (win.swapchain) {
        if (flags & ~6 || draws(camera, scene)) continue;
        var next = null;
        for (j = i + 1; j < cameras.length && !next; j++) if (cameras[j].window === win) next = cameras[j];
        if (flags === 0 || !next || (next.clearFlag & 6) === 6) cameras.splice(i, 1);
        continue;
      }
      var target = win.framebuffer && win.framebuffer.colorTextures[0];
      if (!target || (flags & 9) !== 1 || camera.clearColor.w !== 0) { blank.delete(camera); continue; }
      var drawn = draws(camera, scene);
      if (drawn || !blank.get(camera)) { blank.set(camera, !drawn); continue; }
      cameras.splice(i, 1);
      for (j = scene.batches.length - 1; j >= 0; j--) if (scene.batches[j].texture === target) scene.removeBatch(scene.batches[j]);
    }
  };
})();
self.GardendlessStepAnimations = (function () {
  var scene = null, frames = 0, gap = 0, busy = 0, slow = false, odd = false, owed = 0;
  var watching = false, begin = 0, last = 0, interval = 0, work = 0;
  function average(was, now) { return was ? was + 0.05 * (now - was) : now; }
  return function (bones, dt) {
    var cc = self.cc, director = cc && cc.director;
    if (!director) return bones.advanceTime(dt);
    if (!watching) {
      watching = true;
      director.on("director_begin_frame", function () { var t = performance.now(); interval = last ? t - last : 0; last = begin = t; });
      director.on("director_end_frame", function () { work = performance.now() - begin; });
    }
    var now = director.getScene();
    if (now !== scene) { scene = now; frames = 0; gap = busy = 0; slow = false; }
    if (!slow && ++frames > 120 && interval > 0 && work > 0) {
      gap = average(gap, Math.min(interval, 50));
      busy = average(busy, Math.min(work, 50));
      slow = frames > 240 && gap > Math.max(1000 / 60, (cc.game && cc.game.frameTime) || 0) * 1.15 && busy > gap * 0.6;
    }
    if (slow && (odd = !odd)) { owed += dt; return; }
    bones.advanceTime(dt + owed);
    owed = 0;
  };
})();
self.GardendlessReleaseImage = function (asset, data) {
  if (typeof ImageBitmap === "undefined" || !(data instanceof ImageBitmap) || asset._nativeData !== data) return;
  var atlas = self.cc && self.cc.dynamicAtlasManager, most = (atlas && atlas.maxFrameSize) || 512;
  if (data.width <= most && data.height <= most) return;
  asset._nativeData = { width: data.width, height: data.height };
  data.close();
};
self.GardendlessRefreshMaterial = function (cache, material) {
  for (var key in cache) {
    var copy = cache[key];
    if (copy.parent !== material || copy.passes.length !== material.passes.length) return false;
    for (var j = 0; j < copy.passes.length; j++) if (copy.passes[j]._parent !== material.passes[j]) return false;
  }
  for (var key in cache) for (var passes = cache[key].passes, j = 0; j < passes.length; j++) {
    var pass = passes[j], info = pass._shaderInfo, from = pass._parent;
    for (var b = 0; b < info.blocks.length; b++) pass._blocks[info.blocks[b].binding].set(from.blocks[info.blocks[b].binding]);
    pass._rootBufferDirty = true;
    for (var s = 0; s < info.samplerTextures.length; s++) for (var it = info.samplerTextures[s], n = 0; n < it.count; n++) {
      pass._descriptorSet.bindSampler(it.binding, from._descriptorSet.getSampler(it.binding, n), n);
      pass._descriptorSet.bindTexture(it.binding, from._descriptorSet.getTexture(it.binding, n), n);
    }
  }
  return true;
};
</script>`;

// Animation sheets stored at half size (install-worker.js, halve): the
// engine works out where each piece sits from the sheet data's pixels over the
// picture's size, so it goes by the size the sheet data gives when the picture
// is exactly half of it. (A game file can't be that way on its own: its
// pieces would be drawn from the wrong places.)
const SHEET_SIZE = "var s=r.spriteFrame.texture,a=s.width,o=s.height,h=r.region;";
const SHEET_SIZE_HALF = `${SHEET_SIZE}r.parent&&r.parent.width===2*a&&r.parent.height===2*o&&(a*=2,o*=2);`;

// The engine has the browser decode its pictures as <img>s, which happens
// when each is handed to the graphics chip, on the game's own thread: about
// 0.4 s of a level's loading on a fast PC, all of it a stall. Decoded off that
// thread instead (the engine's ImageBitmap way, which it leaves off). The
// engine would then keep every decoded picture in memory as long as it's
// loaded, so one is let go once it's on the graphics chip, unless it's small
// enough for the engine's dynamic atlas, which copies it again later.
const IMAGE_BITMAP_OFF = "this.allowImageBitmap=!1";
const IMAGE_BITMAP_ON = "this.allowImageBitmap=!0";
const ASSIGN_IMAGE = "i._assignImage=function(t,e,i){var n=t.data;if(n&&(this.uploadData(n,e,i),";
const ASSIGN_IMAGE_RELEASE = "i._assignImage=function(t,e,i){var n=t.data;if(n&&(this.uploadData(n,e,i),self.GardendlessReleaseImage(t,n),";

// The pictures the game draws some layers into first (see above) that are
// 2048x1280 (the see-through plant's, and two its levels hardly use) are made
// 1024x640: with their depth buffers, about 5 MB of graphics memory each
// instead of 21. They're drawn onto a 1024x640 part of the game, about 1366x768
// on a laptop's screen, so the see-through plant comes out a little softer.
// Each is a small import file of its own: the picture and its sprite frame.
function smallerRenderTextures(text) {
  if (!text.includes('"cc.RenderTexture"')) return text;
  let file;
  try { file = JSON.parse(text); } catch { return text; }
  if (!Array.isArray(file) || JSON.stringify(file[3]) !== '["cc.RenderTexture","cc.SpriteFrame"]' || !Array.isArray(file[5])) return text;
  const halved = new Set();
  const all = file[5].flatMap((section) => (Array.isArray(section) && Array.isArray(section[0]) ? section[0] : []));
  for (const it of all) {
    if (it && typeof it.base === "string" && it.w >= 2048 && it.w % 2 === 0 && it.h % 2 === 0) {
      halved.add(`${it.w}x${it.h}`);
      it.w /= 2;
      it.h /= 2;
    }
  }
  for (const it of all) {
    const r = it?.rect, o = it?.originalSize;
    if (!r || !o || r.x || r.y || r.width !== o.width || r.height !== o.height || !halved.has(`${r.width}x${r.height}`)) continue;
    r.width /= 2; r.height /= 2; o.width /= 2; o.height /= 2;
  }
  return halved.size ? JSON.stringify(file) : text;
}

// Starting up: the engine shows its splash (here an all but see-through dark
// screen) for 2 s before it even starts loading the game's first scene, and
// the game's loading screen fades in for 1.33 s before it starts loading. The
// first is left out, and the loading starts with the fade.
function noSplash(json) {
  let settings;
  try { settings = JSON.parse(json); } catch { return json; }
  if (!(settings?.splashScreen?.totalTime > 0)) return json;
  settings.splashScreen.totalTime = 0;
  return JSON.stringify(settings);
}
const FADE_THEN_LOAD = "P(this.screenColor).to(1.33,{a:0}).call((function(){e.loadRes()})).start()";
const FADE_WHILE_LOADING = "P(this.screenColor).to(1.33,{a:0}).start(),e.loadRes()";

// The game names a new player "New Player"; here that default is the
// player's account name, which bridge.js sets. Names changed in the game stay.
// A version without the text a patch looks for just runs unpatched.
const PATCHES = [
  // [path, change, only files up to this size]
  [/^\/assets\/main\/index\.js$/, (js) => js.replaceAll('"New Player"', '(self.GardendlessPlayerName||"New Player")').replaceAll(FADE_THEN_LOAD, FADE_WHILE_LOADING)],
  [/^\/src\/settings\.json$/, noSplash],
  [/^\/cocos-js\/_virtual_cc-[\w-]+\.js$/, (js) => js.replaceAll(SET_MATERIAL, REFRESH_MATERIAL).replaceAll(SHEET_SIZE, SHEET_SIZE_HALF).replaceAll(STEP_ANIMATIONS, STEP_ANIMATIONS_WHEN_SLOW).replaceAll(BEFORE_RENDER, SKIP_IDLE_CAMERAS).replaceAll(IMAGE_BITMAP_OFF, IMAGE_BITMAP_ON).replaceAll(ASSIGN_IMAGE, ASSIGN_IMAGE_RELEASE)],
  [/^\/assets\/[^/]+\/import\/.+\.json$/, smallerRenderTextures, 4096],
];

// Sound isn't unpacked (the game plays muted here): a sound file gets about a
// second of silent MP3 (MPEG-1 layer III, 32 kbit/s, 44.1 kHz mono: 104-byte
// frames, all zero after the header), and a skipped music archive an empty zip.
const AUDIO = /\.(mp3|ogg|wav|m4a|aac|opus)$/i;
const SILENCE = (() => {
  const frame = new Uint8Array(104);
  frame.set([0xff, 0xfb, 0x10, 0xc4]);
  const out = new Uint8Array(frame.length * 40);
  for (let i = 0; i < 40; i++) out.set(frame, i * frame.length);
  return out;
})();
const EMPTY_ZIP = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);

let install = null; // Promise<{cache: Cache|null, meta}>

function current() {
  install ||= (async () => {
    const res = await (await caches.open(META_CACHE)).match(META_URL);
    const meta = res ? await res.json() : null;
    return { meta, cache: meta?.cache && await caches.has(meta.cache) ? await caches.open(meta.cache) : null };
  })().catch(() => ({ meta: null, cache: null }));
  return install;
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// The page says when it has installed or removed the game.
self.addEventListener("message", (event) => {
  if (event.data === "gardendless:changed") install = null;
});

async function serve(request, path, inPlay) {
  const { cache, meta } = await current();
  // An exact lookup: `path` never has a query. (With ignoreSearch, Chrome reads
  // every entry of the cache on each lookup: about 1.5 s a file on a fast PC.)
  const hit = cache && await cache.match(PLAY + path.slice(1));
  if (!hit && cache && AUDIO.test(path)) return new Response(SILENCE, { headers: { "content-type": "audio/mpeg" } });
  if (!hit && cache && meta?.skipped?.includes(path)) return new Response(EMPTY_ZIP, { headers: { "content-type": "application/zip" } });
  if (!hit) {
    // The frame's own page falls through to the "not installed" placeholder.
    if (!inPlay || path === "/index.html") return fetch(request);
    return new Response("Not part of the game", { status: 404, headers: { "content-type": "text/plain" } });
  }
  const headers = new Headers({ "content-type": hit.headers.get("content-type") || "application/octet-stream", "cache-control": "no-store" });
  const size = hit.headers.get("x-gd-size");
  const text = () => (hit.headers.get("x-gd-enc") ? new Response(hit.body.pipeThrough(new DecompressionStream("deflate-raw"))) : hit).text();
  if (path === "/index.html") {
    let html = await text();
    // The bridge runs before anything of the game's (see bridge.js).
    const first = `${BRIDGE}\n  ${FRAME_HELPERS}`;
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}\n  ${first}`) : first + html;
    return new Response(html, { headers });
  }
  const patch = PATCHES.find(([match, , most]) => match.test(path) && !(most && !(Number(size) <= most)));
  if (patch) return new Response(patch[1](await text()), { headers });
  if (size) headers.set("content-length", size);
  if (hit.headers.get("x-gd-enc") === "deflate-raw") {
    return new Response(hit.body.pipeThrough(new DecompressionStream("deflate-raw")), { headers });
  }
  return new Response(hit.body, { headers });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const inPlay = url.pathname.startsWith(PLAY);
  // The page's own scripts (bridge.js and friends) come from the site.
  if (!inPlay && url.pathname.startsWith(OWN)) return;
  let path = inPlay ? `/${url.pathname.slice(PLAY.length)}` : url.pathname;
  if (path.endsWith("/")) path += "index.html";
  // Paths stay as the URL parser wrote them, which is how install-worker.js keyed them.
  event.respondWith(serve(request, path, inPlay));
});
