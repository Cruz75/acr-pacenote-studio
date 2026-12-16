ACR PACENOTE STUDIO v0.53.0-beta - TEST VERSION
===============================================

An editor for the co-driver notes of Assetto Corsa Rally: change the notes of
the special stages on a 2D map and use the game voice, your own, or a Voice
Pack. This is a beta: something may not work, or may crash the game.

UNOFFICIAL project, not affiliated with or endorsed by Supernova Games Studios,
Kunos Simulazioni, 505 Games or Valve. It changes the game while it runs, and the
game's licence terms do not allow that without 505 Games' written consent: use it
at your own risk.

Free of charge. Licence: PolyForm Noncommercial 1.0.0 (LICENSE.md). Parts made by
others keep their own licence (the LICENZA_*.txt files).


WHAT YOU NEED
-------------
- Windows 10/11 and Assetto Corsa Rally (Steam), up to date.
- Nothing else. UE4SS, the component that loads mods, is added by the setup if
  the game does not have it yet. ACR Daily is not needed; if you use it, the two
  work together.


INSTALLATION
------------
With the setup (recommended):
1. Close the game.
2. Run ACRPacenoteStudio-Setup.exe and press Install. It finds the game by
   itself. The setup is not signed, so Windows may show "Windows protected your
   PC": press "More info" > "Run anyway", but only if you got the file from the
   official source:
   https://github.com/Cruz75/acr-pacenote-studio/releases
3. Start the game.
A UE4SS that is already there is never changed.

UPDATING: do the same, without uninstalling first. The setup removes the version
you had (0.4 or later), and the first time you start the game you find your
profiles, recordings, Voice Packs, bookmarks and settings as you left them. Close
the editor window too, if it is still open.

With the .zip, only if the game already has UE4SS (the folder
acr\Binaries\Win64\ue4ss\Mods exists):
1. Close the game.
2. Right-click the .zip > Properties. If there is an "Unblock" box at the
   bottom, tick it and press OK. Then extract the .zip.
3. In Steam: right-click Assetto Corsa Rally > Manage > Browse local files.
   From there open acr\Binaries\Win64\ue4ss\Mods
4. Copy the whole PacenoteStudio folder in there.
   You must end up with:
   ...\ue4ss\Mods\PacenoteStudio\enabled.txt
5. If you have an older version of the Studio, delete its folder from Mods
   (ACRPacenoteStudio..., for example ACRPacenoteStudioV042) and, if present, its
   line in Mods\mods.txt. Your data is not there: you find it at the first start.
6. Start the game.

If the Studio stops appearing after you removed ACR Daily, or turned off its
real cars in the game: ACR Daily took away the UE4SS it had installed. Run the
setup again.

Your data is in %LOCALAPPDATA%\PacenoteStudio, the same for every version. Up to
0.43.0 each version had a folder of its own (ACRPacenoteStudioV041, V042...): those
are copied, not emptied. Once you have checked that everything is there you can
delete them.

Windows may ask whether to allow network access. It is only needed to open the
editor from a tablet or phone: if you only use the PC, refuse. If you allow it,
do so only on private networks you trust. Other devices get in only with the
address given by the phone button of the editor, which contains a code: give it
only to people you want to let in. To change it delete
%LOCALAPPDATA%\PacenoteStudio\lan_code.txt and restart the game.

New versions: at most once a day the editor asks GitHub for the list of
releases and, if there is a newer one, shows a line in the bar at the bottom
with the link to download it. It downloads nothing by itself. To turn the check
off: About (bottom right) > Check for new versions.


FIRST USE
---------
1. Enter a special stage. "PS 0.53" appears in a corner with the name of the active
   profile ("Stock" = original notes).
2. Press F11, then "OPEN EDITOR".
3. Create your own profile with "+ Profile": the original notes stay in "Stock".
4. Change a note, press "Apply Live", then "Save Profile".

Keys in game:
  F11       opens or closes the bar
  Alt+F6    adds a bookmark where you are
  Ctrl+F6   adds a bookmark and records your spoken comment;
            press it again to finish (it stops by itself after 20 seconds)
  Alt+F9    reloads the mod

With a button of your wheel (new in 0.5): in the editor press the gamepad button at
the top, then "Assign" and the button you want on your wheel, button box, shifter
or gamepad. The keyboard keeps working. Pick one you do not use in the game. If the
device is not seen, Windows treats it as a keyboard: set it to send Alt+F6 or
Ctrl+F6 in its own program.

The icon in the corner always shows the name of the profile. The dot is green with
the game voice, orange in Hybrid, pink in 100% Custom. An asterisk after the name
means that notes, voice or Early/Late are not as you saved them.

Bookmarks (the yellow stars): in the editor, "Bookmarks" at the top of the map.
There you comment them in writing or by voice, listen again and delete them.
They are saved by themselves, stage by stage.
Before driving, choose there the microphone for Ctrl+F6 and press "Test": the
Windows default may not be the right one.

