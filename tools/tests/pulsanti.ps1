# Prova i pulsanti delle periferiche con la DLL vera, senza gioco e con dati finti (LOCALAPPDATA temporanea).
#   powershell -ExecutionPolicy Bypass -File pulsanti.ps1            -> apre l'editor: pulsante del gamepad, Assegna, poi si preme
#   powershell -ExecutionPolicy Bypass -File pulsanti.ps1 -Auto      -> solo le verifiche che non richiedono di premere nulla
# Gioco chiuso: serve la porta 47841. Nella finestra di PowerShell compare una riga per ogni pressione. Ctrl+C per finire.
param([switch]$Auto, [int]$Minuti = 10)
$ErrorActionPreference = 'Stop'
if (Get-Process acr -ErrorAction SilentlyContinue) { throw 'Il gioco e'' aperto: chiudilo e riprova.' }
if (Get-NetTCPConnection -LocalPort 47841 -State Listen -ErrorAction SilentlyContinue) { throw 'La porta 47841 e'' occupata.' }

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$work = Join-Path ([IO.Path]::GetTempPath()) ('acrps_btn_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory (Join-Path $work 'dati') | Out-Null
Copy-Item (Join-Path $root 'mod\ACRPacenoteStudioV05') (Join-Path $work 'mod') -Recurse
$env:LOCALAPPDATA = Join-Path $work 'dati'
$file = Join-Path $work 'dati\PacenoteStudio\buttons.json'

Add-Type -Namespace T -Name N -MemberDefinition '[DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr LoadLibrary(string p); [DllImport("kernel32", CharSet=CharSet.Ansi)] public static extern IntPtr GetProcAddress(IntPtr h, string n); [UnmanagedFunctionPointer(CallingConvention.Cdecl)] public delegate int F(IntPtr l);'
$h = [T.N]::LoadLibrary((Join-Path $work 'mod\Scripts\studio_v05.dll'))
if ($h -eq [IntPtr]::Zero) { throw 'DLL non caricata' }
function Get-Export([string]$n) { [Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer([T.N]::GetProcAddress($h, $n), [T.N+F]) }
[void](Get-Export 'studio_v05_start').Invoke([IntPtr]::Zero)
Start-Sleep -Milliseconds 500
$api = 'http://127.0.0.1:47841/api/buttons'

if ($Auto) {
    $script:bad = 0
    function Test-That([string]$what, [bool]$ok) { if ($ok) { Write-Host "OK   $what" } else { $script:bad++; Write-Host "ERR  $what" -ForegroundColor Red } }
    Test-That 'all''inizio nessuna assegnazione, nessun file' (((Invoke-RestMethod $api).buttons | Get-Member -MemberType NoteProperty | Measure-Object).Count -eq 0 -and -not (Test-Path $file))
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-RestMethod "$api/learn?action=voice" -Method Post
    Test-That "Assegna senza premere: scade da solo ($([int]$sw.Elapsed.TotalSeconds) s)" ($r.result -eq 'timeout' -and $sw.Elapsed.TotalSeconds -lt 12)
    Test-That 'azione sconosciuta rifiutata' ((Invoke-RestMethod "$api/learn?action=altro" -Method Post).result -eq 'error' -and -not (Invoke-RestMethod "${api}?action=altro" -Method Delete).ok)
    Add-Type -AssemblyName System.Net.Http
    $http = New-Object Net.Http.HttpClient
    $first = $http.PostAsync("$api/learn?action=bar", $null); Start-Sleep -Milliseconds 500
    $second = (Invoke-RestMethod "$api/learn?action=voice" -Method Post).result
    [void](Invoke-RestMethod "$api/cancel" -Method Post)
    Test-That 'una richiesta alla volta' ($second -eq 'busy')
    Test-That 'Annulla la chiude, senza assegnare nulla' ($first.Result.Content.ReadAsStringAsync().Result -eq '{"result":"cancelled"}' -and -not (Test-Path $file))
    foreach ($a in 'bookmark', 'voice', 'dellast', 'bar') { Test-That "nessuna pressione inventata: $a" ((Get-Export "studio_v05_btn_$a").Invoke([IntPtr]::Zero) -eq 0) }
    Write-Host $(if ($script:bad) { "`n$($script:bad) PROBLEMI" } else { "`nTUTTO OK" })
    exit $script:bad
}

[void](Get-Export 'studio_v05_open_window').Invoke([IntPtr]::Zero)
Write-Host 'Editor aperto: premi il pulsante del gamepad in alto, assegna i pulsanti, poi chiudi la finestrella e premili.'
$names = [ordered]@{ bookmark = 'SEGNALIBRO'; voice = 'NOTA VOCALE'; dellast = 'ELIMINA ULTIMO'; bar = 'BARRA' }
$fns = @{}; foreach ($a in $names.Keys) { $fns[$a] = Get-Export "studio_v05_btn_$a" }
$last = ''; $end = (Get-Date).AddMinutes($Minuti)
while ((Get-Date) -lt $end) {
    foreach ($a in $names.Keys) { if ($fns[$a].Invoke([IntPtr]::Zero) -ne 0) { Write-Host "$(Get-Date -Format HH:mm:ss.ff)  $($names[$a])" } }
    if (Test-Path $file) { $now = (Get-Item $file).LastWriteTime.Ticks; if ($now -ne $last) { $last = $now; Write-Host "assegnazioni: $((Get-Content $file -Raw -Encoding UTF8).Trim())" } }
    Start-Sleep -Milliseconds 40
}
