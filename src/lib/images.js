// Server-side photo cleaning. Every upload is rewritten with its metadata removed (EXIF, GPS, XMP, comments,
// timestamps), then re-parsed. Anything that does not parse is refused. Zero dependencies.

const u16 = (b, i) => (b[i] << 8) | b[i + 1];
const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function sniff(b) {
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "image/webp";
  return null;
}

// ---------------- JPEG ----------------
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Keep every segment except APP1 to APP15 and COM (APP0 JFIF stays). Returns null when the file does not parse. */
export function cleanJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [b.subarray(0, 2)];
  let i = 2;
  let sawSof = false;
  let sawSos = false;
  let dims = null;
  for (;;) {
    // find the next marker: 0xFF then a non-0xFF, non-0 byte (0xFF fill bytes are allowed)
    if (i >= b.length) return null;
    if (b[i] !== 0xff) return null;
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const m = b[i++];
    if (m === 0xd9) {
      out.push(Uint8Array.of(0xff, 0xd9));
      break; // EOI: anything after it is dropped
    }
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xd8) {
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        out.push(Uint8Array.of(0xff, m));
        continue;
      }
      return null;
    }
    if (i + 2 > b.length) return null;
    const len = u16(b, i);
    if (len < 2 || i + len > b.length) return null;
    const seg = b.subarray(i - 2, i + len); // marker + length + payload
    if (SOF.has(m)) {
      if (len < 8) return null;
      const h = u16(b, i + 3);
      const w = u16(b, i + 5);
      if (!w || !h) return null;
      sawSof = true;
      dims = { w, h };
    }
    const drop = (m >= 0xe1 && m <= 0xef) || m === 0xfe;
    if (!drop) out.push(seg);
    i += len;
    if (m === 0xda) {
      // entropy-coded data: copy until a marker that is not a stuffed byte, restart marker or fill
      if (!sawSof) return null;
      sawSos = true;
      const start = i;
      while (i < b.length) {
        if (b[i] === 0xff) {
          const n = b[i + 1];
          if (n === undefined) return null;
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) {
            i += 2;
            continue;
          }
          if (n === 0xff) {
            i += 1;
            continue;
          }
          break;
        }
        i++;
      }
      if (i >= b.length) return null;
      out.push(b.subarray(start, i));
    }
  }
  if (!sawSof || !sawSos || !dims) return null;
  return concat(out);
}

// ---------------- PNG ----------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b, from, to) {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

/** Drop tEXt, zTXt, iTXt, eXIf and tIME chunks. Checks every chunk's CRC. Returns null when the file does not parse. */
export function cleanPng(b) {
  if (sniff(b) !== "image/png") return null;
  const out = [b.subarray(0, 8)];
  let i = 8;
  let first = true;
  let sawIdat = false;
  for (;;) {
    if (i + 12 > b.length) return null;
    const len = u32be(b, i);
    if (len > b.length) return null;
    const end = i + 12 + len;
    if (end > b.length) return null;
    const type = ascii(b, i + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (crc32(b, i + 4, i + 8 + len) !== u32be(b, i + 8 + len)) return null;
    if (first) {
      if (type !== "IHDR" || len !== 13) return null;
      if (!u32be(b, i + 8) || !u32be(b, i + 12)) return null;
      first = false;
    }
    if (type === "IDAT") sawIdat = true;
    if (!PNG_DROP.has(type)) out.push(b.subarray(i, end));
    i = end;
    if (type === "IEND") break; // trailing bytes are dropped
  }
  if (!sawIdat) return null;
  return concat(out);
}

// ---------------- WebP ----------------
/** Drop EXIF and XMP chunks, clear their VP8X flags, fix the RIFF size. Returns null when the file does not parse. */
export function cleanWebp(b) {
  if (sniff(b) !== "image/webp") return null;
  const riff = u32le(b, 4);
  const total = Math.min(b.length, riff + 8);
  if (riff < 12 || riff + 8 > b.length + 1 || total < 20) return null;
  const chunks = [];
  let i = 12;
  let image = false;
  while (i < total) {
    if (i + 8 > total) return null;
    const type = ascii(b, i, 4);
    const size = u32le(b, i + 4);
    const padded = size + (size & 1);
    if (i + 8 + size > total) return null;
    const payload = b.subarray(i + 8, i + 8 + size);
    if (type === "VP8 ") {
      if (size < 10 || payload[3] !== 0x9d || payload[4] !== 0x01 || payload[5] !== 0x2a) return null;
      image = true;
    } else if (type === "VP8L") {
      if (size < 5 || payload[0] !== 0x2f) return null;
      image = true;
    } else if (type === "ANMF") {
      image = true;
    }
    if (type !== "EXIF" && type !== "XMP ") {
      const body = new Uint8Array(8 + padded);
      body.set(b.subarray(i, i + 8 + size));
      if (type === "VP8X") {
        if (size < 10) return null;
        body[8] &= ~(0x08 | 0x04); // EXIF and XMP flags off
      }
      chunks.push(body);
    }
    i += 8 + padded;
  }
  if (!image) return null;
  const inner = chunks.reduce((n, c) => n + c.length, 0);
  const head = new Uint8Array(12);
  head.set(b.subarray(0, 4), 0);
  head[4] = (inner + 4) & 0xff;
  head[5] = ((inner + 4) >>> 8) & 0xff;
  head[6] = ((inner + 4) >>> 16) & 0xff;
  head[7] = ((inner + 4) >>> 24) & 0xff;
  head.set(b.subarray(8, 12), 8);
  return concat([head, ...chunks]);
}

/** Clean an upload. Returns {bytes, type} or null when it is not a real image of its sniffed type. */
export function cleanImage(bytes) {
  const type = sniff(bytes);
  if (!type) return null;
  const out = type === "image/jpeg" ? cleanJpeg(bytes) : type === "image/png" ? cleanPng(bytes) : cleanWebp(bytes);
  return out ? { bytes: out, type } : null;
}
