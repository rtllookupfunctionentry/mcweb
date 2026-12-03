// Builds a Balatro game file (.balatrogame) for the MC-Web page from the player's
// own copy of the game (Windows). Nothing of the game is downloaded, uploaded or
// kept anywhere but this PC. The game file is a private copy for the person who
// built it: never publish or host it.
//
//   node tools/balatro/build.mjs [--game DIR] [--out FILE] [--home DIR]
//
// --game   the game folder with Balatro.exe (default: searched in Downloads & Steam)
// --out    where the game file goes (default: Downloads\Balatro_<build>.balatrogame)
// --home   where the love.js engine download is kept (default: %USERPROFILE%\.mcweb\balatro)
//
// Balatro is a LÖVE 11.x game: Balatro.exe has the .love zip appended to the end.
// The browser runs that .love on the official love.js 11.4 compat WebGL 2 engine
// (no SharedArrayBuffer required). Two small web-compat edits are applied:
//   - love.js: per-account IDBFS prefix (globalThis.BALATRO_DB) so each MC-Web
//     account on a device keeps its own profiles and runs.
//   - game.love: conf.lua sets a resizable 1280x720 window + identity, and main.lua
//     runs Balatro's save_manager and sound_manager synchronously on the main thread
//     when running on Web (since love.js compat is single-threaded).
//
// Game file layout before gzip (the page's install worker reads the same):
//   "BALATRO1" | u32 LE header length | header JSON | entry bytes, in order
// header = { format: 1, game: "balatro", id, version, build: { number }, entries: [{ path, bytes }] }
// entries: love.js, love.wasm, game.love
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip, deflateRawSync, inflateRawSync } from "node:zlib";

const GAME_FILE_BUILD = 3;
const ENGINE_URL = "https://registry.npmjs.org/love.js/-/love.js-11.4.1.tgz";
const DB_FROM = "indexedDB().open(name,IDBFS.DB_VERSION)";
const DB_TO = 'indexedDB().open((globalThis.BALATRO_DB||"")+name,IDBFS.DB_VERSION)';
export const GAME_FILE_MAGIC = "BALATRO1";

const args = process.argv.slice(2);
const value = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const HOME = path.resolve(value("--home") || path.join(process.env.MCWEB_HOME || path.join(os.homedir(), ".mcweb"), "balatro"));
const say = (text) => console.log(`balatro: ${text}`);
function fail(text) {
	console.error(`balatro: ${text}`);
	process.exit(1);
}

// ---- locate Balatro.exe ----
function steamLibraries() {
	const roots = ["C:\\Program Files (x86)\\Steam", "C:\\Program Files\\Steam"];
	const out = new Set();
	for (const root of roots) {
		const vdf = path.join(root, "steamapps", "libraryfolders.vdf");
		if (!fs.existsSync(vdf)) continue;
		out.add(root);
		for (const m of fs.readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) out.add(m[1].replace(/\\\\/g, "\\"));
	}
	return [...out];
}
function findGame() {
	const given = value("--game");
	const tries = [];
	if (given) {
		tries.push(given, path.join(given, "game"));
	} else {
		for (const lib of steamLibraries()) tries.push(path.join(lib, "steamapps", "common", "Balatro"));
		const dl = path.join(os.homedir(), "Downloads");
		if (fs.existsSync(dl)) {
			for (const name of fs.readdirSync(dl)) {
				if (/balatro/i.test(name)) {
					const p = path.join(dl, name);
					tries.push(p, path.join(p, "game"), path.join(p, name, "game"));
				}
			}
		}
	}
	for (const dir of tries) if (fs.existsSync(path.join(dir, "Balatro.exe"))) return dir;
	fail(given ? `no Balatro.exe in ${given}` : "Balatro wasn't found. Pass --game \"C:\\path\\to\\Balatro\".");
}

