-- The Lua side of the browser's Lovely (../lovely.js does the patching before the
-- game starts). This gives mods the `lovely` module, Lovely's module preloads,
-- the LuaJIT bits PUC Lua 5.1 lacks, and a restart that reloads the page.
local M = {}
local fs = love.filesystem
local meta = require("lovely-web.meta")
local started = false

local function readText(path)
  local s = fs.read(path)
  if not s then error("lovely-web: missing " .. tostring(path), 2) end
  return s
end

-- ---- LuaJIT / Lua 5.2 things mods count on ----
local function compat()
  local pcall0, xpcall0, load0, loadstring0, unpack0 = pcall, xpcall, load, loadstring, unpack
  -- load() with a string, a name, a mode and an environment
  load = function(chunk, name, mode, env)
    local f, err
    if type(chunk) == "string" then f, err = loadstring0(chunk, name) else f, err = load0(chunk, name) end
    if f and env ~= nil then setfenv(f, env) end
    return f, err
  end
  loadstring = function(s, name, mode, env)
    local f, err = loadstring0(s, name)
    if f and env ~= nil then setfenv(f, env) end
    return f, err
  end
  -- yields from inside pcall and xpcall (LuaJIT allows it, Lua 5.1 doesn't, and love.js yields
  -- to the browser from love.graphics.present): run the call as a coroutine of its own
  local running, create, resume, yield, status = coroutine.running, coroutine.create, coroutine.resume, coroutine.yield, coroutine.status
  -- An error from the engine itself (play/engine-fix.js) reaches Lua as "not enough memory",
  -- with the real message in a file next to it: put that back.
  local function engineMsg(msg)
    if msg ~= "not enough memory" or not io then return msg, false end
    local ok, f = pcall0(io.open, "/tmp/love-engine-error.txt", "rb")
    if not ok or not f then return msg, false end
    local text = f:read("*a"); f:close(); pcall0(os.remove, "/tmp/love-engine-error.txt")
    return (text and text ~= "") and text or msg, true
  end
  local function fixErr(ok, ...)
    if ok == false then local m = engineMsg((...)); return false, m end
    return ok, ...
  end
  local function pass(co, ok, ...)
    if not ok then return fixErr(false, ...) end
    if status(co) == "dead" then return true, ... end
    return pass(co, resume(co, yield(...)))
  end
  pcall = function(f, ...)
    if type(f) ~= "function" or not running() then return fixErr(pcall0(f, ...)) end
    local co = create(f)
    return pass(co, resume(co, ...))
  end
  -- xpcall(f, handler, args...). Inside a coroutine the handler runs after the call has
  -- stopped, so a traceback it takes shows the caller's stack, not the failed call's.
  local function xpass(co, handler, ok, ...)
    if not ok then
      local hok, out = pcall0(handler, (engineMsg((...))))
      if hok then return false, out end
      return false, "error in error handling"
    end
    if status(co) == "dead" then return true, ... end
    return xpass(co, handler, resume(co, yield(...)))
  end
  -- (Lua only calls the handler for errors raised from Lua: an engine error gets it here)
  local function xdone(handler, ok, ...)
    if ok == false then
      local m, eng = engineMsg((...))
      if eng then
        local hok, out = pcall0(handler, m)
        if hok then return false, out end
        return false, "error in error handling"
      end
    end
    return ok, ...
  end
  xpcall = function(f, handler, ...)
    local n = select("#", ...)
    if type(f) == "function" and running() then
      local co = create(f)
      return xpass(co, handler, resume(co, ...))
    end
    if n == 0 then return xdone(handler, xpcall0(f, handler)) end
    local args = { ... }
    return xdone(handler, xpcall0(function() return f(unpack0(args, 1, n)) end, handler))
  end
  -- math.log(x, base)
  local log = math.log
  math.log = function(x, base)
    if base then return log(x) / log(base) end
    return log(x)
  end
  table.unpack = table.unpack or unpack0
  table.pack = table.pack or function(...) return { n = select("#", ...), ... } end
  table.move = table.move or function(a, f, e, t, b)
    b = b or a
    if e >= f then
      if t > e or t <= f or a ~= b then
        for i = 0, e - f do b[t + i] = a[f + i] end
      else
        for i = e - f, 0, -1 do b[t + i] = a[f + i] end
      end
    end
    return b
  end
  package.preload["table.new"] = package.preload["table.new"] or function() return function() return {} end end
  package.preload["table.clear"] = package.preload["table.clear"] or function() return function(t) for k in pairs(t) do t[k] = nil end end end
  -- string.rep(s, n, sep)
  local rep = string.rep
  string.rep = function(s, n, sep)
    if sep == nil or sep == "" or n <= 1 then return rep(s, n) end
    return rep(s .. sep, n - 1) .. s
  end
  -- %s with tables, nil and booleans, as LuaJIT does
  local format = string.format
  string.format = function(f, ...)
    local ok, out = pcall0(format, f, ...)
    if ok then return out end
    local n = select("#", ...)
    local args = { ... }
    for i = 1, n do
      local t = type(args[i])
      if t ~= "string" and t ~= "number" then args[i] = tostring(args[i]) end
    end
    return format(f, unpack0(args, 1, n))
  end
  -- FFI isn't there; say so the way LuaJIT would if it were missing
  package.preload["ffi"] = nil
  package.loaded["ffi"] = nil
  -- network: nothing reaches out from the game in the browser
  local web = {
    request = function() return 0, "Web requests aren't available in the browser.", {} end,
  }
  package.preload["https"] = function() return web end
  package.loaded["https"] = nil
  -- LuaSocket: love.js turns its sockets into WebSockets, and a closed one breaks the game
  -- when it's cleaned up. Mods only use it for a debug console on the player's own PC
  -- (Steamodded tries localhost:53153), so every connection just fails.
  local function refused() return nil, "connection refused" end
  local function sock()
    local s = {}
    for _, k in ipairs({ "connect", "send", "receive", "bind", "listen", "accept", "sendto", "receivefrom", "setpeername", "setsockname", "getpeername", "getsockname" }) do s[k] = refused end
    s.settimeout = function() return 1 end
    s.setoption = function() return 1 end
    s.close = function() return 1 end
    s.shutdown = function() return 1 end
    return s
  end
  local socket = {
    _VERSION = "LuaSocket 3.0 (browser stand-in)",
    tcp = sock, tcp4 = sock, tcp6 = sock, udp = sock, udp4 = sock, udp6 = sock,
    connect = refused, bind = refused,
    gettime = function() return love.timer.getTime() end,
    sleep = function() end,
    select = function() return {}, {}, "timeout" end,
    dns = { toip = refused, tohostname = refused, gethostname = function() return "localhost" end },
  }
  package.preload["socket"] = function() return socket end
  package.preload["socket.core"] = function() return socket end
  package.loaded["socket"] = nil
  package.loaded["socket.core"] = nil
