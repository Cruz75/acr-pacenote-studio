-- ACRPacenoteStudio v0.53.0-beta: Compact In-Game Bar (F11) + Unobtrusive Active Status Badge
-- The passive HUD badge uses HitTestInvisible (ESlateVisibility = 3) so it NEVER blocks mouse clicks or game buttons.

local UEHelpers = require("UEHelpers")

local BAR = {}
BAR.open = false
local CORE = nil
local Z_ORDER_BAR   = 395
local Z_ORDER_BADGE = 390

local FONT_PATH = "/Game/Data/UI/Fonts/Rajdhani-Medium_Font.Rajdhani-Medium_Font"
local classes = {}
local font_obj = nil
local vertical_map = setmetatable({}, { __mode = "k" })

local function get_class(path)
    local c = classes[path]
    if not (c and c:IsValid()) then c = StaticFindObject(path); classes[path] = c end
    return c
end

local function make(kind, outer)
    local path = kind:find("/") and kind or ("/Script/UMG." .. kind)
    local o = StaticConstructObject(get_class(path), outer)
    if not (o and o:IsValid()) then error("UMG fail: " .. path) end
    return o
end

local function get_font()
    if font_obj == nil or (font_obj and not font_obj:IsValid()) then
        local ok, f = pcall(StaticFindObject, FONT_PATH)
        font_obj = (ok and f and f:IsValid()) and f or false
    end
    return font_obj
end

local function lin(hex, a)
    if not hex or hex == "-" or #hex < 6 then return { R = 0, G = 0, B = 0, A = 0 } end
    local function ch(i)
        local v = (tonumber(hex:sub(i, i + 1), 16) or 0) / 255.0
        return v <= 0.04045 and (v / 12.92) or (((v + 0.055) / 1.055) ^ 2.4)
    end
    return { R = ch(1), G = ch(3), B = ch(5), A = a or 1.0 }
end

local function slate(c) return { SpecifiedColor = c, ColorUseRule = 0 } end
local function pad(l, t, r, b) return { Left = l + 0.0, Top = (t or l) + 0.0, Right = (r or l) + 0.0, Bottom = (b or t or l) + 0.0 } end

local function make_text(tree, txt, sz, col, face)
    local tb = make("TextBlock", tree)
    local fi = tb.Font
    local f = get_font()
    if f then fi.FontObject = f end
    fi.Size = sz or 13
    fi.TypefaceFontName = FName(face or "SemiBold")
    tb:SetFont(fi)
    tb:SetColorAndOpacity(slate(lin(col or "F8FAFC")))
    tb:SetText(FText(tostring(txt or "")))
    return tb
end

local function make_panel(tree, fill, alpha, radius, outline, p)
    local b = make("Border", tree)
    local br = b.Background
    if (radius or 0) > 0 or outline then
        br.DrawAs = 4
        local r = (radius or 0) + 0.0
        br.OutlineSettings.CornerRadii = { X = r, Y = r, Z = r, W = r }
        br.OutlineSettings.RoundingType = 0
        br.OutlineSettings.Width = outline and 1.0 or 0.0
        br.OutlineSettings.Color = slate(lin(outline or "-"))
    else
        br.DrawAs = 1
    end
    b:SetBrush(br)
    b:SetBrushColor(lin(fill or "0F172A", alpha or 0.92))
    if p then b:SetPadding(pad(table.unpack(p))) else b:SetPadding(pad(0)) end
    return b
end

local function make_vbox(tree) local b = make("VerticalBox", tree); vertical_map[b] = true; return b end
local function make_hbox(tree) return make("HorizontalBox", tree) end
local function add_child(box, child, opts)
    opts = opts or {}
    local s = vertical_map[box] and box:AddChildToVerticalBox(child) or box:AddChildToHorizontalBox(child)
    if opts.pad then s:SetPadding(pad(table.unpack(opts.pad))) end
    if opts.fill then s:SetSize({ SizeRule = 1, Value = 1.0 }) end
    return s