// ---- minimal zip reader/writer for .love (handles SFX zip appended to Balatro.exe) ----
function readZip(buf) {
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
	}
	if (eocd < 0) fail("Balatro.exe doesn't contain a .love zip archive");
	const cdSize = buf.readUInt32LE(eocd + 12);
	const cdOff = buf.readUInt32LE(eocd + 16);
	const count = buf.readUInt16LE(eocd + 10);
	// SFX prefix offset (distance between recorded CD offset and actual CD start in file)
	const sfxBase = (eocd - cdSize) - cdOff;
	const entries = [];
	let p = eocd - cdSize;
	for (let i = 0; i < count; i++) {
		if (buf.readUInt32LE(p) !== 0x02014b50) fail("damaged .love zip directory");
		const method = buf.readUInt16LE(p + 10);
		const crc = buf.readUInt32LE(p + 16);
		const csize = buf.readUInt32LE(p + 20);
		const usize = buf.readUInt32LE(p + 24);
		const nlen = buf.readUInt16LE(p + 28);
		const xlen = buf.readUInt16LE(p + 30);
		const clen = buf.readUInt16LE(p + 32);
		const lho = buf.readUInt32LE(p + 42) + sfxBase;
		const name = buf.toString("utf8", p + 46, p + 46 + nlen);
		const lhNlen = buf.readUInt16LE(lho + 26);
		const lhXlen = buf.readUInt16LE(lho + 28);
		const dataStart = lho + 30 + lhNlen + lhXlen;
		const raw = buf.subarray(dataStart, dataStart + csize);
		entries.push({ name, method, crc, csize, usize, raw });
		p += 46 + nlen + xlen + clen;
	}
	return entries;
}

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		t[i] = c >>> 0;
	}
	return t;
})();
function crc32(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function writeZip(entries) {
	const locals = [];
	const centrals = [];
	let offset = 0;
	for (const e of entries) {
		const nameBuf = Buffer.from(e.name, "utf8");
		const lh = Buffer.alloc(30);
		lh.writeUInt32LE(0x04034b50, 0);
		lh.writeUInt16LE(20, 4);
		lh.writeUInt16LE(0, 6);
		lh.writeUInt16LE(e.method, 8);
		lh.writeUInt32LE(e.crc >>> 0, 14);
		lh.writeUInt32LE(e.csize, 18);
		lh.writeUInt32LE(e.usize, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		lh.writeUInt16LE(0, 28);
		locals.push(lh, nameBuf, e.raw);

		const ch = Buffer.alloc(46);
		ch.writeUInt32LE(0x02014b50, 0);
		ch.writeUInt16LE(20, 4);
		ch.writeUInt16LE(20, 6);
		ch.writeUInt16LE(0, 8);
		ch.writeUInt16LE(e.method, 10);
		ch.writeUInt32LE(e.crc >>> 0, 16);
		ch.writeUInt32LE(e.csize, 20);
		ch.writeUInt32LE(e.usize, 24);
		ch.writeUInt16LE(nameBuf.length, 28);
		ch.writeUInt32LE(offset, 42);
		centrals.push(ch, nameBuf);

		offset += 30 + nameBuf.length + e.csize;
	}
	const cdBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cdBuf, eocd]);
}

