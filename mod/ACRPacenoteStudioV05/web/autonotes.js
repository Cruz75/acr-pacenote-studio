// ACR Pacenote Studio v0.53 — Automatic notes: from the shape of the road to co-driver calls.
// Pure functions, no DOM and no game: analyze (road -> corners, crests, speed) -> evaluate (how much each one matters, and why)
// -> compose (style -> notes {at, len, tokens, link, desc} + why). Checked against the game's own notes by tools/tests/autonotes.cjs.

window.AUTO_NOTES = (() => {
  const tr = window.I18N.t;
  // ==================== NUMBERS: all here, none in the code below ====================

  const CFG = {
    stepM: 2,              // the road is resampled at this step
    curveMin: 1 / 230,     // below this bend the road counts as straight
    minTurnDeg: 5,
    mergeGapM: 14,         // same side, closer than this: one corner
    splitDip: 0.5,         // same side, but the road relaxes to half the bend in between: two corners
    splitTurnDeg: 9,
    // Grade from shape: a + b*ln(radius m) + c*ln(turn deg), fitted on the game's notes
    shape: { a: -0.54, b: 1.31, c: -0.45 },
    // Grade from speed ("gears"): upper km/h at the slowest point for grades 1..5, above = 6
    gearKmh: [45, 63, 80, 96, 112],
    hairpin: { turnDeg: 140, radius: 22, acuteRadius: 9 },
    coreFrac: 0.2,         // the corner starts and ends where it bends at least this part of its tightest point (checked on the game's notes)
    square: { turnDeg: 72, maxTurnDeg: 115, radius: 21 },
    // Speed estimate: a quick car on gravel. It ranks the corners, it is not a lap time
    car: { latG: 7, brake: 6, accel: 4, maxMs: 45, reactSec: 0.8 },
    eyeM: 1.2,             // eyes of the driver and what must be seen of the road, above the ground
    roadM: 0.3,
    crestSpanM: 20,
    crestLight: 3.0,       // m/s2 the car loses on its wheels: from here it is a crest
    crestStrong: 6.5,      // close to taking off
    crestLeadM: 70,        // a crest this far before a corner still belongs to it
    tightenGrades: 0.75,   // change of grade inside the corner worth a word
    openGrades: 2,         // a wrong "opens" makes you go faster: only when it is plain
    joinM: 130,            // two bends of the same side in a row, together shorter than this: one corner that changes
    joinDip: 0.3,          // unless the road nearly straightens in between
    longM: 65,             // "long" for the game is a plain length, of the corner itself (start to end, tails left out)
    longAlwaysM: 55,
    veryLongM: 110,
    splitLenM: 70,         // descriptive style: corners longer than this are told in parts
    // Two corners in a row: closer than this a word joins them (IN / E), from here the straight is told as a note of its own
    linkMaxM: 40,
    intoSameGradeM: 15,    // same difficulty: IN up to here, E beyond
    straightGrade: 5,      // a corner not said, from this grade up, is still part of the straight; a slower one breaks it
    distSteps: [40, 60, 80, 100, 130, 150, 170, 200, 250, 300, 350], // even under 100, as the game's guide asks
    // Difficulty to compare two corners (lower = harder), for what is not a plain grade
    diff: { square: 1.5, hairpin: 0.5, acuteHairpin: 0, kinks: 7 },
    brakeKmh: 48,
    sequenceGapM: 45,
    hazardReachM: 70,      // a danger noted by the game this far before a corner is said with it
    maxDistM: 450,
  };

  // Words the road cannot tell: taken from the game's own notes, one switch per family
  const HAZARDS = {
    caution: { label: tr("haz.caution"), tokens: ["Caution", "Sudden"] },
    cut: { label: tr("haz.cut"), tokens: ["DontCut", "SmallCut", "Cut", "BigCut"] },
    narrow: { label: tr("haz.narrow"), tokens: ["Narrows", "NarrowsOutside", "Widens", "ThroughGate", "OverBridge", "ThroughTunnel"] },
    side: { label: tr("haz.side"), tokens: ["DitchInside", "DitchOutside", "LogsInside", "LogsOutside"] },
    jump: { label: tr("haz.jump"), tokens: ["OverJump", "OverJumpSmall", "OverBigJump", "Jump", "JumpSmall", "JumpBig", "JumpMaybe"] },
    junction: { label: tr("haz.junction"), tokens: ["AtJunction", "AtTheJunction", "Junction", "AfterJunction", "AtTheHouse", "GoLeft", "GoRight", "GoStraight", "RightChicane", "RightChicaneEntry"] },
    surface: { label: tr("haz.surface"), tokens: ["Slippery", "OnAsphalt", "OnGravel", "BadCamber", "Bumps", "OverBump", "OverBumps", "Dip", "IntoDip"] },
    position: { label: tr("haz.position"), tokens: ["KeepIn", "KeepOut", "KeepLeft", "KeepMiddle", "KeepRight", "Inside"] },
  };
  const FINISH = ["Finish", "AfterFinish", "AfterEnd", "StopAtMarshals"];

  const HAZARD_OF = {};
  for (const [k, h] of Object.entries(HAZARDS)) for (const t of h.tokens) HAZARD_OF[t] = k;

  // Every rule: "never" | "auto" (only when it matters) | "always"
  const RULES = [
    { id: "fast", label: tr("rule.fast"), auto: tr("rule.fast.auto") },
    { id: "crest", label: tr("rule.crest"), auto: tr("rule.crest.auto") },
    { id: "hidden", label: tr("rule.hidden"), auto: tr("rule.hidden.auto") },
    { id: "tighten", label: tr("rule.tighten"), auto: tr("rule.tighten.auto") },
    { id: "tightenCrest", label: tr("rule.tightenCrest"), auto: tr("rule.tightenCrest.auto") },
    { id: "open", label: tr("rule.open"), auto: tr("rule.open.auto") },
    { id: "long", label: tr("rule.long"), auto: tr("rule.long.auto") },
    { id: "brake", label: tr("rule.brake"), auto: tr("rule.brake.auto") },
    { id: "sequence", label: tr("rule.sequence"), auto: tr("rule.sequence.auto") },
  ];

  const NO_HAZARDS = Object.fromEntries(Object.keys(HAZARDS).map((k) => [k, "never"]));

  const BASE = {
    grade: "shape",          // "shape" | "speed" | "classes"
    talk: 50,                // 0..100: how much the co-driver speaks
    maxWords: 5,
    distFrom: 40,            // straights from this long are told; 0 = never
    split: false,            // tell long corners in parts
    rules: { fast: "auto", crest: "auto", hidden: "auto", tighten: "auto", tightenCrest: "auto", open: "auto", long: "auto", brake: "auto", sequence: "auto" },
    hazards: { caution: "auto", cut: "auto", narrow: "auto", side: "auto", jump: "always", junction: "always", surface: "auto", position: "never" },
  };
  const make = (o) => ({ ...BASE, ...o, rules: { ...BASE.rules, ...(o.rules || {}) }, hazards: { ...BASE.hazards, ...(o.hazards || {}) } });

  const STYLES = [
    {
      id: "balanced", name: tr("style.balanced"), about: tr("style.balanced.about"),
      opts: make({}),
    },
    {
      id: "gears", name: tr("style.gears"), about: tr("style.gears.about"),
      opts: make({ grade: "speed", talk: 35, maxWords: 3, rules: { tighten: "never", open: "never", long: "never", sequence: "never", crest: "never" }, hazards: { cut: "never", narrow: "never", side: "never", surface: "never" } }),
    },
    {
      id: "descriptive", name: tr("style.descriptive"), about: tr("style.descriptive.about"),
      opts: make({ talk: 85, maxWords: 8, split: true, rules: { fast: "always", crest: "always", tighten: "always", open: "always", long: "always" }, hazards: { caution: "always", cut: "always", narrow: "always", side: "always", surface: "always", position: "always" } }),
    },
    {
      id: "safe", name: tr("style.safe"), about: tr("style.safe.about"),
      opts: make({ talk: 70, maxWords: 6, rules: { crest: "always", brake: "always", tighten: "always", sequence: "never" }, hazards: { caution: "always", cut: "always", narrow: "always", side: "always", surface: "always" } }),
    },
    {
      id: "classic", name: tr("style.classic"), about: tr("style.classic.about"),
      opts: make({ grade: "classes", talk: 45, maxWords: 4, rules: { tighten: "never", open: "never" } }), needsVoice: true,
    },
  ];

  // Words of the "classes" scale, to be recorded by the user (Mie Frasi or Voice Pack)
  const CLASS_WORDS = ["lenta", "lenta", "media", "media", "veloce", "veloce"];
  const classToken = (side, grade) => `Custom:${side === "L" ? "Sinistra" : "Destra"}_${CLASS_WORDS[grade - 1]}`;
  const CLASS_TOKENS = ["L", "R"].flatMap((s) => [1, 3, 5].map((g) => classToken(s, g)));

  // ==================== ROAD ====================

  // From the dense samples of the mod: {start_m, step_m, x[], y[], z[]}
  function pointsFromGeo(geo) {
    const out = [];
    for (let i = 0; i < geo.x.length; i++) {
      const p = { m: geo.start_m + i * geo.step_m, x: geo.x[i], y: geo.y[i], z: geo.z[i] };
      const q = out[out.length - 1];
      // Past either end of the road the game repeats the last point
      if (q && Math.hypot(p.x - q.x, p.y - q.y) < geo.step_m * 0.2) { if (out.length === 1) out[0] = p; continue; }
      out.push(p);
    }
    return out;
  }

  function resample(pts, step) {
    const last = pts.length - 1, out = [];
    let i = 0;
    for (let m = pts[0].m; m <= pts[last].m; m += step) {
      while (i < last - 1 && pts[i + 1].m <= m) i++;
      const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(last, i + 2)];
      const t = (m - b.m) / ((c.m - b.m) || 1);
      const f = (k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      out.push({ m, x: f("x"), y: f("y"), z: f("z") });
    }
    return out;
  }

  // lineM: where the car stands at the start, if known
  function analyze(points, lineM) {
    if (!points || points.length < 8) return null;
    const st = CFG.stepM, q = resample(points, st), n = q.length - 1;
    if (n < 30) return null;
    const gaps = points.slice(1).map((p, i) => p.m - points[i].m).sort((a, b) => a - b);
    const cl = (i) => Math.max(0, Math.min(n - 1, i));
    const I = (m) => cl(Math.round((m - q[0].m) / st));

    const head = [];
    for (let i = 0; i < n; i++) {
      let h = Math.atan2(q[i + 1].y - q[i].y, q[i + 1].x - q[i].x);
      if (i) { while (h - head[i - 1] > Math.PI) h -= 2 * Math.PI; while (h - head[i - 1] < -Math.PI) h += 2 * Math.PI; }
      head.push(h);
    }
    const w = Math.max(1, Math.round(8 / st)), cs = Math.max(1, Math.round(CFG.crestSpanM / st));
    const bend = [], vert = [];
    for (let i = 0; i < n; i++) {
      bend.push((head[cl(i + w)] - head[cl(i - w)]) / ((cl(i + w) - cl(i - w)) * st));
      const a = cl(i - cs), b = cl(i + cs), d = Math.min(i - a, b - i);
      vert.push(d < 3 ? 0 : (q[i + d].z - 2 * q[i].z + q[i - d].z) / ((d * st) ** 2));
    }
    const turn = (a, b) => Math.abs(head[b] - head[a]) * 180 / Math.PI;

    // Speed: what the bend allows, then braking before and accelerating after
    const car = CFG.car;
    const fromRest = (i) => (Number.isFinite(lineM) ? Math.sqrt(2 * car.accel * Math.max(0, q[i].m - lineM)) : Infinity);
    const v = bend.map((k, i) => Math.min(car.maxMs, fromRest(i), Math.sqrt(car.latG / Math.max(1e-5, Math.abs(k)))));
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * car.brake * st));
    for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * car.accel * st));

    const road = { q, n, st, I, head, bend, vert, v, turn, sampleM: gaps[gaps.length >> 1] };
    road.corners = findCorners(road);
    road.crests = findCrests(road);
    road.corners.forEach((c, i) => describeCorner(road, c, road.corners[i - 1]));
    return road;
  }

  function findCorners(r) {
    const { bend, st, turn, q } = r, raw = [];
    let cur = null;
    for (let i = 0; i < r.n; i++) {
      const s = Math.abs(bend[i]) > CFG.curveMin ? Math.sign(bend[i]) : 0;
      if (cur && s === cur.s) cur.b = i;
      else if (s) { cur = { s, a: i, b: i }; raw.push(cur); }
    }
    const merged = [];
    for (const c of raw) {
      const p = merged[merged.length - 1];
      if (p && p.s === c.s && (c.a - p.b) * st < CFG.mergeGapM) p.b = c.b; else merged.push({ ...c });
    }
    const out = [];
    const cut = (a, b, s, dip) => {
      const L = [], R = [];
      for (let i = a, x = 0; i <= b; i++) L.push(x = Math.max(x, Math.abs(bend[i])));
      for (let i = b, x = 0; i >= a; i--) R[i - a] = x = Math.max(x, Math.abs(bend[i]));
      let best = -1, low = CFG.splitDip;
      for (let i = a + 4; i <= b - 4; i++) {
        const d = Math.abs(bend[i]) / Math.min(L[i - a], R[i - a]);
        if (d < low && turn(a, i) >= CFG.splitTurnDeg && turn(i, b) >= CFG.splitTurnDeg) { low = d; best = i; }
      }
      if (best >= 0) { cut(a, best, s, dip); cut(best, b, s, low); return; }
      if (turn(a, b) >= CFG.minTurnDeg) out.push({ a, b, side: s < 0 ? "L" : "R", from: q[a].m, to: q[b].m, dip });
    };
    for (const c of merged) cut(c.a, c.b, c.s);
    const joined = [];
    for (const c of out) {
      const p = joined[joined.length - 1];
      if (p && p.side === c.side && c.a - p.b <= 1 && c.dip >= CFG.joinDip && c.to - p.from <= CFG.joinM) { p.b = c.b; p.to = c.to; } else joined.push(c);
    }
    return joined;
  }

  // Where the road falls away under the car: how light it gets depends on the speed
  function findCrests(r) {
    const out = [], light = r.vert.map((c, i) => (c < 0 ? -c * r.v[i] ** 2 : 0));
    let cur = null;
    for (let i = 0; i < r.n; i++) {
      if (light[i] >= CFG.crestLight) {
        if (cur && (i - cur.b) * r.st <= 16) cur.b = i; else out.push(cur = { a: i, b: i, light: 0 });
        if (light[i] > cur.light) { cur.light = light[i]; cur.i = i; cur.m = r.q[i].m; }
      }
    }
    return out;
  }

  function radiusIn(r, a, b) {
    let k = 1e-5;
    for (let i = a; i <= b; i++) k = Math.max(k, Math.abs(r.bend[i]));
    return 1 / k;
  }

  const shapeGrade = (R, deg) => CFG.shape.a + CFG.shape.b * Math.log(R) + CFG.shape.c * Math.log(Math.max(4, deg));
  const clampGrade = (g) => Math.max(1, Math.min(6, Math.round(g)));
  function speedGrade(kmh) {
    const i = CFG.gearKmh.findIndex((x) => kmh < x);
    return i < 0 ? 6 : i + 1;
  }

  // Can the corner be seen over the road itself, from where the braking starts?
  function roadHides(r, from, to) {
    const eye = r.q[from].z + CFG.eyeM, tgt = r.q[to].z + CFG.roadM;
    for (let i = from + 1; i < to; i++) if (r.q[i].z > eye + (tgt - eye) * (i - from) / (to - from)) return true;
    return false;
  }

  function describeCorner(r, c, prev) {
    const { q, v, st, I } = r;
    let ap = c.a;
    for (let i = c.a; i <= c.b; i++) if (Math.abs(r.bend[i]) > Math.abs(r.bend[ap])) ap = i;
    c.apex = q[ap].m; c.R = radiusIn(r, c.a, c.b); c.turn = r.turn(c.a, c.b); c.len = c.to - c.from;
    // Where it really starts and ends: the nearly straight tails before and after are road, not corner
    const core = Math.max(CFG.curveMin, CFG.coreFrac * Math.abs(r.bend[ap]));
    let ia = c.a, ib = c.b;
    while (ia < ap && Math.abs(r.bend[ia]) < core) ia++;
    while (ib > ap && Math.abs(r.bend[ib]) < core) ib--;
    c.inM = q[ia].m; c.outM = q[ib].m; c.coreLen = c.outM - c.inM;
    const exact = shapeGrade(c.R, c.turn);
    c.exact = exact; c.shape = clampGrade(exact);

    let slow = c.a, fast = v[c.a];
    for (let i = c.a; i <= c.b; i++) if (v[i] < v[slow]) slow = i;
    for (let i = I(c.from - 130); i <= slow; i++) fast = Math.max(fast, v[i]);
    c.kmh = v[slow] * 3.6; c.drop = Math.max(0, (fast - v[slow]) * 3.6); c.speed = speedGrade(c.kmh);
    c.kind = c.turn >= CFG.hairpin.turnDeg && c.R <= CFG.hairpin.radius ? "hairpin"
      : c.turn >= CFG.square.turnDeg && c.turn <= CFG.square.maxTurnDeg && c.R <= CFG.square.radius ? "square" : "";

    const brakeM = Math.max(30, (fast ** 2 - v[slow] ** 2) / (2 * CFG.car.brake) + fast * CFG.car.reactSec);
    const eye = I(q[ap].m - brakeM);
    c.hidden = eye < ap - 5 && roadHides(r, eye, ap);

    // Does it change while you are in it? Same turn angle for both halves, so only the radius speaks
    const third = Math.max(4, Math.round((c.b - c.a) / 3));
    const g1 = shapeGrade(radiusIn(r, c.a, c.a + third), c.turn), g3 = shapeGrade(radiusIn(r, c.b - third, c.b), c.turn);
    c.tighten = c.b - c.a >= 12 ? g1 - Math.min(g3, exact) : 0;
    if (ap < c.a + (c.b - c.a) * 0.5) c.tighten = 0;
    c.open = c.b - c.a >= 12 && ap <= c.a + (c.b - c.a) * 0.45 ? g3 - exact : 0;
    c.entry = clampGrade(Math.max(g1, exact)); c.tightM = q[Math.max(c.a, ap - Math.round(10 / st))].m; c.late = ap > c.a + (c.b - c.a) * 0.72;

    c.crestIn = null; c.crestBefore = null;
    for (const k of r.crests) {
      if (k.m > c.from + 4 && k.m < c.to + 8) { if (!c.crestIn || k.light > c.crestIn.light) c.crestIn = k; }
      else if (k.m <= c.from + 4 && c.from - k.m <= CFG.crestLeadM) c.crestBefore = k;
    }
    if (c.hidden && !c.crestIn && !c.crestBefore) {
      // Hidden by a slower crest, too gentle to be felt: where the road stands highest over the line of sight
      let top = -1, over = 0;
      const to = ap, e = q[eye].z + CFG.eyeM, t = q[to].z + CFG.roadM;
      for (let i = eye + 1; i < to; i++) { const d = q[i].z - (e + (t - e) * (i - eye) / (to - eye)); if (d > over) { over = d; top = i; } }
      if (top >= 0) { const k = { i: top, m: q[top].m, light: 0 }; if (k.m > c.from + 4) c.crestIn = k; else c.crestBefore = k; }
    }
    // Crest inside the corner before: it is said there
    if (c.crestBefore && prev && c.crestBefore.m < prev.to - 5) c.crestBefore = null;
  }

  // ==================== WHAT MATTERS ====================

  const CORNER_RE = /^(Left|Right)(\d|Flat|Kink|Square|OpenHP|HP|AcuteHP)$/;

  // Dangers of the game's notes, each with its corner when it has one
  function readHazards(road, stock) {
    const out = [];
    for (const s of stock || []) {
      const toks = (s.tokens || []).filter((t) => HAZARD_OF[t]);
      if (!toks.length) continue;
      const own = (s.tokens || []).map((t) => CORNER_RE.exec(t)).find(Boolean);
      let corner = null, d0 = Infinity;
      for (const c of road.corners) {
        const after = own ? Math.abs(c.apex - s.at - Math.min(25, (s.len || 40) / 2)) : c.from - s.at;
        if (own && (c.side !== own[1][0] || c.apex < s.at - 15 || c.apex > s.at + (s.len || 40) + 20)) continue;
        if (!own && (after < -15 || after > CFG.hazardReachM)) continue;
        if (after < d0) { d0 = after; corner = c; }
      }
      out.push({ m: s.at, len: s.len || 40, tokens: toks, corner, strong: toks.includes("Caution") });
    }
    return out;
  }

  function evaluate(road, stock, o) {
    const hazards = readHazards(road, stock).map((h) => ({ ...h, tokens: h.tokens.filter((t) => (o.hazards || NO_HAZARDS)[HAZARD_OF[t]] !== "never") })).filter((h) => h.tokens.length);
    const drops = road.corners.map((c) => c.drop).sort((a, b) => b - a);
    const strong = Math.max(CFG.brakeKmh, drops[Math.floor(drops.length * 0.14)] || 0);
    const items = road.corners.map((c) => {
      const why = [], on = (id) => o.rules[id] !== "never";
      const grade = o.grade === "speed" ? c.speed : c.shape;
      let score = Math.min(45, c.drop * 0.62) + Math.max(0, 5 - grade) * 7;
      const x = { c, grade, why, hidden: false, tighten: false, open: false, long: false, brake: false, crest: null, hazards: [] };

      if (c.drop >= strong) why.push(tr("why.braking", { kmh: Math.round(c.drop) }));
      x.brake = o.rules.brake === "always" ? c.drop >= CFG.brakeKmh * 0.75 : on("brake") && c.drop >= strong;

      if (c.hidden && on("hidden")) { x.hidden = true; score += 25; why.push(tr("why.hidden")); }
      const dt = o.rules.tighten === "always" ? CFG.tightenGrades * 0.7 : CFG.tightenGrades;
      const crest = c.crestIn || (x.hidden ? c.crestBefore : null);
      const turnsIn = c.tighten >= dt && c.entry > c.shape && c.entry <= 5; // from flat out only the tight part is worth a call
      x.tightenCrest = turnsIn && !!crest && on("tightenCrest");
      x.tighten = (turnsIn && on("tighten")) || x.tightenCrest;
      if (x.tighten) { score += x.tightenCrest ? 35 : 18; why.push(x.tightenCrest ? tr("why.tightenCrest") : tr("why.tighten")); }
      x.open = on("open") && !x.tighten && c.open >= (o.rules.open === "always" ? CFG.openGrades * 0.7 : CFG.openGrades) && c.len > 40;
      x.long = on("long") && c.coreLen >= (o.rules.long === "always" ? CFG.longAlwaysM : CFG.longM);
      if (x.long) { score += 6; why.push(tr("why.long")); }

      if (crest && (x.hidden || x.tightenCrest || o.rules.crest === "always" || (on("crest") && crest.light >= CFG.crestStrong))) {
        x.crest = crest;
        if (!x.hidden) why.push(tr("why.crest"));
        if (crest.light >= CFG.crestStrong) score += 10;
      }
      for (const h of hazards) {
        if (h.corner !== c) continue;
        const always = h.tokens.some((t) => o.hazards[HAZARD_OF[t]] === "always");
        score += h.strong ? 30 : always ? 25 : 10;
        x.force = x.force || always || h.strong;
        x.hazards.push(h); h.used = true;
        why.push(tr("why.hazard"));
      }
      if (c.kind || grade <= 2) { x.force = true; why.unshift(c.kind === "hairpin" ? tr("why.hairpin") : c.kind === "square" ? tr("why.square") : tr("why.slow")); }
      if (grade >= 5 && o.rules.fast === "always") x.force = true;
      x.score = Math.min(100, score);
      x.keep = x.force || x.score >= 72 - o.talk * 0.72;
      if (grade >= 5 && o.rules.fast === "never" && !x.hazards.length) x.keep = false;
      if (!why.length) why.push(grade >= 5 ? tr("why.afterFast") : tr("why.medium"));
      return x;
    });
    return { items, hazards };
  }

  // ==================== WORDS ====================

  function cornerToken(x, o, grade) {
    const side = x.c.side === "L" ? "Left" : "Right";
    if (o.grade === "classes") return classToken(x.c.side, grade);
    if (x.c.kind === "hairpin") return side + (x.c.R < CFG.hairpin.acuteRadius ? "AcuteHP" : "HP");
    if (x.c.kind === "square") return side + "Square";
    return side + grade;
  }

  // The nearest of the distances the guide asks for; halfway goes to the shorter one
  function distToken(T, m) {
    if (m > CFG.maxDistM) return null;
    let best = 0;
    for (const d of CFG.distSteps) if (T.BY_ID["Dist" + d] && (!best || Math.abs(m - d) < Math.abs(m - best))) best = d;
    return best ? "Dist" + best : null;
  }

  // How hard a corner is, to choose IN or E: lower = harder, in the order of the game's guide
  function difficulty(x, o, grade) {
    if (x.c.kind === "hairpin") return x.c.R < CFG.hairpin.acuteRadius ? CFG.diff.acuteHairpin : CFG.diff.hairpin;
    if (x.c.kind === "square") return CFG.diff.square;
    return x.tighten && o.grade === "shape" ? Math.min(grade, x.c.shape) : grade;
  }

  // Harder next → IN; easier → E; same → IN when they touch, E when there is a pause
  const linkWord = (a, b, gap) => (b.diff < a.diff || (b.diff === a.diff && gap <= CFG.intoSameGradeM) ? "Into" : "And");

  // First to go when there is no time or too many words. What is not listed is never dropped: links neither
  const DROP_ORDER = ["open", "long", "crest", "brake"];

  function trim(T, parts, o, secs) {
    const words = () => parts.filter((p) => p.kind !== "link").length;
    const time = () => T.estimateDurationSec(parts.map((p) => p.t));
    for (const kind of DROP_ORDER) {
      if (words() <= o.maxWords && time() <= secs) return parts;
      parts = parts.filter((p) => p.kind !== kind);
    }
    return parts;
  }

  function compose(road, stock, o, T, range) {
    const { items, hazards } = evaluate(road, stock, o);
    const from = range ? range.from : -Infinity, to = range ? range.to : Infinity;
    let first = stock && stock.length ? stock[0].at : road.q[0].m, last = stock && stock.length ? stock[stock.length - 1].at : road.q[road.n].m;
    const notes = [], P = (t, kind) => ({ t, kind });

    const kept = items.filter((x) => x.keep && x.c.apex >= first - 60 && x.c.from <= last + 30);

    // Runs of fast bends: one word
    const inRun = new Set();
    if (o.rules.sequence !== "never" && o.grade !== "classes") {
      const all = items.filter((x) => x.c.apex >= first && x.c.from <= last);
      for (let i = 0; i < all.length;) {
        let j = i;
        const easy = (x) => x.grade >= 5 && !x.force && !x.hidden && !x.tighten;
        while (j < all.length && easy(all[j]) && (j === i || all[j].c.from - all[j - 1].c.to <= CFG.sequenceGapM)) j++;
        if (j - i >= (o.rules.sequence === "always" ? 2 : 3)) {
          const run = all.slice(i, j), worst = Math.max(...run.map((x) => x.score));
          run.forEach((x) => inRun.add(x));
          if (o.rules.fast === "always" || run.some((x) => x.keep) || worst + 12 >= 72 - o.talk * 0.72)
            notes.push({ at: run[0].c.inM, start: run[0].c.inM, end: run[run.length - 1].c.outM, corner: true, diff: CFG.diff.kinks, cs: run.map((x) => x.c), parts: [P(run[0].c.side === "L" ? "KinksStartingLeft" : "KinksStartingRight", "corner")], why: [tr("why.sequence", { n: run.length })], score: worst });
        }
        i = Math.max(j, i + 1);
      }
    }

    for (const x of kept) {
      if (inRun.has(x)) continue;
      const c = x.c, parts = [], haz = [...new Set(x.hazards.flatMap((h) => h.tokens))];
      const jump = haz.find((t) => HAZARD_OF[t] === "jump");
      const grade = x.tighten && o.grade === "shape" ? c.entry : x.grade;
      if (haz.includes("Caution") || (x.tightenCrest && o.rules.tightenCrest !== "never")) parts.push(P("Caution", "hazard"));
      if (haz.includes("Sudden")) parts.push(P("Sudden", "hazard"));
      let at = c.inM;
      const before = x.crest && x.crest.m <= c.from + 4;
      if (before) {
        at = Math.min(at, x.crest.m - 5);
        parts.push(P(jump ? jump.replace(/^Over(Big)?Jump(Small)?$/, (_, b, s) => (b ? "JumpBig" : s ? "JumpSmall" : "Jump")) : "Crest", x.hidden || jump ? "hazard" : "crest"));
        if (x.brake) parts.push(P("Brake", "brake"));
        parts.push(P("Into", "hazard"));
      } else if (x.brake) parts.push(P("Brake", "brake"));
      parts.push(P(cornerToken(x, o, grade), "corner"));
      if (x.long && !(o.split && c.coreLen > CFG.splitLenM)) parts.push(P(c.coreLen >= CFG.veryLongM ? "VeryLong" : "Long", "long"));
      const later = []; // descriptive style: told when you get there
      if (x.tighten && !c.kind) {
        const t = o.grade === "shape" && c.entry > c.shape ? "Tighten" + Math.min(5, c.shape) : c.late ? "TightensLate" : "Tightens";
        if (o.split && c.coreLen >= CFG.splitLenM && c.tightM - c.inM > 30) later.push({ at: c.tightM, t, why: tr("why.whereTightens") }); else parts.push(P(t, "hazard"));
      }
      if (x.open && !c.kind) {
        if (o.split && c.coreLen >= CFG.splitLenM && c.outM - c.apex > 30) later.push({ at: c.apex + 8, t: "Opens", why: tr("why.whereOpens") }); else parts.push(P("Opens", "open"));
      }
      if (!before) {
        if (jump) parts.push(P(jump, "hazard"));
        else if (x.crest) parts.push(P("OverCrest", x.hidden || x.tightenCrest ? "hazard" : "crest"));
      }
      for (const t of haz) if (t !== "Caution" && t !== "Sudden" && t !== jump) parts.push(P(t, "hazard"));
      // start/end: where the corner really is; at: where the call goes (earlier when a crest comes first)
      notes.push({ at, start: c.inM, end: c.outM, corner: true, diff: difficulty(x, o, grade), cs: [c], parts, why: x.why, score: x.score, hidden: x.hidden });
      for (const l of later) notes.push({ at: l.at, end: c.outM, parts: [P(l.t, "hazard")], why: [l.why], score: x.score, part: true });
    }

    // Dangers of the game with no corner of their own
    for (const h of hazards) {
      if (h.used && kept.some((x) => x.hazards.includes(h) && !inRun.has(x))) continue;
      const toks = h.tokens.filter((t) => h.strong || o.hazards[HAZARD_OF[t]] === "always");
      if (toks.length) notes.push({ at: h.m, end: h.m + Math.min(h.len, 30), parts: toks.map((t) => P(t, "hazard")), why: [tr("why.game")], score: 60, extra: true });
    }

    // Crests on the straight
    if (o.rules.crest !== "never") for (const k of road.crests) {
      if (k.m < first || k.m > last) continue;
      if (o.rules.crest === "auto" && k.light < CFG.crestStrong) continue;
      if (notes.some((n) => k.m > n.at - 25 && k.m < n.end + 25)) continue;
      notes.push({ at: k.m - 5, end: k.m + 15, parts: [P("Crest", "corner")], why: [tr("why.light")], score: 40, extra: true });
    }

    // End of the stage: always
    for (const s of stock || []) {
      const t = (s.tokens || []).filter((x) => FINISH.includes(x));
      if (t.length) notes.push({ at: s.at, start: s.at, end: s.at + (s.len || 20), parts: t.map((x) => P(x, "hazard")), why: [tr("why.end")], score: 100, fixed: true, finish: true });
    }

    notes.sort((a, b) => a.at - b.at);

    // Two corners in a row are always joined: by a word when they are close (IN / E), else by the straight
    // between them, told as a note of its own as the game does. The straight to the finish is told too.
    const corners = notes.filter((n) => n.corner), dists = [];
    const said = new Set(corners.flatMap((n) => n.cs));
    // A slower corner left out by the style: what comes after is not a straight, and must not be told as one
    const breaks = (m0, m1) => items.some((x) => !said.has(x.c) && x.grade < CFG.straightGrade && x.c.outM > m0 && x.c.inM < m1);
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i], fin = notes.find((n) => n.finish && n.at > a.end);
      let b = corners[i + 1];
      if (fin && (!b || fin.at < b.start)) b = fin;
      if (!b) continue;
      const gap = b.start - a.end;
      if (breaks(a.end, b.start)) continue;
      if (gap < CFG.linkMaxM) { if (b.corner) b.link = linkWord(a, b, gap); continue; }
      if (!o.distFrom || gap < o.distFrom) continue;
      const d = distToken(T, gap);
      if (!d) continue;
      // What the road has on the straight is said with its length: "80 over crest"
      const on = notes.filter((n) => n.extra && !n.merged && n.at >= a.end - 5 && n.at < b.start);
      on.forEach((n) => { n.merged = true; });
      dists.push({
        at: a.end, end: Math.max(a.end + 10, Math.min(b.at, b.start)), dist: true, score: 50,
        parts: [P(d, "dist"), ...on.flatMap((n) => n.parts)], why: [tr("why.straight", { m: Math.round(gap) }), ...on.flatMap((n) => n.why)],
      });
    }
    const all = notes.filter((n) => !n.merged).concat(dists).sort((a, b) => a.at - b.at);
    const used = all.filter((n) => n.at >= from && n.at <= to);

    // Words and time to speak: a corner has until the next thing to say after its own straight
    const timeBetween = (a, b) => { let s = 0; for (let i = road.I(a); i < road.I(b); i++) s += road.st / Math.max(8, road.v[i]); return s; };
    const out = [];
    for (let i = 0; i < used.length; i++) {
      const n = used[i];
      let parts = n.parts.slice();
      if (n.link) {
        // First, as the game does ("Into Sudden Right 3", "And Crest Into Left 3"); only "Brake" stays before it
        parts.splice(parts[0] && parts[0].kind === "brake" ? 1 : 0, 0, P(n.link, "link"));
      }
      if (!n.dist) {
        const next = used.slice(i + 1).find((m) => !m.dist);
        parts = trim(T, parts, o, next ? Math.max(0.9, timeBetween(n.at, next.at)) : 9);
      }
      const toks = parts.map((p) => p.t).filter((t, k, a) => t !== a[k - 1]);
      if (!toks.length) continue;
      // The note before a straight is read together with it (the game's "link to next")
      if (n.dist && out.length) out[out.length - 1].link = true;
      out.push({ at: Math.max(0, Math.round(n.at)), len: Math.max(10, Math.round(n.end - n.at)), tokens: toks, link: false, desc: "", why: [...new Set(n.why)].join(", ") });
    }
    return out;
  }

  const countWords = (notes) => notes.reduce((s, n) => s + (n.tokens || []).filter((t) => !/^Pause/.test(t)).length, 0);

  return { CFG, HAZARDS, HAZARD_OF, RULES, STYLES, BASE, CLASS_TOKENS, CORNER_RE, make, pointsFromGeo, analyze, evaluate, compose, countWords };
})();
