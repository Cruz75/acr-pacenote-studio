// ACR Pacenote Studio v0.52 — Interactive 2D Top-Down Track Map (HTML5 Canvas @ 60 FPS)
// Features: zoom/pan, severity-colored corners, visual callout trigger zones, overlap detection,
// click-to-fly Recce Camera, drag-and-drop notes along road spline, drag corner length handle, bookmarks.

window.TrackMap = class TrackMap {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cb = callbacks || {};

    this.spline = [];      // [{m, x, y, z}, ...]
    this.notes = [];
    this.bookmarks = [];
    this.selBookmark = "";
    this.selectedIdx = 0;
    this.live = null;
    this.preview = null;   // automatic notes not created yet: drawn in place of the real ones, which cannot be touched meanwhile
    this.previewSel = -1;

    // Callout visualization settings
    this.simSpeedKmh = 100;
    this.timingMode = "normal"; // "early" | "normal" | "late"
    this.showAllCallouts = false;
    this.followLive = false;
    this.invertedScale = false;

    // Viewport camera transform (world meters -> screen px)
    this.cx = 0;
    this.cy = 0;
    this.scale = 1.0;

    // Interaction state
    this.dragMode = null; // "pan" | "note" | "len" | "bm"
    this.dragNoteIdx = -1;
    this.dragMoved = false; // a click with a trembling hand must not move a note
    this.lastMouse = { x: 0, y: 0 };
    this.downMouse = { x: 0, y: 0 };
    this.hoverInfo = null;

    this._bindEvents();
    this._resize();
    window.addEventListener("resize", () => this._resize());
    // The map also changes size alone: layouts, closed columns, warning banner
    if (window.ResizeObserver) new ResizeObserver(() => this._resize()).observe(canvas);
    requestAnimationFrame(() => this._loop());
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = rect.width;
    this.h = rect.height;
  }

  setData({ spline, notes, bookmarks, selectedIdx }) {
    const hadSpline = this.spline.length > 0;
    const prevFirst = hadSpline ? this.spline[0] : null;
    if (spline) this.spline = spline;
    if (notes) this.notes = notes;
    if (bookmarks) this.bookmarks = bookmarks;
    if (typeof selectedIdx === "number") this.selectedIdx = selectedIdx;
    const newFirst = this.spline.length > 0 ? this.spline[0] : null;
    if (!hadSpline && newFirst) this.fitStage();
    else if (prevFirst && newFirst && (Math.abs(prevFirst.x - newFirst.x) > 5 || Math.abs(prevFirst.y - newFirst.y) > 5)) {
      this.fitStage();
    }
  }

  setLive(live) {
    this.live = live;
    if (this.followLive && live) {
      const pt = this._activeWorldPoint();
      if (pt) {
        this.cx += (pt.x - this.cx) * 0.18;
        this.cy += (pt.y - this.cy) * 0.18;
      }
    }
  }

  fitStage() {
    if (!this.spline.length) return;
    this._resize();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of this.spline) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const spanX = Math.max(50, maxX - minX);
    const spanY = Math.max(50, maxY - minY);
    this.cx = (minX + maxX) / 2;
    this.cy = (minY + maxY) / 2;
    const pad = 80;
    this.scale = Math.min((this.w - pad * 2) / spanX, (this.h - pad * 2) / spanY);
    this.scale = Math.max(0.05, Math.min(this.scale, 12));
  }

  focusOnDistance(m, zoomMin) {
    const pt = this.pointAtDistance(m);
    if (!pt) return;
    this.cx = pt.x;
    this.cy = pt.y;
    if (zoomMin && this.scale < zoomMin) this.scale = zoomMin;
  }

  worldToScreen(wx, wy) {
    return {
      x: this.w / 2 + (wx - this.cx) * this.scale,
      y: this.h / 2 + (wy - this.cy) * this.scale,
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: this.cx + (sx - this.w / 2) / this.scale,
      y: this.cy + (sy - this.h / 2) / this.scale,
    };
  }

  // Interpolate 2D point + tangent angle at stage meter `m`
  pointAtDistance(m) {
    const sp = this.spline;
    if (!sp.length) return null;
    if (m <= sp[0].m) return { x: sp[0].x, y: sp[0].y, m: sp[0].m, ang: this._segAngle(0) };
    const last = sp.length - 1;
    if (m >= sp[last].m) return { x: sp[last].x, y: sp[last].y, m: sp[last].m, ang: this._segAngle(last - 1) };

    let lo = 0, hi = last;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (sp[mid].m <= m) lo = mid; else hi = mid;
    }
    const a = sp[lo], b = sp[hi];
    const t = (b.m > a.m) ? (m - a.m) / (b.m - a.m) : 0;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      m,
      ang: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }

  _segAngle(i) {
    const sp = this.spline;
    if (sp.length < 2) return 0;
    const idx = Math.max(0, Math.min(i, sp.length - 2));
    return Math.atan2(sp[idx + 1].y - sp[idx].y, sp[idx + 1].x - sp[idx].x);
  }

  // Project a world (wx, wy) point onto the nearest point on the road spline
  projectToSpline(wx, wy) {
    const sp = this.spline;
    if (sp.length < 2) return null;
    let bestD2 = Infinity;
    let bestM = sp[0].m;
    let bestPt = sp[0];
    for (let i = 0; i < sp.length - 1; i++) {
      const a = sp[i], b = sp[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 1e-6 ? ((wx - a.x) * dx + (wy - a.y) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + dx * t, py = a.y + dy * t;
      const d2 = (wx - px) ** 2 + (wy - py) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestM = a.m + (b.m - a.m) * t;
        bestPt = { x: px, y: py, m: bestM };
      }
    }
    return { ...bestPt, distWorld: Math.sqrt(bestD2) };
  }

  // Meters the mod brings the calls forward (negative = delayed): same as timing_shift_m() in studio_core_v05.lua
  timingShiftM() {
    const sec = this.timingMode === "early" ? 1.2 : (this.timingMode === "late" ? -1.0 : 0);
    return sec * this.simSpeedKmh / 3.6;
  }

  // Compute callout trigger distance (meters before the note) + spoken speech distance.
  // The game's own advance is an estimate (3 s); Early/Late add to it the meters really applied
  getCalloutMetrics(note) {
    const mps = Math.max(10, this.simSpeedKmh / 3.6);
    const lookaheadM = Math.max(5, Math.max(25, Math.min(260, mps * 3.0)) + this.timingShiftM());
    const spokenSec = window.PACENOTE_TOKENS.estimateDurationSec(note.tokens);
    const spokenM = mps * spokenSec;
    const triggerAt = Math.max(0, (note.at || 0) - lookaheadM);
    const speechEndsAt = triggerAt + spokenM;
    return { lookaheadM, spokenSec, spokenM, triggerAt, speechEndsAt };
  }

  // Detect overlapping notes across the stage at current simulated speed & timing
  getOverlaps() {
    const overlaps = new Set();
    let prevEnd = -Infinity;
    for (let i = 0; i < this.notes.length; i++) {
      const met = this.getCalloutMetrics(this.notes[i]);
      if (met.triggerAt < prevEnd - 4) {
        overlaps.add(i);
        if (i > 0) overlaps.add(i - 1);
      }
      prevEnd = Math.max(prevEnd, met.speechEndsAt);
    }
    return overlaps;
  }

  _activeWorldPoint() {
    if (!this.live) return null;
    if (this.live.recce_active && typeof this.live.recce_m === "number") {
      return this.pointAtDistance(this.live.recce_m);
    }
    if (typeof this.live.car_x === "number" && typeof this.live.car_y === "number") {
      return { x: this.live.car_x, y: this.live.car_y, m: this.live.car_m, ang: (this.live.car_yaw || 0) * Math.PI / 180 };
    }
    return null;
  }

  _hitTestBookmark(sx, sy) {
    for (let i = this.bookmarks.length - 1; i >= 0; i--) {
      const h = this.bookmarks[i]._hit;
      if (!h) continue;
      if (Math.abs(sx - h.x) <= h.w / 2 && Math.abs(sy - (h.y - 14)) <= 9) return this.bookmarks[i]; // label
      if (Math.hypot(sx - h.x, sy - h.y) <= 8) return this.bookmarks[i];
    }
    return null;
  }

  _hitTestNote(sx, sy) {
    if (this.preview) return null;
    // First check selected note's length handle (end of corner)
    if (this.notes[this.selectedIdx]) {
      const n = this.notes[this.selectedIdx];
      const endPt = this.pointAtDistance((n.at || 0) + (n.len || 40));
      if (endPt) {
        const sp = this.worldToScreen(endPt.x, endPt.y);
        if (Math.hypot(sx - sp.x, sy - sp.y) <= 12) {
          return { kind: "len", idx: this.selectedIdx };
        }
      }
    }
    // Check note pins (nearest within 14px)
    let best = -1, bestD = 14;
    for (let i = 0; i < this.notes.length; i++) {
      const pt = this.pointAtDistance(this.notes[i].at || 0);
      if (!pt) continue;
      const sp = this.worldToScreen(pt.x, pt.y);
      const d = Math.hypot(sx - sp.x, sy - sp.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) return { kind: "note", idx: best };
    return null;
  }

  _bindEvents() {
    const c = this.canvas;
    c.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const bm = this._hitTestBookmark(e.clientX - rect.left, e.clientY - rect.top);
      if (bm) {
        this.cb.onDeleteBookmark && this.cb.onDeleteBookmark(bm.id);
        return;
      }
      if (this.preview) return;
      const w = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const proj = this.projectToSpline(w.x, w.y);
      if (proj && proj.distWorld * this.scale < 36) {
        this.cb.onAddAtDistance && this.cb.onAddAtDistance(Math.round(proj.m));
      }
    });

    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const before = this.screenToWorld(mx, my);
      const factor = e.deltaY < 0 ? 1.18 : (1 / 1.18);
      this.scale = Math.max(0.05, Math.min(this.scale * factor, 18));
      const after = this.screenToWorld(mx, my);
      this.cx += (before.x - after.x);
      this.cy += (before.y - after.y);
    }, { passive: false });

    c.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      this.lastMouse = { x: mx, y: my };
      this.downMouse = { x: mx, y: my };
      this.dragMoved = false;

      const bm = this._hitTestBookmark(mx, my);
      const hit = bm ? null : this._hitTestNote(mx, my);
      if (bm) {
        this.dragMode = "bm";
        this.downBookmark = bm.id;
      } else if (hit) {
        this.dragMode = hit.kind;
        this.dragNoteIdx = hit.idx;
        if (hit.kind === "note") {
          this.selectedIdx = hit.idx;
          this.cb.onSelectNote && this.cb.onSelectNote(hit.idx, false);
        }
      } else {
        this.dragMode = "pan";
      }
    });

    window.addEventListener("mousemove", (e) => {
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      if (!this.dragMode) {
        if (mx >= 0 && my >= 0 && mx <= this.w && my <= this.h) {
          const bm = e.target === c ? this._hitTestBookmark(mx, my) : null;
          this.hoverBookmark = bm ? bm.id : "";
          if (bm) {
            c.style.cursor = "pointer";
            this.hoverInfo = null;
            return;
          }
          const hit = this._hitTestNote(mx, my);
          c.style.cursor = hit ? (hit.kind === "len" ? "ew-resize" : "grab") : "crosshair";
          const w = this.screenToWorld(mx, my);
          const proj = this.projectToSpline(w.x, w.y);
          this.hoverInfo = (proj && proj.distWorld * this.scale < 28) ? { m: Math.round(proj.m), x: proj.x, y: proj.y } : null;
        }
        return;
      }

      if ((this.dragMode === "note" || this.dragMode === "len") && !this.dragMoved) {
        if (Math.hypot(mx - this.downMouse.x, my - this.downMouse.y) < 5) return;
        this.dragMoved = true;
        this.cb.onDragStart && this.cb.onDragStart(); // before the first change: it can be undone
      }

      if (this.dragMode === "pan") {
        this.followLive = false;
        this.cx -= (mx - this.lastMouse.x) / this.scale;
        this.cy -= (my - this.lastMouse.y) / this.scale;
      } else if (this.dragMode === "note" && this.notes[this.dragNoteIdx]) {
        const w = this.screenToWorld(mx, my);
        const proj = this.projectToSpline(w.x, w.y);
        if (proj) {
          const newM = Math.max(0, Math.round(proj.m));
          this.notes[this.dragNoteIdx].at = newM;
          this.cb.onDragNote && this.cb.onDragNote(this.dragNoteIdx, newM, false);
        }
      } else if (this.dragMode === "len" && this.notes[this.dragNoteIdx]) {
        const w = this.screenToWorld(mx, my);
        const proj = this.projectToSpline(w.x, w.y);
        if (proj) {
          const newLen = Math.max(10, Math.min(400, Math.round(proj.m - (this.notes[this.dragNoteIdx].at || 0))));
          this.notes[this.dragNoteIdx].len = newLen;
          this.cb.onDragLength && this.cb.onDragLength(this.dragNoteIdx, newLen, false);
        }
      }
      this.lastMouse = { x: mx, y: my };
    });

    window.addEventListener("mouseup", (e) => {
      if (!this.dragMode) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const moved = Math.hypot(mx - this.downMouse.x, my - this.downMouse.y);

      if (this.dragMode === "pan" && moved < 5) {
        const w = this.screenToWorld(mx, my);
        const proj = this.projectToSpline(w.x, w.y);
        if (proj && proj.distWorld * this.scale < 42) {
          this.cb.onClickTrack && this.cb.onClickTrack(Math.round(proj.m));
        }
      } else if (this.dragMode === "bm") {
        if (moved < 5) this.cb.onSelectBookmark && this.cb.onSelectBookmark(this.downBookmark);
      } else if (this.dragMode === "note") {
        if (!this.dragMoved) {
          this.cb.onSelectNote && this.cb.onSelectNote(this.dragNoteIdx, true);
        } else if (this.notes[this.dragNoteIdx]) {
          this.cb.onDragNote && this.cb.onDragNote(this.dragNoteIdx, this.notes[this.dragNoteIdx].at, true);
        }
      } else if (this.dragMode === "len" && this.dragMoved && this.notes[this.dragNoteIdx]) {
        this.cb.onDragLength && this.cb.onDragLength(this.dragNoteIdx, this.notes[this.dragNoteIdx].len, true);
      }
      this.dragMode = null;
      this.dragNoteIdx = -1;
    });
  }

  _drawSubPath(mStart, mEnd, strokeStyle, lineWidth, dash) {
    if (mEnd <= mStart || !this.spline.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    if (dash) ctx.setLineDash(dash);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const steps = Math.max(4, Math.min(80, Math.ceil((mEnd - mStart) / 6)));
    for (let i = 0; i <= steps; i++) {
      const m = mStart + ((mEnd - mStart) * i) / steps;
      const pt = this.pointAtDistance(m);
      if (!pt) continue;
      const sp = this.worldToScreen(pt.x, pt.y);
      if (i === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _renderPreview() {
    const notes = this.notes, sel = this.selectedIdx;
    this.notes = this.preview;
    this.selectedIdx = this.previewSel;
    try { this._render(); } finally { this.notes = notes; this.selectedIdx = sel; }
  }

  _loop() {
    if (this.preview) this._renderPreview(); else this._render();
    requestAnimationFrame(() => this._loop());
  }

  _render() {
    const ctx = this.ctx;
    if (!this.w || !this.h) return;

    // Background grid
    ctx.fillStyle = "#080C14";
    ctx.fillRect(0, 0, this.w, this.h);
    this._drawGrid();

    if (!this.spline.length) {
      ctx.fillStyle = "#64748B";
      ctx.font = "600 16px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(window.I18N.t("map.enter"), this.w / 2, this.h / 2);
      ctx.font = "400 13px system-ui, sans-serif";
      ctx.fillStyle = "#475569";
      ctx.fillText(window.I18N.t("map.tip"), this.w / 2, this.h / 2 + 26);
      return;
    }

    // 1. Road ribbon (outer border + dark asphalt)
    const roadW = Math.max(5, Math.min(22, 7.5 * this.scale));
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < this.spline.length; i++) {
      const sp = this.worldToScreen(this.spline[i].x, this.spline[i].y);
      if (i === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1E293B";
    ctx.lineWidth = roadW + 4;
    ctx.stroke();
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = roadW;
    ctx.stroke();
    ctx.restore();

    // 2. Distance ticks every 500m
    const minM = this.spline[0].m, maxM = this.spline[this.spline.length - 1].m;
    const stepTick = this.scale > 1.2 ? 200 : 500;
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    for (let m = Math.ceil(minM / stepTick) * stepTick; m <= maxM; m += stepTick) {
      const pt = this.pointAtDistance(m);
      if (!pt) continue;
      const sp = this.worldToScreen(pt.x, pt.y);
      if (sp.x < -30 || sp.x > this.w + 30 || sp.y < -30 || sp.y > this.h + 30) continue;
      ctx.fillStyle = "rgba(148,163,184,0.45)";
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(148,163,184,0.65)";
      ctx.fillText(`${m}m`, sp.x, sp.y - 8);
    }

    // 3. Corner severity arcs & Callout trigger zones!
    const overlaps = this.getOverlaps();
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      const sev = window.PACENOTE_TOKENS.getNoteSeverity(n.tokens);
      const hex = window.PACENOTE_TOKENS.SEV_HEX[sev] || "#94A3B8";
      const isSel = (i === this.selectedIdx);

      // Corner arc (SplineDistanceM -> SplineDistanceM + LengthM)
      if ((n.len || 0) > 5) {
        this._drawSubPath(n.at || 0, (n.at || 0) + (n.len || 0), hex, isSel ? roadW + 2 : Math.max(3, roadW * 0.6), null);
      }

      // Callout trigger zone ("Dove il copilota inizia a leggere")
      if (isSel || this.showAllCallouts) {
        const met = this.getCalloutMetrics(n);
        const isOv = overlaps.has(i);
        const callCol = isOv ? "rgba(239,68,68,0.85)" : (isSel ? "rgba(56,189,248,0.92)" : "rgba(56,189,248,0.32)");
        this._drawSubPath(met.triggerAt, n.at || 0, callCol, isSel ? 5 : 2.5, [7, 5]);
        // Spoken duration overlay (solid highlight from triggerAt to speechEndsAt)
        if (isSel) {
          this._drawSubPath(met.triggerAt, Math.min(met.speechEndsAt, (n.at || 0) + (n.len || 0)), isOv ? "#EF4444" : "#38BDF8", 7, null);
          const trigPt = this.pointAtDistance(met.triggerAt);
          if (trigPt) {
            const tp = this.worldToScreen(trigPt.x, trigPt.y);
            ctx.fillStyle = isOv ? "#EF4444" : "#38BDF8";
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, 5.5, 0, Math.PI * 2);
            ctx.fill();
            // Label pill for callout trigger!
            const lbl = window.I18N.t("map.call", { at: Math.round(met.triggerAt), ahead: Math.round(met.lookaheadM), sec: met.spokenSec.toFixed(1) });
            this._drawPill(tp.x, tp.y - 16, lbl, isOv ? "#7F1D1D" : "#0C4A6E", isOv ? "#FCA5A5" : "#BAE6FD");
          }
        }
      }
    }

    // 4. Note Pins + Selected Note Length Handle
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      const pt = this.pointAtDistance(n.at || 0);
      if (!pt) continue;
      const sp = this.worldToScreen(pt.x, pt.y);
      if (sp.x < -40 || sp.x > this.w + 40 || sp.y < -40 || sp.y > this.h + 40) continue;

      const sev = window.PACENOTE_TOKENS.getNoteSeverity(n.tokens);
      const hex = window.PACENOTE_TOKENS.SEV_HEX[sev] || "#94A3B8";
      const isSel = (i === this.selectedIdx);
      const isOv = overlaps.has(i);

      if (isSel) {
        // Outer glow ring
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 11, 0, Math.PI * 2);
        ctx.stroke();

        // Corner-end draggable handle
        const endPt = this.pointAtDistance((n.at || 0) + (n.len || 40));
        if (endPt) {
          const ep = this.worldToScreen(endPt.x, endPt.y);
          ctx.fillStyle = "#FFFFFF";
          ctx.strokeStyle = hex;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(ep.x, ep.y, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      ctx.fillStyle = hex;
      ctx.strokeStyle = isOv ? "#FEF08A" : "#0B0F17";
      ctx.lineWidth = isOv ? 2.5 : 2;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, isSel ? 7.5 : (this.scale > 0.7 ? 5 : 3.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Readable text label when zoomed in or selected
      if (isSel || this.scale > 1.35) {
        const txt = window.PACENOTE_TOKENS.formatTokens(n.tokens, this.invertedScale);
        const short = txt.length > 26 ? txt.slice(0, 25) + "…" : txt;
        this._drawPill(sp.x, sp.y + (isSel ? 20 : 15), short, isSel ? "#1E293B" : "rgba(15,23,42,0.82)", isSel ? "#F8FAFC" : "#CBD5E1");
      }
    }

    // 5. Bookmarks (Golden Stars)
    for (const bm of this.bookmarks) {
      bm._hit = null;
      const pt = this.pointAtDistance(bm.m || 0);
      if (!pt) continue;
      const sp = this.worldToScreen(pt.x, pt.y);
      const isCur = bm.id === this.selBookmark;
      const isHover = bm.id === this.hoverBookmark;
      if (isCur) {
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 9.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = "#FACC15";
      ctx.strokeStyle = "#422006";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const note = bm.text || "";
      const max = isCur || isHover ? 60 : 22;
      let lbl = `★ ${bm.m}m` + (bm.audio ? " 🎙" : "") + (note ? ` · ${note.length > max ? note.slice(0, max - 1) + "…" : note}` : "");
      if (isHover) lbl += "   " + window.I18N.t("map.bmHint");
      const w = this._drawPill(sp.x, sp.y - 14, lbl, isCur ? "#713F12" : "#422006", "#FDE047");
      bm._hit = { x: sp.x, y: sp.y, w: isHover ? (bm._w || w) : (bm._w = w) }; // hover text does not widen the target
    }

    // 6. Start / Finish badges
    const sPt = this.worldToScreen(this.spline[0].x, this.spline[0].y);
    const ePt = this.worldToScreen(this.spline[this.spline.length - 1].x, this.spline[this.spline.length - 1].y);
    this._drawPill(sPt.x, sPt.y - 16, "START", "#14532D", "#86EFAC");
    this._drawPill(ePt.x, ePt.y - 16, "FINISH", "#7F1D1D", "#FCA5A5");

    // 7. Hover snap preview on road
    if (this.hoverInfo && !this.dragMode) {
      const hp = this.worldToScreen(this.hoverInfo.x, this.hoverInfo.y);
      ctx.strokeStyle = "rgba(248,250,252,0.6)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 6, 0, Math.PI * 2);
      ctx.stroke();
      this._drawPill(hp.x, hp.y - 14, window.I18N.t("map.hover", { m: this.hoverInfo.m }), "rgba(15,23,42,0.9)", "#E2E8F0");
    }

    // 8. Live Car & Recce Camera Cones!
    if (this.live) {
      // Car marker (blue)
      if (typeof this.live.car_x === "number" && typeof this.live.car_y === "number") {
        const cp = this.worldToScreen(this.live.car_x, this.live.car_y);
        const yaw = (this.live.car_yaw || 0) * Math.PI / 180;
        this._drawCone(cp.x, cp.y, yaw, "#38BDF8", window.I18N.t("map.car"));
      }
      // Recce Camera marker (bright orange pulsing)
      if (this.live.recce_active && typeof this.live.recce_m === "number") {
        const rpt = this.pointAtDistance(this.live.recce_m);
        if (rpt) {
          const rp = this.worldToScreen(rpt.x, rpt.y);
          this._drawCone(rp.x, rp.y, rpt.ang, "#F97316", "CAM");
        }
      }
    }
  }

  _drawGrid() {
    const ctx = this.ctx;
    const stepWorld = this.scale > 2 ? 25 : (this.scale > 0.6 ? 100 : (this.scale > 0.2 ? 250 : 500));
    const stepPx = stepWorld * this.scale;
    if (stepPx < 16) return;
    const startX = Math.floor((this.cx - this.w / 2 / this.scale) / stepWorld) * stepWorld;
    const endX = this.cx + this.w / 2 / this.scale;
    const startY = Math.floor((this.cy - this.h / 2 / this.scale) / stepWorld) * stepWorld;
    const endY = this.cy + this.h / 2 / this.scale;

    ctx.strokeStyle = "rgba(148,163,184,0.06)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += stepWorld) {
      const sx = this.worldToScreen(x, 0).x;
      ctx.moveTo(sx, 0); ctx.lineTo(sx, this.h);
    }
    for (let y = startY; y <= endY; y += stepWorld) {
      const sy = this.worldToScreen(0, y).y;
      ctx.moveTo(0, sy); ctx.lineTo(this.w, sy);
    }
    ctx.stroke();
  }

  _drawCone(x, y, ang, color, tag) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    // Vision cone
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 42);
    grad.addColorStop(0, color + "88");
    grad.addColorStop(1, color + "00");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 42, -0.45, 0.45);
    ctx.closePath();
    ctx.fill();
    // Arrow triangle
    ctx.fillStyle = color;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-7, -6.5);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-7, 6.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    if (tag) this._drawPill(x, y - 16, tag, "#0F172A", color);
  }

  _drawPill(x, y, text, bg, fg) {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = "700 10.5px system-ui, sans-serif";
    const w = ctx.measureText(text).width + 10;
    const h = 17;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, 4);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
    return w;
  }
};
