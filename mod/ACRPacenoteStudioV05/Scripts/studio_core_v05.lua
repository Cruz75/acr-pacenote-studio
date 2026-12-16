-- ACRPacenoteStudio v0.53.0-beta: Core Engine + 3-Mode Voice Scheduler + Gapless Native Audio/HTTP Bridge
-- Completely isolated from v1, v2, and v3.
-- Uses %LOCALAPPDATA%\PacenoteStudio\ and port 47841.

local UEHelpers = require("UEHelpers")

local HERE = (debug.getinfo(1, "S").source or ""):match("^@(.*[/\\])") or ""
local JSON = dofile(HERE .. "json.lua")
local TOKENS = dofile(HERE .. "tokens.lua")

local LOCAL_APP    = os.getenv("LOCALAPPDATA") or "."
local STUDIO_DIR   = LOCAL_APP .. "\\PacenoteStudio\\" -- same for every version: NEVER put a version number here
local IPC_DIR      = STUDIO_DIR .. "ipc\\"
local PROFILES_DIR = STUDIO_DIR .. "profiles\\"

-- Embedded zero-dependency HTTP/SSE server + Gapless WinMM WAV Audio Engine + silent Edge launcher
local SRV_START = package.loadlib(HERE .. "studio_v05.dll", "studio_v05_start")
local SRV_OPEN  = package.loadlib(HERE .. "studio_v05.dll", "studio_v05_open_window")
local REC_START = package.loadlib(HERE .. "studio_v05.dll", "studio_v05_rec_start")
local REC_STOP  = package.loadlib(HERE .. "studio_v05.dll", "studio_v05_rec_stop")
-- Buttons of wheels and other devices: each one, called with true, gives it back if the button was pressed since the last call
local BUTTONS = {}
for _, action in ipairs({ "bookmark", "voice", "dellast", "bar" }) do
    BUTTONS[action] = package.loadlib(HERE .. "studio_v05.dll", "studio_v05_btn_" .. action)
end
if SRV_START then
    pcall(SRV_START)
end

local C = {}
C.VERSION      = "0.53.0-beta"
C.TAG          = "[ACRPacenoteStudio v0.53] "
C.STUDIO_DIR   = STUDIO_DIR
C.IPC_DIR      = IPC_DIR

function C.button_pressed(action)
    local fn = BUTTONS[action]
    return fn ~= nil and fn(true) == true
end
C.PROFILES_DIR = PROFILES_DIR

local function log(fmt, ...)
    print(C.TAG .. string.format(fmt, ...) .. "\n")
end
C.log = log

-- Native bridge (acrnative.dll)
local NATIVE = nil
local FN_SET_TABLE  = 0
local FN_PLAY_RANGE = 0

local SIG_SET_TABLE  = "40 53 55 56 57 41 56 41 57 48 83 EC 58 48 8B D9 4C 89 A4 24 A0 00 00 00 8B 89 80 00 00 00 48 8B"
local SIG_PLAY_RANGE = "4C 8B DC 45 89 4B 20 4D 89 43 18 49 89 53 10 49 89 4B 08 53 55 41 54 41 56 48 81 EC F8 00 00 00"

local function ensure_native()
    if NATIVE ~= nil then return NATIVE ~= false end
    local fn, err = package.loadlib(HERE .. "acrnative.dll", "acr_native")
    if not fn then
        log("Impossibile caricare acrnative.dll: %s", tostring(err))
        NATIVE = false
        return false
    end
    NATIVE = fn
    FN_SET_TABLE  = fn("find", SIG_SET_TABLE) or 0
    FN_PLAY_RANGE = fn("find", SIG_PLAY_RANGE) or 0
    log("acrnative.dll OK | SetTable=0x%X | PlayRange=0x%X", FN_SET_TABLE, FN_PLAY_RANGE)
    return true
end

-- Runtime state
C.world_addr   = nil
C.state_comp   = nil
C.audio_comp   = nil
C.table_obj    = nil
C.table_name   = nil

C.spline_comp      = nil
C.spline_len_m     = 0.0
C.spline_dir       = 1.0
C.spline_offset_cm = 0.0
C.spline_needs_pawn_check = false
C.stage_min_m      = 0.0
C.stage_max_m      = 0.0
C.spline_points    = {}

-- Recce Camera state
C.recce_cam    = nil
C.recce_active = false
C.recce_dist_m = 0.0
C.cam_mode     = "hood" -- "hood" | "roof" | "drone"
C.auto_fly_kmh = 0.0

-- Notes & Profile state
C.notes          = {}
C.stock_backup   = {}
C.bookmarks      = {}
C.active_profile = "Stock"
C.dirty          = false
C.saved_sig      = nil       -- signature of the notes as last saved/loaded: anything else is an unsaved change
C.custom_active  = false
-- Messages shown to the player: English in the game, key and values for the editor, that translates them
local MODE_NAMES = { native = "Game Voice", hybrid = "Hybrid", custom = "100% Custom" }
function C.say(key, text, args)
    args = args or {}
    C.status_key, C.status_args = key, args
    C.last_status = (text:gsub("{(%w+)}", function(name)
        local v = args[name]
        if v == nil then return "{" .. name .. "}" end
        if name == "mode" then return MODE_NAMES[v] or v end
        if type(v) == "table" then return TOKENS.format_tokens(v) end
        return tostring(v)
    end))
end
C.say("mod.waiting", "Waiting for a special stage...")

-- V0.5 Voice Engine & UI settings
C.voice_mode      = "native" -- "native" | "hybrid" | "custom"
C.voice_pack      = ""       -- Selected Universal Voice Pack name
C.timing_mode     = "normal" -- "early" | "normal" | "late"
C.timing_speed    = 100      -- km/h used to turn the early/late seconds into meters
C.start_m         = nil      -- where the car waits for the start (known once it has been still for a second)
C.custom_volume   = 1.0      -- 0.0 .. 2.0
C.audio_device_id = -1       -- -1 = Windows Default
C.hud_badge_pos   = "bl"     -- "bl" | "tl" | "tr" | "br" | "off"

-- Load persisted UI preferences (e.g. HUD badge corner)
do
    local fh = io.open(STUDIO_DIR .. "ui_prefs.json", "rb")
    if fh then
        local raw = fh:read("*a")
        fh:close()
        local prefs = raw and JSON.decode(raw) or nil
        if prefs and type(prefs.hud_badge_pos) == "string" then
            C.hud_badge_pos = prefs.hud_badge_pos
        end
    end
end

-- V3 Live Driving Audio Scheduler state
-- Monotonic non-wrapping seq (> 150,000,000, fits in signed 32-bit LONG for decades!)
C.audio_seq            = 150000000 + ((os.time() or 1) % 100000000) * 10
C.last_game_note_end   = nil -- tracks UPacenoteStateHandler + 0x84 (exact 0-based exclusive end index!)
C.sync_game_end_until  = 0.0 -- settle window after SetTable/OnRespawn/reload so past notes NEVER refire
C.prev_vel_m           = nil
C.prev_vel_t           = nil
C.smooth_speed_kmh     = 0.0
C.pending_hybrid_clips = {}  -- array of clip refs waiting for FMOD co-driver to finish
C.pending_hybrid_until = 0.0 -- minimum os.clock() wait before flushing (lets FMOD start)
C.pending_hybrid_max   = 0.0 -- maximum os.clock() wait so hybrid clips NEVER stall forever

-- IPC counters (seed last_cmd_seq from any stale cmd.json on disk WITHOUT executing it!)
C.stage_rev    = 0
C.live_seq     = 0
C.last_cmd_seq = -1
do
    local fh = io.open(IPC_DIR .. "cmd.json", "rb")
    if fh then
        local raw = fh:read("*a")
        fh:close()
        local old = raw and JSON.decode(raw) or nil
        if old and type(old.seq) == "number" then
            C.last_cmd_seq = old.seq
        end
    end
end

local function is_custom_token(tk)
    return type(tk) == "string" and tk:sub(1, 7) == "Custom:"
end

-- The game can hand back a token name in another case (e.g. "AND"): FName ignores case, our catalog does not
local CANON_TOKEN = {}
for id in pairs(TOKENS.LABELS) do CANON_TOKEN[id:lower()] = id end

local function notes_sig(list)
    local out = {}
    for i, n in ipairs(list or {}) do
        out[i] = string.format("%.1f|%.1f|%s|%s|%s|%s", tonumber(n.at) or 0, tonumber(n.len) or 40,
            table.concat(n.tokens or {}, " "), tostring(n.link == true), n.custom_audio or "", n.desc or "")
    end
    return table.concat(out, "\n")
end

-- What a profile keeps besides the notes: the badge marks a profile that no longer plays as it was saved
local function settings_sig()
    return table.concat({ C.voice_mode, C.voice_mode == "native" and "" or C.voice_pack, C.timing_mode,
        C.timing_mode == "normal" and "" or tostring(C.timing_speed + 0.0) }, "|")
end
local STOCK_SETTINGS = "native||normal|"