end

-- Main interactive bar state
local root = nil
local buttons = {}
local needs_rebuild = false
local bar_rec = false -- recording state drawn on the bar

-- Subtle always-on passive status badge state (HitTestInvisible = never blocks clicks!)
local badge = nil
local badge_dot_tb = nil
local badge_txt_tb = nil
local badge_last_pos = nil
local badge_last_txt = nil
local badge_last_col = nil

-- A point of the screen each: the badge grows from there with the name of the profile
local BADGE_CORNERS = {
    bl = { X = 0.008, Y = 0.991, AX = 0.0, AY = 1.0 },
    tl = { X = 0.008, Y = 0.010, AX = 0.0, AY = 0.0 },
    tr = { X = 0.992, Y = 0.010, AX = 1.0, AY = 0.0 },
    br = { X = 0.992, Y = 0.991, AX = 1.0, AY = 1.0 },
}

-- Puts a child on a canvas at a point of the screen, as large as its content
local function place(canvas, child, at)
    local slot = canvas:AddChildToCanvas(child)
    slot:SetAnchors({ Minimum = { X = at.X, Y = at.Y }, Maximum = { X = at.X, Y = at.Y } })
    slot:SetAlignment({ X = at.AX, Y = at.AY })
    slot:SetPosition({ X = 0.0, Y = 0.0 })
    slot:SetAutoSize(true)
end

