-- ACRPacenoteStudio v2: Minimal dependency-free JSON encoder & decoder for Lua 5.4

local J = {}

local esc_map = {
    ['"'] = '\\"', ['\\'] = '\\\\', ['\b'] = '\\b',
    ['\f'] = '\\f', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t',
}

local function enc_str(s)
    return '"' .. tostring(s):gsub('[%z\1-\31"\\]', function(c)
        return esc_map[c] or string.format("\\u%04x", c:byte())
    end) .. '"'
end

local function is_array(t)
    local n = 0
    for k, _ in pairs(t) do
        if type(k) ~= "number" or k < 1 or math.floor(k) ~= k then return false end
        if k > n then n = k end
    end
    return n == #t
end

local function encode_val(v, indent, level)
    local tv = type(v)
    if tv == "nil" then return "null"
    elseif tv == "boolean" then return v and "true" or "false"
    elseif tv == "number" then
        if v ~= v or v == math.huge or v == -math.huge then return "0" end
        if math.floor(v) == v and math.abs(v) < 1e14 then return string.format("%d", v) end
        return string.format("%.2f", v):gsub("(%..-)0+$", "%1"):gsub("%.$", "")
    elseif tv == "string" then return enc_str(v)
    elseif tv == "table" then
        local sp = indent and string.rep("  ", level) or ""
        local sp_in = indent and string.rep("  ", level + 1) or ""
        if is_array(v) then
            if #v == 0 then return "[]" end
            local all_prim = true
            for i = 1, #v do
                if type(v[i]) == "table" then all_prim = false break end
            end
            local items = {}
            for i = 1, #v do
                items[i] = encode_val(v[i], indent and not all_prim, level + 1)
            end
            if all_prim or not indent then return "[" .. table.concat(items, ",") .. "]" end
            return "[\n" .. sp_in .. table.concat(items, ",\n" .. sp_in) .. "\n" .. sp .. "]"
        else
            local keys = {}
            for k in pairs(v) do keys[#keys + 1] = tostring(k) end
            table.sort(keys)
            if #keys == 0 then return "{}" end
            local items = {}
            for _, k in ipairs(keys) do
                items[#items + 1] = enc_str(k) .. ":" .. (indent and " " or "") .. encode_val(v[k], indent, level + 1)
            end
            if not indent then return "{" .. table.concat(items, ",") .. "}" end
            return "{\n" .. sp_in .. table.concat(items, ",\n" .. sp_in) .. "\n" .. sp .. "}"
        end
    end
    return "null"
end

function J.encode(v, pretty)
    return encode_val(v, pretty == true, 0)
end

local unesc = {['"'] = '"', ['\\'] = '\\', ['/'] = '/', b = '\b', f = '\f', n = '\n', r = '\r', t = '\t'}

local function utf8_cp(cp)
    if cp < 0x80 then return string.char(cp) end
    if cp < 0x800 then return string.char(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F)) end
    return string.char(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F))
end

local function ws(s, i) return s:find("[^ \t\r\n]", i) or (#s + 1) end

local parse_val
local function parse_str(s, i)
    local out, j = {}, i + 1
    while true do
        local k = s:find('["\\]', j)
        if not k then error("unfinished string") end
        out[#out + 1] = s:sub(j, k - 1)
        if s:sub(k, k) == '"' then return table.concat(out), k + 1 end
        local c = s:sub(k + 1, k + 1)
        if c == "u" then
            out[#out + 1] = utf8_cp(tonumber(s:sub(k + 2, k + 5), 16) or 63)
            j = k + 6
        else
            out[#out + 1] = unesc[c] or c
            j = k + 2
        end
    end
end

function parse_val(s, i)
    i = ws(s, i)
    local c = s:sub(i, i)
    if c == "{" then
        local t = {}
        i = ws(s, i + 1)
        if s:sub(i, i) == "}" then return t, i + 1 end
        while true do
            local key
            key, i = parse_str(s, ws(s, i))
            i = ws(s, i)
            if s:sub(i, i) ~= ":" then error("expected ':' at " .. i) end
            t[key], i = parse_val(s, i + 1)
            i = ws(s, i)
            local d = s:sub(i, i)
            if d == "}" then return t, i + 1 end
            if d ~= "," then error("expected ',' at " .. i) end
            i = i + 1
        end
    elseif c == "[" then
        local t = {}
        i = ws(s, i + 1)
        if s:sub(i, i) == "]" then return t, i + 1 end
        while true do
            t[#t + 1], i = parse_val(s, i)
            i = ws(s, i)
            local d = s:sub(i, i)
            if d == "]" then return t, i + 1 end
            if d ~= "," then error("expected ',' at " .. i) end
            i = i + 1
        end
    elseif c == '"' then return parse_str(s, i)
    elseif s:sub(i, i + 3) == "true" then return true, i + 4
    elseif s:sub(i, i + 4) == "false" then return false, i + 5
    elseif s:sub(i, i + 3) == "null" then return nil, i + 4
    end
    local num = s:match("^-?%d+%.?%d*[eE]?[-+]?%d*", i)
    if not num or num == "" then error("invalid JSON at " .. i) end
    return tonumber(num), i + #num
end

function J.decode(s)
    local ok, v = pcall(parse_val, s, 1)
    if not ok then return nil, v end
    return v
end

return J
