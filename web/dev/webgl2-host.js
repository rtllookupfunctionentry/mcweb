/*
 * OpenGL 3.3 core on WebGL2, for Minecraft's own OpenGL renderer.
 *
 * Devices with no WebGPU adapter (the target Chromebook's Radeon R3 among
 * them) run vanilla com.mojang.blaze3d.opengl.GlDevice unchanged. The port
 * shadows LWJGL's org.lwjgl.opengl.GL33C so each GL call lands here; this file
 * maps it onto WebGL2, which is OpenGL ES 3.0 and nearly the same API.
 *
 * What WebGL2 lacks, and how it is emulated:
 * - Integer object names: GL hands out ints, WebGL hands out objects, so every
 *   object lives in one handle table.
 * - Buffer mapping: done in Java against the port's emulated native memory;
 *   this side only uploads (bufferSubData) or reads back (getBufferSubData).
 * - Base vertex: quads drawn through vanilla's shared quad index pattern start
 *   that many quads further into a page-owned copy of the pattern (see seqDraw);
 *   anything else re-issues the bound VAO's non-instanced attribute pointers
 *   with offset + baseVertex * stride, which is what the base vertex means.
 * - A buffer used both as index data and as anything else (WebGL2 forbids
 *   it): the GL name gets two WebGL buffers, one per type, written in step.
 * - Texture buffers (only the cloud shader's CloudFaces): a 2048-wide integer
 *   2D texture filled from the buffer through PIXEL_UNPACK_BUFFER, with the
 *   shader's texelFetch(buffer, i) rewritten to address it.
 * - Fences: WebGL2 only updates sync status between tasks and caps waits at
 *   zero, so a wait would never finish. Every upload here is a copy, so there
 *   is no CPU/GPU aliasing to protect; waits report "already signaled".
 * - Desktop-only state (depth clamp, logic op, polygon mode, seamless cubes)
 *   has no WebGL2 equivalent; each is reported once on the console.
 */
