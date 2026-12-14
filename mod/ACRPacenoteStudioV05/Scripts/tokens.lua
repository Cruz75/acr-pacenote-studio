-- ACRPacenoteStudio v2: Official AC Rally token labels (126 tokens)
local T = {}

T.LABELS = {
    Left6="Left 6", Left5="Left 5", Left4="Left 4", Left3="Left 3",
    Left2="Left 2", Left1="Left 1", LeftFlat="Left Flat", LeftKink="Left Kink",
    LeftSquare="Left 90°", LeftOpenHP="Open HP Left", LeftHP="Hairpin Left", LeftAcuteHP="Acute HP Left",
    Right6="Right 6", Right5="Right 5", Right4="Right 4", Right3="Right 3",
    Right2="Right 2", Right1="Right 1", RightFlat="Right Flat", RightKink="Right Kink",
    RightSquare="Right 90°", RightOpenHP="Open HP Right", RightHP="Hairpin Right", RightAcuteHP="Acute HP Right",
    Kinks="S / Kinks", KinksStartingLeft="Kinks from Left", KinksStartingRight="Kinks from Right", RightChicane="Chicane Right",
    RightChicaneEntry="Chicane Right Entry", GoLeft="Go Left", GoRight="Go Right", GoStraight="Go Straight",
    Dist40="40", Dist50="50", Dist60="60", Dist70="70",
    Dist80="80", Dist90="90", Dist100="100", Dist130="130",
    Dist150="150", Dist170="170", Dist200="200", Dist250="250",
    Dist300="300", Dist350="350", Short="Short", Long="Long",
    VeryLong="Very Long", Opens="Opens", OpensLate="Opens Late", Tightens="Tightens",
    TightensLate="Tightens Late", Tighten5="Tightens 5", Tighten4="Tightens 4", Tighten3="Tightens 3",
    Tighten2="Tightens 2", Tighten1="Tightens 1", Late="Late", Sudden="Sudden",
    UpHill="Uphill", Downhill="Downhill", Narrows="Narrows", NarrowsOutside="Narrows Outside",
    Widens="Widens", DontCut="Don't Cut", SmallCut="Small Cut", Cut="Cut",
    BigCut="Big Cut", KeepIn="Keep In", KeepOut="Keep Out", KeepLeft="Keep Left",
    KeepMiddle="Keep Middle", KeepRight="Keep Right", Inside="Inside", Brake="Brake",
    HeavyBrake="Heavy Braking", SlowDown="Slow Down", Caution="Caution", OverCrest="Over Crest",
    Crest="Crest", OverBump="Over Bump", OverBumps="Over Bumps", Bumps="Bumps",
    OverJump="Over Jump", OverJumpSmall="Over Small Jump", OverBigJump="Over Big Jump", Jump="Jump",
    JumpSmall="Small Jump", JumpBig="Big Jump", JumpMaybe="Maybe Jump", Dip="Dip",
    IntoDip="Into Dip", BadCamber="Bad Camber", Slippery="Slippery", DitchInside="Ditch Inside",
    DitchOutside="Ditch Outside", LogsInside="Logs Inside", LogsOutside="Logs Outside", OverBridge="Over Bridge",
    ThroughGate="Through Gate", ThroughTunnel="Tunnel", OnAsphalt="On Tarmac", OnGravel="On Gravel",
    Into="Into", And="And", Over="Over", AtJunction="At Junction",
    AtTheJunction="At Junction (2)", Junction="Junction", AfterJunction="After Junction", AtTheHouse="At the House",
    ["Pause0.1s"]="P0.1", ["Pause0.25s"]="P0.25", ["Pause0.5s"]="P0.5", Pause1s="P1s",
    ["Pause1.5s"]="P1.5s", ["Pause0.1s_Reset"]="P0.1R", ["Pause0.25s_Reset"]="P0.25R", ["Pause0.5s_Reset"]="P0.5R",
    Pause1s_Reset="P1sR", ["Pause1.5s_Reset"]="P1.5sR", Finish="Finish", AfterFinish="After Finish",
    AfterEnd="After End", StopAtMarshals="Stop at Marshals",
}

function T.format_tokens(tokens)
    if not tokens or #tokens == 0 then return "(empty)" end
    local out = {}
    for i, tk in ipairs(tokens) do out[i] = T.LABELS[tk] or tk end
    return table.concat(out, " ")
end

return T
