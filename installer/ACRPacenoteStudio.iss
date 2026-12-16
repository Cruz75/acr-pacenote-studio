; ============================================================================
; ACR Pacenote Studio - installer (Inno Setup 6)
; ============================================================================
; Installa il mod e, SOLO se manca, UE4SS (il caricatore delle mod). ACR Daily non serve.
;   1. trova la cartella di Assetto Corsa Rally (Steam); se non la trova la chiede;
;   2. controlla che il gioco sia chiuso e guarda che UE4SS c'e' (vedi UeState);
;   3. mette in pausa le versioni precedenti dello Studio (stessa porta, stessi tasti);
;   4. copia il mod, enabled.txt per ultimo;
;   5. solo a copia riuscita toglie dal gioco le versioni 0.4-0.43.0, che avevano una cartella ciascuna. I loro
;      dati li recupera il mod al primo avvio (migrate_old_data in studio_v05.c). v1 e V3 restano in pausa.
;
; AGGIORNAMENTI: ModName e AppId non cambiano MAI, con nessuna versione: e' cosi' che il setup nuovo prende il posto
; del vecchio e ritrova i dati.
;
; Convivenza con ACR Daily:
;   - un UE4SS gia' presente non si tocca mai, di chiunque sia;
;   - ue4ss\ACRDaily-install.json e' suo: qui si legge soltanto se esiste. Senza quel file ACR Daily
;     considera UE4SS "del giocatore" e non lo modifica ne' lo toglie;
;   - se UE4SS l'abbiamo messo noi lo dice ue4ss\ACRPacenoteStudio-install.json (file e SHA-256):
;     la disinstallazione lo toglie solo se e' ancora identico e nessun altro lo usa.
;
; Nessun accesso alla rete. I dati in %LOCALAPPDATA% (PacenoteStudio e ACRPacenoteStudio*) non si toccano mai.
; Build: build_installer.ps1 (prepara UeSrc e passa versione e hash).
; ============================================================================

#ifndef MyAppVersion
  #error Usa build_installer.ps1: manca MyAppVersion
#endif
#ifndef UeSrc
  #error Usa build_installer.ps1: manca UeSrc
#endif
#ifndef UeDllSha
  #error Usa build_installer.ps1: manca UeDllSha
#endif

#define ModName "PacenoteStudio"
; cartella dei sorgenti: puo' cambiare, nel gioco il nome resta ModName
#define ModSrc "ACRPacenoteStudioV05"
#define Win64 "acr\Binaries\Win64"
#define Ue Win64 + "\ue4ss"
#define ModRel Ue + "\Mods\" + ModName

