# Prova l'installer su cartelle di gioco finte, in una cartella temporanea: mai il gioco vero ne' i dati dell'utente.
#   powershell -ExecutionPolicy Bypass -File tools\tests\installer.ps1 [-AcrDaily <cartella sorgenti ACR Daily>]
# -AcrDaily: prova anche la convivenza con il suo modinstall.py vero (richiede Python).
# Il gioco deve essere chiuso (l'installer lo controlla).
param([string]$AcrDaily)
$ErrorActionPreference = 'Stop'
if (Get-Process acr -ErrorAction SilentlyContinue) { throw 'Il gioco e'' aperto: chiudilo e riprova.' }

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$work = Join-Path ([IO.Path]::GetTempPath()) ('acrps_test_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $work | Out-Null
$script:bad = 0; $script:n = 0

function Test-That([string]$what, [bool]$ok) {
    $script:n++
    if ($ok) { Write-Host "OK   $what" } else { $script:bad++; Write-Host "ERR  $what" -ForegroundColor Red }
}
function New-Game([string]$name) {
    $w = Join-Path $work "$name\acr\Binaries\Win64"
    New-Item -ItemType Directory -Force $w | Out-Null
    [IO.File]::WriteAllText("$w\acr.exe", '')
    return (Join-Path $work $name)
}
function Set-GameFile([string]$game, [string]$rel, [string]$text) {
    $p = Join-Path $game "acr\Binaries\Win64\$rel"
    New-Item -ItemType Directory -Force (Split-Path $p) | Out-Null
    [IO.File]::WriteAllText($p, $text)
}
# Impronta di tutti i file sotto Win64, escluse le cartelle indicate
function Get-Snapshot([string]$game, [string]$except = '^$') {
    $w = Join-Path $game 'acr\Binaries\Win64'
    (Get-ChildItem $w -Recurse -File | ForEach-Object { $_.FullName.Substring($w.Length + 1) } |
        Where-Object { $_ -notmatch $except } | Sort-Object |
        ForEach-Object { "$_ " + (Get-FileHash -LiteralPath (Join-Path $w $_)).Hash }) -join "`n"
}
function Test-Game([string]$game, [string]$rel) { Test-Path -LiteralPath (Join-Path $game "acr\Binaries\Win64\$rel") }
function Invoke-Setup([string]$game) {
    (Start-Process $setup "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=`"$game`"" -PassThru -Wait).ExitCode
}
function Invoke-Uninstall([string]$game) {
    $u = Join-Path $game '_uninst\unins000.exe'
    $code = (Start-Process $u '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru -Wait).ExitCode
    for ($i = 0; $i -lt 50 -and (Test-Path $u); $i++) { Start-Sleep -Milliseconds 200 }   # si cancella da solo, poco dopo
    return $code
}

$mod = 'ue4ss\Mods\PacenoteStudio'
$marker = 'ue4ss\ACRPacenoteStudio-install.json'
$ours = '^ue4ss\\Mods\\PacenoteStudio\\'

try {
    & (Join-Path $root 'installer\build_installer.ps1') -Test $work
    $setup = Join-Path $work 'ACRPacenoteStudio-Setup.exe'

    # I file attesi di UE4SS, dallo zip
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $zipPath = (Get-ChildItem (Join-Path $root 'installer\ue4ss') -Filter 'UE4SS_*.zip').FullName
    $ue = Join-Path $work 'ue'
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $ue)
    $ueFiles = 'dwmapi.dll', 'ue4ss\UE4SS.dll', 'ue4ss\UE4SS-settings.ini', 'ue4ss\LICENSE',
               'ue4ss\UE4SS_SDK_Backends\UE4SS.json', 'ue4ss\Mods\shared\UEHelpers\UEHelpers.lua'
    function Test-UeSame([string]$game) {
        foreach ($f in $ueFiles) {
            $p = Join-Path $game "acr\Binaries\Win64\$f"
            if (-not (Test-Path $p) -or (Get-FileHash $p).Hash -ne (Get-FileHash (Join-Path $ue $f)).Hash) { return $false }
        }
        return $true
    }
    function Copy-Ue([string]$game) {
        foreach ($f in $ueFiles) {
            $to = Join-Path $game "acr\Binaries\Win64\$f"
            New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
            Copy-Item (Join-Path $ue $f) $to
        }
    }

    Write-Host '--- gioco pulito'
    $g = New-Game 'pulito'
    $before = Get-Snapshot $g
    Test-That 'installa' ((Invoke-Setup $g) -eq 0)
    Test-That 'i 6 file di UE4SS sono quelli attesi' (Test-UeSame $g)
    Test-That 'nessuna mod d''esempio di UE4SS' (((Get-ChildItem (Join-Path $g 'acr\Binaries\Win64\ue4ss\Mods') -Directory).Name -join ',') -eq 'PacenoteStudio,shared')
    $src = Join-Path $root 'mod\ACRPacenoteStudioV05'
    $diff = Get-ChildItem $src -Recurse -File | Where-Object {
        $p = Join-Path $g "acr\Binaries\Win64\$mod\$($_.FullName.Substring($src.Length + 1))"
        -not (Test-Path $p) -or (Get-FileHash $p).Hash -ne (Get-FileHash $_.FullName).Hash }
    Test-That 'il mod e'' completo e identico' (-not $diff)
    $m = Get-Content (Join-Path $g "acr\Binaries\Win64\$marker") -Raw | ConvertFrom-Json
    Test-That 'il nostro manifest elenca 7 file' (@($m.files.PSObject.Properties).Count -eq 7)
    Test-That 'nessun manifest di ACR Daily' (-not (Test-Game $g 'ue4ss\ACRDaily-install.json'))
    $one = Get-Snapshot $g
    Test-That 'secondo avvio: stesso risultato' ((Invoke-Setup $g) -eq 0 -and (Get-Snapshot $g) -eq $one)
    Set-GameFile $g 'ue4ss\UE4SS.log' 'log'
    Test-That 'disinstalla: il gioco torna com''era' ((Invoke-Uninstall $g) -eq 0 -and (Get-Snapshot $g) -eq $before)
    Test-That 'nessuna cartella ue4ss vuota' (-not (Test-Game $g 'ue4ss'))

    Write-Host '--- UE4SS di ACR Daily'
    $g = New-Game 'acrdaily'; Copy-Ue $g
    Set-GameFile $g 'ue4ss\ACRDaily-install.json' '{"ue4ss": "ours"}'
    Set-GameFile $g 'ue4ss\Mods\mods.txt' "ACRDailyGhosts : 1`n"
    Set-GameFile $g 'ue4ss\Mods\ACRDailyGhosts\Scripts\main.lua' '-- acr daily'
    $before = Get-Snapshot $g
    Test-That 'installa' ((Invoke-Setup $g) -eq 0)
    Test-That 'i file di ACR Daily sono identici' ((Get-Snapshot $g $ours) -eq $before)
    Test-That 'disinstalla: resta tutto il suo' ((Invoke-Uninstall $g) -eq 0 -and (Get-Snapshot $g) -eq $before)

    Write-Host '--- UE4SS di un''altra versione, senza UEHelpers'
    $g = New-Game 'altro'
    Set-GameFile $g 'dwmapi.dll' 'altro proxy'; Set-GameFile $g 'ue4ss\UE4SS.dll' 'altra versione'
    $before = Get-Snapshot $g
    Test-That 'installa' ((Invoke-Setup $g) -eq 0)
    Test-That 'UE4SS intatto, aggiunta solo UEHelpers.lua' ((Get-Snapshot $g ($ours + '|UEHelpers')) -eq $before -and (Test-Game $g 'ue4ss\Mods\shared\UEHelpers\UEHelpers.lua'))
    Test-That 'disinstalla: UE4SS resta' ((Invoke-Uninstall $g) -eq 0 -and (Get-Snapshot $g 'UEHelpers') -eq $before)

    Write-Host '--- casi in cui si ferma'
    $g = New-Game 'estranea'; Set-GameFile $g 'dwmapi.dll' 'di un''altra mod'
    $before = Get-Snapshot $g
    Test-That 'dwmapi.dll estranea: fermo, niente scritto' ((Invoke-Setup $g) -ne 0 -and (Get-Snapshot $g) -eq $before)
    $g = New-Game 'rotto'; Set-GameFile $g 'ue4ss\UE4SS.dll' 'altra versione'
    $before = Get-Snapshot $g
    Test-That 'altro UE4SS senza dwmapi.dll: fermo, niente scritto' ((Invoke-Setup $g) -ne 0 -and (Get-Snapshot $g) -eq $before)
    $g = Join-Path $work 'nongioco'; New-Item -ItemType Directory $g | Out-Null
    Test-That 'cartella sbagliata: fermo, niente scritto' ((Invoke-Setup $g) -ne 0 -and -not (Get-ChildItem $g))

    Write-Host '--- la nostra build senza dwmapi.dll'
    $g = New-Game 'ripristino'; Copy-Ue $g; Remove-Item (Join-Path $g 'acr\Binaries\Win64\dwmapi.dll')
    Test-That 'rimette dwmapi.dll' ((Invoke-Setup $g) -eq 0 -and (Test-UeSame $g))
    Test-That 'non dice che UE4SS e'' nostro' (-not (Test-Game $g $marker))

    Write-Host '--- versioni precedenti dello Studio'
    $g = New-Game 'vecchie'; Copy-Ue $g
    Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudioV041\enabled.txt.off' '1'
    Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudioV041\Scripts\main.lua' '-- 041'
    Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudioV042\enabled.txt' '1'
    Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudioV043\enabled.txt' '1'
    Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudioV3\enabled.txt' '1'
    Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudio\Scripts\main.lua' '-- v1'
    # la 0.4 come collegamento a una cartella di sviluppo: il contenuto non si tocca
    $dev = Join-Path $work 'sviluppo'; New-Item -ItemType Directory $dev | Out-Null
    [IO.File]::WriteAllText("$dev\sorgente.lua", '-- sorgente')
    New-Item -ItemType Junction -Path (Join-Path $g 'acr\Binaries\Win64\ue4ss\Mods\ACRPacenoteStudioV04') -Target $dev | Out-Null
    Set-GameFile $g 'ue4ss\Mods\AltraMod\enabled.txt' '1'
    Set-GameFile $g 'ue4ss\Mods\mods.txt' "AltraMod : 1`r`nACRPacenoteStudioV3 : 1`r`nACRPacenoteStudioV042 : 1`r`nKeybinds : 1`r`n"
    Test-That 'installa' ((Invoke-Setup $g) -eq 0)
    Test-That '0.4, 0.41, 0.42 e 0.43.0 tolte, resta una versione sola' (-not (Get-ChildItem (Join-Path $g 'acr\Binaries\Win64\ue4ss\Mods') -Directory -Filter 'ACRPacenoteStudioV04*') -and (Test-Game $g "$mod\enabled.txt"))
    Test-That 'cartella di sviluppo collegata: intatta' ((Test-Path "$dev\sorgente.lua") -and [IO.File]::ReadAllText("$dev\sorgente.lua") -eq '-- sorgente')
    Test-That 'v1 e V3 restano, in pausa' ((Test-Game $g 'ue4ss\Mods\ACRPacenoteStudio\Scripts\main.lua') -and (Test-Game $g 'ue4ss\Mods\ACRPacenoteStudioV3\enabled.txt.off') -and -not (Test-Game $g 'ue4ss\Mods\ACRPacenoteStudioV3\enabled.txt'))
    Test-That 'le altre mod restano accese' (Test-Game $g 'ue4ss\Mods\AltraMod\enabled.txt')
    $t = [IO.File]::ReadAllText((Join-Path $g 'acr\Binaries\Win64\ue4ss\Mods\mods.txt'))
    Test-That 'mods.txt: cambiano solo le righe dello Studio' ($t -eq "AltraMod : 1`r`n; ACRPacenoteStudioV3 : 1`r`nKeybinds : 1`r`n")

    Write-Host '--- aggiornamento'
    Set-GameFile $g "$mod\Scripts\studio_core_v042.lua" 'file di una versione passata'; Set-GameFile $g "$mod\web\app.js" 'vecchio'
    Test-That 'il setup nuovo lascia solo i suoi file' ((Invoke-Setup $g) -eq 0 -and -not (Test-Game $g "$mod\Scripts\studio_core_v042.lua") -and (Get-FileHash (Join-Path $g "acr\Binaries\Win64\$mod\web\app.js")).Hash -eq (Get-FileHash (Join-Path $src 'web\app.js')).Hash)
    $g = New-Game 'fermo'; Set-GameFile $g 'dwmapi.dll' 'altra mod'; Set-GameFile $g 'ue4ss\Mods\ACRPacenoteStudioV042\enabled.txt' '1'
    $before = Get-Snapshot $g
    Test-That 'setup fermato: la 0.42 resta com''era' ((Invoke-Setup $g) -ne 0 -and (Get-Snapshot $g) -eq $before)

    Write-Host '--- UE4SS nostro, poi qualcuno lo usa o lo cambia'
    $g = New-Game 'altramod'; [void](Invoke-Setup $g)
    Set-GameFile $g 'ue4ss\Mods\AltraMod\enabled.txt' '1'
    Test-That 'con un''altra mod UE4SS resta' ((Invoke-Uninstall $g) -eq 0 -and (Test-UeSame $g) -and -not (Test-Game $g $mod))
    $g = New-Game 'modificato'; [void](Invoke-Setup $g)
    Set-GameFile $g 'ue4ss\UE4SS.dll' 'aggiornata a mano'
    Test-That 'con UE4SS cambiato a mano resta tutto' ((Invoke-Uninstall $g) -eq 0 -and (Test-Game $g 'dwmapi.dll') -and (Test-Game $g 'ue4ss\UE4SS.dll'))

    if ($AcrDaily) {
        Write-Host '--- con il modinstall.py vero di ACR Daily'
        $py = Join-Path $work 'acrdaily.py'
        [IO.File]::WriteAllText($py, @'
import os, sys
src, game, cache, what = sys.argv[1:5]
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(src, 'client'))
from acr_daily import modinstall as m
m.settings.DIR = cache          # mai la cartella vera dell'utente
zips = [os.path.join(src, 'mod', 'ue4ss', m.UE4SS_ZIP)]
print(m.state(game))
m.install(game, zips) if what == 'install' else m.uninstall(game)
'@)
        function Invoke-AcrDaily([string]$game, [string]$what) {
            $r = & python $py $AcrDaily $game (Join-Path $work 'cache') $what
            if ($LASTEXITCODE -ne 0) { throw 'modinstall.py non e'' partito' }
            return $r
        }
        $g = New-Game 'prima_noi'; [void](Invoke-Setup $g)
        $before = Get-Snapshot $g
        Test-That 'prima noi: ACR Daily vede UE4SS del giocatore' ((Invoke-AcrDaily $g 'install') -eq 'theirs')
        Test-That 'UE4SS e Studio identici dopo la sua installazione' ((Get-Snapshot $g 'ACRDaily|mods\.txt') -eq (($before -split "`n" | Where-Object { $_ -notmatch 'mods\.txt' }) -join "`n"))
        [void](Invoke-AcrDaily $g 'uninstall')
        Test-That 'ACR Daily si toglie: tutto come prima' ((Get-Snapshot $g) -eq $before)
        [void](Invoke-AcrDaily $g 'install')
        Test-That 'ci togliamo noi: UE4SS resta per ACR Daily' ((Invoke-Uninstall $g) -eq 0 -and (Test-UeSame $g) -and (Test-Game $g 'ue4ss\Mods\ACRDailyGhosts\Scripts\main.lua'))

        $g = New-Game 'prima_loro'; [void](Invoke-AcrDaily $g 'install'); [void](Invoke-Setup $g)
        [void](Invoke-AcrDaily $g 'uninstall')
        Test-That 'prima ACR Daily, poi si toglie: UE4SS sparisce, il mod resta' (-not (Test-Game $g 'dwmapi.dll') -and (Test-Game $g "$mod\enabled.txt"))
        Test-That 'rilanciando il nostro installer torna tutto' ((Invoke-Setup $g) -eq 0 -and (Test-UeSame $g) -and (Test-Game $g $marker))
    }
} finally {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    # la voce "ACR Pacenote Studio TEST" lasciata dalle installazioni non disinstallate
    Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{6D0B9C1E-0000-4000-8000-7E57AC420000}_is1' -Recurse -Force -ErrorAction SilentlyContinue
}
if ($script:bad) { Write-Host "$script:bad ERRORI su $script:n" -ForegroundColor Red; exit 1 }
Write-Host "TUTTO OK ($script:n)"
