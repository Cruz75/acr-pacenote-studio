// ACR Pacenote Studio v0.52 — layouts of the editor, chosen by the user (Layout button).
// Only where things are shown: no logic of the Studio here. "classic" is the page as written in index.html (styles.css);
// the others add layouts.css and move some controls, the same elements, into the slots of the top bar, of the map and of
// the menus. Going back to classic puts each one where it was. The keyboard shortcuts only press existing buttons.
// Loaded in <head>, before the page is drawn; the rest starts when the page is ready.

(() => {
  const LS = "acr_v04_layout", LS_NOTES = "acr_v04_notes_closed", LS_STRIP = "acr_v04_strip_closed", LS_PANE = "acr_v04_pane", LS_MIRROR = "acr_v04_mirror";
  // cabina: desktop, everything in sight. guida: half a window, to read the notes while driving. regia: big or second screen.
  // tablet: touch. overlay: the map everywhere. classic: the 0.5. The first is the default
  const LAYOUTS = ["cabina", "guida", "regia", "tablet", "overlay", "classic"];
  const ICONS = { cabina: "◧", guida: "▯", regia: "▥", tablet: "▭", overlay: "▣", classic: "☰" };
  const OLD = { studio: "regia", tabs: "tablet" }; // names of the first 0.51
  const PANES = ["notes", "map", "blocks"];
  const root = document.documentElement;

  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  let layout = read(LS);
  if (OLD[layout]) write(LS, (layout = OLD[layout]));
  if (!LAYOUTS.includes(layout)) layout = LAYOUTS[0];

  function mark() {
    root.dataset.layout = layout;
    root.classList.toggle("ly", layout !== "classic"); // what the new layouts share
  }
  mark();
  root.classList.toggle("notes-closed", read(LS_NOTES) === "1"); // regia and overlay
  root.classList.toggle("strip-closed", read(LS_STRIP) === "1"); // overlay
  root.classList.toggle("mirror", read(LS_MIRROR) === "1"); // every new layout: left and right swapped
  root.dataset.pane = PANES.includes(read(LS_PANE)) ? read(LS_PANE) : "notes"; // guida (narrow) and tablet

  // What moves, and the slot it goes to (in this order)
  const MOVES = [
    [".layout-box", "layout"], ["#btnStopAudio", "stop"], [".lang-box", "lang"],
    [".voicebar-left", "voice"], ["#modeInfo", "mode"], ["#btnVoicePacks", "packs"], [".top-actions > [data-open-ai]", "ai"],
    [".voicebar-right", "audio"], ["#customVol", "vol"], ["#customVolVal", "vol"],
    ["#btnNewProfile", "newprofile"], ["#btnImport", "import"], ["#btnExport", "export"], ["#btnDelProfile", "delprofile"],
    ["#btnTopmost", "topmost"], ["#selOpacity", "opacity"], ["#selHudBadge", "hud"], ["#btnScaleToggle", "scale"],
    ["#btnButtons", "buttons"], ["#btnTablet", "tablet"],
    ["#btnAutoNotes", "auto"], ["#btnRestoreAll", "stock"], ["#btnClearAllNotes", "clear"],
    ["#btnFit", "rail"], ["#btnFollow", "rail"], ["#btnXray", "rail"], ["#btnBookmarks", "rail"], [".callout-sim", "timing"],
  ];

  // Labels that start with an emoji: in the new layouts the icon is drawn by layouts.css, the same set for all
  const TIDY = "#btnTopmost, #btnStopAudio, #btnVoicePacks, [data-open-ai], #btnBookmarks, #btnAutoNotes, #btnClearAllNotes, #btnFollowNotes, #btnRecNote, #btnPlayOne, #btnPlaySeq, #btnQuickAi, #btnAutoFly, #btnRestoreOne, #btnPlayFullRec, #btnClearFullRec, #btnBmAdd, #btnInsertGap, #btnAddHere, #btnAiGenPhrase, [data-vmode]";

  document.addEventListener("DOMContentLoaded", () => {
    const $ = (id) => document.getElementById(id);
    const tr = window.I18N.t;

    // A comment stays in the original place of every element that moves
    const moved = MOVES.map(([query, slot]) => {
      const el = document.querySelector(query), home = document.createComment(slot);
      el.before(home);
      return { el, home, slot: document.querySelector(`[data-slot="${slot}"]`) };
    });

    function place() {
      for (const m of moved) {
        if (layout === "classic") m.home.after(m.el);
        else m.slot.appendChild(m.el);
      }
      tidyAll();
    }

    // ==================== LABELS WITHOUT EMOJI ====================

    const orig = new Map(); // element -> [text as written by the page, text shown here]
    const strip = (s) => s.replace(/^[^\p{L}\p{N}]+/u, "").trim();
    function tidy(el) {
      if (el.children.length) return;
      const now = el.textContent;
      if (layout === "classic") {
        const o = orig.get(el);
        if (o && now === o[1]) el.textContent = o[0];
        orig.delete(el);
        return;
      }
      const clean = strip(now);
      if (clean === now) return;
      orig.set(el, [now, clean]);
      el.textContent = clean;
    }
    const tidied = [...document.querySelectorAll(TIDY)];
    function tidyAll() { tidied.forEach(tidy); }
    // app.js writes some of them again (Flight / Pause, the number of bookmarks)
    const watch = new MutationObserver((list) => { for (const m of list) { const el = m.target.nodeType === 1 ? m.target : m.target.parentElement; if (tidied.includes(el)) tidy(el); } });
    tidied.forEach((el) => watch.observe(el, { childList: true, characterData: true, subtree: true }));

    // ==================== MENUS AND PANELS THAT POP UP ====================

    // Next to the button that opens them, inside the window
    function anchor(pop, btn, side) {
      const put = () => {
        pop.style.maxHeight = "";
        const b = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, gap = 6;
        let x, y;
        if (side === "side") { // from a vertical bar: beside it
          x = b.left > innerWidth / 2 ? b.left - w - gap : b.right + gap;
          y = Math.min(b.top, innerHeight - h - 8);
        } else {
          x = b.left + b.width / 2 > innerWidth / 2 ? b.right - w : b.left;
          y = b.bottom + gap;
          if (y + h > innerHeight - 8 && b.top - gap - h > 8) y = b.top - gap - h; // from a bar at the bottom: above it
        }
        pop.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
        pop.style.top = Math.max(8, y) + "px";
        if (Math.max(8, y) + h > innerHeight - 8) pop.style.maxHeight = innerHeight - Math.max(8, y) - 8 + "px"; // low window: it scrolls
      };
      pop.addEventListener("toggle", (e) => {
        if (e.newState === "open") put();
        pop.classList.toggle("placed", e.newState === "open"); // hidden until it is in its place
      });
      addEventListener("resize", () => { if (pop.matches(":popover-open")) put(); });
    }
    anchor($("settingsPanel"), $("btnSettings"));
    anchor($("profileMenu"), $("btnProfileMenu"));
    anchor($("timingPanel"), $("btnTiming"), "side");
    anchor($("notesMenu"), $("btnNotesMore"));

    // ==================== WHAT THE ICONS OF THE RAIL SAY ====================

    // Number of bookmarks, from the label app.js writes ("★ Bookmarks (3)")
    const bmBtn = $("btnBookmarks");
    const count = () => { bmBtn.dataset.count = (bmBtn.textContent.match(/\((\d+)\)/) || [, "0"])[1]; };
    new MutationObserver(count).observe(bmBtn, { childList: true, characterData: true, subtree: true });
    count();
    // Calls earlier or later: a mark on the icon, so it is seen with the panel closed
    const timingBtn = $("btnTiming"), timings = [...document.querySelectorAll("[data-timing]")];
    const timing = () => { timingBtn.dataset.timing = (timings.find((b) => b.classList.contains("active")) || {}).dataset?.timing || "normal"; };
    timings.forEach((b) => new MutationObserver(timing).observe(b, { attributes: true, attributeFilter: ["class"] }));
    timing();
    // The call of the note, cut on one row in a low window: whole in its tooltip
    const call = $("calloutStrip");
    new MutationObserver(() => { call.title = root.classList.contains("ly") ? call.textContent : ""; }).observe(call, { childList: true, characterData: true, subtree: true });
    // Height of the bar under the map: the panels over the map stop above it
    const dock = document.querySelector(".map-bottom-dock");
    new ResizeObserver(() => root.style.setProperty("--dock-h", dock.offsetHeight + "px")).observe(dock);
    // A map hidden when the page opens (another tab) has never measured itself and shows nothing:
    // the first time it appears, frame the stage, as the button does
    const canvas = $("trackCanvas");
    let hiddenAtStart = null;
    const seen = new ResizeObserver(() => {
      const shown = canvas.offsetWidth > 10 && canvas.offsetHeight > 10;
      if (hiddenAtStart === null) hiddenAtStart = !shown;
      if (!shown) return;
      seen.disconnect();
      if (hiddenAtStart) $("btnFit").click();
    });
    seen.observe(canvas);

    const closePops = () => document.querySelectorAll(".ly-pop:popover-open").forEach((p) => p.hidePopover());
    // The windows opened from a panel would stay behind it; a menu closes once a command is chosen
    document.addEventListener("click", (e) => {
      if (e.target.closest("#btnVoicePacks, [data-open-ai], #btnButtons, #btnTablet, #btnImport, #btnExport") || e.target.closest(".ly-menu button")) closePops();
    });

    // ==================== COLUMN OF THE NOTES ====================

    const btnNotes = $("btnNotesColumn");
    function showNotesButton() {
      const closed = root.classList.contains("notes-closed");
      btnNotes.textContent = closed ? "»" : "«";
      btnNotes.title = tr(closed ? "layout.notesOpen" : "layout.notesClose");
      btnNotes.setAttribute("aria-expanded", String(!closed));
    }
    btnNotes.addEventListener("click", () => {
      const closed = root.classList.toggle("notes-closed");
      write(LS_NOTES, closed ? "1" : "0");
      showNotesButton();
      if (!closed) showCurrentNote();
    });

    // A list that was hidden, or has another height, has lost its place
    function showCurrentNote() {
      const row = document.querySelector("#notesList .live-now") || document.querySelector("#notesList .selected");
      if (row) row.scrollIntoView({ block: "center" });
    }

    // ==================== EDITOR AT THE BOTTOM (overlay) ====================

    const btnStrip = $("btnStrip");
    function showStripButton() {
      const closed = root.classList.contains("strip-closed");
      btnStrip.textContent = closed ? "▴" : "▾";
      btnStrip.title = tr(closed ? "layout.stripOpen" : "layout.stripClose");
      btnStrip.setAttribute("aria-expanded", String(!closed));
    }
    btnStrip.addEventListener("click", () => {
      write(LS_STRIP, root.classList.toggle("strip-closed") ? "1" : "0");
      showStripButton();
    });

    // ==================== ONE PANEL AT A TIME (guida when narrow, tablet) ====================

    const tabs = [...document.querySelectorAll("[data-pane-tab]")];
    const showTabs = () => tabs.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.paneTab === root.dataset.pane)));
    function setPane(p) {
      root.dataset.pane = p;
      write(LS_PANE, p);
      showTabs();
      if (p === "notes") showCurrentNote();
    }
    tabs.forEach((b) => b.addEventListener("click", () => setPane(b.dataset.paneTab)));
    // The automatic notes open over the map: with the map in another tab, go there
    $("btnAutoNotes").addEventListener("click", () => {
      if (!document.querySelector(".map-pane").checkVisibility()) setPane("map");
    });

    // ==================== CHOICE OF THE LAYOUT ====================

    const btn = $("btnLayout"), menu = $("layoutMenu");
    function fillMenu() {
      menu.textContent = "";
      for (const id of LAYOUTS) {
        const b = document.createElement("button");
        b.className = "lang-item layout-item" + (id === layout ? " active" : "");
        b.dataset.layoutId = id;
        const icon = document.createElement("span"), text = document.createElement("span"), name = document.createElement("b"), info = document.createElement("small");
        icon.className = "layout-icon";
        icon.textContent = ICONS[id];
        name.textContent = tr("layout." + id);
        info.textContent = tr(`layout.${id}Info`);
        text.append(name, info);
        b.append(icon, text);
        b.addEventListener("click", () => { menu.classList.add("hidden"); setLayout(id); });
        menu.appendChild(b);
      }
      // Mirror: for the window kept half out of the screen on the left, and for whoever wants the panels on the other side
      const on = root.classList.contains("mirror"), m = document.createElement("button");
      m.className = "lang-item layout-item layout-mirror" + (on ? " active" : "");
      m.dataset.mirror = "";
      m.setAttribute("aria-pressed", String(on));
      m.disabled = layout === "classic";
      const text = document.createElement("span"), name = document.createElement("b"), info = document.createElement("small");
      name.textContent = tr("layout.mirror");
      info.textContent = tr(layout === "classic" ? "layout.mirrorClassic" : "layout.mirrorInfo");
      text.append(name, info);
      m.append(text);
      m.addEventListener("click", () => {
        write(LS_MIRROR, root.classList.toggle("mirror") ? "1" : "0");
        fillMenu();
      });
      menu.appendChild(m);
    }
    btn.addEventListener("click", () => {
      if (menu.classList.contains("hidden")) fillMenu();
      menu.classList.toggle("hidden");
    });
    document.addEventListener("click", (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) menu.classList.add("hidden"); });

    function setLayout(id) {
      if (id === layout || !LAYOUTS.includes(id)) return;
      layout = id;
      write(LS, id);
      closePops();
      mark();
      place();
      showCurrentNote();
    }

    // ==================== KEYBOARD SHORTCUTS ====================

    // Each one presses a button of the page, so it does exactly what the click does
    const press = (id) => { const b = $(id); if (b && !b.disabled) b.click(); };
    const typing = (t) => t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName);
    const busy = () => !!document.querySelector(".modal-backdrop:not(.hidden)");
    let spaceDown = false;
    addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.altKey || busy()) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && !e.shiftKey && k === "s") { e.preventDefault(); press("btnSave"); return; }
      if (e.ctrlKey && k === "enter") { e.preventDefault(); press("btnApply"); return; }
      if (e.ctrlKey || e.metaKey || typing(e.target)) return;
      if (k === " ") { e.preventDefault(); spaceDown = true; if (!e.repeat) press("btnPlayOne"); }
      else if (k === "n" && !e.repeat) { e.preventDefault(); press("btnAddHere"); }
      else if (k === "delete" && !e.repeat) { e.preventDefault(); press("btnDelNote"); }
    });
    // A focused button would also take the space as a click
    addEventListener("keyup", (e) => { if (e.key === " " && spaceDown) { spaceDown = false; e.preventDefault(); } });

    showNotesButton();
    showStripButton();
    showTabs();
    place();
  });
})();
