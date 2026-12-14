# Prova il recupero dei dati delle versioni precedenti con la DLL vera, in una cartella temporanea: mai i dati dell'utente.
#   powershell -ExecutionPolicy Bypass -File tools\tests\migrazione.ps1 [-ConDatiVeri]
# -ConDatiVeri: in piu', lavora su una COPIA dei dati ACRPacenoteStudioV04* di questo PC (letti, mai scritti).
# Gioco chiuso: la porta 47841 deve essere libera (la prova la tiene occupata, cosi' il server della DLL non parte).
param([switch]$ConDatiVeri)
$ErrorActionPreference = 'Stop'
if (Get-Process acr -ErrorAction SilentlyContinue) { throw 'Il gioco e'' aperto: chiudilo e riprova.' }

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$dll  = Join-Path $root 'mod\ACRPacenoteStudioV05\Scripts\studio_v05.dll'
$work = Join-Path ([IO.Path]::GetTempPath()) ('acrps_migr_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $work | Out-Null
$script:bad = 0; $script:n = 0

function Test-That([string]$what, [bool]$ok) {
    $script:n++
    if ($ok) { Write-Host "OK   $what" } else { $script:bad++; Write-Host "ERR  $what" -ForegroundColor Red }
}
function Set-Data([string]$app, [string]$rel, [string]$text) {
    $p = Join-Path $app $rel
    New-Item -ItemType Directory -Force (Split-Path $p) | Out-Null
    [IO.File]::WriteAllText($p, $text)
}
function Get-Data([string]$app, [string]$rel) {
    $p = Join-Path $app "PacenoteStudio\$rel"
    if (Test-Path -LiteralPath $p) { [IO.File]::ReadAllText($p) } else { $null }
}
function Test-Data([string]$app, [string]$rel) { Test-Path -LiteralPath (Join-Path $app "PacenoteStudio\$rel") }
function New-App([string]$name) { (New-Item -ItemType Directory (Join-Path $work $name)).FullName }
# Cartelle che ogni versione crea da sola al primo avvio
function New-Empty([string]$app, [string]$ver) {
    foreach ($d in 'ipc', 'profiles', 'audio', 'voicepacks', 'lang') { New-Item -ItemType Directory -Force (Join-Path $app "ACRPacenoteStudio$ver\$d") | Out-Null }
}
function Get-Snapshot([string]$app, [string]$filter) {
    (Get-ChildItem $app -Directory -Filter $filter | Get-ChildItem -Recurse -File | Sort-Object FullName |
        ForEach-Object { $_.FullName.Substring($app.Length) + ' ' + (Get-FileHash -LiteralPath $_.FullName).Hash + ' ' + $_.LastWriteTimeUtc.Ticks }) -join "`n"
}

# Un processo per avvio, come il gioco: LOCALAPPDATA finta
$child = Join-Path $work 'avvio.ps1'
[IO.File]::WriteAllText($child, @'
param([string]$Dll)
Add-Type -Namespace T -Name N -MemberDefinition '[DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr LoadLibrary(string p); [DllImport("kernel32", CharSet=CharSet.Ansi)] public static extern IntPtr GetProcAddress(IntPtr h, string n); [UnmanagedFunctionPointer(CallingConvention.Cdecl)] public delegate int F(IntPtr l);'
$h = [T.N]::LoadLibrary($Dll); if ($h -eq [IntPtr]::Zero) { exit 2 }
$p = [T.N]::GetProcAddress($h, 'studio_v05_start'); if ($p -eq [IntPtr]::Zero) { exit 3 }
$f = [Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer($p, [T.N+F])
[void]$f.Invoke([IntPtr]::Zero); [void]$f.Invoke([IntPtr]::Zero)
exit 0
'@)
$scripts = New-Item -ItemType Directory (Join-Path $work 'mod\Scripts')
Copy-Item $dll $scripts.FullName
$dllTest = Join-Path $scripts.FullName 'studio_v05.dll'
function Start-Studio([string]$app) {
    $i = New-Object Diagnostics.ProcessStartInfo 'powershell.exe', "-NoProfile -ExecutionPolicy Bypass -File `"$child`" -Dll `"$dllTest`""
    $i.UseShellExecute = $false; $i.CreateNoWindow = $true
    $i.EnvironmentVariables['LOCALAPPDATA'] = $app
    $p = [Diagnostics.Process]::Start($i); $p.WaitForExit()
    if ($p.ExitCode -ne 0) { throw "La DLL non e' partita (codice $($p.ExitCode))" }
}

$hold = New-Object Net.Sockets.Socket 'InterNetwork', 'Stream', 'Tcp'
$hold.ExclusiveAddressUse = $true
try {
    $hold.Bind((New-Object Net.IPEndPoint ([Net.IPAddress]::Any), 47841))
    $idb = 'edge-profile\Default\IndexedDB'

    foreach ($v in 'V041', 'V042') {
        Write-Host "--- solo la $v"
        $a = New-App "solo_$v"; $o = "ACRPacenoteStudio$v"
        Set-Data $a "$o\profiles\DT_A__gara.json" "profilo $v"
        Set-Data $a "$o\audio\salto.wav" "audio $v"
        Set-Data $a "$o\voicepacks\Voce\sx.wav" 'sx'; Set-Data $a "$o\voicepacks\Voce\pack.json" '{}'
        Set-Data $a "$o\lang\fr.json" '{"a":"b"}'
        Set-Data $a "$o\ui_prefs.json" '{"topmost":true}'
        Set-Data $a "$o\ipc\cmd.json" '{"seq":1}'
        Set-Data $a "$o\edge-profile\Default\Local Storage\leveldb\000003.log" 'impostazioni'
        Set-Data $a "$o\edge-profile\Default\Local Storage\leveldb\LOCK" ''
        Set-Data $a "$o\$idb\http_127.0.0.1_47841.indexeddb.blob\1\00\1" 'originale'
        Set-Data $a "$o\$idb\https_altro.com_0.indexeddb.leveldb\CURRENT" 'non nostro'
        Set-Data $a "$o\edge-profile\Default\Cache\x" 'cache'
        $before = Get-Snapshot $a 'ACRPacenoteStudio*'
        Start-Studio $a
        Test-That 'profilo, audio, pack e traduzione' ((Get-Data $a 'profiles\DT_A__gara.json') -eq "profilo $v" -and (Get-Data $a 'audio\salto.wav') -eq "audio $v" -and (Get-Data $a 'voicepacks\Voce\sx.wav') -eq 'sx' -and (Test-Data $a 'voicepacks\Voce\pack.json') -and (Test-Data $a 'lang\fr.json'))
        Test-That 'impostazioni dell''editor e originali del livellatore' ((Get-Data $a 'ui_prefs.json') -eq '{"topmost":true}' -and (Get-Data $a 'edge-profile\Default\Local Storage\leveldb\000003.log') -eq 'impostazioni' -and (Get-Data $a "$idb\http_127.0.0.1_47841.indexeddb.blob\1\00\1") -eq 'originale')
        Test-That 'niente cache, altri siti, LOCK o ipc' (-not (Test-Data $a 'edge-profile\Default\Cache') -and -not (Test-Data $a "$idb\https_altro.com_0.indexeddb.leveldb") -and -not (Test-Data $a 'edge-profile\Default\Local Storage\leveldb\LOCK') -and -not (Test-Data $a 'ipc\cmd.json'))
        Test-That 'dati vecchi identici' ((Get-Snapshot $a 'ACRPacenoteStudio*') -eq $before)
        Test-That 'nessun file a meta''' (-not (Get-ChildItem (Join-Path $a 'PacenoteStudio') -Recurse -Filter '*.part'))
    }

    Write-Host '--- secondo avvio'
    Remove-Item (Join-Path $a 'PacenoteStudio\audio\salto.wav')
    Set-Data $a 'PacenoteStudio\profiles\DT_A__gara.json' 'modificato'
    Start-Studio $a
    Test-That 'non ricopia: cio'' che si cancella resta cancellato' (-not (Test-Data $a 'audio\salto.wav') -and (Get-Data $a 'profiles\DT_A__gara.json') -eq 'modificato')

    Write-Host '--- 0.41 piena, 0.42 installata e trovata vuota'
    $a = New-App 'vuota42'
    Set-Data $a 'ACRPacenoteStudioV041\profiles\DT_A__gara.json' '41'; Set-Data $a 'ACRPacenoteStudioV041\ui_prefs.json' 'pref41'
    New-Empty $a 'V042'; Set-Data $a 'ACRPacenoteStudioV042\ui_prefs.json' 'pref42'; Set-Data $a 'ACRPacenoteStudioV042\bookmarks.json' '{"DT_A":[]}'
    Start-Studio $a
    Test-That 'dati e impostazioni della 0.41' ((Get-Data $a 'profiles\DT_A__gara.json') -eq '41' -and (Get-Data $a 'ui_prefs.json') -eq 'pref41')

    Write-Host '--- 0.42 piena, 0.43 installata e trovata vuota'
    $a = New-App 'vuota43'
    Set-Data $a 'ACRPacenoteStudioV042\voicepacks\Voce\sx.wav' '42'; Set-Data $a 'ACRPacenoteStudioV042\ui_prefs.json' 'pref42'
    New-Empty $a 'V043'; Set-Data $a 'ACRPacenoteStudioV043\ui_prefs.json' 'pref43'
    Start-Studio $a
    Test-That 'dati e impostazioni della 0.42' ((Get-Data $a 'voicepacks\Voce\sx.wav') -eq '42' -and (Get-Data $a 'ui_prefs.json') -eq 'pref42')

    Write-Host '--- dati diversi in tre versioni'
    $a = New-App 'miste'
    Set-Data $a 'ACRPacenoteStudioV04\audio\vecchio.wav' '40'
    Set-Data $a 'ACRPacenoteStudioV042\profiles\DT_A__gara.json' '42'; Set-Data $a 'ACRPacenoteStudioV042\profiles\DT_B__solo42.json' '42'
    Set-Data $a 'ACRPacenoteStudioV042\voicepacks\Voce\sx.wav' '42'; Set-Data $a 'ACRPacenoteStudioV042\voicepacks\Voce\dx.wav' '42'
    Set-Data $a 'ACRPacenoteStudioV043\profiles\DT_A__gara.json' '43'; Set-Data $a 'ACRPacenoteStudioV043\voicepacks\Voce\sx.wav' '43'
    Set-Data $a 'ACRPacenoteStudioV042\ui_prefs.json' 'pref42'; Set-Data $a 'ACRPacenoteStudioV043\ui_prefs.json' 'pref43'
    Start-Studio $a
    Test-That 'stesso nome: vince la piu'' recente' ((Get-Data $a 'profiles\DT_A__gara.json') -eq '43' -and (Get-Data $a 'ui_prefs.json') -eq 'pref43')
    Test-That 'niente si perde dalle altre' ((Get-Data $a 'profiles\DT_B__solo42.json') -eq '42' -and (Get-Data $a 'audio\vecchio.wav') -eq '40')
    Test-That 'i pack non si mescolano' ((Get-Data $a 'voicepacks\Voce\sx.wav') -eq '43' -and -not (Test-Data $a 'voicepacks\Voce\dx.wav'))

    Write-Host '--- prima installazione'
    $a = New-App 'nuovo'
    Start-Studio $a
    Test-That 'cartelle pronte e vuote' ((Test-Data $a 'profiles') -and (Test-Data $a 'voicepacks') -and (Test-Data $a 'migrated.json') -and -not (Test-Data $a 'edge-profile') -and -not (Test-Data $a 'ui_prefs.json'))

    Write-Host '--- copia interrotta'
    $a = New-App 'interrotta'
    Set-Data $a 'ACRPacenoteStudioV042\audio\uno.wav' '1'; Set-Data $a 'ACRPacenoteStudioV042\audio\due.wav' '2'
    Set-Data $a 'ACRPacenoteStudioV042\voicepacks\Voce\sx.wav' 'sx'
    Set-Data $a 'PacenoteStudio\audio\uno.wav' 'gia'' cambiato'; Set-Data $a 'PacenoteStudio\audio\due.wav.part' 'mezzo'
    Set-Data $a 'PacenoteStudio\voicepack.part\sx.wav' 'mezzo'; Set-Data $a 'PacenoteStudio\voicepack.part\altro.wav' 'resto'
    $lock = [IO.File]::Open((Join-Path $a 'ACRPacenoteStudioV042\audio\due.wav'), 'Open', 'Read', 'None')
    try { Start-Studio $a } finally { $lock.Dispose() }
    Test-That 'file bloccato: il resto arriva e il recupero resta aperto' ((Get-Data $a 'voicepacks\Voce\sx.wav') -eq 'sx' -and -not (Test-Data $a 'audio\due.wav') -and -not (Test-Data $a 'migrated.json'))
    Start-Studio $a
    Test-That 'al prossimo avvio finisce, senza sovrascrivere' ((Get-Data $a 'audio\due.wav') -eq '2' -and (Get-Data $a 'audio\uno.wav') -eq 'gia'' cambiato' -and (Test-Data $a 'migrated.json'))
    Test-That 'nessun resto della copia a meta''' (-not (Get-ChildItem (Join-Path $a 'PacenoteStudio') -Recurse -Filter '*.part') -and -not (Test-Data $a 'voicepacks\Voce\altro.wav'))

    if ($ConDatiVeri) {
        Write-Host '--- copia dei dati veri di questo PC'
        $a = New-App 'veri'
        foreach ($d in Get-ChildItem $env:LOCALAPPDATA -Directory -Filter 'ACRPacenoteStudioV04*') {
            $to = Join-Path $a $d.Name
            New-Item -ItemType Directory $to | Out-Null
            Get-ChildItem $d.FullName | Where-Object { $_.Name -notin 'edge-profile', 'ipc' } | Copy-Item -Destination $to -Recurse
            $e = Join-Path $d.FullName 'edge-profile\Default'
            if (Test-Path $e) {
                New-Item -ItemType Directory -Force "$to\edge-profile\Default\IndexedDB" | Out-Null
                if (Test-Path "$e\Local Storage") { Copy-Item "$e\Local Storage" "$to\edge-profile\Default\Local Storage" -Recurse }
                Get-ChildItem "$e\IndexedDB" -Filter 'http_127.0.0.1_47841.*' -ErrorAction SilentlyContinue | Copy-Item -Destination "$to\edge-profile\Default\IndexedDB" -Recurse
            }
        }
        $t = [Diagnostics.Stopwatch]::StartNew(); Start-Studio $a; $t.Stop()
        $miss = foreach ($k in 'profiles', 'audio', 'voicepacks') {
            Get-ChildItem $a -Directory -Filter 'ACRPacenoteStudio*' | ForEach-Object {
                $b = Join-Path $_.FullName $k
                if (Test-Path $b) { Get-ChildItem $b -Recurse -File | Where-Object { $_.Extension -in '.json', '.wav' } | ForEach-Object { "$k$($_.FullName.Substring($b.Length))" } }
            } | Select-Object -Unique | Where-Object { -not (Test-Data $a $_) }
        }
        Test-That 'ogni profilo, audio e pack c''e''' (-not $miss)
        if ($miss) { $miss | Select-Object -First 10 | Write-Host }
        Get-ChildItem (Join-Path $a 'PacenoteStudio') | ForEach-Object {
            $c = if ($_.PSIsContainer) { "$(@(Get-ChildItem $_.FullName -Recurse -File).Count) file" } else { "$($_.Length) byte" }
            Write-Host "     $($_.Name): $c" }
        Write-Host "     $(Get-Data $a 'migrated.json')     avvio compreso: $($t.ElapsedMilliseconds) ms"
    }
} finally {
    $hold.Dispose()
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
if ($script:bad) { Write-Host "$script:bad ERRORI su $script:n" -ForegroundColor Red; exit 1 }
Write-Host "TUTTO OK ($script:n)"
