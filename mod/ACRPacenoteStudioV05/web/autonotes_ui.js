// ACR Pacenote Studio v0.53 — "⚡ Note automatiche" panel: style, rules, live preview on the map, voice of the pack.
// The notes are made by autonotes.js. Nothing changes in the stage until "Crea note" is pressed.

window.initAutoNotesUI = function initAutoNotesUI(ctx) {
  const { state, map, setStatus, sendCmd, pushUndo, scheduleLiveSync, renderAll, editActivePack, escapeHtml } = ctx;
  const A = window.AUTO_NOTES, T = window.PACENOTE_TOKENS;
  const tr = window.I18N.t, th = window.I18N.h;
  const LS_LAST = "acr_v04_auto_last", LS_MINE = "acr_v04_auto_styles";
  // 2 = 0.52, links and straights became rules: what was saved before keeps its style, with the style's new settings
  const LAST_VERSION = 2;
  const GEO_TRIES = 3, GEO_WAIT_MS = 2500;

  const roads = new Map();   // table name -> { road, dense }
  let open = false, tries = 0, timer = null, waiting = "";
  let styleId = "balanced", opts = A.make(A.STYLES[0].opts), mine = [];
  let range = null;          // null = whole stage, else { from, to }
  let preview = [], sel = -1;

  // ==================== SAVED STYLES ====================

  // Only known values: a style can come from a file, or from an older version
  function cleanOpts(o) {
    const out = A.make({}), src = o && typeof o === "object" ? o : {};
    const num = (k, lo, hi) => { if (Number.isFinite(src[k])) out[k] = Math.max(lo, Math.min(hi, Math.round(src[k]))); };
    if (["shape", "speed", "classes"].includes(src.grade)) out.grade = src.grade;
    num("talk", 0, 100); num("maxWords", 1, 10); num("distFrom", 0, 300);
    out.split = src.split === true;
    for (const part of ["rules", "hazards"]) for (const k of Object.keys(out[part])) {
      const v = src[part] && src[part][k];
      if (["never", "auto", "always"].includes(v)) out[part][k] = v;
    }
    return out;
  }

  function load() {
    try {
      const m = JSON.parse(localStorage.getItem(LS_MINE) || "[]");
      if (Array.isArray(m)) mine = m.filter((s) => s && typeof s.name === "string").map((s) => ({ id: "mine:" + s.name, name: s.name, opts: cleanOpts(s.opts) }));
      const l = JSON.parse(localStorage.getItem(LS_LAST) || "null");
      if (l) { styleId = String(l.styleId || "balanced"); opts = cleanOpts(l.v === LAST_VERSION ? l.opts : (styleOf(styleId) || A.STYLES[0]).opts); }
    } catch {}
    if (!styleOf(styleId)) styleId = "balanced";
  }

  function save() {
    try {
      localStorage.setItem(LS_MINE, JSON.stringify(mine.map((s) => ({ name: s.name, opts: s.opts }))));
      localStorage.setItem(LS_LAST, JSON.stringify({ styleId, opts, v: LAST_VERSION }));
    } catch {}
  }

  const styleOf = (id) => A.STYLES.find((s) => s.id === id) || mine.find((s) => s.id === id);
  const isChanged = () => { const s = styleOf(styleId); return !s || JSON.stringify(cleanOpts(s.opts)) !== JSON.stringify(opts); };

  // ==================== PANEL ====================

  const el = document.createElement("div");
  el.id = "autoPanel";
  el.className = "map-overlay auto-panel hidden";
  el.innerHTML = `
    <div class="bm-head">
      <span class="panel-title">${th("auto.title")}</span>
      <button class="btn btn-xs btn-ghost" data-a="close" title="${th("auto.closeTitle")}">✕</button>
    </div>
    <div class="auto-scroll">
      <div class="auto-road muted" data-a="road"></div>
      <div class="rec-row">
        <span class="vlabel">${th("auto.style")}</span>
        <select class="select-input" data-a="style" style="flex:1;min-width:0"></select>
        <button class="btn btn-xs btn-purple" data-a="saveStyle" title="${th("auto.saveTitle")}">${th("auto.save")}</button>
        <button class="btn btn-xs btn-ghost" data-a="delStyle" title="${th("auto.delTitle")}">🗑</button>
        <button class="btn btn-xs btn-ghost" data-a="expStyle" title="${th("auto.expTitle")}">📤</button>
        <button class="btn btn-xs btn-ghost" data-a="impStyle" title="${th("auto.impTitle")}">📥</button>
        <input type="file" accept=".json" class="hidden" data-a="impFile" />
      </div>
      <div class="auto-about" data-a="about"></div>
      <div class="rec-row" title="${th("auto.talkTitle")}">
        <span class="vlabel">${th("auto.talk")}</span>
        <span class="muted">${th("auto.little")}</span><input type="range" min="0" max="100" step="5" data-a="talk" style="flex:1" /><span class="muted">${th("auto.lots")}</span>
      </div>
      <details data-a="custom">
        <summary>${th("auto.custom")}</summary>
        <div class="auto-rules" data-a="rules"></div>
      </details>
      <div class="rec-row">
        <span class="vlabel">${th("auto.section")}</span>
        <label class="chk-inline"><input type="checkbox" data-a="whole" checked /> ${th("auto.whole")}</label>
        <span class="auto-range hidden" data-a="rangeBox">
          ${th("auto.from")} <input type="number" class="num-input" data-a="from" /> <button class="btn btn-xs btn-cyan" data-a="fromHere" title="${th("auto.hereTitle")}">${th("common.here")}</button>
          ${th("auto.to")} <input type="number" class="num-input" data-a="to" /> <button class="btn btn-xs btn-cyan" data-a="toHere" title="${th("auto.hereTitle")}">${th("common.here")}</button>
        </span>
      </div>
      <div class="auto-voice hidden" data-a="voice"></div>
      <div class="auto-stats" data-a="stats"></div>
      <div class="auto-list" data-a="list"></div>
    </div>
    <div class="auto-foot">
      <span class="muted">${th("auto.foot")}</span>
      <button class="btn btn-sm btn-success" data-a="create">${th("auto.create")}</button>
    </div>`;
  document.querySelector(".map-pane").appendChild(el);
  const $a = (k) => el.querySelector(`[data-a="${k}"]`);
  const btn = document.getElementById("btnAutoNotes");

  const SEG = [["never", tr("auto.never")], ["auto", tr("auto.ifCounts")], ["always", tr("auto.always")]];
  const segRow = (part, id, label, hint) => `<div class="auto-rule" title="${escapeHtml(hint)}"><span>${escapeHtml(label)}</span><div class="seg-group">${SEG.map(([v, t]) => `<button class="seg-btn${opts[part][id] === v ? " active" : ""}" data-part="${part}" data-id="${id}" data-v="${v}">${escapeHtml(t)}</button>`).join("")}</div></div>`;
  const pick = (id, label, hint, items) => `<div class="auto-rule" title="${escapeHtml(hint)}"><span>${escapeHtml(label)}</span><select class="select-xs" data-opt="${id}">${items.map(([v, t]) => `<option value="${v}"${String(opts[id]) === String(v) ? " selected" : ""}>${escapeHtml(String(t))}</option>`).join("")}</select></div>`;

  function renderControls() {
    const s = styleOf(styleId), changed = isChanged();
    const item = (x) => `<option value="${escapeHtml(x.id)}"${x.id === styleId ? " selected" : ""}>${escapeHtml(x.name)}${x.id === styleId && changed ? ` (${th("auto.modified")})` : ""}</option>`;
    $a("style").innerHTML = A.STYLES.map(item).join("") + (mine.length ? `<optgroup label="${th("auto.myStyles")}">${mine.map(item).join("")}</optgroup>` : "");
    $a("about").textContent = (s && s.about) || tr("auto.ownStyle");
    $a("delStyle").disabled = !styleId.startsWith("mine:");
    $a("talk").value = opts.talk;
    $a("rules").innerHTML =
      pick("grade", tr("auto.grade"), tr("auto.gradeTitle"), [["shape", tr("auto.shape")], ["speed", tr("auto.speed")], ["classes", tr("auto.classes")]])
      + pick("maxWords", tr("auto.maxWords"), tr("auto.maxWordsTitle"), [2, 3, 4, 5, 6, 8, 10].map((n) => [n, n]))
      + pick("distFrom", tr("cat.dist"), tr("auto.distTitle", { m: A.CFG.linkMaxM }), [[0, tr("auto.distNever")], [A.CFG.linkMaxM, tr("auto.distAlways", { m: A.CFG.linkMaxM })], ...[100, 150, 200].map((m) => [m, tr("auto.distFrom", { m })])])
      + pick("split", tr("auto.split"), tr("auto.splitTitle"), [["false", tr("auto.splitNo")], ["true", tr("auto.splitYes")]])
      + `<div class="auto-sub">${th("auto.fromRoad")}</div>` + A.RULES.map((r) => segRow("rules", r.id, r.label, tr("auto.ifCountsTitle", { when: r.auto }))).join("")
      + `<div class="auto-sub">${th("auto.fromGame")} <button class="btn btn-xs btn-ghost" data-a="noHaz" title="${th("auto.noHazTitle")}">${th("auto.noHaz")}</button></div>`
      + Object.entries(A.HAZARDS).map(([id, h]) => segRow("hazards", id, h.label, tr("auto.hazTitle"))).join("");
  }

  // ==================== ROAD ====================

  function current() { return roads.get(state.tableName); }

  function askGeo() {
    clearTimeout(timer);
    if (!open || !state.tableName || (current() && current().dense)) return;
    if (tries >= GEO_TRIES || !state.connected) { coarse(); return; }
    tries++; waiting = state.tableName;
    sendCmd({ op: "request_geo" });
    timer = setTimeout(askGeo, GEO_WAIT_MS);
    refresh();
  }

  // Without the dense samples: the points drawn on the map. Good for sides and grades, weak on "chiude"
  function coarse() {
    waiting = "";
    if (state.tableName && !current() && state.spline.length > 20) {
      const road = A.analyze(state.spline);
      if (road) roads.set(state.tableName, { road, dense: false });
    }
    refresh();
  }

  function onStage(geo, changed) {
    if (changed) { tries = 0; range = null; sel = -1; $a("whole").checked = true; $a("rangeBox").classList.add("hidden"); }
    if (geo && geo.stage === state.tableName) {
      clearTimeout(timer);
      const road = !geo.error && Array.isArray(geo.x) && A.analyze(A.pointsFromGeo(geo), geo.line_m);
      if (road) { roads.set(state.tableName, { road, dense: true }); waiting = ""; } else { tries = GEO_TRIES; coarse(); }
    }
    if (!open) return;
    if (changed && !state.tableName) { close(); return; }
    if (changed) askGeo(); else refresh();
  }

  // ==================== VOICE OF THE PACK ====================
  // In 100% Custom the game is silent: every word must be an audio of the pack. The pairs are kept in its pack.json (auto_map)

  const n = "(_?\\d+)?$", x = "_?x*";
  // File names are recognised in Italian and in English
  const GUESS = {
    LeftHP: `^(tornante_?(s|sx|sinistra)|hairpin_?(l|left)|left_?hairpin)${n}`, RightHP: `^(tornante_?(d|dx|destra)|hairpin_?(r|right)|right_?hairpin)${n}`,
    Long: `^(lunga|long)${n}`, VeryLong: `^(lunga_?lunga|molto_?lunga|very_?long|long_?long)${n}`, Opens: `^((che_?)?apre|opens?)${n}`, Tightens: `^((che_?)?chiude|chiude_?chiude|tightens?)${n}`,
    OverCrest: `^(su_?dosso|over_?crest)${n}`, Crest: `^((in_?)?dosso|crest)${n}`, Into: `^(in|into)${x}${n}`, And: `^(e|and|per)${x}${n}`,
    Caution: `^(attenzione|occhio|occ|caution)${n}`, DontCut: `^(non_?taglia(re|rla)?|(don_?t|do_?not|no)_?cut)${n}`, Cut: `^(taglia(_?la|_?ok)?|cut)${n}`, Brake: `^(frena|stacca|brake)${n}`,
    KeepLeft: `^((stai|tieni)_?a?_?(sx|sinistra)|(keep|stay)_?left)${n}`, KeepRight: `^((stai|tieni)_?a?_?(dx|destra)|(keep|stay)_?right)${n}`, KeepMiddle: `^((al_?)?centro|(keep_?)?(middle|cent(re|er)))${n}`,
    Jump: `^((al_?|su_?)?salto|jump)${n}`, OverBridge: `^((su_?)?ponte|(over_?)?bridge)${n}`, Narrows: `^(stretta|stringe|narrows?)${n}`, Slippery: `^(sporca|scivolosa?|fango|slippery|mud)${n}`,
    KinksStartingLeft: `^(misti|pieghe|kinks?)${n}`, KinksStartingRight: `^(misti|pieghe|kinks?)${n}`, GoStraight: `^((vai_?)?dritto|(go_?)?straight)${n}`,
    StopAtMarshals: `^stop${n}`, Finish: `^(arrivo|fine|finish)${n}`,
  };
  for (let g = 1; g <= 6; g++) { GUESS["Left" + g] = `^(s|sx|sin|sinistra|left)_?${g}${x}$`; GUESS["Right" + g] = `^(d|dx|des|destra|right)_?${g}${x}$`; }
  for (const t of T.ALL_TOKENS) if (t.m) GUESS[t.id] = `^${t.m}(_\\d+)?$`;
  // A word the pack does not have can be said with a close one
  const CLOSE = {
    VeryLong: "Long", Tighten1: "Tightens", Tighten2: "Tightens", Tighten3: "Tightens", Tighten4: "Tightens", Tighten5: "Tightens", TightensLate: "Tightens",
    OverCrest: "Crest", Crest: "OverCrest", OverJump: "Jump", OverJumpSmall: "Jump", OverBigJump: "Jump", JumpSmall: "Jump", JumpBig: "Jump", JumpMaybe: "Jump",
    NarrowsOutside: "Narrows", LeftAcuteHP: "LeftHP", RightAcuteHP: "RightHP", LeftSquare: "Left1", RightSquare: "Right1", Sudden: "Caution",
  };
  const guesses = new Map(); // pack -> { token: audio }
  const needsMap = () => state.voiceMode === "custom" && !!state.voicePack;

  function guessAll() {
    const key = state.voicePack + "|" + state.activePackTokens.size;
    if (!guesses.has(key)) {
      const ids = [...state.activePackTokens].sort((a, b) => a.length - b.length || a.localeCompare(b)), out = {};
      for (const [t, re] of Object.entries(GUESS)) { const hit = ids.find((id) => new RegExp(re, "i").test(id)); if (hit) out[t] = hit; }
      guesses.set(key, out);
    }
    return guesses.get(key);
  }

  function voiceOf(t) {
    if (T.isCustom(t) || state.activePackTokens.has(t)) return t;
    const saved = (state.activePackManifest && state.activePackManifest.auto_map) || {}, g = guessAll();
    for (const k of [t, CLOSE[t]]) {
      if (!k) continue;
      if (state.activePackTokens.has(saved[k])) return "Custom:" + saved[k];
      if (saved[k] === "") return t; // left without audio on purpose
      if (state.activePackTokens.has(k)) return k;
      if (g[k]) return "Custom:" + g[k];
    }
    return t;
  }

  function renderVoice(words) {
    const box = $a("voice"), style = styleOf(styleId), need = opts.grade === "classes";
    if (need) {
      const have = (t) => state.activePackTokens.has(t.slice(7)) || state.customClips.some((c) => c.id === t.slice(7));
      const miss = A.CLASS_TOKENS.filter((t) => !have(t)).map((t) => t.slice(7));
      box.innerHTML = (state.voiceMode === "native" ? th("auto.nativeWarn") + " " : "")
        + (miss.length ? th("auto.recordThese", { names: miss.join(", ") }) : th("auto.cornersOk"));
      box.classList.toggle("hidden", state.voiceMode !== "native" && !miss.length);
      if (!needsMap()) return;
    } else if (state.voiceMode === "custom" && !state.voicePack) {
      box.innerHTML = th("auto.needPack"); box.classList.remove("hidden"); return;
    } else if (!needsMap()) { box.classList.add("hidden"); box.innerHTML = ""; return; }

    const list = [...new Set(words)].filter((t) => !T.isCustom(t) && !state.activePackTokens.has(t));
    const mute = list.filter((t) => !T.isCustom(voiceOf(t)) && !state.activePackTokens.has(voiceOf(t)));
    const wasOpen = !!box.querySelector("details[open]");
    const ids = [...state.activePackTokens].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const row = (t) => { const v = voiceOf(t), cur = T.isCustom(v) ? v.slice(7) : ""; return `<div class="auto-rule"><span class="${cur ? "" : "tok-mute"}">${escapeHtml(T.getLabel(t, false))}</span><select class="select-xs" data-map="${t}"><option value="">${th("auto.noAudio")}</option>${ids.map((id) => `<option${id === cur ? " selected" : ""}>${escapeHtml(id)}</option>`).join("")}</select></div>`; };
    box.innerHTML = `${need ? box.innerHTML + "<br>" : ""}<details${wasOpen ? " open" : ""}><summary>${th("auto.voiceOf", { pack: state.voicePack, done: list.length - mute.length, total: list.length })}${mute.length ? ` · <b>${th("auto.mute", { n: mute.length })}</b>` : ""}</summary>${list.sort((a, b) => mute.includes(b) - mute.includes(a)).map(row).join("")}</details>`;
    box.classList.toggle("hidden", !list.length && !need);
  }

  // ==================== PREVIEW ====================

  function compute() {
    const r = current();
    if (!r) return [];
    return A.compose(r.road, state.stockNotes, opts, T, range);
  }

  function refresh() {
    if (!open) return;
    const r = current();
    $a("road").innerHTML = !state.tableName ? th("auto.enter")
      : waiting && !(r && r.dense) ? th("auto.reading")
      : !r ? th("auto.noRoad")
      : r.dense ? th("auto.dense", { m: Math.round(r.road.sampleM) })
      : `${th("auto.coarse", { m: Math.round(r.road.sampleM) })} <button class="btn btn-xs btn-ghost" data-a="retry">${th("common.retry")}</button>`;
    const raw = compute();
    preview = raw.map((note) => (needsMap() ? { ...note, tokens: note.tokens.map(voiceOf) } : note));
    if (sel >= preview.length) sel = -1;
    map.preview = preview; map.previewSel = sel;

    renderVoice(raw.flatMap((note) => note.tokens));
    const span = (list) => { const s = range ? [range.from, range.to] : state.stockNotes.length ? [state.stockNotes[0].at, state.stockNotes[state.stockNotes.length - 1].at] : r ? [r.road.q[0].m, r.road.q[r.road.n].m] : [0, 1]; const inside = range ? list.filter((q) => q.at >= range.from && q.at <= range.to) : list; return { n: inside.length, w: (A.countWords(inside) / Math.max(0.1, (s[1] - s[0]) / 1000)).toFixed(0) }; };
    const me = span(raw), them = span(state.stockNotes);
    $a("stats").innerHTML = r ? `<b>${th("auto.stats", { n: me.n, w: me.w })}</b>${them.n ? ` <span class="muted">${th("auto.statsGame", { n: them.n, w: them.w })}</span>` : ""}` : "";
    const list = $a("list"), top = list.scrollTop;
    list.innerHTML = preview.map((q, i) => `<div class="auto-note${i === sel ? " selected" : ""}" data-i="${i}"><span class="note-m">${q.at}m</span><div><div class="note-txt">${escapeHtml(T.formatTokens(q.tokens, state.invertedScale))}</div><div class="muted">${escapeHtml(q.why)}</div></div></div>`).join("");
    list.scrollTop = top;
    $a("create").disabled = !preview.length;
  }

  // Not requestAnimationFrame: it stops while the window is covered by the game
  let pending = 0;
  const refreshSoon = () => { clearTimeout(pending); pending = setTimeout(() => { pending = 0; refresh(); }, 0); };

  function setOpts(change) { change(); save(); renderControls(); refreshSoon(); }

  function show() {
    if (!state.tableName) { setStatus(tr("auto.enterStatus")); return; }
    open = true; tries = 0; sel = -1;
    const bm = document.getElementById("bmPanel");
    if (bm && !bm.classList.contains("hidden")) document.getElementById("btnBmClose").click();
    el.classList.remove("hidden"); btn.classList.add("active-toggle");
    renderControls(); refresh(); askGeo();
  }

  function close() {
    open = false; waiting = ""; clearTimeout(timer);
    map.preview = null;
    el.classList.add("hidden"); btn.classList.remove("active-toggle");
  }

  function create() {
    if (pending) { clearTimeout(pending); pending = 0; refresh(); } // never a preview older than the choices
    if (!preview.length) return;
    const kept = range ? state.notes.filter((q) => (q.at || 0) < range.from || (q.at || 0) > range.to) : [];
    if (state.unsaved && state.notes.length && !confirm(tr(range ? "auto.confirmRange" : "auto.confirm", { n: preview.length }))) return;
    pushUndo();
    const made = preview.map(({ at, len, tokens, link, desc }) => ({ at, len, tokens: [...tokens], link, desc }));
    state.notes = [...kept, ...made].sort((a, b) => a.at - b.at);
    state.selectedIdx = state.notes.indexOf(made[0]);
    const s = styleOf(styleId);
    close();
    scheduleLiveSync(true);
    renderAll();
    setStatus(tr("auto.created", { n: made.length, style: s ? s.name : tr("auto.yourStyle") }));
  }

  // ==================== EVENTS ====================

  const here = () => { const l = state.live; const m = l && (l.recce_active ? l.recce_m : l.car_m); return typeof m === "number" ? Math.round(m) : null; };
  function setRange(from, to) {
    from = Math.max(0, Math.round(from) || 0); to = Math.max(0, Math.round(to) || 0);
    range = { from: Math.min(from, to), to: Math.max(from, to) };
    $a("from").value = range.from; $a("to").value = range.to;
    refreshSoon();
  }

  btn.addEventListener("click", () => (open ? close() : show()));
  const bmBtn = document.getElementById("btnBookmarks");
  if (bmBtn) bmBtn.addEventListener("click", () => { if (open) close(); });

  el.addEventListener("click", (e) => {
    const seg = e.target.closest("[data-part]");
    if (seg) { setOpts(() => { opts[seg.dataset.part][seg.dataset.id] = seg.dataset.v; }); return; }
    const row = e.target.closest("[data-i]");
    if (row) { sel = Number(row.dataset.i); map.focusOnDistance(preview[sel].at, 1.6); refresh(); return; }
    const a = e.target.closest("[data-a]"), k = a && a.dataset.a;
    if (k === "close") close();
    else if (k === "create") create();
    else if (k === "retry") { tries = 0; askGeo(); }
    else if (k === "noHaz") setOpts(() => { for (const h of Object.keys(opts.hazards)) opts.hazards[h] = "never"; });
    else if (k === "fromHere") { const m = here(); if (m !== null && range) setRange(m, range.to); }
    else if (k === "toHere") { const m = here(); if (m !== null && range) setRange(range.from, m); }
    else if (k === "saveStyle") {
      const name = (prompt(tr("auto.namePrompt"), styleId.startsWith("mine:") ? styleOf(styleId).name : tr("auto.myStyle")) || "").trim().slice(0, 40);
      if (!name) return;
      mine = mine.filter((s) => s.name !== name).concat({ id: "mine:" + name, name, opts: cleanOpts(opts) });
      setOpts(() => { styleId = "mine:" + name; });
      setStatus(tr("auto.savedStyle", { name }));
    } else if (k === "delStyle") {
      const s = styleOf(styleId);
      if (!styleId.startsWith("mine:") || !confirm(tr("auto.delConfirm", { name: s.name }))) return;
      mine = mine.filter((q) => q.id !== styleId);
      setOpts(() => { styleId = "balanced"; opts = cleanOpts(A.STYLES[0].opts); });
    } else if (k === "expStyle") {
      const s = styleOf(styleId), name = (s ? s.name : "style") + (isChanged() ? " " + tr("auto.modified") : "");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify({ type: "acr-pacenote-style", name, opts }, null, 2)], { type: "application/json" }));
      link.download = `style_${name.replace(/[^\w-]+/g, "_")}.json`;
      link.click();
    } else if (k === "impStyle") $a("impFile").click();
  });

  el.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.opt) {
      const v = t.value;
      setOpts(() => { opts[t.dataset.opt] = v === "true" ? true : v === "false" ? false : /^\d+$/.test(v) ? Number(v) : v; });
    } else if (t.dataset.map) {
      const key = t.dataset.map, v = t.value;
      editActivePack((m) => { m.auto_map = { ...(m.auto_map || {}), [key]: v }; }, tr(v ? "auto.usesAudio" : "auto.leftMute", { word: T.getLabel(key, false), audio: v })).then(refresh);
    } else if (t.dataset.a === "style") {
      const s = styleOf(t.value);
      if (s) setOpts(() => { styleId = s.id; opts = cleanOpts(s.opts); });
    } else if (t.dataset.a === "whole") {
      $a("rangeBox").classList.toggle("hidden", t.checked);
      if (t.checked) { range = null; refreshSoon(); } else { const m = here() || (state.stockNotes[0] || { at: 0 }).at; setRange(m, m + 1000); }
    } else if (t.dataset.a === "from" || t.dataset.a === "to") setRange(Number($a("from").value), Number($a("to").value));
    else if (t.dataset.a === "impFile" && t.files[0]) {
      try {
        const d = JSON.parse(await t.files[0].text());
        if (d.type !== "acr-pacenote-style") throw new Error(tr("auto.notStyle"));
        const name = String(d.name || tr("auto.imported")).slice(0, 40);
        mine = mine.filter((s) => s.name !== name).concat({ id: "mine:" + name, name, opts: cleanOpts(d.opts) });
        setOpts(() => { styleId = "mine:" + name; opts = cleanOpts(d.opts); });
      } catch (err) { alert(tr("auto.importFail", { error: err.message })); }
      t.value = "";
    }
  });
  $a("talk").addEventListener("input", (e) => { opts.talk = Number(e.target.value); save(); refreshSoon(); });
  $a("talk").addEventListener("change", renderControls);

  load();
  return { onStage, refresh, isOpen: () => open };
};