(() => {
  "use strict";

  const ARRAY_BUFFER = 0x8892;
  const ELEMENT_ARRAY_BUFFER = 0x8893;
  const COPY_READ_BUFFER = 0x8F36;
  const COPY_WRITE_BUFFER = 0x8F37;
  const PIXEL_PACK_BUFFER = 0x88EB;
  const PIXEL_UNPACK_BUFFER = 0x88EC;
  const UNIFORM_BUFFER = 0x8A11;
  const TEXTURE_2D = 0x0DE1;
  const TEXTURE_BUFFER = 0x8C2A;
  const DRAW_FRAMEBUFFER = 0x8CA9;
  const READ_FRAMEBUFFER = 0x8CA8;
  const FRAMEBUFFER = 0x8D40;
  const BACK = 0x0405;
  const NONE = 0;
  const INFO_LOG_LENGTH = 0x8B84;
  const TEXTURE_WIDTH = 0x1000;
  const TEXTURE_HEIGHT = 0x1001;
  const TEXTURE_INTERNAL_FORMAT = 0x1003;
  const ALREADY_SIGNALED = 0x911A;
  const PROXY_TEXTURE_2D = 0x8064;
  let proxyLevel = null;
  const BUFFER_TEXTURE_WIDTH = 2048;

  /** Capabilities WebGL2 accepts in enable/disable. */
  const WEBGL_CAPS = new Set([0x0BE2, 0x0B44, 0x0B71, 0x0BD0, 0x8037, 0x809E, 0x80A0, 0x0C11, 0x0B90, 0x8C89]);
  /** Desktop capabilities that are always on in WebGL2 (no warning needed). */
  const IMPLICIT_CAPS = new Set([0x884F /* cube seamless */, 0x8642 /* program point size */, 0x92E0, 0x8242 /* debug output */]);
  const CAP_NAMES = { 0x864F: "depth clamp", 0x0BF2: "colour logic op", 0x2A02: "polygon offset (lines)", 0x2A01: "polygon offset (points)", 0x8DB9: "sRGB framebuffer" };

  let gl = null;
  let canvas = null;
  let anisotropic = null;
  /** WEBGL_multi_draw, when the browser has it: one call per chunk layer. */
  let multiDraw = null;
  const objects = [null];
  const freeIds = [];
  const warned = new Set();

  // ---- the page's copy of the GL state ----
  // Fast terrain draws between the game's own draws and must put back every
  // binding and switch it touches. Reading them back with getParameter is a
  // synchronous trip to the GPU process for several of them (some 30 a frame,
  // each a stall on a weak device), so the setters are wrapped once at
  // context creation and keep this copy instead.
  const glState = {
    program: null, vao: null, arrayBuffer: null, uniformBuffer: null,
    activeTexture: 0x84C0, drawFramebuffer: null, readFramebuffer: null,
    viewport: [0, 0, 0, 0], caps: new Map(), depthFunc: 0x0201, depthMask: true,
    colorMask: [true, true, true, true], cullFace: 0x0405, frontFace: 0x0901,
    textures: new Map(), // unit -> TEXTURE_2D binding
    samplers: new Map(), // unit -> sampler
    // Build 24 (fast water draws with blending): src RGB, dst RGB, src alpha, dst alpha; RGB, alpha.
    blendFunc: [1, 0, 1, 0], blendEquation: [0x8006, 0x8006],
  };
  const TRACKED_CAPS = [0x0B71 /* depth test */, 0x0B44 /* cull face */, 0x0BE2 /* blend */,
    0x0C11 /* scissor */, 0x8037 /* polygon offset fill */];
  const trackGlState = () => {
    const s = glState;
    s.program = gl.getParameter(gl.CURRENT_PROGRAM);
    s.vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    s.arrayBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    s.uniformBuffer = gl.getParameter(gl.UNIFORM_BUFFER_BINDING);
    s.activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
    s.drawFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    s.readFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    s.viewport = Array.from(gl.getParameter(gl.VIEWPORT));
    for (const cap of TRACKED_CAPS) s.caps.set(cap, gl.isEnabled(cap));
    s.depthFunc = gl.getParameter(gl.DEPTH_FUNC);
    s.depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    s.colorMask = Array.from(gl.getParameter(gl.COLOR_WRITEMASK));
    s.cullFace = gl.getParameter(gl.CULL_FACE_MODE);
    s.frontFace = gl.getParameter(gl.FRONT_FACE);
    s.blendFunc = [gl.getParameter(gl.BLEND_SRC_RGB), gl.getParameter(gl.BLEND_DST_RGB),
      gl.getParameter(gl.BLEND_SRC_ALPHA), gl.getParameter(gl.BLEND_DST_ALPHA)];
    s.blendEquation = [gl.getParameter(gl.BLEND_EQUATION_RGB), gl.getParameter(gl.BLEND_EQUATION_ALPHA)];
    const wrap = (name, after) => {
      const original = gl[name];
      gl[name] = function (a, b, c, d, e) { original.call(gl, a, b, c, d, e); after(a, b, c, d, e); };
    };
    wrap("useProgram", (p) => { s.program = p; });
    wrap("bindVertexArray", (v) => { s.vao = v; });
    wrap("bindBuffer", (target, b) => {
      if (target === ARRAY_BUFFER) s.arrayBuffer = b;
      else if (target === UNIFORM_BUFFER) s.uniformBuffer = b;
    });
    // Indexed binds also set the generic binding point.
    wrap("bindBufferBase", (target, i, b) => { if (target === UNIFORM_BUFFER) s.uniformBuffer = b; });
    wrap("bindBufferRange", (target, i, b) => { if (target === UNIFORM_BUFFER) s.uniformBuffer = b; });
    wrap("activeTexture", (unit) => { s.activeTexture = unit; });
    wrap("bindTexture", (target, texture) => { if (target === TEXTURE_2D) s.textures.set(s.activeTexture - 0x84C0, texture); });
    wrap("bindSampler", (unit, sampler) => { s.samplers.set(unit, sampler); });
    wrap("bindFramebuffer", (target, fb) => {
      if (target === 0x8D40 || target === DRAW_FRAMEBUFFER) s.drawFramebuffer = fb;
      if (target === 0x8D40 || target === 0x8CA8) s.readFramebuffer = fb;
    });
    wrap("viewport", (x, y, w, h) => { const v = s.viewport; v[0] = x; v[1] = y; v[2] = w; v[3] = h; });
    wrap("enable", (cap) => { s.caps.set(cap, true); });
    wrap("disable", (cap) => { s.caps.set(cap, false); });
    wrap("depthFunc", (f) => { s.depthFunc = f; });
    wrap("depthMask", (m) => { s.depthMask = Boolean(m); });
    wrap("colorMask", (r, g, b, a) => { const m = s.colorMask; m[0] = Boolean(r); m[1] = Boolean(g); m[2] = Boolean(b); m[3] = Boolean(a); });
    wrap("cullFace", (m) => { s.cullFace = m; });
    wrap("frontFace", (m) => { s.frontFace = m; });
    wrap("blendFunc", (src, dst) => { const b = s.blendFunc; b[0] = src; b[1] = dst; b[2] = src; b[3] = dst; });
    wrap("blendFuncSeparate", (sr, dr, sa, da) => { const b = s.blendFunc; b[0] = sr; b[1] = dr; b[2] = sa; b[3] = da; });
    wrap("blendEquation", (m) => { s.blendEquation[0] = m; s.blendEquation[1] = m; });
    wrap("blendEquationSeparate", (rgb, alpha) => { s.blendEquation[0] = rgb; s.blendEquation[1] = alpha; });
    // Deleting a bound object unbinds it (a deleted program stays in use until replaced).
    wrap("deleteVertexArray", (v) => { if (v && v === s.vao) s.vao = null; });
    wrap("deleteBuffer", (b) => {
      if (!b) return;
      if (b === s.arrayBuffer) s.arrayBuffer = null;
      if (b === s.uniformBuffer) s.uniformBuffer = null;
    });
    wrap("deleteTexture", (texture) => { if (texture) for (const [u, x] of s.textures) if (x === texture) s.textures.set(u, null); });
    wrap("deleteSampler", (sampler) => { if (sampler) for (const [u, x] of s.samplers) if (x === sampler) s.samplers.set(u, null); });
    wrap("deleteFramebuffer", (fb) => {
      if (!fb) return;
      if (fb === s.drawFramebuffer) s.drawFramebuffer = null;
      if (fb === s.readFramebuffer) s.readFramebuffer = null;
    });
  };

  // On-screen copy of every renderer warning and GL error. School Chromebooks
  // block DevTools, so a photo of this box is the only way to see why a
  // device draws wrongly. Shown only once something goes wrong.
  const report = (() => {
    let box = null;
    const lines = [];
    return (message) => {
      lines.push(message);
      if (lines.length > 40) lines.splice(0, lines.length - 40);
      if (!box) {
        box = document.createElement("pre");
        box.style.cssText = "position:fixed;left:8px;top:8px;z-index:95;max-width:min(720px,calc(100vw - 16px));"
          + "max-height:45vh;overflow:auto;margin:0;padding:8px;background:rgba(0,0,0,.82);color:#ffd27a;"
          + "font:11px/1.35 ui-monospace,Consolas,monospace;white-space:pre-wrap;pointer-events:none;";
        document.body.append(box);
      }
      const info = gl ? api.rendererInfo() : null;
      box.textContent = (info ? `MC-GL ${info.renderer}\n` : "") + limitsLine() + lines.join("\n");
    };
  })();
  let limits = "";
  const limitsLine = () => {
    if (limits || !gl) return limits;
    const ext = (name) => (gl.getExtension(name) ? "y" : "n");
    limits = `ubo-align=${gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT)} ubo-max=${gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE)}`
      + ` vs-ubos=${gl.getParameter(gl.MAX_VERTEX_UNIFORM_BLOCKS)} fs-ubos=${gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_BLOCKS)}`
      + ` tex=${gl.getParameter(gl.MAX_TEXTURE_SIZE)} units=${gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)}`
      + ` cbf=${ext("EXT_color_buffer_float")} cbhf=${ext("EXT_color_buffer_half_float")} aniso=${anisotropic ? "y" : "n"}\n`;
    return limits;
  };

  const warnOnce = (key, message) => {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(`[MC-GL] ${message}`);
    report(message);
  };

  // GL errors are otherwise silent. Check after every draw for the first few
  // thousand, then every 64th, and report each distinct error once.
  const GL_ERRORS = { 0x500: "INVALID_ENUM", 0x501: "INVALID_VALUE", 0x502: "INVALID_OPERATION",
    0x505: "OUT_OF_MEMORY", 0x506: "INVALID_FRAMEBUFFER_OPERATION", 0x9242: "CONTEXT_LOST" };
  /** On a failed draw: uniform blocks whose bound range is too small, and the framebuffer status. */
  const describeDrawState = () => {
    try {
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      if (!program) return " [no program]";
      const parts = [];
      const blocks = gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS) || 0;
      for (let i = 0; i < blocks; i++) {
        const binding = gl.getActiveUniformBlockParameter(program, i, gl.UNIFORM_BLOCK_BINDING);
        const need = gl.getActiveUniformBlockParameter(program, i, gl.UNIFORM_BLOCK_DATA_SIZE);
        const bound = gl.getIndexedParameter(gl.UNIFORM_BUFFER_SIZE, binding);
        const buffer = gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, binding);
        if (!buffer || (bound && bound < need)) {
          parts.push(`${gl.getActiveUniformBlockName(program, i)} needs ${need} bound ${buffer ? bound : "none"}`);
        }
      }
      const status = gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) parts.push(`framebuffer 0x${status.toString(16)}`);
      gl.getError();
      return parts.length ? ` [${parts.join("; ")}]` : " [ubo ok]";
    } catch {
      return "";
    }
  };
  let drawChecks = 0;
  const GL_DEBUG = new URLSearchParams(location.search).get("mcweb_gldebug") === "1";
  let lastCall = "";
  /** On a failed indexed draw: vertex attributes whose buffer ends before the highest index. */
  const describeVertexRange = (draw) => {
    try {
      const vao = currentVao;
      const elementRecord = get(vao.element || 0);
      if (!elementRecord || !elementRecord.element) return "";
      const bytesPer = draw.type === 0x1405 ? 4 : draw.type === 0x1403 ? 2 : 1;
      const raw = new Uint8Array(draw.count * bytesPer);
      gl.bindBuffer(COPY_READ_BUFFER, elementRecord.element);
      gl.getBufferSubData(COPY_READ_BUFFER, draw.offset, raw);
      gl.bindBuffer(COPY_READ_BUFFER, currentWebGlBuffer(COPY_READ_BUFFER));
      const view = bytesPer === 4 ? new Uint32Array(raw.buffer) : bytesPer === 2 ? new Uint16Array(raw.buffer) : raw;
      let max = 0;
      for (const index of view) if (index > max) max = index;
      const parts = [];
      for (const [attrib, a] of vao.attribs) {
        if (a.divisor) continue;
        const record = a.buffer ? get(a.buffer.__mcId) : null;
        const have = record ? Math.max(record.alloc, record.size) : 0;
        const need = a.offset + (draw.base + max) * a.stride + strideOf(a.size, a.type, 0);
        if (!a.buffer || need > have) parts.push(`attr${attrib} needs ${need} has ${a.buffer ? have : "no buffer"}`);
      }
      gl.getError();
      return ` [max index ${max} base ${draw.base} count ${draw.count}${parts.length ? "; " + parts.join("; ") : "; vertex range ok"}]`;
    } catch {
      return "";
    }
  };
  // vanilla calls glGetError around every buffer and texture it creates, and
  // each gl.getError() waits for Chrome's GPU process (about 0.6 ms on the
  // Chromebook: 16 a frame cost 10 ms). After boot, errors are collected
  // between frames instead and handed to the next glGetError, so they are
  // still reported (here and on screen), one frame late. ?mcweb_gldebug=1
  // keeps every check synchronous to find the call.
  let deferredError = 0;
  const pollErrors = () => {
    if (!gl || GL_DEBUG || drawChecks <= 4000) return;
    const error = gl.getError();
    if (error === 0) return;
    if (deferredError === 0) deferredError = error;
    warnOnce(`err-async-${error}`, `GL ${GL_ERRORS[error] || error} (found by the between-frames check; reload with ?mcweb_gldebug=1 to find the call)`);
  };
  setInterval(pollErrors, 2000);
  const checkError = (call, draw) => {
    drawChecks++;
    // gl.getError() is a synchronous round trip to Chrome's GPU process. Check
    // the first draws (boot and the first world frames) so the yellow box
    // still reports a broken driver, then stop unless ?mcweb_gldebug=1.
    if (drawChecks > 4000 && (!GL_DEBUG || (drawChecks & 63) !== 0)) return;
    const error = gl.getError();
    if (error !== 0) {
      warnOnce(`err-${error}-${call}-${lastCall}`, `GL ${GL_ERRORS[error] || error} at ${call} (previous call: ${lastCall || "?"})${describeDrawState()}${draw ? describeVertexRange(draw) : ""}`);
    }
  };

  const put = (object) => {
    const id = freeIds.length ? freeIds.pop() : objects.length;
    objects[id] = object;
    if (object && typeof object === "object") object.__mcId = id;
    return id;
  };
  const get = (id) => (id ? objects[id] ?? null : null);
  const release = (id) => {
    if (!id || !objects[id]) return null;
    const object = objects[id];
    objects[id] = null;
    freeIds.push(id);
    return object;
  };
  const idOf = (object) => (object && object.__mcId) || 0;

  // ---- byte staging (Java packs bytes 4 per int; little-endian) ----

  let stageBytes = new ArrayBuffer(1 << 20);
  let stageI32 = new Int32Array(stageBytes);
  let stageU8 = new Uint8Array(stageBytes);
  let stageF64 = new Float64Array(stageBytes);
  let stageLength = 0;
  let stageRef = null;
  /** Target of put32 (stageI32 or the fast-terrain message array). */
  let bulk = stageI32;
  const ensureStage = (bytes) => {
    if (stageBytes.byteLength >= bytes) return;
    let size = stageBytes.byteLength;
    while (size < bytes) size *= 2;
    stageBytes = new ArrayBuffer(size);
    stageI32 = new Int32Array(stageBytes);
    stageU8 = new Uint8Array(stageBytes);
    stageF64 = new Float64Array(stageBytes);
  };
  /** A view of the staged bytes typed as WebGL requires for `type`. */
  const stagedView = (type, length = stageLength) => {
    switch (type) {
      case 0x1400: return new Int8Array(stageBytes, 0, length);
      case 0x1402: return new Int16Array(stageBytes, 0, length >> 1);
      case 0x1403: case 0x140B: case 0x8033: case 0x8034: case 0x8363: return new Uint16Array(stageBytes, 0, length >> 1);
      case 0x1404: return new Int32Array(stageBytes, 0, length >> 2);
      case 0x1405: case 0x84FA: case 0x8368: case 0x8C3B: case 0x8C3E: return new Uint32Array(stageBytes, 0, length >> 2);
      case 0x1406: return new Float32Array(stageBytes, 0, length >> 2);
      default: return new Uint8Array(stageBytes, 0, length);
    }
  };

  // ---- buffers: one GL name, up to two WebGL buffers (index / other) ----

  const guestBuffer = new Map(); // target -> GL name currently bound there by the game
  const boundOf = (target) => guestBuffer.get(target) || 0;

  const newBufferRecord = () => ({ other: null, element: null, size: 0, alloc: 0, usage: 0x88E4, version: 0 });
  // Every WebGL buffer is allocated this much larger than the game asks for.
  // Some drivers pad std140 blocks beyond Minecraft's exact sizes (the
  // Chromebook's Radeon R3 wants 48 bytes for Fog where the game makes a
  // 40-byte buffer), and WebGL rejects a draw whose uniform range is smaller
  // than the block; it also rejects draws that read vertices past a buffer's
  // end where desktop drivers would silently return zeros.
  const BUFFER_PAD = 256;

  const readWhole = (record) => {
    const source = record.other || record.element;
    const bytes = new Uint8Array(record.size);
    if (!source || record.size === 0) return bytes;
    gl.bindBuffer(COPY_READ_BUFFER, source);
    gl.getBufferSubData(COPY_READ_BUFFER, 0, bytes);
    gl.bindBuffer(COPY_READ_BUFFER, currentWebGlBuffer(COPY_READ_BUFFER));
    return bytes;
  };

  /**
   * Returns the WebGL buffer of the wanted type, creating (and filling) it if
   * needed. `fresh`: the caller is about to respecify the whole buffer, so the
   * old contents are not read back.
   */
  const twin = (record, element, fresh = false) => {
    const key = element ? "element" : "other";
    if (record[key]) return record[key];
    const existing = record.other || record.element;
    const contents = existing && !fresh ? readWhole(record) : null;
    const buffer = gl.createBuffer();
    buffer.__mcId = record.__mcId;
    record[key] = buffer;
    if (existing) {
      // Informational (an emulation detail, not a fault): console only, so the
      // on-screen box stays reserved for real problems.
      if (!fresh && !warned.has("dual-buffer")) {
        warned.add("dual-buffer");
        console.info("[MC-GL] a buffer is used for both index and vertex data; keeping two WebGL copies in step");
      }
      // Fill through a binding of the new buffer's own type (the first binding sets a WebGL buffer's type).
      const target = element ? ELEMENT_ARRAY_BUFFER : COPY_WRITE_BUFFER;
      const restoreVao = element ? glState.vao : null;
      if (element) gl.bindVertexArray(null);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, Math.max(record.alloc, contents ? contents.length : 0), record.usage);
      if (contents?.length) gl.bufferSubData(target, 0, contents);
      if (element) gl.bindVertexArray(restoreVao);
      else {
        gl.bindBuffer(COPY_WRITE_BUFFER, currentWebGlBuffer(COPY_WRITE_BUFFER));
        copyWriteStale = false;
      }
    }
    return buffer;
  };

  // Vanilla copies staged index data into index buffers (StagedVertexBuffer,
  // every frame for entities and block entities). WebGL2 cannot copy from a
  // vertex-type buffer into an index-type one, so each copy used to read the
  // data back to the CPU: a GPU stall per copy. A source that feeds an index
  // buffer gets an index-type twin instead (read back once), and staging
  // buffers of the same size and usage get theirs as soon as they are
  // (re)allocated, so later copies stay on the GPU.
  const indexFeeds = new Set();
  const feedKey = (record) => `${record.usage}:${record.alloc}`;
  const prepareIndexFeed = (record) => {
    if (!record.element && (record.other || record.element) && indexFeeds.has(feedKey(record))) twin(record, true, true);
  };

  const isElementTarget = (target) => target === ELEMENT_ARRAY_BUFFER;
  const isCopyTarget = (target) => target === COPY_READ_BUFFER || target === COPY_WRITE_BUFFER;

  /** The WebGL buffer the game's binding at `target` resolves to. */
  const currentWebGlBuffer = (target) => {
    const record = get(boundOf(target));
    if (!record) return null;
    if (isElementTarget(target)) return twin(record, true);
    if (isCopyTarget(target)) return record.other || record.element || twin(record, false);
    return twin(record, false);
  };

  // Page-side work may leave COPY_WRITE_BUFFER (subDataId) or the current
  // VAO's element binding (seqDraw) different from the game's; both are put
  // back only when a call uses that binding (useTarget).
  let copyWriteStale = false;
  const useTarget = (target) => {
    if (target === ELEMENT_ARRAY_BUFFER) fixElement();
    else if (target === COPY_WRITE_BUFFER && copyWriteStale) {
      gl.bindBuffer(COPY_WRITE_BUFFER, currentWebGlBuffer(COPY_WRITE_BUFFER));
      copyWriteStale = false;
    }
  };

  /**
   * Runs `write(t)` for every WebGL copy of `record`. A buffer with one copy
   * is written through `target` itself, which the game's binding already
   * holds it at (one call instead of three).
   */
  const writeCopies = (record, target, write) => {
    record.version++;
    if ((record.other === null) !== (record.element === null)) {
      write(target);
      return;
    }
    if (!record.other && !record.element) twin(record, isElementTarget(target));
    for (const buffer of [record.other, record.element]) {
      if (!buffer) continue;
      gl.bindBuffer(COPY_WRITE_BUFFER, buffer);
      write(COPY_WRITE_BUFFER);
    }
    gl.bindBuffer(COPY_WRITE_BUFFER, currentWebGlBuffer(COPY_WRITE_BUFFER));
    copyWriteStale = false;
  };

  // ---- vanilla's quad index pattern ----
  //
  // Vanilla draws quads through one shared index buffer holding 0,1,2, 2,3,0,
  // 4,5,6, 6,7,4, ... and picks each mesh's vertices with a base vertex, which
  // WebGL2 lacks: re-pointing every attribute per draw costs 5-8 WebGL calls.
  // With that pattern, base vertex b (a multiple of 4) is the same as starting
  // b/4 quads further into it, so such draws use this page-owned 32-bit copy of
  // the pattern at that offset and the attributes stay where they are.
  const seq = { buffer: null, quads: 0, vao: null };
  const ensureSeq = (quads) => {
    if (quads <= seq.quads) return;
    let size = Math.max(16384, seq.quads);
    while (size < quads) size *= 2;
    const indices = new Uint32Array(size * 6);
    for (let q = 0, i = 0; q < size; q++) {
      const v = q * 4;
      indices[i++] = v; indices[i++] = v + 1; indices[i++] = v + 2;
      indices[i++] = v + 2; indices[i++] = v + 3; indices[i++] = v;
    }
    if (!seq.buffer) {
      seq.buffer = gl.createBuffer();
      seq.vao = gl.createVertexArray();
    }
    gl.bindVertexArray(seq.vao);
    gl.bindBuffer(ELEMENT_ARRAY_BUFFER, seq.buffer);
    gl.bufferData(ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(currentVao === defaultVao ? null : currentVao);
    seq.quads = size;
  };
  /** Quads of `bytes` (from offset 0) holding the quad index pattern as `type`, else 0. */
  const seqQuads = (bytes, byteLength, type) => {
    const size = type === 0x1405 ? 4 : 2;
    const quads = Math.floor(byteLength / (6 * size));
    if (quads === 0 || bytes.byteOffset % size !== 0) return 0;
    const view = size === 4
      ? new Uint32Array(bytes.buffer, bytes.byteOffset, quads * 6)
      : new Uint16Array(bytes.buffer, bytes.byteOffset, quads * 6);
    for (let q = 0, i = 0; q < quads; q++, i += 6) {
      const v = q * 4;
      if (view[i] !== v || view[i + 1] !== v + 1 || view[i + 2] !== v + 2 || view[i + 3] !== v + 2
          || view[i + 4] !== v + 3 || view[i + 5] !== v) return 0;
    }
    return quads;
  };
  /** Records whether a write leaves `record` holding the quad pattern (other data fails on the first index). */
  const noteWrite = (record, offset, bytes, byteLength) => {
    if (offset !== 0) {
      record.seq = null;
      return;
    }
    let type = 0x1403;
    let quads = seqQuads(bytes, byteLength, type);
    if (!quads) {
      type = 0x1405;
      quads = seqQuads(bytes, byteLength, type);
    }
    record.seq = quads ? { type, quads } : null;
  };

  // ---- vertex arrays: attribute pointers recorded for base-vertex draws ----

  const defaultVao = { attribs: new Map(), base: 0 };
  let currentVao = defaultVao;

  /** The WebGL buffer at ARRAY_BUFFER (the game's binding; always its non-index copy). */
  const arrayBinding = () => get(boundOf(ARRAY_BUFFER))?.other ?? null;
  const applyBaseVertex = (base) => {
    const vao = currentVao;
    if (vao.base === base) return;
    const restore = arrayBinding();
    let bound = restore;
    for (const [index, a] of vao.attribs) {
      if (a.divisor) continue;
      if (a.buffer !== bound) {
        gl.bindBuffer(ARRAY_BUFFER, a.buffer);
        bound = a.buffer;
      }
      const offset = a.offset + base * a.stride;
      if (a.integer) gl.vertexAttribIPointer(index, a.size, a.type, a.stride, offset);
      else gl.vertexAttribPointer(index, a.size, a.type, a.normalized, a.stride, offset);
    }
    if (bound !== restore) gl.bindBuffer(ARRAY_BUFFER, restore);
    vao.base = base;
  };
  /** Puts the game's element buffer back in the current VAO after seqDraw. */
  const fixElement = () => {
    const vao = currentVao;
    if (!vao.seqOverride) return;
    vao.seqOverride = false;
    const record = get(vao.element || 0);
    gl.bindBuffer(ELEMENT_ARRAY_BUFFER, record ? twin(record, true) : null);
  };
  /**
   * An indexed triangle draw through the quad pattern, made without a base
   * vertex (see ensureSeq). False when the draw does not have that shape.
   */
  const seqDraw = (mode, count, type, offset, base, instances) => {
    if (mode !== 4 || base < 0 || (base & 3) !== 0 || count <= 0 || count % 6 !== 0) return false;
    const vao = currentVao;
    const record = get(vao.element || 0);
    const pattern = record ? record.seq : null;
    if (!pattern || pattern.type !== type) return false;
    const size = type === 0x1405 ? 4 : 2;
    if (offset % (6 * size) !== 0) return false;
    const first = offset / (6 * size);
    const quads = count / 6;
    if (first + quads > pattern.quads) return false;
    const start = first + (base >> 2);
    ensureSeq(start + quads);
    applyBaseVertex(0);
    if (!vao.seqOverride) {
      gl.bindBuffer(ELEMENT_ARRAY_BUFFER, seq.buffer);
      vao.seqOverride = true;
    }
    if (instances === 1) gl.drawElements(4, count, 0x1405, start * 24);
    else gl.drawElementsInstanced(4, count, 0x1405, start * 24, instances);
    return true;
  };
  // Vanilla draws each chunk layer as one multi-draw of every visible
  // section. With WEBGL_multi_draw and every section in the quad-pattern shape
  // (seqDraw), that stays one call instead of one drawElements per section.
  let multiCounts = new Int32Array(1024);
  let multiOffsets = new Int32Array(1024);
  const seqMultiDraw = (mode, type, drawCount) => {
    if (mode !== 4) return false;
    const vao = currentVao;
    const record = get(vao.element || 0);
    const pattern = record ? record.seq : null;
    if (!pattern || pattern.type !== type) return false;
    if (multiCounts.length < drawCount) {
      multiCounts = new Int32Array(drawCount * 2);
      multiOffsets = new Int32Array(drawCount * 2);
    }
    const size = type === 0x1405 ? 4 : 2;
    let used = 0;
    let end = 0;
    for (let i = 0; i < drawCount; i++) {
      const count = stageI32[i * 3];
      if (count <= 0) continue;
      const offset = stageI32[i * 3 + 1];
      const base = stageI32[i * 3 + 2];
      if (base < 0 || (base & 3) !== 0 || count % 6 !== 0 || offset % (6 * size) !== 0) return false;
      const first = offset / (6 * size);
      const quads = count / 6;
      if (first + quads > pattern.quads) return false;
      const start = first + (base >> 2);
      if (start + quads > end) end = start + quads;
      multiCounts[used] = count;
      multiOffsets[used] = start * 24;
      used++;
    }
    if (used === 0) return true;
    ensureSeq(end);
    applyBaseVertex(0);
    if (!vao.seqOverride) {
      gl.bindBuffer(ELEMENT_ARRAY_BUFFER, seq.buffer);
      vao.seqOverride = true;
    }
    multiDraw.multiDrawElementsWEBGL(4, multiCounts, 0, 0x1405, multiOffsets, 0, used);
    return true;
  };
  const strideOf = (size, type, stride) => {
    if (stride) return stride;
    // A switch, not a new object literal per call.
    switch (type) {
      case 0x1400: case 0x1401: return size;
      case 0x1402: case 0x1403: case 0x140B: return size * 2;
      default: return size * 4;
    }
  };
  /** clearBufferfv's values (WebGL reads 1 for DEPTH, 4 for COLOR from a longer array). */
  const clearValues = new Float32Array(4);

  // ---- textures ----

  const textureMeta = new Map(); // id -> { levels: [{w,h,ifmt}] , bufferTexture }
  let activeUnit = 0;
  const unitTextures = []; // texture id bound on each unit (any target)
  const boundTexture = () => unitTextures[activeUnit] || 0;
  const pixelStore = new Map();

  const BUFFER_FORMATS = {
    0x8232: [0x8D94, 0x1401, 1], 0x8231: [0x8D94, 0x1400, 1], // R8UI, R8I
    0x8234: [0x8D94, 0x1403, 2], 0x8233: [0x8D94, 0x1402, 2], // R16UI, R16I
    0x8236: [0x8D94, 0x1405, 4], 0x8235: [0x8D94, 0x1404, 4], // R32UI, R32I
    0x823C: [0x8228, 0x1405, 8], 0x823B: [0x8228, 0x1404, 8], // RG32UI, RG32I
    0x8D70: [0x8D99, 0x1405, 16], 0x8D82: [0x8D99, 0x1404, 16], // RGBA32UI, RGBA32I
    0x8D7C: [0x8D99, 0x1401, 4], 0x8D8E: [0x8D99, 0x1400, 4], // RGBA8UI, RGBA8I
    0x822E: [0x1903, 0x1406, 4], 0x8814: [0x1908, 0x1406, 16], // R32F, RGBA32F
  };

  const fillBufferTexture = (meta, internalFormat, bufferId) => {
    const record = get(bufferId);
    const format = BUFFER_FORMATS[internalFormat];
    if (!record || !format) {
      warnOnce(`texbuffer-${internalFormat}`, `texture buffer format 0x${internalFormat.toString(16)} is not emulated`);
      return;
    }
    if (meta.source === bufferId && meta.version === record.version && meta.format === internalFormat) return;
    meta.source = bufferId;
    meta.version = record.version;
    meta.format = internalFormat;
    const [glFormat, type, texelBytes] = format;
    const texels = Math.floor(record.size / texelBytes);
    const rows = Math.max(1, Math.ceil(texels / BUFFER_TEXTURE_WIDTH));
    const fullRows = Math.floor(texels / BUFFER_TEXTURE_WIDTH);
    const remainder = texels - fullRows * BUFFER_TEXTURE_WIDTH;
    const source = twin(record, false);
    const restoreUnpack = currentWebGlBuffer(PIXEL_UNPACK_BUFFER);
    const restoreRowLength = pixelStore.get(0x0CF2) || 0;
    gl.pixelStorei(0x0CF2, 0);
    gl.texImage2D(TEXTURE_2D, 0, internalFormat, BUFFER_TEXTURE_WIDTH, rows, 0, glFormat, type, null);
    gl.bindBuffer(PIXEL_UNPACK_BUFFER, source);
    if (fullRows) gl.texSubImage2D(TEXTURE_2D, 0, 0, 0, BUFFER_TEXTURE_WIDTH, fullRows, glFormat, type, 0);
    if (remainder) {
      gl.texSubImage2D(TEXTURE_2D, 0, 0, fullRows, remainder, 1, glFormat, type,
          fullRows * BUFFER_TEXTURE_WIDTH * texelBytes);
    }
    gl.bindBuffer(PIXEL_UNPACK_BUFFER, restoreUnpack);
    gl.pixelStorei(0x0CF2, restoreRowLength);
    gl.texParameteri(TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  };

  // ---- shaders: GLSL 3.30 core -> GLSL ES 3.00 ----

  const ES_HEADER = [
    "#version 300 es",
    "precision highp float;",
    "precision highp int;",
    "precision highp sampler2D;",
    "precision highp isampler2D;",
    "precision highp usampler2D;",
    "precision highp sampler3D;",
    "precision highp samplerCube;",
    "precision highp sampler2DArray;",
    "precision highp sampler2DShadow;",
    "",
  ].join("\n");

  /**
   * Desktop GLSL converts int to float implicitly; GLSL ES never does. These
   * are the spots in vanilla's shaders (and the includes they pull in) that
   * rely on it. Each rewrite stays valid if the operand is already a float,
   * so a resource pack shader that differs keeps working.
   */
  const ES_FIXES = [
    [/\(uv \/ 256\.0\)/g, "(vec2(uv) / 256.0)"],
    [/1\.0f? \/ TextureSize\b/g, "1.0 / vec2(TextureSize)"],
    [/\btextureLod\(\s*(\w+)\s*,\s*([^,();]+?)\s*,\s*(\w+)\s*\)/g, "textureLod($1, $2, float($3))"],
    [/linear_fog_value\(vertexDistance, 0, /g, "linear_fog_value(vertexDistance, 0.0, "],
    [/\(gl_VertexID >> 3\) \/ 1000\.0/g, "float(gl_VertexID >> 3) / 1000.0"],
    [/floor\(texCoord\.(\w) \* 16\) \/ 15\b/g, "floor(texCoord.$1 * 16.0) / 15.0"],
    [/\+ \(ChunkPosition - CameraBlockPos\)/g, "+ vec3(ChunkPosition - CameraBlockPos)"],
  ];

  const convertGlsl = (source) => {
    let text = String(source).replace(/^[ \t]*#version[^\n]*\n?/m, "");
    for (const [pattern, replacement] of ES_FIXES) text = text.replace(pattern, replacement);
    const bufferSamplers = [];
    text = text.replace(/uniform\s+([iu]?)samplerBuffer\s+(\w+)\s*;/g, (match, prefix, name) => {
      bufferSamplers.push(name);
      return `uniform highp ${prefix}sampler2D ${name};`;
    });
    let helpers = "";
    if (bufferSamplers.length) {
      for (const name of bufferSamplers) {
        text = text.replace(new RegExp(`texelFetch\\s*\\(\\s*${name}\\s*,`, "g"), `mcweb_bufferFetch(${name},`);
      }
      const row = BUFFER_TEXTURE_WIDTH;
      helpers = [
        `ivec4 mcweb_bufferFetch(highp isampler2D s, int i) { return texelFetch(s, ivec2(i % ${row}, i / ${row}), 0); }`,
        `uvec4 mcweb_bufferFetch(highp usampler2D s, int i) { return texelFetch(s, ivec2(i % ${row}, i / ${row}), 0); }`,
        `vec4 mcweb_bufferFetch(highp sampler2D s, int i) { return texelFetch(s, ivec2(i % ${row}, i / ${row}), 0); }`,
        "",
      ].join("\n");
    }
    return ES_HEADER + helpers + text;
  };

  // ---- framebuffers ----

  let drawFramebuffer = 0;
  let readFramebuffer = 0;

  // ---- the API called from GL33C ----

  const bitsF32 = new Float32Array(1);
  const bitsI32 = new Int32Array(bitsF32.buffer);

  const api = {
    get active() { return gl !== null; },
    convertGlsl: (source) => convertGlsl(source),
    /** ?mcweb_glsl_capture keeps every shader's desktop source for offline checks. */
    _captureSources: new URLSearchParams(globalThis.location?.search || "").has("mcweb_glsl_capture") ? [] : null,

    /** Decodes a float passed from a raw import as its i32 bit pattern. */
    _f32(bits) {
      bitsI32[0] = bits;
      return bitsF32[0];
    },

    init(target) {
      canvas = target;
      gl = canvas.getContext("webgl2", {
        alpha: false, depth: false, stencil: false, antialias: false,
        premultipliedAlpha: false, preserveDrawingBuffer: false,
        powerPreference: "high-performance", desynchronized: false,
      });
      if (!gl) throw new Error("WebGL2 is unavailable in this browser");
      anisotropic = gl.getExtension("EXT_texture_filter_anisotropic");
      multiDraw = gl.getExtension("WEBGL_multi_draw");
      gl.getExtension("EXT_color_buffer_float");
      gl.getExtension("EXT_color_buffer_half_float");
      gl.getExtension("EXT_texture_norm16");
      gl.getExtension("OES_texture_float_linear");
      trackGlState();
      canvas.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        console.error("[MC-GL] WebGL context lost");
        report("WebGL context lost (the device ran out of graphics memory or the GPU reset)");
      });
      return gl;
    },

    rendererInfo() {
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      };
    },

    hasAnisotropy() { return anisotropic ? 1 : 0; },
    maxAnisotropy() { return anisotropic ? gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1; },

    // Bulk ints from Java (WebGl.putInts): 32 per call, into the array the
    // last *Begin call chose. Wasm-to-JS calls with int arguments are far
    // cheaper per byte than one JS-to-Wasm read per element.
    stageBegin(wordCount, byteLength) {
      ensureStage(wordCount * 4);
      bulk = stageI32;
      stageLength = byteLength;
    },
    put32(at, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31) {
      const o = bulk;
      o[at + 0] = a0;
      o[at + 1] = a1;
      o[at + 2] = a2;
      o[at + 3] = a3;
      o[at + 4] = a4;
      o[at + 5] = a5;
      o[at + 6] = a6;
      o[at + 7] = a7;
      o[at + 8] = a8;
      o[at + 9] = a9;
      o[at + 10] = a10;
      o[at + 11] = a11;
      o[at + 12] = a12;
      o[at + 13] = a13;
      o[at + 14] = a14;
      o[at + 15] = a15;
      o[at + 16] = a16;
      o[at + 17] = a17;
      o[at + 18] = a18;
      o[at + 19] = a19;
      o[at + 20] = a20;
      o[at + 21] = a21;
      o[at + 22] = a22;
      o[at + 23] = a23;
      o[at + 24] = a24;
      o[at + 25] = a25;
      o[at + 26] = a26;
      o[at + 27] = a27;
      o[at + 28] = a28;
      o[at + 29] = a29;
      o[at + 30] = a30;
      o[at + 31] = a31;
    },

    // Staging. `read` is Web Image's exact int[] reader.
    stage(words, wordCount, byteLength, read) {
      ensureStage(wordCount * 4);
      for (let i = 0; i < wordCount; i++) stageI32[i] = read(words, i);
      stageLength = byteLength;
    },
    /** Eight bytes per crossing: Java packs them into a double's bits (WebGl.stage). */
    stageF64(words, count, byteLength, read) {
      ensureStage(count * 8);
      const out = stageF64;
      for (let i = 0; i < count; i++) out[i] = read(words, i);
      stageLength = byteLength;
    },
    /** Startup self-test of stageF64 (WebGl.selectStagePath): keep the reference... */
    stageKeep() { stageRef = stageU8.slice(0, stageLength); },
    /** ...and compare a later stage with it byte for byte. */
    stageMatches() {
      const ref = stageRef;
      if (!ref || ref.length !== stageLength) return 0;
      for (let i = 0; i < ref.length; i++) if (stageU8[i] !== ref[i]) return 0;
      return 1;
    },
    /** Copies the last readback into a Java int[] through Web Image's writer. */
    unstage(words, wordCount, write) {
      for (let i = 0; i < wordCount; i++) write(words, i, stageI32[i]);
    },

    getError() {
      if (GL_DEBUG || drawChecks <= 4000) return gl.getError();
      const error = deferredError;
      deferredError = 0;
      return error;
    },

    getString(name) {
      switch (name) {
        case 0x1F00: return api.rendererInfo().vendor || "WebGL";
        case 0x1F01: return api.rendererInfo().renderer || "WebGL2";
        case 0x1F02: return "3.3.0 (WebGL 2.0 via MC-Web)";
        case 0x8B8C: return "3.30 (GLSL ES 3.00 via MC-Web)";
        default: return "";
      }
    },

    getInteger(pname) {
      switch (pname) {
        case 0x821B: return 3; // GL_MAJOR_VERSION
        case 0x821C: return 3; // GL_MINOR_VERSION
        case 0x821E: return 0; // GL_CONTEXT_FLAGS
        case 0x9126: return 1; // GL_CONTEXT_PROFILE_MASK: core
        case 0x821D: return 0; // GL_NUM_EXTENSIONS
        case 0x8CDF: case 0x8824: return gl.getParameter(gl.MAX_DRAW_BUFFERS);
        case 0x84E8: return gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
        // GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT. Some drivers (the Chromebook's
        // Radeon R3 behind ANGLE/GLES) report 4. Minecraft then packs per-draw
        // uniform slices back to back at their exact std140 size, while the same
        // driver reports each block's UNIFORM_BLOCK_DATA_SIZE padded larger, and
        // WebGL rejects every draw whose bound range is smaller than the block
        // (INVALID_OPERATION): blocks, GUI and sky vanished, text survived. 256
        // is what desktop drivers report and leaves each slice room to spare.
        case 0x8A34: return Math.max(256, gl.getParameter(0x8A34));
        default: break;
      }
      let value;
      try {
        value = gl.getParameter(pname);
      } catch (error) {
        warnOnce(`getInteger-${pname}`, `glGetInteger(0x${pname.toString(16)}) is not available in WebGL2`);
        gl.getError();
        return 0;
      }
      if (value === null || value === undefined) {
        if (gl.getError() !== 0) warnOnce(`getInteger-${pname}`, `glGetInteger(0x${pname.toString(16)}) is not available in WebGL2`);
        return 0;
      }
      if (typeof value === "boolean") return value ? 1 : 0;
      if (typeof value === "number") return value | 0;
      if (typeof value === "object" && "__mcId" in value) return value.__mcId;
      if (ArrayBuffer.isView(value)) return value[0] | 0;
      return 0;
    },

    getFloat(pname) {
      if (pname === 0x84FF) return api.maxAnisotropy();
      const value = gl.getParameter(pname);
      return typeof value === "number" ? value : 0;
    },

    // State.
    enable(cap) {
      if (WEBGL_CAPS.has(cap)) gl.enable(cap);
      else if (!IMPLICIT_CAPS.has(cap)) warnOnce(`cap-${cap}`, `${CAP_NAMES[cap] || `capability 0x${cap.toString(16)}`} is not available in WebGL2`);
    },
    disable(cap) { if (WEBGL_CAPS.has(cap)) gl.disable(cap); },
    blendFuncSeparate(a, b, c, d) { lastCall = "blendFuncSeparate"; gl.blendFuncSeparate(a, b, c, d); },
    blendEquationSeparate(a, b) { gl.blendEquationSeparate(a, b); },
    depthFunc(f) { lastCall = "depthFunc"; gl.depthFunc(f); },
    depthMask(m) { gl.depthMask(m !== 0); },
    colorMaski(index, r, g, b, a) {
      if (index === 0) gl.colorMask(r !== 0, g !== 0, b !== 0, a !== 0);
      else warnOnce("colormaski", "per-attachment colour masks beyond attachment 0 are not available in WebGL2");
    },
    polygonOffset(factor, units) { gl.polygonOffset(factor, units); },
    polygonMode() { warnOnce("polygon-mode", "wireframe (glPolygonMode) is not available in WebGL2"); },
    logicOp() { warnOnce("logic-op", "colour logic ops are not available in WebGL2"); },
    scissor(x, y, w, h) { lastCall = "scissor"; gl.scissor(x, y, w, h); },
    viewport(x, y, w, h) { lastCall = "viewport"; gl.viewport(x, y, w, h); },
    clearColor(r, g, b, a) { gl.clearColor(r, g, b, a); },
    clearDepth(d) { gl.clearDepth(d); },
    clear(mask) { lastCall = "clear"; gl.clear(mask); },
    clearBufferfv(buffer, drawBuffer, a, b, c, d) {
      // One reused array (WebGL copies the values during the call).
      const v = clearValues;
      v[0] = a;
      v[1] = b;
      v[2] = c;
      v[3] = d;
      gl.clearBufferfv(buffer, drawBuffer, v);
    },
    pixelStorei(pname, value) {
      pixelStore.set(pname, value);
      gl.pixelStorei(pname, value);
    },
    finish() { gl.finish(); },

    // Buffers.
    genBuffer() {
      const record = newBufferRecord();
      const id = put(record);
      return id;
    },
    deleteBuffer(id) {
      const record = release(id);
      if (!record) return;
      if (record.other) gl.deleteBuffer(record.other);
      if (record.element) gl.deleteBuffer(record.element);
      for (const [target, name] of guestBuffer) if (name === id) guestBuffer.set(target, 0);
    },
    bindBuffer(target, id) {
      if (isElementTarget(target)) {
        currentVao.element = id;
        currentVao.seqOverride = false;
      } else if (target === COPY_WRITE_BUFFER) {
        copyWriteStale = false;
      }
      guestBuffer.set(target, id);
      gl.bindBuffer(target, id ? currentWebGlBuffer(target) : null);
    },
    bindBufferRange(target, index, id, offset, size) { lastCall = "bindBufferRange";
      guestBuffer.set(target, id);
      const record = get(id);
      // Uniform ranges get headroom (see GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT
      // above): WebGL requires the bound range to cover the driver's padded
      // block size, and the shader never reads past its own block.
      const room = record ? Math.max(record.alloc, record.size) - offset : 0;
      if (target === 0x8A11 && room > size) {
        size = Math.min(room, Math.ceil(size / 16) * 16 + BUFFER_PAD);
      }
      gl.bindBufferRange(target, index, record ? twin(record, false) : null, offset, size);
    },
    bufferDataSize(target, size, usage) { lastCall = "bufferDataSize";
      useTarget(target);
      const record = get(boundOf(target));
      if (!record) return;
      record.size = size;
      record.alloc = size + BUFFER_PAD;
      record.usage = usage;
      record.seq = null;
      prepareIndexFeed(record);
      writeCopies(record, target, (t) => gl.bufferData(t, record.alloc, usage));
    },
    bufferDataStaged(target, usage) { lastCall = "bufferDataStaged";
      useTarget(target);
      const record = get(boundOf(target));
      if (!record) return;
      record.size = stageLength;
      record.alloc = stageLength + BUFFER_PAD;
      record.usage = usage;
      prepareIndexFeed(record);
      const bytes = new Uint8Array(stageBytes, 0, stageLength);
      noteWrite(record, 0, bytes, stageLength);
      writeCopies(record, target, (t) => {
        gl.bufferData(t, record.alloc, usage);
        gl.bufferSubData(t, 0, bytes);
      });
    },
    bufferSubDataStaged(target, offset) {
      useTarget(target);
      const record = get(boundOf(target));
      if (!record) return;
      const bytes = new Uint8Array(stageBytes, 0, stageLength);
      noteWrite(record, offset, bytes, stageLength);
      writeCopies(record, target, (t) => gl.bufferSubData(t, offset, bytes));
    },
    /** Writes the stage into buffer `id` at `offset` without the game's bindings (GL33C's deferred uploads). */
    subDataId(id, offset) {
      const record = get(id);
      if (!record || (!record.other && !record.element)) return;
      const bytes = new Uint8Array(stageBytes, 0, stageLength);
      noteWrite(record, offset, bytes, stageLength);
      record.version++;
      // Two ifs, not a loop over a new array (this runs for every deferred upload, every frame).
      if (record.other) {
        gl.bindBuffer(COPY_WRITE_BUFFER, record.other);
        gl.bufferSubData(COPY_WRITE_BUFFER, offset, bytes);
      }
      if (record.element) {
        gl.bindBuffer(COPY_WRITE_BUFFER, record.element);
        gl.bufferSubData(COPY_WRITE_BUFFER, offset, bytes);
      }
      copyWriteStale = true;
    },
    /** Reads [offset, offset+length) of the buffer bound at target into the stage. */
    readBuffer(target, offset, length) {
      const record = get(boundOf(target));
      ensureStage(length + 4);
      stageLength = length;
      if (!record) return;
      const source = record.other || record.element;
      if (!source) return;
      gl.bindBuffer(COPY_READ_BUFFER, source);
      gl.getBufferSubData(COPY_READ_BUFFER, offset, new Uint8Array(stageBytes, 0, length));
      gl.bindBuffer(COPY_READ_BUFFER, currentWebGlBuffer(COPY_READ_BUFFER));
    },
    copyBufferSubData(readTarget, writeTarget, readOffset, writeOffset, size) {
      const source = get(boundOf(readTarget));
      const dest = get(boundOf(writeTarget));
      if (!source || !dest) return;
      dest.version++;
      dest.seq = null;
      for (const element of [false, true]) {
        const target = element ? dest.element : dest.other;
        if (!target) continue;
        const from = element ? source.element : source.other;
        if (from) {
          gl.bindBuffer(COPY_READ_BUFFER, from);
          gl.bindBuffer(COPY_WRITE_BUFFER, target);
          gl.copyBufferSubData(COPY_READ_BUFFER, COPY_WRITE_BUFFER, readOffset, writeOffset, size);
        } else {
          // WebGL2 cannot copy between index and non-index buffers: give the
          // source a twin of this type once (see indexFeeds), then copy on the GPU.
          if (element) indexFeeds.add(feedKey(source));
          const made = twin(source, element);
          gl.bindBuffer(COPY_READ_BUFFER, made);
          gl.bindBuffer(COPY_WRITE_BUFFER, target);
          gl.copyBufferSubData(COPY_READ_BUFFER, COPY_WRITE_BUFFER, readOffset, writeOffset, size);
        }
      }
      gl.bindBuffer(COPY_READ_BUFFER, currentWebGlBuffer(COPY_READ_BUFFER));
      gl.bindBuffer(COPY_WRITE_BUFFER, currentWebGlBuffer(COPY_WRITE_BUFFER));
      copyWriteStale = false;
    },

    // Vertex arrays.
    genVertexArray() {
      const vao = gl.createVertexArray();
      vao.attribs = new Map();
      vao.base = 0;
      vao.element = 0;
      return put(vao);
    },
    deleteVertexArray(id) {
      const vao = release(id);
      if (!vao) return;
      if (currentVao === vao) currentVao = defaultVao;
      gl.deleteVertexArray(vao);
    },
    bindVertexArray(id) { lastCall = "bindVertexArray";
      const vao = get(id);
      currentVao = vao || defaultVao;
      gl.bindVertexArray(vao);
      // The element binding is VAO state; mirror it for the dual-buffer lookup.
      guestBuffer.set(ELEMENT_ARRAY_BUFFER, currentVao.element || 0);
    },
    enableVertexAttribArray(index) { lastCall = "enableVertexAttribArray"; gl.enableVertexAttribArray(index); },
    vertexAttribPointer(index, size, type, normalized, stride, offset) { lastCall = "vertexAttribPointer";
      const fullStride = strideOf(size, type, stride);
      currentVao.attribs.set(index, {
        size, type, normalized: normalized !== 0, stride: fullStride, offset,
        integer: false, divisor: currentVao.attribs.get(index)?.divisor || 0,
        buffer: arrayBinding(),
      });
      currentVao.base = 0;
      gl.vertexAttribPointer(index, size, type, normalized !== 0, stride, offset);
    },
    vertexAttribIPointer(index, size, type, stride, offset) { lastCall = "vertexAttribIPointer";
      const fullStride = strideOf(size, type, stride);
      currentVao.attribs.set(index, {
        size, type, normalized: false, stride: fullStride, offset,
        integer: true, divisor: currentVao.attribs.get(index)?.divisor || 0,
        buffer: arrayBinding(),
      });
      currentVao.base = 0;
      gl.vertexAttribIPointer(index, size, type, stride, offset);
    },
    vertexAttribDivisor(index, divisor) {
      const attrib = currentVao.attribs.get(index);
      if (attrib) attrib.divisor = divisor;
      gl.vertexAttribDivisor(index, divisor);
    },

    // Draws.
    drawArrays(mode, first, count) { applyBaseVertex(0); gl.drawArrays(mode, first, count); checkError("drawArrays"); },
    drawArraysInstanced(mode, first, count, instances) {
      applyBaseVertex(0);
      gl.drawArraysInstanced(mode, first, count, instances);
    },
    drawElements(mode, count, type, offset) {
      if (!seqDraw(mode, count, type, offset, 0, 1)) {
        fixElement();
        applyBaseVertex(0);
        gl.drawElements(mode, count, type, offset);
      }
      checkError("drawElements", { count, type, offset, base: 0 });
    },
    drawElementsInstancedBaseVertex(mode, count, type, offset, instances, baseVertex) {
      if (!seqDraw(mode, count, type, offset, baseVertex, instances)) {
        fixElement();
        applyBaseVertex(baseVertex);
        if (instances === 1) gl.drawElements(mode, count, type, offset);
        else gl.drawElementsInstanced(mode, count, type, offset, instances);
      }
      checkError("drawElementsBaseVertex", { count, type, offset, base: baseVertex });
    },
    /** Staged int triples (count, byteOffset, baseVertex), one per draw. */
    multiDrawElementsBaseVertex(mode, type, drawCount) {
      if (multiDraw && drawCount > 1 && seqMultiDraw(mode, type, drawCount)) {
        checkError("multiDrawElementsBaseVertex");
        return;
      }
      for (let i = 0; i < drawCount; i++) {
        const count = stageI32[i * 3];
        if (count <= 0) continue;
        const offset = stageI32[i * 3 + 1];
        const base = stageI32[i * 3 + 2];
        if (seqDraw(mode, count, type, offset, base, 1)) continue;
        fixElement();
        applyBaseVertex(base);
        gl.drawElements(mode, count, type, offset);
      }
      checkError("multiDrawElementsBaseVertex");
    },
    /** Staged int pairs (first, count), one per draw. */
    multiDrawArrays(mode, drawCount) {
      applyBaseVertex(0);
      for (let i = 0; i < drawCount; i++) {
        const count = stageI32[i * 2 + 1];
        if (count > 0) gl.drawArrays(mode, stageI32[i * 2], count);
      }
    },

    // Textures.
    genTexture() {
      const id = put(gl.createTexture());
      textureMeta.set(id, { levels: [], source: 0, version: -1, format: 0 });
      return id;
    },
    deleteTexture(id) {
      const texture = release(id);
      textureMeta.delete(id);
      if (texture) gl.deleteTexture(texture);
    },
    activeTexture(unit) {
      activeUnit = unit - 0x84C0;
      gl.activeTexture(unit);
    },
    bindTexture(target, id) { lastCall = "bindTexture";
      // Buffer textures are emulated as 2D textures on the same unit.
      gl.bindTexture(target === TEXTURE_BUFFER ? TEXTURE_2D : target, get(id));
      unitTextures[activeUnit] = id;
    },
    texBuffer(target, internalFormat, bufferId) {
      const meta = textureMeta.get(boundTexture());
      if (meta) fillBufferTexture(meta, internalFormat, bufferId);
    },
    texParameteri(target, pname, value) { lastCall = "texParameteri";
      if (pname === 0x8E42 || pname === 0x8E43 || pname === 0x8E44 || pname === 0x8E45) {
        warnOnce("swizzle", "texture swizzles are not available in WebGL2");
        return;
      }
      if (pname === 0x8501) { // GL_TEXTURE_LOD_BIAS
        warnOnce("lod-bias", "texture LOD bias is not available in WebGL2");
        return;
      }
      gl.texParameteri(target === TEXTURE_BUFFER ? TEXTURE_2D : target, pname, value);
    },
    texImage2D(target, level, internalFormat, width, height, border, format, type, staged) { lastCall = "texImage2D";
      if (target === PROXY_TEXTURE_2D) {
        // WebGL has no proxy textures. Vanilla only uses one to probe the
        // largest texture it may allocate; answer from MAX_TEXTURE_SIZE.
        const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        proxyLevel = width <= max && height <= max ? { w: width, h: height, ifmt: internalFormat } : null;
        return;
      }
      const meta = textureMeta.get(boundTexture());
      if (meta) meta.levels[level] = { w: width, h: height, ifmt: internalFormat };
      const fixed = fixTextureFormat(internalFormat, format, type);
      gl.texImage2D(target, level, fixed.internalFormat, width, height, 0, fixed.format, fixed.type,
          staged ? stagedView(fixed.type) : null);
    },
    texSubImage2DStaged(target, level, x, y, width, height, format, type) { lastCall = "texSubImage2DStaged";
      gl.texSubImage2D(target, level, x, y, width, height, format, type, stagedView(type));
    },
    texSubImage2DOffset(target, level, x, y, width, height, format, type, offset) { lastCall = "texSubImage2DOffset";
      gl.texSubImage2D(target, level, x, y, width, height, format, type, offset);
    },
    getTexLevelParameteri(target, level, pname) {
      const level0 = target === PROXY_TEXTURE_2D ? proxyLevel : textureMeta.get(boundTexture())?.levels[level];
      if (!level0) return 0;
      if (pname === TEXTURE_WIDTH) return level0.w;
      if (pname === TEXTURE_HEIGHT) return level0.h;
      if (pname === TEXTURE_INTERNAL_FORMAT) return level0.ifmt;
      return 0;
    },
    readPixelsOffset(x, y, width, height, format, type, offset) {
      gl.readPixels(x, y, width, height, format, type, offset);
    },
    readPixelsStaged(x, y, width, height, format, type, length) {
      ensureStage(length + 4);
      stageLength = length;
      gl.readPixels(x, y, width, height, format, type, stagedView(type, length));
    },

    // Samplers.
    genSampler() { return put(gl.createSampler()); },
    deleteSampler(id) { const s = release(id); if (s) gl.deleteSampler(s); },
    bindSampler(unit, id) { gl.bindSampler(unit, get(id)); },
    samplerParameteri(id, pname, value) {
      if (pname === 0x8501) return;
      gl.samplerParameteri(get(id), pname, value);
    },
    samplerParameterf(id, pname, value) {
      if (pname === 0x84FE) {
        if (anisotropic) gl.samplerParameterf(get(id), anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, value);
        return;
      }
      if (pname === 0x8501) return;
      gl.samplerParameterf(get(id), pname, value);
    },

    // Framebuffers.
    genFramebuffer() { return put(gl.createFramebuffer()); },
    deleteFramebuffer(id) {
      const fb = release(id);
      if (fb) gl.deleteFramebuffer(fb);
      if (drawFramebuffer === id) drawFramebuffer = 0;
      if (readFramebuffer === id) readFramebuffer = 0;
    },
    bindFramebuffer(target, id) { lastCall = "bindFramebuffer";
      if (target === FRAMEBUFFER || target === DRAW_FRAMEBUFFER) drawFramebuffer = id;
      if (target === FRAMEBUFFER || target === READ_FRAMEBUFFER) readFramebuffer = id;
      gl.bindFramebuffer(target, get(id));
    },
    framebufferTexture2D(target, attachment, textarget, texture, level) { lastCall = "framebufferTexture2D";
      gl.framebufferTexture2D(target, attachment, textarget, get(texture), level);
    },
    blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter) { lastCall = "blitFramebuffer"; checkError("before blitFramebuffer");
      gl.blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter);
      if (drawChecks < 4000) {
        const error = gl.getError();
        if (error !== 0) {
          const format = (target) => {
            try {
              const attachment = mask & 0x100 ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0;
              const fb = gl.getParameter(target === gl.READ_FRAMEBUFFER ? gl.READ_FRAMEBUFFER_BINDING : gl.DRAW_FRAMEBUFFER_BINDING);
              if (!fb) return "default";
              return String(gl.getFramebufferAttachmentParameter(target, attachment, gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE));
            } catch { return "?"; }
          };
          warnOnce(`blit-${error}-${mask}-${filter}`, `GL ${GL_ERRORS[error] || error} in blitFramebuffer mask=0x${mask.toString(16)} filter=0x${filter.toString(16)}`
            + ` src=${sx1 - sx0}x${sy1 - sy0} dst=${dx1 - dx0}x${dy1 - dy0} read=${readFramebuffer} (${format(gl.READ_FRAMEBUFFER)}) draw=${drawFramebuffer} (${format(gl.DRAW_FRAMEBUFFER)})`);
        }
      }
    },
    drawBuffer(buffer) {
      if (drawFramebuffer === 0) gl.drawBuffers([buffer === NONE ? NONE : BACK]);
      else gl.drawBuffers([buffer]);
    },
    drawBuffers(count, a, b, c, d, e, f, g, h) { lastCall = "drawBuffers";
      const list = [a, b, c, d, e, f, g, h].slice(0, count);
      if (drawFramebuffer === 0) gl.drawBuffers(list.map((x) => (x === NONE ? NONE : BACK)).slice(0, 1));
      else gl.drawBuffers(list);
    },

    // Shaders and programs.
    createShader(type) { const s = gl.createShader(type); s.type = type; return put(s); },
    deleteShader(id) { const s = release(id); if (s) gl.deleteShader(s); },
    shaderSource(id, source) {
      const shader = get(id);
      if (api._captureSources) api._captureSources.push({ type: shader.type, source: String(source) });
      shader.converted = convertGlsl(source);
      gl.shaderSource(shader, shader.converted);
    },
    compileShader(id) {
      const shader = get(id);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(`[MC-GL] shader compile failed:\n${gl.getShaderInfoLog(shader)}\n--- converted source ---\n${
          String(shader.converted).split("\n").map((l, i) => `${String(i + 1).padStart(4)} ${l}`).join("\n")}`);
      }
    },
    getShaderi(id, pname) {
      const shader = get(id);
      if (pname === INFO_LOG_LENGTH) return (gl.getShaderInfoLog(shader) || "").length + 1;
      const value = gl.getShaderParameter(shader, pname);
      return typeof value === "boolean" ? (value ? 1 : 0) : (value | 0);
    },
    getShaderInfoLog(id) { return gl.getShaderInfoLog(get(id)) || ""; },
    createProgram() { return put(gl.createProgram()); },
    deleteProgram(id) { const p = release(id); if (p) gl.deleteProgram(p); },
    attachShader(program, shader) { gl.attachShader(get(program), get(shader)); },
    bindAttribLocation(program, index, name) { gl.bindAttribLocation(get(program), index, name); },
    linkProgram(id) {
      const program = get(id);
      program.__locations = null; // a relink makes new locations
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        report(`program link failed: ${gl.getProgramInfoLog(program)}`);
        console.error(`[MC-GL] program link failed: ${gl.getProgramInfoLog(program)}`);
      }
    },
    getProgrami(id, pname) {
      const program = get(id);
      if (pname === INFO_LOG_LENGTH) return (gl.getProgramInfoLog(program) || "").length + 1;
      const value = gl.getProgramParameter(program, pname);
      return typeof value === "boolean" ? (value ? 1 : 0) : (value | 0);
    },
    getProgramInfoLog(id) { return gl.getProgramInfoLog(get(id)) || ""; },
    useProgram(id) { lastCall = "useProgram"; gl.useProgram(get(id)); },
    getUniformLocation(program, name) {
      const p = get(program);
      const known = p.__locations || (p.__locations = new Map());
      if (known.has(name)) return known.get(name);
      const location = gl.getUniformLocation(p, name);
      const id = location ? put(location) : -1;
      known.set(name, id);
      return id;
    },
    uniform1i(location, value) { if (location > 0) gl.uniform1i(get(location), value); },
    getUniformBlockIndex(program, name) {
      const index = gl.getUniformBlockIndex(get(program), name);
      return index === gl.INVALID_INDEX ? -1 : index;
    },
    uniformBlockBinding(program, index, binding) { lastCall = "uniformBlockBinding"; gl.uniformBlockBinding(get(program), index, binding); },
    getActiveUniformBlockName(program, index) { return gl.getActiveUniformBlockName(get(program), index) || ""; },

    // Fences: see the header for why waits report "already signaled".
    fenceSync() { return put(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); },
    deleteSync(id) { const s = release(id); if (s) gl.deleteSync(s); },
    clientWaitSync() { return ALREADY_SIGNALED; },
  };

  // ---- fast terrain (BrowserFastTerrain.java; docs/PORT_STATUS.md round 7) ----
  //
  // Java sends a stream of int messages once per frame:
  //   1 section: [1, sx, sy, sz, n, ints, shade x6 (Direction order), unshaded, records (ints)]
  //      record: [cell | faceMask << 12 | detail << 18, model, light faces 0-3,
  //               light faces 4-5, tint] and, when detail, [own light | fullCollision << 8,
  //               offset (x | y << 10 | z << 20, each 10 signed bits in 1/1024 block)]
  //      cell = y << 8 | z << 4 | x; light byte = sky << 4 | block
  //   2 model:   [2, index, faceMask, quadCount, count per list x7, quadCount x quad]
  //      lists:  the six cull faces in Direction order, then the unculled quads
  //      quad:   [flags, then per vertex x, y, z (1/1024 block), u, v (float bits)]
  //      flags:  tinted << 12 | shade << 13 | cutout << 14 | emission << 16
  //              | direction << 20 | light mode << 24 (unculled: 0 own cell,
  //              1 the neighbour it faces, 2 that neighbour if fullCollision)
  //   3 clear:   [3, sx, sy, sz]
  //   4 reset:   [4] (resources changed)
  //   7 frame:   draw parameters and the visible fast-terrain sections (see draw)
  // Sections are meshed on a Worker into 20-byte vertices:
  //   u16 x, y, z (section-local, 1/1024 block, + 16 blocks), u16 light | cutout << 8,
  //   f32 u, f32 v, u8 r, g, b, a
  // Build 24, the translucent layer (BrowserFastWater.java):
  //   5 tsection: [5, sx, sy, sz, quads, ints, origin x, y, z (float bits), ints of quads]
  //      quad:   [0, then per vertex x, y, z (float bits), ARGB, u, v (float bits), light]
  //              or [1]: the previous full quad's back face (its vertices 0, 3, 2, 1)
  //      0 quads drops the section's translucent mesh
  //   6 resort:  [6, sx, sy, sz, origin x, y, z (float bits)]
  //   8 tdraw:   the frame header (as 7) and per section [sx, sy, sz, ChunkVisibility bits],
  //              far to near, drawn at once (Java interleaves them with vanilla's sections)
  // Translucent sections keep vanilla's 28-byte BLOCK vertex (f32 x, y, z, u8 r, g, b, a,
  // f32 u, v, i16 block light, sky light) bit for bit, and their quads are sorted exactly as
  // MeshData.sortQuads / VertexSorting.byDistance do (see ftTSort).

  /** Adds a model message to the table (runs on the Worker and on the page). */
  function ftAddModel(models, m) {
    const lists = [];
    let p = 11;
    for (let f = 0; f < 7; f++) {
      const n = m[4 + f] * 21;
      lists.push(m.slice(p, p + n));
      p += n;
    }
    models[m[1]] = lists;
  }

  /** Builds one section's vertices; returns { buf, quads }. Must not use outer scope. */
  function ftMesh(models, m) {
    const records = m[4];
    let quads = 0;
    for (let r = 0, o = 13; r < records; r++) {
      const head = m[o];
      const lists = models[m[o + 1]];
      o += (head >>> 18) & 1 ? 7 : 5;
      if (!lists) continue;
      const mask = (head >>> 12) & 63;
      for (let f = 0; f < 6; f++) if (mask & (1 << f)) quads += lists[f].length / 21;
      quads += lists[6].length / 21;
    }
    const buf = new ArrayBuffer(quads * 80);
    const u8 = new Uint8Array(buf);
    const u16 = new Uint16Array(buf);
    const f32 = new Float32Array(buf);
    const bits = new Int32Array(1);
    const asFloat = new Float32Array(bits.buffer);
    let v = 0;
    for (let r = 0, o = 13; r < records; r++) {
      const head = m[o];
      const lists = models[m[o + 1]];
      const low = m[o + 2], high = m[o + 3], tint = m[o + 4];
      const detail = (head >>> 18) & 1;
      const extra = detail ? m[o + 5] : 0;
      const offset = detail ? m[o + 6] : 0;
      o += detail ? 7 : 5;
      if (!lists) continue;
      const cell = head & 4095;
      const mask = (head >>> 12) & 63;
      // Section-local origin of the block in 1/1024 block, plus its offset, biased 16 blocks.
      const bx = ((cell & 15) << 10) + ((offset << 22) >> 22) + 16384;
      const by = ((cell >>> 8) << 10) + ((offset << 12) >> 22) + 16384;
      const bz = (((cell >>> 4) & 15) << 10) + ((offset << 2) >> 22) + 16384;
      const own = extra & 255;
      const full = (extra >>> 8) & 1;
      const tr = (tint >>> 16) & 255, tg = (tint >>> 8) & 255, tb = tint & 255, ta = (tint >>> 24) & 255;
      for (let f = 0; f < 7; f++) {
        if (f < 6 && !(mask & (1 << f))) continue;
        const list = lists[f];
        for (let k = 0; k < list.length; k += 21) {
          const flags = list[k];
          const dir = (flags >>> 20) & 7;
          // Culled quads: the neighbour of their cull face. Unculled: see the light mode.
          let face = f;
          if (f === 6) {
            const mode = (flags >>> 24) & 3;
            face = mode === 1 || (mode === 2 && full) ? dir : -1;
          }
          let light = face < 0 ? own : face < 4 ? (low >>> (face << 3)) & 255 : (high >>> ((face - 4) << 3)) & 255;
          const emission = (flags >>> 16) & 15;
          if (emission) {
            light = Math.max(light & 15, emission) | (Math.max(light >>> 4, emission) << 4);
          }
          // ARGB.gray(shade), then ARGB.multiply by the tint as QuadInstance does.
          const gray = flags & (1 << 13) ? m[6 + dir] : m[12];
          let cr = gray, cg = gray, cb = gray, ca = 255;
          if ((flags & (1 << 12)) && tint !== -1) {
            cr = ((gray * tr) / 255) | 0;
            cg = ((gray * tg) / 255) | 0;
            cb = ((gray * tb) / 255) | 0;
            ca = ta;
          }
          const word = light | (((flags >>> 14) & 1) << 8);
          for (let i = 0; i < 4; i++) {
            const q = k + 1 + i * 5;
            const h = v * 10;
            u16[h] = bx + list[q];
            u16[h + 1] = by + list[q + 1];
            u16[h + 2] = bz + list[q + 2];
            u16[h + 3] = word;
            bits[0] = list[q + 3];
            f32[v * 5 + 2] = asFloat[0];
            bits[0] = list[q + 4];
            f32[v * 5 + 3] = asFloat[0];
            const b = v * 20 + 16;
            u8[b] = cr;
            u8[b + 1] = cg;
            u8[b + 2] = cb;
            u8[b + 3] = ca;
            v++;
          }
        }
      }
    }
    return { buf, quads };
  }

  /**
   * Builds a translucent section's vertices (vanilla's 28-byte BLOCK format, bit for bit:
   * BufferBuilder.addVertex) and its quad centroids (MeshData.decodeQuadCentroids:
   * (vertex 0 + vertex 2) / 2 in float). Returns { buf, cent, quads }. Must not use outer scope.
   */
  function ftTMesh(m) {
    const quads = m[4];
    const buf = new ArrayBuffer(quads * 112);
    const i32 = new Int32Array(buf);
    const f32 = new Float32Array(buf);
    const cent = new Float32Array(quads * 3);
    const f = Math.fround;
    let p = 9;
    let prev = 0;
    for (let q = 0; q < quads; q++) {
      const o = q * 28;
      if (m[p++] & 1) {
        // The previous full quad's back face: its vertices 0, 3, 2, 1.
        for (let v = 0; v < 4; v++) {
          const s = prev + (v === 0 ? 0 : 4 - v) * 7;
          const d = o + v * 7;
          for (let k = 0; k < 7; k++) i32[d + k] = i32[s + k];
        }
      } else {
        for (let v = 0; v < 4; v++, p += 7) {
          const d = o + v * 7;
          i32[d] = m[p];
          i32[d + 1] = m[p + 1];
          i32[d + 2] = m[p + 2];
          // putRgba: ARGB.toABGR, little-endian, so the bytes are r, g, b, a.
          const c = m[p + 3];
          i32[d + 3] = (c & 0xFF00FF00) | ((c >>> 16) & 0xFF) | ((c & 0xFF) << 16);
          i32[d + 4] = m[p + 4];
          i32[d + 5] = m[p + 5];
          // putPackedUv: the packed light as one little-endian int (u16 block, u16 sky).
          i32[d + 6] = m[p + 6];
        }
        prev = o;
      }
      cent[q * 3] = f(f(f32[o] + f32[o + 14]) / 2);
      cent[q * 3 + 1] = f(f(f32[o + 1] + f32[o + 15]) / 2);
      cent[q * 3 + 2] = f(f(f32[o + 2] + f32[o + 16]) / 2);
    }
    return { buf, cent, quads };
  }

  /**
   * VertexSorting.byDistance(origin).sort(centroids) and MeshData.SortState.writeIndices:
   * key = Vector3f.distanceSquared (JOML's fma is a * b + c in float without joml.useMathFma),
   * IntArrays.mergeSort (stable) by Floats.compare descending. Keys are never NaN or -0, so
   * sorting (0xFFFFFFFF - key bits) * 2^21 + index ascending is the same order, exactly
   * (< 2^53 while quads < 2^21). Returns { idx (ArrayBuffer), wide }. Must not use outer scope.
   */
  function ftTSort(cent, quads, ox, oy, oz) {
    const f = Math.fround;
    const order = new Float64Array(quads);
    const kf = new Float32Array(1);
    const ku = new Uint32Array(kf.buffer);
    for (let i = 0; i < quads; i++) {
      const dx = f(ox - cent[i * 3]);
      const dy = f(oy - cent[i * 3 + 1]);
      const dz = f(oz - cent[i * 3 + 2]);
      kf[0] = f(f(dx * dx) + f(f(dy * dy) + f(dz * dz)));
      order[i] = (0xFFFFFFFF - ku[0]) * 2097152 + i;
    }
    order.sort();
    const wide = quads * 4 > 65536;
    const idx = wide ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
    for (let j = 0, o = 0; j < quads; j++, o += 6) {
      const s = (order[j] % 2097152) * 4;
      idx[o] = s;
      idx[o + 1] = s + 1;
      idx[o + 2] = s + 2;
      idx[o + 3] = s + 2;
      idx[o + 4] = s + 3;
      idx[o + 5] = s;
    }
    return { idx: idx.buffer, wide };
  }

  /** Bits to float (runs on the Worker and on the page). Must not use outer scope. */
  function ftBitsToFloat(bits) {
    const i = new Int32Array(1);
    i[0] = bits;
    return new Float32Array(i.buffer)[0];
  }

  const FT_BLOCKS = `
layout(std140) uniform Fog {
    vec4 FogColor;
    float FogEnvironmentalStart;
    float FogEnvironmentalEnd;
    float FogRenderDistanceStart;
    float FogRenderDistanceEnd;
    float FogSkyEnd;
    float FogCloudsEnd;
};
layout(std140) uniform Globals {
    ivec3 CameraBlockPos;
    vec3 CameraOffset;
    vec2 ScreenSize;
    float GlintAlpha;
    float GameTime;
    int MenuBlurRadius;
    int UseRgss;
};
`;
  // terrain.vsh with the compact vertex: position, light and cutout in one uvec4.
  const FT_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${FT_BLOCKS}