// Single-threaded Web shim for love.js compat: runs Balatro's save_manager and
// sound_manager synchronously on the main thread when love.system.getOS() == 'Web'.
const WEB_SHIM = `-- mcweb love.js single-thread shim (runs save_manager & sound_manager on main thread)
if love and love.system and love.system.getOS() == 'Web' then
  -- Browser handles fullscreen; SDL2 fullscreen breaks Emscripten canvas sizing
  -- and installs a deferred click-to-fullscreen trap.
  for _, fname in ipairs({ 'setMode', 'updateMode' }) do
    local f = love.window[fname]
    love.window[fname] = function(w, h, fl)
      if type(fl) == 'table' then fl.fullscreen = false; fl.fullscreentype = nil end
      return f(w, h, fl)
    end
  end
  -- The browser paces frames itself; love.timer.sleep inside love.run stalls love.js.
  if love.timer then love.timer.sleep = function() end end

  -- PUC Lua 5.1 converts random seeds to integers. Balatro's seeds are
  -- fractions below 1, so every retry otherwise picks from the same RNG state.
  local randomseed = math.randomseed
  math.randomseed = function(seed)
    if type(seed) == 'number' and seed > 0 and seed < 1 then
      seed = math.floor(seed * 2147483648)
    end
    return randomseed(seed)
  end

  -- love.js runs PUC Lua 5.1, not LuaJIT: provide jit + LuaJIT's bit module (signed int32 results).
  jit = jit or { arch = 'wasm', os = 'Web', version = 'Lua 5.1', status = function() return false end, on = function() end, off = function() end, flush = function() end }
  if not pcall(require, 'bit') then
    local M32 = 4294967296
    local function u32(x) return math.floor(x) % M32 end
    local function tobit(x) x = u32(x); if x >= 2147483648 then x = x - M32 end; return x end
    local function bitop(a, b, f)
      a, b = u32(a), u32(b)
      local r, p = 0, 1
      for _ = 1, 32 do
        local x, y = a % 2, b % 2
        if f(x, y) then r = r + p end
        a, b, p = (a - x) / 2, (b - y) / 2, p * 2
      end
      return tobit(r)
    end
    local B = {}
    B.tobit = tobit
    B.bnot = function(a) return tobit(M32 - 1 - u32(a)) end
    B.band = function(a, b, ...) local r = bitop(a, b, function(x, y) return x == 1 and y == 1 end); if ... then return B.band(r, ...) end; return r end
    B.bor = function(a, b, ...) local r = bitop(a, b, function(x, y) return x == 1 or y == 1 end); if ... then return B.bor(r, ...) end; return r end
    B.bxor = function(a, b, ...) local r = bitop(a, b, function(x, y) return x ~= y end); if ... then return B.bxor(r, ...) end; return r end
    B.lshift = function(a, n) return tobit(u32(a) * 2 ^ (n % 32)) end
    B.rshift = function(a, n) return tobit(math.floor(u32(a) / 2 ^ (n % 32))) end
    B.arshift = function(a, n) return tobit(math.floor(tobit(a) / 2 ^ (n % 32))) end
    B.rol = function(a, n) n = n % 32; return B.bor(B.lshift(a, n), B.rshift(a, 32 - n)) end
    B.ror = function(a, n) n = n % 32; return B.bor(B.rshift(a, n), B.lshift(a, 32 - n)) end
    B.bswap = function(a) a = u32(a); local b0, b1, b2, b3 = a % 256, math.floor(a / 256) % 256, math.floor(a / 65536) % 256, math.floor(a / 16777216); return tobit(((b0 * 256 + b1) * 256 + b2) * 256 + b3) end
    B.tohex = function(a, n) n = n or 8; return string.format('%0' .. n .. 'x', u32(a) % (16 ^ n)) end
    package.preload['bit'] = function() return B end
    package.loaded['bit'] = B
    bit = B
  end
  package.preload['luasteam'] = function() return nil end
  package.preload['https'] = function() return nil end
  local _channels = {}
  local function _makeChannel(name)
    if _channels[name] then return _channels[name] end
    local q = {}
    local ch = {
      _handler = nil,
      push = function(self, v)
        if self._handler and v ~= 'done' then
          local ok, err = pcall(self._handler, v)
          if not ok then print('[balatro-web] ' .. name .. ': ' .. tostring(err)) end
        else
          q[#q + 1] = v
        end
        return #q
      end,
      pop = function(self)
        if #q == 0 then return nil end
        return table.remove(q, 1)
      end,
      demand = function(self) return self:pop() end,
      peek = function(self) return q[1] end,
      getCount = function(self) return #q end,
      clear = function(self) q = {} end,
    }
    _channels[name] = ch
    return ch
  end
  love.thread = love.thread or {}
  love.thread.getChannel = _makeChannel
  love.thread.newThread = function(src)
    return {
      start = function(self, ...)
        if type(src) ~= 'string' then return end
        if src:find('http_manager') then return end
        local code = love.filesystem.read(src)
        if not code then return end
        local chName = src:find('save_manager') and 'save_request' or (src:find('sound_manager') and 'sound_request' or nil)
        if not chName then return end
        -- Convert "while true do ... local request = CHANNEL:demand() ... end" into a callable handler
        local idx = code:find('while%s+true%s+do')
        if not idx then return end
        local head = code:sub(1, idx - 1)
        local body = code:sub(idx):gsub('^while%s+true%s+do', 'return function(request)', 1)
        body = body:gsub('local%s+request%s*=%s*CHANNEL:demand%(%)', '')
        local env = setmetatable({}, { __index = _G })
        local fn, err = loadstring(head .. string.char(10) .. body, '@' .. src)
        if not fn then print('[balatro-web] compile ' .. src .. ': ' .. tostring(err)); return end
        setfenv(fn, env)
        local ok, handler = pcall(fn)
        if ok and type(handler) == 'function' then
          _makeChannel(chName)._handler = handler
        elseif not ok then
          print('[balatro-web] init ' .. src .. ': ' .. tostring(handler))
        end
      end,
      isRunning = function() return false end,
      getError = function() return nil end,
      wait = function() end,
    }
  end
end
`;

