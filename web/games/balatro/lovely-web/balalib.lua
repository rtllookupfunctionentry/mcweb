-- balalib in Lua. Balamod's helper library is native code (Rust, balalib 1.0.28);
-- a browser can't load it, so this does the same jobs with love.filesystem.
-- Function injection (setup_injection / inject) follows the Rust code exactly,
-- down to its comment stripping, so mods find the same text to replace.
-- Downloading mods and updating Balamod from inside the game aren't available:
-- mods are added from the launcher's Mods window instead.
local fs = love.filesystem
local balalib = { version = "1.0.28" }

function balalib.echo(s) return s end

-- ---- JSON (serde_json's shapes: Lua tables become objects, keys sorted) ----
local function encode(v)
  local t = type(v)
  if v == nil then return "null" end
  if t == "boolean" then return tostring(v) end
  if t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then error("Error: cannot serialize a non-finite number") end
    if v == math.floor(v) and math.abs(v) < 2 ^ 53 then return string.format("%d", v) end
    return string.format("%.17g", v)
  end
  if t == "string" then
    return '"' .. v:gsub('[%c"\\]', function(c)
      local named = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t", ["\b"] = "\\b", ["\f"] = "\\f" }
      return named[c] or string.format("\\u%04x", c:byte())
    end) .. '"'
  end
  if t == "table" then
    local keys = {}
    for k in pairs(v) do
      local kt = type(k)
      if kt == "string" or kt == "number" then keys[#keys + 1] = k end
    end
    local names = {}
    for _, k in ipairs(keys) do
      local name = type(k) == "number" and (k == math.floor(k) and string.format("%d", k) or tostring(k)) or k
      names[#names + 1] = { name, v[k] }
    end
    table.sort(names, function(a, b) return a[1] < b[1] end)
    local out = {}
    for _, e in ipairs(names) do
      local val = e[2]
      local vt = type(val)
      if vt == "function" or vt == "userdata" or vt == "thread" then val = nil end
      out[#out + 1] = encode(e[1]) .. ":" .. encode(val)
    end
    return "{" .. table.concat(out, ",") .. "}"
  end
  return "null"
end

local function decode(s)
  local i = 1
  local function fail(what) error("Error parsing JSON: " .. what .. " at character " .. i, 0) end
  local function ws() i = s:find("[^ \t\r\n]", i) or #s + 1 end
  local value
  local function str()
    local out = {}
    i = i + 1
    while true do
      local c = s:sub(i, i)
      if c == "" then fail("unfinished string") end
      if c == '"' then i = i + 1; break end
      if c == "\\" then
        local d = s:sub(i + 1, i + 1)
        local map = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }
        if map[d] then out[#out + 1] = map[d]; i = i + 2
        elseif d == "u" then
          local cp = tonumber(s:sub(i + 2, i + 5), 16) or fail("bad \\u escape")
          i = i + 6
          if cp >= 0xD800 and cp <= 0xDBFF and s:sub(i, i + 1) == "\\u" then
            local lo = tonumber(s:sub(i + 2, i + 5), 16)
            if lo and lo >= 0xDC00 and lo <= 0xDFFF then cp = 0x10000 + (cp - 0xD800) * 0x400 + (lo - 0xDC00); i = i + 6 end
          end
          if cp < 0x80 then out[#out + 1] = string.char(cp)
          elseif cp < 0x800 then out[#out + 1] = string.char(0xC0 + math.floor(cp / 64), 0x80 + cp % 64)
          elseif cp < 0x10000 then out[#out + 1] = string.char(0xE0 + math.floor(cp / 4096), 0x80 + math.floor(cp / 64) % 64, 0x80 + cp % 64)
          else out[#out + 1] = string.char(0xF0 + math.floor(cp / 262144), 0x80 + math.floor(cp / 4096) % 64, 0x80 + math.floor(cp / 64) % 64, 0x80 + cp % 64) end
        else fail("bad escape") end
      else
        local j = s:find('["\\]', i) or #s + 1
        out[#out + 1] = s:sub(i, j - 1)
        i = j
      end
    end
    return table.concat(out)
  end
  function value()
    ws()
    local c = s:sub(i, i)
    if c == "{" then
      local t = {}
      i = i + 1; ws()
      if s:sub(i, i) == "}" then i = i + 1; return t end
      while true do
        ws()
        if s:sub(i, i) ~= '"' then fail("expected a key") end
        local k = str()
        ws()
        if s:sub(i, i) ~= ":" then fail("expected :") end
        i = i + 1
        t[k] = value()
        ws()
        local d = s:sub(i, i)
        i = i + 1
        if d == "}" then return t end
        if d ~= "," then fail("expected , or }") end
      end
    elseif c == "[" then
      local t, n = {}, 0
      i = i + 1; ws()
      if s:sub(i, i) == "]" then i = i + 1; return t end
      while true do
        n = n + 1
        t[n] = value()
        ws()
        local d = s:sub(i, i)
        i = i + 1
        if d == "]" then return t end
        if d ~= "," then fail("expected , or ]") end
      end
    elseif c == '"' then return str()
    elseif s:sub(i, i + 3) == "true" then i = i + 4; return true
    elseif s:sub(i, i + 4) == "false" then i = i + 5; return false
    elseif s:sub(i, i + 3) == "null" then i = i + 4; return nil
    else
      local num = s:match("^-?%d+%.?%d*[eE]?[-+]?%d*", i)
      if not num or num == "" then fail("unexpected character") end
      i = i + #num
      return tonumber(num) or fail("bad number")
    end
  end
  local out = value()
  ws()
  if i <= #s then fail("trailing characters") end
  return out
end

function balalib.lua_to_json(v)
  local ok, out = pcall(encode, v)
  if not ok then error(out, 0) end
  return out
end
function balalib.json_to_lua(s) return decode(s) end

-- (the manifest's required fields are checked; other schemas are only parsed)
function balalib.validate_schema(schema, data)
  local okS, errS = pcall(decode, schema)
  if not okS then return "Error parsing schema: " .. tostring(errS) end
  local okD, d = pcall(decode, data)
  if not okD then return "Error parsing data: " .. tostring(d) end
  local missing = {}
  if type(errS) == "table" and type(errS.required) == "table" and type(d) == "table" then
    for _, k in ipairs(errS.required) do if d[k] == nil then missing[#missing + 1] = '"' .. k .. '" is a required property' end end
  end
  if #missing > 0 then return table.concat(missing, "\n") end
  return "valid"
end

-- ---- the network ----
function balalib.fetch_mods() return {} end
function balalib.need_update() return false end
function balalib.download_mod() error("Downloading mods from inside the game isn't available in the browser. Add mods from the launcher's Mods window.", 0) end
function balalib.self_update() end
function balalib.restart() require("lovely-web.runtime").restart() end

-- ---- local mods ----
local function removeTree(path)
  local info = fs.getInfo(path)
  if not info then return end
  if info.type == "directory" then for _, n in ipairs(fs.getDirectoryItems(path)) do removeTree(path .. "/" .. n) end end
  fs.remove(path)
end

local REQUIRED = { "id", "name", "version", "description", "author", "load_before", "load_after" }
local function localMod(m)
  local t = {
    id = m.id, name = m.name, enabled = m.enabled, version = m.version, description = m.description,
    author = m.author, load_before = m.load_before, load_after = m.load_after, commands = m.commands or {},
  }
  local dir = "mods/" .. m.id
  t.update = function() error("Mod not found in the repo: " .. m.id, 0) end
  t.delete = function()
    removeTree(dir)
    if fs.getInfo(dir) then error("This mod was added from the launcher. Remove it in the Mods window.", 0) end
  end
  t.save_config = function(v) local ok, err = fs.write(dir .. "/config.json", balalib.lua_to_json(v)); if not ok then error(err, 0) end end
  t.load_config = function()
    local text = fs.read(dir .. "/config.json")
    if not text then print("No config file found for mod: " .. m.id); return nil end
    return decode(text)
  end
  return t
end

function balalib.get_local_mods()
  local out = {}
  local balamodVersion = tostring(require("balamod_version"))
  local names = fs.getDirectoryItems("mods")
  table.sort(names)
  for _, folder in ipairs(names) do
    local dir = "mods/" .. folder
    if fs.getInfo(dir, "directory") and fs.getInfo(dir .. "/manifest.json", "file") and fs.getInfo(dir .. "/main.lua", "file") then
      local ok, m = pcall(decode, fs.read(dir .. "/manifest.json"))
      local why = nil
      if not ok or type(m) ~= "table" then why = "Validation error: " .. tostring(m)
      else
        for _, k in ipairs(REQUIRED) do if m[k] == nil then why = 'Validation error: "' .. k .. '" is a required property'; break end end
      end
      if not why and m.balalib_version then
        local op, v = tostring(m.balalib_version):sub(1, 1), tostring(m.balalib_version):sub(2)
        if op == ">" and v <= balalib.version then why = "Balalib version too low: " .. v .. " for mod " .. m.id
        elseif op == "<" and v >= balalib.version then why = "Balalib version too high: " .. v .. " for mod " .. m.id
        elseif op == "=" and v ~= balalib.version then why = "Balalib version does not match: " .. v .. " for mod " .. m.id end
      end
      if not why and m.min_balamod_version and balamodVersion < m.min_balamod_version then why = "Balalib version too low: " .. m.min_balamod_version .. " for mod " .. m.id end
      if not why and m.max_balamod_version and balamodVersion > m.max_balamod_version then why = "Balalib version too high: " .. m.max_balamod_version .. " for mod " .. m.id end
      if not why and m.id ~= folder then why = "Mod id in manifest.json does not match folder name: " .. m.id .. " != " .. folder end
      if why then print(why)
      else
        m.enabled = not fs.getInfo(dir .. "/disable.it")
        out[#out + 1] = localMod(m)
      end
    end
  end
  return out
end

function balalib.is_mod_present(info)
  local dir = "mods/" .. tostring(info and info.id)
  return (fs.getInfo(dir, "directory") and fs.getInfo(dir .. "/manifest.json") and fs.getInfo(dir .. "/main.lua")) and true or false
end

function balalib.sort_mods(mods)
  local list, graph, ids = {}, {}, {}
  for _, m in pairs(mods) do list[#list + 1] = m end
  for _, m in ipairs(list) do graph[m.id] = {}; ids[#ids + 1] = m.id end
  table.sort(ids)
  for _, m in ipairs(list) do
    for _, before in ipairs(m.load_before or {}) do graph[m.id][before] = true end
    for _, after in ipairs(m.load_after or {}) do
      if not graph[after] then error("called `Option::unwrap()` on a `None` value", 0) end
      graph[after][m.id] = true
    end
  end
  local sorted, visited = {}, {}
  local function visit(id)
    if visited[id] == "done" then return true end
    if visited[id] == "busy" then return false end
    if not graph[id] then error("called `Option::unwrap()` on a `None` value", 0) end
    visited[id] = "busy"
    local next = {}
    for b in pairs(graph[id]) do next[#next + 1] = b end
    table.sort(next)
    for _, b in ipairs(next) do if not visit(b) then return false end end
    sorted[#sorted + 1] = id
    visited[id] = "done"
    return true
  end
  for _, id in ipairs(ids) do if not visited[id] then visit(id) end end
  local out = {}
  for i, id in ipairs(sorted) do
    for _, m in ipairs(list) do
      if m.id == id then m.order = #list - i + 1; out[id] = m; break end
    end
  end
  return out
end

-- ---- injection (core.rs + utils.rs) ----
local function isWs(c) return c == " " or c == "\t" or c == "\n" or c == "\r" or c == "\v" or c == "\f" end
local function minify(code)
  -- remove_comments, char for char
  local res, n, i = {}, #code, 1
  local inString, inBlock = false, false
  while i <= n do
    local ch = code:sub(i, i)
    i = i + 1
    local skipPush = false
    if ch == '"' or ch == "'" then
      inString = not inString
      res[#res + 1] = ch
      skipPush = true
    elseif not inString then
      if not inBlock and ch == "-" and code:sub(i, i) == "-" then
        i = i + 1
        if code:sub(i, i) == "[" then
          i = i + 1
          if code:sub(i, i) == "[" then
            i = i + 1
            inBlock = true
            skipPush = true
          end
        else
          while i <= n do
            local c = code:sub(i, i)
            i = i + 1
            if c == "\n" then res[#res + 1] = "\n"; break end
          end
          skipPush = true
        end
      end
      if not skipPush and inBlock and ch == "]" and code:sub(i, i) == "]" then
        i = i + 1
        inBlock = false
        skipPush = true
      end
    end
    if not skipPush and not inBlock then res[#res + 1] = ch end
  end
  local noComments = table.concat(res)
  -- minimize_whitespace
  local out, lastWs = {}, false
  inString = false
  for k = 1, #noComments do
    local ch = noComments:sub(k, k)
    if ch == '"' or ch == "'" then inString = not inString end
    if inString then out[#out + 1] = ch
    elseif isWs(ch) then
      if not lastWs then out[#out + 1] = " "; lastWs = true end
    else
      out[#out + 1] = ch
      lastWs = false
    end
  end
  return table.concat(out)
end
balalib.minify_lua = minify

local function extract(code)
  local fns = {}
  local inside, name, body = false, nil, {}
  for line in (code .. "\n"):gmatch("([^\n]*)\n") do
    if inside then
      body[#body + 1] = line
      if line:match("^end%s*$") then
        inside = false
        fns[name] = table.concat(body, "\n")
        body = {}
      end
    else
      local fname = line:match("^function%s+([%w_:]+)%s*%(.-%)")
      if fname then name = fname; body[#body + 1] = line; inside = true end
    end
  end
  return fns
end

function balalib.setup_injection()
  if game_state then print("Already injected"); return end
  local state = {}
  local ok, paths = pcall(require, "balalib-files")
  for _, path in ipairs(ok and paths or {}) do
    local text = fs.read(path)
    if text then
      local file = {}
      for fname, code in pairs(extract(text)) do
        if code:find("\n", 1, true) then code = minify(code) end
        file[fname] = code
      end
      state[(path:gsub("%.lua", ""))] = file
    end
  end
  game_state = state
end

local function replacePlain(s, find, repl)
  local out, at = {}, 1
  while true do
    local a, b = s:find(find, at, true)
    if not a then break end
    out[#out + 1] = s:sub(at, a - 1)
    out[#out + 1] = repl
    at = b + 1
    if find == "" then break end
  end
  out[#out + 1] = s:sub(at)
  return table.concat(out)
end

function balalib.inject(file, fn, find, insert)
  insert = minify(insert)
  find = minify(find)
  local code = game_state and game_state[file] and game_state[file][fn]
  if type(code) ~= "string" then error("error converting Lua nil to String", 0) end
  if code:find(find, 1, true) then
    local new = replacePlain(code, find, insert)
    game_state[file][fn] = new
    local f, err = loadstring("pcall(function() " .. new .. " end)")
    if not f then error(err, 0) end
    f()
    return
  end
  error("Code not found", 0)
end

if G and G.VERSION then G.VERSION = G.VERSION .. "\nBalalib " .. balalib.version end

return balalib
