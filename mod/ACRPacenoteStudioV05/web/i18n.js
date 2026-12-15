// ACR Pacenote Studio v0.52 — languages of the editor.
// English (lang/en.json) is the base: whatever another language lacks stays in English.
// A language is a JSON file: shipped ones in web/lang/, the user's own in %LOCALAPPDATA%\PacenoteStudio\lang\.
// Loaded before every other script, so their labels are already translated.
// Translation files come from strangers: their text is never run as HTML.

window.I18N = (() => {
  const LS = "acr_v04_lang", BASE = "en";
  // Category names saved in pack.json: they stay as they are, only what is shown is translated
  const CATS = {
    "Curve": "cat.curve", "Distanze": "cat.dist", "Modificatori": "cat.mod", "Tagli & Linea": "cat.line",
    "Pericoli & Fondo": "cat.hazard", "Legami & Pause": "cat.link", "Personalizzati": "cat.custom",
  };

  // Synchronous on purpose: tokens.js and autonotes.js build their labels while loading. The server is local
  function read(url) {
    if (typeof XMLHttpRequest === "undefined") return null;
    try {
      const x = new XMLHttpRequest();
      x.open("GET", url, false);
      x.send();
      if (x.status !== 200) return null;
      const d = JSON.parse(x.responseText.replace(/^﻿/, ""));
      return d && typeof d === "object" && !Array.isArray(d) ? d : null;
    } catch { return null; }
  }

  // The user's file wins over the shipped one of the same language
  function load(id, listed) {
    const files = [];
    if (!listed || listed.shipped.includes(id)) files.push(read(`lang/${id}.json`));
    if (!listed || listed.user.includes(id)) files.push(read(`/api/lang/file?id=${encodeURIComponent(id)}`));
    const meta = {}, text = new Map();
    for (const f of files) {
      if (!f) continue;
      if (f._meta && typeof f._meta === "object") Object.assign(meta, f._meta);
      for (const [k, v] of Object.entries(f)) if (k !== "_meta" && typeof v === "string" && v) text.set(k, v);
    }
    return { meta, text };
  }

  function list() {
    const d = read("/api/lang") || {};
    const ids = (a) => (Array.isArray(a) ? a.filter((s) => typeof s === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(s)) : []);
    const shipped = ids(d.shipped), user = ids(d.user);
    if (!shipped.includes(BASE)) shipped.unshift(BASE);
    return { shipped, user };
  }

  const preload = window.I18N_PRELOAD; // tests run without a browser
  let lang = BASE;
  try { lang = localStorage.getItem(LS) || BASE; } catch {}
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(lang)) lang = BASE;

  const listed = preload ? null : list();
  const base = preload ? { meta: {}, text: new Map(Object.entries(preload.base || {})) } : load(BASE, listed);
  if (!preload && lang !== BASE && !listed.shipped.includes(lang) && !listed.user.includes(lang)) lang = BASE;
  const cur = preload ? { meta: {}, text: new Map(Object.entries(preload.lang || {})) } : lang === BASE ? base : load(lang, listed);

  const has = (key) => cur.text.has(key) || base.text.has(key);
  const raw = (key) => cur.text.get(key) ?? base.text.get(key);

  // "{name}" is replaced by vars.name; "key.one" is used when vars.n is 1
  function pick(key, vars) {
    const k = vars && vars.n === 1 && has(key + ".one") ? key + ".one" : key;
    return raw(k) ?? key;
  }
  const fill = (s, vars, esc) => s.replace(/\{(\w+)\}/g, (m, name) => (vars && Object.prototype.hasOwnProperty.call(vars, name) ? esc(vars[name]) : m));
  const t = (key, vars) => fill(pick(key, vars), vars, String);

  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
  // For innerHTML: everything is escaped, then only these few tags come back
  const h = (key, vars) => fill(escape(pick(key, vars)).replace(/&lt;(\/?(?:b|code)|br)&gt;/g, "<$1>"), vars, escape);

  const catName = (id) => (CATS[id] && has(CATS[id]) ? t(CATS[id]) : id);
  // What the user types or reads -> the name saved in the pack
  function catId(name) {
    const clean = String(name || "").trim().toLowerCase();
    const hit = Object.keys(CATS).find((id) => id.toLowerCase() === clean || catName(id).toLowerCase() === clean);
    return hit || String(name || "").trim();
  }

  // Static texts of index.html
  function apply(root) {
    const each = (attr, fn) => root.querySelectorAll(`[${attr}]`).forEach((el) => { const k = el.getAttribute(attr); if (has(k)) fn(el, k); });
    each("data-i18n", (el, k) => { el.textContent = t(k); });
    each("data-i18n-html", (el, k) => { el.innerHTML = h(k); });
    each("data-i18n-title", (el, k) => { el.title = t(k); });
    each("data-i18n-ph", (el, k) => { el.placeholder = t(k); });
    each("data-i18n-value", (el, k) => { el.value = k.startsWith("cat.") ? catName(Object.keys(CATS).find((id) => CATS[id] === k)) : t(k); });
  }

  // ==================== THE FLAG MENU ====================

  // Flags are SVG text inside the language file, shown as an image: no script can run from there.
  // (Windows does not draw flag emojis, only two letters)
  function flag(meta, id) {
    if (typeof meta.flag === "string" && meta.flag.trim().startsWith("<svg")) {
      const img = document.createElement("img");
      img.className = "lang-flag";
      img.alt = "";
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(meta.flag);
      return img;
    }
    const s = document.createElement("span");
    s.className = "lang-code";
    s.textContent = String(meta.code || id).slice(0, 5).toUpperCase();
    return s;
  }

  const percent = (dict) => {
    let done = 0;
    for (const k of base.text.keys()) if (dict.text.has(k)) done++;
    return base.text.size ? Math.floor((100 * done) / base.text.size) : 0;
  };

  let beforeChange = () => true; // app.js: asks before the window reloads

  function choose(id) {
    if (id === lang || !beforeChange()) return;
    try { localStorage.setItem(LS, id); } catch {}
    location.reload();
  }

  function fillMenu(menu) {
    const now = list();
    menu.textContent = "";
    const ids = [...new Set([...now.shipped, ...now.user])];
    const items = ids.map((id) => {
      const dict = load(id, now);
      return { id, dict, name: String(dict.meta.name || id).slice(0, 40) };
    }).sort((a, b) => a.name.localeCompare(b.name));
    for (const it of items) {
      const b = document.createElement("button");
      b.className = "lang-item" + (it.id === lang ? " active" : "");
      b.dataset.lang = it.id;
      const name = document.createElement("span");
      name.textContent = it.name;
      const pct = document.createElement("span");
      pct.className = "lang-pct";
      pct.textContent = it.id === BASE ? "" : percent(it.dict) + "%";
      b.append(flag(it.dict.meta, it.id), name, pct);
      b.addEventListener("click", () => choose(it.id));
      menu.appendChild(b);
    }
    const folder = document.createElement("button");
    folder.className = "lang-item lang-folder";
    folder.textContent = "📁 " + t("lang.folder");
    folder.title = t("lang.folderTitle");
    folder.addEventListener("click", () => fetch("/api/open_folder?target=lang", { method: "POST" }).catch(() => {}));
    menu.appendChild(folder);
  }

  function initMenu() {
    const btn = document.getElementById("btnLang"), menu = document.getElementById("langMenu");
    if (!btn || !menu) return;
    btn.textContent = "";
    btn.appendChild(flag(cur.meta, lang));
    btn.title = t("lang.title");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (menu.classList.contains("hidden")) fillMenu(menu); // read again: a file may have just been added
      menu.classList.toggle("hidden");
    });
    document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.classList.add("hidden"); });
  }

  if (typeof document !== "undefined" && !preload) {
    document.documentElement.lang = lang;
    apply(document);
    initMenu();
  }

  return { lang, t, h, has, english: (key) => base.text.get(key), catName, catId, apply, onBeforeChange: (fn) => { beforeChange = fn; } };
})();