function replaceEntry(entries, name, newBuf) {
	const raw = deflateRawSync(newBuf);
	const item = { name, method: 8, crc: crc32(newBuf), csize: raw.length, usize: newBuf.length, raw };
	const idx = entries.findIndex((e) => e.name === name);
	if (idx >= 0) entries[idx] = item; else entries.push(item);
}

// ---- love.js 11.4 compat engine ----
async function ensureEngine() {
	const dir = path.join(HOME, "lovejs-11.4.1");
	const jsPath = path.join(dir, "love.js");
	const wasmPath = path.join(dir, "love.wasm");
	if (fs.existsSync(jsPath) && fs.existsSync(wasmPath)) return { jsPath, wasmPath };
	fs.mkdirSync(dir, { recursive: true });
	const tgz = path.join(HOME, "lovejs.tgz");
	if (!fs.existsSync(tgz)) {
		say("downloading love.js 11.4.1 compat engine…");
		const res = await fetch(ENGINE_URL);
		if (!res.ok) fail(`couldn't download love.js (${res.status})`);
		fs.writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
	}
	execFileSync("tar", ["-xzf", tgz, "-C", dir, "--strip-components=3", "package/src/compat/love.js", "package/src/compat/love.wasm"], { stdio: "inherit" });
	return { jsPath, wasmPath };
}

