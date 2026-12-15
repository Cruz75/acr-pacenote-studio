// ACR Pacenote Studio v0.52 — Built-in Mic Recorder, Rally Intercom DSP, Multi-Format Audio Import, WAV Encoder & AI TTS
// Zero external dependencies: pure Web Audio API + standard fetch().

window.AUDIO_DSP = (() => {
  const TARGET_SR = 22050;

  async function listMicrophones() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      return devs.filter((d) => d.kind === "audioinput");
    } catch {
      return [];
    }
  }

  // Merge array of Float32Array chunks
  function concatFloat32(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Float32Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }

  // Resample mono Float32Array via OfflineAudioContext
  async function resampleMono(samples, fromRate, toRate) {
    if (fromRate === toRate || samples.length === 0) return samples;
    const dur = samples.length / fromRate;
    const len = Math.max(1, Math.round(dur * toRate));
    const ctx = new OfflineAudioContext(1, len, toRate);
    const buf = ctx.createBuffer(1, samples.length, fromRate);
    buf.copyToChannel(samples, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    const rendered = await ctx.startRendering();
    return rendered.getChannelData(0);
  }

  // Auto-trim leading & trailing silence
  function trimSilence(samples, sr, threshold = 0.012, marginSec = 0.04) {
    const n = samples.length;
    if (n === 0) return samples;
    let first = 0;
    while (first < n && Math.abs(samples[first]) < threshold) first++;
    if (first >= n) return samples; // all quiet, keep as-is
    let last = n - 1;
    while (last > first && Math.abs(samples[last]) < threshold) last--;
    const margin = Math.round(sr * marginSec);
    const s = Math.max(0, first - margin);
    const e = Math.min(n, last + margin);
    const out = samples.slice(s, e);
    // Tiny 8ms fade-in/out to prevent clicks
    const fade = Math.min(Math.round(sr * 0.008), Math.floor(out.length / 4));
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      out[i] *= g;
      out[out.length - 1 - i] *= g;
    }
    return out;
  }

  // Peak normalize to target peak (e.g. 0.85 = -1.4 dBFS)
  function normalizePeak(samples, targetPeak = 0.85) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
    }
    if (peak < 0.001) return samples;
    const gain = Math.min(10.0, targetPeak / peak);
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
    }
    return out;
  }

  // Rally Intercom / Helmet DSP (280Hz–3600Hz bandpass + 1.8kHz presence + compressor + optional subtle radio hiss)
  async function applyIntercomDSP(samples, sr, addHiss = true) {
    if (samples.length === 0) return samples;
    const ctx = new OfflineAudioContext(1, samples.length, sr);
    const buf = ctx.createBuffer(1, samples.length, sr);
    buf.copyToChannel(samples, 0);

    const src = ctx.createBufferSource();
    src.buffer = buf;

    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 280;
    hp.Q.value = 0.85;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3600;
    lp.Q.value = 0.85;

    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 1850;
    presence.Q.value = 1.1;
    presence.gain.value = 3.8;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 8;
    comp.ratio.value = 4.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.12;

    src.connect(hp);
    hp.connect(lp);
    lp.connect(presence);
    presence.connect(comp);
    comp.connect(ctx.destination);
    src.start(0);

    if (addHiss) {
      const noiseBuf = ctx.createBuffer(1, samples.length, sr);
      const nd = noiseBuf.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * 0.0035;
      const nsrc = ctx.createBufferSource();
      nsrc.buffer = noiseBuf;
      const nbp = ctx.createBiquadFilter();
      nbp.type = "bandpass";
      nbp.frequency.value = 1600;
      nbp.Q.value = 1.2;
      nsrc.connect(nbp);
      nbp.connect(ctx.destination);
      nsrc.start(0);
    }

    const rendered = await ctx.startRendering();
    return rendered.getChannelData(0);
  }

  // Full DSP pipeline -> clean 16-bit PCM mono WAV ArrayBuffer
  async function processToWav(rawSamples, inputSr, opts = {}) {
    const autoTrim = opts.autoTrim !== false;
    const normalize = opts.normalize !== false;
    const intercom = opts.intercom === true;
    const radioHiss = opts.radioHiss !== false;

    let samples = await resampleMono(rawSamples, inputSr, TARGET_SR);
    if (autoTrim) samples = trimSilence(samples, TARGET_SR);
    if (intercom) samples = await applyIntercomDSP(samples, TARGET_SR, radioHiss);
    if (normalize) samples = normalizePeak(samples, 0.85);

    const wavBuffer = encodeWav16Mono(samples, TARGET_SR);
    return { wavBuffer, durationSec: samples.length / TARGET_SR, sampleRate: TARGET_SR };
  }

  // Standard 16-bit PCM Mono WAV encoder
  function encodeWav16Mono(samples, sampleRate) {
    const numSamples = samples.length;
    const dataBytes = numSamples * 2;
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);

    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);           // PCM
    view.setUint16(22, 1, true);           // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);           // BlockAlign
    view.setUint16(34, 16, true);          // BitsPerSample
    writeStr(36, "data");
    view.setUint32(40, dataBytes, true);

    let off = 44;
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
      off += 2;
    }
    return buf;
  }

  // Decode any audio ArrayBuffer (.wav, .mp3, .ogg) into mono Float32Array + sampleRate
  async function decodeAudioBytes(arrayBuffer) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      const ch0 = decoded.getChannelData(0);
      if (decoded.numberOfChannels === 1) {
        return { samples: new Float32Array(ch0), sampleRate: decoded.sampleRate };
      }
      const ch1 = decoded.getChannelData(1);
      const mono = new Float32Array(ch0.length);
      for (let i = 0; i < ch0.length; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
      return { samples: mono, sampleRate: decoded.sampleRate };
    } finally {
      ctx.close();
    }
  }

  // Live Microphone Recorder (direct Float32 PCM capture + live VU level callback)
  class MicRecorder {
    constructor() {
      this.stream = null;
      this.ctx = null;
      this.proc = null;
      this.chunks = [];
      this.sampleRate = 44100;
      this.recording = false;
    }

    async start(deviceId, onLevel) {
      if (this.recording) return;
      const constraints = {
        audio: deviceId ? { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
                        : { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      };
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.sampleRate = this.ctx.sampleRate;
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.proc = this.ctx.createScriptProcessor(2048, 1, 1);
      this.chunks = [];
      this.recording = true;

      this.proc.onaudioprocess = (ev) => {
        if (!this.recording) return;
        const input = ev.inputBuffer.getChannelData(0);
        this.chunks.push(new Float32Array(input));
        if (onLevel) {
          let sum = 0;
          for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
          const rms = Math.sqrt(sum / input.length);
          onLevel(Math.min(1, rms * 3.5));
        }
      };

      src.connect(this.proc);
      this.proc.connect(this.ctx.destination);
    }

    async stop(dspOpts = {}) {
      if (!this.recording) return null;
      this.recording = false;
      try { this.proc.disconnect(); } catch {}
      try { this.stream.getTracks().forEach((t) => t.stop()); } catch {}
      try { await this.ctx.close(); } catch {}
      const raw = concatFloat32(this.chunks);
      this.chunks = [];
      if (raw.length < 400) return null;
      return processToWav(raw, this.sampleRate, dspOpts);
    }
  }

  // Optional AI Voice TTS Connectors (ElevenLabs / OpenAI-compatible / Local AI server like Chatterbox, AllTalk, F5-TTS, XTTS)
  async function generateAITTS(cfg, text, dspOpts = {}) {
    if (!text || !text.trim()) throw new Error(window.I18N.t("ai.err.noText"));
    let resp;

    if (cfg.provider === "elevenlabs") {
      if (!cfg.apiKey || !cfg.voiceId) throw new Error(window.I18N.t("ai.err.eleven"));
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId.trim())}`;
      resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "xi-api-key": cfg.apiKey.trim(),
          "Accept": "audio/mpeg",
        },
        body: JSON.stringify({
          text: text.trim(),
          model_id: cfg.model || "eleven_multilingual_v2",
          voice_settings: { stability: 0.55, similarity_boost: 0.8 },
        }),
      });
    } else if (cfg.provider === "openai") {
      if (!cfg.apiKey) throw new Error(window.I18N.t("ai.err.openai"));
      const base = (cfg.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
      resp = await fetch(`${base}/audio/speech`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${cfg.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: cfg.model || "tts-1",
          voice: cfg.voiceId || "onyx",
          input: text.trim(),
          response_format: "wav",
        }),
      });
    } else {
      // Local AI Server (AllTalk / Chatterbox / F5-TTS / XTTS-v2 OpenAI-compatible endpoint)
      const url = (cfg.localUrl || "http://127.0.0.1:8000/v1/audio/speech").trim();
      resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cfg.model || "tts-1",
          voice: cfg.voiceId || "default",
          input: text.trim(),
          text: text.trim(),
          response_format: "wav",
        }),
      });
    }

    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => "");
      throw new Error(window.I18N.t("ai.err.http", { status: resp.status, text: errTxt.slice(0, 140) }));
    }
    const bytes = await resp.arrayBuffer();
    const decoded = await decodeAudioBytes(bytes);
    return processToWav(decoded.samples, decoded.sampleRate, dspOpts);
  }

  // Inspect WAV header to detect native PCM/Float WAV for lossless fast-path passthrough
  function inspectWavHeader(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 44) return null;
    const v = new DataView(arrayBuffer);
    const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
    let pos = 12;
    let fmtTag = 0, channels = 0, sr = 0, bits = 0, dataSize = 0;
    while (pos + 8 <= arrayBuffer.byteLength) {
      const id = tag(pos);
      const sz = v.getUint32(pos + 4, true);
      pos += 8;
      if (pos + sz > arrayBuffer.byteLength) break;
      if (id === "fmt " && sz >= 16) {
        fmtTag = v.getUint16(pos, true);
        channels = v.getUint16(pos + 2, true);
        sr = v.getUint32(pos + 4, true);
        bits = v.getUint16(pos + 14, true);
        if (fmtTag === 0xFFFE && sz >= 40) fmtTag = v.getUint16(pos + 24, true);
      } else if (id === "data") {
        dataSize = sz;
      }
      pos += sz + (sz & 1);
    }
    const okFmt = (fmtTag === 1 && (bits === 8 || bits === 16 || bits === 24)) || (fmtTag === 3 && bits === 32);
    if (!okFmt || !channels || !sr || !dataSize) return null;
    const durationSec = dataSize / (sr * channels * (bits / 8));
    return { fmtTag, channels, sampleRate: sr, bits, durationSec };
  }

  // Universal audio import: supports .wav, .mp3, .ogg, .m4a, .flac, .webm, .aac
  // When keepOriginal is true:
  //   - Valid PCM/Float WAVs pass through untouched (0 re-encoding, instant!)
  //   - Non-WAV formats (MP3/OGG/M4A/FLAC...) decode cleanly to 16-bit mono PCM WAV without DSP alteration
  // When keepOriginal is false: runs full DSP pipeline (resample, trim, intercom, normalize)
  async function prepareImportWav(arrayBuffer, opts = {}) {
    if (opts.keepOriginal) {
      const wavInfo = inspectWavHeader(arrayBuffer);
      if (wavInfo) {
        return {
          wavBuffer: arrayBuffer,
          durationSec: wavInfo.durationSec,
          sampleRate: wavInfo.sampleRate,
          passthrough: true,
        };
      }
      const decoded = await decodeAudioBytes(arrayBuffer);
      const wavBuffer = encodeWav16Mono(decoded.samples, decoded.sampleRate);
      return {
        wavBuffer,
        durationSec: decoded.samples.length / decoded.sampleRate,
        sampleRate: decoded.sampleRate,
        passthrough: false,
      };
    }
    const decoded = await decodeAudioBytes(arrayBuffer);
    return processToWav(decoded.samples, decoded.sampleRate, opts);
  }

  // ---------- Voice leveling: same perceived loudness for every clip ----------

  // Speech level in dBFS: RMS of the frames that contain voice (silence and pauses do not count)
  function measureLevelDb(samples, sr) {
    const size = Math.max(64, Math.round(sr * 0.03));
    const pow = [];
    for (let s = 0; s < samples.length; s += size) {
      const e = Math.min(samples.length, s + size);
      let sum = 0;
      for (let i = s; i < e; i++) sum += samples[i] * samples[i];
      pow.push(sum / (e - s));
    }
    const top = pow.reduce((a, b) => Math.max(a, b), 0);
    if (top < 1e-6) return -Infinity; // below -60 dBFS: silence
    const voiced = pow.filter((p) => p >= top * 0.01);
    return 10 * Math.log10(voiced.reduce((a, b) => a + b, 0) / voiced.length);
  }

  // Look-ahead peak limiter: never exceeds the ceiling and does not crackle like hard clipping
  function limitPeaks(x, sr, ceiling) {
    const n = x.length, w = Math.max(1, Math.round(sr * 0.006));
    const need = new Float32Array(n);
    let over = false;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(x[i]);
      need[i] = a > ceiling ? ceiling / a : 1;
      if (a > ceiling) over = true;
    }
    if (!over) return x;
    const at = (arr, i) => arr[Math.max(0, Math.min(n - 1, i))];
    const low = new Float32Array(n); // sliding minimum over [i-w, i+w]
    const dq = [];
    let head = 0, next = 0;
    for (let i = 0; i < n; i++) {
      while (next <= Math.min(n - 1, i + w)) {
        while (dq.length > head && need[dq[dq.length - 1]] >= need[next]) dq.pop();
        dq.push(next++);
      }
      while (dq[head] < i - w) head++;
      low[i] = need[dq[head]];
    }
    const out = new Float32Array(n);
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += at(low, k);
    for (let i = 0; i < n; i++) {
      out[i] = Math.max(-ceiling, Math.min(ceiling, x[i] * (sum / (2 * w + 1))));
      sum += at(low, i + w + 1) - at(low, i - w);
    }
    return out;
  }

  function levelSamples(samples, sr, targetDb) {
    const before = measureLevelDb(samples, sr);
    if (!isFinite(before)) return { samples, beforeDb: before, afterDb: before };
    let gainDb = Math.min(30, targetDb - before);
    let out = samples, after = before;
    for (let pass = 0; pass < 3; pass++) { // the limiter can lower the level a little: make up for it
      const g = Math.pow(10, gainDb / 20);
      out = limitPeaks(samples.map((v) => v * g), sr, 0.95);
      after = measureLevelDb(out, sr);
      if (Math.abs(targetDb - after) < 0.3 || gainDb >= 30) break;
      gainDb = Math.min(30, gainDb + (targetDb - after));
    }
    return { samples: out, beforeDb: before, afterDb: after };
  }

  async function levelWav(arrayBuffer, targetDb) {
    const info = inspectWavHeader(arrayBuffer);
    const sr = info && info.sampleRate >= 8000 && info.sampleRate <= 96000 ? info.sampleRate : 48000;
    const decoded = await new OfflineAudioContext(1, 1, sr).decodeAudioData(arrayBuffer.slice(0)); // keeps the file's own rate
    const mono = new Float32Array(decoded.length);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < mono.length; i++) mono[i] += ch[i] / decoded.numberOfChannels;
    }
    const r = levelSamples(mono, sr, targetDb);
    return { wavBuffer: isFinite(r.beforeDb) ? encodeWav16Mono(r.samples, sr) : arrayBuffer, beforeDb: r.beforeDb, afterDb: r.afterDb };
  }

  return {
    measureLevelDb,
    levelSamples,
    levelWav,
    listMicrophones,
    MicRecorder,
    decodeAudioBytes,
    processToWav,
    prepareImportWav,
    inspectWavHeader,
    encodeWav16Mono,
    generateAITTS,
  };
})();
