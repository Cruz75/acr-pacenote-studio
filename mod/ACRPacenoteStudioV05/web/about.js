// ACR Pacenote Studio v0.53 — "About" panel (status bar, every layout) and the check for new versions.
// The check only asks GitHub for the list of releases, at most once a day, and only shows a line: it downloads nothing.
// Off with the switch in the panel. If GitHub does not answer (no network, private repository, limits) nothing happens.
// Works on its own: no logic of the Studio, no messages to the game.

(() => {
  const VERSION = "0.53.0-beta"; // the version of this editor: change it with the others (see the handoff)
  const REPO = "https://github.com/Cruz75/acr-pacenote-studio";
  const API = "https://api.github.com/repos/Cruz75/acr-pacenote-studio/releases?per_page=10";
  const SUPPORT_URL = "https://ko-fi.com/cruz75"; // the Ko-fi page; empty = the link is not shown
  const LS_OFF = "acr_v04_update_off", LS_DAY = "acr_v04_update_day", LS_FOUND = "acr_v04_update_found", LS_HIDDEN = "acr_v04_update_hidden";

  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  // "v0.54.0-beta" -> [0, 54, 0, "beta"]; anything else -> null
  function parse(tag) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(tag || "").trim());
    return m ? [+m[1], +m[2], +m[3], m[4] || ""] : null;
  }
  // > 0 when a is newer than b. A version without "-beta" is newer than the same with it
  function compare(a, b) {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
    if (a[3] === b[3]) return 0;
    if (!a[3]) return 1;
    if (!b[3]) return -1;
    return a[3].localeCompare(b[3], "en", { numeric: true });
  }
  const isNewer = (tag) => { const t = parse(tag), me = parse(VERSION); return !!(t && me && compare(t, me) > 0); };
  const plain = (tag) => String(tag).replace(/^v/, "");

  // The newest release that is not a draft (pre-releases count: every version so far is a beta)
  function newest(list) {
    let best = null;
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || r.draft || typeof r.tag_name !== "string") continue;
      const v = parse(r.tag_name);
      if (!v) continue;
      if (!best || compare(v, best.v) > 0) best = { v, tag: r.tag_name, url: typeof r.html_url === "string" && r.html_url.startsWith(REPO + "/") ? r.html_url : REPO + "/releases" };
    }
    return best && { tag: best.tag, url: best.url };
  }

  document.addEventListener("DOMContentLoaded", () => {
    const $ = (id) => document.getElementById(id);
    const t = (k, v) => window.I18N.t(k, v);
    const note = $("updateNote"), hide = $("btnUpdateHide"), sw = $("chkUpdates"), state = $("updateState"), support = $("lnkSupport");
    if (!note || !sw) return;

    $("aboutVersion").textContent = VERSION;
    if (SUPPORT_URL) { support.href = SUPPORT_URL; support.hidden = false; }

    let found = null;
    try { found = JSON.parse(read(LS_FOUND) || "null"); } catch {}

    function show() {
      const on = !!(found && isNewer(found.tag) && read(LS_HIDDEN) !== found.tag && read(LS_OFF) !== "1");
      note.hidden = hide.hidden = !on;
      if (on) {
        note.textContent = t("about.updateNote", { v: plain(found.tag) });
        note.href = found.url;
      }
      if (read(LS_OFF) === "1") state.textContent = t("about.stateOff");
      else if (found && isNewer(found.tag)) state.textContent = t("about.stateNew", { v: plain(found.tag) });
      else if (read(LS_DAY)) state.textContent = t("about.stateLatest", { day: read(LS_DAY) });
      else state.textContent = "";
    }

    // Only the real editor, served by the mod on its port, asks GitHub: the fake servers of the tests do not (about.cjs turns it on)
    const real = location.port === "47841" || window.ACR_UPDATE_ANY_PORT === true;

    async function check(force) {
      if (!real || read(LS_OFF) === "1" || (!force && read(LS_DAY) === today())) return show();
      const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 8000);
      try {
        const r = await fetch(API, { headers: { Accept: "application/vnd.github+json" }, signal: stop.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
        if (!r.ok) return;
        found = newest(await r.json());
        write(LS_FOUND, found ? JSON.stringify(found) : null);
        write(LS_DAY, today());
      } catch {
        // no network or no answer: try again next time the editor opens
      } finally {
        clearTimeout(timer);
        show();
      }
    }

    sw.checked = read(LS_OFF) !== "1";
    sw.addEventListener("change", () => {
      write(LS_OFF, sw.checked ? null : "1");
      if (sw.checked) check(true); else show();
    });
    hide.addEventListener("click", () => { if (found) write(LS_HIDDEN, found.tag); show(); });

    show();
    setTimeout(() => check(false), 3000); // after the editor has loaded the stage
  });

  window.ACR_ABOUT = { VERSION, parse, compare, newest }; // for the tests
})();