async function main() {
	const gameDir = findGame();
	const exePath = path.join(gameDir, "Balatro.exe");
	say(`reading ${exePath}`);
	const exeBuf = fs.readFileSync(exePath);
	const entries = readZip(exeBuf);

	// Patch conf.lua for resizable WebGL 2 canvas + identity
	const confEntry = entries.find((e) => e.name === "conf.lua");
	let confText = confEntry ? (confEntry.method === 8 ? inflateRawSync(confEntry.raw) : confEntry.raw).toString("utf8") : "";
	confText = confText
		.replace(/t\.window\.width\s*=\s*0/, "t.window.width = 1280")
		.replace(/t\.window\.height\s*=\s*0/, "t.window.height = 720")
		.replace(/function love\.conf\(t\)/, "function love.conf(t)\n\tt.identity = 'Balatro'\n\tt.window.resizable = true");
	replaceEntry(entries, "conf.lua", Buffer.from(confText, "utf8"));

	// Prepend single-threaded love.js shim to main.lua
	const mainEntry = entries.find((e) => e.name === "main.lua");
	if (!mainEntry) fail("Balatro.exe has no main.lua");
	const mainText = (mainEntry.method === 8 ? inflateRawSync(mainEntry.raw) : mainEntry.raw).toString("utf8");
	replaceEntry(entries, "main.lua", Buffer.from(WEB_SHIM + "\n" + mainText, "utf8"));

	// love.js is PUC Lua 5.1: `break;` (legal in LuaJIT) is a syntax error there.
	for (const e of [...entries]) {
		if (!e.name.endsWith(".lua")) continue;
		const text = (e.method === 8 ? inflateRawSync(e.raw) : e.raw).toString("latin1");
		const fixed = text.replace(/\bbreak\s*;/g, "break");
		if (fixed !== text) replaceEntry(entries, e.name, Buffer.from(fixed, "latin1"));
	}

	// WebGL compiles LÖVE shaders as GLSL ES 1.0: loop indices must start/end on
	// constant expressions, so ints used as loop bounds become `const int`.
	for (const e of [...entries]) {
		if (!/\.(fs|vs|glsl|frag|vert)$/.test(e.name)) continue;
		const text = (e.method === 8 ? inflateRawSync(e.raw) : e.raw).toString("latin1");
		let fixed = text;
		const bounds = new Set();
		for (const m of text.matchAll(/for\s*\(\s*int\s+\w+\s*=\s*-?\s*([A-Za-z_]\w*)\s*;\s*\w+\s*[<>=!]+\s*([A-Za-z_]\w*)/g)) { bounds.add(m[1]); bounds.add(m[2]); }
		for (const name of bounds) fixed = fixed.replace(new RegExp(`(^|[^\\w])int\\s+${name}\\s*=\\s*(-?\\d+)\\s*;`, "m"), `$1const int ${name} = $2;`);
		if (!fixed.endsWith("\n")) fixed += "\n";
		if (fixed !== text) replaceEntry(entries, e.name, Buffer.from(fixed, "latin1"));
	}

	const loveBuf = writeZip(entries);
	say(`packed game.love (${(loveBuf.length / 1e6).toFixed(1)} MB, ${entries.length} entries)`);

	const { jsPath, wasmPath } = await ensureEngine();
	let loveJs = fs.readFileSync(jsPath, "utf8");
	if (!loveJs.includes(DB_FROM)) fail("love.js didn't contain expected IDBFS open call");
	loveJs = loveJs.replace(DB_FROM, DB_TO);
	// Apply the same OpenAL fix as the service worker so this game file also
	// works on sites still running the older launcher.
	loveJs = loveJs.replace(
		/AL\.setSourceState\((HEAP32\[pSourceIds\+i\*4>>2\]),(411[456])\)/g,
		"AL.setSourceState(AL.currentCtx.sources[$1],$2)",
	);
	const SYNC_ANCHOR = 'window.addEventListener("beforeunload",function(event){FS.syncfs(false,function(err){if(err){Module["printErr"](err)}})})';
	if (!loveJs.includes(SYNC_ANCHOR)) fail("love.js didn't contain expected beforeunload sync hook");
	loveJs = loveJs.replace(SYNC_ANCHOR, 'Module["_syncSaves"]=function(cb){FS.syncfs(false,function(err){if(err){Module["printErr"](err)}if(cb)cb(err)})};' + SYNC_ANCHOR);
	const loveJsBuf = Buffer.from(loveJs, "utf8");
	const loveWasmBuf = fs.readFileSync(wasmPath);

	const files = [
		{ path: "love.js", data: loveJsBuf },
		{ path: "love.wasm", data: loveWasmBuf },
		{ path: "game.love", data: loveBuf },
	];
	const hash = createHash("sha256");
	for (const f of files) hash.update(f.path).update("\0").update(f.data);
	const header = {
		format: 1,
		game: "balatro",
		id: hash.digest("hex").slice(0, 16),
		version: `build ${GAME_FILE_BUILD}`,
		build: { number: GAME_FILE_BUILD, made: new Date().toISOString().slice(0, 10) },
		entries: files.map((f) => ({ path: f.path, bytes: f.data.length })),
	};
	const headerJson = Buffer.from(JSON.stringify(header));
	const lenBuf = Buffer.alloc(4);
	lenBuf.writeUInt32LE(headerJson.length);

	const outFile = path.resolve(value("--out") || path.join(os.homedir(), "Downloads", `Balatro_${GAME_FILE_BUILD}.balatrogame`));
	fs.mkdirSync(path.dirname(outFile), { recursive: true });
	const gz = createGzip({ level: 6 });
	const sink = fs.createWriteStream(outFile);
	const done = pipeline(gz, sink);
	gz.write(Buffer.from(GAME_FILE_MAGIC, "latin1"));
	gz.write(lenBuf);
	gz.write(headerJson);
	for (const f of files) gz.write(f.data);
	gz.end();
	await done;
	say(`wrote ${outFile} (${(fs.statSync(outFile).size / 1e6).toFixed(1)} MB, id ${header.id})`);
}

main().catch((e) => fail(e.stack || e.message));