local function deep_copy_notes(list)
    local out = {}
    for i, n in ipairs(list or {}) do
        local tks = {}
        for j, tk in ipairs(n.tokens or {}) do tks[j] = CANON_TOKEN[tk:lower()] or tk end
        out[i] = {
            at = tonumber(n.at) or 0.0,
            len = tonumber(n.len) or 40.0,
            tokens = tks,
            link = n.link == true,
            desc = n.desc or "",
            custom_audio = (type(n.custom_audio) == "string" and #n.custom_audio > 0) and n.custom_audio or nil,
            loc = n.loc and { X = tonumber(n.loc.X) or 0, Y = tonumber(n.loc.Y) or 0, Z = tonumber(n.loc.Z) or 0 } or nil,
        }
    end
    return out
end

local function safe_name(obj)
    if not (obj and obj:IsValid()) then return nil, nil end
    local ok, full = pcall(function() return obj:GetFullName() end)
    if not ok or not full then return nil, nil end
    return (full:match("([^%.%/]+)$") or full), full
end

local function fname_to_str(fn)
    if type(fn) == "string" then return fn end
    local ok, s = pcall(function() return fn:ToString() end)
    return (ok and type(s) == "string") and s or tostring(fn)
end

local function write_file_safe(path, content)
    local tmp = path .. ".tmp"
    local fh = io.open(tmp, "wb")
    if fh then
        fh:write(content)
        fh:close()
        os.remove(path)
        local ok = os.rename(tmp, path)
        if ok then return true end
    end
    local fh2 = io.open(path, "wb")
    if not fh2 then return false end
    fh2:write(content)
    fh2:close()
    return true
end

local function read_file_safe(path)
    local fh = io.open(path, "rb")
    if not fh then return nil end
    local s = fh:read("*a")
    fh:close()
    return s
end

local function sanitize_id(s)
    return tostring(s or "default"):gsub("[^%w_%-]", "_")
end

local function profile_file(tname, pname)
    return PROFILES_DIR .. sanitize_id(tname) .. "__" .. sanitize_id(pname) .. ".json"
end

local function active_map_path()
    return STUDIO_DIR .. "active_profiles.json"
end

local function read_active_map()
    local s = read_file_safe(active_map_path())
    if not s then return {} end
    return JSON.decode(s) or {}
end

local function set_active_profile_record(tname, pname)
    if not tname then return end
    local m = read_active_map()
    m[tname] = pname
    write_file_safe(active_map_path(), JSON.encode(m, true))
end

-- ==================== DATA OF THE VERSIONS WITH A FOLDER EACH (up to 0.43.0) ====================
-- The DLL has already copied profiles, audio, packs and settings (migrate_old_data). These two files hold every
-- stage, so they are merged: the newest version wins, but "Stock" or an empty list does not hide what only an
-- older version had. Nothing happens once the file exists.
do
    local OLD_DATA = { "V043", "V042", "V041", "V04" } -- newest first
    local function old_dir(v) return LOCAL_APP .. "\\ACRPacenoteStudio" .. v .. "\\" end
    local function merge_old(name, better)
        if read_file_safe(STUDIO_DIR .. name) then return end
        local out, any = {}, false
        for i, v in ipairs(OLD_DATA) do
            local s = read_file_safe(old_dir(v) .. name)
            local ok, d = pcall(JSON.decode, s or "")
            if s and ok and type(d) == "table" then
                for stage, val in pairs(d) do
                    if type(stage) == "string" and (out[stage] == nil or better(stage, out[stage], val, i)) then
                        out[stage], any = val, true
                    end
                end
            end
        end
        if any then write_file_safe(STUDIO_DIR .. name, JSON.encode(out, true)) end
    end

    merge_old("active_profiles.json", function(stage, have, old, i)
        if have ~= "Stock" or type(old) ~= "string" or old == "Stock" then return false end
        for j = 1, i - 1 do -- a newer version had this profile too: "Stock" was a choice
            if read_file_safe(old_dir(OLD_DATA[j]) .. "profiles\\" .. sanitize_id(stage) .. "__" .. sanitize_id(old) .. ".json") then
                return false
            end
        end
        return true
    end)
    merge_old("bookmarks.json", function(_, have, old)
        return type(have) == "table" and #have == 0 and type(old) == "table" and #old > 0
    end)
end

-- ==================== BOOKMARKS ====================
-- Kept per stage in bookmarks.json and written at every change: they do not depend on the profile,
-- and leaving the stage does not lose them. Each one: { id, m, text, audio = "custom:Segnalibro_..." }

local BM_FILE = STUDIO_DIR .. "bookmarks.json"
local bm_count = 0
C.bm_store = {}
do
    local s = read_file_safe(BM_FILE)
    local d = s and JSON.decode(s) or nil
    if type(d) == "table" then C.bm_store = d end
end

local function save_bookmarks()
    if not write_file_safe(BM_FILE, JSON.encode(C.bm_store, false)) then
        C.say("mod.bm.notSaved", "Bookmarks not saved to disk!")
    end
end

local function new_bookmark(m, text, audio)
    bm_count = bm_count + 1
    return {
        id = string.format("%d_%d%03d", os.time(), bm_count, math.random(0, 999)),
        m = math.floor((tonumber(m) or 0) + 0.5),
        text = type(text) == "string" and text or "",
        audio = type(audio) == "string" and #audio > 0 and audio or nil,
    }
end

-- Bookmarks of a stage. Profiles made before bookmarks.json hold their own: taken once, only if the stage has none yet
local function open_bookmarks(tname, from_profile)
    local list = C.bm_store[tname]
    if type(list) ~= "table" then
        list = {}
        for _, b in ipairs(type(from_profile) == "table" and from_profile or {}) do
            local label = b.text or b.label or ""
            if label:match("^Segnalibro @ ") then label = "" end
            list[#list + 1] = new_bookmark(b.m, label, b.audio)
        end
        if #list > 0 then
            C.bm_store[tname] = list
            save_bookmarks()
        end
    end
    C.bookmarks = list
end

local function find_bookmark(list, id)
    for i, b in ipairs(list or {}) do
        if b.id == id then return b, i end
    end
end

-- Only the recordings made for a bookmark are ours to delete
local function delete_bookmark_audio(ref)
    local name = type(ref) == "string" and ref:match("^custom:(Segnalibro_[%w_%-]+)$")
    if name then os.remove(STUDIO_DIR .. "audio\\" .. name .. ".wav") end
end

function C.add_bookmark(dist_m, text)
    if not C.table_name then
        C.say("mod.bm.noStage", "Bookmark: enter a special stage first.")
        C.flash = { txt = "ENTER A STAGE FIRST", till = os.clock() + 2.0 }
        return nil
    end
    dist_m = dist_m or C.get_active_distance_m()
    if not dist_m then
        C.say("mod.bm.noPos", "Bookmark: position not known yet.")
        C.flash = { txt = "POSITION NOT KNOWN YET", till = os.clock() + 2.0 }
        return nil
    end
    local b = new_bookmark(dist_m, text)
    C.bookmarks[#C.bookmarks + 1] = b
    C.bm_store[C.table_name] = C.bookmarks
    save_bookmarks()
    C.say("mod.bm.added", "Bookmark added at {m}m", { m = b.m })
    C.flash = { txt = string.format("BOOKMARK %dm", b.m), till = os.clock() + 2.0 }
    C.publish_stage()
    return b
end

function C.update_bookmark(id, text, audio)
    local b = find_bookmark(C.bookmarks, id)
    if not b then return end
    if type(text) == "string" then b.text = text end
    if type(audio) == "string" then
        if b.audio ~= audio then delete_bookmark_audio(b.audio) end
        b.audio = #audio > 0 and audio or nil
    end
    save_bookmarks()
    C.publish_stage()
end

function C.delete_bookmark(id)
    local b, i = find_bookmark(C.bookmarks, id)
    if not b then return end
    table.remove(C.bookmarks, i)
    delete_bookmark_audio(b.audio)
    save_bookmarks()
    C.say("mod.bm.deleted", "Bookmark at {m}m deleted", { m = b.m })
    C.publish_stage()
end

function C.delete_last_bookmark()
    local b = C.bookmarks[#C.bookmarks]
    if b then
        C.delete_bookmark(b.id)
        C.flash = { txt = string.format("DELETED %dm", b.m), till = os.clock() + 2.0 }
    else
        C.say("mod.bm.none", "No bookmark on this stage.")
        C.flash = { txt = "NO BOOKMARKS", till = os.clock() + 2.0 }
    end
end

function C.clear_bookmarks()
    for _, b in ipairs(C.bookmarks) do delete_bookmark_audio(b.audio) end
    C.bookmarks = {}
    if C.table_name then C.bm_store[C.table_name] = C.bookmarks end
    save_bookmarks()
    C.say("mod.bm.cleared", "Bookmarks of this stage deleted")
    C.publish_stage()
end

-- Voice note: first press = bookmark here + recording, second press = end. The DLL records, the game never waits.
C.REC_MAX_S = 20
local REC_ERR = IPC_DIR .. "rec_error.txt"

function C.toggle_voice_bookmark()
    local r = C.rec
    if r then
        if not r.stopping then
            r.stopping = os.clock()
            pcall(REC_STOP)
        end
        return
    end
    if not (REC_START and REC_STOP) then
        C.say("mod.rec.noDll", "Voice note not available: studio_v05.dll is out of date.")
        return
    end
    local b = C.add_bookmark()
    if not b then return end
    local name = "Segnalibro_" .. b.id
    os.remove(REC_ERR)
    if not write_file_safe(IPC_DIR .. "rec_name.txt", name) then
        C.say("mod.rec.notStarted", "Voice note not started.")
        return
    end
    C.flash = nil
    C.rec = { id = b.id, table = C.table_name, name = name, t0 = os.clock() }
    C.say("mod.rec.recording", "Recording a voice note at {m}m: Ctrl+F6 to stop", { m = b.m })
    pcall(REC_START)
end

local function tick_recording()
    local r = C.rec
    if not r then return end
    local now = os.clock()
    local err = read_file_safe(REC_ERR)
    if err then
        os.remove(REC_ERR)
        C.rec = nil
        C.say("mod.rec.error", "Voice note: {error}", { error = err })
        C.flash = { txt = "VOICE NOTE FAILED", till = now + 2.5 }
        C.publish_stage()
        return
    end
    local fh = io.open(STUDIO_DIR .. "audio\\" .. r.name .. ".wav", "rb")
    if fh then
        fh:close()
        C.rec = nil
        -- Through the store: the stage may have changed meanwhile
        local b = find_bookmark(C.bm_store[r.table], r.id)
        if b then
            b.audio = "custom:" .. r.name
            save_bookmarks()
            C.say("mod.rec.saved", "Voice note saved at {m}m", { m = b.m })
            C.flash = { txt = "VOICE NOTE SAVED", till = now + 2.0 }
        else
            delete_bookmark_audio("custom:" .. r.name)
        end
        C.publish_stage()
        return
    end
    if not r.stopping and now - r.t0 >= C.REC_MAX_S then
        r.stopping = now
        pcall(REC_STOP)
    elseif r.stopping and now - r.stopping > 5.0 then
        C.rec = nil
        C.say("mod.rec.noAnswer", "Voice note: no answer from the microphone.")
        C.flash = { txt = "VOICE NOTE FAILED", till = os.clock() + 2.0 }
    end
end

-- ==================== CALL TIMING ====================
-- The game calls a note when the car gets close enough to its SplineDistanceM. Early/Late move that distance
-- in the game table only: C.notes, the editor and the profiles keep the real position.

local TIMING_SEC = { early = 1.2, normal = 0.0, late = -1.0 } -- same values in map.js

-- Meters the calls are brought forward (negative = delayed)
function C.timing_shift_m()
    return (TIMING_SEC[C.timing_mode] or 0.0) * C.timing_speed / 3.6
end

local function set_timing(mode, speed)
    if TIMING_SEC[mode] then C.timing_mode = mode end
    if type(speed) == "number" then C.timing_speed = math.max(40, math.min(180, speed)) end
end

-- Distance to write in the game table. A note behind the start line would be skipped, so none is moved before it
local function game_distance(at, prev)
    local shift = C.timing_shift_m()
    if shift <= 0 then return at - shift end
    local stock = C.table_name and C.stock_backup[C.table_name]
    local floor_m = C.start_m and (C.start_m + 20.0) or (stock and stock[1] and stock[1].at) or at
    local d = math.max(math.min(at, floor_m), at - shift)
    if prev and d <= prev then d = math.min(at, prev + 1.0) end
    return d
end

-- Trigger native WinMM WAV audio playback via studio_v3.dll
function C.trigger_custom_audio(clips, interrupt, stop_only)
    C.audio_seq = C.audio_seq + 1
    local payload = {
        seq = C.audio_seq,
        interrupt = interrupt == true,
        stop = stop_only == true,
        volume = C.custom_volume or 1.0,
        deviceId = C.audio_device_id or -1,
        clips = clips or {},
    }
    write_file_safe(IPC_DIR .. "audio_play.json", JSON.encode(payload, false))
end

-- Reset live driving audio scheduler (on restart, respawn, mode change, or SetTable)
function C.reset_audio_scheduler(stop_audio)
    C.last_game_note_end   = nil
    C.sync_game_end_until  = os.clock() + 0.40
    C.pending_hybrid_clips = {}
    C.pending_hybrid_until = 0.0
    C.pending_hybrid_max   = 0.0
    if stop_audio then
        C.trigger_custom_audio({}, true, true)
    end
end

-- Check if the game's native FMOD co-driver is currently speaking or has items queued
local function is_game_codriver_speaking()
    if not ensure_native() then return false end
    local ac = C.audio_comp
    if not (ac and ac:IsValid()) then return false end
    local ok_h, ah = pcall(function() return ac.Handler end)
    if not (ok_h and ah and ah:IsValid()) then return false end
    local q_ptr = NATIVE("read", ah:GetAddress() + 0x58, 8) or 0
    if q_ptr == 0 then return false end
    local fmod_inst = NATIVE("read", q_ptr + 0x60, 8) or 0
    if fmod_inst ~= 0 then return true end
    local q_read  = NATIVE("read", q_ptr + 0x58, 4) or 0
    local q_write = NATIVE("read", q_ptr + 0x5C, 4) or 0
    return q_read ~= q_write
end

-- Spline helpers
local function spline_dist_at_world_pos(sc, pos)
    local ok, cm = pcall(function() return sc:GetDistanceAlongSplineAtLocation(pos, 1) end)
    if ok and type(cm) == "number" then return cm end
    local ok2, cm2 = pcall(function()
        local k = sc:FindInputKeyClosestToWorldLocation(pos)
        return sc:GetDistanceAlongSplineAtSplineInputKey(k)
    end)
    return (ok2 and type(cm2) == "number") and cm2 or nil
end

local function find_center_spline(st)
    local found = nil
    pcall(function()
        local sa = st.SplineActor
        if sa and sa:IsValid() and sa.CenterSpline and sa.CenterSpline:IsValid() then
            found = sa.CenterSpline
        end
    end)
    if found then return found end
    pcall(function()
        for _, a in ipairs(FindAllOf("SplinesActor") or {}) do
            local _, full = safe_name(a)
            if full and full:find("PersistentLevel", 1, true) and not full:find("Default__", 1, true) then
                if a.CenterSpline and a.CenterSpline:IsValid() then
                    found = a.CenterSpline
                    break
                end
            end
        end
    end)
    return found
end

local function note_m_to_spline_cm(dist_m)
    local cm = C.spline_offset_cm + C.spline_dir * (dist_m * 100.0)
    local max_cm = C.spline_len_m * 100.0
    if max_cm > 0 then
        if cm < 0 then cm = 0 end
        if cm > max_cm then cm = max_cm end
    end
    return cm
end

local function spline_cm_to_note_m(cm)
    return ((cm - C.spline_offset_cm) * C.spline_dir) / 100.0
end

local function sample_stage_spline()
    C.spline_points = {}
    if not (C.spline_comp and C.spline_comp:IsValid() and C.spline_len_m > 50.0) then
        for _, n in ipairs(C.notes) do
            if n.loc and (math.abs(n.loc.X) + math.abs(n.loc.Y)) > 1.0 then
                C.spline_points[#C.spline_points + 1] = {
                    m = math.floor(n.at + 0.5),
                    x = math.floor(n.loc.X / 100.0 * 10) / 10,
                    y = math.floor(n.loc.Y / 100.0 * 10) / 10,
                    z = math.floor(n.loc.Z / 100.0 * 10) / 10,
                }
            end
        end
        return
    end

    local start_m = math.max(0.0, (C.stage_min_m or 0.0) - 80.0)
    local end_m   = (C.stage_max_m and C.stage_max_m > 100.0) and (C.stage_max_m + 120.0) or C.spline_len_m
    local span_m  = math.max(100.0, end_m - start_m)
    local step_m  = math.max(8.0, span_m / 800.0)
    local pts = {}
    local m = start_m
    while m <= end_m do
        local cm = note_m_to_spline_cm(m)
        local ok, l = pcall(function() return C.spline_comp:GetLocationAtDistanceAlongSpline(cm, 1) end)
        if ok and l then
            pts[#pts + 1] = {
                m = math.floor(m * 10 + 0.5) / 10,
                x = math.floor((l.X / 100.0) * 10 + 0.5) / 10,
                y = math.floor((l.Y / 100.0) * 10 + 0.5) / 10,
                z = math.floor((l.Z / 100.0) * 10 + 0.5) / 10,
            }
        end
        m = m + step_m
    end
    C.spline_points = pts
    log("Campionati %d punti tracciato (%.0fm..%.0fm, step=%.1fm)", #pts, start_m, end_m, step_m)
end

local function calibrate_spline()
    -- Default 1:1 mapping with Unreal's CenterSpline (in AC Rally even Reverse stages have CenterSpline aligned to SplineDistanceM!)
    C.spline_dir = 1.0
    C.spline_offset_cm = 0.0
    C.spline_needs_pawn_check = false
    if #C.notes > 0 then
        C.stage_min_m = C.notes[1].at or 0.0
        C.stage_max_m = C.notes[#C.notes].at or 0.0
    else
        C.stage_min_m = 0.0
        C.stage_max_m = C.spline_len_m
    end
    if not (C.spline_comp and C.spline_comp:IsValid()) then
        sample_stage_spline()
        return
    end

    -- 1. Best calibration: two notes with valid SavedLocation
    local n1, n2 = nil, nil
    for i = 1, #C.notes do
        local l = C.notes[i].loc
        if l and (math.abs(l.X) + math.abs(l.Y) + math.abs(l.Z)) > 1.0 then
            if not n1 then n1 = C.notes[i] end
            n2 = C.notes[i]
        end
    end
    if n1 and n2 and (n2.at - n1.at) > 50.0 then
        local s1 = spline_dist_at_world_pos(C.spline_comp, { X = n1.loc.X, Y = n1.loc.Y, Z = n1.loc.Z })
        local s2 = spline_dist_at_world_pos(C.spline_comp, { X = n2.loc.X, Y = n2.loc.Y, Z = n2.loc.Z })
        if s1 and s2 then
            local dir = (s2 >= s1) and 1.0 or -1.0
            C.spline_dir = dir
            C.spline_offset_cm = s1 - dir * (n1.at * 100.0)
            sample_stage_spline()
            return
        end
    end

    -- 2. Fallback when SavedLocation is (0,0,0) (e.g. Reverse/Cut tables): compare car spline position vs first note!
    local pawn = nil
    pcall(function() pawn = C.state_comp and C.state_comp.Pawn end)
    if not (pawn and pawn:IsValid()) then
        local pc = UEHelpers.GetPlayerController()
        if pc and pc:IsValid() then pcall(function() pawn = pc:K2_GetPawn() end) end
    end
    if pawn and pawn:IsValid() then
        local ok_p, pos = pcall(function() return pawn:K2_GetActorLocation() end)
        if ok_p and pos then
            local car_cm = spline_dist_at_world_pos(C.spline_comp, pos)
            if car_cm and C.spline_len_m > 50.0 then
                local car_m = car_cm / 100.0
                local first_m = C.stage_min_m or 0.0
                local err_fwd = math.abs(car_m - first_m)
                local err_rev = math.abs((C.spline_len_m - car_m) - first_m)
                if (err_rev + 500.0) < err_fwd then
                    C.spline_dir = -1.0
                    C.spline_offset_cm = C.spline_len_m * 100.0
                else
                    C.spline_dir = 1.0
                    C.spline_offset_cm = 0.0
                end
                log("Calibrazione spline da auto: dir=%.0f offset=%.0fm (car=%.0fm, first_note=%.0fm)",
                    C.spline_dir, C.spline_offset_cm / 100.0, car_m, first_m)
            end
        end
    else
        -- Car not spawned yet (WaitData/Loading): keep safe dir=+1, offset=0 now and re-verify once car spawns!
        C.spline_needs_pawn_check = true
    end
    sample_stage_spline()
end

local function find_audio_component()
    if C.audio_comp and C.audio_comp:IsValid() then return C.audio_comp end
    pcall(function()
        for _, x in ipairs(FindAllOf("PacenoteAudioComponent") or {}) do
            local _, full = safe_name(x)
            if full and not full:find("Default__", 1, true) then
                if full:find("PersistentLevel", 1, true) then
                    C.audio_comp = x
                    break
                elseif not C.audio_comp then
                    C.audio_comp = x
                end
            end
        end
    end)
    return (C.audio_comp and C.audio_comp:IsValid()) and C.audio_comp or nil
end

-- The co-driver stays silent while the game plays a replay
C.in_replay         = false
C.replay_mgr        = nil
C.replay_next_check = 0.0

-- True while the game plays a replay. Asked to the ReplayManager: the replay page is no use, it goes away with the interface.
-- Driving it is recording, not playing. No manager or an error = not a replay.
local function is_replay_playing()
    if not C.table_name then return false end
    local now = os.clock()
    if now < C.replay_next_check then return C.in_replay end
    C.replay_next_check = now + 0.25
    if not (C.replay_mgr and C.replay_mgr:IsValid()) then
        C.replay_mgr = nil
        pcall(function()
            for _, x in ipairs(FindAllOf("ReplayManager") or {}) do
                local _, full = safe_name(x)
                if full and not full:find("Default__", 1, true) and full:find("PersistentLevel", 1, true) then
                    C.replay_mgr = x
                    break
                end
            end
        end)
        if not C.replay_mgr then
            C.replay_next_check = now + 1.0
            return false
        end
    end
    local ok, playing = pcall(function() return C.replay_mgr:IsPlaying(false) end)
    return ok and playing == true
end

-- Enable or silence the game's stock PacenoteAudioComponent depending on voice_mode (always silent in a replay)
function C.apply_voice_mode_to_audio_comp()
    local ac = find_audio_component()
    if not (ac and ac:IsValid()) then return end
    if C.voice_mode == "custom" or C.in_replay then
        pcall(function() ac:SetComponentTickEnabled(false) end)
    else
        pcall(function() ac:SetComponentTickEnabled(true) end)
    end
end

-- Second result: true when the table holds rows written by us, not the game's own notes
function C.read_datatable(dt)
    local out, ours = {}, false
    if not (dt and dt:IsValid()) then return out, ours end
    pcall(function()
        dt:ForEachRow(function(row_name, row_data)
            if fname_to_str(row_name):sub(1, 10) == "StudioV04_" then ours = true end
            local entry = { at = 0.0, len = 40.0, tokens = {}, link = false, desc = "", loc = nil }
            pcall(function() entry.at = tonumber(row_data.SplineDistanceM) or 0.0 end)
            pcall(function() entry.len = tonumber(row_data.LengthM) or 40.0 end)
            pcall(function() entry.link = row_data.LinkToNext == true end)
            pcall(function()
                local d = row_data.Description
                if d ~= nil then entry.desc = type(d) == "string" and d or (d.ToString and d:ToString() or tostring(d)) end
            end)
            pcall(function()
                local sl = row_data.SavedLocation
                if sl then entry.loc = { X = tonumber(sl.X) or 0, Y = tonumber(sl.Y) or 0, Z = tonumber(sl.Z) or 0 } end
            end)
            pcall(function()
                local tl = row_data.TokenList
                if tl and tl.Tokens then
                    tl.Tokens:ForEach(function(_, elem)
                        local val = elem
                        pcall(function() val = elem:get() end)
                        local s = fname_to_str(val)
                        if s and s ~= "" and s ~= "None" then entry.tokens[#entry.tokens + 1] = CANON_TOKEN[s:lower()] or s end
                    end)
                end
            end)
            out[#out + 1] = entry
        end)
    end)
    table.sort(out, function(a, b) return a.at < b.at end)
    return out, ours
end

-- Keep the game's own notes of a stage. After Alt+F9 the table still holds our rows (maybe moved by Early/Late):
-- the originals then come from the copy written when the table was clean
local function keep_stock(tname, rows, ours)
    if C.stock_backup[tname] then return end
    local path = IPC_DIR .. "stock_" .. sanitize_id(tname) .. ".json"
    if not ours then
        write_file_safe(path, JSON.encode(rows, false))
    else
        local s = read_file_safe(path)
        local saved = s and JSON.decode(s) or nil
        if type(saved) == "table" and #saved > 0 then rows = saved end
    end
    C.stock_backup[tname] = deep_copy_notes(rows)
end

-- Publish full stage snapshot to IPC (stage.json)
-- geo (optional): dense road samples, sent once when the editor asks for them
function C.publish_stage(geo)
    C.stage_rev = C.stage_rev + 1
    local unsaved = C.saved_sig ~= nil and notes_sig(C.notes) ~= C.saved_sig
    C.modified = C.table_name ~= nil and (unsaved
        or settings_sig() ~= (C.active_profile == "Stock" and STOCK_SETTINGS or C.saved_settings or settings_sig()))
    local payload = {
        rev = C.stage_rev,
        version = C.VERSION,
        table_name = C.table_name,
        spline_len_m = math.floor((C.spline_len_m or 0) * 10) / 10,
        stage_min_m = math.floor((C.stage_min_m or 0) * 10) / 10,
        stage_max_m = math.floor((C.stage_max_m or 0) * 10) / 10,
        dir = C.spline_dir > 0 and "forward" or "reverse",
        active_profile = C.active_profile,
        custom_active = C.custom_active,
        dirty = C.dirty,
        unsaved = unsaved,
        voice_mode = C.voice_mode,
        voice_pack = C.voice_pack,
        timing_mode = C.timing_mode,
        timing_speed_kmh = C.timing_speed,
        custom_volume = C.custom_volume,
        audio_device_id = C.audio_device_id,
        hud_badge_pos = C.hud_badge_pos,
        spline = C.spline_points,
        notes = C.notes,
        stock_notes = (C.table_name and C.stock_backup[C.table_name]) or {},
        bookmarks = C.bookmarks,
        status = C.last_status,
        status_key = C.status_key,
        status_args = C.status_args,
        geo = geo,
    }
    write_file_safe(IPC_DIR .. "stage.json", JSON.encode(payload, false))
end

-- Dense road samples for the automatic notes (web/autonotes.js): only on request, the drawn track stays as it is.
-- The range comes from the game's own notes, not from the active profile, that may hold only a few.
-- The copy in ipc\geo_<table>.json keeps the stock notes next to the road, to check the generator against them.
local GEO_STEP_M = 3.0

function C.build_geo()
    if not (C.table_name and C.spline_comp and C.spline_comp:IsValid() and C.spline_len_m > 50.0) then return nil end
    local stock = C.stock_backup[C.table_name] or {}
    local first = stock[1] and stock[1].at or 0.0
    local last = #stock > 1 and stock[#stock].at or C.spline_len_m
    local start_m = math.max(0.0, first - 150.0)
    local t0 = os.clock()
    local xs, ys, zs = {}, {}, {}
    for i = 0, math.floor((last + 200.0 - start_m) / GEO_STEP_M) do
        local ok, x, y, z = pcall(function()
            local l = C.spline_comp:GetLocationAtDistanceAlongSpline(note_m_to_spline_cm(start_m + i * GEO_STEP_M), 1)
            return l.X / 100.0, l.Y / 100.0, l.Z / 100.0
        end)
        if not (ok and x and y and z) then return nil end
        xs[i + 1], ys[i + 1], zs[i + 1] = x, y, z
    end
    log("Strada fitta: %d punti ogni %.0fm in %.0f ms", #xs, GEO_STEP_M, (os.clock() - t0) * 1000.0)
    -- Past the first note it is not the start line: the mod was reloaded halfway
    local line_m = C.start_m and C.start_m <= first and C.start_m or nil
    return { stage = C.table_name, start_m = start_m, step_m = GEO_STEP_M, line_m = line_m, x = xs, y = ys, z = zs }
end

function C.send_geo()
    local ok, geo = pcall(C.build_geo)
    if not (ok and geo) then
        if not ok then log("Strada fitta non letta: %s", tostring(geo)) end
        geo = { stage = C.table_name or "", error = true }
    else
        write_file_safe(IPC_DIR .. "geo_" .. sanitize_id(C.table_name) .. ".json",
            JSON.encode({ geo = geo, stock_notes = C.stock_backup[C.table_name] or {} }, false))
    end
    C.publish_stage(geo)
end

local unmute_codriver_audio

-- Stage discovery
function C.find_stage_components()
    ensure_native()
    local world = UEHelpers.GetWorld()
    if not (world and world:IsValid()) then return false end
    local wa = world:GetAddress()

    if C.world_addr ~= wa then
        C.world_addr = wa
        C.state_comp = nil
        C.audio_comp = nil
        C.replay_mgr = nil
        C.replay_next_check = 0.0
        C.in_replay = false
        C.table_obj = nil
        C.table_name = nil
        C.spline_comp = nil
        C.spline_len_m = 0.0
        C.spline_points = {}
        C.recce_cam = nil
        C.recce_active = false
        C.auto_fly_kmh = 0.0
        C.notes = {}
        C.bookmarks = {}
        C.active_profile = "Stock"
        -- Nothing of the last stage's profile carries over: game voice, calls at the normal time
        C.voice_mode = "native"
        set_timing("normal")
        C.dirty = false
        C.saved_sig = nil
        C.start_m = nil
        C.custom_active = false
        C.reset_audio_scheduler(true)
        C.say("mod.waiting", "Waiting for a special stage...")
        C.publish_stage()
    end

    if C.state_comp and C.state_comp:IsValid() and C.table_obj and C.table_obj:IsValid() then
        if not (C.spline_comp and C.spline_comp:IsValid()) then
            local cs = find_center_spline(C.state_comp)
            if cs and cs:IsValid() then
                C.spline_comp = cs
                pcall(function() C.spline_len_m = (cs:GetSplineLength() or 0.0) / 100.0 end)
                calibrate_spline()
                C.publish_stage()
            end
        end
        find_audio_component()
        C.apply_voice_mode_to_audio_comp()
        return true
    end

    local found_st = nil
    pcall(function()
        for _, x in ipairs(FindAllOf("PacenoteStateComponent") or {}) do
            local _, full = safe_name(x)
            if full and not full:find("Default__", 1, true) then
                if full:find("PersistentLevel", 1, true) then found_st = x break
                elseif not found_st then found_st = x end
            end
        end
    end)
    if not found_st then return false end

    local ok_t, dt = pcall(function() return found_st.Table end)
    if not (ok_t and dt and dt:IsValid()) then
        pcall(function()
            local sh = found_st.StateHandler
            if sh and sh:IsValid() and sh.TargetTable and sh.TargetTable:IsValid() then dt = sh.TargetTable end
        end)
    end
    if not (dt and dt:IsValid()) then return false end

    local tname = safe_name(dt)
    if not tname then return false end

    C.state_comp = found_st
    C.table_obj = dt
    C.table_name = tname
    find_audio_component()
    pcall(unmute_codriver_audio, false)

    C.spline_comp = find_center_spline(found_st)
    C.spline_len_m = 0.0
    if C.spline_comp and C.spline_comp:IsValid() then
        pcall(function() C.spline_len_m = (C.spline_comp:GetSplineLength() or 0.0) / 100.0 end)
    end

    local rows, ours = C.read_datatable(dt)
    keep_stock(tname, rows, ours)
    open_bookmarks(tname)

    local rewrite_stock = false
    local amap = read_active_map()
    local wanted = amap[tname]
    if wanted and wanted ~= "Stock" and C.load_profile(wanted, true) then
        C.say("mod.profile.loaded", "Profile '{name}' loaded ({n} notes, {mode})", { name = wanted, n = #C.notes, mode = C.voice_mode })
    else
        C.notes = deep_copy_notes(C.stock_backup[tname])
        C.saved_sig = notes_sig(C.notes)
        C.active_profile = "Stock"
        -- A stage with no profile of its own plays as the game does, whatever the last stage used
        C.voice_mode = "native"
        set_timing("normal")
        C.dirty = false
        C.custom_active = false
        C.apply_voice_mode_to_audio_comp()
        C.say("mod.stage.ready", "Stage ready: {name} ({n} notes)", { name = tname, n = #C.notes })
        -- The game table is left alone unless it holds old rows of ours or the calls must be moved
        rewrite_stock = ours or C.timing_shift_m() ~= 0
    end

    calibrate_spline()
    if rewrite_stock then
        C.apply_to_game()
        C.custom_active = false
    end
    C.reset_audio_scheduler(false)
    C.publish_stage()
    log("Stage caricato: %s (spline=%.0fm, punti=%d, note=%d, mode=%s)", tname, C.spline_len_m, #C.spline_points, #C.notes, C.voice_mode)
    return true
end

-- Road pose calculation (hood / roof / drone)
function C.get_road_pose(dist_m, mode)
    mode = mode or C.cam_mode or "hood"
    local loc, ahead = nil, nil
    if C.spline_comp and C.spline_comp:IsValid() and C.spline_len_m > 50.0 then
        local cm = note_m_to_spline_cm(dist_m)
        local back_cm = (mode == "drone") and note_m_to_spline_cm(dist_m - 18.0) or cm
        local ahead_cm = note_m_to_spline_cm(dist_m + 18.0)
        local ok, p1, p2 = pcall(function()
            return C.spline_comp:GetLocationAtDistanceAlongSpline(back_cm, 1),
                   C.spline_comp:GetLocationAtDistanceAlongSpline(ahead_cm, 1)
        end)
        if ok and p1 and p2 then loc, ahead = p1, p2 end
    end

    if not loc then
        local prev_n, next_n = nil, nil
        for _, n in ipairs(C.notes) do
            if n.loc and (math.abs(n.loc.X) + math.abs(n.loc.Y)) > 1.0 then
                if n.at <= dist_m then prev_n = n end
                if n.at >= dist_m and not next_n then next_n = n end
            end
        end
        local a, b = prev_n or next_n, next_n or prev_n
        if a and b then
            local t = (b.at > a.at) and math.max(0, math.min(1, (dist_m - a.at) / (b.at - a.at))) or 0
            loc = {
                X = a.loc.X + (b.loc.X - a.loc.X) * t,
                Y = a.loc.Y + (b.loc.Y - a.loc.Y) * t,
                Z = a.loc.Z + (b.loc.Z - a.loc.Z) * t,
            }
            ahead = { X = b.loc.X, Y = b.loc.Y, Z = b.loc.Z }
        end
    end
    if not loc then return nil, nil end

    local dx, dy, dz = (ahead.X - loc.X), (ahead.Y - loc.Y), (ahead.Z - loc.Z)
    local horiz = math.sqrt(dx * dx + dy * dy)
    local yaw = (horiz > 1.0) and math.deg(math.atan(dy, dx)) or 0.0
    local slope = (horiz > 1.0) and math.deg(math.atan(dz, horiz)) or 0.0

    local z_off, pitch = 190.0, slope - 5.0
    if mode == "roof" then
        z_off, pitch = 320.0, slope - 10.0
    elseif mode == "drone" then
        z_off, pitch = 2200.0, -56.0
    end
    return { X = loc.X, Y = loc.Y, Z = loc.Z + z_off }, { Pitch = pitch, Yaw = yaw, Roll = 0.0 }
end

-- Apply C.notes to live DT_Pacenote* + UPacenoteStateHandler::SetTable
-- Filters out Custom:* tokens so Unreal/FMOD only receives valid official FNames!
function C.apply_to_game()
    if not (C.table_obj and C.table_obj:IsValid()) then
        C.say("mod.stage.none", "No active stage!")
        return false
    end

    table.sort(C.notes, function(a, b) return a.at < b.at end)
    local dt = C.table_obj
    local ok, err = pcall(function()
        dt:EmptyTable()
        if #C.notes == 0 then
            -- Crash-proof sentinel row far past stage end so DataTable never has 0 rows (silent stage!)
            dt:AddRow("StudioV04_Empty", {
                SplineDistanceM = 999999.0,
                LengthM = 1.0,
                TokenList = { Tokens = {} },
                LinkToNext = false,
                Description = "",
                SavedLocation = { X = 0.0, Y = 0.0, Z = 0.0 },
            })
        end
        local prev_at = nil
        for i, n in ipairs(C.notes) do
            prev_at = game_distance(n.at or 0.0, prev_at)
            local fnames = {}
            for _, tk in ipairs(n.tokens or {}) do
                if not is_custom_token(tk) then
                    fnames[#fnames + 1] = FName(tk)
                end
            end
            local loc = n.loc
            if not loc or (math.abs(loc.X or 0) + math.abs(loc.Y or 0) + math.abs(loc.Z or 0)) < 1.0 then
                local sloc = C.get_road_pose(n.at, "hood")
                loc = sloc and { X = sloc.X, Y = sloc.Y, Z = sloc.Z - 190.0 } or { X = 0, Y = 0, Z = 0 }
                n.loc = loc
            end
            local rname = string.format("StudioV04_%04d", i)
            dt:AddRow(rname, {
                SplineDistanceM = prev_at + 0.0,
                LengthM = (n.len or 40.0) + 0.0,
                TokenList = { Tokens = fnames },
                LinkToNext = n.link == true,
                Description = n.desc or "",
                SavedLocation = { X = loc.X + 0.0, Y = loc.Y + 0.0, Z = loc.Z + 0.0 },
            })
            if #fnames > 0 then
                local ok_f, row = pcall(function() return dt:FindRow(rname) end)
                if ok_f and row then
                    local cur_num = 0
                    pcall(function() cur_num = row.TokenList.Tokens:GetArrayNum() end)
                    if cur_num == 0 then pcall(function() row.TokenList.Tokens = fnames end) end
                end
            end
        end
    end)
    if not ok then
        C.say("mod.apply.error", "DataTable write error: {error}", { error = tostring(err) })
        log("%s", C.last_status)
        return false
    end

    local sh_count, sh_tokens = -1, -1
    if ensure_native() and FN_SET_TABLE ~= 0 and C.state_comp and C.state_comp:IsValid() then
        local ok_sh, sh = pcall(function() return C.state_comp.StateHandler end)
        if ok_sh and sh and sh:IsValid() then
            NATIVE("call", FN_SET_TABLE, sh:GetAddress(), dt:GetAddress(), 0, 0)
            sh_count  = NATIVE("read", sh:GetAddress() + 0x68, 4) or -1
            sh_tokens = NATIVE("read", sh:GetAddress() + 0x78, 4) or -1
        end
    end
    if C.state_comp and C.state_comp:IsValid() then
        pcall(function() C.state_comp:OnRespawn() end)
    end
    C.apply_voice_mode_to_audio_comp()
    C.reset_audio_scheduler(false)

    C.custom_active = true
    C.dirty = false
    C.say("mod.apply.ok", "{n} notes applied [{mode}] (cache={cache}, tok={tok})", { n = #C.notes, mode = C.voice_mode, cache = sh_count, tok = sh_tokens })
    log("%s", C.last_status)
    return true
end

-- Resolve WAV clip references for a single note given current voice mode.
-- Universal Voice Pack support: Custom:<id> checks active Voice Pack first, then falls back to global audio/!
local function resolve_custom_ref(custom_id)
    if C.voice_pack and #C.voice_pack > 0 then
        return "pack:" .. C.voice_pack .. "/" .. custom_id .. "|custom:" .. custom_id
    end
    return "custom:" .. custom_id
end

local function resolve_note_clips(note, mode)
    local clips = {}
    if not note then return clips end
    if mode == "custom" then
        if note.custom_audio and #note.custom_audio > 0 then
            clips[#clips + 1] = note.custom_audio
            return clips
        end
        for _, tk in ipairs(note.tokens or {}) do
            if is_custom_token(tk) then
                clips[#clips + 1] = resolve_custom_ref(tk:sub(8))
            elseif C.voice_pack and #C.voice_pack > 0 then
                clips[#clips + 1] = "pack:" .. C.voice_pack .. "/" .. tk
            end
        end
        return clips
    elseif mode == "hybrid" then
        for _, tk in ipairs(note.tokens or {}) do
            if is_custom_token(tk) then
                clips[#clips + 1] = resolve_custom_ref(tk:sub(8))
            end
        end
        if note.custom_audio and #note.custom_audio > 0 then
            clips[#clips + 1] = note.custom_audio
        end
        return clips
    end
    return clips
end

local function note_has_official_tokens(note)
    for _, tk in ipairs(note and note.tokens or {}) do
        if not is_custom_token(tk) then return true end
    end
    return false
end

-- Exact native unmute verified in acr.exe (0x14617B764, 0x14617C229, 0x14617ED5E):
--   UPacenoteAudioComponent + 0x101 = bActiveInGameplay (1 = audible)
--   UPacenoteAudioComponent + 0x102 = bActiveInReplay   (1 = audible) -> left alone: writing 1 made the co-driver talk in replays
--   UPacenoteAudioHandler   + 0x4C  = bMuted            (0 = full volume, 1 = FMOD setVolume(0.0)!)
unmute_codriver_audio = function(allow_prerace)
    if not ensure_native() then return end
    local ac = find_audio_component()
    if not (ac and ac:IsValid()) then return end
    local ac_addr = ac:GetAddress()
    if allow_prerace then
        NATIVE("write", ac_addr + 0x100, 1, 1)
    end
    NATIVE("write", ac_addr + 0x101, 1, 1)
    local ok_h, ah = pcall(function() return ac.Handler end)
    if ok_h and ah and ah:IsValid() then
        -- acrnative signature is ("write", addr, VALUE, SIZE) -> write 0 (unmuted), 1 byte!
        NATIVE("write", ah:GetAddress() + 0x4C, 0, 1)
    end
end

-- Check current race state (0 = pre-start/countdown/approach, >0 = stage live!)
local function get_race_state()
    local rs = nil
    local ac = find_audio_component()
    if ac and ac:IsValid() then
        pcall(function()
            local prm = ac.PlayerRaceManager
            if prm and prm:IsValid() then
                rs = prm:GetRaceState()
            end
        end)
    end
    if rs == nil then
        pcall(function()
            local prm = FindFirstOf("PlayerRaceManager")
            if prm and prm:IsValid() then rs = prm:GetRaceState() end
        end)
    end
    return rs
end

-- Keep FMOD 3D Audio Listener inside the car cockpit during Recce mode so the co-driver voice
-- is always audible even when the Recce/Drone camera is kilometers away from the car!
local function lock_audio_listener_to_car(enable)
    local pc = UEHelpers.GetPlayerController()
    if not (pc and pc:IsValid()) then return end
    if not enable then
        pcall(function() pc:ClearAudioListenerOverride() end)
        return
    end
    local pawn = nil
    pcall(function() pawn = C.state_comp and C.state_comp.Pawn end)
    if not (pawn and pawn:IsValid()) then
        pcall(function() pawn = pc:K2_GetPawn() end)
    end
    if not (pawn and pawn:IsValid()) then return end
    local root_comp = nil
    pcall(function() root_comp = pawn:K2_GetRootComponent() end)
    if root_comp and root_comp:IsValid() then
        pcall(function()
            pc:SetAudioListenerOverride(root_comp, { X = 0.0, Y = 0.0, Z = 100.0 }, { Pitch = 0.0, Yaw = 0.0, Roll = 0.0 })
        end)
    else
        local ok_p, pos = pcall(function() return pawn:K2_GetActorLocation() end)
        if ok_p and pos then
            pcall(function()
                pc:SetAudioListenerOverride(nil, { X = pos.X, Y = pos.Y, Z = pos.Z + 100.0 }, { Pitch = 0.0, Yaw = 0.0, Roll = 0.0 })
            end)
        end
    end
end

-- Play 1 note or a range of notes (1-based inclusive start_i..end_i) respecting voice_mode!
function C.play_notes_range(start_i, end_i)
    end_i = end_i or start_i
    if #C.notes == 0 then return false end
    start_i = math.max(1, math.min(start_i, #C.notes))
    end_i   = math.max(start_i, math.min(end_i, #C.notes))

    -- Mode 3: 100% Custom Voice (plays via studio_v3.dll WinMM engine)
    if C.voice_mode == "custom" then
        local all_clips = {}
        for i = start_i, end_i do
            local cl = resolve_note_clips(C.notes[i], "custom")
            for _, ref in ipairs(cl) do all_clips[#all_clips + 1] = ref end
        end
        if #all_clips == 0 then
            C.say("mod.play.needAudio", "100% Custom mode: record the note or pick a Voice Pack!")
            return false
        end
        C.trigger_custom_audio(all_clips, true, false)
        C.say("mod.play.custom", "Playing Custom ({n} clips)", { n = #all_clips })
        return true
    end

    -- Mode 1 (Native) & Mode 2 (Hybrid)
    local has_official = false
    local custom_clips = {}
    for i = start_i, end_i do
        if note_has_official_tokens(C.notes[i]) then has_official = true end
        if C.voice_mode == "hybrid" then
            local cl = resolve_note_clips(C.notes[i], "hybrid")
            for _, ref in ipairs(cl) do custom_clips[#custom_clips + 1] = ref end
        end
    end

    if has_official then
        if not ensure_native() or FN_PLAY_RANGE == 0 then
            C.say("mod.play.noRange", "Native PlayRange not available.")
            return false
        end
        if C.dirty then
            if not C.apply_to_game() then return false end
        end
        local ac = find_audio_component()
        if not (ac and ac:IsValid()) then
            C.say("mod.play.noComp", "PacenoteAudioComponent not found.")
            return false
        end
        local ok_h, ah = pcall(function() return ac.Handler end)
        local ok_s, sh = pcall(function() return C.state_comp and C.state_comp.StateHandler end)
        if not (ok_h and ah and ah:IsValid() and ok_s and sh and sh:IsValid()) then
            C.say("mod.play.notReady", "AudioHandler/StateHandler not ready.")
            return false
        end

        pcall(function() ac:SetComponentTickEnabled(true) end)
        unmute_codriver_audio(true)
        if C.recce_active then
            lock_audio_listener_to_car(true)
        end

        local s0 = start_i - 1
        local e0 = end_i
        local packed = (e0 << 32) | (s0 & 0xFFFFFFFF)
        NATIVE("call", FN_PLAY_RANGE, ah:GetAddress(), sh:GetAddress(), packed, 0)

        -- In Hybrid mode, queue custom clips to play right after FMOD finishes!
        if C.voice_mode == "hybrid" and #custom_clips > 0 then
            log("Preview Hybrid coda: %s", table.concat(custom_clips, ", "))
            C.pending_hybrid_clips = custom_clips
            C.pending_hybrid_until = os.clock() + 0.35
            C.pending_hybrid_max   = os.clock() + 2.4
        end
    elseif C.voice_mode == "hybrid" and #custom_clips > 0 then
        -- Pure custom phrase inside Hybrid mode -> play immediately!
        log("Preview Hybrid diretta: %s", table.concat(custom_clips, ", "))
        C.trigger_custom_audio(custom_clips, true, false)
    end

    if start_i == end_i then
        C.say("mod.play.note", "Playing: {tokens}", { tokens = C.notes[start_i].tokens })
    else
        C.say("mod.play.range", "Playing section: notes #{from}..#{to}", { from = start_i, to = end_i })
    end
    return true
end

-- Profiles (save / load / restore stock) — includes V3 voice settings!
function C.save_profile(pname)
    if not C.table_name then return false end
    pname = (pname and pname ~= "" and pname ~= "Stock") and pname or "Default"
    table.sort(C.notes, function(a, b) return a.at < b.at end)
    local payload = {
        version = 3,
        table = C.table_name,
        profile = pname,
        voice_mode = C.voice_mode,
        voice_pack = C.voice_pack,
        timing_mode = C.timing_mode,
        timing_speed_kmh = C.timing_speed,
        custom_volume = C.custom_volume,
        audio_device_id = C.audio_device_id,
        notes = C.notes,
        bookmarks = C.bookmarks,
    }
    local ok = write_file_safe(profile_file(C.table_name, pname), JSON.encode(payload, true))
    if not ok then
        C.say("mod.profile.saveError", "Error saving profile {name}", { name = pname })
        return false
    end
    C.active_profile = pname
    C.saved_sig = notes_sig(C.notes)
    C.saved_settings = settings_sig()
    set_active_profile_record(C.table_name, pname)
    C.apply_to_game()
    C.say("mod.profile.saved", "Saved '{name}' ({n} notes, {mode})", { name = pname, n = #C.notes, mode = C.voice_mode })
    C.publish_stage()
    return true
end

function C.load_profile(pname, apply_now)
    if not C.table_name then return false end
    if pname == "Stock" then return C.restore_stock() end
    local s = read_file_safe(profile_file(C.table_name, pname))
    if not s then return false end
    local data = JSON.decode(s)
    if not data or type(data.notes) ~= "table" then return false end
    C.notes = deep_copy_notes(data.notes)
    open_bookmarks(C.table_name, data.bookmarks)
    if data.voice_mode == "native" or data.voice_mode == "hybrid" or data.voice_mode == "custom" then
        C.voice_mode = data.voice_mode
    end
    if type(data.voice_pack) == "string" then C.voice_pack = data.voice_pack end
    set_timing(data.timing_mode, data.timing_speed_kmh or 100)
    if type(data.custom_volume) == "number" then C.custom_volume = data.custom_volume end
    if type(data.audio_device_id) == "number" then C.audio_device_id = data.audio_device_id end

    table.sort(C.notes, function(a, b) return a.at < b.at end)
    C.active_profile = pname
    C.saved_sig = notes_sig(C.notes)
    C.saved_settings = settings_sig()
    set_active_profile_record(C.table_name, pname)
    C.dirty = false
    if apply_now ~= false then C.apply_to_game() else C.apply_voice_mode_to_audio_comp() end
    C.publish_stage()
    return true
end

function C.restore_stock()
    if not C.table_name or not C.stock_backup[C.table_name] then return false end
    C.notes = deep_copy_notes(C.stock_backup[C.table_name])
    C.saved_sig = notes_sig(C.notes)
    C.active_profile = "Stock"
    C.voice_mode = "native"
    set_active_profile_record(C.table_name, "Stock")
    C.apply_to_game()
    C.custom_active = false
    C.dirty = false
    C.say("mod.stock.restored", "Original notes restored ({n})", { n = #C.notes })
    C.publish_stage()
    return true
end

-- Live telemetry
function C.get_car_telemetry()
    if not (C.state_comp and C.state_comp:IsValid()) then return nil end
    local pawn = nil
    pcall(function() pawn = C.state_comp.Pawn end)
    if not (pawn and pawn:IsValid()) then
        local pc = UEHelpers.GetPlayerController()
        if pc and pc:IsValid() then pcall(function() pawn = pc:K2_GetPawn() end) end
    end
    if not (pawn and pawn:IsValid()) then return nil end

    local ok, pos, rot = pcall(function() return pawn:K2_GetActorLocation(), pawn:K2_GetActorRotation() end)
    if not (ok and pos) then return nil end

    local dist_m = nil
    if C.spline_comp and C.spline_comp:IsValid() and C.spline_len_m > 50.0 then
        local cm = spline_dist_at_world_pos(C.spline_comp, pos)
        if cm then dist_m = spline_cm_to_note_m(cm) end
    end
    -- Compute exact true car speed from delta spline distance over time (Kunos physics does not fill UE GetVelocity,
    -- and RawProjectedSplineSpeed spikes on respawn!). Reject jumps >= 15m/tick (respawns/teleports).
    local now_t = os.clock()
    if dist_m ~= nil then
        if C.prev_vel_m ~= nil and C.prev_vel_t ~= nil then
            local dt_v = now_t - C.prev_vel_t
            if dt_v >= 0.02 then
                local dm = math.abs(dist_m - C.prev_vel_m)
                if dm < 15.0 then
                    local inst_kmh = (dm / dt_v) * 3.6
                    if inst_kmh < 0.8 then inst_kmh = 0.0 end
                    C.smooth_speed_kmh = C.smooth_speed_kmh * 0.72 + inst_kmh * 0.28
                    if C.smooth_speed_kmh < 0.5 then C.smooth_speed_kmh = 0.0 end
                else
                    C.smooth_speed_kmh = 0.0
                end
                C.prev_vel_m = dist_m
                C.prev_vel_t = now_t
            end
        else
            C.prev_vel_m = dist_m
            C.prev_vel_t = now_t
            C.smooth_speed_kmh = 0.0
        end
    end
    local spd = C.smooth_speed_kmh or 0.0
    return {
        m = dist_m,
        x = pos.X / 100.0,
        y = pos.Y / 100.0,
        z = pos.Z / 100.0,
        yaw = rot and rot.Yaw or 0.0,
        speed_kmh = spd,
    }
end

function C.get_active_distance_m()
    if C.recce_active then return C.recce_dist_m end
    local t = C.get_car_telemetry()
    return t and t.m or nil
end

-- Recce CameraActor
local function ensure_recce_camera(loc)
    if C.recce_cam and C.recce_cam:IsValid() then return C.recce_cam end
    local world = UEHelpers.GetWorld()
    local gs = StaticFindObject("/Script/Engine.Default__GameplayStatics")
    local cam_cls = StaticFindObject("/Script/Engine.CameraActor")
    if not (world and world:IsValid() and gs and gs:IsValid() and cam_cls and cam_cls:IsValid()) then return nil end
    local tr = {
        Rotation = { X = 0.0, Y = 0.0, Z = 0.0, W = 1.0 },
        Translation = { X = loc.X + 0.0, Y = loc.Y + 0.0, Z = loc.Z + 0.0 },
        Scale3D = { X = 1.0, Y = 1.0, Z = 1.0 },
    }
    local ok, cam = pcall(function()
        local a = gs:BeginDeferredActorSpawnFromClass(world, cam_cls, tr, 1, nil, 0)
        if a and a:IsValid() then gs:FinishSpawningActor(a, tr, 0) end
        return a
    end)
    if ok and cam and cam:IsValid() then
        C.recce_cam = cam
        return cam
    end
    return nil
end

function C.goto_recce(dist_m, mode)
    if mode then C.cam_mode = mode end
    local min_m = math.min(0.0, C.stage_min_m or 0.0)
    local max_m = math.max((C.stage_max_m or 0.0) + 250.0, C.spline_len_m or 0.0)
    dist_m = math.max(min_m, math.min(dist_m, max_m))

    local loc, rot = C.get_road_pose(dist_m, C.cam_mode)
    if not loc then return false end
    local cam = ensure_recce_camera(loc)
    if not cam then return false end

    pcall(function() cam:K2_SetActorLocationAndRotation(loc, rot, false, {}, true) end)
    local pc = UEHelpers.GetPlayerController()
    if pc and pc:IsValid() then
        pcall(function() pc:SetViewTargetWithBlend(cam, 0.0, 0, 0.0, false) end)
    end
    lock_audio_listener_to_car(true)
    C.recce_active = true
    C.recce_dist_m = dist_m
    return true
end

function C.move_recce(delta_m)
    local base = C.recce_active and C.recce_dist_m or (C.get_active_distance_m() or C.stage_min_m or 0.0)
    return C.goto_recce(base + delta_m)
end

function C.exit_recce()
    C.auto_fly_kmh = 0.0
    if not C.recce_active then return end
    C.recce_active = false
    local pc = UEHelpers.GetPlayerController()
    local pawn = nil
    pcall(function() pawn = C.state_comp and C.state_comp.Pawn end)
    if not (pawn and pawn:IsValid()) and pc and pc:IsValid() then pcall(function() pawn = pc:K2_GetPawn() end) end
    if pc and pc:IsValid() and pawn and pawn:IsValid() then
        pcall(function() pc:SetViewTargetWithBlend(pawn, 0.0, 0, 0.0, false) end)
    end
    lock_audio_listener_to_car(false)
    C.say("mod.view.car", "View back to the car.")
end


-- Read the EXACT 0-based exclusive end note index from UPacenoteStateHandler + 0x84
-- (verified in acr.exe 0x1461657F8..0x1461658AD: game increments [sh + 0x84] at the EXACT moment it calls a note!)
local function read_game_note_end()
    if not ensure_native() then return nil end
    if not (C.state_comp and C.state_comp:IsValid()) then return nil end
    local ok_s, sh = pcall(function() return C.state_comp.StateHandler end)
    if not (ok_s and sh and sh:IsValid()) then return nil end
    local v = NATIVE("read", sh:GetAddress() + 0x84, 4)
    if type(v) ~= "number" or v < 0 or v > 10000 then return nil end
    return v
end

-- Live Driving Voice Scheduler — 100% LOCKED to the game's own UPacenoteStateHandler (+0x84)!
-- Zero lookahead mismatch at ANY speed (even slow recce driving, stopping, or mid-stage edits!).
local function tick_voice_scheduler(car)
    local now = os.clock()

    -- 1. Flush pending Hybrid clips as soon as FMOD finishes speaking that exact note (or safety timeout)!
    if #C.pending_hybrid_clips > 0 then
        if (now >= C.pending_hybrid_until and not is_game_codriver_speaking())
           or (C.pending_hybrid_max > 0 and now >= C.pending_hybrid_max) then
            local clips = C.pending_hybrid_clips
            C.pending_hybrid_clips = {}
            C.pending_hybrid_max = 0.0
            log("Riproduzione clip Hybrid: %s", table.concat(clips, ", "))
            C.trigger_custom_audio(clips, false, false)
        end
    end

    local game_end = read_game_note_end()
    if game_end == nil then return end

    -- During settle window (after SetTable / OnRespawn / reload / Recce) and in replays, track silently without firing!
    if C.recce_active or C.in_replay or now < C.sync_game_end_until or C.last_game_note_end == nil then
        C.last_game_note_end = game_end
        return
    end

    -- Stage restart / respawn (game_end jumped backwards): re-sync cleanly & stop stale audio
    if game_end < C.last_game_note_end then
        log("Restart/Respawn rilevato (note_end %d -> %d)", C.last_game_note_end, game_end)
        C.last_game_note_end = game_end
        C.pending_hybrid_clips = {}
        C.pending_hybrid_max = 0.0
        C.trigger_custom_audio({}, true, true)
        return
    end

    if C.voice_mode == "native" then
        C.last_game_note_end = game_end
        return
    end

    if game_end == C.last_game_note_end then return end

    local prev_end = C.last_game_note_end
    C.last_game_note_end = game_end

    -- Sanity guard: if game_end jumped by > 12 notes at once (e.g. teleport / skip), just sync silently!
    if (game_end - prev_end) > 12 then
        log("Salto note rilevato (%d -> %d), sincronizzazione silenziosa", prev_end, game_end)
        return
    end

    -- Collect clips for the EXACT notes (prev_end + 1 .. game_end) that the game JUST called!
    local triggered_clips = {}
    local any_official = false
    local last_clip = nil
    for idx = prev_end + 1, game_end do
        local n = C.notes[idx]
        if n then
            if note_has_official_tokens(n) then any_official = true end
            local cl = resolve_note_clips(n, C.voice_mode)
            for _, ref in ipairs(cl) do
                if ref ~= last_clip then
                    triggered_clips[#triggered_clips + 1] = ref
                    last_clip = ref
                end
            end
        end
    end

    if #triggered_clips == 0 then return end

    local first_at = (C.notes[prev_end + 1] and C.notes[prev_end + 1].at) or 0
    log("[Sync Gioco] Note #%d..#%d @ %.0fm (car=%.0fm, mode=%s): %s",
        prev_end + 1, game_end, first_at, (car and car.m) or 0, C.voice_mode, table.concat(triggered_clips, ", "))

    if C.voice_mode == "custom" then
        C.trigger_custom_audio(triggered_clips, false, false)
    elseif C.voice_mode == "hybrid" then
        if any_official then
            for _, ref in ipairs(triggered_clips) do
                C.pending_hybrid_clips[#C.pending_hybrid_clips + 1] = ref
            end
            -- Wait for FMOD to finish speaking the game's words for THIS exact note!
            C.pending_hybrid_until = now + 0.30
            C.pending_hybrid_max   = now + 2.6
        else
            -- Pure custom note (no official tokens) -> play immediately right on cue!
            C.trigger_custom_audio(triggered_clips, false, false)
        end
    end
end

-- Execute incoming commands from Monitor 2 Companion App (ipc/cmd.json)
local function poll_commands()
    local s = read_file_safe(IPC_DIR .. "cmd.json")
    if not s or #s < 2 then return end
    local cmd = JSON.decode(s)
    if not cmd or type(cmd.seq) ~= "number" or cmd.seq == C.last_cmd_seq then return end
    C.last_cmd_seq = cmd.seq
    os.remove(IPC_DIR .. "cmd.json") -- read: the DLL can write the next one

    local op = cmd.op
    if op == "goto" then
        C.auto_fly_kmh = 0.0
        C.goto_recce(tonumber(cmd.m) or 0.0, cmd.cam_mode)
    elseif op == "move" then
        C.auto_fly_kmh = 0.0
        C.move_recce(tonumber(cmd.delta) or 0.0)
    elseif op == "cam_mode" then
        C.cam_mode = cmd.mode or "hood"
        if C.recce_active then C.goto_recce(C.recce_dist_m, C.cam_mode) end
    elseif op == "auto_fly" then
        local spd = tonumber(cmd.speed_kmh) or 0.0
        C.auto_fly_kmh = spd
        if spd > 0 and not C.recce_active then
            C.goto_recce(C.get_active_distance_m() or C.stage_min_m or 0.0)
        end
    elseif op == "exit_recce" then
        C.exit_recce()
    elseif op == "set_voice_settings" then
        if cmd.voice_mode == "native" or cmd.voice_mode == "hybrid" or cmd.voice_mode == "custom" then
            C.voice_mode = cmd.voice_mode
        end
        if type(cmd.voice_pack) == "string" then C.voice_pack = cmd.voice_pack end
        local old_shift = C.timing_shift_m()
        set_timing(cmd.timing_mode, cmd.timing_speed_kmh)
        if type(cmd.custom_volume) == "number" then C.custom_volume = cmd.custom_volume end
        if type(cmd.audio_device_id) == "number" then C.audio_device_id = cmd.audio_device_id end
        C.apply_voice_mode_to_audio_comp()
        C.reset_audio_scheduler(false)
        C.say("mod.voice", "Voice: {mode}{pack}", { mode = C.voice_mode, pack = (C.voice_mode == "custom" and #C.voice_pack > 0) and (" (" .. C.voice_pack .. ")") or "" })
        local shift = C.timing_shift_m()
        if shift ~= old_shift and C.table_obj and C.table_obj:IsValid() and C.apply_to_game() then
            if shift == 0 then
                C.say("mod.timing.normal", "Calls at the game's normal time")
            elseif shift > 0 then
                C.say("mod.timing.early", "Calls moved {m}m earlier", { m = string.format("%.0f", shift) })
            else
                C.say("mod.timing.late", "Calls moved {m}m later", { m = string.format("%.0f", -shift) })
            end
        end
        C.publish_stage()
    elseif op == "play_note" then
        if type(cmd.notes) == "table" then
            C.notes = deep_copy_notes(cmd.notes)
            C.dirty = true
        end
        C.play_notes_range(tonumber(cmd.idx) or 1, tonumber(cmd.idx) or 1)
    elseif op == "play_range" then
        if type(cmd.notes) == "table" then
            C.notes = deep_copy_notes(cmd.notes)
            C.dirty = true
        end
        C.play_notes_range(tonumber(cmd.start_idx) or 1, tonumber(cmd.end_idx) or 1)
    elseif op == "stop_audio" then
        C.pending_hybrid_clips = {}
        C.trigger_custom_audio({}, true, true)
    elseif op == "sync_notes" then
        if type(cmd.notes) == "table" then
            C.notes = deep_copy_notes(cmd.notes)
            C.dirty = true
            if cmd.apply_now then
                C.apply_to_game()
            end
            C.publish_stage()
        end
    elseif op == "save_profile" then
        if type(cmd.notes) == "table" then C.notes = deep_copy_notes(cmd.notes) end
        if cmd.voice_mode then C.voice_mode = cmd.voice_mode end
        if type(cmd.voice_pack) == "string" then C.voice_pack = cmd.voice_pack end
        set_timing(cmd.timing_mode, cmd.timing_speed_kmh)
        if type(cmd.custom_volume) == "number" then C.custom_volume = cmd.custom_volume end
        if type(cmd.audio_device_id) == "number" then C.audio_device_id = cmd.audio_device_id end
        C.save_profile(cmd.profile or C.active_profile)
    elseif op == "load_profile" then
        C.load_profile(cmd.profile or "Stock", true)
    elseif op == "restore_stock" then
        C.restore_stock()
    elseif op == "bm_add" then
        if not C.add_bookmark(tonumber(cmd.m), cmd.text) then C.publish_stage() end
    elseif op == "bm_update" then
        C.update_bookmark(cmd.id, cmd.text, cmd.audio)
    elseif op == "bm_delete" then
        C.delete_bookmark(cmd.id)
    elseif op == "clear_bookmarks" then
        C.clear_bookmarks()
    elseif op == "set_hud_badge" then
        if type(cmd.pos) == "string" then
            C.hud_badge_pos = cmd.pos
            C.say("mod.badge", "HUD badge: {pos}", { pos = cmd.pos })
            C.publish_stage()
        end
    elseif op == "request_geo" then
        C.send_geo()
    elseif op == "request_stage" then
        C.find_stage_components()
        C.publish_stage()
    end
end

-- Called every ~40ms on GameThread
function C.tick_bridge(dt)
    pcall(poll_commands)
    pcall(tick_recording)

    -- Smooth Continuous Recce Glide
    if C.recce_active and C.auto_fly_kmh > 0.5 then
        local step = (C.auto_fly_kmh / 3.6) * (dt or 0.04)
        local max_m = math.max((C.stage_max_m or 0.0) + 120.0, C.spline_len_m or 0.0)
        if C.recce_dist_m + step >= max_m then
            C.auto_fly_kmh = 0.0
        else
            C.goto_recce(C.recce_dist_m + step)
        end
    end

    -- Replay started or ended: stop every voice, or hand it back without repeating old notes
    local replay = is_replay_playing()
    if replay ~= C.in_replay then
        C.in_replay = replay
        log(replay and "Replay in corso: navigatore in silenzio" or "Replay finito: navigatore attivo")
        C.reset_audio_scheduler(replay)
        C.apply_voice_mode_to_audio_comp()
    end

    -- Keep co-driver audio unmuted in external/Recce/Drone cameras (unless 100% Custom mode or a replay)
    if C.voice_mode ~= "custom" and not C.in_replay then
        unmute_codriver_audio(false)
    end

    -- Keep Recce Camera locked as view target while in Recce mode!
    if C.recce_active and C.recce_cam and C.recce_cam:IsValid() then
        local pc = UEHelpers.GetPlayerController()
        if pc and pc:IsValid() then
            pcall(function()
                local vt = pc:GetViewTarget()
                if not (vt and vt:IsValid() and vt:GetAddress() == C.recce_cam:GetAddress()) then
                    pc:SetViewTargetWithBlend(C.recce_cam, 0.0, 0, 0.0, false)
                end
            end)
        end
    end

    -- Telemetry + Live Driving Voice Scheduler
    C.live_seq = C.live_seq + 1
    local car = C.get_car_telemetry()
    if C.spline_needs_pawn_check and car and car.m ~= nil then
        local prev_dir, prev_off = C.spline_dir, C.spline_offset_cm
        calibrate_spline()
        if C.spline_dir ~= prev_dir or math.abs(C.spline_offset_cm - prev_off) > 50.0 then
            C.publish_stage()
        end
    elseif C.table_name and not C.start_m and car and car.m then
        -- Car still for a second = start line. Until now Early kept clear of the first original note: redo it with the real limit
        if C.still_m and math.abs(car.m - C.still_m) < 0.5 then
            C.still_n = C.still_n + 1
            if C.still_n >= 25 then
                C.start_m, C.still_m = car.m, nil
                if C.timing_shift_m() > 0 then
                    local custom = C.custom_active
                    pcall(C.apply_to_game)
                    C.custom_active = custom
                end
            end
        else
            C.still_m, C.still_n = car.m, 0
        end
    end
    pcall(tick_voice_scheduler, car)

    local cam_x, cam_y, cam_yaw = nil, nil, nil
    if C.recce_active and C.recce_cam and C.recce_cam:IsValid() then
        pcall(function()
            local p = C.recce_cam:K2_GetActorLocation()
            local r = C.recce_cam:K2_GetActorRotation()
            cam_x, cam_y, cam_yaw = p.X / 100.0, p.Y / 100.0, r.Yaw
        end)
    end
    local live = {
        seq = C.live_seq,
        stage_rev = C.stage_rev,
        table_name = C.table_name,
        recce_active = C.recce_active,
        recce_m = math.floor((C.recce_dist_m or 0) * 10) / 10,
        cam_mode = C.cam_mode,
        auto_fly_kmh = C.auto_fly_kmh,
        voice_mode = C.voice_mode,
        voice_pack = C.voice_pack,
        cam_x = cam_x and (math.floor(cam_x * 10) / 10) or nil,
        cam_y = cam_y and (math.floor(cam_y * 10) / 10) or nil,
        cam_yaw = cam_yaw and (math.floor(cam_yaw * 10) / 10) or nil,
        car_m = car and car.m and (math.floor(car.m * 10) / 10) or nil,
        car_x = car and (math.floor(car.x * 10) / 10) or nil,
        car_y = car and (math.floor(car.y * 10) / 10) or nil,
        car_yaw = car and (math.floor(car.yaw * 10) / 10) or nil,
        speed_kmh = car and (math.floor(car.speed_kmh * 10) / 10) or 0,
        game_note_end = C.last_game_note_end,
        recording = C.rec ~= nil,
        status = C.last_status,
        active_profile = C.active_profile,
        dirty = C.dirty,
    }
    write_file_safe(IPC_DIR .. "live.json", JSON.encode(live, false))
end

-- Open v0.53 Multimonitor Studio window silently via studio_v05.dll (ZERO black windows!)
function C.launch_multimonitor()
    if SRV_OPEN then
        pcall(SRV_OPEN)
        C.say("mod.studio.opened", "Studio v0.53 open! (http://127.0.0.1:47841)")
    else
        C.say("mod.studio.noDll", "studio_v05.dll not loaded — check Scripts/studio_v05.dll")
    end
end

return C