[Setup]
#ifdef TestBuild
; build di prova: identita' separata e disinstallatore nella cartella finta
AppId={{6D0B9C1E-0000-4000-8000-7E57AC420000}
AppName=ACR Pacenote Studio TEST
UninstallFilesDir={app}\_uninst
UsePreviousAppDir=no
#else
AppId={{6D0B9C1E-3A72-4F0B-9E55-21C7AC420043}
AppName=ACR Pacenote Studio
UninstallFilesDir={localappdata}\Programs\ACRPacenoteStudio
UsePreviousAppDir=yes
#endif
AppVersion={#MyAppVersion}
AppVerName=ACR Pacenote Studio {#MyAppVersion}
VersionInfoVersion={#MyAppVersionNum}
VersionInfoDescription=ACR Pacenote Studio Setup
; {app} = cartella del gioco
DefaultDirName={code:GetDefaultDir}
AppendDefaultDirName=no
DirExistsWarning=no
DisableDirPage=no
DisableProgramGroupPage=yes
DisableWelcomePage=yes
DisableReadyMemo=yes
CloseApplications=no
PrivilegesRequired=lowest
OutputBaseFilename=ACRPacenoteStudio-Setup
SetupIconFile=..\mod\{#ModSrc}\web\favicon.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"

[Messages]
en.SelectDirLabel3=Assetto Corsa Rally was not found. Press Browse and choose the game folder (the one that contains the "acr" folder), usually ...\steamapps\common\Assetto Corsa Rally.
it.SelectDirLabel3=Non ho trovato Assetto Corsa Rally. Premi Sfoglia e scegli la cartella del gioco (quella che contiene la cartella "acr"), di solito ...\steamapps\common\Assetto Corsa Rally.
en.FinishedLabelNoIcons=ACR Pacenote Studio is installed. Start the game as usual: inside a special stage "PS 0.53" appears in a corner, and F11 opens the bar.%n%nIf you are updating, you will find your profiles, audio, Voice Packs and settings as you left them.
it.FinishedLabelNoIcons=ACR Pacenote Studio è installato. Avvia il gioco come sempre: in una prova speciale compare "PS 0.53" in un angolo e F11 apre la barra.%n%nSe stai aggiornando, ritrovi profili, audio, Voice Pack e impostazioni come li avevi lasciati.

[CustomMessages]
en.NotGame=Assetto Corsa Rally is not in this folder (acr\Binaries\Win64\acr.exe is missing).%nChoose the game folder, usually ...\steamapps\common\Assetto Corsa Rally.
it.NotGame=In questa cartella non c'è Assetto Corsa Rally (manca acr\Binaries\Win64\acr.exe).%nScegli la cartella del gioco, di solito ...\steamapps\common\Assetto Corsa Rally.
en.GameOpen=Assetto Corsa Rally is running. Close the game and press Retry.
it.GameOpen=Assetto Corsa Rally è aperto. Chiudi il gioco e premi Riprova.
en.GameOpenStop=Nothing was changed: close Assetto Corsa Rally and try again.
it.GameOpenStop=Non è stato modificato niente: chiudi Assetto Corsa Rally e riprova.
en.Clash=The game folder already has a dwmapi.dll that belongs to another mod, or to an old UE4SS. Nothing was changed.%n%nIf you no longer use that mod, remove acr\Binaries\Win64\dwmapi.dll and run this setup again.
it.Clash=Nella cartella del gioco c'è già un dwmapi.dll di un'altra mod, o di un vecchio UE4SS. Non è stato modificato niente.%n%nSe quella mod non ti serve più, togli acr\Binaries\Win64\dwmapi.dll e riapri questo installer.
en.Broken=UE4SS is in the game folder but incomplete (dwmapi.dll is missing), and it is not the version this setup knows. Nothing was changed.%n%nReinstall your UE4SS, or remove the acr\Binaries\Win64\ue4ss folder after saving any mods in it, and run this setup again.
it.Broken=UE4SS è nella cartella del gioco ma incompleto (manca dwmapi.dll), e non è la versione che questo installer conosce. Non è stato modificato niente.%n%nReinstalla il tuo UE4SS, oppure togli la cartella acr\Binaries\Win64\ue4ss dopo aver salvato le mod che contiene, e riapri questo installer.

[Files]
; --- UE4SS, solo se manca del tutto. dwmapi.dll per ultima: senza di lei il gioco non carica niente.
; Non si toglie con la disinstallazione normale: decide RemoveOurUe4ss.
Source: "{#UeSrc}\ue4ss\LICENSE"; DestDir: "{app}\{#Ue}"; Check: UeFresh; Flags: ignoreversion uninsneveruninstall
Source: "{#UeSrc}\ue4ss\UE4SS-settings.ini"; DestDir: "{app}\{#Ue}"; Check: UeFresh; Flags: ignoreversion uninsneveruninstall
Source: "{#UeSrc}\ue4ss\UE4SS_SDK_Backends\UE4SS.json"; DestDir: "{app}\{#Ue}\UE4SS_SDK_Backends"; Check: UeFresh; Flags: ignoreversion uninsneveruninstall
Source: "{#UeSrc}\ue4ss\Mods\shared\UEHelpers\UEHelpers.lua"; DestDir: "{app}\{#Ue}\Mods\shared\UEHelpers"; Check: UeFresh; Flags: ignoreversion uninsneveruninstall
Source: "mods.txt"; DestDir: "{app}\{#Ue}\Mods"; Check: UeFresh; Flags: onlyifdoesntexist uninsneveruninstall
Source: "{#UeSrc}\ue4ss\UE4SS.dll"; DestDir: "{app}\{#Ue}"; Check: UeFresh; Flags: ignoreversion uninsneveruninstall
Source: "{#UeSrc}\dwmapi.dll"; DestDir: "{app}\{#Win64}"; Check: UeFreshOrRestore; Flags: ignoreversion uninsneveruninstall
; --- UE4SS di altri: solo la libreria che serve al mod, se non c'e'
Source: "{#UeSrc}\ue4ss\Mods\shared\UEHelpers\UEHelpers.lua"; DestDir: "{app}\{#Ue}\Mods\shared\UEHelpers"; Check: not UeFresh; Flags: onlyifdoesntexist uninsneveruninstall
; --- il mod, enabled.txt per ultimo
Source: "..\dist\README.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion
Source: "..\dist\LEGGIMI.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion
Source: "..\dist\LICENZA_acrnative.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion
Source: "..\dist\LICENZA_UE4SS.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion
Source: "..\dist\LICENZA_Lua.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion
Source: "..\LICENSE.md"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion
Source: "..\mod\{#ModSrc}\*"; Excludes: "\enabled.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion recursesubdirs
Source: "..\mod\{#ModSrc}\enabled.txt"; DestDir: "{app}\{#ModRel}"; Flags: ignoreversion

[InstallDelete]
; niente resti della versione di prima: il mod non tiene dati qui dentro
Type: filesandordirs; Name: "{app}\{#ModRel}"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\{#ModRel}"

[Code]
const
  STEAM_APP = '3917090';
  UE_UNKNOWN = 0;
  UE_FRESH = 1;    { manca: lo mettiamo noi }
  UE_KEEP = 2;     { c'e' gia': non si tocca }
  UE_RESTORE = 3;  { la nostra build senza dwmapi.dll: si rimette solo quella }
  UE_CLASH = 4;    { dwmapi.dll di qualcun altro }
  UE_BROKEN = 5;   { altra build senza dwmapi.dll }
  MARKER = 'ue4ss\ACRPacenoteStudio-install.json';

var
  DetectedGameDir: string;
  UeMode: Integer;
  HadModsTxt: Boolean;

{ --------------------------------------------------------------------------- Utilita' }

function IsGameDir(const Dir: string): Boolean;
begin
  Result := (Dir <> '') and FileExists(AddBackslash(Dir) + '{#Win64}\acr.exe');
end;

function Win64Dir(const GameDir: string): string;
begin
  Result := AddBackslash(GameDir) + '{#Win64}\';
end;

function FileSha(const FileName: string): string;
begin
  try
    Result := Lowercase(GetSHA256OfFile(FileName));
  except
    Result := '';
  end;
end;

{ N-esima stringa tra virgolette di una riga (1 = la prima). }
function QuotedField(const Line: string; N: Integer): string;
var
  I, Count: Integer;
  InQuote: Boolean;
  Cur: string;
begin
  Result := '';
  Count := 0;
  InQuote := False;
  Cur := '';
  I := 1;
  while I <= Length(Line) do
  begin
    if InQuote and (Line[I] = '\') and (I < Length(Line)) then
    begin
      Cur := Cur + Line[I + 1];
      I := I + 2;
      Continue;
    end;
    if Line[I] = '"' then
    begin
      if InQuote then
      begin
        Count := Count + 1;
        if Count = N then
        begin
          Result := Cur;
          Exit;
        end;
        Cur := '';
      end;
      InQuote := not InQuote;
    end
    else if InQuote then
      Cur := Cur + Line[I];
    I := I + 1;
  end;
end;

{ Valore di "Key" "Value" in un file VDF/ACF (prima occorrenza), '' se manca. }
function VdfValue(const FileName, Key: string): string;
var
  Lines: TArrayOfString;
  I: Integer;
begin
  Result := '';
  if not LoadStringsFromFile(FileName, Lines) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
    if CompareText(QuotedField(Lines[I], 1), Key) = 0 then
    begin
      Result := QuotedField(Lines[I], 2);
      Exit;
    end;
end;

{ --------------------------------------------------------------------------- Dov'e' il gioco }

function GameInLibrary(const Lib: string): string;
var
  InstallDir: string;
begin
  Result := '';
  InstallDir := VdfValue(AddBackslash(Lib) + 'steamapps\appmanifest_' + STEAM_APP + '.acf', 'installdir');
  if (InstallDir <> '') and IsGameDir(AddBackslash(Lib) + 'steamapps\common\' + InstallDir) then
    Result := AddBackslash(Lib) + 'steamapps\common\' + InstallDir
  else if IsGameDir(AddBackslash(Lib) + 'steamapps\common\Assetto Corsa Rally') then
    Result := AddBackslash(Lib) + 'steamapps\common\Assetto Corsa Rally';
end;

function GameInSteam(const SteamDir: string): string;
var
  Lines: TArrayOfString;
  I: Integer;
  Lib: string;
begin
  Result := '';
  if (SteamDir = '') or not DirExists(SteamDir) then Exit;
  Result := GameInLibrary(SteamDir);
  if Result <> '' then Exit;
  if not LoadStringsFromFile(AddBackslash(SteamDir) + 'steamapps\libraryfolders.vdf', Lines) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
    if CompareText(QuotedField(Lines[I], 1), 'path') = 0 then
    begin
      Lib := QuotedField(Lines[I], 2);
      StringChangeEx(Lib, '/', '\', True);
      Result := GameInLibrary(Lib);
      if Result <> '' then Exit;
    end;
end;

function FindGameDir(): string;
var
  SteamDir, Letters: string;
  I: Integer;
begin
  if RegQueryStringValue(HKCU, 'Software\Valve\Steam', 'SteamPath', SteamDir) then
  begin
    StringChangeEx(SteamDir, '/', '\', True);
    Result := GameInSteam(SteamDir);
    if Result <> '' then Exit;
  end;
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Valve\Steam', 'InstallPath', SteamDir) then
  begin
    Result := GameInSteam(SteamDir);
    if Result <> '' then Exit;
  end;
  Result := GameInSteam(ExpandConstant('{commonpf32}') + '\Steam');
  if Result <> '' then Exit;
  Letters := 'CDEFGH';
  for I := 1 to Length(Letters) do
  begin
    Result := GameInLibrary(Letters[I] + ':\SteamLibrary');
    if Result <> '' then Exit;
  end;
  Result := '';
end;

function GetDefaultDir(Param: string): string;
begin
  if DetectedGameDir <> '' then
    Result := DetectedGameDir
  else
    Result := ExpandConstant('{commonpf32}') + '\Steam\steamapps\common\Assetto Corsa Rally';
end;

{ --------------------------------------------------------------------------- Gioco aperto? }

function IsGameRunning(): Boolean;
var
  Locator, Service, Procs: Variant;
begin
  Result := False;
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\CIMV2');
    Procs := Service.ExecQuery('SELECT ProcessId FROM Win32_Process WHERE Name = ''acr.exe''');
    Result := Procs.Count > 0;
  except
    Result := False;  { WMI non risponde: si va avanti }
  end;
end;

{ False se il gioco resta aperto. }
function WaitGameClosed(): Boolean;
begin
  Result := True;
  while IsGameRunning() do
    if SuppressibleMsgBox(CustomMessage('GameOpen'), mbError, MB_RETRYCANCEL, IDCANCEL) = IDCANCEL then
    begin
      Result := False;
      Exit;
    end;
end;

{ --------------------------------------------------------------------------- UE4SS }

function UeState(const W: string): Integer;
var
  HasDll, HasProxy: Boolean;
begin
  HasDll := FileExists(W + 'ue4ss\UE4SS.dll');
  HasProxy := FileExists(W + 'dwmapi.dll');
  if HasDll and HasProxy then
    Result := UE_KEEP
  else if HasProxy then
    Result := UE_CLASH
  else if not HasDll then
    Result := UE_FRESH
  else if FileSha(W + 'ue4ss\UE4SS.dll') = '{#UeDllSha}' then
    Result := UE_RESTORE
  else
    Result := UE_BROKEN;
end;

function UeFresh(): Boolean;
begin
  Result := UeMode = UE_FRESH;
end;

function UeFreshOrRestore(): Boolean;
begin
  Result := (UeMode = UE_FRESH) or (UeMode = UE_RESTORE);
end;

{ I file di UE4SS che mettiamo noi, rispetto a Win64. Le DLL per ultime. }
function UeFile(I: Integer): string;
begin
  case I of
    0: Result := 'ue4ss\LICENSE';
    1: Result := 'ue4ss\UE4SS-settings.ini';
    2: Result := 'ue4ss\UE4SS_SDK_Backends\UE4SS.json';
    3: Result := 'ue4ss\Mods\shared\UEHelpers\UEHelpers.lua';
    4: Result := 'ue4ss\Mods\mods.txt';
    5: Result := 'ue4ss\UE4SS.dll';
    6: Result := 'dwmapi.dll';
  else
    Result := '';
  end;
end;

procedure WriteMarker(const W: string);
var
  I: Integer;
  Rel, Text: string;
begin
  Text := '{' + #10 + ' "build": "{#UeBuild}",' + #10 + ' "files": {' + #10;
  for I := 0 to 6 do
  begin
    Rel := UeFile(I);
    if (Rel = 'ue4ss\Mods\mods.txt') and HadModsTxt then Continue;
    StringChangeEx(Rel, '\', '/', True);
    Text := Text + '  "' + Rel + '": "' + FileSha(W + UeFile(I)) + '"';
    if I < 6 then Text := Text + ',';
    Text := Text + #10;
  end;
  Text := Text + ' }' + #10 + '}' + #10;
  SaveStringToFile(W + MARKER, Text, False);
end;

{ Altre mod nella cartella Mods? (shared e' di UE4SS) }
function OtherMods(const W: string): Boolean;
var
  F: TFindRec;
begin
  Result := False;
  if not FindFirst(W + 'ue4ss\Mods\*', F) then Exit;
  try
    repeat
      if (F.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0) and (F.Name <> '.') and (F.Name <> '..')
         and (CompareText(F.Name, 'shared') <> 0) and (CompareText(F.Name, '{#ModName}') <> 0) then
        Result := True;
    until Result or not FindNext(F);
  finally
    FindClose(F);
  end;
end;

{ Toglie UE4SS solo se l'abbiamo messo noi, e' ancora identico e nessun altro lo usa. }
procedure RemoveOurUe4ss(const W: string);
var
  I: Integer;
  Rel, Key, Sha: string;
begin
  if not FileExists(W + MARKER) then Exit;
  if FileExists(W + 'ue4ss\ACRDaily-install.json') or OtherMods(W) then Exit;
  for I := 0 to 6 do
  begin
    Rel := UeFile(I);
    if not FileExists(W + Rel) then Continue;
    Key := Rel;
    StringChangeEx(Key, '\', '/', True);
    Sha := VdfValue(W + MARKER, Key);
    if (Sha = '') or (Sha <> FileSha(W + Rel)) then Exit;
  end;
  { prima dwmapi.dll: senza di lei il gioco non cerca piu' UE4SS }
  for I := 6 downto 0 do
    DeleteFile(W + UeFile(I));
  DeleteFile(W + 'ue4ss\UE4SS.log');
  DelTree(W + 'ue4ss\*.dmp', False, True, False);
  DeleteFile(W + MARKER);
  { solo cartelle vuote }
  RemoveDir(W + 'ue4ss\Mods\shared\UEHelpers');
  RemoveDir(W + 'ue4ss\Mods\shared');
  RemoveDir(W + 'ue4ss\Mods');
  RemoveDir(W + 'ue4ss\UE4SS_SDK_Backends');
  RemoveDir(W + 'ue4ss');
end;

{ --------------------------------------------------------------------------- Versioni precedenti }

function OldStudio(I: Integer): string;
begin
  case I of
    0: Result := 'ACRPacenoteStudio';
    1: Result := 'ACRPacenoteStudioV3';
    2: Result := 'ACRPacenoteStudioV04';
    3: Result := 'ACRPacenoteStudioV041';
    4: Result := 'ACRPacenoteStudioV042';
    5: Result := 'ACRPacenoteStudioV043';
  else
    Result := '';
  end;
end;

{ mods.txt: la riga di v1 e V3 diventa "; <riga>", quelle delle versioni che si tolgono spariscono. Il resto resta byte per byte. }
procedure PauseInModsTxt(const FileName: string);
var
  Raw: AnsiString;
  Text, Line, Name, Output: string;
  P, I: Integer;
  Changed: Boolean;
begin
  if not LoadStringFromFile(FileName, Raw) then Exit;
  Text := String(Raw);
  Output := '';
  Changed := False;
  while Text <> '' do
  begin
    P := Pos(#10, Text);
    if P = 0 then P := Length(Text);
    Line := Copy(Text, 1, P);
    Text := Copy(Text, P + 1, Length(Text));
    I := Pos(':', Line);
    if I > 0 then
    begin
      Name := Trim(Copy(Line, 1, I - 1));
      for I := 0 to 5 do
        if CompareText(Name, OldStudio(I)) = 0 then
        begin
          if I < 2 then Line := '; ' + Line else Line := '';
          Changed := True;
          Break;
        end;
    end;
    Output := Output + Line;
  end;
  if Changed then
    SaveStringToFile(FileName, AnsiString(Output), False);
end;

procedure PauseOldStudios(const W: string);
var
  I: Integer;
  Dir: string;
begin
  for I := 0 to 5 do
  begin
    Dir := W + 'ue4ss\Mods\' + OldStudio(I) + '\';
    if FileExists(Dir + 'enabled.txt') then
    begin
      DeleteFile(Dir + 'enabled.txt.off');
      RenameFile(Dir + 'enabled.txt', Dir + 'enabled.txt.off');
    end;
  end;
  PauseInModsTxt(W + 'ue4ss\Mods\mods.txt');
end;

{ Una cartella che e' un collegamento (junction) punta ad altro, per esempio ai sorgenti: si toglie solo il collegamento. }
procedure RemoveModDir(const Dir: string);
var
  F: TFindRec;
begin
  if not FindFirst(Dir, F) then Exit;
  FindClose(F);
  if F.Attributes and $400 <> 0 then
    RemoveDir(Dir)
  else
    DelTree(Dir, True, True, True);
end;

{ Le versioni con una cartella ciascuna (da V04 a V043): i loro dati passano alla nuova, il programma non serve piu'. }
procedure RemoveReplacedStudios(const W: string);
var
  I: Integer;
#ifndef TestBuild
  Key, Exe: string;
#endif
begin
  for I := 2 to 5 do
    RemoveModDir(W + 'ue4ss\Mods\' + OldStudio(I));
#ifndef TestBuild
  { La 0.42 ha una voce sua in App di Windows, con il suo disinstallatore }
  Key := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{6D0B9C1E-3A72-4F0B-9E55-21C7AC420042}_is1';
  if RegQueryStringValue(HKCU, Key, 'UninstallString', Exe) then
  begin
    Exe := RemoveQuotes(Exe);
    if (CompareText(ExtractFileDir(Exe), ExpandConstant('{localappdata}\Programs\ACRPacenoteStudio')) = 0)
       and (CompareText(Exe, ExpandConstant('{uninstallexe}')) <> 0) then
    begin
      DeleteFile(Exe);
      DeleteFile(ChangeFileExt(Exe, '.dat'));
      DeleteFile(ChangeFileExt(Exe, '.msg'));
    end;
    RegDeleteKeyIncludingSubkeys(HKCU, Key);
  end;
#endif
end;

{ --------------------------------------------------------------------------- Installazione }

function InitializeSetup(): Boolean;
begin
  DetectedGameDir := FindGameDir();
  UeMode := UE_UNKNOWN;
  Result := True;
end;

{ La pagina "Sfoglia" compare solo se il gioco non e' stato trovato. }
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = wpSelectDir) and IsGameDir(WizardDirValue());
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = wpSelectDir) and not IsGameDir(WizardDirValue()) then
  begin
    SuppressibleMsgBox(CustomMessage('NotGame'), mbError, MB_OK, IDOK);
    Result := False;
  end;
end;

{ Qui non si scrive niente: se si torna un messaggio, la cartella del gioco e' rimasta com'era. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  W: string;
begin
  Result := '';
  if not IsGameDir(WizardDirValue()) then
  begin
    Result := CustomMessage('NotGame');
    Exit;
  end;
  if not WaitGameClosed() then
  begin
    Result := CustomMessage('GameOpenStop');
    Exit;
  end;
  W := Win64Dir(WizardDirValue());
  UeMode := UeState(W);
  HadModsTxt := FileExists(W + 'ue4ss\Mods\mods.txt');
  if UeMode = UE_CLASH then
    Result := CustomMessage('Clash')
  else if UeMode = UE_BROKEN then
    Result := CustomMessage('Broken');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  W: string;
begin
  W := Win64Dir(ExpandConstant('{app}'));
  if CurStep = ssInstall then
    PauseOldStudios(W)
  else if CurStep = ssPostInstall then
  begin
    if UeMode = UE_FRESH then WriteMarker(W);
    RemoveReplacedStudios(W);
  end;
end;

{ --------------------------------------------------------------------------- Disinstallazione }

function InitializeUninstall(): Boolean;
begin
  Result := WaitGameClosed();
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    RemoveOurUe4ss(Win64Dir(ExpandConstant('{app}')));
end;
