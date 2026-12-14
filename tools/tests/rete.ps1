# Prova chi puo' parlare con il server della DLL: solo l'editor, e gli altri dispositivi solo con il codice.
#   powershell -ExecutionPolicy Bypass -File rete.ps1
# Gioco chiuso: serve la porta 47841. DLL vera, dati finti (LOCALAPPDATA temporanea), nessuna registrazione dal microfono.
# L'"altro dispositivo" e' questo PC che passa dal proprio indirizzo di rete: per la DLL non e' 127.0.0.1.
$ErrorActionPreference = 'Stop'
if (Get-Process acr -ErrorAction SilentlyContinue) { throw 'Il gioco e'' aperto: chiudilo e riprova.' }
if (Get-NetTCPConnection -LocalPort 47841 -State Listen -ErrorAction SilentlyContinue) { throw 'La porta 47841 e'' occupata.' }

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$work = Join-Path ([IO.Path]::GetTempPath()) ('acrps_rete_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory (Join-Path $work 'dati') | Out-Null
Copy-Item (Join-Path $root 'mod\ACRPacenoteStudioV05') (Join-Path $work 'mod') -Recurse
$env:LOCALAPPDATA = Join-Path $work 'dati'
$d = Join-Path $work 'dati\PacenoteStudio'
$cmd = "$d\ipc\cmd.json"

Add-Type -Namespace T -Name N -MemberDefinition '[DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr LoadLibrary(string p); [DllImport("kernel32", CharSet=CharSet.Ansi)] public static extern IntPtr GetProcAddress(IntPtr h, string n); [UnmanagedFunctionPointer(CallingConvention.Cdecl)] public delegate int F(IntPtr l);'
$h = [T.N]::LoadLibrary((Join-Path $work 'mod\Scripts\studio_v05.dll'))
if ($h -eq [IntPtr]::Zero) { throw 'DLL non caricata' }
[void]([Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer([T.N]::GetProcAddress($h, 'studio_v05_start'), [T.N+F])).Invoke([IntPtr]::Zero)
Start-Sleep -Milliseconds 700

$script:bad = 0
function Test-That([string]$what, [bool]$ok) { if ($ok) { Write-Host "OK   $what" } else { $script:bad++; Write-Host "ERR  $what" -ForegroundColor Red } }
# Risposta intera a una richiesta scritta a mano; con -Ms si smette di leggere dopo quel tempo (eventi)
function Send-Raw([string]$ip, [string]$method, [string]$url, [string[]]$headers, [string]$body = '', [int]$Ms = 5000) {
    $c = New-Object Net.Sockets.TcpClient; $c.Connect($ip, 47841); $c.ReceiveTimeout = $Ms
    $text = "$method $url HTTP/1.1`r`n" + (($headers + "Content-Length: $($body.Length)") -join "`r`n") + "`r`n`r`n$body"
    $s = $c.GetStream(); $b = [Text.Encoding]::ASCII.GetBytes($text); $s.Write($b, 0, $b.Length)
    $o = ''; $buf = New-Object byte[] 65536
    try { while (($n = $s.Read($buf, 0, $buf.Length)) -gt 0) { $o += [Text.Encoding]::UTF8.GetString($buf, 0, $n); if ($o -match 'event: ') { break } } } catch {}
    $c.Close(); $o
}
function Get-Code([string]$r) { if ($r -match '^HTTP/1\.1 (\d+)') { [int]$Matches[1] } else { 0 } }
function Open-Edge([string]$url, [string]$name, [string[]]$more = @()) {   # vero finche' non arriva un comando, o per 12 secondi
    Remove-Item $cmd -ErrorAction SilentlyContinue
    $p = Start-Process $edge -ArgumentList (@('--headless=new', '--disable-gpu', '--no-first-run', "--user-data-dir=`"$work\$name`"", '--remote-debugging-port=0') + $more + "`"$url`"") -PassThru -WindowStyle Hidden -RedirectStandardError "$work\$name.txt"
    $end = (Get-Date).AddSeconds(12); while ((Get-Date) -lt $end -and -not (Test-Path $cmd)) { Start-Sleep -Milliseconds 100 }
    $got = if (Test-Path $cmd) { Get-Content $cmd -Raw } else { '' }
    & taskkill.exe /PID $p.Id /T /F | Out-Null
    $got
}

$pc = 'Host: 127.0.0.1:47841'; $mine = 'Origin: http://127.0.0.1:47841'; $evil = 'Origin: https://sito-estraneo.example'
$go = '{"op":"load_profile","profile":"Stock"}'
$info = (Send-Raw '127.0.0.1' GET '/api/info' @($pc)) -replace '(?s)^.*?\r\n\r\n', '' | ConvertFrom-Json
$lan = [Uri]$info.lanUrl; $ip = $lan.Host; $code = $lan.Query -replace '^\?k=', ''
$net = "Host: ${ip}:47841"
if ($ip -like '127.*') { throw 'Serve un collegamento di rete attivo.' }

Write-Host "`n-- Editor sul PC"
Test-That 'pagina dell''editor' ((Get-Code (Send-Raw '127.0.0.1' GET '/' @($pc, 'Sec-Fetch-Site: none'))) -eq 200)
Test-That 'anche come localhost' ((Get-Code (Send-Raw '127.0.0.1' GET '/api/info' @('Host: localhost:47841', 'Origin: http://localhost:47841'))) -eq 200)
Test-That 'comando accettato' ((Get-Code (Send-Raw '127.0.0.1' POST '/api/cmd' @($pc, $mine, 'Sec-Fetch-Site: same-origin') $go)) -eq 200 -and (Test-Path $cmd)); Remove-Item $cmd -ErrorAction SilentlyContinue
Test-That 'eventi in arrivo' ((Send-Raw '127.0.0.1' GET '/api/events' @($pc, 'Sec-Fetch-Site: same-origin') '' 6000) -match 'event: heartbeat')
$big = 'RIFF' + ('x' * 3000000)
Test-That 'caricamento di un audio da 3 MB' ((Get-Code (Send-Raw '127.0.0.1' POST '/api/audio/upload?id=prova' @($pc, $mine) $big)) -eq 200 -and (Get-Item "$d\audio\prova.wav").Length -eq $big.Length)
[IO.File]::WriteAllText("$d\ui_prefs.json", '{"rec_device":"microfono inesistente"}')
Test-That 'prova del microfono raggiungibile' ((Send-Raw '127.0.0.1' POST '/api/rec/test' @($pc, $mine)) -match 'not connected')

Write-Host "`n-- Siti estranei"
Test-That 'comando rifiutato' ((Get-Code (Send-Raw '127.0.0.1' POST '/api/cmd' @($pc, $evil, 'Content-Type: text/plain') $go)) -eq 403 -and -not (Test-Path $cmd))
Test-That 'origine nulla rifiutata' ((Get-Code (Send-Raw '127.0.0.1' POST '/api/cmd' @($pc, 'Origin: null') $go)) -eq 403)
Test-That 'altra porta di questo PC rifiutata' ((Get-Code (Send-Raw '127.0.0.1' POST '/api/cmd' @($pc, 'Origin: http://127.0.0.1:8080') $go)) -eq 403)
Test-That 'nome estraneo che punta a questo PC rifiutato' ((Get-Code (Send-Raw '127.0.0.1' GET '/api/prefs' @('Host: sito-estraneo.example:47841'))) -eq 403)
Test-That 'anche con lo stesso nome in Origin' ((Get-Code (Send-Raw '127.0.0.1' DELETE '/api/audio/file?id=prova' @('Host: sito-estraneo.example:47841', 'Origin: http://sito-estraneo.example:47841'))) -eq 403 -and (Test-Path "$d\audio\prova.wav"))
Test-That 'senza Host rifiutato' ((Get-Code (Send-Raw '127.0.0.1' GET '/api/info' @('X: 1'))) -eq 403)
Test-That 'immagine o script da un altro sito rifiutati' ((Get-Code (Send-Raw '127.0.0.1' GET '/api/events' @($pc, 'Sec-Fetch-Site: cross-site'))) -eq 403)

Write-Host "`n-- Altri dispositivi"
Test-That 'codice di 8 caratteri, conservato' ($code -match '^[a-hjkmnp-z2-9]{8}$' -and (Get-Content "$d\lan_code.txt" -Raw) -eq $code)
$r = Send-Raw $ip GET '/' @($net)
Test-That 'senza codice: rifiutato, e il codice non viene detto' ((Get-Code $r) -eq 403 -and -not $r.Contains($code))
Test-That 'senza codice: nessun dato e nessun comando' ((Get-Code (Send-Raw $ip GET '/api/info' @($net))) -eq 403 -and (Get-Code (Send-Raw $ip POST '/api/cmd' @($net) $go)) -eq 403 -and -not (Test-Path $cmd))
Test-That 'fingersi 127.0.0.1 non basta' ((Get-Code (Send-Raw $ip GET '/api/info' @($pc, $mine))) -eq 403)
Test-That 'codice sbagliato, corto o lungo: rifiutato' (@('aaaaaaaa', '', $code.Substring(0, 7), ($code + 'a') | Where-Object { (Get-Code (Send-Raw $ip GET "/?k=$_" @($net))) -ne 403 -or (Get-Code (Send-Raw $ip GET '/api/info' @($net, "Cookie: acrps=$_"))) -ne 403 }).Count -eq 0)
$r = Send-Raw $ip GET "/?k=$code" @($net)
Test-That 'codice giusto: entra e il browser lo ricorda' ((Get-Code $r) -eq 302 -and $r -match "Set-Cookie: acrps=$code;.*HttpOnly; SameSite=Strict")
$ck = "Cookie: altro=1; acrps=$code"
Test-That 'poi editor e comandi funzionano' ((Get-Code (Send-Raw $ip GET '/' @($net, $ck))) -eq 200 -and (Get-Code (Send-Raw $ip POST '/api/cmd' @($net, "Origin: http://${ip}:47841", $ck) $go)) -eq 200 -and (Test-Path $cmd)); Remove-Item $cmd -ErrorAction SilentlyContinue
Test-That 'un sito estraneo sul tablet resta fuori' ((Get-Code (Send-Raw $ip POST '/api/cmd' @($net, $evil, $ck) $go)) -eq 403)
Test-That 'microfono: solo dal PC' ((Send-Raw $ip POST '/api/rec/test' @($net, $ck)) -match 'works only on the PC')

Write-Host "`n-- Fuori dalle cartelle dello Studio"
[IO.File]::WriteAllText("$work\dati\segreto.wav", 'x')
Test-That 'nessun file esterno' (@('/../Scripts/main.lua', '/..%2fScripts/main.lua', '/%2e%2e/Scripts/main.lua', '/..\Scripts\main.lua', '/C:/Windows/win.ini', '/api/audio/file?ref=..%5C..%5Csegreto' | Where-Object { (Get-Code (Send-Raw '127.0.0.1' GET $_ @($pc))) -notin 403, 404 }).Count -eq 0)

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) {
    Write-Host "`n-- Con Edge vero"
    Test-That 'l''editor sul PC si avvia e manda il suo primo comando' ((Open-Edge 'http://127.0.0.1:47841/' 'pc') -match 'request_stage')
    Test-That 'l''indirizzo con il codice apre l''editor' ((Open-Edge $info.lanUrl 'tablet') -match 'request_stage')
    Test-That 'senza codice non si apre' ((Open-Edge "http://${ip}:47841/" 'intruso') -eq '')
    $page = "$work\estranea.html"
    [IO.File]::WriteAllText($page, '<script>fetch("http://127.0.0.1:47841/api/cmd",{method:"POST",mode:"no-cors",body:JSON.stringify({op:"clear_bookmarks"})})</script>')
    Test-That 'una pagina estranea non comanda lo Studio' ((Open-Edge ([Uri]$page).AbsoluteUri 'estranea') -eq '')
    Test-That 'un nome estraneo che punta a questo PC non apre l''editor' ((Open-Edge 'http://sito-estraneo.example:47841/' 'rebinding' @('--host-resolver-rules="MAP sito-estraneo.example 127.0.0.1"')) -eq '')
}
Write-Host $(if ($script:bad) { "`n$($script:bad) PROBLEMI" } else { "`nTUTTO OK" })
exit $script:bad