Early / Normal / Late (at the top of the map) moves every call of the stage
earlier or later. The slider next to it is the speed you usually drive at.

Follow (new in 0.43): while you drive, the list of notes scrolls by itself and
highlights the one the co-driver is saying. When you stop, it stays on the note
of that point: click it to change it. The "Follow" button above the list turns
it off.

Auto Notes (new in 0.42): inside a stage press "Auto Notes" above the list of
notes. Pick a style, look at the preview on the map and press "Create notes":
they are a starting point to refine. Under "Customise" you decide what to say
and what not. Ctrl+Z undoes, "Stock" puts the originals back.
Try them calmly before pushing: "tightens", "opens" and "brake" may be missing
or wrong.

Voice mode (decides which calls you can use; the others show a lock):
  Game Voice    only the game co-driver: you delete, move, advance and add
                its calls
  Hybrid        game co-driver + your audio
  100% Custom   only your audio; the game co-driver is off, the start
                countdown included
In the notes, struck-through blocks with a muted speaker are not heard in the
chosen mode: they are not deleted.
The package contains no Voice Pack: you can make one from "Voice Packs".

The AI voice is optional and needs a service of your own (ElevenLabs, OpenAI or
a local server). Use only your own voice, synthetic ones, or that of someone who
agreed to it.


LANGUAGES
---------
The editor starts in English. The flag button at the top changes the language
(English and Italian are included); the choice is remembered.
The bar and messages inside the game are in English only.

Translating into your language:
1. Open the flag menu > "Open the languages folder". It is
   %LOCALAPPDATA%\PacenoteStudio\lang
2. Copy en.json into it from the mod folder
   (...\Mods\PacenoteStudio\web\lang\en.json) and rename the copy with
   your language code, for example fr.json or de.json. Use only letters,
   numbers, "-" and "_" in the name.
3. Open it with a text editor and translate the text on the RIGHT of each line.
   Do not change the keys on the left. Keep what is between braces, like {n},
   as it is. Only <b>, <br> and <code> work as formatting.
4. At the top, in "_meta", set "name" (the language name shown in the menu),
   "code" (two letters) and, if you like, "flag": a small SVG image written as
   text. Without a flag the code is shown.
5. Save as UTF-8, open the flag menu and choose your language. It shows how
   much of it is translated; what is missing stays in English. After editing
   the file again, close and reopen the editor.
Files in this folder survive mod updates. You can share your file with others:
they only have to put it in the same folder.


WHAT TO TEST
------------
[ ] If you had an older version: profiles, audio, Voice Packs, bookmarks and the
    editor language are there, and Windows > Apps shows only one Pacenote Studio
[ ] The "PS 0.53" icon shows the name of your profile in every voice mode
[ ] With the F11 bar open the buttons of the game menus can be clicked, and also
    after closing it
[ ] Bookmark and voice note from a button of the wheel, while driving
[ ] The map shows the road, in a Reverse or Cut stage too
[ ] A note you changed is read correctly and at the right moment while driving
[ ] "Follow": while driving, the highlighted note is the one you hear
[ ] With "Early" the calls arrive sooner, with "Late" later
[ ] "Auto Notes": make the notes of a stage and hear them while driving; which
    corners are wrong, missing or one too many?
[ ] Ctrl+F6 while driving: REC appears in a corner, and in the editor you find
    the bookmark with your voice
[ ] Comment and delete a bookmark; restart the game and the others are there
[ ] After restarting the stage the notes still work
[ ] Save a profile, restart the game and find it again
[ ] In each voice mode you hear only what the editor says
[ ] Record a phrase ("My Phrases") and hear it in Hybrid mode
[ ] Import some audio into a Voice Pack: in 100% Custom there are no pauses
    between one word and the next
[ ] Drag a pack token to another category; change pack, come back, and it is
    still there
[ ] "Level the whole pack" (in Voice Packs) evens out the volumes; "Originals"
    puts the previous audio back
[ ] Export and re-import a Voice Pack .zip
[ ] "Stay on top" keeps the Studio above the game in Borderless
[ ] The flag button changes the language of the editor


IF SOMETHING GOES WRONG
-----------------------
Open an issue at https://github.com/Cruz75/acr-pacenote-studio/issues with:
- what you were doing, which special stage and which voice mode;
- a screenshot;
- the file acr\Binaries\Win64\ue4ss\UE4SS.log, copied BEFORE restarting the
  game, because it is rewritten at every start.


UNINSTALLING
------------
Close the game first. Installed with the setup: Windows Settings > Apps > "ACR
Pacenote Studio" > Uninstall. UE4SS is removed only if the setup added it and no
other mod uses it. Installed with the .zip: delete the PacenoteStudio
folder from Mods.
Profiles, recordings, Voice Packs and your translations stay in
%LOCALAPPDATA%\PacenoteStudio : delete that too to remove everything.
