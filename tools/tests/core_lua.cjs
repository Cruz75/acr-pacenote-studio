// Prova il motore Lua vero (main, core, barra) senza gioco: UE4SS e acrnative.dll sono simulati, i file stanno in memoria.
//   In una cartella fuori dal progetto: npm i wasmoon, poi
//   node core_lua.cjs <cartella Scripts> <cartella che contiene node_modules>
const fs = require("fs"), path = require("path");
const [, , SCRIPTS, MODS] = process.argv;
const { LuaFactory } = require(require.resolve("wasmoon", { paths: [path.resolve(MODS)] }));

const MOCK = String.raw`
-- ===== UE4SS simulato =====
local clock = 100.0
os.clock = function() return clock end
function advance(s) clock = clock + s end
local realprint = print
LOG = {}
print = function(s) LOG[#LOG + 1] = tostring(s) end
say = realprint

local addr = 0x1000
local function obj(t) t = t or {}; addr = addr + 0x1000; local a = addr
  t.IsValid = t.IsValid or function() return true end
  t.GetAddress = function() return a end
  return t end
function FName(s) return { ToString = function() return s end, s = s } end
function FText(s) return s end
local arr = function(list) return { ForEach = function(_, f) for i, v in ipairs(list) do f(i, v) end end, GetArrayNum = function() return #list end } end

-- tabella note del gioco
TABLE = obj({ rows = {} })
TABLE.GetFullName = function() return "DataTable /Game/DT_Test.DT_Test" end
function TABLE:ForEachRow(f) for _, r in ipairs(self.rows) do f(r.name, r.data) end end
function TABLE:EmptyTable() self.rows = {} end
function TABLE:AddRow(n, d) local tk = d.TokenList.Tokens; d.TokenList = { Tokens = arr(tk) }; d.raw = tk; self.rows[#self.rows + 1] = { name = n, data = d } end
function TABLE:FindRow(n) for _, r in ipairs(self.rows) do if r.name == n then return r.data end end end
function stock_table()
  TABLE.rows = {}
  for i, d in ipairs({ 15, 271, 400, 410, 900 }) do
    TABLE:AddRow("Row_" .. i, { SplineDistanceM = d + 0.25, LengthM = 40, TokenList = { Tokens = { FName(i == 2 and "AND" or "Left4") } }, LinkToNext = false, Description = "", SavedLocation = { X = d * 100.0, Y = 5.0, Z = 1.0 } })
  end
end
stock_table()
function dists() local o = {}; for i, r in ipairs(TABLE.rows) do o[i] = r.data.SplineDistanceM end; return o end

CAR = { m = 2.0 }
local spline = obj({ GetSplineLength = function() return 200000.0 end,
  GetDistanceAlongSplineAtLocation = function(_, p) return p.X end,
  GetLocationAtDistanceAlongSpline = function(_, cm) return { X = cm, Y = 5.0, Z = 1.0 } end })
local pawn = obj({ K2_GetActorLocation = function() return { X = CAR.m * 100.0, Y = 5.0, Z = 1.0 } end, K2_GetActorRotation = function() return { Yaw = 0.0 } end })
local sh = obj()
NOTE_END = 0
local state = obj({ Table = TABLE, StateHandler = sh, Pawn = pawn, SplineActor = obj({ CenterSpline = spline }), OnRespawn = function() RESPAWNS = (RESPAWNS or 0) + 1 end })
state.GetFullName = function() return "PacenoteStateComponent /Game/X.X:PersistentLevel.P" end
WRITES, AUDIO_TICK = {}, nil
local audio = obj({ Handler = obj(), SetComponentTickEnabled = function(_, on) AUDIO_TICK = on end })
REPLAY_FLAG = false
function unmuted() return WRITES[audio.Handler:GetAddress() + 0x4C] ~= nil end
REPLAY = nil -- nil = il gioco non ha un ReplayManager
local replay_mgr = obj({ IsPlaying = function(_, pending) assert(pending == false); return REPLAY end })
replay_mgr.GetFullName = function() return "BC_ReplayManager_C /Game/X.X:PersistentLevel.R" end
audio.GetFullName = function() return "PacenoteAudioComponent /Game/X.X:PersistentLevel.A" end
STAGE = true
function FindAllOf(n) if n == "PacenoteStateComponent" and STAGE then return { state } elseif n == "PacenoteAudioComponent" then return { audio } elseif n == "ReplayManager" and REPLAY ~= nil then return { replay_mgr } end end
function FindFirstOf() end
PAUSED = false
PC = nil -- giocatore: serve solo alle prove sul mouse
MODES = {}

-- UMG: qualsiasi metodo o campo risponde; i clic si danno da fuori
WIDGETS = {}
local function widget(path) local w = { path = path, vals = {} }; addr = addr + 0x1000; local a = addr
  local auto = function() return setmetatable({}, { __index = function(t, k) local v = setmetatable({}, getmetatable(t)); rawset(t, k, v); return v end }) end
  setmetatable(w, { __index = function(t, k)
    if k == "IsValid" then return function() return true end end
    if k == "GetAddress" then return function() return a end end
    if k == "SetText" then return function(_, s) w.text = s end end
    if k == "RemoveFromParent" then return function() w.gone = true end end
    if k == "SetContent" then return function(_, c) w.child = c end end
    if k == "IsHovered" or k == "IsPressed" then return function() return w.down == true or (k == "IsHovered" and w.hover == true) end end
    if k == "SetVisibility" then return function(_, v) w.vis = v end end
    if type(k) == "string" and (k:match("^Set") or k:match("^Add") or k == "RemoveFromParent") then return function() return widget("slot") end end
    if k == "Font" or k == "Background" then local v = auto(); rawset(t, k, v); return v end
  end })
  WIDGETS[#WIDGETS + 1] = w
  return w end
function StaticFindObject(p)
  local o = obj({ path = p })
  if p:find("GameplayStatics") then o.IsGamePaused = function() return PAUSED end end
  if p:find("WidgetBlueprintLibrary") then
    o.SetInputMode_GameAndUIEx = function() MODES[#MODES + 1] = "ui" end
    o.SetInputMode_GameOnly = function() MODES[#MODES + 1] = "game" end
  end
  return o
end
function StaticConstructObject(cls) return widget(cls.path) end
function button(label) for i = #WIDGETS, 1, -1 do local w = WIDGETS[i]; if w.path == "/Script/UMG.Button" and w.child and tostring(w.child.text):find(label, 1, true) then return w end end end
function shown(txt) for i = #WIDGETS, 1, -1 do if WIDGETS[i].text and tostring(WIDGETS[i].text):find(txt, 1, true) then return true end end return false end

local world = obj()
function new_world() world = obj() end
package.loaded["UEHelpers"] = { GetWorld = function() return world end, GetPlayerController = function() return PC end, GetGameInstance = function() return obj() end }
REC = { starts = 0, stops = 0 }
package.loadlib = function(p, fn)
  if fn == "acr_native" then return function(op, a, b, c)
    if op == "write" then WRITES[a] = b; if a == audio:GetAddress() + 0x102 then REPLAY_FLAG = true end end
    if op == "find" then return 0x99 elseif op == "read" then if a == sh:GetAddress() + 0x84 then return NOTE_END end return 0 end
    return 0 end end
  if fn == "studio_v05_rec_start" then return function() REC.starts = REC.starts + 1 end end
  if fn == "studio_v05_rec_stop" then return function() REC.stops = REC.stops + 1 end end
  local action = fn:match("^studio_v05_btn_(%w+)$")
  if action then
    if OLD_DLL then return nil end
    return function(v) if PRESSED[action] then PRESSED[action] = nil; return v end end
  end
  return function() end
end
PRESSED = {}
KEYS = {}; Key = setmetatable({}, { __index = function(_, k) return k end }); ModifierKey = Key
function RegisterKeyBind(k, m, f) if f then KEYS[m[1] .. "+" .. k] = f else KEYS[k] = m end end
function ExecuteInGameThread(f) f() end
function LoopAsync(_, f) LOOP = f end
function run(sec) for _ = 1, math.floor(sec / 0.04 + 0.5) do advance(0.04); LOOP() end end

-- ===== accesso ai file come fa la DLL =====
D = ".\\PacenoteStudio\\"
function slurp(p) local f = io.open(D .. p, "rb"); if not f then return nil end; local s = f:read("*a"); f:close(); return s end
function spit(p, s) local f = assert(io.open(D .. p, "wb")); f:write(s); f:close() end
SEQ = 100
function cmd(json) SEQ = SEQ + 1; spit("ipc\\cmd.json", json:sub(1, -2) .. ',"seq":' .. SEQ .. "}"); run(0.08) end
`;