-- First n letters, never cutting an accented one in half
local function first_letters(s, n)
    local stop = utf8.offset(s, n + 1)
    return (stop and stop <= #s) and (s:sub(1, stop - 1) .. "…") or s
end

local function reg_btn(tree, label, bg, hv, cb)
    local border = make_panel(tree, bg or "1E293B", 0.95, 5, nil, { 4, 1, 4, 1 })
    local btn = make("Button", tree)
    pcall(function() btn:SetBackgroundColor(lin("-", 0)) end)
    btn:SetContent(make_text(tree, label, 11, "F8FAFC", "Bold"))
    border:SetContent(btn)
    buttons[#buttons + 1] = { btn = btn, border = border, base = bg or "1E293B", hover = hv or "334155", cb = cb, pressed = false, hovered = false }
    return border
end

-- The mouse belongs to the game: the bar asks for it only when nobody has it yet (while driving), and gives back only what it took
local took_mouse = false

local function game_paused()
    local ok, p = pcall(function()
        return StaticFindObject("/Script/Engine.Default__GameplayStatics"):IsGamePaused(UEHelpers.GetWorld())
    end)
    return ok and p == true
end

local function set_input(on)
    local pc = UEHelpers.GetPlayerController()
    if not (pc and pc:IsValid()) then took_mouse = false; return end
    if on then
        local ok, shown = pcall(function() return pc.bShowMouseCursor end)
        if took_mouse or (ok and shown == true) then return end -- a menu of the game is open: it already works
        took_mouse = true
    else
        if not took_mouse then return end
        took_mouse = false
        if game_paused() then return end -- the pause menu opened meanwhile: the mouse is its own now
    end
    pcall(function() pc.bShowMouseCursor = on end)
    pcall(function()
        local wbl = StaticFindObject("/Script/UMG.Default__WidgetBlueprintLibrary")
        if wbl and wbl:IsValid() then
            if on and root and root.w and root.w:IsValid() then
                wbl:SetInputMode_GameAndUIEx(pc, root.w, 0, false)
            else
                wbl:SetInputMode_GameOnly(pc, false)
            end
        end
    end)
end

function BAR.init(core) CORE = core end

function BAR.destroy()
    if root and root.w and root.w:IsValid() then pcall(function() root.w:RemoveFromParent() end) end
    root, buttons = nil, {}
end

function BAR.destroy_badge()
    if badge and badge.w and badge.w:IsValid() then pcall(function() badge.w:RemoveFromParent() end) end
    badge, badge_dot_tb, badge_txt_tb, badge_last_pos, badge_last_txt, badge_last_col = nil, nil, nil, nil, nil, nil
end

local function build_badge(pos_key)
    BAR.destroy_badge()
    local corner = BADGE_CORNERS[pos_key]
    if not corner then return end
    local world, gi = UEHelpers.GetWorld(), UEHelpers.GetGameInstance()
    if not (world and world:IsValid() and gi and gi:IsValid()) then return end

    pcall(function()
        local w = make("UserWidget", gi)
        local tree = make("WidgetTree", w)
        w.WidgetTree = tree
        local canvas = make("CanvasPanel", tree)
        tree.RootWidget = canvas
        w:AddToViewport(Z_ORDER_BADGE)
        -- ESlateVisibility::HitTestInvisible (3) = visible, NEVER blocks mouse clicks!
        w:SetVisibility(3)
        canvas:SetVisibility(3)

        local pill = make_panel(tree, "0B1120", 0.58, 10, "334155", { 8, 2, 8, 2 })
        pill:SetVisibility(3)
        place(canvas, pill, corner)

        local row = make_hbox(tree)
        row:SetVisibility(3)
        pill:SetContent(row)

        badge_dot_tb = make_text(tree, "●", 10, "22C55E", "Bold")
        badge_dot_tb:SetVisibility(3)
        add_child(row, badge_dot_tb, { pad = { 0, 0, 5, 0 } })

        badge_txt_tb = make_text(tree, "PS 0.53 [F11]", 10, "CBD5E1", "SemiBold")
        badge_txt_tb:SetVisibility(3)
        add_child(row, badge_txt_tb)

        badge = { w = w, tree = tree, world_addr = world:GetAddress() }
        badge_last_pos = pos_key
        badge_last_txt = nil
        badge_last_col = nil
    end)
end

local function tick_badge(wa)
    local pos_key = (CORE and CORE.hud_badge_pos) or "bl"
    local rec = CORE and CORE.rec
    if rec and pos_key == "off" then pos_key = "bl" end -- while the microphone is on it must always show

    if pos_key == "off" or not wa then
        if badge then BAR.destroy_badge() end
        return
    end

    if badge and (badge.world_addr ~= wa or badge_last_pos ~= pos_key or not (badge.w and badge.w:IsValid())) then
        BAR.destroy_badge()
    end
    if not badge then
        build_badge(pos_key)
    end
    if not (badge and badge.w and badge.w:IsValid()) then return end

    local vm = (CORE and CORE.voice_mode) or "native"
    local dot_col = (vm == "custom") and "EC4899" or ((vm == "hybrid") and "F59E0B" or "22C55E")
    -- In a stage the name of the profile is always there, whatever the voice mode. "*" = not as it was saved
    local name = nil
    if CORE and CORE.table_name then
        name = first_letters(CORE.active_profile or "Stock", 32) .. (CORE.modified and " *" or "")
    end
    local txt = "PS 0.53 · " .. (name or "F11")
    local flash = CORE and CORE.flash
    local news = nil
    if rec then
        dot_col = "EF4444"
        news = rec.stopping and "SAVING NOTE..." or string.format("REC %ds", math.floor(os.clock() - rec.t0))
    elseif flash then
        if os.clock() < flash.till then dot_col, news = "FACC15", flash.txt else CORE.flash = nil end
    end
    if news then txt = (name and (name .. " · ") or "") .. news end

    if dot_col ~= badge_last_col and badge_dot_tb and badge_dot_tb:IsValid() then
        pcall(function() badge_dot_tb:SetColorAndOpacity(slate(lin(dot_col))) end)
        badge_last_col = dot_col
    end
    if txt ~= badge_last_txt and badge_txt_tb and badge_txt_tb:IsValid() then
        pcall(function() badge_txt_tb:SetText(FText(txt)) end)
        badge_last_txt = txt
    end
end

function BAR.toggle()
    BAR.open = not BAR.open
    if BAR.open then
        if CORE then CORE.find_stage_components() end
        needs_rebuild = true
    else
        if CORE then CORE.exit_recce() end
        BAR.destroy()
        set_input(false)
    end
end

function BAR.rebuild()
    needs_rebuild = false
    BAR.destroy()
    if not BAR.open then return end
    local world, gi = UEHelpers.GetWorld(), UEHelpers.GetGameInstance()
    if not (world and world:IsValid() and gi and gi:IsValid()) then return end

    pcall(function()
        local w = make("UserWidget", gi)
        local tree = make("WidgetTree", w)
        w.WidgetTree = tree
        local canvas = make("CanvasPanel", tree)
        tree.RootWidget = canvas
        w:AddToViewport(Z_ORDER_BAR)
        -- SelfHitTestInvisible (4): the root covers the whole screen, and Visible (0) would take every click meant for the game
        w:SetVisibility(4)
        canvas:SetVisibility(4)
        root = { w = w, tree = tree, canvas = canvas, world_addr = world:GetAddress() }

        -- One row, top centre: everything else is in the editor
        local outer = make_panel(tree, "0D1117", 0.80, 8, "334155", { 5, 4, 5, 4 })
        place(canvas, outer, { X = 0.5, Y = 0.010, AX = 0.5, AY = 0.0 })
        local row = make_hbox(tree)
        outer:SetContent(row)
        local gap = { pad = { 0, 0, 4, 0 } }

        add_child(row, reg_btn(tree, "OPEN EDITOR", "0284C7", "0EA5E9", function() CORE.launch_multimonitor() end), gap)
        -- Same as "Back to Car" in the editor: ends the free camera and the flight (does nothing when already in the car)
        add_child(row, reg_btn(tree, "BACK TO CAR", "C2410C", "EA580C", function() CORE.exit_recce() end), gap)
        add_child(row, reg_btn(tree, "+ BOOKMARK", "15803D", "16A34A", function() CORE.add_bookmark() end), gap)
        bar_rec = CORE.rec ~= nil
        add_child(row, reg_btn(tree, bar_rec and "STOP VOICE NOTE" or "+ VOICE NOTE", bar_rec and "B91C1C" or "A16207", "CA8A04", function()
            CORE.toggle_voice_bookmark()
        end), gap)
        add_child(row, reg_btn(tree, "DELETE LAST", "7F1D1D", "991B1B", function() CORE.delete_last_bookmark() end), gap)
        add_child(row, reg_btn(tree, "X", "1E293B", "991B1B", function() BAR.toggle() end))
        set_input(true)
    end)
end

function BAR.tick()
    local world = UEHelpers.GetWorld()
    local wa = (world and world:IsValid()) and world:GetAddress() or nil

    -- Always maintain passive active-mod HUD badge
    tick_badge(wa)

    if root and root.world_addr ~= wa then
        BAR.destroy()
        BAR.open, took_mouse = false, false -- another world: its mouse is the game's business
        return
    end
    if not BAR.open then return end
    if (CORE.rec ~= nil) ~= bar_rec then needs_rebuild = true end
    if needs_rebuild or not (root and root.w and root.w:IsValid()) then BAR.rebuild(); return end

    local cb = nil
    for _, b in ipairs(buttons) do
        if b.btn and b.btn:IsValid() then
            local ok_h, h = pcall(function() return b.btn:IsHovered() end)
            local ok_p, p = pcall(function() return b.btn:IsPressed() end)
            h, p = (ok_h and h == true), (ok_p and p == true)
            if h ~= b.hovered then
                b.hovered = h
                pcall(function() b.border:SetBrushColor(lin(h and b.hover or b.base, 0.95)) end)
            end
            if b.pressed and not p and h then cb = b.cb end
            b.pressed = p
        end
    end
    if cb then pcall(cb) end
end

return BAR
