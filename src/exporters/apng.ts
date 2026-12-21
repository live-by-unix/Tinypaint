/**
 * Minimal APNG (animated PNG) encoder.
 * Takes already-encoded PNG byte streams (one per frame) and repackages
 * them into a single APNG file with acTL/fcTL/fdAT chunks.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

interface ParsedPng {
  ihdr: Uint8Array;
  idat: Uint8Array; // concatenated IDAT payloads
  /** ancillary chunks located before the first IDAT (sRGB, gAMA, pHYs, ...) */
  preIdat: { type: string; data: Uint8Array }[];
  width: number;
  height: number;
}

function parsePng(bytes: Uint8Array): ParsedPng {
  if (bytes.length < 8 || !PNG_SIG.every((b, i) => bytes[i] === b)) {
    throw new Error('Invalid PNG data');
  }
  let pos = 8;
  let ihdr: Uint8Array | null = null;
  let width = 0, height = 0;
  const idatParts: Uint8Array[] = [];
  const preIdat: { type: string; data: Uint8Array }[] = [];
  let seenIdat = false;
  while (pos + 12 <= bytes.length) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset + pos);
    const len = dv.getUint32(0);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      ihdr = data.slice();
      width = new DataView(data.buffer).getUint32(0);
      height = new DataView(data.buffer).getUint32(4);
    } else if (type === 'IDAT') {
      seenIdat = true;
      idatParts.push(data.slice());
    } else if (type === 'IEND') {
      break;
    } else if (!seenIdat) {
      preIdat.push({ type, data: data.slice() });
    }
    pos += 12 + len;
  }
  if (!ihdr || idatParts.length === 0) throw new Error('PNG missing IHDR/IDAT');
  const total = idatParts.reduce((n, p) => n + p.length, 0);
  const idat = new Uint8Array(total);
  let off = 0;
  for (const p of idatParts) { idat.set(p, off); off += p.length; }
  return { ihdr, idat, preIdat, width, height };
}

function fctl(seq: number, w: number, h: number, delayMs: number): Uint8Array {
  const d = new Uint8Array(26);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, seq);
  dv.setUint32(4, w);
  dv.setUint32(8, h);
  // x_offset=0 (4), y_offset=0 (4) already zero
  dv.setUint16(16, Math.round(delayMs)); // delay_num
  dv.setUint16(18, 1000);               // delay_den
  d[20] = 1; // dispose_op: restore to background
  d[21] = 0; // blend_op: source
  return d;
}

/**
 * Encode a list of PNG-encoded frames into an APNG.
 * @param pngFrames each element is a complete PNG file (Uint8Array)
 * @param delayMs per-frame delay in milliseconds
 */
export function encodeAPNG(pngFrames: Uint8Array[], delayMs: number): Uint8Array {
  if (pngFrames.length === 0) throw new Error('No frames to encode');
  const parsed = pngFrames.map(parsePng);
  const w = parsed[0].width, h = parsed[0].height;
  const parts: Uint8Array[] = [PNG_SIG];

  parts.push(chunk('IHDR', parsed[0].ihdr));
  // acTL: num_frames, num_plays (0 = infinite)
  const actl = new Uint8Array(8);
  new DataView(actl.buffer).setUint32(0, pngFrames.length);
  new DataView(actl.buffer).setUint32(4, 0);
  parts.push(chunk('acTL', actl));

  for (const p of parsed[0].preIdat) parts.push(chunk(p.type, p.data));

  let seq = 0;
  // First frame doubles as the default image (IDAT).
  parts.push(chunk('fcTL', fctl(seq++, w, h, delayMs)));
  parts.push(chunk('IDAT', parsed[0].idat));

  for (let i = 1; i < parsed.length; i++) {
    const p = parsed[i];
    parts.push(chunk('fcTL', fctl(seq++, p.width, p.height, delayMs)));
    const fdat = new Uint8Array(4 + p.idat.length);
    new DataView(fdat.buffer).setUint32(0, seq++);
    fdat.set(p.idat, 4);
    parts.push(chunk('fdAT', fdat));
  }

  parts.push(chunk('IEND', new Uint8Array(0)));

  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
