-- ACRPacenoteStudio v0.52.0-beta: Main UE4SS entry point
-- Isolated from v1, v2, and v3 (uses %LOCALAPPDATA%\PacenoteStudio\ and port 47841).
-- Hotkeys:
--   F11      : Apri / Chiudi la barra
--   Alt+F6   : Aggiungi segnalibro rapido sulla mappa alla posizione attuale
--   Ctrl+F6  : Segnalibro con nota vocale (premere di nuovo per finire di registrare)
--   Alt+F9   : Hot-Reload v0.52 senza riavviare il gioco
-- Tranne Alt+F9, si possono dare anche a un pulsante di volante o altra periferica (editor, pulsante del gamepad).

local HERE = (debug.getinfo(1, "S").source or ""):match("^@(.*[/\\])") or ""

local CORE, BAR

local function load_modules()
    if BAR and BAR.open then pcall(function() BAR.toggle() end)
    elseif BAR then pcall(function() BAR.destroy() end) end
    if BAR and BAR.destroy_badge then pcall(function() BAR.destroy_badge() end) end
    CORE = dofile(HERE .. "studio_core_v05.lua")
    BAR = dofile(HERE .. "ui_bar_v05.lua")
    BAR.init(CORE)
    CORE.log("Ready (v0.52.0-beta)! F11=Studio bar | Alt+F6=Bookmark | Ctrl+F6=Voice note | Alt+F9=Hot-Reload | http://127.0.0.1:47841")
end

load_modules()

-- Same actions for the keyboard and for the buttons of wheels and other devices
local ACTIONS = {
    bar = function() BAR.toggle() end,
    bookmark = function()
        if CORE.find_stage_components() then CORE.add_bookmark() end
    end,
    voice = function()
        if CORE.rec or CORE.find_stage_components() then CORE.toggle_voice_bookmark() end
    end,
    dellast = function()
        if CORE.find_stage_components() then CORE.delete_last_bookmark() end
    end,
}

local function on_key(action)
    return function() ExecuteInGameThread(function() pcall(ACTIONS[action]) end) end
end

RegisterKeyBind(Key.F11, on_key("bar"))
RegisterKeyBind(Key.F6, { ModifierKey.ALT }, on_key("bookmark"))
RegisterKeyBind(Key.F6, { ModifierKey.CONTROL }, on_key("voice"))

RegisterKeyBind(Key.F9, { ModifierKey.ALT }, function()
    ExecuteInGameThread(function()
        local ok, err = pcall(load_modules)
        if not ok then print("[ACRPacenoteStudio v0.52] Hot-Reload error: " .. tostring(err) .. "\n")
        else pcall(function() CORE.find_stage_components() end) end
    end)
end)

local tick_count = 0
local in_flight = false
local last_clock = os.clock()

LoopAsync(40, function()
    if in_flight then return false end
    in_flight = true
    ExecuteInGameThread(function()
        local now = os.clock()
        local dt = math.max(0.005, math.min(0.15, now - last_clock))
        last_clock = now
        tick_count = tick_count + 1
        pcall(function()
            if tick_count % 37 == 1 then
                CORE.find_stage_components()
            end
            CORE.tick_bridge(dt)
            BAR.tick()
        end)
        for action, run in pairs(ACTIONS) do
            pcall(function() if CORE.button_pressed(action) then run() end end)
        end
        in_flight = false
    end)
    return false
end)
