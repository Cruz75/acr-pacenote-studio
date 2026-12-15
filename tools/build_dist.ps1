# ACR Pacenote Studio v0.52 - rigenera lo zip per i tester e, con -Deploy, copia la Web UI nel gioco.
#   .\tools\build_dist.ps1            -> solo zip   (dist\ACRPacenoteStudio_v<versione>.zip)
#   .\tools\build_dist.ps1 -Deploy    -> zip + copia web\*.* nella cartella mod del gioco (hot-reload con F5 nell'editor)
# Non copia mai Scripts\ (Lua/DLL): quelli si copiano a mano (Lua: Alt+F9 in gioco; DLL: solo a gioco chiuso).
param([switch]$Deploy)

$root = Split-Path -Parent $PSScriptRoot
$mod  = Join-Path $root 'mod\ACRPacenoteStudioV05'
$dist = Join-Path $root 'dist'
# Cartella del gioco: quella scritta in tools\game_dir.local.txt (non va in git), altrimenti quella predefinita di Steam
$local = Join-Path $PSScriptRoot 'game_dir.local.txt'
$gameDir = if (Test-Path $local) { (Get-Content $local -TotalCount 1).Trim() } else { "${env:ProgramFiles(x86)}\Steam\steamapps\common\Assetto Corsa Rally" }
$game = Join-Path $gameDir 'acr\Binaries\Win64\ue4ss\Mods\PacenoteStudio'   # nome fisso, uguale per ogni versione

if ($Deploy) {
    if (-not (Test-Path $game)) { throw "Lo Studio non e' ancora installato in $game : lancia prima il setup o attiva.ps1." }
    $web = Join-Path $mod 'web'
    foreach ($f in Get-ChildItem $web -Recurse -File) {   # anche web\lang
        $to = Join-Path $game "web\$($f.FullName.Substring($web.Length + 1))"
        New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
        Copy-Item $f.FullName $to -Force
    }
    Write-Host 'Web UI copiata nel gioco: premi F5 nell''editor.'
}

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
if ((Get-Content (Join-Path $mod 'Scripts\main.lua') -TotalCount 1) -notmatch 'v(\d+\.\d+\.\d+[\w.-]*)') { throw 'Versione non trovata nella prima riga di main.lua' }
$zip = Join-Path $dist "ACRPacenoteStudio_v$($Matches[1]).zip"
if (Test-Path $zip) { Remove-Item $zip }
$a = [IO.Compression.ZipFile]::Open($zip, 'Create')
foreach ($f in 'LEGGIMI.txt', 'README.txt', 'LICENZA_acrnative.txt', 'LICENZA_Lua.txt') {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($a, (Join-Path $dist $f), $f)
}
[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($a, (Join-Path $root 'LICENSE.md'), 'LICENSE.md')
Get-ChildItem $mod -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($mod.Length + 1).Replace('\', '/')
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($a, $_.FullName, "PacenoteStudio/$rel")
}
$a.Dispose()
Write-Host "Zip creato: $zip ($((Get-Item $zip).Length) byte)"
