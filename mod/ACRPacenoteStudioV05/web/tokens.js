// ACR Pacenote Studio v0.53 — Complete 126-token catalog + Universal Voice Pack Custom:* support + Quick Macros

window.PACENOTE_TOKENS = (() => {
  const I = window.I18N;
  const CATEGORIES = [
    {
      id: "curve",
      label: "Curve",
      icon: "↱",
      tokens: [
        { id: "Left6", label: "SX 6", inv: "SX 1", icon: "↖", sev: "green", dur: 0.55 },
        { id: "Left5", label: "SX 5", inv: "SX 2", icon: "↖", sev: "yellow", dur: 0.55 },
        { id: "Left4", label: "SX 4", inv: "SX 3", icon: "↰", sev: "yellow", dur: 0.55 },
        { id: "Left3", label: "SX 3", inv: "SX 4", icon: "↰", sev: "orange", dur: 0.55 },
        { id: "Left2", label: "SX 2", inv: "SX 5", icon: "⮢", sev: "orange", dur: 0.55 },
        { id: "Left1", label: "SX 1", inv: "SX 6", icon: "⮢", sev: "red", dur: 0.55 },
        { id: "LeftFlat", label: "SX Piena", icon: "↑", sev: "green", dur: 0.65 },
        { id: "LeftKink", label: "Piega SX", icon: "↖", sev: "green", dur: 0.6 },
        { id: "LeftSquare", label: "SX 90°", icon: "⬏", sev: "red", dur: 0.65 },
        { id: "LeftOpenHP", label: "Torn. Largo SX", icon: "↶", sev: "red", dur: 0.85 },
        { id: "LeftHP", label: "Tornante SX", icon: "↶", sev: "red", dur: 0.75 },
        { id: "LeftAcuteHP", label: "Torn. Stretto SX", icon: "↶", sev: "red", dur: 0.9 },

        { id: "Right6", label: "DX 6", inv: "DX 1", icon: "↗", sev: "green", dur: 0.55 },
        { id: "Right5", label: "DX 5", inv: "DX 2", icon: "↗", sev: "yellow", dur: 0.55 },
        { id: "Right4", label: "DX 4", inv: "DX 3", icon: "↱", sev: "yellow", dur: 0.55 },
        { id: "Right3", label: "DX 3", inv: "DX 4", icon: "↱", sev: "orange", dur: 0.55 },
        { id: "Right2", label: "DX 2", inv: "DX 5", icon: "⮣", sev: "orange", dur: 0.55 },
        { id: "Right1", label: "DX 1", inv: "DX 6", icon: "⮣", sev: "red", dur: 0.55 },
        { id: "RightFlat", label: "DX Piena", icon: "↑", sev: "green", dur: 0.65 },
        { id: "RightKink", label: "Piega DX", icon: "↗", sev: "green", dur: 0.6 },
        { id: "RightSquare", label: "DX 90°", icon: "⬐", sev: "red", dur: 0.65 },
        { id: "RightOpenHP", label: "Torn. Largo DX", icon: "↷", sev: "red", dur: 0.85 },
        { id: "RightHP", label: "Tornante DX", icon: "↷", sev: "red", dur: 0.75 },
        { id: "RightAcuteHP", label: "Torn. Stretto DX", icon: "↷", sev: "red", dur: 0.9 },

        { id: "Kinks", label: "S / Pieghe", icon: "∿", sev: "green", dur: 0.55 },
        { id: "KinksStartingLeft", label: "Pieghe da SX", icon: "∿", sev: "green", dur: 0.8 },
        { id: "KinksStartingRight", label: "Pieghe da DX", icon: "∿", sev: "green", dur: 0.8 },
        { id: "RightChicane", label: "Chicane DX", icon: "⚡", sev: "red", dur: 0.75 },
        { id: "RightChicaneEntry", label: "Ingr. Chicane DX", icon: "⚡", sev: "red", dur: 0.85 },
        { id: "GoLeft", label: "Vai SX", icon: "←", sev: "cyan", dur: 0.5 },
        { id: "GoRight", label: "Vai DX", icon: "→", sev: "cyan", dur: 0.5 },
        { id: "GoStraight", label: "Vai Dritto", icon: "↑", sev: "cyan", dur: 0.55 },
      ],
    },
    {
      id: "dist",
      label: "Distanze",
      icon: "↔",
      tokens: [
        { id: "Dist40", label: "40", m: 40, sev: "cyan", dur: 0.45 },
        { id: "Dist50", label: "50", m: 50, sev: "cyan", dur: 0.45 },
        { id: "Dist60", label: "60", m: 60, sev: "cyan", dur: 0.45 },
        { id: "Dist70", label: "70", m: 70, sev: "cyan", dur: 0.45 },
        { id: "Dist80", label: "80", m: 80, sev: "cyan", dur: 0.45 },
        { id: "Dist90", label: "90", m: 90, sev: "cyan", dur: 0.45 },
        { id: "Dist100", label: "100", m: 100, sev: "cyan", dur: 0.45 },
        { id: "Dist130", label: "130", m: 130, sev: "cyan", dur: 0.55 },
        { id: "Dist150", label: "150", m: 150, sev: "cyan", dur: 0.55 },
        { id: "Dist170", label: "170", m: 170, sev: "cyan", dur: 0.55 },
        { id: "Dist200", label: "200", m: 200, sev: "cyan", dur: 0.5 },
        { id: "Dist250", label: "250", m: 250, sev: "cyan", dur: 0.6 },
        { id: "Dist300", label: "300", m: 300, sev: "cyan", dur: 0.5 },
        { id: "Dist350", label: "350", m: 350, sev: "cyan", dur: 0.6 },
      ],
    },
    {
      id: "mod",
      label: "Modificatori",
      icon: "◈",
      tokens: [
        { id: "Short", label: "Corta", sev: "slate", dur: 0.4 },
        { id: "Long", label: "Lunga", sev: "slate", dur: 0.45 },
        { id: "VeryLong", label: "Molto Lunga", sev: "slate", dur: 0.65 },
        { id: "Opens", label: "Apre", sev: "green", dur: 0.45 },
        { id: "OpensLate", label: "Apre Tardi", sev: "green", dur: 0.65 },
        { id: "Tightens", label: "Chiude", sev: "orange", dur: 0.45 },
        { id: "TightensLate", label: "Chiude Tardi", sev: "orange", dur: 0.7 },
        { id: "Tighten5", label: "Chiude 5", inv: "Chiude 2", sev: "yellow", dur: 0.65 },
        { id: "Tighten4", label: "Chiude 4", inv: "Chiude 3", sev: "yellow", dur: 0.65 },
        { id: "Tighten3", label: "Chiude 3", inv: "Chiude 4", sev: "orange", dur: 0.65 },
        { id: "Tighten2", label: "Chiude 2", inv: "Chiude 5", sev: "orange", dur: 0.65 },
        { id: "Tighten1", label: "Chiude 1", inv: "Chiude 6", sev: "red", dur: 0.65 },
        { id: "Late", label: "Tardi", sev: "slate", dur: 0.4 },
        { id: "Sudden", label: "Improvvisa", sev: "orange", dur: 0.55 },
        { id: "UpHill", label: "In Salita", sev: "slate", dur: 0.55 },
        { id: "Downhill", label: "In Discesa", sev: "slate", dur: 0.55 },
        { id: "Narrows", label: "Stretta", sev: "orange", dur: 0.5 },
        { id: "NarrowsOutside", label: "Stretta Est.", sev: "orange", dur: 0.7 },
        { id: "Widens", label: "Allarga", sev: "green", dur: 0.5 },
      ],
    },
    {
      id: "line",
      label: "Tagli & Linea",
      icon: "✂",
      tokens: [
        { id: "DontCut", label: "Non Tagliare", icon: "⊘", sev: "red", dur: 0.6 },
        { id: "SmallCut", label: "Taglia Poco", icon: "✂", sev: "green", dur: 0.6 },
        { id: "Cut", label: "Taglia", icon: "✂", sev: "green", dur: 0.45 },
        { id: "BigCut", label: "Taglia Molto", icon: "✂", sev: "green", dur: 0.6 },
        { id: "KeepIn", label: "Tieni Interno", sev: "cyan", dur: 0.6 },
        { id: "KeepOut", label: "Tieni Esterno", sev: "cyan", dur: 0.6 },
        { id: "KeepLeft", label: "Tieni SX", sev: "cyan", dur: 0.55 },
        { id: "KeepMiddle", label: "Tieni Centro", sev: "cyan", dur: 0.6 },
        { id: "KeepRight", label: "Tieni DX", sev: "cyan", dur: 0.55 },
        { id: "Inside", label: "Interno", sev: "slate", dur: 0.45 },
        { id: "Brake", label: "Stacca / Frena", icon: "⚠", sev: "red", dur: 0.5 },
        { id: "HeavyBrake", label: "Frenata Forte", icon: "⚠", sev: "red", dur: 0.7 },
        { id: "SlowDown", label: "Rallenta", icon: "⚠", sev: "orange", dur: 0.55 },
      ],
    },
    {
      id: "hazard",
      label: "Pericoli & Fondo",
      icon: "▲",
      tokens: [
        { id: "Caution", label: "Attenzione", icon: "▲", sev: "red", dur: 0.6 },
        { id: "OverCrest", label: "Su Dosso", icon: "⌒", sev: "purple", dur: 0.55 },
        { id: "Crest", label: "Dosso", icon: "⌒", sev: "purple", dur: 0.45 },
        { id: "OverBump", label: "Su Avvall.", sev: "purple", dur: 0.55 },
        { id: "OverBumps", label: "Su Sconnesso", sev: "purple", dur: 0.6 },
        { id: "Bumps", label: "Sconnesso", sev: "purple", dur: 0.5 },
        { id: "OverJump", label: "Su Salto", icon: "⟰", sev: "red", dur: 0.55 },
        { id: "OverJumpSmall", label: "Su Piccolo Salto", sev: "orange", dur: 0.7 },
        { id: "OverBigJump", label: "Su Grande Salto", icon: "⟰", sev: "red", dur: 0.75 },
        { id: "Jump", label: "Salto", icon: "⟰", sev: "red", dur: 0.45 },
        { id: "JumpSmall", label: "Piccolo Salto", sev: "orange", dur: 0.6 },
        { id: "JumpBig", label: "Grande Salto", icon: "⟰", sev: "red", dur: 0.65 },
        { id: "JumpMaybe", label: "Forse Salto", sev: "orange", dur: 0.6 },
        { id: "Dip", label: "Cunetta", sev: "purple", dur: 0.45 },
        { id: "IntoDip", label: "In Cunetta", sev: "purple", dur: 0.55 },
        { id: "BadCamber", label: "Contropendenza", sev: "red", dur: 0.7 },
        { id: "Slippery", label: "Scivoloso", sev: "red", dur: 0.6 },
        { id: "DitchInside", label: "Fosso Interno", sev: "red", dur: 0.7 },
        { id: "DitchOutside", label: "Fosso Esterno", sev: "red", dur: 0.7 },
        { id: "LogsInside", label: "Tronchi Int.", sev: "red", dur: 0.7 },
        { id: "LogsOutside", label: "Tronchi Est.", sev: "red", dur: 0.7 },
        { id: "OverBridge", label: "Su Ponte", sev: "purple", dur: 0.55 },
        { id: "ThroughGate", label: "Cancello", sev: "purple", dur: 0.55 },
        { id: "ThroughTunnel", label: "Tunnel", sev: "purple", dur: 0.55 },
        { id: "OnAsphalt", label: "Su Asfalto", sev: "cyan", dur: 0.6 },
        { id: "OnGravel", label: "Su Terra", sev: "orange", dur: 0.6 },
      ],
    },
    {
      id: "link",
      label: "Legami & Pause",
      icon: "⋯",
      tokens: [
        { id: "Into", label: "In", sev: "slate", dur: 0.3 },
        { id: "And", label: "E", sev: "slate", dur: 0.25 },
        { id: "Over", label: "Su", sev: "slate", dur: 0.25 },
        { id: "AtJunction", label: "Al Bivio", sev: "purple", dur: 0.55 },
        { id: "AtTheJunction", label: "Al Bivio (2)", sev: "purple", dur: 0.6 },
        { id: "Junction", label: "Bivio", sev: "purple", dur: 0.45 },
        { id: "AfterJunction", label: "Dopo Bivio", sev: "purple", dur: 0.6 },
        { id: "AtTheHouse", label: "Alla Casa", sev: "purple", dur: 0.6 },
        { id: "Pause0.1s", label: "Pausa 0.1s", sev: "slate", dur: 0.1 },
        { id: "Pause0.25s", label: "Pausa 0.25s", sev: "slate", dur: 0.25 },
        { id: "Pause0.5s", label: "Pausa 0.5s", sev: "slate", dur: 0.5 },
        { id: "Pause1s", label: "Pausa 1s", sev: "slate", dur: 1.0 },
        { id: "Pause1.5s", label: "Pausa 1.5s", sev: "slate", dur: 1.5 },
        { id: "Pause0.1s_Reset", label: "Pausa 0.1s R", sev: "slate", dur: 0.1 },
        { id: "Pause0.25s_Reset", label: "Pausa 0.25s R", sev: "slate", dur: 0.25 },
        { id: "Pause0.5s_Reset", label: "Pausa 0.5s R", sev: "slate", dur: 0.5 },
        { id: "Pause1s_Reset", label: "Pausa 1s R", sev: "slate", dur: 1.0 },
        { id: "Pause1.5s_Reset", label: "Pausa 1.5s R", sev: "slate", dur: 1.5 },
        { id: "Finish", label: "Arrivo", icon: "🏁", sev: "purple", dur: 0.55 },
        { id: "AfterFinish", label: "Dopo Arrivo", sev: "purple", dur: 0.65 },
        { id: "AfterEnd", label: "Dopo Fine", sev: "purple", dur: 0.6 },
        { id: "StopAtMarshals", label: "Stop Commissari", sev: "purple", dur: 0.85 },
      ],
    },
  ];

  const MACROS = [
    { key: "macro.1", tokens: ["Caution", "Brake", "LeftHP"] },
    { key: "macro.2", tokens: ["Caution", "Brake", "RightHP"] },
    { key: "macro.3", tokens: ["DontCut", "KeepIn"] },
    { key: "macro.4", tokens: ["OverCrest", "LeftFlat"] },
    { key: "macro.5", tokens: ["TightensLate", "DontCut"] },
    { key: "macro.6", tokens: ["Brake", "Into", "Left2"] },
    { key: "macro.7", tokens: ["Brake", "Into", "Right2"] },
    { key: "macro.8", tokens: ["OverCrest", "Caution"] },
  ];

  // cat.label and itLabel stay as written above (saved in pack.json, matched against file names): shown are name and label. enLabel is matched too
  for (const m of MACROS) m.label = I.t(m.key);
  for (const cat of CATEGORIES) {
    cat.name = I.catName(cat.label);
    for (const tk of cat.tokens) {
      tk.itLabel = tk.label;
      tk.enLabel = I.english("tok." + tk.id) || tk.id;
      if (I.has("tok." + tk.id)) tk.label = I.t("tok." + tk.id);
      if (tk.inv && I.has(`tok.${tk.id}.inv`)) tk.inv = I.t(`tok.${tk.id}.inv`);
    }
  }

  const BY_ID = {};
  const ALL_TOKENS = [];
  const DIST_STEPS = [];
  for (const cat of CATEGORIES) {
    for (const tk of cat.tokens) {
      const full = { ...tk, cat: cat.id, catLabel: cat.label };
      BY_ID[tk.id] = full;
      ALL_TOKENS.push(full);
      if (tk.m) DIST_STEPS.push({ id: tk.id, m: tk.m });
    }
  }

  // Catalog spelling of a token written in another case: the game does not tell AND from And
  const CANON = new Map(ALL_TOKENS.map((t) => [t.id.toLowerCase(), t.id]));
  const canon = (id) => BY_ID[id] ? id : (CANON.get(String(id).toLowerCase()) || id);

  const SEV_HEX = {
    green: "#22C55E",
    yellow: "#EAB308",
    orange: "#F97316",
    red: "#EF4444",
    cyan: "#38BDF8",
    purple: "#A855F7",
    pink: "#EC4899",
    slate: "#94A3B8",
  };

  let customLabelMap = {};

  function setCustomLabels(map) {
    customLabelMap = map && typeof map === "object" ? map : {};
  }

  function isCustom(id) {
    return typeof id === "string" && id.startsWith("Custom:");
  }

  function getLabel(id, inverted) {
    if (isCustom(id)) {
      const rawId = id.slice(7);
      if (BY_ID[rawId]) return "🎙 " + getLabel(rawId, inverted); // pack audio named like a game token
      const customLbl = customLabelMap[rawId];
      return "🎙 " + (customLbl || rawId.replace(/_/g, " "));
    }
    const t = BY_ID[id];
    if (!t) return id;
    return (inverted && t.inv) ? t.inv : t.label;
  }

  function getNoteSeverity(tokens) {
    if (!tokens || !tokens.length) return "slate";
    const rank = { red: 5, orange: 4, yellow: 3, green: 2, purple: 2, pink: 2, cyan: 1, slate: 0 };
    let best = "slate";
    for (const id of tokens) {
      const s = isCustom(id) ? "pink" : ((BY_ID[id] && BY_ID[id].sev) || "slate");
      if ((rank[s] || 0) > (rank[best] || 0)) best = s;
    }
    return best;
  }

  function estimateDurationSec(tokens) {
    if (!tokens || !tokens.length) return 0;
    let total = 0.15;
    for (const id of tokens) {
      total += isCustom(id) ? 0.85 : ((BY_ID[id] && BY_ID[id].dur) || 0.45);
    }
    return total;
  }

  function nearestDistToken(meters) {
    if (meters < 32) return null;
    let best = DIST_STEPS[0];
    let bestDiff = Math.abs(meters - best.m);
    for (const d of DIST_STEPS) {
      const diff = Math.abs(meters - d.m);
      if (diff < bestDiff) { best = d; bestDiff = diff; }
    }
    return best;
  }

  function formatTokens(tokens, inverted) {
    if (!tokens || !tokens.length) return I.t("tok.emptyNote");
    return tokens.map((id) => getLabel(id, inverted)).join(" ");
  }

  return {
    CATEGORIES, ALL_TOKENS, MACROS, BY_ID, SEV_HEX, canon,
    setCustomLabels, isCustom, getLabel, getNoteSeverity, estimateDurationSec, nearestDistToken, formatTokens,
  };
})();
