# ACR Pacenote Studio v0.52 - crea i due file da distribuire in dist\:
#   ACRPacenoteStudio-Setup.exe           installer e aggiornamento (mod + UE4SS se manca)
#   ACRPacenoteStudio_v<versione>.zip     solo mod, per chi ha gia' UE4SS (tools\build_dist.ps1)
#   SHA256SUMS.txt                        impronte dei due file
# Uso:  .\installer\build_installer.ps1
#       .\installer\build_installer.ps1 -Test <cartella>   -> solo il setup di prova (identita' separata), in <cartella>
# Richiede Inno Setup 6 (winget install JRSoftware.InnoSetup). Non installa niente nel gioco.
param([string]$Test)
$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$root = Split-Path -Parent $here
$dist = Join-Path $root 'dist'

# La build di UE4SS su cui lo Studio e' provato (la stessa di ACR Daily). Per cambiarla: nuovo zip, nuovo hash, prova in gioco.
$ueBuild = 'UE4SS_v3.0.1-1208-g6f8dc3cc'
$ueSha   = '899b6dbe84539c0b19d5ef08eb3a6e99e2195ebc0706baf24fe5799e3a6888f8'
$ueFiles = 'dwmapi.dll', 'ue4ss/UE4SS.dll', 'ue4ss/UE4SS-settings.ini', 'ue4ss/LICENSE',
           'ue4ss/UE4SS_SDK_Backends/UE4SS.json', 'ue4ss/Mods/shared/UEHelpers/UEHelpers.lua'

$ueZip = Join-Path $here "ue4ss\$ueBuild.zip"
if ((Get-FileHash $ueZip -Algorithm SHA256).Hash -ne $ueSha) { throw "Lo zip di UE4SS non e' quello atteso: $ueZip" }

$lua = Get-Content (Join-Path $root 'mod\ACRPacenoteStudioV05\Scripts\main.lua') -TotalCount 1
if ($lua -notmatch 'v((\d+\.\d+\.\d+)[\w.-]*)') { throw 'Versione non trovata nella prima riga di main.lua' }
$version = $Matches[1]; $versionNum = $Matches[2]

$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
          "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'ISCC.exe non trovato: installa Inno Setup 6 (winget install JRSoftware.InnoSetup).' }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('acrps_' + [Guid]::NewGuid().ToString('N'))
try {
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $z = [IO.Compression.ZipFile]::OpenRead($ueZip)
    try {
        foreach ($f in $ueFiles) {
            $to = Join-Path $tmp $f.Replace('/', '\')
            New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry($f), $to)
        }
    } finally { $z.Dispose() }
    $dllSha = (Get-FileHash (Join-Path $tmp 'ue4ss\UE4SS.dll') -Algorithm SHA256).Hash.ToLower()

    $out = if ($Test) { $Test } else { $dist }
    $opt = @('/Q', "/O$out", "/DMyAppVersion=$version", "/DMyAppVersionNum=$versionNum", "/DUeSrc=$tmp",
             "/DUeBuild=$ueBuild", "/DUeDllSha=$dllSha")
    if ($Test) { $opt += '/DTestBuild' }
    & $iscc $opt (Join-Path $here 'ACRPacenoteStudio.iss')
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup ha restituito $LASTEXITCODE" }
} finally {
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
}
if ($Test) { Write-Host "Setup di prova in $Test"; return }

& (Join-Path $root 'tools\build_dist.ps1')
$sums = foreach ($f in 'ACRPacenoteStudio-Setup.exe', "ACRPacenoteStudio_v$version.zip") {
    '{0}  {1}' -f (Get-FileHash (Join-Path $dist $f) -Algorithm SHA256).Hash.ToLower(), $f
}
[IO.File]::WriteAllText((Join-Path $dist 'SHA256SUMS.txt'), ($sums -join "`n") + "`n")
$sums | ForEach-Object { Write-Host $_ }