const TEST = String.raw`
local J = dofile("/mod/json.lua")
local fails = 0
local function ok(n, c, x) if not c then fails = fails + 1 end; say((c and "OK   " or "FAIL ") .. n .. (x ~= nil and (" -> " .. (type(x) == "table" and J.encode(x) or tostring(x))) or "")) end
local function stage() return J.decode(slurp("ipc\\stage.json")) end
local function live() return J.decode(slurp("ipc\\live.json")) end
local function near(a, b) return #a == #b and (function() for i = 1, #a do if math.abs(a[i] - b[i]) > 0.06 then return false end end return true end)() end
local S0 = { 15.25, 271.25, 400.25, 410.25, 900.25 }
local N2 = '{"op":"sync_notes","apply_now":true,"notes":[{"at":100,"len":40,"tokens":["Left4","AND"]}]}'

-- dati delle versioni con una cartella ciascuna
local function old(v, p, s) local f = assert(io.open(".\\ACRPacenoteStudio" .. v .. "\\" .. p, "wb")); f:write(s); f:close() end
old("V043", "active_profiles.json", '{"DT_A":"Stock","DT_B":"Stock","DT_C":"nuovo"}')
old("V042", "active_profiles.json", '{"DT_A":"gara","DT_B":"scartato","DT_C":"vecchio","DT_D":"pioggia"}')
old("V043", "profiles\\DT_B__scartato.json", "{}")
old("V041", "active_profiles.json", "rotto {")
old("V042", "bookmarks.json", '{"DT_A":[],"DT_B":[{"id":"2","m":20,"text":"b42"}]}')
old("V041", "bookmarks.json", '{"DT_A":[{"id":"1","m":10,"text":"a41"}],"DT_B":[{"id":"3","m":30,"text":"b41"}]}')

-- The core that main.lua loads, to look at its state where the fake game cannot (the free camera is not simulated)
local CORE_SEEN
do local df = dofile; dofile = function(p) local r = df(p); if tostring(p):find("studio_core_v05", 1, true) then CORE_SEEN = r end; return r end end
dofile("/mod/main.lua")
do
  local a, b = J.decode(slurp("active_profiles.json")), J.decode(slurp("bookmarks.json"))
  ok("profili attivi: Stock non nasconde il profilo di prima", a.DT_A == "gara" and a.DT_D == "pioggia", a)
  ok("profili attivi: una scelta vera resta", a.DT_B == "Stock" and a.DT_C == "nuovo")
  ok("segnalibri: elenco vuoto riempito, altrimenti vince il piu' recente", b.DT_A[1].text == "a41" and #b.DT_B == 1 and b.DT_B[1].text == "b42", b)
end
run(2)
ok("prova caricata", stage() and stage().table_name == "DT_Test", stage() and stage().status)
ok("AND letto come And", stage().notes[2].tokens[1] == "And")
ok("niente da salvare all'inizio", stage().unsaved == false)
ok("Normale: tabella del gioco non toccata", TABLE.rows[1].name == "Row_1" and near(dists(), S0))

-- Presto / Tardi
cmd('{"op":"set_voice_settings","voice_mode":"native","timing_mode":"early","timing_speed_kmh":90}')  -- 1.2 s a 90 km/h = 30 m
ok("Presto: tabella spostata di 30 m, partenza protetta", near(dists(), { 15.25, 241.25, 370.25, 380.25, 870.25 }), dists())
ok("Presto: le note dell'editor restano vere", near({ stage().notes[2].at }, { 271.25 }) and stage().unsaved == false, stage().status)
cmd('{"op":"set_voice_settings","timing_mode":"late","timing_speed_kmh":90}')
ok("Tardi: 25 m dopo", near(dists(), { 40.25, 296.25, 425.25, 435.25, 925.25 }), dists())
local r = RESPAWNS
cmd('{"op":"set_voice_settings","timing_mode":"late","timing_speed_kmh":90,"custom_volume":1.5}')
ok("cambiare il volume non riscrive le note", RESPAWNS == r)
cmd('{"op":"set_voice_settings","timing_mode":"normal","timing_speed_kmh":90}')
ok("Normale: distanze originali", near(dists(), S0), dists())

-- Alt+F9 con tabella spostata: gli originali restano quelli veri
cmd('{"op":"set_voice_settings","timing_mode":"early","timing_speed_kmh":90}')
spit("active_profiles.json", '{"DT_Test":"Stock"}'); KEYS["ALT+F9"](); run(2)
ok("recupero una volta sola", J.decode(slurp("active_profiles.json")).DT_D == nil)
ok("dopo Alt+F9 gli originali sono intatti", near({ stage().stock_notes[2].at, stage().notes[2].at }, { 271.25, 271.25 }) and near(dists(), S0), { stage().stock_notes[2].at, dists()[2] })

-- note ravvicinate vicino alla partenza: ordine conservato, mai prima della linea
cmd('{"op":"set_voice_settings","timing_mode":"early","timing_speed_kmh":180}')
cmd('{"op":"sync_notes","apply_now":true,"notes":[{"at":10,"tokens":["Left4"]},{"at":30,"tokens":["Left4"]},{"at":35,"tokens":["Left4"]},{"at":40,"tokens":["Left4"]},{"at":200,"tokens":["Left4"]}]}')
do local d, good = dists(), true
  for i = 1, #d do if i > 1 and d[i] <= d[i - 1] then good = false end; if d[i] < 10 then good = false end end
  ok("partenza: ordine giusto e nessuna nota dietro l'auto", good and near({ d[5] }, { 140 }), d) end
ok("modifiche segnalate come non salvate", stage().unsaved == true)

-- profili
cmd('{"op":"save_profile","profile":"P1","notes":[{"at":300,"len":40,"tokens":["Right3"]}],"voice_mode":"hybrid","voice_pack":"","timing_mode":"early","timing_speed_kmh":120}')
ok("salvato: niente in sospeso", stage().unsaved == false and near(dists(), { 260 }), dists())
cmd('{"op":"restore_stock"}')
cmd('{"op":"set_voice_settings","timing_mode":"normal"}')
ok("Stock: originali", near(dists(), S0) and stage().unsaved == false)
cmd('{"op":"load_profile","profile":"P1"}')
ok("il profilo riporta anticipo e velocita'", stage().timing_mode == "early" and stage().timing_speed_kmh == 120 and near(dists(), { 260 }), dists())

-- cambio tappa: senza un profilo suo si sente il gioco, con il profilo torna lui
cmd('{"op":"save_profile","profile":"P2","notes":[{"at":300,"len":40,"tokens":["Right3"]}],"voice_mode":"custom","voice_pack":"","timing_mode":"early","timing_speed_kmh":120}')
spit("active_profiles.json", '{"DT_Test":"Stock"}'); new_world(); stock_table(); run(2); WRITES = {}; run(0.2)
ok("tappa senza profilo dopo un 100% Custom: note e voce del gioco", stage().active_profile == "Stock" and stage().voice_mode == "native" and stage().timing_mode == "normal" and near(dists(), S0) and unmuted() and AUDIO_TICK == true, { stage().active_profile, stage().voice_mode, stage().timing_mode, dists() })
spit("active_profiles.json", '{"DT_Test":"P2"}'); new_world(); stock_table(); run(2)
ok("tappa con profilo: ricaricato con la sua voce e i suoi tempi", stage().active_profile == "P2" and stage().voice_mode == "custom" and stage().timing_mode == "early" and near(dists(), { 260 }), { stage().active_profile, stage().voice_mode, stage().timing_mode, dists() })
cmd('{"op":"load_profile","profile":"P1"}')

-- segnalibri
CAR.m = 512
KEYS["ALT+F6"]()
local b = stage().bookmarks[1]
ok("Alt+F6 aggiunge nel punto giusto", b and b.m == 512 and b.text == "" and b.id:match("^%d+_%d+$") ~= nil, b)
cmd('{"op":"bm_update","id":"' .. b.id .. '","text":"muretto \\"sporco\\" è lì"}')
ok("commento salvato su disco", J.decode(slurp("bookmarks.json")).DT_Test[1].text == 'muretto "sporco" è lì', stage().bookmarks[1])
ok("i segnalibri non toccano le note", stage().unsaved == false)
run(0.1); ok("HUD: conferma", shown("BOOKMARK 512m"))
cmd('{"op":"load_profile","profile":"Stock"}')
ok("cambiando profilo i segnalibri restano", #stage().bookmarks == 1)

-- nota vocale
CAR.m = 800
KEYS["CONTROL+F6"](); run(0.5)
local name = slurp("ipc\\rec_name.txt")
ok("Ctrl+F6 aggiunge e registra", REC.starts == 1 and #stage().bookmarks == 2 and name == "Segnalibro_" .. stage().bookmarks[2].id and live().recording == true, name)
ok("HUD: REC visibile", shown("REC 0s"))
KEYS["CONTROL+F6"](); run(0.2)
ok("seconda pressione ferma, senza altri segnalibri", REC.stops == 1 and #stage().bookmarks == 2)
spit("audio\\" .. name .. ".wav", "RIFF"); run(0.1)
ok("nota vocale collegata", stage().bookmarks[2].audio == "custom:" .. name and live().recording == false and J.decode(slurp("bookmarks.json")).DT_Test[2].audio ~= nil, stage().status)
KEYS["CONTROL+F6"](); run(0.2); spit("ipc\\rec_error.txt", "microphone not available"); run(0.1)
ok("errore microfono: detto, segnalibro tenuto", stage().status:find("microphone not available") and stage().status_key == "mod.rec.error" and stage().status_args.error == "microphone not available" and #stage().bookmarks == 3 and stage().bookmarks[3].audio == nil and slurp("ipc\\rec_error.txt") == nil, stage().status)
KEYS["CONTROL+F6"](); local n20 = slurp("ipc\\rec_name.txt"); run(20.2)
ok("si ferma da sola dopo 20 s", REC.stops == 2)
new_world(); STAGE = false; run(2) -- uscita dalla prova prima che il file sia pronto
ok("fuori dalla prova nessun segnalibro visibile", #stage().bookmarks == 0 and stage().table_name == nil)
spit("audio\\" .. n20 .. ".wav", "RIFF"); run(0.1)
KEYS["ALT+F6"](); ok("Alt+F6 fuori dalla prova non fa nulla", #J.decode(slurp("bookmarks.json")).DT_Test == 4)
STAGE = true; stock_table(); new_world(); run(2)
ok("rientrando i segnalibri ci sono, con la nota finita dopo", #stage().bookmarks == 4 and stage().bookmarks[4].audio == "custom:" .. n20, #stage().bookmarks)

-- eliminazione
cmd('{"op":"bm_delete","id":"' .. stage().bookmarks[2].id .. '"}')
ok("eliminato con il suo audio", #stage().bookmarks == 3 and slurp("audio\\" .. name .. ".wav") == nil)
KEYS.F11(); run(0.2)
ok("barra F11: editor, torna in auto, segnalibri e chiudi", button("OPEN EDITOR") and button("BACK TO CAR") and button("+ BOOKMARK") and button("+ VOICE NOTE") and button("DELETE LAST") and button("X") and not (button("GAME VOICE") or button("RECCE") or button("HOOD") or button("50m")) and true)
local del = button("DELETE LAST"); del.down = true; run(0.04); del.down = false; del.hover = true; run(0.04)
ok("Elimina ultimo dalla barra", #stage().bookmarks == 2 and slurp("audio\\" .. n20 .. ".wav") == nil)
KEYS.F11(); run(0.1)
cmd('{"op":"clear_bookmarks"}')
ok("elimina tutti", #stage().bookmarks == 0 and #J.decode(slurp("bookmarks.json")).DT_Test == 0)

cmd('{"op":"set_voice_settings","voice_mode":"hybrid"}')
ok("messaggio con chiave e valori, inglese per la barra", stage().status == "Voice: Hybrid" and stage().status_key == "mod.voice" and stage().status_args.mode == "hybrid", stage().status)
cmd('{"op":"set_voice_settings","voice_mode":"native"}')

-- segnalibri dei vecchi profili
spit("profiles\\DT_Test__Vecchio.json", '{"notes":[{"at":50,"tokens":["AND"]}],"bookmarks":[{"m":77,"label":"Segnalibro @ 77m"},{"m":88,"label":"buca"}]}')
cmd('{"op":"load_profile","profile":"Vecchio"}')
ok("cancellati tutti: il vecchio profilo non li riporta", #stage().bookmarks == 0)
spit("bookmarks.json", "{}"); KEYS["ALT+F9"](); run(2)
cmd('{"op":"load_profile","profile":"Vecchio"}')
ok("prima volta: presi dal vecchio profilo", #stage().bookmarks == 2 and stage().bookmarks[1].text == "" and stage().bookmarks[2].text == "buca", stage().bookmarks)
ok("profilo vecchio con AND: And, niente da salvare", stage().notes[1].tokens[1] == "And" and stage().unsaved == false)

-- partenza reale
new_world(); CAR.m = 180; stock_table(); run(0.2)
cmd('{"op":"restore_stock"}'); cmd('{"op":"set_voice_settings","timing_mode":"early","timing_speed_kmh":90}')
run(2)
ok("Presto scelto prima della prova: entrando in tappa senza profilo, tempi normali", stage().timing_mode == "normal" and near(dists(), S0), dists())
cmd('{"op":"set_voice_settings","timing_mode":"early","timing_speed_kmh":90}')
ok("partenza a 180 m: nessuna nota portata prima di 200 m", near(dists(), { 15.25, 241.25, 370.25, 380.25, 870.25 }), dists())
-- note automatiche: strada fitta su richiesta
cmd('{"op":"restore_stock"}'); cmd('{"op":"set_voice_settings","timing_mode":"normal"}')
cmd('{"op":"sync_notes","apply_now":true,"notes":[{"at":400,"len":40,"tokens":["Left4"]}]}')
local before, sp = dists(), #stage().spline
ok("senza richiesta nessun dato in piu'", stage().geo == nil)
cmd('{"op":"request_geo"}')
local g = stage().geo -- le posizioni salvate nella tabella finta stanno 25 cm prima delle note
ok("strada fitta: ogni 3 m, dalle note originali e non dal profilo con una nota sola", g and g.stage == "DT_Test" and g.step_m == 3 and g.start_m == 0 and #g.x == math.floor((900.25 + 200) / 3) + 1 and math.abs(g.x[101] - 299.75) < 0.01, g and (#g.x .. " punti, da " .. g.start_m .. ", x[101]=" .. g.x[101] .. " passo " .. g.step_m))
ok("note, tabella e tracciato disegnato non cambiano", near(dists(), before) and #stage().notes == 1 and #stage().spline == sp)
ok("auto ferma oltre la prima nota: non e' la partenza", g.line_m == nil)
local gf = J.decode(slurp("ipc\\geo_DT_Test.json"))
ok("copia su disco con le note originali", gf and #gf.geo.x == #g.x and #gf.stock_notes == 5)
cmd('{"op":"cam_mode","mode":"roof"}'); cmd('{"op":"set_hud_badge","pos":"bl"}')
ok("mandata una volta sola", stage().geo == nil)
new_world(); CAR.m = 2; stock_table(); run(2); cmd('{"op":"request_geo"}'); g = stage().geo
ok("linea di partenza", g and g.line_m and math.abs(g.line_m - 2) < 0.5, g and g.line_m)
new_world(); STAGE = false; run(2); cmd('{"op":"request_geo"}')
ok("fuori dalla prova: risponde senza dati", stage().geo and stage().geo.error == true)
STAGE = true

-- replay: il navigatore tace, poi riprende
local function played() local a = J.decode(slurp("ipc\\audio_play.json") or "{}"); return a and a.clips and #a.clips or 0, a and a.stop end
NOTE_END = 0; new_world(); stock_table(); run(2)
WRITES = {}; run(0.2)
ok("senza ReplayManager: voce attiva come prima", unmuted() and AUDIO_TICK == true)
REPLAY = false; run(2); WRITES = {}; run(0.2)
ok("in guida (il gioco registra): voce attiva", unmuted() and AUDIO_TICK == true)
REPLAY = true; run(0.4); WRITES = {}; run(3)
ok("replay, voce del gioco: muta e mai riattivata", not unmuted() and AUDIO_TICK == false)
REPLAY = false; run(0.4); WRITES = {}; run(0.2)
ok("finito il replay la voce torna", unmuted() and AUDIO_TICK == true)
for _, mode in ipairs({ "hybrid", "custom" }) do
  cmd('{"op":"set_voice_settings","voice_mode":"' .. mode .. '"}')
  cmd('{"op":"sync_notes","apply_now":true,"notes":[{"at":100,"tokens":["Custom:a"]},{"at":200,"tokens":["Custom:b"]},{"at":300,"tokens":["Custom:c"]}]}')
  NOTE_END = 0; run(1); NOTE_END = 1; run(0.2)
  ok(mode .. ": in guida la clip parte", played() == 1)
  REPLAY = true; run(0.4)
  local n, stop = played()
  ok(mode .. ": entrando nel replay l'audio si ferma", n == 0 and stop == true)
  NOTE_END = 0; run(0.2); NOTE_END = 2; run(3)
  ok(mode .. ": nel replay nessuna clip", played() == 0)
  REPLAY = false; run(1)
  ok(mode .. ": uscendo nessuna nota vecchia", played() == 0)
  NOTE_END = 3; run(0.2)
  ok(mode .. ": la nota dopo parte", played() == 1)
end
ok("bActiveInReplay mai scritto", not REPLAY_FLAG)

-- icona: sempre il nome del profilo, asterisco se non e' come salvato
REPLAY = false; NOTE_END = 0; new_world(); stock_table(); run(2)
local function badge() for i = #WIDGETS, 1, -1 do local w = WIDGETS[i]; if not w.gone and type(w.text) == "string" and (w.text:find("^PS 0") or w.text:find(" · ", 1, true)) then return w.text end end end
for _, mode in ipairs({ "native", "hybrid", "custom" }) do
  cmd('{"op":"save_profile","profile":"Gara ' .. mode .. '","notes":[{"at":300,"len":40,"tokens":["Right3"]}],"voice_mode":"' .. mode .. '","voice_pack":"Pack","timing_mode":"normal"}'); run(2.5)
  ok("icona, voce " .. mode .. ": nome del profilo", badge() == "PS 0.53 · Gara " .. mode, badge())
end
cmd('{"op":"set_voice_settings","voice_mode":"hybrid"}'); run(0.1)
ok("voce cambiata senza salvare: asterisco", badge() == "PS 0.53 · Gara custom *", badge())
cmd('{"op":"load_profile","profile":"Gara custom"}'); run(0.1)
ok("profilo ricaricato: niente asterisco", badge() == "PS 0.53 · Gara custom", badge())
cmd('{"op":"sync_notes","notes":[{"at":310,"len":40,"tokens":["Right3"]}]}'); run(0.1)
ok("nota cambiata senza salvare: asterisco", badge() == "PS 0.53 · Gara custom *", badge())
cmd('{"op":"save_profile","profile":"Gara custom","voice_mode":"custom"}'); run(0.1)
ok("salvato: niente asterisco", badge() == "PS 0.53 · Gara custom", badge())
cmd('{"op":"restore_stock"}'); run(0.1)
ok("originali: Stock", badge() == "PS 0.53 · Stock", badge())
cmd('{"op":"set_voice_settings","voice_mode":"custom"}'); run(0.1)
ok("originali con voce 100% Custom rimasta: Stock *", badge() == "PS 0.53 · Stock *", badge())
cmd('{"op":"save_profile","profile":"' .. ("è"):rep(40) .. '","voice_mode":"native"}'); run(0.1)
ok("nome lunghissimo: tagliato senza rompere gli accenti", badge() == "PS 0.53 · " .. ("è"):rep(32) .. "…", badge())
cmd('{"op":"save_profile","profile":"Gara","voice_mode":"hybrid"}'); run(0.1)

-- pulsanti delle periferiche: stesse azioni della tastiera, una volta per pressione
cmd('{"op":"clear_bookmarks"}'); CAR.m = 600; run(0.5)
PRESSED.bookmark = true; run(0.5)
ok("pulsante segnalibro: uno solo", #stage().bookmarks == 1 and stage().bookmarks[1].m == 600, stage().bookmarks)
ok("conferma con il nome del profilo", badge() == "Gara · BOOKMARK 600m", badge())
local starts, stops = REC.starts, REC.stops
PRESSED.voice = true; run(1.2)
ok("pulsante nota vocale: registra, e il nome resta", REC.starts == starts + 1 and badge() == "Gara · REC 1s", badge())
PRESSED.voice = true; run(0.2)
ok("seconda pressione: ferma", REC.stops == stops + 1 and #stage().bookmarks == 2)
spit("audio\\" .. slurp("ipc\\rec_name.txt") .. ".wav", "RIFF"); run(0.2)
PRESSED.dellast = true; run(0.2)
ok("pulsante elimina ultimo", #stage().bookmarks == 1 and badge() == "Gara · DELETED 600m", badge())
PRESSED.dellast = true; run(0.2); PRESSED.dellast = true; run(0.2)
ok("niente da eliminare: detto", #stage().bookmarks == 0 and badge() == "Gara · NO BOOKMARKS", badge())
PRESSED.bar = true; run(2.5)
ok("pulsante barra: aperta, e l'icona resta", button("OPEN EDITOR") and badge() == "PS 0.53 · Gara", badge())

-- mouse: la radice della barra copre lo schermo e non deve prendere i clic del gioco
local function bar_root() for i = #WIDGETS, 1, -1 do local w = WIDGETS[i]; if w.path == "/Script/UMG.UserWidget" and not w.gone and w.vis ~= 3 then return w end end end
ok("la barra non copre i pulsanti del gioco", bar_root() and bar_root().vis == 4, bar_root() and bar_root().vis)
PRESSED.bar = true; run(0.2); ok("seconda pressione: chiusa", bar_root() == nil)
PC = obj({ bShowMouseCursor = true }); MODES = {}
KEYS.F11(); run(0.2); KEYS.F11(); run(0.2)
ok("aperta e chiusa in un menu: mouse del gioco intatto", #MODES == 0 and PC.bShowMouseCursor == true, MODES)
PC.bShowMouseCursor = false
KEYS.F11(); run(0.2); ok("in guida: il mouse compare", PC.bShowMouseCursor == true and MODES[1] == "ui", MODES)
KEYS.F11(); run(0.2); ok("chiudendo torna com'era", PC.bShowMouseCursor == false and MODES[#MODES] == "game", MODES)
KEYS.F11(); run(0.2); PAUSED = true; MODES = {}
KEYS.F11(); run(0.2); ok("menu di pausa aperto nel frattempo: il mouse resta", PC.bShowMouseCursor == true and #MODES == 0, MODES)
PAUSED = false; PC.bShowMouseCursor = false
KEYS.F11(); run(0.2); MODES = {}; new_world(); PC = obj({ bShowMouseCursor = true }); run(0.2)
ok("cambio di schermata con la barra aperta: il mouse del menu resta", PC.bShowMouseCursor == true and #MODES == 0, MODES)
PC = nil

STAGE = false; new_world(); run(2.5)
ok("fuori dalla prova: nessun nome", badge() == "PS 0.53 · F11", badge())
local saved = slurp("bookmarks.json")
PRESSED.bookmark, PRESSED.voice, PRESSED.dellast = true, true, true; run(0.3)
ok("pulsanti fuori dalla prova: nessun effetto", slurp("bookmarks.json") == saved)
STAGE = true; OLD_DLL = true; KEYS["ALT+F9"](); run(2); PRESSED.bookmark = true; run(0.3)
ok("DLL vecchia: pulsanti ignorati, il resto funziona", slurp("bookmarks.json") == saved and stage().table_name == "DT_Test")

-- BACK TO CAR in the F11 bar (0.53). Last, so the time it takes does not move the checks above
KEYS.F11(); run(0.2)
local function press(label) local b = button(label); b.down = true; run(0.04); b.down = false; b.hover = true; run(0.04); b.hover = false end
press("BACK TO CAR"); run(0.2)
ok("Torna in auto dalla barra, già in auto: non cambia niente", CORE_SEEN.recce_active == false and button("OPEN EDITOR") ~= nil)
CORE_SEEN.recce_active, CORE_SEEN.auto_fly_kmh = true, 60.0 -- in free camera, flying (the fake game cannot spawn the camera)
press("BACK TO CAR"); run(0.2)
ok("Torna in auto dalla barra: finisce ricognizione e volo", CORE_SEEN.recce_active == false and CORE_SEEN.auto_fly_kmh == 0 and button("BACK TO CAR") ~= nil)
KEYS.F11(); run(0.2)
for _, l in ipairs(LOG) do if l:lower():find("error") or l:find("Errore") then fails = fails + 1; say("LOG: " .. l) end end
say(fails == 0 and "\nTUTTO OK" or ("\n" .. fails .. " PROBLEMI"))
`;

(async () => {
  const factory = new LuaFactory();
  for (const f of fs.readdirSync(SCRIPTS).filter((f) => f.endsWith(".lua"))) await factory.mountFile(`/mod/${f}`, fs.readFileSync(path.join(SCRIPTS, f), "utf8"));
  const lua = await factory.createEngine();
  try { await lua.doString(MOCK + "\n" + TEST); } catch (e) { console.log("ERRORE LUA", e.message); process.exitCode = 1; }
})();
