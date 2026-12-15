// ACR Pacenote Studio v0.52 — Zero-Dependency Standard PKZIP Writer & Reader
// Compatible with Windows Explorer, 7-Zip, WinRAR, macOS Archive Utility.
// Writer uses Store (method 0, ideal for WAV audio) with UTF-8 flag & IEEE CRC-32.
// Reader supports both Store (method 0) and Deflate (method 8, via native DecompressionStream).

window.ZIP_UTIL = (() => {
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  // Build standard ZIP Blob from [{ name: "pack.json", data: Uint8Array }, ...]
  function buildZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >> 1) & 0x1F);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0x0F) << 5) | (now.getDate() & 0x1F);

    for (const ent of entries) {
      const nameBytes = encoder.encode(ent.name.replace(/\\/g, "/"));
      const dataBytes = ent.data instanceof Uint8Array ? ent.data : new Uint8Array(ent.data);
      const crc = crc32(dataBytes);
      const sz = dataBytes.length;

      // Local File Header (30 bytes + filename)
      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);          // version needed 2.0
      lv.setUint16(6, 0x0800, true);      // UTF-8 filename flag
      lv.setUint16(8, 0, true);           // method 0 = Store
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, sz, true);
      lv.setUint32(22, sz, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);

      localParts.push(new Uint8Array(lh), dataBytes);

      // Central Directory Header (46 bytes + filename)
      const ch = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, sz, true);
      cv.setUint32(24, sz, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);
      centralParts.push(new Uint8Array(ch));

      offset += 30 + nameBytes.length + sz;
    }

    let cdSize = 0;
    for (const c of centralParts) cdSize += c.length;

    // End of Central Directory (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], { type: "application/zip" });
  }

  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error(window.I18N.t("zip.noStream"));
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const resp = new Response(ds.readable);
    const ab = await resp.arrayBuffer();
    return new Uint8Array(ab);
  }

  // Parse standard ZIP ArrayBuffer -> [{ name, data: Uint8Array }]
  async function parseZip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);

    // Find End of Central Directory (EOCD signature 0x06054B50)
    let eocdOff = -1;
    const minOff = Math.max(0, bytes.length - 65558);
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (view.getUint32(i, true) === 0x06054B50) {
        eocdOff = i;
        break;
      }
    }
    if (eocdOff < 0) throw new Error(window.I18N.t("zip.invalid"));

    const cdCount = view.getUint16(eocdOff + 10, true);
    const cdOffset = view.getUint32(eocdOff + 16, true);

    const out = [];
    let pos = cdOffset;
    for (let i = 0; i < cdCount; i++) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014B50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localOff = view.getUint32(pos + 42, true);

      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith("/")) continue; // directory entry
      if (localOff + 30 > bytes.length || view.getUint32(localOff, true) !== 0x04034B50) continue;

      const lNameLen = view.getUint16(localOff + 26, true);
      const lExtraLen = view.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const compData = bytes.subarray(dataStart, dataStart + compSize);

      let data;
      if (method === 0) {
        data = new Uint8Array(compData);
      } else if (method === 8) {
        data = await inflateRaw(compData);
      } else {
        throw new Error(window.I18N.t("zip.method", { method, name }));
      }
      out.push({ name, data });
    }
    return out;
  }

  return { buildZip, parseZip, crc32 };
})();