end

-- ---- Lovely's runtime patcher, for text that only exists while the game runs ----
local function trim(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end
local function wildmatch(p, s)
  local pi, si, star, mark = 1, 1, 0, 0
  local pl, sl = #p, #s
  while si <= sl do
    local pc = p:sub(pi, pi)
    if pi <= pl and pc == "*" then star = pi; pi = pi + 1; mark = si
    elseif pi <= pl and (pc == "?" or pc == s:sub(si, si)) then pi = pi + 1; si = si + 1
    elseif star > 0 then pi = star + 1; mark = mark + 1; si = mark
    else return false end
  end
  while p:sub(pi, pi) == "*" do pi = pi + 1 end
  return pi > pl
end
local function rawLines(s)
  local t = {}
  for l in s:gmatch("[^\n]*\n?") do if l ~= "" then t[#t + 1] = l end end
  return t
end
local function patternPatch(buf, p)
  local want = {}
  for l in (p.pattern .. "\n"):gmatch("([^\n]*)\n") do want[#want + 1] = trim((l:gsub("\r$", ""))) end
  if p.pattern:sub(-1) == "\n" then want[#want] = nil end
  if #want == 0 then return buf, 0 end
  local lines = rawLines(buf)
  local found = {}
  local n = 1
  while n + #want - 1 <= #lines do
    local ok = true
    for k = 1, #want do if not wildmatch(want[k], trim(lines[n + k - 1])) then ok = false; break end end
    if ok then
      found[#found + 1] = { n, p.match_indent and lines[n]:match("^[ \t]*") or "" }
      n = n + #want
    else n = n + 1 end
  end
  local hits = #found
  if hits == 0 then return buf, 0 end
  if p.times and #found > p.times then for i = #found, p.times + 1, -1 do found[i] = nil end end
  local payload = p.payload or ""
  local out, at = {}, 1
  for _, f in ipairs(found) do
    local idx, indent = f[1], f[2]
    for i = at, idx - 1 do out[#out + 1] = lines[i] end
    local pay = {}
    for l in payload:gmatch("[^\n]*\n?") do if l ~= "" then pay[#pay + 1] = indent .. l end end
    pay = table.concat(pay)
    if payload:sub(-1) ~= "\n" then pay = pay .. "\n" end
    local matched = table.concat(lines, "", idx, idx + #want - 1)
    if p.position == "before" then out[#out + 1] = pay; out[#out + 1] = matched
    elseif p.position == "after" then out[#out + 1] = matched; out[#out + 1] = pay
    else out[#out + 1] = pay end
    at = idx + #want
  end
  for i = at, #lines do out[#out + 1] = lines[i] end
  return table.concat(out), hits
end
local warned = {}
local function fallback(name, buf)
  local mine = {}
  for i, x in ipairs(meta.fallback or {}) do
    for _, t in ipairs(x.targets) do if t == name then mine[#mine + 1] = { x = x, i = i }; break end end
  end
  if #mine == 0 then return buf end
  local function rank(e) return (e.x.kind == "copy" and 0 or 1) end
  table.sort(mine, function(a, b)
    if rank(a) ~= rank(b) then return rank(a) < rank(b) end
    if rank(a) == 1 and a.x.priority ~= b.x.priority then return a.x.priority < b.x.priority end
    if rank(a) == 0 and a.x.priority ~= b.x.priority then return a.x.priority < b.x.priority end
    local ka = (a.x.kind == "regex") and 1 or 0
    local kb = (b.x.kind == "regex") and 1 or 0
    if ka ~= kb then return ka < kb end
    return a.i < b.i
  end)
  for _, e in ipairs(mine) do
    local x = e.x
    if x.kind == "copy" then
      local parts = {}
      for _, s in ipairs(x.parts or {}) do parts[#parts + 1] = s end
      if x.payload then parts[#parts + 1] = x.payload end
      for _, s in ipairs(parts) do
        if x.position == "prepend" then buf = s .. "\n" .. buf else buf = buf .. "\n" .. s end
      end
    elseif x.kind == "pattern" then
      local out, hits = patternPatch(buf, x)
      buf = out
      if hits == 0 then print("[lovely-web] a pattern patch for " .. name .. " found nothing to change") end
    elseif not warned[name] then
      -- (known shader files were worked out before the game started; this is text made while it runs)
      warned[name] = true
      print("[lovely-web] regex patches for " .. name .. " only apply to text known before the game starts")
    end
  end
  return buf
end

local vars = {}
for k, v in pairs(meta.vars or {}) do vars[k] = v end
local function interp(s)
  return (s:gsub("{{lovely:([%w_]+)}}", function(k) return vars[k] end))
end

-- ---- the `lovely` module ----
local function saveState()
  -- what the next start (a page reload) should leave out, and the vars to keep
  local function quote(s) return '"' .. tostring(s):gsub('[%c"\\]', function(c) return string.format("\\u%04x", c:byte()) end) .. '"' end
  local list = {}
  local bl = fs.read("Mods/lovely/blacklist.txt")
  if bl then
    for line in (bl .. "\n"):gmatch("([^\n]*)\n") do
      line = line:gsub("\r$", "")
      if line ~= "" and line:sub(1, 1) ~= "#" then list[#list + 1] = quote(line) end
    end
  end
  local ign = {}
  for _, d in ipairs(fs.getDirectoryItems("Mods")) do
    if fs.getInfo("Mods/" .. d .. "/.lovelyignore", "file") then ign[#ign + 1] = quote(d) end
  end
  local v = {}
  for k, x in pairs(vars) do v[#v + 1] = quote(k) .. ":" .. quote(x) end
  fs.createDirectory("lovely-web")
  return fs.write("lovely-web/next.json", "{\"blacklist\":[" .. table.concat(list, ",") .. "],\"ignored\":[" .. table.concat(ign, ",") .. "],\"vars\":{" .. table.concat(v, ",") .. "}}")
end

local lovely = {
  repo = "https://github.com/ethangreen-dev/lovely-injector",
  version = "0.10.0",
  mod_dir = meta.mod_dir,
  log_path = meta.mod_dir .. "/lovely/log",
  web = true,
}
-- love.js declares effect()/position() itself with the default precision. Steamodded's ES
-- repairs can write highp into a shader's own head (flame.fs), which then no longer matches
-- that declaration: the compile fails, and love.js raises an error that breaks the game's
-- main loop later on. Heads without precision words always match.
local function stripPrecision(s)
  for _, q in ipairs({ "highp", "mediump", "lowp" }) do s = s:gsub("%f[%w_]" .. q .. "%s+", "") end
  return s
end
local function sameHeads(code)
  if not (code:find("effect", 1, true) or code:find("position", 1, true)) then return code end
  -- a shader's own "precision X float;" would change the default for its head too
  code = code:gsub("%f[%w_]precision%s+[%w_]+%s+float%s*;", "")
  for _, fn in ipairs({ "effect", "position" }) do
    code = code:gsub("%f[%w_](%a+)(%s+vec4%s+" .. fn .. "%s*%()", function(q, rest)
      if q == "highp" or q == "mediump" or q == "lowp" then return rest:gsub("^%s+", "") end
    end)
    code = code:gsub("(vec4%s+" .. fn .. "%s*)(%b())", function(a, b) return a .. stripPrecision(b) end)
  end
  return code
end
function lovely.apply_patches(name, buf)
  name = tostring(name):gsub("^@", "")
  buf = tostring(buf)
  local out
  local list = meta.index and meta.index[name]
  if list then
    for _, e in ipairs(list) do
      if #buf == e.len and buf:sub(1, #e.head) == e.head then out = readText(e.file); break end
    end
  end
  if out == nil then out = interp(fallback(name, buf)) end
  if name == "GLSL_ES_PATCHES.fs" and type(out) == "string" then out = sameHeads(out) end
  return out
end
function lovely.reload_patches()
  saveState()
  return true
end
function lovely.set_var(k, v) vars[tostring(k)] = tostring(v); return true end
function lovely.get_var(k) return vars[tostring(k)] end
function lovely.remove_var(k) local v = vars[tostring(k)]; vars[tostring(k)] = nil; return v end

-- ---- module preloads ----
local loaded_now = {}
local function chunkFor(m)
  if m.builtin == "nativefs" then return function() return require("lovely-web.nativefs") end end
  if m.builtin == "nocurl" then return function() error("luajit-curl needs LuaJIT's FFI, which the browser version doesn't have") end end
  local f, err = load(readText(m.file), m.chunk)
  if not f then error(err, 0) end
  return f
end
local function preload(m)
  package.preload[m.name] = function(...)
    if loaded_now[m.name] ~= nil then return loaded_now[m.name] end
    return chunkFor(m)(...)
  end
end
local function evaluate(m)
  local ok, out = pcall(chunkFor(m))
  if not ok then error("An error occured evaluating a load_now module:\n\nError: " .. tostring(out), 0) end
  loaded_now[m.name] = out
  package.preload[m.name] = function() return out end
end

--- Runs the load_now modules that go before `names` (a file that isn't main.lua).
function M.now(names)
  for _, name in ipairs(names) do
    for _, m in ipairs(meta.modules) do
      if m.name == name and m.load_now and loaded_now[m.name] == nil then evaluate(m) end
    end
  end
end

--- Reloads the page (the browser's version of a restart). The page does it when it sees this line.
function M.restart()
  pcall(saveState)
  print("[lovely-web] restart")
end

function M.boot()
  if started then return end
  started = true
  compat()
  package.preload["lovely"] = function() return lovely end
  package.loaded["lovely"] = nil
  for _, m in ipairs(meta.modules) do if not m.load_now then preload(m) end end
  for _, m in ipairs(meta.modules) do if m.load_now then preload(m) end end
  -- mods that bring their own (FFI) nativefs get this one
  if not package.preload["nativefs"] then package.preload["nativefs"] = function() return require("lovely-web.nativefs") end end
  fs.remove("lovely-web/next.json")
  -- every shader's effect()/position() head made to match love.js's own declaration
  -- (mods patch precision words into them, e.g. Steamodded's flame.fs fix for phones)
  if love.graphics and love.graphics.newShader then
    local newShader = love.graphics.newShader
    love.graphics.newShader = function(a, b, ...)
      if type(a) == "string" and a:find("\n", 1, true) then a = sameHeads(a) end
      if type(b) == "string" and b:find("\n", 1, true) then b = sameHeads(b) end
      return newShader(a, b, ...)
    end
  end
  -- A missing file makes love.js raise an engine error inside, even where love only returns
  -- nil and a message (love.filesystem.read). Any engine error, caught or not, quietly breaks
  -- the game's Lua later on. Mods often read config files that aren't there yet, so a missing
  -- file is answered here, the same way love answers it, before the engine is asked.
  local getInfo = fs.getInfo
  local function absent(p) return type(p) == "string" and not getInfo(p) end
  local function nofile(p) return "Could not open file " .. p .. ". Does not exist." end
  local function guard(t, k, how)
    local f = t and t[k]
    if type(f) ~= "function" then return end
    t[k] = function(...) local p = how(...); if p then return nil, nofile(p) end; return f(...) end
  end
  local function guardErr(t, k, how)
    local f = t and t[k]
    if type(f) ~= "function" then return end
    t[k] = function(...) local p = how(...); if p then error(nofile(p), 2) end; return f(...) end
  end
  local first1 = function(a) if absent(a) then return a end end
  guard(fs, "read", function(a, b) local p = (a == "string" or a == "data") and b or a; if absent(p) then return p end end)
  guard(fs, "load", first1)
  guardErr(fs, "lines", first1)
  guardErr(fs, "newFileData", function(a, ...) if select("#", ...) == 0 and absent(a) then return a end end)
  guardErr(love.graphics, "newImage", first1)
  guardErr(love.graphics, "newFont", first1)
  guardErr(love.image, "newImageData", first1)
  guardErr(love.audio, "newSource", first1)
  guardErr(love.sound, "newSoundData", first1)
  local quit = love.event.quit
  love.event.quit = function(code, ...)
    if code == "restart" then return M.restart() end
    return quit(code, ...)
  end
  -- Lovely runs load_now modules (lowest priority first) just before main.lua
  local first = {}
  for i, m in ipairs(meta.modules) do if m.load_now and (m.before == "main.lua" or m.before == "@main.lua") then first[#first + 1] = { m = m, i = i } end end
  table.sort(first, function(a, b) if (a.m.priority or 0) ~= (b.m.priority or 0) then return (a.m.priority or 0) < (b.m.priority or 0) end return a.i < b.i end)
  for _, e in ipairs(first) do evaluate(e.m) end
end

--- Balamod's start, after the game's own main.lua (its main.patch.lua does the same on a PC).
function M.balamod()
  love.filesystem.setRequirePath(love.filesystem.getRequirePath() .. ";balamod/?.lua;balamod/?/init.lua")
  if not fs.getInfo("mods", "directory") then fs.createDirectory("mods") end
  require("patches")
end

return M