layout(std140) uniform Projection {
    mat4 ProjMat;
};
uniform mat4 ModelViewMat;
uniform ivec3 ChunkPosition;
uniform sampler2D Sampler2;
layout(location = 0) in uvec4 PosLight;
layout(location = 1) in vec2 UV0;
layout(location = 2) in vec4 Color;
out float sphericalVertexDistance;
out float cylindricalVertexDistance;
out vec4 vertexColor;
out vec2 texCoord0;
flat out int cutout;

vec4 sample_lightmap(sampler2D lightMap, ivec2 uv) {
    return texture(lightMap, clamp((vec2(uv) / 256.0) + 0.5 / 16.0, vec2(0.5 / 16.0), vec2(15.5 / 16.0)));
}

void main() {
    vec3 local = (vec3(PosLight.xyz) - 16384.0) / 1024.0;
    vec3 pos = local + vec3(ChunkPosition - CameraBlockPos) + CameraOffset;
    gl_Position = ProjMat * ModelViewMat * vec4(pos, 1.0);
    sphericalVertexDistance = length(pos);
    cylindricalVertexDistance = max(length(pos.xz), abs(pos.y));
    ivec2 uv2 = ivec2(int(PosLight.w & 15u) * 16, int((PosLight.w >> 4u) & 15u) * 16);
    vertexColor = Color * sample_lightmap(Sampler2, uv2);
    texCoord0 = UV0;
    cutout = int(PosLight.w >> 8u);
}
`;
  // terrain.fsh (ALPHA_CUTOUT 0.5 per vertex instead of per pipeline; no chunk fade).
  const FT_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${FT_BLOCKS}
uniform sampler2D Sampler0;
uniform ivec2 TextureSize;
in float sphericalVertexDistance;
in float cylindricalVertexDistance;
in vec4 vertexColor;
in vec2 texCoord0;
flat in int cutout;
out vec4 fragColor;

float linear_fog_value(float vertexDistance, float fogStart, float fogEnd) {
    if (vertexDistance <= fogStart) {
        return 0.0;
    } else if (vertexDistance >= fogEnd) {
        return 1.0;
    }
    return (vertexDistance - fogStart) / (fogEnd - fogStart);
}

float total_fog_value(float sphericalVertexDistance, float cylindricalVertexDistance, float environmentalStart, float environmantalEnd, float renderDistanceStart, float renderDistanceEnd) {
    return max(linear_fog_value(sphericalVertexDistance, environmentalStart, environmantalEnd), linear_fog_value(cylindricalVertexDistance, renderDistanceStart, renderDistanceEnd));
}

vec4 apply_fog(vec4 inColor, float sphericalVertexDistance, float cylindricalVertexDistance, float environmentalStart, float environmantalEnd, float renderDistanceStart, float renderDistanceEnd, vec4 fogColor) {
    float fogValue = total_fog_value(sphericalVertexDistance, cylindricalVertexDistance, environmentalStart, environmantalEnd, renderDistanceStart, renderDistanceEnd);
    return vec4(mix(inColor.rgb, fogColor.rgb, fogValue * fogColor.a), inColor.a);
}

vec4 sampleNearest(sampler2D source, vec2 uv, vec2 pixelSize, vec2 du, vec2 dv, vec2 texelScreenSize) {
    vec2 uvTexelCoords = uv / pixelSize;
    vec2 texelCenter = round(uvTexelCoords) - 0.5;
    vec2 texelOffset = uvTexelCoords - texelCenter;
    texelOffset = (texelOffset - 0.5) * pixelSize / texelScreenSize + 0.5;
    texelOffset = clamp(texelOffset, 0.0, 1.0);
    uv = (texelCenter + texelOffset) * pixelSize;
    return textureGrad(source, uv, du, dv);
}

vec4 sampleNearest(sampler2D source, vec2 uv, vec2 pixelSize) {
    vec2 du = dFdx(uv);
    vec2 dv = dFdy(uv);
    vec2 texelScreenSize = sqrt(du * du + dv * dv);
    return sampleNearest(source, uv, pixelSize, du, dv, texelScreenSize);
}

vec4 sampleRGSS(sampler2D source, vec2 uv, vec2 pixelSize) {
    vec2 du = dFdx(uv);
    vec2 dv = dFdy(uv);
    vec2 texelScreenSize = sqrt(du * du + dv * dv);
    float maxTexelSize = max(texelScreenSize.x, texelScreenSize.y);
    float minPixelSize = min(pixelSize.x, pixelSize.y);
    float transitionStart = minPixelSize * 1.0;
    float transitionEnd = minPixelSize * 2.0;
    float blendFactor = smoothstep(transitionStart, transitionEnd, maxTexelSize);
    float duLength = length(du);
    float dvLength = length(dv);
    float minDerivative = min(duLength, dvLength);
    float maxDerivative = max(duLength, dvLength);
    float effectiveDerivative = sqrt(minDerivative * maxDerivative);
    float mipLevelExact = max(0.0, log2(effectiveDerivative / minPixelSize));
    float mipLevelLow = floor(mipLevelExact);
    float mipLevelHigh = mipLevelLow + 1.0;
    float mipBlend = fract(mipLevelExact);
    const vec2 offsets[4] = vec2[](
        vec2(0.125, 0.375),
        vec2(-0.125, -0.375),
        vec2(0.375, -0.125),
        vec2(-0.375, 0.125)
    );
    vec4 rgssColorLow = vec4(0.0);
    vec4 rgssColorHigh = vec4(0.0);
    for (int i = 0; i < 4; ++i) {
        vec2 sampleUV = uv + offsets[i] * pixelSize;
        rgssColorLow += textureLod(source, sampleUV, mipLevelLow);
        rgssColorHigh += textureLod(source, sampleUV, mipLevelHigh);
    }
    rgssColorLow *= 0.25;
    rgssColorHigh *= 0.25;
    vec4 rgssColor = mix(rgssColorLow, rgssColorHigh, mipBlend);
    vec4 nearestColor = sampleNearest(source, uv, pixelSize, du, dv, texelScreenSize);
    return mix(nearestColor, rgssColor, blendFactor);
}

void main() {
    vec2 pixelSize = 1.0 / vec2(TextureSize);
    vec4 color = (UseRgss == 1 ? sampleRGSS(Sampler0, texCoord0, pixelSize) : sampleNearest(Sampler0, texCoord0, pixelSize)) * vertexColor;
    if (cutout != 0 && color.a < 0.5) {
        discard;
    }
    fragColor = apply_fog(color, sphericalVertexDistance, cylindricalVertexDistance, FogEnvironmentalStart, FogEnvironmentalEnd, FogRenderDistanceStart, FogRenderDistanceEnd, FogColor);
}
`;

  // Build 24: terrain.vsh as vanilla's translucent pipeline runs it (converted to GLSL ES the
  // way convertGlsl converts vanilla's own: highp, ivec3 -> vec3), on vanilla's own vertex
  // format; the ChunkSection block's members are plain uniforms with the same values.
  const FT_T_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${FT_BLOCKS}
