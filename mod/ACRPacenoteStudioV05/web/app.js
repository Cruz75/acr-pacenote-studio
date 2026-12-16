// ACR Pacenote Studio v0.53.0-beta — Main Studio Controller
// Features: Universal Voice Packs (126 stock + unlimited custom tokens, bulk multi-format/folder import, .zip share),
// Gapless 0ms audio playback, Always-on-Top + Opacity window controls, In-Game HUD badge corner, Clear Stage & full v2/v3 map/recce suite.

(() => {
  const T = window.PACENOTE_TOKENS;
  const I18N = window.I18N, tr = I18N.t, th = I18N.h, catName = I18N.catName, catId = I18N.catId;
  const DSP = window.AUDIO_DSP;
  const ZIP = window.ZIP_UTIL;
  const $ = (id) => document.getElementById(id);

  const AUDIO_EXT_RE = /\.(wav|mp3|ogg|m4a|flac|webm|aac|opus)$/i;

  const state = {
    tableName: null,
    spline: [],
    notes: [],
    stockNotes: [],
    bookmarks: [],
    profiles: ["Stock"],
    activeProfile: "Stock",
    selectedIdx: 0,
    activeCat: "pack",      // "pack" | "custom" | id of a game category
    lastStockCat: "curve",
    activePackCat: "all",
    paletteSel: new Set(),  // pack tokens picked with Ctrl+click, to move together
    searchQuery: "",
    searchScope: "all",    // "all" | "stock" | "stock:<cat>" | "pack" | "pack:<cat>" | "mine"
    invertedScale: false,
    unsaved: false,        // notes differ from the profile as last saved or loaded
    selBookmark: "",
    live: null,
    connected: false,
    lanUrl: "",
    undoStack: [],
    redoStack: [],

    // Window & HUD preferences
    topmost: false,
    opacity: 100,
    hudBadgePos: "bl",
    recDevice: "",         // microphone of Ctrl+F6, recorded by the mod ("" = Windows default)

    // Voice Engine State
    voiceMode: "native",   // "native" | "hybrid" | "custom"
    voicePack: "",
    timingMode: "normal",  // "early" | "normal" | "late"
    timingSpeed: 100,      // km/h that turn the early/late seconds into meters
    customVolume: 1.0,
    audioDeviceId: -1,
    customClips: [],       // [{ id, size }]
    clipsLoaded: false,    // until then no clip can be called missing
    lockedGroup: "",       // blocked group just clicked: its notice is open
    voicePacks: [],        // [{ name, count, hasManifest }]
    missingPackDismissed: "",

    // Active Voice Pack cache (for Composer palette & custom label display)
    activePackTokens: new Set(),
    activePackManifest: { format: 1, categories: ["Personalizzati"], tokens: {} },

    // Voice Pack Modal state
    vpModalPack: "",
    vpModalTokens: new Set(),
    vpModalManifest: { format: 1, categories: ["Personalizzati"], tokens: {} },
  };

  let syncTimer = null;
  let chipDrag = null; // { from, to, x, y, offX, offY, active, selIdx, tokensKey, ghost }
  const recorder = new DSP.MicRecorder();
  let recContext = null; // { kind: "phrase" | "note" | "vp" | "vp_custom" | "bm", tokenId?, label?, cat?, bmId?, btnEl? }
  let singleImportTarget = null; // { pack, tokenId, isCustom, label?, cat? }

  const deepClone = (x) => JSON.parse(JSON.stringify(x));

  function setStatus(msg) {
    $("statusText").textContent = msg;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function sanitizeClipId(name) {
    return String(name || "")
      .trim()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 72);
  }

  function prettyLabelFromFilename(filename) {
    const base = String(filename || "").replace(/\.[^.]+$/, "");
    return base.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim() || "Token";
  }

  // What each voice mode lets you hear, hence use: the palette, the search and the notices all follow this table.
  // Same rules as the mod (apply_to_game and resolve_note_clips in studio_core_v05.lua).
  const MODES = {
    native: {
      name: tr("mode.native"), groups: ["stock"],
      info: tr("mode.info.native"),
    },
    hybrid: {
      name: tr("mode.hybrid"), groups: ["pack", "stock", "custom"],
      info: tr("mode.info.hybrid"),
    },
    custom: {
      name: tr("mode.custom"), groups: ["pack", "custom"],
      info: tr("mode.info.custom"),
    },
  };
  const curMode = () => MODES[state.voiceMode] || MODES.native;
  const canUse = (group) => curMode().groups.includes(group);

  const clipExists = (id) => !state.clipsLoaded || state.customClips.some((c) => c.id === id);

  const inPack = (id) => !!state.voicePack && state.activePackTokens.has(id);

  const REPLACED = tr("mute.replaced");

  // Why a block of a note is not heard in the current mode ("" = it is heard)
  function muteReason(id, note) {
    if (state.voiceMode === "custom" && note && note.custom_audio) return REPLACED;
    if (!T.isCustom(id)) {
      if (state.voiceMode !== "custom" || inPack(id)) return "";
      return tr("mute.customOff");
    }
    if (state.voiceMode === "native") return tr("mute.nativeOff");
    const raw = id.slice(7);
    if (inPack(raw) || clipExists(raw)) return "";
    return tr("mute.missing");
  }

  function recMuteReason(note) {
    if (!note.custom_audio) return "";
    if (state.voiceMode === "native") return tr("mute.recNative");
    return clipExists(note.custom_audio.replace("custom:", "")) ? "" : tr("mute.recMissing");
  }

  // Match filename/id against the 126 stock token IDs, the Italian labels and the ones shown
  const STOCK_LOOKUP = new Map();
  for (const tk of T.ALL_TOKENS) {
    STOCK_LOOKUP.set(tk.id.toLowerCase(), tk.id);
    STOCK_LOOKUP.set(sanitizeClipId(tk.id).toLowerCase(), tk.id);
    STOCK_LOOKUP.set(sanitizeClipId(tk.label).toLowerCase(), tk.id);
    STOCK_LOOKUP.set(sanitizeClipId(tk.itLabel).toLowerCase(), tk.id);
    STOCK_LOOKUP.set(sanitizeClipId(tk.enLabel).toLowerCase(), tk.id);
  }

  function matchStockTokenId(baseName) {
    const clean = sanitizeClipId(baseName).toLowerCase();
    if (!clean) return null;
    if (STOCK_LOOKUP.has(clean)) return STOCK_LOOKUP.get(clean);
    const stripped = clean.replace(/[_-]+/g, "");
    for (const tk of T.ALL_TOKENS) {
      if (tk.id.toLowerCase().replace(/[^a-z0-9]/g, "") === stripped) return tk.id;
    }
    return null;
  }

  function normalizeManifest(raw, packName) {
    const m = (raw && typeof raw === "object") ? deepClone(raw) : {};
    m.format = 1;
    m.name = m.name || packName || "";
    if (!Array.isArray(m.categories)) m.categories = ["Personalizzati"];
    if (!m.tokens || typeof m.tokens !== "object") m.tokens = {};
    return m;
  }

  function getPackCustomEntries(tokensSet, manifest) {
    const list = [];
    const meta = (manifest && manifest.tokens) || {};
    for (const id of tokensSet) {
      const info = meta[id] || {};
      const stock = T.BY_ID[id]; // audio named like a game token: its label and category are known
      list.push({
        id,
        label: stock ? T.getLabel(id, state.invertedScale) : (info.label || id.replace(/_/g, " ")),
        cat: info.cat || (stock ? stock.catLabel : "Personalizzati"),
      });
    }
    list.sort((a, b) => a.cat.localeCompare(b.cat) || a.label.localeCompare(b.label, undefined, { numeric: true }));
    return list;
  }

  function getPackCategories(customEntries, manifest) {
    const set = new Set();
    for (const c of (manifest && manifest.categories) || []) {
      if (c && String(c).trim()) set.add(String(c).trim());
    }
    for (const e of customEntries) {
      if (e.cat && String(e.cat).trim()) set.add(String(e.cat).trim());
    }
    if (!set.size) set.add("Personalizzati");
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  function getDspOpts() {
    return {
      autoTrim: $("dspTrim").checked,
      normalize: $("dspNorm").checked,
      intercom: $("dspIntercom").checked,
      radioHiss: $("dspIntercom").checked,
    };
  }

  function getAiConfig() {
    return {
      provider: $("aiProvider").value,
      voiceId: $("aiVoiceId").value.trim(),
      localUrl: $("aiEndpoint").value.trim(),
      baseUrl: $("aiEndpoint").value.trim(),
      apiKey: $("aiApiKey").value.trim(),
    };
  }

  // Every provider keeps its own address: the one of the local server is never sent to OpenAI
  const AI_URL = { local: "http://127.0.0.1:8000/v1/audio/speech", openai: "https://api.openai.com/v1", elevenlabs: "" };
  const aiUrls = { ...AI_URL };
  let aiProvider = "local"; // provider the URL field belongs to

  function showAiUrl() {
    aiProvider = $("aiProvider").value;
    const eleven = aiProvider === "elevenlabs";
    $("aiEndpoint").value = aiUrls[aiProvider] || "";
    $("aiEndpoint").disabled = eleven;
    $("aiEndpoint").placeholder = eleven ? tr("ai.noUrl") : AI_URL[aiProvider];
  }

  function saveAiConfigLocal() {
    aiUrls[aiProvider] = $("aiEndpoint").value.trim() || AI_URL[aiProvider];
    try {
      localStorage.setItem("acr_v04_ai_cfg", JSON.stringify({
        provider: $("aiProvider").value,
        voiceId: $("aiVoiceId").value,
        endpoint: $("aiEndpoint").value,
        urls: aiUrls,
        apiKey: $("aiApiKey").value,
      }));
    } catch {}
  }

  function loadAiConfigLocal() {
    try {
      const raw = localStorage.getItem("acr_v04_ai_cfg") || localStorage.getItem("acr_v3_ai_cfg");
      if (!raw) return;
      const c = JSON.parse(raw);
      if (c.provider) $("aiProvider").value = c.provider;
      if (c.voiceId) $("aiVoiceId").value = c.voiceId;
      if (c.apiKey) $("aiApiKey").value = c.apiKey;
      if (c.urls) Object.assign(aiUrls, c.urls);
      // Saved by an older version: one address for all the providers, often the local one under OpenAI
      else if (c.endpoint && c.provider !== "elevenlabs" && !(c.provider === "openai" && c.endpoint === AI_URL.local)) aiUrls[c.provider || "local"] = c.endpoint;
    } catch {}
    showAiUrl();
  }

  // ==================== WINDOW STYLE & HUD PREFS ====================

  async function applyWindowStyle(applyIcon = true) {
    $("btnTopmost").classList.toggle("btn-topmost-on", !!state.topmost);
    $("btnTopmost").textContent = state.topmost ? tr("top.topmostOn") : tr("top.topmost");
    $("selOpacity").value = String(state.opacity);
    $("selHudBadge").value = state.hudBadgePos;
    try {
      await fetch("/api/window/style", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topmost: !!state.topmost, opacity: state.opacity, applyIcon }),
      });
    } catch {}
  }

  async function saveUiPrefs() {
    try {
      await fetch("/api/prefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topmost: !!state.topmost,
          opacity: state.opacity,
          hud_badge_pos: state.hudBadgePos,
          rec_device: state.recDevice,
        }),
      });
    } catch {}
  }

  async function loadUiPrefs() {
    try {
      const r = await fetch("/api/prefs");
      const p = await r.json();
      if (typeof p.topmost === "boolean") state.topmost = p.topmost;
      if (typeof p.opacity === "number") state.opacity = p.opacity;
      if (typeof p.hud_badge_pos === "string") state.hudBadgePos = p.hud_badge_pos;
      if (typeof p.rec_device === "string") state.recDevice = p.rec_device;
    } catch {}
    await applyWindowStyle(true);
  }

  // ==================== API & IPC ====================

  // One at a time, in the order given: the game reads a single command per turn
  let cmdQueue = Promise.resolve();
  function sendCmd(obj) {
    const body = JSON.stringify(obj);
    cmdQueue = cmdQueue.then(async () => {
      try {
        await fetch("/api/cmd", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      } catch (e) {
        setStatus(tr("err.server", { error: e.message }));
      }
    });
    return cmdQueue;
  }

  function pushVoiceSettings() {
    sendCmd({
      op: "set_voice_settings",
      voice_mode: state.voiceMode,
      voice_pack: state.voicePack,
      timing_mode: state.timingMode,
      timing_speed_kmh: state.timingSpeed,
      custom_volume: state.customVolume,
      audio_device_id: state.audioDeviceId,
    });
  }

  async function playClipsDirect(clips, interrupt = true) {
    try {
      await fetch("/api/audio/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clips,
          interrupt,
          stop: false,
          volume: state.customVolume,
          deviceId: state.audioDeviceId,
        }),
      });
    } catch (e) {
      setStatus(tr("err.play", { error: e.message }));
    }
  }

  async function stopAudioDirect() {
    sendCmd({ op: "stop_audio" });
    try {
      await fetch("/api/audio/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clips: [], interrupt: true, stop: true, volume: state.customVolume, deviceId: state.audioDeviceId }),
      });
    } catch {}
  }

  // ==================== VOICE LEVELING ====================
  // The untouched audio of every leveled clip is kept in IndexedDB: leveling again always starts from it
  // (no loss of quality adding up) and it can be put back.

  const LEVEL_DEFAULT_DB = -14;
  const level = { targetDb: LEVEL_DEFAULT_DB, auto: true, busy: false };

  let levelDbPromise = null;
  function levelDb() {
    levelDbPromise ??= new Promise((res, rej) => {
      const rq = indexedDB.open("acr_v04_originals", 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore("wav");
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => { levelDbPromise = null; rej(rq.error); };
    });
    return levelDbPromise;
  }
  async function levelStore(mode, fn) {
    const db = await levelDb();
    return new Promise((res, rej) => {
      const tx = db.transaction("wav", mode);
      const rq = fn(tx.objectStore("wav"));
      tx.oncomplete = () => res(rq.result);
      tx.onerror = tx.onabort = () => rej(tx.error || new Error(tr("level.backupFail")));
    });
  }

  function wavHash(ab) {
    const b = new Uint8Array(ab);
    let h = 2166136261;
    for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619);
    return b.length + ":" + (h >>> 0).toString(16);
  }

  // ref: "custom:<id>" or "pack:<pack>/<token>"
  async function putWav(ref, wav) {
    if (ref.startsWith("custom:")) return postCustomClip(ref.slice(7), wav);
    const cut = ref.indexOf("/");
    return postVoicePackToken(ref.slice(5, cut), ref.slice(cut + 1), wav);
  }
  async function getWav(ref) {
    let url = `/api/audio/file?id=${encodeURIComponent(ref.slice(7))}`;
    if (ref.startsWith("pack:")) {
      const cut = ref.indexOf("/");
      url = `/api/voicepacks/file?pack=${encodeURIComponent(ref.slice(5, cut))}&token=${encodeURIComponent(ref.slice(cut + 1))}`;
    }
    const r = await fetch(url);
    if (!r.ok) throw new Error(tr("err.fileRead", { status: r.status }));
    return r.arrayBuffer();
  }

  // Level the clip already on disk. The original is stored first: without that copy nothing is overwritten
  async function levelExisting(ref) {
    const cur = await getWav(ref);
    const curHash = wavHash(cur);
    const rec = await levelStore("readonly", (s) => s.get(ref));
    const orig = rec && rec.hashes.includes(curHash) ? rec.orig : cur; // otherwise the file was replaced meanwhile
    const res = await DSP.levelWav(orig, level.targetDb);
    await levelStore("readwrite", (s) => s.put({ orig, hashes: [curHash, wavHash(res.wavBuffer)] }, ref));
    await putWav(ref, res.wavBuffer);
    return res;
  }

  async function restoreOriginal(ref) {
    const rec = await levelStore("readonly", (s) => s.get(ref));
    if (!rec || !rec.hashes.includes(wavHash(await getWav(ref)))) return false;
    await putWav(ref, rec.orig);
    await levelStore("readwrite", (s) => s.delete(ref));
    return true;
  }

  // New audio (import, recording, AI): leveled on the way in when the option is on
  async function saveNewWav(ref, wav, opts) {
    if (opts.raw || !level.auto) return putWav(ref, wav);
    let out = wav;
    try {
      const res = await DSP.levelWav(wav, level.targetDb);
      await levelStore("readwrite", (s) => s.put({ orig: wav, hashes: [wavHash(res.wavBuffer)] }, ref));
      out = res.wavBuffer;
    } catch (err) {
      console.warn("Livellamento saltato per", ref, err);
    }
    return putWav(ref, out);
  }

  const fmtDb = (v) => (isFinite(v) ? `${v.toFixed(1)} dB` : tr("level.silence"));

  async function levelOne(ref, label) {
    try {
      const r = await levelExisting(ref);
      playClipsDirect([ref], true);
      setStatus(tr("level.done", { label, from: fmtDb(r.beforeDb), to: fmtDb(r.afterDb) }));
    } catch (err) {
      setStatus(tr("level.fail", { label, error: err.message }));
    }
  }

  async function levelMany(kind, restore) {
    if (level.busy) return;
    const refs = kind === "pack"
      ? Array.from(state.vpModalTokens, (t) => `pack:${state.vpModalPack}/${t}`)
      : state.customClips.map((c) => "custom:" + c.id);
    const where = kind === "pack" ? tr("level.inPack", { pack: state.vpModalPack }) : tr("level.inMine");
    if (!refs.length) return setStatus(tr("level.nothing", { where }));
    if (!confirm(restore
      ? tr("level.askRestore", { where })
      : tr("level.askAll", { n: refs.length, where, db: level.targetDb }))) return;

    level.busy = true;
    document.querySelectorAll("[data-level-all],[data-level-undo]").forEach((b) => { b.disabled = true; });
    let done = 0, failed = 0;
    try {
      for (let i = 0; i < refs.length; i++) {
        const msg = `${restore ? tr("level.restoring") : tr("level.levelling")} ${i + 1}/${refs.length}`;
        if (kind === "pack") setBatchProgress(true, ((i + 1) / refs.length) * 100, msg);
        else $("recStateTxt").textContent = msg;
        try {
          if (restore) done += (await restoreOriginal(refs[i])) ? 1 : 0;
          else { await levelExisting(refs[i]); done++; }
        } catch (err) {
          console.warn("Livellamento fallito per", refs[i], err);
          failed++;
        }
      }
    } finally {
      level.busy = false;
      document.querySelectorAll("[data-level-all],[data-level-undo]").forEach((b) => { b.disabled = false; });
      if (kind === "pack") setBatchProgress(false);
      else $("recStateTxt").textContent = tr("clip.ready");
    }
    const errTxt = failed ? " · " + tr("level.failed", { n: failed }) : "";
    setStatus(restore
      ? tr(done ? "level.restored" : "level.noOriginal", { n: done, where }) + errTxt
      : tr("level.allDone", { n: done, where, db: level.targetDb }) + errTxt);
  }

  function renderLevelControls() {
    document.querySelectorAll("[data-level-slider]").forEach((x) => { x.value = level.targetDb; });
    document.querySelectorAll("[data-level-val]").forEach((x) => { x.textContent = `${level.targetDb} dB`; });
    document.querySelectorAll("[data-level-auto]").forEach((x) => { x.checked = level.auto; });
  }
  function saveLevelPrefs() {
    try { localStorage.setItem("acr_v04_level", JSON.stringify({ targetDb: level.targetDb, auto: level.auto })); } catch {}
    renderLevelControls();
  }
  function initLevelControls() {
    try {
      const p = JSON.parse(localStorage.getItem("acr_v04_level") || "{}");
      if (typeof p.targetDb === "number") level.targetDb = p.targetDb;
      if (typeof p.auto === "boolean") level.auto = p.auto;
    } catch {}
    document.querySelectorAll("[data-level-slider]").forEach((x) => x.addEventListener("input", () => { level.targetDb = Number(x.value); saveLevelPrefs(); }));
    document.querySelectorAll("[data-level-auto]").forEach((x) => x.addEventListener("change", () => { level.auto = x.checked; saveLevelPrefs(); }));
    document.querySelectorAll("[data-level-all]").forEach((x) => x.addEventListener("click", () => levelMany(x.dataset.levelAll, false)));
    document.querySelectorAll("[data-level-undo]").forEach((x) => x.addEventListener("click", () => levelMany(x.dataset.levelUndo, true)));
    renderLevelControls();
  }

  const uploadCustomClip = (clipId, wav, opts = {}) => saveNewWav("custom:" + clipId, wav, opts);
  const uploadVoicePackToken = (pack, tokenId, wav, opts = {}) => saveNewWav(`pack:${pack}/${tokenId}`, wav, opts);

  async function postCustomClip(clipId, wavBuffer) {
    const r = await fetch(`/api/audio/upload?id=${encodeURIComponent(clipId)}`, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: wavBuffer,
    });
    if (!r.ok) throw new Error(tr("err.upload", { status: r.status }));
    return r.json();
  }

  async function postVoicePackToken(packName, tokenId, wavBuffer) {
    const r = await fetch(`/api/voicepacks/save?pack=${encodeURIComponent(packName)}&token=${encodeURIComponent(tokenId)}`, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: wavBuffer,
    });
    if (!r.ok) throw new Error(tr("err.saveToken", { status: r.status }));
    return r.json();
  }

  async function saveVoicePackManifest(packName, manifest) {
    const r = await fetch(`/api/voicepacks/manifest?pack=${encodeURIComponent(packName)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(manifest, null, 2),
    });
    if (!r.ok) throw new Error(tr("err.saveManifest", { status: r.status }));
    return r.json();
  }

  async function refreshCustomClips() {
    try {
      const r = await fetch("/api/audio/list");
      const d = await r.json();
      state.customClips = (d.clips || []).filter((c) => !BM_CLIP.test(c.id)); // voice notes of the bookmarks are not phrases
      state.clipsLoaded = true;
      renderCustomClipList();
      renderNotesList();
      renderComposer();
    } catch {}
  }

  async function refreshVoicePacks() {
    try {
      const r = await fetch("/api/voicepacks");
      const d = await r.json();
      state.voicePacks = (d.packs || []).map((p) => (
        typeof p === "string" ? { name: p, count: 0, hasManifest: false } : p
      )).filter((p) => p && p.name);
      renderVoicePackDropdowns();
      checkMissingPackBanner();
    } catch {}
  }

  function hasVoicePackInstalled(name) {
    if (!name) return true;
    return state.voicePacks.some((p) => p.name === name);
  }

  function checkMissingPackBanner() {
    const banner = $("missingPackBanner");
    if (state.voicePack && !hasVoicePackInstalled(state.voicePack) && state.missingPackDismissed !== state.voicePack) {
      $("missingPackText").textContent = tr("banner.needs", { pack: state.voicePack });
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  let loadedPack = "";

  async function loadActivePackDetails() {
    if (loadedPack !== state.voicePack) {
      loadedPack = state.voicePack;
      state.paletteSel.clear();
      state.activePackCat = "all";
      if (state.activeCat !== "custom") state.activeCat = "pack";
    }
    const packTokens = new Set();
    let packManifest = normalizeManifest({}, state.voicePack);
    if (state.voicePack && hasVoicePackInstalled(state.voicePack)) {
      try {
        const r = await fetch(`/api/voicepacks/pack?name=${encodeURIComponent(state.voicePack)}`);
        const d = await r.json();
        (d.tokens || []).forEach((t) => packTokens.add(t));
        packManifest = normalizeManifest(d.manifest, state.voicePack);
      } catch {}
    }
    // Swapped in one go: while loading, the notes must not show their audio as missing
    state.activePackTokens = packTokens;
    state.activePackManifest = packManifest;

    // Update custom label lookup in tokens.js so notes & chips show nice readable labels!
    const lblMap = {};
    for (const [id, meta] of Object.entries(state.activePackManifest.tokens || {})) {
      if (meta && meta.label) lblMap[id] = meta.label;
    }
    T.setCustomLabels(lblMap);

    // Update mini badge next to Voice Pack selector
    const badge = $("vpActiveBadge");
    if (state.voicePack && hasVoicePackInstalled(state.voicePack)) {
      badge.textContent = tr("vp.nAudio", { n: state.activePackTokens.size });
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }

    checkMissingPackBanner();
    renderPalette();
    renderNotesList();
    renderComposer();
  }

  async function refreshAudioDevices() {
    try {
      const r = await fetch("/api/audio/devices");
      const d = await r.json();
      const sel = $("audioDevSelect");
      sel.innerHTML = "";
      for (const dev of d.devices || [{ id: -1, name: "" }]) {
        const opt = document.createElement("option");
        opt.value = dev.id;
        opt.textContent = dev.id === -1 ? tr("audio.default") : dev.name;
        if (dev.id === state.audioDeviceId) opt.selected = true;
        sel.appendChild(opt);
      }
    } catch {}
  }

  async function refreshMicrophones() {
    const mics = await DSP.listMicrophones();
    const sel = $("micSelect");
    const prev = sel.value;
    sel.innerHTML = "";
    const defOpt = document.createElement("option");
    defOpt.value = "";
    defOpt.textContent = tr("mic.default");
    sel.appendChild(defOpt);
    mics.forEach((m, idx) => {
      const opt = document.createElement("option");
      opt.value = m.deviceId;
      opt.textContent = m.label || `${tr("clip.micTitle")} #${idx + 1}`;
      if (m.deviceId === prev) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  // ==================== UNDO / REDO / NOTES ====================

  function pushUndo() {
    state.undoStack.push(deepClone(state.notes));
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack = [];
    updateUndoButtons();
  }

  function updateUndoButtons() {
    $("btnUndo").disabled = state.undoStack.length === 0;
    $("btnRedo").disabled = state.redoStack.length === 0;
  }

  function setUnsaved(on) {
    state.unsaved = on;
    $("btnSave").classList.toggle("has-changes", on);
    $("btnSave").title = on ? tr("top.unsaved") : "";
  }

  function scheduleLiveSync(applyNow = false) {
    setUnsaved(true);
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      sendCmd({ op: "sync_notes", notes: state.notes, apply_now: applyNow });
    }, applyNow ? 0 : 250);
  }

  // The notes are being sent whole, or dropped: the pending update must not follow
  function cancelLiveSync() {
    clearTimeout(syncTimer);
    syncTimer = null;
  }

  function sortNotesKeepingSelection() {
    const selObj = state.notes[state.selectedIdx];
    state.notes.sort((a, b) => (a.at || 0) - (b.at || 0));
    if (selObj) {
      const ni = state.notes.indexOf(selObj);
      if (ni >= 0) state.selectedIdx = ni;
    }
  }

  // Initialize interactive 2D Map
  const map = new window.TrackMap($("trackCanvas"), {
    onClickTrack: (m) => {
      sendCmd({ op: "goto", m, cam_mode: getActiveCamMode() });
      setStatus(tr("map.camMoved", { m }));
    },
    onSelectNote: (idx, flyTo) => selectNote(idx, flyTo),
    onDragStart: () => pushUndo(),
    onSelectBookmark: (id) => openBookmarks(id),
    onDeleteBookmark: (id) => deleteBookmark(id),
    onDragNote: (idx, newM, committed) => {
      if (committed) {
        sortNotesKeepingSelection();
        scheduleLiveSync(false);
        renderAll();
      } else {
        if (idx === state.selectedIdx) $("inpAt").value = Math.round(newM);
        updateCalloutStrip();
      }
    },
    onDragLength: (idx, newLen, committed) => {
      if (idx === state.selectedIdx) $("inpLen").value = Math.round(newLen);
      if (committed) {
        scheduleLiveSync(false);
        renderAll();
      }
    },
    onAddAtDistance: (m) => addNoteAt(m),
  });

  function getActiveCamMode() {
    const b = document.querySelector("[data-cam].active");
    return b ? b.dataset.cam : "hood";
  }

  // ==================== FOLLOW THE CO-DRIVER ====================
  // While driving the list keeps in sight the call being made; when the car stops, the note of that point.
  // Only the highlight and the scrolling move: the note open in the composer is always the one chosen by hand.

  const FOLLOW_PAUSE_MS = 6000;  // after a touch on the editor column the list waits before moving again
  const HERE_AHEAD_M = 10;       // a car stopped just before a corner is already "on" its note
  let followNotes = true;
  try { followNotes = localStorage.getItem("acr_v04_follow_notes") !== "0"; } catch {}
  let moving = false;            // the car, or the camera in Continuous Flight
  let touchedAt = 0;
  let scrollOwed = false;        // the highlight moved while the list was waiting
  let gameAts = [];              // positions of the notes the game is really using: edits not applied yet are not in there
  let marks = { now: -1, called: -1 };

  // Where the camera or the car is, in meters (not a number when unknown)
  function liveDistance() {
    const lv = state.live;
    return lv ? (lv.recce_active ? lv.recce_m : lv.car_m) : null;
  }

  function updateMoving(lv) {
    const kmh = lv.connected ? (lv.recce_active ? lv.auto_fly_kmh : lv.speed_kmh) || 0 : 0; // a paused game sends nothing more
    if (kmh >= 5) moving = true;
    else if (kmh < 1.5) moving = false;
  }

  // Moves the game view to a point of the road, but never takes it away from who is driving
  function flyTo(m) {
    if (moving && !state.live.recce_active) return;
    sendCmd({ op: "goto", m, cam_mode: getActiveCamMode() });
  }

  // Note the game called last, -1 when not known. game_note_end counts the rows of the game table
  function calledNoteIdx(m) {
    const lv = state.live, i = lv.game_note_end - 1;
    if (lv.recce_active || !(i >= 0)) return -1;
    let idx = i;
    if (lv.dirty || syncTimer !== null) { // the list has edits the game does not know: go through the position
      const at = gameAts[i];
      idx = state.notes.findIndex((n) => Math.abs((n.at || 0) - at) < 1);
    }
    const n = state.notes[idx];
    const ahead = n ? (n.at || 0) - m : NaN;
    return ahead > -60 && ahead < 450 ? idx : -1;
  }

  function liveNoteMarks() {
    const m = liveDistance();
    if (typeof m !== "number" || !state.notes.length) return { now: -1, called: -1 };
    let here = 0;
    state.notes.forEach((n, i) => { if ((n.at || 0) <= m + HERE_AHEAD_M) here = i; });
    const called = calledNoteIdx(m);
    return { now: moving && called >= 0 ? called : here, called };
  }

  const followPaused = () => Date.now() - touchedAt < FOLLOW_PAUSE_MS;

  function scrollToLiveRow(smooth) {
    const box = $("notesList"), row = box.children[marks.now];
    scrollOwed = false;
    if (marks.now < 0 || !row) return;
    const b = box.getBoundingClientRect(), r = row.getBoundingClientRect();
    const by = r.top - b.top - (box.clientHeight - r.height) / 2;
    const near = Math.abs(by) < box.clientHeight * 3; // a long jump (restart, respawn) is not worth an animation
    box.scrollTo({ top: box.scrollTop + by, behavior: smooth && near && !document.hidden ? "smooth" : "auto" });
  }

  // Runs at every live update (up to 20 a second): the rows are touched only when the highlight moves
  function updateLiveRows(rebuilt = false) {
    const prev = marks;
    marks = followNotes ? liveNoteMarks() : { now: -1, called: -1 };
    const moved = marks.now !== prev.now;
    if (rebuilt || moved || marks.called !== prev.called) {
      const rows = $("notesList").children;
      if (!rebuilt) for (const i of [prev.now, prev.called]) if (rows[i]) rows[i].classList.remove("live-now", "live-called");
      if (state.notes.length && rows[marks.now]) rows[marks.now].classList.add("live-now");
      if (state.notes.length && rows[marks.called]) rows[marks.called].classList.add("live-called");
    }
    if (!followNotes) return;
    if (followPaused()) scrollOwed = scrollOwed || moved;
    else if (moved || (moving && (scrollOwed || rebuilt))) scrollToLiveRow(!rebuilt);
  }

  function setFollowNotes(on) {
    followNotes = on;
    try { localStorage.setItem("acr_v04_follow_notes", on ? "1" : "0"); } catch {}
    $("btnFollowNotes").classList.toggle("active-toggle", on);
    touchedAt = 0;
    updateLiveRows();
    if (on) scrollToLiveRow(true);
  }

  function selectNote(idx, flyCamera = false, focusMap = false) {
    touchedAt = Date.now();
    if (!state.notes.length) {
      state.selectedIdx = -1;
      renderAll();
      return;
    }
    state.selectedIdx = Math.max(0, Math.min(idx, state.notes.length - 1));
    map.selectedIdx = state.selectedIdx;
    const n = state.notes[state.selectedIdx];
    if (flyCamera && n) flyTo(n.at || 0);
    if (focusMap && n) map.focusOnDistance(n.at || 0, 1.2);
    renderNotesList();
    renderComposer();
  }

  function addNoteAt(m, tokens = []) {
    touchedAt = Date.now();
    pushUndo();
    const note = { at: Math.max(0, Math.round(m)), len: 40, tokens: [...tokens], link: false, desc: "" };
    state.notes.push(note);
    state.notes.sort((a, b) => a.at - b.at);
    state.selectedIdx = state.notes.indexOf(note);
    scheduleLiveSync(false);
    renderAll();
    flyTo(note.at);
    setStatus(tr("notes.added", { m: note.at }));
  }

  function findStockMatch(note) {
    if (!note || !state.stockNotes.length) return null;
    let best = null, bestD = 12;
    for (const s of state.stockNotes) {
      const d = Math.abs((s.at || 0) - (note.at || 0));
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  function isNoteModified(note) {
    const s = findStockMatch(note);
    if (!s) return true;
    return (s.tokens || []).join(" ") !== (note.tokens || []).join(" ")
      || Math.abs((s.len || 40) - (note.len || 40)) > 2
      || !!note.custom_audio;
  }

  // ==================== BOOKMARKS ====================
  // The mod owns them (bookmarks.json, per stage): here they are only shown, and changes are sent as commands.

  const BM_CLIP = /^Segnalibro_\d+_\d+/;
  const BM_TEXT_MS = 700;
  const bmRows = new Map();    // id -> row element, kept alive so a comment being typed is not lost
  const bmTyping = new Map();  // id -> { text, timer } not sent yet
  let bmFocusNew = false;      // the next new bookmark was asked from here: ready to type

  const findBookmark = (id) => state.bookmarks.find((b) => b.id === id);

  function sendBookmarkText(id) {
    const t = bmTyping.get(id);
    if (!t) return;
    clearTimeout(t.timer);
    bmTyping.delete(id);
    sendCmd({ op: "bm_update", id, text: t.text });
  }

  function onBookmarkInput(id, text) {
    const b = findBookmark(id);
    if (b) b.text = text;
    const t = bmTyping.get(id);
    if (t) clearTimeout(t.timer);
    bmTyping.set(id, { text, timer: setTimeout(() => sendBookmarkText(id), BM_TEXT_MS) });
  }

  function deleteBookmark(id) {
    const b = findBookmark(id);
    if (!b) return;
    if ((b.text || b.audio) && !confirm(tr("bm.askDelete", { m: b.m }))) return;
    const t = bmTyping.get(id);
    if (t) clearTimeout(t.timer);
    bmTyping.delete(id);
    state.bookmarks = state.bookmarks.filter((x) => x.id !== id);
    sendCmd({ op: "bm_delete", id });
    renderBookmarks();
  }

  async function refreshRecDevices() {
    let names = [];
    try { names = (await (await fetch("/api/rec/devices")).json()).devices || []; } catch {}
    const sel = $("bmMic");
    sel.innerHTML = "";
    sel.appendChild(new Option(tr("audio.default"), ""));
    for (const n of names) sel.appendChild(new Option(n, n));
    if (state.recDevice && !names.includes(state.recDevice)) sel.appendChild(new Option(tr("mic.unplugged", { name: state.recDevice }), state.recDevice));
    sel.value = state.recDevice;
  }

  // Same recording as Ctrl+F6 in the game: two seconds, then they are played back and deleted
  async function testRecDevice(btn) {
    btn.disabled = true;
    btn.classList.add("recording-pulse");
    btn.textContent = tr("mic.speak");
    try {
      const d = await (await fetch("/api/rec/test", { method: "POST" })).json();
      if (d.ok) {
        playClipsDirect(["custom:" + d.id], true);
        setStatus(tr("mic.works"));
        setTimeout(() => fetch(`/api/audio/file?id=${encodeURIComponent(d.id)}`, { method: "DELETE" }).catch(() => {}), 4000);
      } else {
        const msg = tr("mic.failMsg", { error: d.error ? recError(d.error) : tr("mic.testFailed") });
        setStatus(msg);
        alert(msg);
      }
    } catch (err) {
      setStatus(tr("mic.testError", { error: err.message }));
    } finally {
      btn.disabled = false;
      btn.classList.remove("recording-pulse");
      btn.textContent = tr("common.test");
    }
  }

  function openBookmarks(id) {
    if ($("bmPanel").classList.contains("hidden")) refreshRecDevices();
    $("bmPanel").classList.remove("hidden");
    state.selBookmark = id || "";
    renderBookmarks();
    const row = id && bmRows.get(id);
    if (row) row.scrollIntoView({ block: "nearest" });
  }

  function makeBookmarkRow(id) {
    const row = document.createElement("div");
    row.className = "bm-row";
    row.innerHTML = `
      <button class="bm-m" title="${th("bm.goto")}"></button>
      <input type="text" class="text-input bm-text" maxlength="200" placeholder="${th("bm.commentPh")}" />
      <button class="btn btn-xs btn-success" data-play title="${th("bm.play")}">▶</button>
      <button class="btn btn-xs btn-purple" data-rec title="${th("bm.rec")}">🎙</button>
      <button class="btn btn-xs btn-ghost" data-del title="${th("bm.del")}">🗑</button>
    `;
    const inp = row.querySelector(".bm-text");
    inp.addEventListener("input", () => onBookmarkInput(id, inp.value));
    inp.addEventListener("change", () => sendBookmarkText(id));
    inp.addEventListener("focus", () => { state.selBookmark = id; renderBookmarks(); });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") inp.blur(); });
    row.querySelector(".bm-m").addEventListener("click", () => {
      const b = findBookmark(id);
      if (!b) return;
      state.selBookmark = id;
      sendCmd({ op: "goto", m: b.m, cam_mode: getActiveCamMode() });
      map.focusOnDistance(b.m, 1.2);
      renderBookmarks();
    });
    row.querySelector("[data-play]").addEventListener("click", () => {
      const b = findBookmark(id);
      if (b && b.audio) playClipsDirect([b.audio], true);
    });
    row.querySelector("[data-rec]").addEventListener("click", (e) => toggleRecord({ kind: "bm", bmId: id }, e.currentTarget));
    row.querySelector("[data-del]").addEventListener("click", () => deleteBookmark(id));
    return row;
  }

  function renderBookmarks() {
    map.bookmarks = state.bookmarks;
    map.selBookmark = state.selBookmark;
    const open = !$("bmPanel").classList.contains("hidden");
    $("btnBookmarks").textContent = tr("bm.count", { n: state.bookmarks.length });
    $("btnBookmarks").classList.toggle("active-toggle", open);
    $("btnBmAdd").disabled = !state.tableName;
    $("btnBmClear").disabled = !state.bookmarks.length;
    $("bmEmpty").classList.toggle("hidden", state.bookmarks.length > 0);

    const list = [...state.bookmarks].sort((a, b) => a.m - b.m);
    for (const [id, row] of bmRows) {
      if (!list.some((b) => b.id === id)) { row.remove(); bmRows.delete(id); }
    }
    const box = $("bmList");
    list.forEach((b, i) => {
      let row = bmRows.get(b.id);
      if (!row) { row = makeBookmarkRow(b.id); bmRows.set(b.id, row); }
      if (box.children[i] !== row) box.insertBefore(row, box.children[i] || null);
      row.classList.toggle("selected", b.id === state.selBookmark);
      row.querySelector(".bm-m").textContent = `★ ${b.m}m`;
      const inp = row.querySelector(".bm-text");
      if (document.activeElement !== inp && inp.value !== (b.text || "")) inp.value = b.text || "";
      inp.title = b.text || "";
      row.querySelector("[data-play]").classList.toggle("hidden", !b.audio);
    });
  }

  // Bookmarks arriving from the mod. Comments still being typed here are newer than theirs
  function receiveBookmarks(list, changedStage) {
    const known = new Set(state.bookmarks.map((b) => b.id));
    state.bookmarks = list.filter((b) => b && b.id);
    for (const b of state.bookmarks) if (bmTyping.has(b.id)) b.text = bmTyping.get(b.id).text;
    if (changedStage) { state.selBookmark = ""; bmFocusNew = false; return; }
    const fresh = state.bookmarks.filter((b) => !known.has(b.id)).pop();
    if (!fresh) return;
    const typing = document.activeElement && document.activeElement.classList.contains("bm-text");
    if (bmFocusNew) {
      bmFocusNew = false;
      openBookmarks(fresh.id);
      bmRows.get(fresh.id).querySelector(".bm-text").focus();
    } else if (!typing) {
      state.selBookmark = fresh.id; // added while driving: shown as the current one
    }
  }

  // ==================== RENDERING ====================

  function renderVoiceControls() {
    document.querySelectorAll("[data-vmode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.vmode === state.voiceMode);
    });
    document.querySelectorAll("[data-timing]").forEach((b) => {
      b.classList.toggle("active", b.dataset.timing === state.timingMode);
    });
    map.timingMode = state.timingMode;
    renderTimingSpeed(state.timingSpeed);
    $("customVol").value = Math.round((state.customVolume || 1.0) * 100);
    $("customVolVal").textContent = `${Math.round((state.customVolume || 1.0) * 100)}%`;
    $("audioDevSelect").value = String(state.audioDeviceId);
    $("voicePackSelect").value = hasVoicePackInstalled(state.voicePack) ? (state.voicePack || "") : "";
    const m = curMode();
    const info = $("modeInfo");
    info.className = "mode-info mode-" + state.voiceMode;
    info.innerHTML = `<b>${escapeHtml(m.name)}</b> · ${escapeHtml(m.info)}`;
    renderVoiceSummary();
    const mine = canUse("custom");
    const lock = (id, ok, title) => {
      $(id).disabled = !ok;
      $(id).title = ok ? title : tr("voice.locked");
    };
    lock("btnRecNote", mine || !!recContext, tr("comp.recTitle")); // a running recording can always be stopped
    lock("btnQuickAi", mine, tr("pal.quickAiTitle"));
    if (paletteMode !== state.voiceMode) {
      state.lockedGroup = "";
      renderPalette();
      renderNotesList();
      renderComposer();
    }
  }

  // What is heard now, on the button that opens the settings panel
  function renderVoiceSummary() {
    $("voiceSummary").textContent = curMode().name + (state.voicePack && canUse("pack") ? " · " + state.voicePack : "");
  }

  let speedDragging = false; // the slider is being moved: a stage update must not take it back

  function renderTimingSpeed(kmh) {
    if (speedDragging && kmh !== Number($("simSpeed").value)) return;
    map.simSpeedKmh = kmh;
    $("simSpeed").value = kmh;
    $("simSpeedVal").textContent = `${kmh} km/h`;
    const shift = Math.round(map.timingShiftM());
    $("timingShift").textContent = shift ? tr(shift > 0 ? "timing.before" : "timing.after", { m: Math.abs(shift) }) : "";
  }

  function renderVoicePackDropdowns() {
    const sel = $("voicePackSelect");
    const prev = state.voicePack;
    sel.innerHTML = `<option value="">${th("vp.none")}</option>`;
    for (const p of state.voicePacks) {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = `${p.name} (${p.count})`;
      if (p.name === prev) opt.selected = true;
      sel.appendChild(opt);
    }

    const msel = $("vpModalSelect");
    msel.innerHTML = "";
    if (!state.voicePacks.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = tr("vp.first");
      msel.appendChild(opt);
      state.vpModalPack = "";
    } else {
      const names = state.voicePacks.map((p) => p.name);
      if (!state.vpModalPack || !names.includes(state.vpModalPack)) {
        state.vpModalPack = (state.voicePack && names.includes(state.voicePack)) ? state.voicePack : names[0];
      }
      for (const p of state.voicePacks) {
        const opt = document.createElement("option");
        opt.value = p.name;
        opt.textContent = `${p.name} (${tr("vp.nFiles", { n: p.count })})`;
        if (p.name === state.vpModalPack) opt.selected = true;
        msel.appendChild(opt);
      }
    }
  }

  function renderProfiles() {
    const sel = $("profileSelect");
    sel.innerHTML = "";
    for (const p of state.profiles) {
      const opt = document.createElement("option");
      opt.value = p;
      opt.textContent = p === "Stock" ? tr("profile.stock") : p;
      if (p === state.activeProfile) opt.selected = true;
      sel.appendChild(opt);
    }
    $("btnDelProfile").disabled = state.activeProfile === "Stock";
  }

  function noteTextHtml(n) {
    if (!n.tokens || !n.tokens.length) return escapeHtml(T.formatTokens(n.tokens, state.invertedScale));
    return n.tokens.map((id) => {
      const lbl = escapeHtml(T.getLabel(id, state.invertedScale));
      const why = muteReason(id, n);
      return why ? `<span class="tok-mute" title="${escapeHtml(why)}">${why === REPLACED ? "" : "🔇 "}${lbl}</span>` : lbl;
    }).join(" ");
  }

  let shownSel = -1; // selection at the last drawing of the list

  function renderNotesList() {
    const box = $("notesList");
    const scroll = box.scrollTop;
    $("notesCount").textContent = state.notes.length;
    const overlaps = map.getOverlaps();

    const ovBadge = $("overlapBadge");
    if (overlaps.size > 0) {
      ovBadge.textContent = tr("notes.close", { n: overlaps.size });
      ovBadge.classList.remove("hidden");
    } else {
      ovBadge.classList.add("hidden");
    }

    const gapBtn = $("btnInsertGap");
    const cur = state.notes[state.selectedIdx];
    const nxt = state.notes[state.selectedIdx + 1];
    if (cur && nxt) {
      const gap = Math.round((nxt.at || 0) - ((cur.at || 0) + (cur.len || 0)));
      const distTok = T.nearestDistToken(gap);
      const alreadyDist = (nxt.tokens || []).some((id) => id.startsWith("Dist"));
      if (distTok && !alreadyDist && gap >= 35 && !muteReason(distTok.id)) {
        gapBtn.textContent = tr("notes.insert", { m: distTok.m });
        gapBtn.dataset.distId = distTok.id;
        gapBtn.dataset.gapAt = Math.round((cur.at || 0) + (cur.len || 0) + 2);
        gapBtn.dataset.gapLen = Math.max(20, gap - 4);
        gapBtn.classList.remove("hidden");
      } else {
        gapBtn.classList.add("hidden");
      }
    } else {
      gapBtn.classList.add("hidden");
    }

    // Blocks replaced by a whole-note recording are silent on purpose: not worth a warning
    const muted = state.notes.filter((n) => recMuteReason(n) || (n.tokens || []).some((id) => ![ "", REPLACED ].includes(muteReason(id, n)))).length;
    $("muteBadge").classList.toggle("hidden", !muted);
    $("muteBadge").textContent = tr("notes.muted", { n: muted });
    $("muteBadge").title = tr("notes.mutedTitle", { mode: curMode().name });

    box.innerHTML = "";
    if (!state.notes.length) {
      box.innerHTML = `<div class="muted" style="padding:18px;text-align:center">${th("notes.empty")}</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    state.notes.forEach((n, i) => {
      const row = document.createElement("div");
      row.className = "note-row" + (i === state.selectedIdx ? " selected" : "");
      const sev = T.getNoteSeverity(n.tokens);
      const hex = T.SEV_HEX[sev] || "#94A3B8";
      const mod = isNoteModified(n);
      const ov = overlaps.has(i);
      const hasMic = !!n.custom_audio || (n.tokens || []).some((tk) => T.isCustom(tk));
      row.innerHTML = `
        <span class="note-dot" style="background:${hex}"></span>
        <span class="note-m">${Math.round(n.at || 0)}m</span>
        <span class="note-len">${Math.round(n.len || 0)}m</span>
        <span class="note-txt">${noteTextHtml(n)}</span>
        ${hasMic ? '<span class="note-tag tag-mic" title="${th("notes.hasMic")}">🎙</span>' : ""}
        ${mod ? '<span class="note-tag tag-mod">MOD</span>' : ""}
        ${ov ? '<span class="note-tag tag-ov" title="${th("notes.overlap")}">⚠</span>' : ""}
      `;
      row.addEventListener("click", () => selectNote(i, true, true));
      frag.appendChild(row);
    });
    box.appendChild(frag);

    // Following, a redraw leaves the list where it is: only a new selection is brought in sight
    const selChanged = state.selectedIdx !== shownSel;
    shownSel = state.selectedIdx;
    if (followNotes) box.scrollTop = scroll;
    const selEl = box.querySelector(".note-row.selected");
    if (selEl && (selChanged || !followNotes)) selEl.scrollIntoView({ block: "nearest" });
    updateLiveRows(true);
  }

  function updateCalloutStrip() {
    const strip = $("calloutStrip");
    const n = state.notes[state.selectedIdx];
    if (!n) {
      strip.className = "callout-strip";
      strip.textContent = tr("comp.calloutEmpty");
      return;
    }
    const met = map.getCalloutMetrics(n);
    const ov = map.getOverlaps().has(state.selectedIdx);
    strip.className = "callout-strip" + (ov ? " overlap" : "");
    strip.textContent =
      tr("comp.callout", { at: Math.round(met.triggerAt), ahead: Math.round(met.lookaheadM), kmh: map.simSpeedKmh, sec: met.spokenSec.toFixed(1), m: Math.round(met.spokenM) }) +
      " · " + tr(ov ? "comp.tooClose" : "comp.paceOk");
  }

  // ==================== TOKEN CHIPS DRAG & DROP (pointer events: mouse + touch) ====================

  function chipEls() {
    return Array.from($("tokenChips").querySelectorAll(".chip"));
  }

  function clearChipDropMarkers() {
    chipEls().forEach((c) => c.classList.remove("drop-before", "drop-after"));
  }

  // Insertion slot (0..n) under the pointer, or -1 when outside the chips bar
  function chipSlotAt(x, y) {
    const b = $("tokenChips").getBoundingClientRect();
    const pad = 18;
    if (x < b.left - pad || x > b.right + pad || y < b.top - pad || y > b.bottom + pad) return -1;
    const chips = chipEls();
    for (let i = 0; i < chips.length; i++) {
      const r = chips[i].getBoundingClientRect();
      if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) return i;
    }
    return chips.length;
  }

  function onChipDragMove(e) {
    const d = chipDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      const src = chipEls()[d.from];
      if (!src) return endChipDrag(false);
      const r = src.getBoundingClientRect();
      d.active = true;
      d.offX = d.x - r.left;
      d.offY = d.y - r.top;
      d.ghost = src.cloneNode(true);
      d.ghost.classList.add("chip-ghost");
      document.body.appendChild(d.ghost);
      src.classList.add("dragging");
      document.body.classList.add("chip-dragging");
    }
    e.preventDefault();
    d.ghost.style.left = (e.clientX - d.offX) + "px";
    d.ghost.style.top = (e.clientY - d.offY) + "px";

    const box = $("tokenChips");
    const b = box.getBoundingClientRect();
    if (e.clientY < b.top + 10) box.scrollTop -= 8;
    else if (e.clientY > b.bottom - 10) box.scrollTop += 8;

    d.to = chipSlotAt(e.clientX, e.clientY);
    clearChipDropMarkers();
    if (d.to >= 0 && d.to !== d.from && d.to !== d.from + 1) {
      const chips = chipEls();
      if (d.to < chips.length) chips[d.to].classList.add("drop-before");
      else if (chips.length) chips[chips.length - 1].classList.add("drop-after");
    }
  }

  function endChipDrag(commit) {
    const d = chipDrag;
    if (!d) return;
    chipDrag = null;
    window.removeEventListener("pointermove", onChipDragMove);
    window.removeEventListener("pointerup", onChipDragUp);
    window.removeEventListener("pointercancel", onChipDragCancel);
    window.removeEventListener("keydown", onChipDragKey, true);
    if (!d.active) return;
    d.ghost.remove();
    document.body.classList.remove("chip-dragging");

    // Re-read the note: a live update from the game may have replaced state.notes meanwhile
    const n = state.notes[state.selectedIdx];
    const sameNote = n && state.selectedIdx === d.selIdx && JSON.stringify(n.tokens) === d.tokensKey;
    if (commit && sameNote && d.to >= 0 && d.to !== d.from && d.to !== d.from + 1) {
      pushUndo();
      const [moved] = n.tokens.splice(d.from, 1);
      n.tokens.splice(d.to > d.from ? d.to - 1 : d.to, 0, moved);
      scheduleLiveSync(false);
    }
    renderAll();
  }

  function onChipDragUp(e) { if (chipDrag && e.pointerId === chipDrag.pointerId) endChipDrag(true); }
  function onChipDragCancel(e) { if (chipDrag && e.pointerId === chipDrag.pointerId) endChipDrag(false); }
  function onChipDragKey(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    endChipDrag(false);
  }

  function startChipDrag(e, idx) {
    if (e.button !== 0 || chipDrag || e.target.closest(".chip-x")) return;
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    chipDrag = {
      pointerId: e.pointerId, from: idx, to: -1, x: e.clientX, y: e.clientY, active: false,
      selIdx: state.selectedIdx, tokensKey: JSON.stringify(n.tokens),
    };
    window.addEventListener("pointermove", onChipDragMove);
    window.addEventListener("pointerup", onChipDragUp);
    window.addEventListener("pointercancel", onChipDragCancel);
    window.addEventListener("keydown", onChipDragKey, true);
  }

  function renderComposer() {
    if (chipDrag && chipDrag.active) return; // keep chips alive under the pointer; endChipDrag() re-renders
    const n = state.notes[state.selectedIdx];
    updateCalloutStrip();
    const chipsBox = $("tokenChips");
    const recStrip = $("fullRecStrip");

    if (!n) {
      $("selTitle").textContent = tr("comp.none");
      $("inpAt").value = "";
      $("inpLen").value = "";
      $("chkLink").checked = false;
      $("btnRestoreOne").classList.add("hidden");
      recStrip.classList.add("hidden");
      chipsBox.innerHTML = `<span class="muted">${th("comp.addHint")}</span>`;
      return;
    }

    $("selTitle").textContent = `${tr("comp.note")} #${state.selectedIdx + 1} · ${Math.round(n.at || 0)}m`;
    $("inpAt").value = Math.round(n.at || 0);
    $("inpLen").value = Math.round(n.len || 40);
    $("chkLink").checked = !!n.link;

    if (n.custom_audio) {
      recStrip.classList.remove("hidden");
      const why = recMuteReason(n);
      recStrip.classList.toggle("rec-mute", !!why);
      $("fullRecLabel").textContent = `${why ? "🔇" : "🎙"} ${tr("comp.wholeRec", { name: n.custom_audio.replace("custom:", "") })}`
        + (why ? ` — ${why}` : state.voiceMode === "custom" ? " — " + tr("comp.replaces") : "");
    } else {
      recStrip.classList.add("hidden");
    }

    const stock = findStockMatch(n);
    if (stock && isNoteModified(n)) $("btnRestoreOne").classList.remove("hidden");
    else $("btnRestoreOne").classList.add("hidden");

    chipsBox.innerHTML = "";
    if (!n.tokens || !n.tokens.length) {
      chipsBox.innerHTML = `<span class="muted">${th("comp.emptyNote")}</span>`;
      return;
    }

    n.tokens.forEach((tkId, idx) => {
      const isCust = T.isCustom(tkId);
      const info = T.BY_ID[tkId] || { sev: isCust ? "pink" : "slate" };
      const col = T.SEV_HEX[info.sev] || "#64748B";
      const chip = document.createElement("div");
      const why = muteReason(tkId, n);
      chip.className = "chip" + (isCust ? " chip-custom" : "") + (why ? " chip-mute" : "");
      if (why) chip.title = why;
      else if (!isCust) {
        chip.style.background = col + "33";
        chip.style.borderColor = col + "88";
        chip.style.color = "#F8FAFC";
      }
      const icon = why && why !== REPLACED ? "🔇" : info.icon;
      chip.innerHTML = `${icon ? `<span>${icon}</span>` : ""}<span class="chip-lbl">${escapeHtml(T.getLabel(tkId, state.invertedScale))}</span><span class="chip-x" title="${th("comp.removeChip")}">×</span>`;

      chip.querySelector(".chip-x").addEventListener("click", (e) => {
        e.stopPropagation();
        pushUndo();
        n.tokens.splice(idx, 1);
        scheduleLiveSync(false);
        renderAll();
      });

      chip.addEventListener("pointerdown", (e) => startChipDrag(e, idx));
      chipsBox.appendChild(chip);
    });
  }

  function renderCustomClipList() {
    const box = $("customClipList");
    box.innerHTML = "";
    if (!state.customClips.length) {
      box.innerHTML = `<div class="muted" style="padding:8px;text-align:center">${th("clip.none")}</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const c of state.customClips) {
      const kb = Math.max(1, Math.round((c.size || c.bytes || 0) / 1024));
      const item = document.createElement("div");
      item.className = "clip-item";
      item.innerHTML = `
        <span class="clip-name">🎙 ${escapeHtml(c.id.replace(/_/g, " "))} <span class="muted">(${kb} KB)</span></span>
        <div class="clip-actions">
          <button class="btn btn-xs btn-success" data-play>▶</button>
          <button class="btn btn-xs btn-ghost" data-lev title="${th("level.one")}">🎚</button>
          <button class="btn btn-xs btn-purple" data-add>${th("clip.insert")}</button>
          <button class="btn btn-xs btn-ghost" data-del title="${th("clip.delTitle")}">🗑</button>
        </div>
      `;
      item.querySelector("[data-play]").addEventListener("click", () => {
        playClipsDirect(["custom:" + c.id], true);
      });
      item.querySelector("[data-lev]").addEventListener("click", () => levelOne("custom:" + c.id, c.id.replace(/_/g, " ")));
      item.querySelector("[data-add]").addEventListener("click", () => {
        appendTokens(["Custom:" + c.id]);
      });
      item.querySelector("[data-del]").addEventListener("click", async () => {
        if (!confirm(tr("clip.askDelete", { id: c.id }))) return;
        await fetch(`/api/audio/file?id=${encodeURIComponent(c.id)}`, { method: "DELETE" });
        await refreshCustomClips();
      });
      frag.appendChild(item);
    }
    box.appendChild(frag);
  }

  // ==================== SEARCH SCOPE ====================

  let searchScopeSig = "";

  const searchScopeName = () => $("searchScope").selectedOptions[0].textContent.replace(/\s*\([^)]*\)$/, "");

  function renderSearchScope(packCustoms) {
    const packCats = getPackCategories(packCustoms, state.activePackManifest)
      .map((name) => ({ name, cnt: packCustoms.filter((x) => x.cat === name).length }))
      .filter((c) => c.cnt > 0);

    const groups = [[null, [["all", tr("search.all")]]]];
    if (canUse("stock")) {
      groups.push([tr("search.gameTokens"), [["stock", tr("search.gameAll")], ...T.CATEGORIES.map((c) => ["stock:" + c.id, `${c.icon} ${c.name}`])]]);
    }
    if (canUse("pack") && packCustoms.length) {
      groups.push([`Voice Pack: ${state.voicePack}`, [
        ["pack", tr("search.packAll", { n: packCustoms.length })],
        ...packCats.map((c) => ["pack:" + c.name, `📦 ${catName(c.name)} (${c.cnt})`]),
      ]]);
    }
    if (canUse("custom")) groups.push([tr("search.byMe"), [["mine", `${tr("pal.mine")} (${state.customClips.length})`]]]);

    // The saved scope may refer to a pack or category that is not there (any more), or blocked in this mode
    const values = groups.flatMap(([, opts]) => opts.map(([v]) => v));
    let scope = state.searchScope;
    if (!values.includes(scope)) scope = scope.startsWith("pack:") && values.includes("pack") ? "pack" : "all";

    const sel = $("searchScope");
    const sig = JSON.stringify(groups);
    if (sig !== searchScopeSig) { // do not rebuild an unchanged menu: it would close while open
      searchScopeSig = sig;
      sel.innerHTML = "";
      for (const [label, opts] of groups) {
        let parent = sel;
        if (label) {
          parent = document.createElement("optgroup");
          parent.label = label;
          sel.appendChild(parent);
        }
        for (const [value, text] of opts) parent.appendChild(new Option(text, value));
      }
    }
    sel.value = scope;
    $("tokenSearch").placeholder = scope === "all" ? tr("search.allPh") : tr("search.inPh", { scope: searchScopeName() });
    return scope;
  }

  function searchTokens(q, scope, packCustoms) {
    const stock = [], pack = [], mine = [];
    const sep = scope.indexOf(":");
    const src = sep < 0 ? scope : scope.slice(0, sep);
    const onlyCat = sep < 0 ? null : scope.slice(sep + 1);

    if (canUse("stock") && (src === "all" || src === "stock")) {
      for (const cat of T.CATEGORIES) {
        if (onlyCat && cat.id !== onlyCat) continue;
        for (const tk of cat.tokens) {
          const lbl = T.getLabel(tk.id, state.invertedScale).toLowerCase();
          if (lbl.includes(q) || tk.id.toLowerCase().includes(q)) stock.push(tk);
        }
      }
    }
    const seenCustom = new Set();
    if (canUse("pack") && (src === "all" || src === "pack")) {
      for (const pt of packCustoms) {
        if (onlyCat && pt.cat !== onlyCat) continue;
        if (pt.label.toLowerCase().includes(q) || pt.id.toLowerCase().includes(q) || catName(pt.cat).toLowerCase().includes(q)) {
          seenCustom.add(pt.id);
          pack.push({ id: "Custom:" + pt.id, label: pt.label, icon: "🎙", sev: "purple", isPackCustom: true });
        }
      }
    }
    if (canUse("custom") && (src === "all" || src === "mine")) {
      for (const c of state.customClips) {
        if (!seenCustom.has(c.id) && (c.id.toLowerCase().includes(q) || c.id.replace(/_/g, " ").toLowerCase().includes(q))) {
          mine.push({ id: "Custom:" + c.id, label: "🎙 " + c.id.replace(/_/g, " "), sev: "pink", isGlobalCustom: true });
        }
      }
    }
    return [[`📦 ${state.voicePack}`, pack], [tr("pal.gameOriginals"), stock], [tr("pal.mine"), mine]]
      .flatMap(([header, found]) => (found.length ? [{ header }, ...found] : []));
  }

  function setSearchScope(scope) {
    state.searchScope = scope;
    try { localStorage.setItem("acr_v04_search_scope", scope); } catch {}
    renderPalette();
    $("tokenSearch").focus();
  }

  function renderNoSearchResults(grid, q, scope, packCustoms) {
    const box = document.createElement("div");
    box.className = "search-empty muted";
    const elsewhere = scope === "all" ? 0 : searchTokens(q, "all", packCustoms).filter((x) => !x.header).length;
    box.textContent = scope === "all" ? tr("search.none") : tr("search.noneIn", { scope: searchScopeName() });
    if (elsewhere) {
      const b = document.createElement("button");
      b.className = "btn btn-xs btn-cyan";
      b.textContent = tr("search.everywhere", { n: elsewhere });
      b.addEventListener("click", () => setSearchScope("all"));
      box.appendChild(b);
    }
    grid.appendChild(box);
  }

  // Right-click preview, shared by every palette view (categories, Pack tab and search results)
  function previewPaletteToken(tk) {
    const label = tk.isPackCustom ? tk.label : T.getLabel(tk.id, state.invertedScale);
    let ref = null;
    if (tk.isPackCustom) ref = `pack:${state.voicePack}/${tk.id.slice(7)}`;
    else if (tk.isGlobalCustom) ref = "custom:" + tk.id.slice(7);
    if (!ref) {
      setStatus(tr("pal.gameVoice", { label }));
      return;
    }
    playClipsDirect([ref], true);
    setStatus(tr("pal.preview", { label }));
  }

  // ==================== PACK CATEGORIES: MOVE TOKENS BY DRAGGING ====================
  // Saved in the pack's own pack.json. The game categories (Curve, Distanze...) are always available as drop targets.

  const DEFAULT_PACK_CAT = "Personalizzati";
  const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const stockCatByName = (name) => T.CATEGORIES.find((c) => sameName(c.label, catId(name)));

  let packEditQueue = Promise.resolve();

  // One change at a time, always on the manifest as it is on disk now
  function editActivePack(change, doneMsg) {
    const pack = state.voicePack;
    if (!pack) return packEditQueue;
    packEditQueue = packEditQueue.then(async () => {
      const r = await fetch(`/api/voicepacks/pack?name=${encodeURIComponent(pack)}`);
      if (!r.ok) throw new Error(tr("err.packRead", { status: r.status }));
      const manifest = normalizeManifest((await r.json()).manifest, pack);
      change(manifest);
      await saveVoicePackManifest(pack, manifest);
      if (pack === state.vpModalPack) state.vpModalManifest = deepClone(manifest);
      if (pack === state.voicePack) await loadActivePackDetails();
      setStatus(doneMsg);
    }).catch((err) => setStatus(tr("cat.notSaved", { error: err.message })));
    return packEditQueue;
  }

  // Reuse the spelling of a category that exists already
  function canonicalCat(manifest, name) {
    const clean = catId(String(name || "").trim().slice(0, 40)) || DEFAULT_PACK_CAT;
    const stock = stockCatByName(clean);
    return stock ? stock.label : (manifest.categories.find((c) => sameName(c, clean)) || clean);
  }

  function moveTokensToCategory(ids, name) {
    state.paletteSel.clear();
    const shown = canonicalCat(state.activePackManifest, name);
    return editActivePack((m) => {
      const cat = canonicalCat(m, name);
      if (!m.categories.includes(cat)) m.categories.push(cat);
      for (const id of ids) {
        const prev = m.tokens[id] || {};
        m.tokens[id] = { ...prev, label: prev.label || (T.BY_ID[id] ? T.BY_ID[id].label : id.replace(/_/g, " ")), cat };
      }
    }, tr("cat.moved", { n: ids.length, cat: catName(shown), pack: state.voicePack }));
  }

  function askNewCategory(ids) {
    const name = (prompt(ids.length ? tr("cat.askNewFor", { n: ids.length }) : tr("cat.askNew")) || "").trim();
    if (!name) return;
    if (ids.length) { moveTokensToCategory(ids, name); return; }
    editActivePack((m) => {
      const cat = canonicalCat(m, name);
      if (!m.categories.includes(cat)) m.categories.push(cat);
    }, tr("cat.created", { name }));
  }

  function renameCategory(oldName) {
    const name = (prompt(tr("cat.askRename", { name: catName(oldName) }), catName(oldName)) || "").trim();
    if (!name || catId(name) === oldName) return;
    if (state.activePackCat === oldName) state.activePackCat = "all";
    editActivePack((m) => {
      m.categories = m.categories.filter((c) => c !== oldName);
      const cat = canonicalCat(m, name);
      if (!m.categories.includes(cat)) m.categories.push(cat);
      for (const t of Object.values(m.tokens)) if (t.cat === oldName) t.cat = cat;
    }, tr("cat.renamed", { from: catName(oldName), to: name }));
  }

  function removeEmptyCategory(name) {
    if (state.activePackCat === name) state.activePackCat = "all";
    editActivePack((m) => { m.categories = m.categories.filter((c) => c !== name); }, tr("cat.removed", { name: catName(name) }));
  }

  let palDrag = null; // { pointerId, id, ids, x, y, active, ghost, target }

  function onPalMove(e) {
    const d = palDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.active = true;
      d.ids = state.paletteSel.has(d.id) ? Array.from(state.paletteSel) : [d.id];
      d.ghost = document.createElement("div");
      d.ghost.className = "pal-ghost";
      d.ghost.textContent = d.ids.length > 1 ? `📦 ${tr("pal.nTokens", { n: d.ids.length })}` : "📦 " + d.label;
      document.body.appendChild(d.ghost);
      document.body.classList.add("chip-dragging", "pal-dragging");
    }
    e.preventDefault();
    d.ghost.style.left = (e.clientX + 12) + "px";
    d.ghost.style.top = (e.clientY + 10) + "px";
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const target = under && under.closest("[data-drop-cat]");
    if (target !== d.target) {
      if (d.target) d.target.classList.remove("drop-hover");
      if (target) target.classList.add("drop-hover");
      d.target = target;
    }
  }

  function endPalDrag(commit) {
    const d = palDrag;
    if (!d) return;
    palDrag = null;
    window.removeEventListener("pointermove", onPalMove);
    window.removeEventListener("pointerup", onPalUp);
    window.removeEventListener("pointercancel", onPalCancel);
    window.removeEventListener("keydown", onPalKey, true);
    if (!d.active) return;
    d.ghost.remove();
    document.body.classList.remove("chip-dragging", "pal-dragging");
    if (d.target) d.target.classList.remove("drop-hover");
    // The click that follows the release must not insert the token into the note
    const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, true);
    setTimeout(() => window.removeEventListener("click", eat, true), 0);

    const cat = commit && d.target ? d.target.dataset.dropCat : null;
    if (cat === null) { renderPalette(); return; }
    if (cat === "") setTimeout(() => askNewCategory(d.ids), 0);
    else moveTokensToCategory(d.ids, cat);
  }
  function onPalUp(e) { if (palDrag && e.pointerId === palDrag.pointerId) endPalDrag(true); }
  function onPalCancel(e) { if (palDrag && e.pointerId === palDrag.pointerId) endPalDrag(false); }
  function onPalKey(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    endPalDrag(false);
  }

  function startPalDrag(e, id, label) {
    // Touch keeps scrolling the list: there the category is changed in Voice Pack Studio
    if (e.button !== 0 || e.ctrlKey || e.pointerType === "touch" || palDrag) return;
    palDrag = { pointerId: e.pointerId, id, label, ids: [id], x: e.clientX, y: e.clientY, active: false, target: null };
    window.addEventListener("pointermove", onPalMove);
    window.addEventListener("pointerup", onPalUp);
    window.addEventListener("pointercancel", onPalCancel);
    window.addEventListener("keydown", onPalKey, true);
  }

  function togglePaletteSel(id) {
    if (!state.paletteSel.delete(id)) state.paletteSel.add(id);
    renderPalette();
    const n = state.paletteSel.size;
    setStatus(n ? tr("pal.selected", { n }) : tr("pal.unselected"));
  }

  function openCustomTab() {
    state.activeCat = "custom";
    state.lockedGroup = "";
    state.searchQuery = "";
    $("tokenSearch").value = "";
    refreshCustomClips();
    refreshMicrophones();
    renderPalette();
  }

  let paletteMode = ""; // voice mode of the last render

  function openPaletteGroup(cat) {
    state.activeCat = cat;
    state.lockedGroup = "";
    state.searchQuery = "";
    $("tokenSearch").value = "";
    renderPalette();
  }

  function addPill(bar, text, active, onClick) {
    const b = document.createElement("button");
    b.className = "pack-cat-pill" + (active ? " active" : "");
    b.textContent = text;
    b.addEventListener("click", onClick);
    bar.appendChild(b);
    return b;
  }

  function renderPackPills(bar, packCustoms) {
    const cats = getPackCategories(packCustoms, state.activePackManifest);
    if (state.activePackCat !== "all" && !cats.includes(state.activePackCat)) state.activePackCat = "all";
    const show = (c) => () => { state.activePackCat = c; renderPalette(); };
    addPill(bar, tr("cat.all", { n: packCustoms.length }), state.activePackCat === "all", show("all"));

    const dropOnly = [];
    for (const cat of cats) {
      const cnt = packCustoms.filter((x) => x.cat === cat).length;
      if (!cnt && (stockCatByName(cat) || cat === DEFAULT_PACK_CAT)) continue;
      const cb = addPill(bar, `${I18N.catName(cat)} (${cnt})`, state.activePackCat === cat, show(cat));
      cb.title = tr("cat.pillTitle");
      cb.dataset.dropCat = cat;
      cb.addEventListener("contextmenu", (e) => { e.preventDefault(); renameCategory(cat); });
      if (!cnt) {
        const x = document.createElement("span");
        x.className = "pill-x";
        x.textContent = "×";
        x.title = tr("cat.delEmpty");
        x.addEventListener("click", (e) => { e.stopPropagation(); removeEmptyCategory(cat); });
        cb.appendChild(x);
      }
    }
    for (const name of [...T.CATEGORIES.map((c) => c.label), DEFAULT_PACK_CAT]) {
      if (!packCustoms.some((x) => sameName(x.cat, name))) dropOnly.push(name);
    }
    for (const name of dropOnly) {
      const cb = addPill(bar, catName(name), false, () => {});
      cb.classList.add("pill-drop");
      cb.dataset.dropCat = name;
    }
    const addCat = addPill(bar, tr("cat.add"), false, () => askNewCategory([]));
    addCat.classList.add("pill-add");
    addCat.title = tr("cat.addTitle");
    addCat.dataset.dropCat = "";
  }

  const LOCK_TEXT = {
    pack: () => tr("lock.pack", { pack: state.voicePack }),
    custom: () => tr("lock.custom"),
    stock: () => tr("lock.stock"),
  };

  function renderLockNotice() {
    const box = $("lockNotice");
    const g = state.lockedGroup;
    const show = !!g && !canUse(g);
    box.classList.toggle("hidden", !show);
    box.innerHTML = "";
    if (!show) return;
    const txt = document.createElement("span");
    txt.textContent = "🔒 " + LOCK_TEXT[g]();
    const b = document.createElement("button");
    b.className = "btn btn-xs btn-cyan";
    b.textContent = tr("lock.switch");
    b.addEventListener("click", () => {
      state.activeCat = g === "stock" ? state.lastStockCat : g;
      document.querySelector('[data-vmode="hybrid"]').click();
    });
    box.append(txt, b);
  }

  function renderPalette() {
    if (palDrag && palDrag.active) return; // keep the drop targets in place; a render follows the release
    paletteMode = state.voiceMode;
    const packCustoms = getPackCustomEntries(state.activePackTokens, state.activePackManifest);
    const hasPack = !!state.voicePack && packCustoms.length > 0;
    if (T.CATEGORIES.some((c) => c.id === state.activeCat)) state.lastStockCat = state.activeCat;
    // Blocked group or empty pack: show the first usable one, without forgetting the choice
    const usable = (g) => canUse(g) && (g !== "pack" || hasPack);
    const wanted = state.activeCat === "pack" || state.activeCat === "custom" ? state.activeCat : "stock";
    const group = usable(wanted) ? wanted : ["pack", "stock", "custom"].find(usable);
    const view = group === "stock" ? state.lastStockCat : group;
    const isStock = view !== "pack" && view !== "custom";
    const q = state.searchQuery.trim().toLowerCase();

    const mRow = $("macrosRow");
    if (!mRow.childElementCount) {
      T.MACROS.forEach((m) => {
        const b = document.createElement("button");
        b.className = "macro-btn";
        b.textContent = "⚡ " + m.label;
        b.addEventListener("click", () => appendTokens(m.tokens));
        mRow.appendChild(b);
      });
    }
    // Macros are made of original tokens
    mRow.classList.toggle("hidden", !isStock || !!q);

    // Level 1: where the voice comes from
    const tabs = $("catTabs");
    tabs.innerHTML = "";
    const addGroup = (g, cls, text, title, onClick) => {
      const b = document.createElement("button");
      const ok = canUse(g);
      b.className = `cat-tab group-tab ${cls}` + (ok ? (group === g && !q ? " active" : "") : " locked");
      b.textContent = ok ? text : "🔒 " + text;
      b.title = ok ? title : LOCK_TEXT[g]();
      b.addEventListener("click", ok ? onClick : () => { state.lockedGroup = g; renderPalette(); });
      tabs.appendChild(b);
    };
    if (hasPack) addGroup("pack", "tab-pack", `📦 ${state.voicePack} (${packCustoms.length})`, tr("pal.packTitle"), () => openPaletteGroup("pack"));
    addGroup("stock", "tab-stock", tr("pal.originals"), tr("pal.originalsTitle"), () => openPaletteGroup(state.lastStockCat));
    addGroup("custom", "tab-custom", tr("pal.mine"), tr("pal.mineTitle"), openCustomTab);
    renderLockNotice();

    const grid = $("tokenGrid");
    const customStudio = $("customStudio");
    const packCatBar = $("packCatBar");
    const scope = renderSearchScope(packCustoms);
    packCatBar.innerHTML = "";
    packCatBar.classList.toggle("stock", isStock && !q);
    const packPills = hasPack && canUse("pack");
    packCatBar.classList.toggle("drag-only", !!q); // found pack tokens can be dragged on a category too

    if (view === "custom" && !q) {
      grid.classList.add("hidden");
      packCatBar.classList.add("hidden");
      customStudio.classList.remove("hidden");
      renderCustomClipList();
      return;
    }

    grid.classList.remove("hidden");
    customStudio.classList.add("hidden");
    grid.innerHTML = "";

    // Level 2: categories of the open group
    let list = [];
    if (q) {
      packCatBar.classList.toggle("hidden", !packPills);
      if (packPills) renderPackPills(packCatBar, packCustoms);
      list = searchTokens(q, scope, packCustoms);
      if (!list.length) renderNoSearchResults(grid, q, scope, packCustoms);
    } else if (view === "pack") {
      packCatBar.classList.remove("hidden");
      renderPackPills(packCatBar, packCustoms);
      let prevCat = null;
      for (const pt of packCustoms) {
        if (state.activePackCat !== "all" && pt.cat !== state.activePackCat) continue;
        if (state.activePackCat === "all" && pt.cat !== prevCat) list.push({ header: catName(pt.cat) });
        prevCat = pt.cat;
        list.push({ id: "Custom:" + pt.id, label: pt.label, icon: "🎙", sev: "purple", isPackCustom: true });
      }
    } else {
      packCatBar.classList.remove("hidden");
      for (const c of T.CATEGORIES) {
        addPill(packCatBar, `${c.icon} ${c.name}`, c.id === view, () => openPaletteGroup(c.id));
      }
      const cat = T.CATEGORIES.find((c) => c.id === view) || T.CATEGORIES[0];
      list = cat.tokens;
    }

    const frag = document.createDocumentFragment();
    list.forEach((tk) => {
      if (tk.header) {
        const h = document.createElement("div");
        h.className = "grid-head";
        h.textContent = tk.header;
        frag.appendChild(h);
        return;
      }
      const b = document.createElement("button");
      b.className = "tok-btn";
      b.style.setProperty("--tok-col", T.SEV_HEX[tk.sev] || "#64748B");
      const textLbl = tk.isPackCustom ? tk.label : T.getLabel(tk.id, state.invertedScale);
      b.innerHTML = `${tk.icon ? `<span>${tk.icon}</span>` : ""}<span>${escapeHtml(textLbl)}</span>`;
      b.classList.toggle("tok-long", textLbl.length > 18);
      b.title = textLbl + " · " + tr("pal.tokTitle"); // long names are cut
      b.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        previewPaletteToken(tk);
      });
      if (tk.isPackCustom) {
        const rawId = tk.id.slice(7);
        b.title += " · " + tr("pal.tokDrag");
        b.classList.toggle("tok-selected", state.paletteSel.has(rawId));
        b.addEventListener("pointerdown", (e) => startPalDrag(e, rawId, tk.label));
        b.addEventListener("click", (e) => (e.ctrlKey ? togglePaletteSel(rawId) : appendTokens([tk.id])));
      } else {
        b.addEventListener("click", () => appendTokens([tk.id]));
      }
      frag.appendChild(b);
    });
    grid.appendChild(frag);
  }

  function appendTokens(ids) {
    if (!state.notes[state.selectedIdx]) {
      const d = (state.live && (state.live.recce_active ? state.live.recce_m : state.live.car_m)) || 0;
      addNoteAt(d, ids);
      return;
    }
    pushUndo();
    state.notes[state.selectedIdx].tokens.push(...ids);
    scheduleLiveSync(false);
    renderAll();
  }

  function renderAll() {
    map.invertedScale = state.invertedScale;
    map.setData({
      spline: state.spline,
      notes: state.notes,
      bookmarks: state.bookmarks,
      selectedIdx: state.selectedIdx,
    });
    renderVoiceControls();
    renderProfiles();
    renderNotesList();
    renderComposer();
    renderBookmarks();
  }

  // ==================== MICROPHONE RECORDING HANDLERS ====================

  async function toggleRecord(context, btnEl) {
    if (recorder.recording) {
      const prevCtx = recContext;
      recContext = null;
      if (prevCtx && prevCtx.btnEl) {
        prevCtx.btnEl.classList.remove("recording-pulse");
        prevCtx.btnEl.textContent = prevCtx.origLabel;
      }
      $("vuBar").style.width = "0%";
      $("recStateTxt").textContent = tr("rec.processing");

      try {
        const res = await recorder.stop(getDspOpts());
        if (!res) {
          $("recStateTxt").textContent = tr("rec.tooShort");
          return;
        }
        if (prevCtx.kind === "phrase") {
          let id = sanitizeClipId($("clipNameInp").value);
          if (!id) id = sanitizeClipId(tr("clip.prefix")) + "_" + Math.floor(Date.now() / 1000 % 10000);
          await uploadCustomClip(id, res.wavBuffer);
          $("clipNameInp").value = "";
          $("recStateTxt").textContent = tr("rec.saved", { id, sec: res.durationSec.toFixed(1) });
          await refreshCustomClips();
          playClipsDirect(["custom:" + id], true);
        } else if (prevCtx.kind === "note") {
          const n = state.notes[state.selectedIdx];
          if (!n) return;
          const id = sanitizeClipId(`${tr("clip.notePrefix")}_${Math.round(n.at || 0)}m_${Date.now() % 10000}`);
          await uploadCustomClip(id, res.wavBuffer);
          pushUndo();
          n.custom_audio = "custom:" + id;
          scheduleLiveSync(false);
          renderAll();
          await refreshCustomClips();
          playClipsDirect([n.custom_audio], true);
          setStatus(tr("rec.noteDone", { sec: res.durationSec.toFixed(1) }));
        } else if (prevCtx.kind === "bm") {
          const b = findBookmark(prevCtx.bmId);
          if (!b) return;
          const id = `Segnalibro_${b.id}_${Date.now() % 1000000}`;
          await uploadCustomClip(id, res.wavBuffer);
          b.audio = "custom:" + id;
          sendCmd({ op: "bm_update", id: b.id, audio: b.audio });
          renderBookmarks();
          playClipsDirect([b.audio], true);
          setStatus(tr("rec.bmDone", { m: b.m, sec: res.durationSec.toFixed(1) }));
        } else if (prevCtx.kind === "vp" || prevCtx.kind === "vp_custom") {
          if (!state.vpModalPack) return;
          const tokId = prevCtx.tokenId;
          await uploadVoicePackToken(state.vpModalPack, tokId, res.wavBuffer);
          state.vpModalTokens.add(tokId);
          if (prevCtx.kind === "vp_custom") {
            const cat = (prevCtx.cat || "Personalizzati").trim() || "Personalizzati";
            state.vpModalManifest.tokens[tokId] = { label: prevCtx.label || tokId.replace(/_/g, " "), cat };
            if (!state.vpModalManifest.categories.includes(cat)) state.vpModalManifest.categories.push(cat);
            await saveVoicePackManifest(state.vpModalPack, state.vpModalManifest);
            $("vpCustomLabelInp").value = "";
          }
          renderVpCategoryFilter();
          renderVpModalList();
          await refreshVoicePacks();
          if (state.vpModalPack === state.voicePack) await loadActivePackDetails();
          playClipsDirect([`pack:${state.vpModalPack}/${tokId}`], true);
          setStatus(tr("rec.vpDone", { pack: state.vpModalPack, id: tokId, sec: res.durationSec.toFixed(1) }));
        }
      } catch (err) {
        $("recStateTxt").textContent = tr("err.generic", { error: err.message });
        setStatus(tr("rec.error", { error: err.message }));
      }
      return;
    }

    // Start new recording
    try {
      const origLabel = btnEl.textContent;
      recContext = { ...context, btnEl, origLabel };
      btnEl.classList.add("recording-pulse");
      btnEl.textContent = "■ STOP";
      $("recStateTxt").textContent = tr("rec.running");
      await recorder.start($("micSelect").value || "", (lvl) => {
        $("vuBar").style.width = `${Math.round(lvl * 100)}%`;
      });
      refreshMicrophones();
    } catch (err) {
      recContext = null;
      btnEl.classList.remove("recording-pulse");
      alert(tr("rec.noMic", { error: err.message }));
    }
  }

  // ==================== UNIVERSAL VOICE PACKS STUDIO ====================

  async function ensureModalPackExists(suggestedName = "") {
    if (state.vpModalPack) return state.vpModalPack;
    const raw = suggestedName || prompt(tr("vp.askFirst"), tr("vp.myVoice"));
    const name = sanitizeClipId(raw);
    if (!name) return null;
    await fetch("/api/voicepacks/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    state.vpModalPack = name;
    if (!state.voicePack) {
      state.voicePack = name;
      pushVoiceSettings();
    }
    await refreshVoicePacks();
    await loadVpModalTokens();
    return name;
  }

  async function openVpModal() {
    $("vpModal").classList.remove("hidden");
    await refreshVoicePacks();
    await refreshMicrophones();
    await loadVpModalTokens();
  }

  async function loadVpModalTokens() {
    state.vpModalTokens = new Set();
    state.vpModalManifest = normalizeManifest({}, state.vpModalPack);
    if (state.vpModalPack) {
      try {
        const r = await fetch(`/api/voicepacks/pack?name=${encodeURIComponent(state.vpModalPack)}`);
        const d = await r.json();
        (d.tokens || []).forEach((t) => state.vpModalTokens.add(t));
        state.vpModalManifest = normalizeManifest(d.manifest, state.vpModalPack);
      } catch {}
    }
    renderVpCategoryFilter();
    renderVpModalList();
  }

  // Game tokens this pack has no audio for, in the category chosen in the filter
  function getVpMissingStock() {
    const catF = $("vpCatFilter").value;
    return T.ALL_TOKENS.filter((t) => !state.vpModalTokens.has(t.id) && (catF === "all" || sameName(t.catLabel, catF)));
  }

  function renderVpCategoryFilter() {
    const catSel = $("vpCatFilter");
    const prev = catSel.value;
    const customs = getPackCustomEntries(state.vpModalTokens, state.vpModalManifest);
    const cats = getPackCategories(customs, state.vpModalManifest);
    if ($("vpShowMissing").checked) {
      for (const c of T.CATEGORIES) if (!cats.some((n) => sameName(n, c.label))) cats.push(c.label);
    }
    catSel.innerHTML = "";
    catSel.appendChild(new Option(`${tr("vp.allCats")} (${customs.length})`, "all"));
    for (const cname of cats) {
      catSel.appendChild(new Option(`${catName(cname)} (${customs.filter((x) => x.cat === cname).length})`, cname));
    }
    if (Array.from(catSel.options).some((o) => o.value === prev)) {
      catSel.value = prev;
    } else {
      catSel.value = "all";
    }
  }

  function renderVpModalList() {
    const stockDone = T.ALL_TOKENS.filter((t) => state.vpModalTokens.has(t.id)).length;
    const customs = getPackCustomEntries(state.vpModalTokens, state.vpModalManifest);

    $("vpCustomCount").textContent = String(customs.length);

    const pct = Math.round((stockDone / Math.max(1, T.ALL_TOKENS.length)) * 100);
    $("vpProgressFill").style.width = `${pct}%`;
    $("vpProgressTxt").textContent = `${stockDone} / ${T.ALL_TOKENS.length} (${pct}%)`;
    const showMissing = $("vpShowMissing").checked;
    $("vpStockProgressWrap").classList.toggle("hidden", !showMissing);

    const box = $("vpTokenList");
    box.innerHTML = "";
    if (!state.vpModalPack) {
      box.innerHTML = `<div class="muted" style="padding:26px;text-align:center">${th("vp.noPack")}</div>`;
      return;
    }

    const q = ($("vpSearch").value || "").trim().toLowerCase();
    const catF = $("vpCatFilter").value;
    const frag = document.createDocumentFragment();

    // AUDIO IN THE PACK
    {
      const filtered = customs.filter((item) => {
        if (catF !== "all" && item.cat !== catF) return false;
        if (q && !item.label.toLowerCase().includes(q) && !item.id.toLowerCase().includes(q) && !catName(item.cat).toLowerCase().includes(q)) return false;
        return true;
      });
      if (!filtered.length) {
        const empty = document.createElement("div");
        empty.className = "muted";
        empty.style.cssText = "padding:26px;text-align:center";
        empty.innerHTML = customs.length === 0
          ? th("vp.empty")
          : th("vp.noMatch");
        frag.appendChild(empty);
      }

      for (const item of filtered) {
        const row = document.createElement("div");
        row.className = "vp-row has-clip";
        row.innerHTML = `
          <div class="vp-tok-info">
            <span class="vp-tok-lbl">🎙 ${escapeHtml(item.label)}</span>
            <input class="vp-cat-edit" type="text" value="${escapeHtml(catName(item.cat))}" title="${th("vp.catEdit")}" />
            <span class="vp-tok-id">${escapeHtml(item.id)}</span>
          </div>
          <div class="clip-actions">
            <button class="btn btn-xs btn-success" data-vplay title="${th("common.listen")}">▶</button>
            <button class="btn btn-xs btn-ghost" data-vlev title="${th("level.one")}">🎚</button>
            <button class="btn btn-xs btn-cyan" data-vimp title="${th("vp.replace")}">📂</button>
            <button class="btn btn-xs btn-danger" data-vrec title="${th("vp.reRec")}">● REC</button>
            <button class="btn btn-xs btn-purple" data-vai title="${th("vp.reAi")}">✨ AI</button>
            <button class="btn btn-xs btn-ghost" data-vdel title="${th("vp.delToken")}">✕</button>
          </div>
        `;
        const catInp = row.querySelector(".vp-cat-edit");
        catInp.addEventListener("change", async () => {
          const newCat = catId(catInp.value) || "Personalizzati";
          state.vpModalManifest.tokens[item.id] = { label: item.label, cat: newCat };
          if (!state.vpModalManifest.categories.includes(newCat)) state.vpModalManifest.categories.push(newCat);
          await saveVoicePackManifest(state.vpModalPack, state.vpModalManifest);
          renderVpCategoryFilter();
          if (state.vpModalPack === state.voicePack) await loadActivePackDetails();
          setStatus(tr("cat.updated", { label: item.label, cat: catName(newCat) }));
        });

        row.querySelector("[data-vplay]").addEventListener("click", () => {
          playClipsDirect([`pack:${state.vpModalPack}/${item.id}`], true);
        });
        row.querySelector("[data-vlev]").addEventListener("click", () => levelOne(`pack:${state.vpModalPack}/${item.id}`, item.label));
        row.querySelector("[data-vimp]").addEventListener("click", () => {
          singleImportTarget = { pack: state.vpModalPack, tokenId: item.id, isCustom: true, label: item.label, cat: item.cat };
          $("vpSingleAudioImport").click();
        });
        const recBtn = row.querySelector("[data-vrec]");
        recBtn.addEventListener("click", () => {
          toggleRecord({ kind: "vp_custom", tokenId: item.id, label: item.label, cat: item.cat }, recBtn);
        });
        row.querySelector("[data-vai]").addEventListener("click", async (e) => {
          const b = e.currentTarget;
          b.disabled = true; b.textContent = "…";
          try {
            const res = await DSP.generateAITTS(getAiConfig(), item.label, getDspOpts());
            await uploadVoicePackToken(state.vpModalPack, item.id, res.wavBuffer);
            playClipsDirect([`pack:${state.vpModalPack}/${item.id}`], true);
          } catch (err) { alert(err.message); }
          finally { b.disabled = false; b.textContent = "✨ AI"; }
        });
        row.querySelector("[data-vdel]").addEventListener("click", async () => {
          if (!confirm(tr("vp.askDelToken", { label: item.label, pack: state.vpModalPack }))) return;
          await fetch(`/api/voicepacks/token?pack=${encodeURIComponent(state.vpModalPack)}&token=${encodeURIComponent(item.id)}`, { method: "DELETE" });
          state.vpModalTokens.delete(item.id);
          delete state.vpModalManifest.tokens[item.id];
          await saveVoicePackManifest(state.vpModalPack, state.vpModalManifest);
          renderVpCategoryFilter();
          renderVpModalList();
          await refreshVoicePacks();
          if (state.vpModalPack === state.voicePack) await loadActivePackDetails();
        });
        frag.appendChild(row);
      }
    }

    // GAME TOKENS WITHOUT AUDIO (optional)
    const missing = !showMissing ? [] : getVpMissingStock()
      .map((tk) => ({ tk, lbl: T.getLabel(tk.id, state.invertedScale) }))
      .filter(({ tk, lbl }) => !q || lbl.toLowerCase().includes(q) || tk.id.toLowerCase().includes(q));
    if (missing.length) {
      const h = document.createElement("div");
      h.className = "vp-section";
      h.textContent = tr("vp.missing", { n: missing.length });
      frag.appendChild(h);
    }
    for (const { tk, lbl } of missing) {
      const row = document.createElement("div");
      row.className = "vp-row missing-clip";
      row.innerHTML = `
        <div class="vp-tok-info">
          <span class="vp-tok-lbl">${escapeHtml(lbl)}</span>
          <span class="vp-tok-id">${tk.id}</span>
        </div>
        <div class="clip-actions">
          <button class="btn btn-xs btn-danger" data-vrec title="${th("vp.rec")}">● REC</button>
          <button class="btn btn-xs btn-cyan" data-vimp title="${th("vp.importFile")}">${th("common.import")}</button>
          <button class="btn btn-xs btn-purple" data-vai title="${th("vp.genAi")}">✨ AI</button>
        </div>
      `;
      const recBtn = row.querySelector("[data-vrec]");
      recBtn.addEventListener("click", () => toggleRecord({ kind: "vp", tokenId: tk.id }, recBtn));

      row.querySelector("[data-vimp]").addEventListener("click", () => {
        singleImportTarget = { pack: state.vpModalPack, tokenId: tk.id, isCustom: false };
        $("vpSingleAudioImport").click();
      });

      row.querySelector("[data-vai]").addEventListener("click", async (e) => {
        const b = e.currentTarget;
        b.disabled = true; b.textContent = "…";
        try {
          const res = await DSP.generateAITTS(getAiConfig(), lbl, getDspOpts());
          await uploadVoicePackToken(state.vpModalPack, tk.id, res.wavBuffer);
          state.vpModalTokens.add(tk.id);
          renderVpCategoryFilter();
          renderVpModalList();
          await refreshVoicePacks();
          if (state.vpModalPack === state.voicePack) await loadActivePackDetails();
          playClipsDirect([`pack:${state.vpModalPack}/${tk.id}`], true);
        } catch (err) { alert(err.message); }
        finally { b.disabled = false; b.textContent = "✨ AI"; }
      });

      frag.appendChild(row);
    }
    box.appendChild(frag);
  }

  // ==================== BULK MULTI-FORMAT & FOLDER IMPORT ====================

  function setBatchProgress(show, pct = 0, txt = "") {
    $("vpBatchBar").classList.toggle("hidden", !show);
    $("vpBatchFill").style.width = `${Math.max(0, Math.min(100, pct))}%`;
    $("vpBatchTxt").textContent = txt;
  }

  // Recursively collect files + relative subfolder paths from Drag-and-Drop DataTransferItemList
  async function collectDroppedFiles(items) {
    const result = [];
    async function walkEntry(entry, prefix = "") {
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        result.push({ file, relPath: prefix ? `${prefix}/${file.name}` : file.name });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readAll = async () => {
          const entries = [];
          while (true) {
            const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
            if (!batch || !batch.length) break;
            entries.push(...batch);
          }
          return entries;
        };
        const sub = await readAll();
        const nextPref = prefix ? `${prefix}/${entry.name}` : entry.name;
        for (const ch of sub) await walkEntry(ch, nextPref);
      }
    }

    const entries = [];
    for (const it of items) {
      if (it.webkitGetAsEntry) {
        const ent = it.webkitGetAsEntry();
        if (ent) entries.push(ent);
      }
    }
    if (entries.length) {
      for (const ent of entries) await walkEntry(ent, "");
      return result;
    }
    for (const it of items) {
      const f = it.getAsFile && it.getAsFile();
      if (f) result.push({ file: f, relPath: f.webkitRelativePath || f.name });
    }
    return result;
  }

  // Bulk import [{ file, relPath }] of ANY audio format (.wav, .mp3, .ogg, .m4a, .flac, .webm, .aac)
  async function bulkImportAudioItems(items, suggestedPackName = "") {
    const audioItems = items.filter((it) => it && it.file && AUDIO_EXT_RE.test(it.file.name));
    if (!audioItems.length) {
      alert(tr("vp.noAudioFiles"));
      return;
    }

    const pack = await ensureModalPackExists(suggestedPackName);
    if (!pack) return;

    const keepOriginal = $("vpKeepOriginal").checked;
    const autoMatchStock = $("vpAutoMatchStock").checked;
    const defaultCat = catId($("vpDefaultCat").value) || "Personalizzati";
    const dspOpts = { ...getDspOpts(), keepOriginal };

    let okStock = 0, okCustom = 0, failed = 0;
    setBatchProgress(true, 0, tr("vp.preparing", { n: audioItems.length }));

    for (let i = 0; i < audioItems.length; i++) {
      const { file, relPath } = audioItems[i];
      const pct = Math.round(((i + 1) / audioItems.length) * 100);
      setBatchProgress(true, pct, `${i + 1}/${audioItems.length}: ${file.name.slice(0, 26)}`);

      try {
        const ab = await file.arrayBuffer();
        const res = await DSP.prepareImportWav(ab, dspOpts);
        const baseName = file.name.replace(/\.[^.]+$/, "");
        const matchedStock = autoMatchStock ? matchStockTokenId(baseName) : null;

        if (matchedStock) {
          await uploadVoicePackToken(pack, matchedStock, res.wavBuffer);
          state.vpModalTokens.add(matchedStock);
          okStock++;
        } else {
          // Derive category from immediate subfolder if inside a folder tree!
          const parts = String(relPath || file.name).replace(/\\/g, "/").split("/").filter(Boolean);
          let cat = defaultCat;
          if (parts.length >= 3) {
            // e.g. RootFolder/Curve/Destra3.mp3 -> category = "Curve"
            cat = parts[parts.length - 2];
          } else if (parts.length === 2 && !suggestedPackName) {
            cat = parts[0];
          }
          const tokId = sanitizeClipId(baseName) || `Tok_${i + 1}`;
          const label = prettyLabelFromFilename(file.name);
          await uploadVoicePackToken(pack, tokId, res.wavBuffer);
          state.vpModalTokens.add(tokId);
          state.vpModalManifest.tokens[tokId] = { label, cat };
          if (!state.vpModalManifest.categories.includes(cat)) {
            state.vpModalManifest.categories.push(cat);
          }
          okCustom++;
        }
      } catch (err) {
        console.warn("Import fallito per", file.name, err);
        failed++;
      }
    }

    await saveVoicePackManifest(pack, state.vpModalManifest);
    setBatchProgress(false);

    await refreshVoicePacks();
    renderVpCategoryFilter();
    renderVpModalList();
    if (pack === state.voicePack) await loadActivePackDetails();

    setStatus(tr("vp.imported", { pack, n: okCustom + okStock })
      + (okStock ? ", " + tr("vp.recognised", { n: okStock }) : "")
      + (failed ? " (" + tr("vp.errors", { n: failed }) + ")" : "") + "!");
  }

  // ==================== 1-CLICK .ZIP EXPORT & IMPORT ====================

  async function exportVoicePackZip() {
    if (!state.vpModalPack) return alert(tr("vp.selectFirst"));
    const pack = state.vpModalPack;
    const tokens = Array.from(state.vpModalTokens);
    if (!tokens.length) return alert(tr("vp.exportEmpty"));

    const entries = [];
    const manifestObj = normalizeManifest(state.vpModalManifest, pack);
    manifestObj.exportedAt = new Date().toISOString();
    manifestObj.studioVersion = "0.53.0-beta";
    entries.push({
      name: "pack.json",
      data: new TextEncoder().encode(JSON.stringify(manifestObj, null, 2)),
    });

    setBatchProgress(true, 0, tr("vp.exporting", { n: tokens.length }));
    try {
      for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        setBatchProgress(true, Math.round(((i + 1) / tokens.length) * 100), `${tr("vp.packing")} ${i + 1}/${tokens.length}: ${tk}`);
        const r = await fetch(`/api/voicepacks/file?pack=${encodeURIComponent(pack)}&token=${encodeURIComponent(tk)}`);
        if (!r.ok) continue;
        const ab = await r.arrayBuffer();
        entries.push({ name: `${tk}.wav`, data: new Uint8Array(ab) });
      }
      const blob = ZIP.buildZip(entries);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${pack}_VoicePack.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      setStatus(tr("vp.exported", { pack, n: tokens.length, mb: (blob.size / (1024 * 1024)).toFixed(1) }));
    } catch (err) {
      alert(tr("vp.exportError", { error: err.message }));
    } finally {
      setBatchProgress(false);
    }
  }

  async function importVoicePackZip(file) {
    if (!file) return;
    setBatchProgress(true, 5, tr("vp.reading", { name: file.name }));
    try {
      const ab = await file.arrayBuffer();
      const entries = await ZIP.parseZip(ab);
      if (!entries.length) throw new Error(tr("vp.zipEmpty"));

      // Find pack.json anywhere in archive
      let manifest = null;
      for (const e of entries) {
        const base = e.name.split("/").pop().toLowerCase();
        if (base === "pack.json") {
          try { manifest = JSON.parse(new TextDecoder("utf-8").decode(e.data)); } catch {}
          break;
        }
      }

      const defaultPackName = sanitizeClipId(
        (manifest && manifest.name) || file.name.replace(/_?VoicePack\.zip$/i, "").replace(/\.zip$/i, "")
      ) || "Imported_Pack";

      const chosenRaw = prompt(tr("vp.askImportName"), defaultPackName);
      const packName = sanitizeClipId(chosenRaw);
      if (!packName) { setBatchProgress(false); return; }

      await fetch("/api/voicepacks/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: packName }),
      });

      const normManifest = normalizeManifest(manifest || {}, packName);
      const audioEntries = entries.filter((e) => AUDIO_EXT_RE.test(e.name));
      let imported = 0;

      for (let i = 0; i < audioEntries.length; i++) {
        const e = audioEntries[i];
        const fname = e.name.split("/").pop();
        const baseName = fname.replace(/\.[^.]+$/, "");
        const tokId = sanitizeClipId(baseName);
        if (!tokId) continue;
        setBatchProgress(true, Math.round(((i + 1) / Math.max(1, audioEntries.length)) * 100), `${tr("vp.importingZip")} ${i + 1}/${audioEntries.length}: ${fname}`);

        const rawAb = e.data.buffer.slice(e.data.byteOffset, e.data.byteOffset + e.data.byteLength);
        const prep = await DSP.prepareImportWav(rawAb, { keepOriginal: true });
        await uploadVoicePackToken(packName, tokId, prep.wavBuffer, { raw: true }); // a shared pack arrives as its author made it

        if (!T.BY_ID[tokId] && !normManifest.tokens[tokId]) {
          const parts = e.name.replace(/\\/g, "/").split("/").filter(Boolean);
          const cat = parts.length >= 2 ? parts[parts.length - 2] : "Personalizzati";
          normManifest.tokens[tokId] = { label: prettyLabelFromFilename(fname), cat };
          if (!normManifest.categories.includes(cat)) normManifest.categories.push(cat);
        }
        imported++;
      }

      await saveVoicePackManifest(packName, normManifest);

      state.vpModalPack = packName;
      state.voicePack = packName;
      state.missingPackDismissed = "";
      await refreshVoicePacks();
      pushVoiceSettings();
      await loadActivePackDetails();
      if (!$("vpModal").classList.contains("hidden")) {
        await loadVpModalTokens();
      }
      setStatus(tr("vp.zipDone", { pack: packName, n: imported }));
    } catch (err) {
      alert(tr("vp.zipError", { error: err.message }));
    } finally {
      setBatchProgress(false);
    }
  }

  // ==================== WIRE ALL UI CONTROLS ====================

  // Window Topmost, Opacity & HUD Badge
  $("btnTopmost").addEventListener("click", async () => {
    state.topmost = !state.topmost;
    await applyWindowStyle(true);
    await saveUiPrefs();
    setStatus(state.topmost
      ? tr("top.pinned")
      : tr("top.unpinned"));
  });

  $("selOpacity").addEventListener("change", async (e) => {
    state.opacity = Number(e.target.value) || 100;
    await applyWindowStyle(false);
    await saveUiPrefs();
  });

  $("selHudBadge").addEventListener("change", async (e) => {
    state.hudBadgePos = e.target.value || "bl";
    await saveUiPrefs();
    sendCmd({ op: "set_hud_badge", pos: state.hudBadgePos });
    setStatus(tr("top.hudSet", { pos: e.target.options[e.target.selectedIndex].textContent }));
  });

  // Missing Pack Banner buttons
  $("btnBannerImportZip").addEventListener("click", () => $("vpZipImportInput").click());
  $("btnBannerDismiss").addEventListener("click", () => {
    state.missingPackDismissed = state.voicePack;
    checkMissingPackBanner();
  });

  // Voice Mode & Output controls
  document.querySelectorAll("[data-vmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.voiceMode = btn.dataset.vmode;
      renderVoiceControls();
      pushVoiceSettings();
      setStatus(tr("voice.set", { mode: btn.textContent.trim() }));
    });
  });

  $("voicePackSelect").addEventListener("change", async (e) => {
    state.voicePack = e.target.value;
    state.missingPackDismissed = "";
    renderVoiceSummary();
    pushVoiceSettings();
    await loadActivePackDetails();
  });

  $("audioDevSelect").addEventListener("change", (e) => {
    state.audioDeviceId = Number(e.target.value);
    pushVoiceSettings();
  });

  $("customVol").addEventListener("input", (e) => {
    state.customVolume = Number(e.target.value) / 100.0;
    $("customVolVal").textContent = `${e.target.value}%`;
  });
  $("customVol").addEventListener("change", () => pushVoiceSettings());
  $("btnStopAudio").addEventListener("click", () => stopAudioDirect());

  // Full-Note Recording on Composer
  $("btnRecNote").addEventListener("click", (e) => {
    if (!state.notes[state.selectedIdx]) return;
    toggleRecord({ kind: "note" }, e.currentTarget);
  });
  $("btnPlayFullRec").addEventListener("click", () => {
    const n = state.notes[state.selectedIdx];
    if (n && n.custom_audio) playClipsDirect([n.custom_audio], true);
  });
  $("btnClearFullRec").addEventListener("click", () => {
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    pushUndo();
    delete n.custom_audio;
    scheduleLiveSync(false);
    renderAll();
  });

  // Global Custom Phrases Tab controls
  $("btnRecPhrase").addEventListener("click", (e) => toggleRecord({ kind: "phrase" }, e.currentTarget));
  $("btnImportAudio").addEventListener("click", () => $("audioFileImport").click());
  $("audioFileImport").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      $("recStateTxt").textContent = tr("rec.decoding");
      const bytes = await f.arrayBuffer();
      const res = await DSP.prepareImportWav(bytes, getDspOpts());
      const baseName = sanitizeClipId($("clipNameInp").value || f.name.replace(/\.[^.]+$/, ""));
      const id = baseName || ("Import_" + Date.now() % 10000);
      await uploadCustomClip(id, res.wavBuffer);
      $("clipNameInp").value = "";
      $("recStateTxt").textContent = tr("rec.imported", { id, sec: res.durationSec.toFixed(1) });
      await refreshCustomClips();
      playClipsDirect(["custom:" + id], true);
    } catch (err) {
      alert(tr("err.audioImport", { error: err.message }));
      $("recStateTxt").textContent = tr("err.import");
    }
    e.target.value = "";
  });

  ["aiVoiceId", "aiEndpoint", "aiApiKey"].forEach((id) => {
    $(id).addEventListener("change", saveAiConfigLocal);
  });
  $("aiProvider").addEventListener("change", () => {
    aiUrls[aiProvider] = $("aiEndpoint").value.trim() || AI_URL[aiProvider]; // of the provider being left
    showAiUrl();
    saveAiConfigLocal();
  });

  // AI Settings Modal (accessible from Topbar, Voice Packs Studio & Mie Frasi)
  document.querySelectorAll("[data-open-ai]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("aiModal").classList.remove("hidden");
    });
  });
  $("btnCloseAiModal").addEventListener("click", () => {
    saveAiConfigLocal();
    $("aiModal").classList.add("hidden");
  });
  $("btnAiTest").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const text = ($("aiTestText").value || "").trim() || tr("ai.testDefault");
    saveAiConfigLocal();
    btn.disabled = true;
    btn.textContent = tr("ai.generatingShort");
    $("aiTestState").textContent = tr("ai.calling");
    try {
      const res = await DSP.generateAITTS(getAiConfig(), text, getDspOpts());
      const blobUrl = URL.createObjectURL(new Blob([res.wavBuffer], { type: "audio/wav" }));
      const a = new Audio(blobUrl);
      a.onended = () => URL.revokeObjectURL(blobUrl);
      await a.play();
      $("aiTestState").textContent = tr("ai.testOk", { sec: res.durationSec.toFixed(1) });
    } catch (err) {
      $("aiTestState").textContent = tr("err.generic", { error: err.message });
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = tr("ai.test");
    }
  });

  // Always-visible shortcut: the AI card sits below the recorder and can be scrolled out of view on short windows
  $("btnQuickAi").addEventListener("click", () => {
    openCustomTab();
    $("aiCard").scrollIntoView({ block: "nearest" });
    $("aiPromptText").focus({ preventScroll: true });
  });

  $("btnAiGenPhrase").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const text = $("aiPromptText").value.trim();
    if (!text) return alert(tr("ai.noText"));
    saveAiConfigLocal();
    btn.disabled = true;
    btn.textContent = tr("ai.generating");
    try {
      const res = await DSP.generateAITTS(getAiConfig(), text, getDspOpts());
      const id = sanitizeClipId($("clipNameInp").value || text.slice(0, 28)) || ("AI_" + Date.now() % 10000);
      await uploadCustomClip(id, res.wavBuffer);
      $("clipNameInp").value = "";
      $("aiPromptText").value = "";
      await refreshCustomClips();
      playClipsDirect(["custom:" + id], true);
      setStatus(tr("ai.phraseDone", { id, sec: res.durationSec.toFixed(1) }));
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = tr("ai.gen");
    }
  });

  // ==================== VOICE PACKS MODAL CONTROLS ====================

  $("btnVoicePacks").addEventListener("click", openVpModal);
  $("btnCloseVpModal").addEventListener("click", () => $("vpModal").classList.add("hidden"));
  $("vpModalSelect").addEventListener("change", (e) => {
    state.vpModalPack = e.target.value;
    loadVpModalTokens();
  });

  $("vpCatFilter").addEventListener("change", renderVpModalList);
  $("vpShowMissing").addEventListener("change", () => { renderVpCategoryFilter(); renderVpModalList(); });
  $("vpSearch").addEventListener("input", renderVpModalList);

  $("btnCreateVp").addEventListener("click", async () => {
    const name = sanitizeClipId($("vpNewName").value);
    if (!name) return alert(tr("vp.badName"));
    await fetch("/api/voicepacks/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    $("vpNewName").value = "";
    state.vpModalPack = name;
    state.voicePack = name;
    await refreshVoicePacks();
    pushVoiceSettings();
    await loadVpModalTokens();
    await loadActivePackDetails();
  });

  $("btnDeleteVp").addEventListener("click", async () => {
    if (!state.vpModalPack) return;
    if (!confirm(tr("vp.askDelete", { pack: state.vpModalPack }))) return;
    const doomed = state.vpModalPack;
    await fetch(`/api/voicepacks/pack?name=${encodeURIComponent(doomed)}`, { method: "DELETE" });
    if (state.voicePack === doomed) {
      state.voicePack = "";
      pushVoiceSettings();
    }
    state.vpModalPack = "";
    await refreshVoicePacks();
    await loadVpModalTokens();
    await loadActivePackDetails();
    setStatus(tr("vp.deleted", { pack: doomed }));
  });

  $("btnOpenVpFolder").addEventListener("click", () => {
    const url = state.vpModalPack
      ? `/api/open_folder?target=voicepacks&pack=${encodeURIComponent(state.vpModalPack)}`
      : "/api/open_folder?target=voicepacks";
    fetch(url, { method: "POST" }).catch(() => {});
  });

  $("btnExportVpZip").addEventListener("click", exportVoicePackZip);
  $("btnImportVpZip").addEventListener("click", () => $("vpZipImportInput").click());
  $("vpZipImportInput").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (f) await importVoicePackZip(f);
    e.target.value = "";
  });

  // Bulk Files & Folder Import buttons + Drag & Drop Zone
  $("btnVpBulkFiles").addEventListener("click", () => $("vpBulkFilesInput").click());
  $("btnVpBulkFolder").addEventListener("click", () => $("vpBulkFolderInput").click());

  $("vpBulkFilesInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length) {
      await bulkImportAudioItems(files.map((file) => ({ file, relPath: file.name })));
    }
    e.target.value = "";
  });

  $("vpBulkFolderInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length) {
      const rootName = (files[0].webkitRelativePath || "").split("/")[0] || "";
      await bulkImportAudioItems(
        files.map((file) => ({ file, relPath: file.webkitRelativePath || file.name })),
        rootName
      );
    }
    e.target.value = "";
  });

  const dropZone = $("vpDropZone");
  dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("drag-over"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
  dropZone.addEventListener("drop", async (e) => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    const items = await collectDroppedFiles(e.dataTransfer.items || []);
    if (items.length === 1 && /\.zip$/i.test(items[0].file.name)) {
      await importVoicePackZip(items[0].file);
      return;
    }
    const firstParts = (items[0] && items[0].relPath || "").split("/");
    const suggested = firstParts.length > 1 ? firstParts[0] : "";
    await bulkImportAudioItems(items, suggested);
  });

  // Single token import handler (used by both Stock and Custom rows + Quick Add File button)
  $("vpSingleAudioImport").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    const target = singleImportTarget;
    singleImportTarget = null;
    e.target.value = "";
    if (!f || !target) return;
    try {
      const ab = await f.arrayBuffer();
      const keepOriginal = $("vpKeepOriginal").checked;
      const res = await DSP.prepareImportWav(ab, { ...getDspOpts(), keepOriginal });
      await uploadVoicePackToken(target.pack, target.tokenId, res.wavBuffer);
      state.vpModalTokens.add(target.tokenId);
      if (target.isCustom) {
        const cat = (target.cat || "Personalizzati").trim() || "Personalizzati";
        state.vpModalManifest.tokens[target.tokenId] = { label: target.label || prettyLabelFromFilename(f.name), cat };
        if (!state.vpModalManifest.categories.includes(cat)) state.vpModalManifest.categories.push(cat);
        await saveVoicePackManifest(target.pack, state.vpModalManifest);
        $("vpCustomLabelInp").value = "";
      }
      renderVpCategoryFilter();
      renderVpModalList();
      await refreshVoicePacks();
      if (target.pack === state.voicePack) await loadActivePackDetails();
      playClipsDirect([`pack:${target.pack}/${target.tokenId}`], true);
      setStatus(tr("vp.importedOne", { id: target.tokenId, pack: target.pack }));
    } catch (err) {
      alert(tr("err.audioFile", { error: err.message }));
    }
  });

  // Quick Add Custom Token inside Voice Pack modal
  async function getNewCustomTarget() {
    const pack = await ensureModalPackExists();
    if (!pack) return null;
    const label = ($("vpCustomLabelInp").value || "").trim();
    if (!label) { alert(tr("vp.tokenFirst")); return null; }
    const tokenId = sanitizeClipId(label);
    if (!tokenId) { alert(tr("vp.badToken")); return null; }
    const cat = catId($("vpCustomCatInp").value) || "Personalizzati";
    return { pack, tokenId, label, cat };
  }

  $("btnVpCustomRec").addEventListener("click", async (e) => {
    if (recorder.recording) { toggleRecord({}, e.currentTarget); return; }
    const t = await getNewCustomTarget();
    if (!t) return;
    toggleRecord({ kind: "vp_custom", tokenId: t.tokenId, label: t.label, cat: t.cat }, e.currentTarget);
  });

  $("btnVpCustomFile").addEventListener("click", async () => {
    const t = await getNewCustomTarget();
    if (!t) return;
    singleImportTarget = { pack: t.pack, tokenId: t.tokenId, isCustom: true, label: t.label, cat: t.cat };
    $("vpSingleAudioImport").click();
  });

  $("btnVpCustomAi").addEventListener("click", async (e) => {
    const t = await getNewCustomTarget();
    if (!t) return;
    const b = e.currentTarget;
    b.disabled = true; b.textContent = "…";
    try {
      const res = await DSP.generateAITTS(getAiConfig(), t.label, getDspOpts());
      await uploadVoicePackToken(t.pack, t.tokenId, res.wavBuffer);
      state.vpModalTokens.add(t.tokenId);
      state.vpModalManifest.tokens[t.tokenId] = { label: t.label, cat: t.cat };
      if (!state.vpModalManifest.categories.includes(t.cat)) state.vpModalManifest.categories.push(t.cat);
      await saveVoicePackManifest(t.pack, state.vpModalManifest);
      $("vpCustomLabelInp").value = "";
      renderVpCategoryFilter();
      renderVpModalList();
      await refreshVoicePacks();
      if (t.pack === state.voicePack) await loadActivePackDetails();
      playClipsDirect([`pack:${t.pack}/${t.tokenId}`], true);
      setStatus(tr("ai.tokenDone", { label: t.label, pack: t.pack }));
    } catch (err) { alert(err.message); }
    finally { b.disabled = false; b.textContent = "✨ AI"; }
  });

  // Batch AI Generation for missing Stock 126 tokens
  $("btnVpAiBatch").addEventListener("click", async (e) => {
    if (!state.vpModalPack) return;
    const missing = getVpMissingStock();
    if (!missing.length) return alert(tr("vp.allPresent"));
    if (!confirm(tr("vp.askBatch", { n: missing.length, pack: state.vpModalPack }))) return;

    const btn = e.currentTarget;
    btn.disabled = true;
    let okCount = 0;
    try {
      for (const tk of missing) {
        btn.textContent = `AI ${okCount + 1}/${missing.length}...`;
        const phrase = T.getLabel(tk.id, state.invertedScale);
        const res = await DSP.generateAITTS(getAiConfig(), phrase, getDspOpts());
        await uploadVoicePackToken(state.vpModalPack, tk.id, res.wavBuffer);
        state.vpModalTokens.add(tk.id);
        okCount++;
        renderVpModalList();
      }
      renderVpCategoryFilter();
      await refreshVoicePacks();
      if (state.vpModalPack === state.voicePack) await loadActivePackDetails();
      setStatus(tr("vp.batchDone", { n: okCount, pack: state.vpModalPack }));
    } catch (err) {
      alert(tr("vp.batchStopped", { n: okCount, error: err.message }));
    } finally {
      btn.disabled = false;
      btn.textContent = tr("vp.aiBatch");
    }
  });

  // ==================== MAP, RECCE & NOTES CONTROLS ====================

  $("btnFit").addEventListener("click", () => map.fitStage());
  $("btnFollow").addEventListener("click", (e) => {
    map.followLive = !map.followLive;
    e.target.classList.toggle("active-toggle", map.followLive);
  });
  $("btnXray").addEventListener("click", (e) => {
    map.showAllCallouts = !map.showAllCallouts;
    e.target.classList.toggle("active-toggle", map.showAllCallouts);
  });

  $("btnBookmarks").addEventListener("click", () => {
    if ($("bmPanel").classList.contains("hidden")) openBookmarks(state.selBookmark);
    else { $("bmPanel").classList.add("hidden"); renderBookmarks(); }
  });
  $("btnBmClose").addEventListener("click", () => { $("bmPanel").classList.add("hidden"); renderBookmarks(); });
  $("bmMic").addEventListener("change", (e) => { state.recDevice = e.target.value; saveUiPrefs(); });
  $("btnBmMicTest").addEventListener("click", (e) => testRecDevice(e.currentTarget));
  $("btnBmAdd").addEventListener("click", () => {
    bmFocusNew = true;
    sendCmd({ op: "bm_add" }); // the mod knows where the car or the camera is
  });
  $("btnBmClear").addEventListener("click", () => {
    if (!confirm(tr("bm.askClear", { n: state.bookmarks.length }))) return;
    for (const t of bmTyping.values()) clearTimeout(t.timer);
    bmTyping.clear();
    state.bookmarks = [];
    sendCmd({ op: "clear_bookmarks" });
    renderBookmarks();
  });

  $("simSpeed").addEventListener("input", (e) => {
    speedDragging = true;
    state.timingSpeed = Number(e.target.value);
    renderTimingSpeed(state.timingSpeed);
    renderNotesList();
    updateCalloutStrip();
  });
  $("simSpeed").addEventListener("change", (e) => {
    speedDragging = false;
    state.timingSpeed = Number(e.target.value);
    renderVoiceControls();
    pushVoiceSettings();
  });

  document.querySelectorAll("[data-timing]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.timingMode = btn.dataset.timing;
      renderVoiceControls();
      pushVoiceSettings();
      renderNotesList();
      updateCalloutStrip();
    });
  });

  document.querySelectorAll("[data-cam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-cam]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      sendCmd({ op: "cam_mode", mode: btn.dataset.cam });
    });
  });

  $("btnStepM50").addEventListener("click", () => sendCmd({ op: "move", delta: -50 }));
  $("btnStepM10").addEventListener("click", () => sendCmd({ op: "move", delta: -10 }));
  $("btnStepP10").addEventListener("click", () => sendCmd({ op: "move", delta: 10 }));
  $("btnStepP50").addEventListener("click", () => sendCmd({ op: "move", delta: 50 }));

  let autoFlying = false;
  let flyAskedAt = 0; // just pressed: the game needs a moment to answer
  function setAutoFlying(on) {
    autoFlying = on;
    $("btnAutoFly").textContent = on ? tr("dock.pause") : tr("dock.fly");
    $("btnAutoFly").classList.toggle("btn-warn", on);
  }
  function getFlySpeed() {
    const v = Number($("flySpeedInput").value);
    return Math.max(5, Math.min(250, Number.isFinite(v) ? Math.round(v) : 55));
  }
  function setFlySpeed(val) {
    const clamped = Math.max(5, Math.min(250, Math.round(val)));
    $("flySpeedInput").value = String(clamped);
    // Sync preset select if it matches one of the presets
    const presets = ["30", "55", "85", "120"];
    if (presets.includes(String(clamped))) $("flySpeed").value = String(clamped);
    if (autoFlying) {
      sendCmd({ op: "auto_fly", speed_kmh: clamped });
      setStatus(tr("dock.flying", { kmh: clamped }));
    }
  }

  $("btnAutoFly").addEventListener("click", () => {
    setAutoFlying(!autoFlying);
    flyAskedAt = Date.now();
    sendCmd({ op: "auto_fly", speed_kmh: autoFlying ? getFlySpeed() : 0 });
  });
  $("flySpeed").addEventListener("change", () => {
    setFlySpeed(Number($("flySpeed").value) || 55);
  });
  $("flySpeedInput").addEventListener("change", () => {
    setFlySpeed(getFlySpeed());
  });
  $("btnFlySlower").addEventListener("click", (e) => {
    setFlySpeed(getFlySpeed() - (e.shiftKey ? 1 : 5));
  });
  $("btnFlyFaster").addEventListener("click", (e) => {
    setFlySpeed(getFlySpeed() + (e.shiftKey ? 1 : 5));
  });

  $("btnExitRecce").addEventListener("click", () => {
    setAutoFlying(false);
    flyAskedAt = Date.now();
    sendCmd({ op: "exit_recce" });
  });

  $("btnAddHere").addEventListener("click", () => {
    addNoteAt(liveDistance() || 0);
  });

  $("btnFollowNotes").addEventListener("click", () => setFollowNotes(!followNotes));
  $("btnFollowNotes").classList.toggle("active-toggle", followNotes);
  for (const type of ["pointerdown", "wheel", "touchmove", "keydown"]) {
    document.querySelector(".studio-pane").addEventListener(type, () => { touchedAt = Date.now(); }, { passive: true, capture: true });
  }

  $("btnInsertGap").addEventListener("click", () => {
    const id = $("btnInsertGap").dataset.distId;
    const at = Number($("btnInsertGap").dataset.gapAt);
    const len = Number($("btnInsertGap").dataset.gapLen);
    if (!id) return;
    pushUndo();
    const note = { at, len, tokens: [id], link: false, desc: "" };
    state.notes.push(note);
    state.notes.sort((a, b) => a.at - b.at);
    state.selectedIdx = state.notes.indexOf(note);
    scheduleLiveSync(false);
    renderAll();
  });

  // NEW v0.42: Clear all notes on stage (with Undo & safe 0-note sync)
  $("btnClearAllNotes").addEventListener("click", () => {
    if (!state.notes.length) return;
    if (!confirm(tr("notes.askClear", { n: state.notes.length }))) return;
    pushUndo();
    state.notes = [];
    state.selectedIdx = -1;
    scheduleLiveSync(true);
    renderAll();
    setStatus(tr("notes.cleared"));
  });

  document.querySelectorAll("[data-nudge-at]").forEach((b) => {
    b.addEventListener("click", () => {
      const n = state.notes[state.selectedIdx];
      if (!n) return;
      pushUndo();
      n.at = Math.max(0, Math.round((n.at || 0) + Number(b.dataset.nudgeAt)));
      sortNotesKeepingSelection();
      scheduleLiveSync(false);
      renderAll();
    });
  });

  document.querySelectorAll("[data-nudge-len]").forEach((b) => {
    b.addEventListener("click", () => {
      const n = state.notes[state.selectedIdx];
      if (!n) return;
      pushUndo();
      n.len = Math.max(10, Math.round((n.len || 40) + Number(b.dataset.nudgeLen)));
      scheduleLiveSync(false);
      renderAll();
    });
  });

  $("inpAt").addEventListener("change", (e) => {
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    pushUndo();
    n.at = Math.max(0, Number(e.target.value) || 0);
    sortNotesKeepingSelection();
    scheduleLiveSync(false);
    renderAll();
  });

  $("inpLen").addEventListener("change", (e) => {
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    pushUndo();
    n.len = Math.max(10, Number(e.target.value) || 40);
    scheduleLiveSync(false);
    renderAll();
  });

  $("btnSnapHere").addEventListener("click", () => {
    const n = state.notes[state.selectedIdx];
    const d = liveDistance();
    if (!n || typeof d !== "number") return;
    pushUndo();
    n.at = Math.max(0, Math.round(d));
    sortNotesKeepingSelection();
    scheduleLiveSync(false);
    renderAll();
  });

  $("chkLink").addEventListener("change", (e) => {
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    pushUndo();
    n.link = e.target.checked;
    scheduleLiveSync(false);
  });

  $("btnPlayOne").addEventListener("click", () => {
    if (state.selectedIdx < 0) return;
    sendCmd({ op: "play_note", idx: state.selectedIdx + 1, notes: state.notes });
    setStatus(tr("play.note", { mode: curMode().name }));
  });

  $("btnPlaySeq").addEventListener("click", () => {
    if (state.selectedIdx < 0) return;
    const s = Math.max(1, state.selectedIdx);
    const e = Math.min(state.notes.length, state.selectedIdx + 2);
    sendCmd({ op: "play_range", start_idx: s, end_idx: e, notes: state.notes });
    setStatus(tr("play.section", { from: s, to: e, mode: curMode().name }));
  });

  $("btnClearTokens").addEventListener("click", () => {
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    pushUndo();
    n.tokens = [];
    scheduleLiveSync(false);
    renderAll();
  });

  $("btnDupNote").addEventListener("click", () => {
    const n = state.notes[state.selectedIdx];
    if (!n) return;
    addNoteAt((n.at || 0) + 25, n.tokens || []);
  });

  $("btnDelNote").addEventListener("click", () => {
    if (state.selectedIdx < 0 || !state.notes[state.selectedIdx]) return;
    pushUndo();
    state.notes.splice(state.selectedIdx, 1);
    state.selectedIdx = state.notes.length ? Math.max(0, Math.min(state.selectedIdx, state.notes.length - 1)) : -1;
    scheduleLiveSync(false);
    renderAll();
  });

  $("btnRestoreOne").addEventListener("click", () => {
    const n = state.notes[state.selectedIdx];
    const stock = findStockMatch(n);
    if (!n || !stock) return;
    pushUndo();
    n.tokens = [...(stock.tokens || [])];
    n.len = stock.len || 40;
    n.at = stock.at || n.at;
    delete n.custom_audio;
    scheduleLiveSync(false);
    renderAll();
  });

  $("btnRestoreAll").addEventListener("click", () => {
    if (!confirm(tr("notes.askRestore"))) return;
    cancelLiveSync();
    sendCmd({ op: "restore_stock" });
  });

  $("btnApply").addEventListener("click", () => {
    cancelLiveSync();
    pushVoiceSettings();
    sendCmd({ op: "sync_notes", notes: state.notes, apply_now: true });
    setStatus(tr("top.applied"));
  });

  $("btnSave").addEventListener("click", () => {
    let target = state.activeProfile;
    if (!target || target === "Stock") {
      target = prompt(tr("profile.askSave"), tr("vp.myVoice"));
      if (!target) return;
    }
    saveProfileAs(target);
    setStatus(tr("profile.saved", { name: target, mode: curMode().name }));
  });

  function saveProfileAs(name) {
    state.activeProfile = name;
    if (!state.profiles.includes(name)) state.profiles.push(name);
    cancelLiveSync();
    setUnsaved(false);
    sendCmd({
      op: "save_profile",
      profile: name,
      notes: state.notes,
      voice_mode: state.voiceMode,
      voice_pack: state.voicePack,
      timing_mode: state.timingMode,
      timing_speed_kmh: state.timingSpeed,
      custom_volume: state.customVolume,
      audio_device_id: state.audioDeviceId,
    });
    renderProfiles();
  }

  $("profileSelect").addEventListener("change", (e) => {
    const p = e.target.value;
    const cur = state.activeProfile === "Stock" ? tr("profile.stock") : state.activeProfile;
    if (state.unsaved && !confirm(tr("profile.askSwitch", { name: cur }))) {
      e.target.value = state.activeProfile;
      return;
    }
    cancelLiveSync();
    setUnsaved(false);
    state.activeProfile = p;
    sendCmd({ op: "load_profile", profile: p });
    setStatus(tr("profile.loading", { name: p }));
  });

  $("btnNewProfile").addEventListener("click", () => {
    const name = prompt(tr("profile.askNew"));
    if (!name || !name.trim() || name.trim() === "Stock") return;
    saveProfileAs(name.trim());
  });

  $("btnDelProfile").addEventListener("click", async () => {
    if (!state.tableName || state.activeProfile === "Stock") return;
    if (!confirm(tr("profile.askDelete", { name: state.activeProfile }))) return;
    const r = await fetch(`/api/profiles?table=${encodeURIComponent(state.tableName)}&name=${encodeURIComponent(state.activeProfile)}`, { method: "DELETE" });
    const d = await r.json();
    state.profiles = d.profiles || ["Stock"];
    state.activeProfile = "Stock";
    cancelLiveSync();
    sendCmd({ op: "restore_stock" });
    renderProfiles();
  });

  $("btnExport").addEventListener("click", () => {
    const payload = {
      version: "0.53.0-beta",
      table: state.tableName,
      profile: state.activeProfile,
      voice_mode: state.voiceMode,
      voice_pack: state.voicePack,
      timing_mode: state.timingMode,
      timing_speed_kmh: state.timingSpeed,
      notes: state.notes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.tableName || "pacenotes"}_${state.activeProfile}_v05.json`;
    a.click();
  });

  $("btnImport").addEventListener("click", () => $("fileImport").click());
  $("fileImport").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.notes)) throw new Error(tr("import.noNotes"));
      if (data.table && state.tableName && data.table !== state.tableName
        && !confirm(tr("import.otherStage", { file: data.table, here: state.tableName }))) {
        e.target.value = "";
        setStatus(tr("import.cancelled"));
        return;
      }
      pushUndo();
      state.notes = canonNotes(data.notes);
      if (data.voice_mode) state.voiceMode = data.voice_mode;
      if (typeof data.voice_pack === "string") state.voicePack = data.voice_pack;
      if (data.timing_mode) state.timingMode = data.timing_mode;
      if (data.timing_speed_kmh) state.timingSpeed = data.timing_speed_kmh;
      state.missingPackDismissed = "";
      state.selectedIdx = state.notes.length ? 0 : -1;
      pushVoiceSettings();
      scheduleLiveSync(true);
      await loadActivePackDetails();
      renderAll();
      setStatus(tr("import.done", { n: state.notes.length, name: f.name }));
    } catch (err) {
      alert(tr("import.badJson", { error: err.message }));
    }
    e.target.value = "";
  });

  // ==================== SHORTCUTS ON WHEELS AND OTHER DEVICES ====================
  // The mod reads the devices and keeps the choices (buttons.json): they work with this window closed too

  let btnListening = "", btnNext = "";
  const HAT_ARROWS = ["↑", "→", "↓", "←"];
  const btnRows = () => [...document.querySelectorAll("[data-btn-row]")];

  function buttonName(b) {
    const which = b.code < 128 ? tr("btns.number", { n: b.code + 1 }) : tr("btns.hat", { dir: HAT_ARROWS[(b.code - 128) % 4] });
    return `${b.device} · ${which}${b.online ? "" : ` (${tr("btns.offline")})`}`;
  }

  async function renderButtons() {
    let all = {};
    try { all = (await (await fetch("/api/buttons")).json()).buttons || {}; } catch {}
    for (const row of btnRows()) {
      const id = row.dataset.btnRow, b = all[id], listening = btnListening === id;
      const dev = row.querySelector("[data-btn-dev]");
      dev.textContent = listening ? tr("btns.press") : b ? buttonName(b) : tr("btns.none");
      dev.title = b && !listening ? dev.textContent : "";
      dev.classList.toggle("off", !listening && !(b && b.online));
      row.classList.toggle("listening", listening);
      row.querySelector("[data-btn-assign]").textContent = tr(listening ? "btns.cancel" : "btns.assign");
      row.querySelector("[data-btn-clear]").disabled = listening || !b;
    }
  }

  async function assignButton(id) {
    if (btnListening) { // a second click cancels, a click on another row moves there
      btnNext = btnListening === id ? "" : id;
      await fetch("/api/buttons/cancel", { method: "POST" }).catch(() => {});
      return;
    }
    btnListening = id;
    $("btnsState").textContent = tr("btns.note");
    renderButtons();
    let result = "error";
    try { result = (await (await fetch(`/api/buttons/learn?action=${id}`, { method: "POST" })).json()).result || "error"; } catch {}
    btnListening = "";
    if (result !== "ok" && result !== "cancelled") $("btnsState").textContent = tr(result === "timeout" ? "btns.timeout" : result === "busy" ? "btns.busy" : "btns.error");
    await renderButtons();
    if (btnNext) { const next = btnNext; btnNext = ""; assignButton(next); }
  }

  for (const row of btnRows()) {
    row.querySelector("[data-btn-assign]").addEventListener("click", () => assignButton(row.dataset.btnRow));
    row.querySelector("[data-btn-clear]").addEventListener("click", async () => {
      await fetch(`/api/buttons?action=${row.dataset.btnRow}`, { method: "DELETE" }).catch(() => {});
      renderButtons();
    });
  }
  $("btnButtons").addEventListener("click", () => { $("btnsModal").classList.remove("hidden"); renderButtons(); });
  $("btnCloseBtns").addEventListener("click", () => {
    if (btnListening) assignButton(btnListening);
    $("btnsModal").classList.add("hidden");
  });

  $("btnTablet").addEventListener("click", () => {
    const url = state.lanUrl || window.location.href;
    navigator.clipboard && navigator.clipboard.writeText(url).catch(() => {});
    alert(tr("top.tabletMsg", { url }));
  });

  $("searchScope").addEventListener("change", (e) => setSearchScope(e.target.value));

  $("tokenSearch").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderPalette();
  });

  $("btnScaleToggle").addEventListener("click", () => {
    state.invertedScale = !state.invertedScale;
    $("btnScaleToggle").textContent = state.invertedScale ? tr("pal.scaleUp") : tr("pal.scaleDown");
    renderPalette();
    renderAll();
  });

  function doUndo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(deepClone(state.notes));
    state.notes = state.undoStack.pop();
    state.selectedIdx = state.notes.length ? Math.max(0, Math.min(state.selectedIdx, state.notes.length - 1)) : -1;
    updateUndoButtons();
    scheduleLiveSync(false);
    renderAll();
  }
  function doRedo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(deepClone(state.notes));
    state.notes = state.redoStack.pop();
    state.selectedIdx = state.notes.length ? Math.max(0, Math.min(state.selectedIdx, state.notes.length - 1)) : -1;
    updateUndoButtons();
    scheduleLiveSync(false);
    renderAll();
  }
  $("btnUndo").addEventListener("click", doUndo);
  $("btnRedo").addEventListener("click", doRedo);

  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
    if (e.ctrlKey && e.key.toLowerCase() === "z") { e.preventDefault(); doUndo(); }
    else if (e.ctrlKey && e.key.toLowerCase() === "y") { e.preventDefault(); doRedo(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); selectNote(state.selectedIdx + 1, true, true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); selectNote(state.selectedIdx - 1, true, true); }
  });

  // ==================== AUTOMATIC NOTES (autonotes.js, autonotes_ui.js) ====================

  const autoNotes = window.initAutoNotesUI({ state, map, setStatus, sendCmd, pushUndo, scheduleLiveSync, renderAll, editActivePack, escapeHtml });

  // ==================== LANGUAGE ====================

  // Errors of the recorder (studio_v05.dll), in English there
  const REC_ERRORS = {
    "the chosen microphone is not connected": "recErr.unplugged",
    "microphone not available": "recErr.unavailable",
    "recording too short": "recErr.short",
    "the microphone heard nothing": "recErr.silent",
    "file not saved": "recErr.notSaved",
    "recording not started": "recErr.notStarted",
    "a recording is already running": "recErr.running",
    "no answer from the microphone": "recErr.noAnswer",
    "the previous recording is still running": "recErr.previous",
  };
  const recError = (msg) => (REC_ERRORS[msg] ? tr(REC_ERRORS[msg]) : msg);

  // Messages of the mod (studio_core_v05.lua, C.say): key and values, plus the English text
  function modStatus(st) {
    if (!st.status_key || !I18N.has(st.status_key)) return st.status;
    const a = { ...(st.status_args || {}) };
    if (a.mode && MODES[a.mode]) a.mode = MODES[a.mode].name;
    if (a.error) a.error = recError(a.error);
    if (Array.isArray(a.tokens)) a.tokens = T.formatTokens(a.tokens.map(T.canon), state.invertedScale);
    return tr(st.status_key, a);
  }

  I18N.onBeforeChange(() => {
    if (state.undoStack.length && !confirm(tr("lang.confirm"))) return false;
    if (syncTimer !== null) { // an edit not sent yet must not be lost with the reload
      cancelLiveSync();
      sendCmd({ op: "sync_notes", notes: state.notes, apply_now: false });
    }
    return true;
  });

  // ==================== SSE CONNECTION TO studio_v05.dll ====================

  // The game may write a token in another case (AND for And)
  const canonNotes = (notes) => (notes || []).map((n) => ({ ...n, tokens: (n.tokens || []).map(T.canon) }));

  function setConnected(on) {
    state.connected = on;
    const badge = $("connBadge");
    badge.textContent = on ? "LIVE" : "OFFLINE";
    badge.title = on ? tr("top.connected") : tr("top.waiting");
    badge.className = "badge " + (on ? "badge-on" : "badge-off");
  }

  function connectSSE() {
    const es = new EventSource("/api/events");
    es.addEventListener("stage", async (ev) => {
      const st = JSON.parse(ev.data);
      const changedStage = st.table_name !== state.tableName;
      const prevPack = state.voicePack;

      state.tableName = st.table_name || null;
      state.spline = st.spline || [];
      if (changedStage) cancelLiveSync();
      if (syncTimer === null) { // otherwise an edit made here has not left yet: it is newer than these notes
        state.notes = canonNotes(st.notes);
        setUnsaved(!!st.unsaved);
      }
      if (!st.dirty) gameAts = (st.notes || []).map((n) => n.at || 0);
      state.stockNotes = canonNotes(st.stock_notes);
      receiveBookmarks(st.bookmarks || [], changedStage);
      state.profiles = st.profiles || ["Stock"];
      state.activeProfile = st.active_profile || "Stock";
      if (st.voice_mode) state.voiceMode = st.voice_mode;
      if (typeof st.voice_pack === "string") state.voicePack = st.voice_pack;
      if (st.timing_mode) state.timingMode = st.timing_mode;
      if (typeof st.timing_speed_kmh === "number" && !speedDragging) state.timingSpeed = st.timing_speed_kmh;
      if (typeof st.custom_volume === "number") state.customVolume = st.custom_volume;
      if (typeof st.audio_device_id === "number") state.audioDeviceId = st.audio_device_id;
      if (typeof st.hud_badge_pos === "string") {
        state.hudBadgePos = st.hud_badge_pos;
        $("selHudBadge").value = state.hudBadgePos;
      }

      if (changedStage) {
        touchedAt = 0;
        state.selectedIdx = state.notes.length ? 0 : -1;
        state.undoStack = [];
        state.redoStack = [];
        updateUndoButtons();
      } else {
        state.selectedIdx = state.notes.length ? Math.max(0, Math.min(state.selectedIdx, state.notes.length - 1)) : -1;
      }
      $("stageName").textContent = state.tableName || tr("top.noStage");
      if (st.status) setStatus(modStatus(st));

      if (state.voicePack !== prevPack) {
        state.missingPackDismissed = "";
        await loadActivePackDetails();
      } else {
        checkMissingPackBanner();
      }
      renderAll();
      autoNotes.onStage(st.geo, changedStage);
    });

    es.addEventListener("live", (ev) => {
      const lv = JSON.parse(ev.data);
      state.live = lv;
      setConnected(!!lv.connected);
      // The game stops the flight by itself (moved by hand, end of the stage) or may already be flying
      const flying = lv.auto_fly_kmh > 0;
      if (flying !== autoFlying && Date.now() - flyAskedAt > 1200) setAutoFlying(flying);

      const m = lv.recce_active ? lv.recce_m : lv.car_m;
      const tag = lv.recce_active ? `${tr("live.camera")} (${lv.cam_mode || "hood"})` : tr("live.car");
      const spd = lv.recce_active && lv.auto_fly_kmh > 0 ? ` · ${tr("live.fly")} ${lv.auto_fly_kmh} km/h` : (!lv.recce_active && lv.speed_kmh ? ` · ${Math.round(lv.speed_kmh)} km/h` : "");
      $("liveTelemetry").textContent = typeof m === "number" ? `${tag}: ${Math.round(m)} m${spd}` : `${tag}: — m`;
      map.setLive(lv);
      updateMoving(lv);
      updateLiveRows();
    });

    es.addEventListener("heartbeat", () => setConnected(false));
    // The server lives inside the game: closing it breaks the line (the browser retries by itself)
    es.addEventListener("error", () => setConnected(false));
  }

  // ==================== BOOT ====================

  (async function boot() {
    loadAiConfigLocal();
    initLevelControls();
    try { state.searchScope = localStorage.getItem("acr_v04_search_scope") || "all"; } catch {}
    fetch("/api/info").then((r) => r.json()).then((info) => { state.lanUrl = info.lanUrl; }).catch(() => {});
    await loadUiPrefs();
    await refreshAudioDevices();
    await refreshCustomClips();
    await refreshVoicePacks();
    await loadActivePackDetails();
    renderPalette();
    connectSSE();
    sendCmd({ op: "request_stage" });
  })();
})();
