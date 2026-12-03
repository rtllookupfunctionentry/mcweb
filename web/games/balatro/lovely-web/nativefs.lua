-- nativefs for the browser. On a PC, mods use nativefs (LuaJIT FFI) to reach files
-- outside LÖVE's folders. Here everything a mod can reach is LÖVE's own: the game
-- archive (with the mods in it) and the save folder. This keeps nativefs's API
-- and maps its full paths (<save folder>/Mods/...) to love.filesystem paths.
local fs = love.filesystem
local meta = require("lovely-web.meta")
local nativefs = {}

local roots = { meta.save_dir }
local real = fs.getSaveDirectory():gsub("\\", "/"):gsub("/$", "")
if real ~= meta.save_dir then roots[#roots + 1] = real end
local cwd = meta.save_dir

local function norm(p)
  local drive, rest = p:match("^(%a:)(/.*)$")
  local lead = drive or ""
  p = rest or p
  local out = {}
  for part in p:gmatch("[^/]+") do
    if part == ".." then out[#out] = nil
    elseif part ~= "." then out[#out + 1] = part end
  end
  return lead .. "/" .. table.concat(out, "/")
end
local function abs(p)
  p = tostring(p):gsub("\\", "/")
  if p:sub(1, 1) ~= "/" and not p:match("^%a:/") then p = cwd .. "/" .. p end
  return norm(p)
end
--- The love.filesystem path for a full path, or nil if it's outside what the game can see.
local function rel(p)
  if p == nil then return nil end
  local a = abs(p)
  for _, root in ipairs(roots) do
    if a == root then return "" end
    if a:sub(1, #root + 1) == root .. "/" then return a:sub(#root + 2) end
  end
  return nil
end
nativefs.toLove = rel
local outside = function(p) return nil, "Could not open " .. tostring(p) .. " (the browser version can only reach the game's own folders)" end

function nativefs.newFile(name, mode)
  local r = rel(name)
  if not r then return outside(name) end
  local f = fs.newFile(r)
  if mode then
    local ok, err = f:open(mode)
    if not ok then return nil, err end
  end
  return f
end
function nativefs.newFileData(path)
  local r = rel(path)
  if not r then return outside(path) end
  local ok, out = pcall(fs.newFileData, r)
  if ok and out then return out end
  return nil, "Could not open file " .. tostring(path)
end
function nativefs.mount(archive, mountPoint, appendToPath)
  local r = rel(archive)
  if not r then return false end
  return fs.mount(r, mountPoint, appendToPath)
end
function nativefs.unmount(archive)
  local r = rel(archive)
  if not r then return false end
  return fs.unmount(r)
end
function nativefs.read(a, b, c)
  if c ~= nil then
    local r = rel(b)
    if not r then return outside(b) end
    return fs.read(a, r, c)
  end
  if b == nil or type(b) == "number" or b == "all" then
    local r = rel(a)
    if not r then return outside(a) end
    if b == "all" then b = nil end
    local info = fs.getInfo(r, "file")
    if not info then return nil, "Could not open file " .. tostring(a) .. ". Does not exist." end
    return fs.read(r, b)
  end
  local r = rel(b)
  if not r then return outside(b) end
  return fs.read(a, r)
end
local function parentOf(r) return r:match("^(.*)/[^/]*$") end
local function writeFile(how, name, data, size)
  local r = rel(name)
  if not r then return outside(name) end
  local dir = parentOf(r)
  if dir and dir ~= "" and not fs.getInfo(dir, "directory") then fs.createDirectory(dir) end
  return fs[how](r, data, size)
end
function nativefs.write(name, data, size) return writeFile("write", name, data, size) end
function nativefs.append(name, data, size) return writeFile("append", name, data, size) end
function nativefs.lines(name)
  local r = rel(name)
  if not r then error("Could not open file " .. tostring(name)) end
  return fs.lines(r)
end
function nativefs.load(name)
  local r = rel(name)
  if not r then return outside(name) end
  local text = fs.read(r)
  if not text then return nil, "Could not open file " .. tostring(name) end
  return load(text, "@" .. tostring(name))
end
function nativefs.getWorkingDirectory() return cwd end
function nativefs.setWorkingDirectory(path)
  cwd = abs(path)
  return true
end
function nativefs.getDriveList() return { "/" } end
function nativefs.createDirectory(path)
  local r = rel(path)
  if not r then return false end
  return fs.createDirectory(r)
end
function nativefs.remove(name)
  local r = rel(name)
  if not r then return false end
  return fs.remove(r)
end
function nativefs.getDirectoryItems(dir)
  local r = rel(dir)
  if not r then return {} end
  return fs.getDirectoryItems(r)
end
local function itemsInfo(r, filtertype)
  local out = {}
  for _, name in ipairs(fs.getDirectoryItems(r)) do
    local info = fs.getInfo((r == "" and "" or r .. "/") .. name, filtertype)
    if info then info.name = name; out[#out + 1] = info end
  end
  return out
end
function nativefs.getDirectoryItemsInfo(path, filtertype)
  local r = rel(path)
  if not r then return {} end
  return itemsInfo(r, filtertype)
end
function nativefs.getInfo(path, filtertype)
  local r = rel(path)
  if not r then return nil end
  return fs.getInfo(r, filtertype) or nil
end

-- Steamodded's additions: redirects into mounted folders, and case-correct paths
local redirects = {}
function nativefs.smodsAddRedirect(realPath, lfsPath)
  if redirects[realPath] then return false, 'A redirect with path "' .. realPath .. '" already exists' end
  redirects[realPath] = lfsPath
  return true
end
local function redirected(realPath)
  if type(realPath) ~= "string" then return false end
  for p, r in pairs(redirects) do
    local sub = realPath:sub(1, #p + 1)
    if sub == p then return r end
    if sub == p .. "/" then return r .. "/" .. realPath:sub(#p + 2) end
  end
  return false
end
for _, name in ipairs({ "newFile", "unmount", "write", "append", "lines", "load", "getDirectoryItems", "getInfo", "createDirectory", "remove", "mount", "newFileData" }) do
  local mine, theirs = nativefs[name], fs[name]
  nativefs[name] = function(path, ...)
    local red = redirected(path)
    if red then return theirs(red, ...) end
    return mine(path, ...)
  end
end
do
  local mine = nativefs.getDirectoryItemsInfo
  nativefs.getDirectoryItemsInfo = function(path, ...)
    local red = redirected(path)
    if red then return itemsInfo(red, ...) end
    return mine(path, ...)
  end
  local nread = nativefs.read
  nativefs.read = function(a, b, c)
    if c ~= nil then
      local red = redirected(b)
      if red then return fs.read(a, red, c) end
    elseif b == nil or type(b) == "number" or b == "all" then
      local red = redirected(a)
      if red then return fs.read(red, b ~= "all" and b or nil) end
    else
      local red = redirected(b)
      if red then return fs.read(a, red) end
    end
    return nread(a, b, c)
  end
end
function nativefs.getNormalizedPath(path)
  if nativefs.getInfo(path) then return path end
  path = path:gsub("\\", "/"):gsub("/$", "")
  local parent = path:gsub("/[^/]*$", "")
  if parent == path or parent == "" then return path end
  parent = nativefs.getNormalizedPath(parent)
  for _, v in pairs(nativefs.getDirectoryItems(parent)) do
    if (parent .. "/" .. v):lower() == path:lower() then return parent .. "/" .. v end
  end
  return path
end

return nativefs