layout(std140) uniform Projection {
    mat4 ProjMat;
};
uniform mat4 ModelViewMat;
uniform ivec3 ChunkPosition;
uniform sampler2D Sampler2;
layout(location = 0) in vec3 Position;
layout(location = 1) in vec4 Color;
layout(location = 2) in vec2 UV0;
layout(location = 3) in ivec2 UV2;
out float sphericalVertexDistance;
out float cylindricalVertexDistance;
out vec4 vertexColor;
out vec2 texCoord0;

vec4 sample_lightmap(sampler2D lightMap, ivec2 uv) {
    return texture(lightMap, clamp((vec2(uv) / 256.0) + 0.5 / 16.0, vec2(0.5 / 16.0), vec2(15.5 / 16.0)));
}

float fog_spherical_distance(vec3 pos) {
    return length(pos);
}

float fog_cylindrical_distance(vec3 pos) {
    float distXZ = length(pos.xz);
    float distY = abs(pos.y);
    return max(distXZ, distY);
}

void main() {
    vec3 pos = Position + vec3(ChunkPosition - CameraBlockPos) + CameraOffset;
    gl_Position = ProjMat * ModelViewMat * vec4(pos, 1.0);

    sphericalVertexDistance = fog_spherical_distance(pos);
    cylindricalVertexDistance = fog_cylindrical_distance(pos);
    vertexColor = Color * sample_lightmap(Sampler2, UV2);
    texCoord0 = UV0;
}
`;
  // terrain.fsh with TRANSLUCENT_TERRAIN's define (ALPHA_CUTOUT 0.1) and the chunk fade.
  const FT_T_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${FT_BLOCKS}
uniform float ChunkVisibility;
uniform ivec2 TextureSize;
uniform sampler2D Sampler0;
in float sphericalVertexDistance;
in float cylindricalVertexDistance;
in vec4 vertexColor;
in vec2 texCoord0;
out vec4 fragColor;

float linear_fog_value(float vertexDistance, float fogStart, float fogEnd) {
    if (vertexDistance <= fogStart) {
        return 0.0;
    } else if (vertexDistance >= fogEnd) {
        return 1.0;
    }

    return (vertexDistance - fogStart) / (fogEnd - fogStart);
}

float total_fog_value(float sphericalVertexDistance, float cylindricalVertexDistance, float environmentalStart, float environmantalEnd, float renderDistanceStart, float renderDistanceEnd) {
    return max(linear_fog_value(sphericalVertexDistance, environmentalStart, environmantalEnd), linear_fog_value(cylindricalVertexDistance, renderDistanceStart, renderDistanceEnd));
}

vec4 apply_fog(vec4 inColor, float sphericalVertexDistance, float cylindricalVertexDistance, float environmentalStart, float environmantalEnd, float renderDistanceStart, float renderDistanceEnd, vec4 fogColor) {
    float fogValue = total_fog_value(sphericalVertexDistance, cylindricalVertexDistance, environmentalStart, environmantalEnd, renderDistanceStart, renderDistanceEnd);
    return vec4(mix(inColor.rgb, fogColor.rgb, fogValue * fogColor.a), inColor.a);
}

vec4 sampleNearest(sampler2D source, vec2 uv, vec2 pixelSize, vec2 du, vec2 dv, vec2 texelScreenSize) {
    vec2 uvTexelCoords = uv / pixelSize;
    vec2 texelCenter = round(uvTexelCoords) - 0.5f;
    vec2 texelOffset = uvTexelCoords - texelCenter;
    texelOffset = (texelOffset - 0.5f) * pixelSize / texelScreenSize + 0.5f;
    texelOffset = clamp(texelOffset, 0.0f, 1.0f);
    uv = (texelCenter + texelOffset) * pixelSize;
    return textureGrad(source, uv, du, dv);
}

vec4 sampleNearest(sampler2D source, vec2 uv, vec2 pixelSize) {
    vec2 du = dFdx(uv);
    vec2 dv = dFdy(uv);
    vec2 texelScreenSize = sqrt(du * du + dv * dv);
    return sampleNearest(source, uv, pixelSize, du, dv, texelScreenSize);
}

vec4 sampleRGSS(sampler2D source, vec2 uv, vec2 pixelSize) {
    vec2 du = dFdx(uv);
    vec2 dv = dFdy(uv);
    vec2 texelScreenSize = sqrt(du * du + dv * dv);
    float maxTexelSize = max(texelScreenSize.x, texelScreenSize.y);
    float minPixelSize = min(pixelSize.x, pixelSize.y);
    float transitionStart = minPixelSize * 1.0;
    float transitionEnd = minPixelSize * 2.0;
    float blendFactor = smoothstep(transitionStart, transitionEnd, maxTexelSize);
    float duLength = length(du);
    float dvLength = length(dv);
    float minDerivative = min(duLength, dvLength);
    float maxDerivative = max(duLength, dvLength);
    float effectiveDerivative = sqrt(minDerivative * maxDerivative);
    float mipLevelExact = max(0.0, log2(effectiveDerivative / minPixelSize));
    float mipLevelLow = floor(mipLevelExact);
    float mipLevelHigh = mipLevelLow + 1.0;
    float mipBlend = fract(mipLevelExact);
    const vec2 offsets[4] = vec2[](
    vec2(0.125, 0.375),
    vec2(-0.125, -0.375),
    vec2(0.375, -0.125),
    vec2(-0.375, 0.125)
    );
    vec4 rgssColorLow = vec4(0.0);
    vec4 rgssColorHigh = vec4(0.0);
    for (int i = 0; i < 4; ++i) {
        vec2 sampleUV = uv + offsets[i] * pixelSize;
        rgssColorLow += textureLod(source, sampleUV, float(mipLevelLow));
        rgssColorHigh += textureLod(source, sampleUV, float(mipLevelHigh));
    }
    rgssColorLow *= 0.25;
    rgssColorHigh *= 0.25;
    vec4 rgssColor = mix(rgssColorLow, rgssColorHigh, mipBlend);
    vec4 nearestColor = sampleNearest(source, uv, pixelSize, du, dv, texelScreenSize);
    return mix(nearestColor, rgssColor, blendFactor);
}

void main() {
    vec4 color = (UseRgss == 1 ? sampleRGSS(Sampler0, texCoord0, 1.0 / vec2(TextureSize)) : sampleNearest(Sampler0, texCoord0, 1.0 / vec2(TextureSize))) * vertexColor;
    color = mix(FogColor * vec4(1, 1, 1, color.a), color, ChunkVisibility);
    if (color.a < 0.1) {
        discard;
    }
    fragColor = apply_fog(color, sphericalVertexDistance, cylindricalVertexDistance, FogEnvironmentalStart, FogEnvironmentalEnd, FogRenderDistanceStart, FogRenderDistanceEnd, FogColor);
}
`;

  const FT_UBO_PROJECTION = 20;
  const FT_UBO_FOG = 21;
  const FT_UBO_GLOBALS = 22;
  // TRANSLUCENT_TERRAIN's BlendFunction.TRANSLUCENT and BlendOp.ADD.
  const FT_BLEND = [0x0302 /* SRC_ALPHA */, 0x0303 /* ONE_MINUS_SRC_ALPHA */, 1 /* ONE */, 0x0303];
  const FT_FUNC_ADD = 0x8006;
  /** Bytes of finished section meshes uploaded per frame at most. */
  const FT_UPLOAD_BUDGET = 3 << 20;

  const ft = {
    failed: false,
    program: null,
    uModelView: null,
    uChunk: null,
    uTextureSize: null,
    unitAtlas: 0,
    unitLight: 0,
    worker: null,
    models: [],
    epoch: 0,
    serial: 0,
    versions: new Map(),  // key -> latest version sent to the mesher (a serial, never reused)
    inflight: new Map(),  // key -> message, until its mesh returns (for a Worker failure)
    ready: [],            // meshed sections waiting for upload
    meshes: new Map(),    // key -> { vao, vbo, quads, sx, sz }
    fbos: [],             // up to two { fb, color, depth }: main target, translucent target
    words: new Int32Array(1 << 16),
    stats: { drawn: 0, quads: 0, uploaded: 0, workerMs: 0, tdrawn: 0, tquads: 0, tsorts: 0 },
    // Build 24, translucent sections (numeric keys, ftNum).
    tprogram: null,
    tuModelView: null,
    tuChunk: null,
    tuVisibility: null,
    tuTextureSize: null,
    tmeshes: new Map(),    // key -> { vao, vbo, ibo, quads, wide, ver }
    tver: new Map(),       // key -> latest geometry version sent
    trs: new Map(),        // key -> latest resort serial sent
    tinflight: new Map(),  // key -> geometry job, until its mesh returns
    trinflight: new Map(), // key -> latest resort job, until it returns
    tresorts: [],          // resort jobs of the message being processed
    tcent: new Map(),      // key -> { ver, cent, quads }: centroids when meshing on the page
    matrix: new Float32Array(16),
  };
  /** A section's number: x, z in 22 bits each, y in 9 (exact below 2^53). */
  const ftNum = (sx, sy, sz) => ((sx + 2097152) * 4194304 + (sz + 2097152)) * 512 + (sy + 256);
  // Build 24 (item 3): opaque meshes use the number too; a template string per visible section per frame was garbage.
  const ftKey = ftNum;

  const ftFail = (message) => {
    if (!ft.failed) {
      ft.failed = true;
      console.error(`[MC-GL] fast terrain disabled: ${message}`);
      report(`fast terrain disabled (vanilla terrain is used instead): ${message}`);
    }
    return 2;
  };

  const ftCompile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`fast terrain shader: ${gl.getShaderInfoLog(shader)}`);
    }
    return shader;
  };

  const ftStartWorker = () => {
    try {
      const source = `"use strict";
const ftAddModel = ${ftAddModel.toString()};
const ftMesh = ${ftMesh.toString()};
const ftTMesh = ${ftTMesh.toString()};
const ftTSort = ${ftTSort.toString()};
const ftBitsToFloat = ${ftBitsToFloat.toString()};
let models = [];
const tcent = new Map();
onmessage = (event) => {
  const d = event.data;
  if (d.t === 2) ftAddModel(models, d.m);
  else if (d.t === 4) { models = []; tcent.clear(); }
  else if (d.t === 1) {
    const start = performance.now();
    const r = ftMesh(models, d.m);
    postMessage({ key: d.key, ver: d.ver, epoch: d.epoch, sx: d.m[1], sz: d.m[3], buf: r.buf, quads: r.quads,
      ms: performance.now() - start }, [r.buf]);
  } else if (d.t === 5) {
    const start = performance.now();
    const r = ftTMesh(d.m);
    tcent.set(d.key, { ver: d.ver, cent: r.cent, quads: r.quads });
    const s = ftTSort(r.cent, r.quads, ftBitsToFloat(d.m[6]), ftBitsToFloat(d.m[7]), ftBitsToFloat(d.m[8]));
    // The page keeps a copy too: it resorts by itself if this Worker dies.
    const cent = r.cent.slice();
    postMessage({ t: 5, key: d.key, ver: d.ver, epoch: d.epoch, sx: d.m[1], sz: d.m[3], buf: r.buf, quads: r.quads,
      idx: s.idx, wide: s.wide, cent, ms: performance.now() - start }, [r.buf, s.idx, cent.buffer]);
  } else if (d.t === 9) {
    tcent.delete(d.key);
  } else if (d.t === 6) {
    const start = performance.now();
    const res = [];
    const moved = [];
    for (const job of d.jobs) {
      const e = tcent.get(job.key);
      if (!e || e.ver !== job.ver) continue;
      const s = ftTSort(e.cent, e.quads, job.ox, job.oy, job.oz);
      res.push({ key: job.key, ver: job.ver, rs: job.rs, idx: s.idx, wide: s.wide });
      moved.push(s.idx);
    }
    postMessage({ t: 6, epoch: d.epoch, res, ms: performance.now() - start }, moved);
  }
};`;
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = (event) => {
        const r = event.data;
        ft.stats.workerMs += r.ms;
        if (r.t === 6) {
          for (const x of r.res) {
            if (ft.trinflight.get(x.key)?.rs === x.rs) ft.trinflight.delete(x.key);
            ft.ready.push({ t: 6, epoch: r.epoch, key: x.key, ver: x.ver, rs: x.rs, idx: x.idx, wide: x.wide });
          }
          return;
        }
        const inflight = r.t === 5 ? ft.tinflight : ft.inflight;
        if (inflight.get(r.key)?.ver === r.ver) inflight.delete(r.key);
        if (r.t === 5) ftKeepCentroids(r);
        ft.ready.push(r);
      };
      worker.onerror = (event) => {
        event.preventDefault?.();
        warnOnce("ft-worker", `fast terrain mesher worker failed (${event.message || "error"}); meshing on the page instead`);
        ft.worker = null;
        worker.terminate();
        const lost = [...ft.inflight.values()];
        ft.inflight.clear();
        for (const job of lost) ftMeshHere(job);
        const lostT = [...ft.tinflight.values()];
        ft.tinflight.clear();
        for (const job of lostT) ftTMeshHere(job);
        const lostR = [...ft.trinflight.values()];
        ft.trinflight.clear();
        ftTSortHere(lostR);
      };
      return worker;
    } catch (error) {
      warnOnce("ft-worker", `fast terrain mesher worker unavailable (${error}); meshing on the page instead`);
      return null;
    }
  };

  const ftMeshHere = (job) => {
    const start = performance.now();
    const r = ftMesh(ft.models, job.m);
    ft.stats.workerMs += performance.now() - start;
    ft.ready.push({ key: job.key, ver: job.ver, epoch: job.epoch, sx: job.m[1], sz: job.m[3], buf: r.buf, quads: r.quads });
  };

  const ftDropMesh = (key) => {
    const mesh = ft.meshes.get(key);
    if (!mesh) return;
    gl.deleteVertexArray(mesh.vao);
    gl.deleteBuffer(mesh.vbo);
    ft.meshes.delete(key);
  };

  /** A translucent section meshed and sorted on the page (no Worker, or it died). */
  const ftTMeshHere = (job) => {
    const start = performance.now();
    const r = ftTMesh(job.m);
    const s = ftTSort(r.cent, r.quads, ftBitsToFloat(job.m[6]), ftBitsToFloat(job.m[7]), ftBitsToFloat(job.m[8]));
    ft.stats.workerMs += performance.now() - start;
    const result = { t: 5, key: job.key, ver: job.ver, epoch: job.epoch, sx: job.m[1], sz: job.m[3], buf: r.buf,
      quads: r.quads, idx: s.idx, wide: s.wide, cent: r.cent };
    ftKeepCentroids(result);
    ft.ready.push(result);
  };

  /**
   * The page's copy of a translucent mesh's centroids, kept from the moment the mesh arrives
   * (not when it uploads) so a resort sorted on the page never misses a mesh still queued.
   */
  const ftKeepCentroids = (r) => {
    if (r.epoch === ft.epoch && ft.tver.get(r.key) === r.ver) ft.tcent.set(r.key, { ver: r.ver, cent: r.cent, quads: r.quads });
  };

  /** Resort jobs sorted on the page, from the centroids each mesh brought back. */
  const ftTSortHere = (jobs) => {
    for (const job of jobs) {
      const e = ft.tcent.get(job.key);
      if (!e || e.ver !== job.ver) continue;
      const s = ftTSort(e.cent, e.quads, job.ox, job.oy, job.oz);
      ft.ready.push({ t: 6, epoch: ft.epoch, key: job.key, ver: job.ver, rs: job.rs, idx: s.idx, wide: s.wide });
    }
  };

  const ftDropTMesh = (key) => {
    ft.tcent.delete(key);
    const mesh = ft.tmeshes.get(key);
    if (!mesh) return;
    gl.deleteVertexArray(mesh.vao);
    gl.deleteBuffer(mesh.vbo);
    gl.deleteBuffer(mesh.ibo);
    ft.tmeshes.delete(key);
  };

  const ftLink = (vs, fs, what) => {
    const program = gl.createProgram();
    gl.attachShader(program, ftCompile(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, ftCompile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`${what} program: ${gl.getProgramInfoLog(program)}`);
    }
    return program;
  };

  /**
   * Build 24: the translucent program (BrowserFastWater.configure, right after ftInit).
   * 1 = ready; 2 = not available (Java keeps the translucent layer vanilla's).
   */
  api.ftInitWater = () => {
    if (!gl || !ft.program || ft.failed) return 2;
    if (ft.tprogram) return 1;
    const previous = glState.program;
    try {
      const program = ftLink(FT_T_VS, FT_T_FS, "fast water");
      gl.useProgram(program);
      gl.uniform1i(gl.getUniformLocation(program, "Sampler0"), ft.unitAtlas);
      gl.uniform1i(gl.getUniformLocation(program, "Sampler2"), ft.unitLight);
      for (const [name, binding] of [["Projection", FT_UBO_PROJECTION], ["Fog", FT_UBO_FOG], ["Globals", FT_UBO_GLOBALS]]) {
        const index = gl.getUniformBlockIndex(program, name);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, binding);
      }
      ft.tuModelView = gl.getUniformLocation(program, "ModelViewMat");
      ft.tuChunk = gl.getUniformLocation(program, "ChunkPosition");
      ft.tuVisibility = gl.getUniformLocation(program, "ChunkVisibility");
      ft.tuTextureSize = gl.getUniformLocation(program, "TextureSize");
      ft.tprogram = program;
      return 1;
    } catch (error) {
      warnOnce("ft-water", `fast water unavailable (vanilla draws the translucent layer): ${error?.message || error}`);
      return 2;
    } finally {
      gl.useProgram(previous);
    }
  };

  api.ftInit = () => {
    if (!gl) return 0;
    if (ft.program) return 1;
    const previous = gl.getParameter(gl.CURRENT_PROGRAM);
    const previousVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    try {
      const program = gl.createProgram();
      gl.attachShader(program, ftCompile(gl.VERTEX_SHADER, FT_VS));
      gl.attachShader(program, ftCompile(gl.FRAGMENT_SHADER, FT_FS));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(`fast terrain program: ${gl.getProgramInfoLog(program)}`);
      }
      const units = Math.min(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS), gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS));
      if (units < 16 || gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS) <= FT_UBO_GLOBALS) {
        throw new Error("not enough texture units or uniform buffer bindings");
      }
      // The two highest units: Minecraft's own passes stay on the low ones.
      ft.unitAtlas = units - 2;
      ft.unitLight = units - 1;
      gl.useProgram(program);
      gl.uniform1i(gl.getUniformLocation(program, "Sampler0"), ft.unitAtlas);
      gl.uniform1i(gl.getUniformLocation(program, "Sampler2"), ft.unitLight);
      for (const [name, binding] of [["Projection", FT_UBO_PROJECTION], ["Fog", FT_UBO_FOG], ["Globals", FT_UBO_GLOBALS]]) {
        const index = gl.getUniformBlockIndex(program, name);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, binding);
      }
      ft.uModelView = gl.getUniformLocation(program, "ModelViewMat");
      ft.uChunk = gl.getUniformLocation(program, "ChunkPosition");
      ft.uTextureSize = gl.getUniformLocation(program, "TextureSize");
      ft.program = program;
      ft.worker = ftStartWorker();
      return 1;
    } catch (error) {
      ftFail(String(error?.message || error));
      return 2;
    } finally {
      gl.useProgram(previous);
      gl.bindVertexArray(previousVao);
    }
  };

  /** Reads Java's message stream, queues meshing, and draws on a frame message. */
  const ftReserve = (count) => {
    if (ft.words.length < count) ft.words = new Int32Array(Math.max(count, ft.words.length * 2));
  };
  api.ftSubmit = (words, count, read) => {
    if (ft.failed || !ft.program) return 2;
    ftReserve(count);
    const w = ft.words;
    for (let i = 0; i < count; i++) w[i] = read(words, i);
    return ftProcess(count);
  };
  /** Build 15: Java put32's the message into ft.words between ftBegin and ftSubmitBulk. */
  api.ftBegin = (count) => {
    ftReserve((count + 31) & ~31);
    bulk = ft.words;
  };
  api.ftSubmitBulk = (count) => {
    if (ft.failed || !ft.program) return 2;
    return ftProcess(count);
  };
  const ftProcess = (count) => {
    const w = ft.words;
    let p = 0;
    let status = 1;
    while (p < count) {
      const kind = w[p];
      if (kind === 1) {
        const length = 13 + w[p + 5];
        const key = ftKey(w[p + 1], w[p + 2], w[p + 3]);
        const ver = ++ft.serial;
        ft.versions.set(key, ver);
        const job = { key, ver, epoch: ft.epoch, m: w.slice(p, p + length) };
        if (ft.worker) {
          ft.inflight.set(key, job);
          ft.worker.postMessage({ t: 1, key, ver, epoch: ft.epoch, m: job.m });
        } else {
          ftMeshHere(job);
        }
        p += length;
      } else if (kind === 2) {
        const length = 11 + w[p + 3] * 21;
        const m = w.slice(p, p + length);
        ftAddModel(ft.models, m);
        if (ft.worker) ft.worker.postMessage({ t: 2, m });
        p += length;
      } else if (kind === 3) {
        const key = ftKey(w[p + 1], w[p + 2], w[p + 3]);
        ft.versions.delete(key); // late meshes for it no longer match any version
        ft.inflight.delete(key);
        ftDropMesh(key);
        p += 4;
      } else if (kind === 4) {
        ft.epoch++;
        ft.models = [];
        ft.versions.clear();
        ft.inflight.clear();
        ft.ready.length = 0;
        for (const key of [...ft.meshes.keys()]) ftDropMesh(key);
        ft.tver.clear();
        ft.trs.clear();
        ft.tinflight.clear();
        ft.trinflight.clear();
        ft.tresorts.length = 0;
        for (const key of [...ft.tmeshes.keys()]) ftDropTMesh(key);
        ft.tcent.clear();
        if (ft.worker) ft.worker.postMessage({ t: 4 });
        p += 1;
      } else if (kind === 7) {
        const sections = w[p + 38];
        ftPostResorts(); // sorted before this frame's uploads if the Worker is quick
        status = ftDraw(w, p);
        p += 39 + sections * 3;
      } else if (kind === 5) {
        const length = 9 + w[p + 5];
        const key = ftNum(w[p + 1], w[p + 2], w[p + 3]);
        if (w[p + 4] === 0) {
          ft.tver.delete(key); // late meshes and sorts for it no longer match
          ft.trs.delete(key);
          ft.tinflight.delete(key);
          ft.trinflight.delete(key);
          ftDropTMesh(key);
          if (ft.worker) ft.worker.postMessage({ t: 9, key });
        } else {
          const ver = ++ft.serial;
          ft.tver.set(key, ver);
          const job = { key, ver, epoch: ft.epoch, m: w.slice(p, p + length) };
          if (ft.worker) {
            ft.tinflight.set(key, job);
            ft.worker.postMessage({ t: 5, key, ver, epoch: ft.epoch, m: job.m });
          } else {
            ftTMeshHere(job);
          }
        }
        p += length;
      } else if (kind === 6) {
        const key = ftNum(w[p + 1], w[p + 2], w[p + 3]);
        const ver = ft.tver.get(key);
        if (ver !== undefined) {
          const rs = ++ft.serial;
          ft.trs.set(key, rs);
          ft.tresorts.push({ key, ver, rs, ox: ftBitsToFloat(w[p + 4]), oy: ftBitsToFloat(w[p + 5]),
            oz: ftBitsToFloat(w[p + 6]) });
        }
        p += 7;
      } else if (kind === 8) {
        const sections = w[p + 38];
        ftPostResorts();
        status = ftTDraw(w, p);
        p += 39 + sections * 4;
      } else {
        return ftFail(`unknown message ${kind} at ${p}/${count}`);
      }
    }
    ftPostResorts();
    return status;
  };

  /** Sends the resorts of the message processed so far, in one batch. */
  const ftPostResorts = () => {
    const jobs = ft.tresorts;
    if (!jobs.length) return;
    ft.tresorts = [];
    ft.stats.tsorts += jobs.length;
    if (ft.worker) {
      for (const job of jobs) ft.trinflight.set(job.key, job);
      ft.worker.postMessage({ t: 6, epoch: ft.epoch, jobs });
    } else {
      ftTSortHere(jobs);
    }
  };

  const ftBindUbo = (binding, id, offset, size) => {
    const record = get(id);
    if (!record) return false;
    const room = Math.max(record.alloc, record.size) - offset;
    if (room > size) size = Math.min(room, Math.ceil(size / 16) * 16 + BUFFER_PAD);
    gl.bindBufferRange(UNIFORM_BUFFER, binding, twin(record, false), offset, size);
    return true;
  };

  const ftFramebuffer = (colorId, depthId) => {
    const color = get(colorId);
    const depth = get(depthId);
    if (!color || !depth) return null;
    // Two entries: the main target (opaque) and, with Fabulous, the translucent target.
    const fbos = ft.fbos;
    for (let i = 0; i < fbos.length; i++) {
      if (fbos[i].color === color && fbos[i].depth === depth) return fbos[i].fb;
    }
    if (fbos.length >= 2) gl.deleteFramebuffer(fbos.shift().fb);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(DRAW_FRAMEBUFFER, fb);
    gl.framebufferTexture2D(DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, TEXTURE_2D, color, 0);
    gl.framebufferTexture2D(DRAW_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, TEXTURE_2D, depth, 0);
    if (gl.checkFramebufferStatus(DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.framebufferTexture2D(DRAW_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(DRAW_FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, TEXTURE_2D, depth, 0);
    }
    const status = gl.checkFramebufferStatus(DRAW_FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fb);
      throw new Error(`main target framebuffer incomplete (0x${status.toString(16)})`);
    }
    fbos.push({ fb, color, depth });
    return fb;
  };

  /** A translucent mesh (t 5) or a new order for one (t 6) from the Worker. */
  const ftUploadT = (r) => {
    if (r.epoch !== ft.epoch || ft.tver.get(r.key) !== r.ver) return 0;
    let mesh = ft.tmeshes.get(r.key);
    if (r.t === 6) {
      if (!mesh || mesh.ver !== r.ver || ft.trs.get(r.key) !== r.rs) return 0; // a newer order follows
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(ELEMENT_ARRAY_BUFFER, mesh.ibo);
      gl.bufferData(ELEMENT_ARRAY_BUFFER, r.wide ? new Uint32Array(r.idx) : new Uint16Array(r.idx), gl.DYNAMIC_DRAW);
      mesh.wide = r.wide;
      return r.idx.byteLength;
    }
    if (!mesh) {
      mesh = { vao: gl.createVertexArray(), vbo: gl.createBuffer(), ibo: gl.createBuffer(), quads: 0, wide: false, ver: 0 };
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(ARRAY_BUFFER, mesh.vbo);
      // DefaultVertexFormat.BLOCK: Position, Color, UV0, UV2 (integer, as terrain.vsh's ivec2).
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 28, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 28, 16);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribIPointer(3, 2, gl.SHORT, 28, 24);
      gl.bindBuffer(ELEMENT_ARRAY_BUFFER, mesh.ibo);
      ft.tmeshes.set(r.key, mesh);
    } else {
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(ARRAY_BUFFER, mesh.vbo);
      gl.bindBuffer(ELEMENT_ARRAY_BUFFER, mesh.ibo);
    }
    gl.bufferData(ARRAY_BUFFER, new Uint8Array(r.buf), gl.STATIC_DRAW);
    gl.bufferData(ELEMENT_ARRAY_BUFFER, r.wide ? new Uint32Array(r.idx) : new Uint16Array(r.idx), gl.DYNAMIC_DRAW);
    mesh.quads = r.quads;
    mesh.wide = r.wide;
    mesh.ver = r.ver;
    ft.stats.uploaded++;
    return r.buf.byteLength + r.idx.byteLength;
  };

  const ftUpload = () => {
    let budget = FT_UPLOAD_BUDGET;
    let taken = 0;
    while (taken < ft.ready.length && budget > 0) {
      const r = ft.ready[taken++];
      if (r.t) {
        budget -= ftUploadT(r);
        continue;
      }
      if (r.epoch !== ft.epoch || ft.versions.get(r.key) !== r.ver) continue;
      if (!r.quads) {
        ftDropMesh(r.key);
        continue;
      }
      ensureSeq(r.quads);
      let mesh = ft.meshes.get(r.key);
      if (!mesh) {
        mesh = { vao: gl.createVertexArray(), vbo: gl.createBuffer(), quads: 0, sx: r.sx, sz: r.sz };
        gl.bindVertexArray(mesh.vao);
        gl.bindBuffer(ARRAY_BUFFER, mesh.vbo);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_SHORT, 20, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 8);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 20, 16);
        gl.bindBuffer(ELEMENT_ARRAY_BUFFER, seq.buffer);
        ft.meshes.set(r.key, mesh);
      } else {
        gl.bindBuffer(ARRAY_BUFFER, mesh.vbo);
      }
      gl.bufferData(ARRAY_BUFFER, new Uint8Array(r.buf), gl.STATIC_DRAW);
      mesh.quads = r.quads;
      budget -= r.buf.byteLength;
      ft.stats.uploaded++;
    }
    if (taken) ft.ready.splice(0, taken);
  };

  /**
   * The game's state around a page draw, from the page's copy (glState, not getParameter),
   * into one object reused every call: no garbage per frame (build 24, item 3).
   */
  const ftSaved = {
    program: null, vao: null, arrayBuffer: null, uniformBuffer: null, activeTexture: 0, drawFramebuffer: null,
    viewport: [0, 0, 0, 0], depthTest: false, cull: false, blend: false, scissor: false, polygonOffset: false,
    depthFunc: 0, depthMask: true, colorMask: [true, true, true, true], cullFace: 0, frontFace: 0,
    blendFunc: [1, 0, 1, 0], blendEquation: [FT_FUNC_ADD, FT_FUNC_ADD],
    atlasTexture: null, atlasSampler: null, lightTexture: null, lightSampler: null,
  };
  let ftWordsF = null;
  /** A Float32Array over the message words (re-made only when ft.words grows). */
  const ftFloats = (w) => {
    if (!ftWordsF || ftWordsF.buffer !== w.buffer) ftWordsF = new Float32Array(w.buffer);
    return ftWordsF;
  };
  const ftSave = () => {
    const s = glState;
    const v = ftSaved;
    v.program = s.program;
    v.vao = s.vao;
    v.arrayBuffer = s.arrayBuffer;
    v.uniformBuffer = s.uniformBuffer;
    v.activeTexture = s.activeTexture;
    v.drawFramebuffer = s.drawFramebuffer;
    for (let i = 0; i < 4; i++) {
      v.viewport[i] = s.viewport[i];
      v.colorMask[i] = s.colorMask[i];
      v.blendFunc[i] = s.blendFunc[i];
    }
    v.blendEquation[0] = s.blendEquation[0];
    v.blendEquation[1] = s.blendEquation[1];
    v.depthTest = s.caps.get(gl.DEPTH_TEST) === true;
    v.cull = s.caps.get(gl.CULL_FACE) === true;
    v.blend = s.caps.get(gl.BLEND) === true;
    v.scissor = s.caps.get(gl.SCISSOR_TEST) === true;
    v.polygonOffset = s.caps.get(gl.POLYGON_OFFSET_FILL) === true;
    v.depthFunc = s.depthFunc;
    v.depthMask = s.depthMask;
    v.cullFace = s.cullFace;
    v.frontFace = s.frontFace;
    v.atlasTexture = s.textures.get(ft.unitAtlas) ?? null;
    v.atlasSampler = s.samplers.get(ft.unitAtlas) ?? null;
    v.lightTexture = s.textures.get(ft.unitLight) ?? null;
    v.lightSampler = s.samplers.get(ft.unitLight) ?? null;
  };
  const ftRestore = () => {
    const v = ftSaved;
    gl.bindVertexArray(v.vao);
    gl.useProgram(v.program);
    gl.bindBuffer(ARRAY_BUFFER, v.arrayBuffer);
    gl.bindBuffer(UNIFORM_BUFFER, v.uniformBuffer);
    gl.activeTexture(gl.TEXTURE0 + ft.unitAtlas);
    gl.bindTexture(TEXTURE_2D, v.atlasTexture);
    gl.bindSampler(ft.unitAtlas, v.atlasSampler);
    gl.activeTexture(gl.TEXTURE0 + ft.unitLight);
    gl.bindTexture(TEXTURE_2D, v.lightTexture);
    gl.bindSampler(ft.unitLight, v.lightSampler);
    gl.activeTexture(v.activeTexture);
    gl.bindFramebuffer(DRAW_FRAMEBUFFER, v.drawFramebuffer);
    gl.viewport(v.viewport[0], v.viewport[1], v.viewport[2], v.viewport[3]);
    if (v.depthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    if (v.cull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
    if (v.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
    if (v.scissor) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
    if (v.polygonOffset) gl.enable(gl.POLYGON_OFFSET_FILL); else gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthFunc(v.depthFunc);
    gl.depthMask(v.depthMask);
    gl.colorMask(v.colorMask[0], v.colorMask[1], v.colorMask[2], v.colorMask[3]);
    gl.cullFace(v.cullFace);
    gl.frontFace(v.frontFace);
    gl.blendFuncSeparate(v.blendFunc[0], v.blendFunc[1], v.blendFunc[2], v.blendFunc[3]);
    gl.blendEquationSeparate(v.blendEquation[0], v.blendEquation[1]);
  };

  /** Draws the visible fast-terrain sections into Minecraft's main target. */
  const ftDraw = (w, p) => {
    ftSave();
    let status = 1;
    try {
      ftUpload();
      const fb = ftFramebuffer(w[p + 1], w[p + 2]);
      if (!fb) return 1;
      gl.bindFramebuffer(DRAW_FRAMEBUFFER, fb);
      gl.viewport(0, 0, w[p + 3], w[p + 4]);
      if (!ftBindUbo(FT_UBO_PROJECTION, w[p + 11], w[p + 12], w[p + 13])
          || !ftBindUbo(FT_UBO_FOG, w[p + 14], w[p + 15], w[p + 16])
          || !ftBindUbo(FT_UBO_GLOBALS, w[p + 17], 0, w[p + 18])) {
        return 1;
      }
      gl.activeTexture(gl.TEXTURE0 + ft.unitAtlas);
      gl.bindTexture(TEXTURE_2D, get(w[p + 5]));
      gl.bindSampler(ft.unitAtlas, get(w[p + 6]));
      gl.activeTexture(gl.TEXTURE0 + ft.unitLight);
      gl.bindTexture(TEXTURE_2D, get(w[p + 9]));
      gl.bindSampler(ft.unitLight, get(w[p + 10]));
      gl.useProgram(ft.program);
      const wf = ftFloats(w);
      const matrix = ft.matrix;
      for (let i = 0; i < 16; i++) matrix[i] = wf[p + 22 + i];
      gl.uniformMatrix4fv(ft.uModelView, false, matrix);
      gl.uniform2i(ft.uTextureSize, w[p + 7], w[p + 8]);
      gl.enable(gl.DEPTH_TEST);
      // 26.2 uses reversed depth: DepthStencilState.DEFAULT is GREATER_THAN_OR_EQUAL.
      gl.depthFunc(gl.GEQUAL);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CCW);
      gl.disable(gl.BLEND);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      const sections = w[p + 38];
      let drawn = 0;
      let quads = 0;
      for (let i = 0, q = p + 39; i < sections; i++, q += 3) {
        const mesh = ft.meshes.get(ftKey(w[q], w[q + 1], w[q + 2]));
        if (!mesh || !mesh.quads) continue;
        gl.uniform3i(ft.uChunk, w[q] << 4, w[q + 1] << 4, w[q + 2] << 4);
        gl.bindVertexArray(mesh.vao);
        gl.drawElements(gl.TRIANGLES, mesh.quads * 6, gl.UNSIGNED_INT, 0);
        drawn++;
        quads += mesh.quads;
      }
      ft.stats.drawn = drawn;
      ft.stats.quads = quads;
      ft.stats.tdrawn = 0; // the translucent draws of this frame follow
      ft.stats.tquads = 0;
    } catch (error) {
      status = ftFail(String(error?.message || error));
    } finally {
      ftRestore();
    }
    return status;
  };

  /**
   * Build 24: one run of the page's translucent sections (message kind 8), in the order Java
   * sent them (back to front, between vanilla's own runs), with TRANSLUCENT_TERRAIN's state:
   * blend TRANSLUCENT + ADD, depth GEQUAL with writes, back-face culling, ALPHA_CUTOUT 0.1.
   */
  const ftTDraw = (w, p) => {
    if (!ft.tprogram) return ftFail("translucent draw without the translucent program");
    ftSave();
    let status = 1;
    try {
      ftUpload();
      const sections = w[p + 38];
      if (!sections) return 1;
      const fb = ftFramebuffer(w[p + 1], w[p + 2]);
      if (!fb) return 1;
      gl.bindFramebuffer(DRAW_FRAMEBUFFER, fb);
      gl.viewport(0, 0, w[p + 3], w[p + 4]);
      if (!ftBindUbo(FT_UBO_PROJECTION, w[p + 11], w[p + 12], w[p + 13])
          || !ftBindUbo(FT_UBO_FOG, w[p + 14], w[p + 15], w[p + 16])
          || !ftBindUbo(FT_UBO_GLOBALS, w[p + 17], 0, w[p + 18])) {
        return 1;
      }
      gl.activeTexture(gl.TEXTURE0 + ft.unitAtlas);
      gl.bindTexture(TEXTURE_2D, get(w[p + 5]));
      gl.bindSampler(ft.unitAtlas, get(w[p + 6]));
      gl.activeTexture(gl.TEXTURE0 + ft.unitLight);
      gl.bindTexture(TEXTURE_2D, get(w[p + 9]));
      gl.bindSampler(ft.unitLight, get(w[p + 10]));
      gl.useProgram(ft.tprogram);
      const wf = ftFloats(w);
      const matrix = ft.matrix;
      for (let i = 0; i < 16; i++) matrix[i] = wf[p + 22 + i];
      gl.uniformMatrix4fv(ft.tuModelView, false, matrix);
      gl.uniform2i(ft.tuTextureSize, w[p + 7], w[p + 8]);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.GEQUAL);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CCW);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(FT_BLEND[0], FT_BLEND[1], FT_BLEND[2], FT_BLEND[3]);
      gl.blendEquationSeparate(FT_FUNC_ADD, FT_FUNC_ADD);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      let drawn = 0;
      let quads = 0;
      for (let i = 0, q = p + 39; i < sections; i++, q += 4) {
        const mesh = ft.tmeshes.get(ftNum(w[q], w[q + 1], w[q + 2]));
        if (!mesh || !mesh.quads) continue; // first mesh still on the Worker (REPORT: ownership flips)
        gl.uniform3i(ft.tuChunk, w[q] << 4, w[q + 1] << 4, w[q + 2] << 4);
        gl.uniform1f(ft.tuVisibility, wf[q + 3]);
        gl.bindVertexArray(mesh.vao);
        gl.drawElements(gl.TRIANGLES, mesh.quads * 6, mesh.wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
        drawn++;
        quads += mesh.quads;
      }
      ft.stats.tdrawn += drawn;
      ft.stats.tquads += quads;
    } catch (error) {
      status = ftFail(String(error?.message || error));
    } finally {
      ftRestore();
    }
    return status;
  };

  /** One line for the ?mcweb_perf=1 overlay. */
  api.ftStats = () => {
    if (!ft.program) return ft.failed ? "fast terrain: failed (see console)" : "";
    const s = ft.stats;
    let line = `fast terrain: ${s.drawn} drawn, ${(s.quads / 1000).toFixed(0)}k quads, ${ft.meshes.size} meshes,`
      + ` queue ${ft.inflight.size + ft.ready.length}, mesh ${s.workerMs.toFixed(0)}ms/s${ft.worker ? "" : " (page)"}`;
    if (ft.tprogram) {
      line += ` | water: ${s.tdrawn} drawn, ${(s.tquads / 1000).toFixed(1)}k quads, ${ft.tmeshes.size} meshes,`
        + ` ${s.tsorts} sorts/s`;
      s.tsorts = 0;
    }
    s.workerMs = 0;
    return line;
  };

  /** Desktop format combinations WebGL2 rejects, mapped to the nearest valid one. */
  const fixTextureFormat = (internalFormat, format, type) => {
    // Unsized depth formats on desktop GL accept FLOAT/UNSIGNED_INT freely.
    if (internalFormat === 0x81A5 && type !== 0x1403 && type !== 0x1405) return { internalFormat, format, type: 0x1405 };
    if (internalFormat === 0x81A6 && type !== 0x1405) return { internalFormat, format, type: 0x1405 };
    if (internalFormat === 0x81A7) return { internalFormat: 0x8CAC, format: 0x1902, type: 0x1406 };
    return { internalFormat, format, type };
  };

  globalThis.mcWebGL = api;
})();
