# ACR Pacenote Studio

A co-driver pacenote editor for **Assetto Corsa Rally**: change the notes of the special stages on a 2D map and use the game voice, your own, or a Voice Pack.

**Version 0.53.0-beta**, a test version: something may not work, or may crash the game. *[Italiano più sotto.](#italiano)*

**Website:** https://cruz75.github.io/acr-pacenote-studio/

> **Unofficial project.** Not affiliated with or endorsed by Supernova Games Studios, Kunos Simulazioni, 505 Games or Valve. It changes the game while it runs, and the [game's licence terms](https://store.steampowered.com/eula/3917090_eula_0) do not allow that without 505 Games' written consent. Use it at your own risk.

![The editor](docs/overview_clean.png)

## What it does

- Edit, move, add and delete the co-driver's notes on a 2D map of the stage.
- Three voice modes: game voice, hybrid (game voice plus your audio), 100% custom.
- Voice Packs: record, import, level and share your own audio.
- Auto Notes: a first set of notes from the shape of the road, with links and distances between corners as in real rallies, to refine by hand.
- Six editor layouts to switch on the fly, including an overlay on top of the game, and a left/right mirror.
- Early / Late, Follow mode, bookmarks with voice comments while you drive.
- Shortcuts on your wheel, button box, shifter or gamepad.
- English and Italian; you can add your own language.

| Voice Packs | Device buttons |
|---|---|
| ![Voice Packs](docs/vp_clean.png) | ![Device buttons](docs/buttons.png) |

## Install

You need Windows 10/11 and Assetto Corsa Rally (Steam). Download from [Releases](../../releases):

1. Close the game.
2. Run `ACRPacenoteStudio-Setup.exe` and press Install. It finds the game by itself and adds [UE4SS](https://github.com/UE4SS-RE/RE-UE4SS), the component that loads mods, only if the game does not have it.
3. Start the game, enter a special stage, press **F11**, then **OPEN EDITOR**.

The setup is **not signed**, so Windows may show "Windows protected your PC". Press "More info" > "Run anyway" only if you downloaded it from this page. `SHA256SUMS.txt` lets you check the files.

The full manuals (English and Italian, PDF) are in the release. The `.zip` is for those who already have UE4SS: see `dist/README.txt`.

## Network

The editor is a small web server inside the game, on port 47841. It listens on your local network too, so that you can open it from a tablet or phone. Requests from web sites are refused, and other devices get in only with the address given by the 📱 button of the editor, **which contains an access code**: give it only to people you want to let in. To change the code delete `%LOCALAPPDATA%\PacenoteStudio\lan_code.txt` and restart the game. The connection is not encrypted. If Windows asks whether to allow network access and you only use the PC, refuse. Allow it only on private networks you trust.

At most once a day the editor asks GitHub for the list of releases of this project, and if there is a newer version it shows a line with the link to it. It downloads nothing by itself. To turn it off: **About** (bottom right of the editor) > **Check for new versions**.

The optional AI voice sends the text of your phrases to the service you choose (ElevenLabs, OpenAI or a local server), with your own key.

## Build from source

- `native/studio_v05.c` → `studio_v05.dll`, with MSVC x64:
  `cl /nologo /O2 /MT /LD /W3 studio_v05.c ws2_32.lib winmm.lib shell32.lib user32.lib dinput8.lib dxguid.lib /Fe:studio_v05.dll`
- `acrnative.dll` comes from [ACR Daily](https://github.com/khanhonthetrack/acr-daily), which has its source and build script.
- Setup and zip: `installer\build_installer.ps1` (needs [Inno Setup 6](https://jrsoftware.org/isinfo.php)).
- Tests: `tools/tests`. Only the self-contained ones are published.

## Problems and ideas

Open an [issue](../../issues): what you were doing, which stage and voice mode, a screenshot and `acr\Binaries\Win64\ue4ss\UE4SS.log`, copied before restarting the game.

## Beta testing

Every version is tested with the drivers of [ACR Online](https://www.acr-online.com/), the championship and career portal for Assetto Corsa Rally. Thanks to everyone who reports bugs and ideas.

## Credits

- **Ngoc Khanh Nguyen**, [ACR Daily](https://github.com/khanhonthetrack/acr-daily): `acrnative.dll` (MIT).
- [UE4SS](https://github.com/UE4SS-RE/RE-UE4SS): included in the setup (MIT).
- [Lua](https://www.lua.org/) 5.4.7, Lua.org, PUC-Rio: compiled into `acrnative.dll` (MIT).

Developed with the help of AI coding tools (Claude Code). Design, decisions and in-game testing by Cruz75.

## Support

ACR Pacenote Studio is free and will stay free. If it helps your driving, you can [buy me a coffee on Ko-fi](https://ko-fi.com/cruz75): it is optional and unlocks nothing.

## Licence

Free of charge. Copyright (c) 2026 Cruz75, [PolyForm Noncommercial 1.0.0](LICENSE.md): you may use, change and share it for non-commercial purposes; you may not sell it. The components listed in Credits keep their own licences (`dist/LICENZA_*.txt`).

---

## Italiano

Editor delle note del navigatore di **Assetto Corsa Rally**: modifichi le note delle prove speciali su una mappa 2D e usi la voce del gioco, la tua o un Voice Pack. È una **beta di prova** (versione 0.53.0-beta), con sei layout dell'editor e note automatiche con legature e distanze come nei rally veri.

**Progetto non ufficiale**, non affiliato né approvato da Supernova Games Studios, Kunos Simulazioni, 505 Games o Valve. Modifica il gioco mentre è in esecuzione e le [condizioni d'uso del gioco](https://store.steampowered.com/eula/3917090_eula_0) non lo consentono senza il permesso scritto di 505 Games: lo usi a tuo rischio.

**Installazione:** chiudi il gioco, scarica `ACRPacenoteStudio-Setup.exe` da [Releases](../../releases), avvialo e premi Installa. Poi entra in una prova, premi **F11** e **OPEN EDITOR**. L'installer non è firmato: se Windows avvisa, procedi solo se l'hai scaricato da questa pagina. Il manuale in italiano è nella release; le altre istruzioni sono in `dist/LEGGIMI.txt`.

**Rete:** l'editor è raggiungibile anche dalla rete locale (per tablet e telefono), ma solo con l'indirizzo del pulsante 📱, **che contiene un codice di accesso**: dallo solo a chi vuoi far entrare. Per cambiarlo elimina `%LOCALAPPDATA%\PacenoteStudio\lan_code.txt` e riavvia il gioco. Il collegamento non è cifrato. Se usi solo il PC, rifiuta l'accesso alla rete quando Windows lo chiede.

**Versioni nuove:** al massimo una volta al giorno l'editor chiede a GitHub l'elenco delle versioni e, se ce n'è una più nuova, lo dice con una riga e il link. Non scarica niente da solo. Per spegnerlo: **Info** (in basso a destra nell'editor) > **Controlla se ci sono versioni nuove**.

**Beta test:** ogni versione è provata con i piloti di [ACR Online](https://www.acr-online.com/), il portale di campionati e carriere di Assetto Corsa Rally.

**Sostegno:** è gratuito e resterà gratuito. Se ti è utile puoi [offrirmi un caffè su Ko-fi](https://ko-fi.com/cruz75): è facoltativo e non sblocca niente.

**Licenza:** gratuito, PolyForm Noncommercial 1.0.0. Puoi usarlo, modificarlo e condividerlo per scopi non commerciali; non puoi venderlo.
