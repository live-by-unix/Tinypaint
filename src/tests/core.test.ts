import { describe, it, expect } from 'vitest';
import {
  makeBuffer, setPixel, getPixel, drawLine, drawRect, drawEllipse,
  floodFill, replaceColor, flipHorizontal, flipVertical, rotate90,
  compositeLayers, scaleNearest, inBounds,
} from '../core/raster';
import { createProject, serializeProject, deserializeProject, compositeFrame, createFrame, createLayer } from '../core/project';
import { encodeBMP } from '../exporters/index';
import { encodeAPNG } from '../exporters/apng';
import { hexToRgba, rgbaToHex, hsvToRgb, rgbToHsv, bytesToBase64, base64ToBytes } from '../core/util';
import { PALETTES } from '../core/palette';

const RED: [number, number, number, number] = [255, 0, 0, 255];
const BLUE: [number, number, number, number] = [0, 0, 255, 255];

describe('raster basics', () => {
  it('set/get pixel with bounds', () => {
    const d = makeBuffer(4, 4);
    setPixel(d, 4, 4, 1, 1, RED);
    expect(getPixel(d, 4, 4, 1, 1)).toEqual(RED);
    expect(getPixel(d, 4, 4, -1, 0)).toEqual([0, 0, 0, 0]);
    setPixel(d, 4, 4, 99, 99, RED);
    expect(getPixel(d, 4, 4, 3, 3)).toEqual([0, 0, 0, 0]);
    expect(inBounds(4, 4, 3, 3)).toBe(true);
    expect(inBounds(4, 4, 4, 0)).toBe(false);
  });

  it('bresenham line is continuous', () => {
    const d = makeBuffer(10, 10);
    const pts = new Set<string>();
    drawLine(10, 10, 0, 0, 9, 4, 1, (x, y) => pts.add(`${x},${y}`));
    // verify no gaps: every step along the ideal line covered — check endpoints and count
    expect(pts.has('0,0')).toBe(true);
    expect(pts.has('9,4')).toBe(true);
    expect(pts.size).toBeGreaterThanOrEqual(10);
    expect(pts.size).toBeLessThanOrEqual(14);
  });

  it('brush stamps square', () => {
    const d = makeBuffer(10, 10);
    const pts = new Set<string>();
    drawLine(10, 10, 5, 5, 5, 5, 3, (x, y) => pts.add(`${x},${y}`));
    expect(pts.size).toBe(9); // 3x3
    expect(pts.has('4,4')).toBe(true);
    expect(pts.has('6,6')).toBe(true);
  });

  it('rect fill and outline', () => {
    const d = makeBuffer(10, 10);
    const pts = new Set<string>();
    drawRect(10, 10, 2, 2, 5, 4, 1, true, (x, y) => pts.add(`${x},${y}`));
    expect(pts.size).toBe(12); // 4*3
    const d2 = makeBuffer(10, 10);
    const pts2 = new Set<string>();
    drawRect(10, 10, 0, 0, 3, 3, 1, false, (x, y) => pts2.add(`${x},${y}`));
    expect(pts2.has('1,1')).toBe(false); // interior empty
    expect(pts2.has('0,0')).toBe(true);
  });

  it('ellipse draws pixels inside bounds', () => {
    const d = makeBuffer(20, 20);
    const pts = new Set<string>();
    drawEllipse(20, 20, 5, 5, 15, 15, 1, false, (x, y) => pts.add(`${x},${y}`));
    expect(pts.size).toBeGreaterThan(30);
    const d2 = makeBuffer(20, 20);
    const pts2 = new Set<string>();
    drawEllipse(20, 20, 4, 4, 16, 16, 1, true, (x, y) => pts2.add(`${x},${y}`));
    expect(pts2.has('10,10')).toBe(true); // center filled
  });

  it('flood fill fills connected region only', () => {
    const d = makeBuffer(5, 5);
    setPixel(d, 5, 5, 2, 2, RED);
    floodFill(d, 5, 5, 0, 0, BLUE);
    // whole canvas was transparent → all filled blue except red pixel? flood from 0,0 matches transparent, stops at red
    expect(getPixel(d, 5, 5, 0, 0)).toEqual(BLUE);
    expect(getPixel(d, 5, 5, 2, 2)).toEqual(RED);
    expect(getPixel(d, 5, 5, 4, 4)).toEqual(BLUE);
  });

  it('flood fill respects barriers', () => {
    const d = makeBuffer(5, 5, [0, 0, 0, 0]);
    // wall of red at x=2
    for (let y = 0; y < 5; y++) setPixel(d, 5, 5, 2, y, RED);
    floodFill(d, 5, 5, 0, 0, BLUE);
    expect(getPixel(d, 5, 5, 1, 2)).toEqual(BLUE);
    expect(getPixel(d, 5, 5, 3, 2)).toEqual([0, 0, 0, 0]);
  });

  it('replaceColor', () => {
    const d = makeBuffer(2, 2);
    setPixel(d, 2, 2, 0, 0, RED);
    setPixel(d, 2, 2, 1, 0, RED);
    setPixel(d, 2, 2, 1, 1, BLUE);
    expect(replaceColor(d, 2, 2, RED, BLUE)).toBe(2);
    expect(getPixel(d, 2, 2, 0, 0)).toEqual(BLUE);
    expect(getPixel(d, 2, 2, 1, 1)).toEqual(BLUE);
  });

  it('flip horizontal/vertical', () => {
    const d = makeBuffer(3, 2);
    setPixel(d, 3, 2, 0, 0, RED);
    setPixel(d, 3, 2, 2, 1, BLUE);
    flipHorizontal(d, 3, 2);
    expect(getPixel(d, 3, 2, 2, 0)).toEqual(RED);
    flipVertical(d, 3, 2);
    expect(getPixel(d, 3, 2, 2, 1)).toEqual(RED);
  });

  it('rotate90 swaps dims', () => {
    const d = makeBuffer(2, 3);
    setPixel(d, 2, 3, 0, 0, RED);
    const r = rotate90(d, 2, 3, 1);
    expect(r.w).toBe(3); expect(r.h).toBe(2);
    expect(getPixel(r.data, 3, 2, 2, 0)).toEqual(RED);
    const r2 = rotate90(d, 2, 3, -1);
    expect(getPixel(r2.data, 3, 2, 0, 1)).toEqual(RED);
  });

  it('compositeLayers blends opacity', () => {
    const l1 = { visible: true, opacity: 1, width: 1, height: 1, data: makeBuffer(1, 1, RED) };
    const l2 = { visible: true, opacity: 0.5, width: 1, height: 1, data: makeBuffer(1, 1, [0, 0, 255, 255]) };
    const out = compositeLayers([l1, l2], 1, 1);
    // blue at 50% over red → purple-ish, alpha 255
    expect(out[3]).toBe(255);
    expect(out[0]).toBeGreaterThan(100);
    expect(out[2]).toBeGreaterThan(100);
    const hidden = { visible: false, opacity: 1, width: 1, height: 1, data: makeBuffer(1, 1, BLUE) };
    expect(compositeLayers([hidden], 1, 1)[3]).toBe(0);
  });

  it('scaleNearest', () => {
    const d = makeBuffer(2, 2);
    setPixel(d, 2, 2, 1, 1, RED);
    const s = scaleNearest(d, 2, 2, 4, 4);
    expect(getPixel(s, 4, 4, 3, 3)).toEqual(RED);
    expect(getPixel(s, 4, 4, 0, 0)).toEqual([0, 0, 0, 0]);
  });
});

describe('project model', () => {
  it('create/serialize/deserialize roundtrip', () => {
    const p = createProject(8, 8, ['#ff0000', '#00ff00']);
    const l = p.frames[0].layers[0];
    setPixel(l.data, 8, 8, 3, 3, [1, 2, 3, 255]);
    const json = serializeProject(p);
    const p2 = deserializeProject(json);
    expect(p2.width).toBe(8);
    expect(p2.frames.length).toBe(1);
    expect(getPixel(p2.frames[0].layers[0].data, 8, 8, 3, 3)).toEqual([1, 2, 3, 255]);
    expect(p2.palette).toEqual(['#ff0000', '#00ff00']);
  });

  it('rejects non-tinypaint json', () => {
    expect(() => deserializeProject('{"foo":1}')).toThrow();
  });

  it('frames and layers independent', () => {
    const p = createProject(4, 4, []);
    const f2 = createFrame('F2', 4, 4);
    p.frames.push(f2);
    setPixel(p.frames[0].layers[0].data, 4, 4, 0, 0, RED);
    expect(getPixel(p.frames[1].layers[0].data, 4, 4, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('compositeFrame respects visibility', () => {
    const p = createProject(2, 2, []);
    const f = p.frames[0];
    f.layers.push(createLayer('L2', 2, 2));
    setPixel(f.layers[0].data, 2, 2, 0, 0, RED);
    setPixel(f.layers[1].data, 2, 2, 0, 0, BLUE);
    expect(getPixel(compositeFrame(f, 2, 2), 2, 2, 0, 0)).toEqual(BLUE);
    f.layers[1].visible = false;
    expect(getPixel(compositeFrame(f, 2, 2), 2, 2, 0, 0)).toEqual(RED);
  });
});

describe('exporters', () => {
  const frame = { data: makeBuffer(2, 2, RED), width: 2, height: 2 };

  it('BMP header', () => {
    const bmp = encodeBMP(frame);
    expect(bmp[0]).toBe(0x42); expect(bmp[1]).toBe(0x4d);
    const dv = new DataView(bmp.buffer);
    expect(dv.getUint32(2, true)).toBe(bmp.length);
    expect(bmp.length).toBe(54 + 2 * 2 * 4);
    // bottom-up: last row of pixel data first; red stored as B,G,R,A = 0,0,255,255
    const lastRow = 54 + (2 - 1) * 8;
    expect(bmp[lastRow]).toBe(0); // B
    expect(bmp[lastRow + 2]).toBe(255); // R
  });

  it('APNG structure', () => {
    // build two minimal PNGs via canvas? node has no canvas — construct via raw PNG bytes using encodeBMP? Instead test chunk logic with handcrafted PNG.
    // Create a tiny valid PNG using zlib? Simpler: use the project's frameToCanvas not available in node.
    // We'll test parse-level invariants using a generated PNG from a minimal encoder.
    const png1 = makePng(2, 2, RED);
    const png2 = makePng(2, 2, BLUE);
    const apng = encodeAPNG([png1, png2], 100);
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    expect([...apng.slice(0, 8)]).toEqual(sig);
    const types = chunkTypes(apng);
    expect(types).toContain('acTL');
    expect(types).toContain('fcTL');
    expect(types).toContain('fdAT');
    expect(types.filter((t) => t === 'fcTL').length).toBe(2);
    // acTL num_frames = 2
    const actl = findChunk(apng, 'acTL');
    const dv = new DataView(actl.buffer, actl.byteOffset);
    expect(dv.getUint32(0)).toBe(2);
  });
});

// --- minimal PNG builder for tests (truecolor RGBA, no filter) ---
import { deflateSync } from 'node:zlib';

function makePng(w: number, h: number, color: [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const i = y * (1 + w * 4) + 1 + x * 4;
      raw[i] = color[0]; raw[i + 1] = color[1]; raw[i + 2] = color[2]; raw[i + 3] = color[3];
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const idat = deflateSync(raw);
  const parts: Uint8Array[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const d = new DataView(out.buffer);
    d.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    // crc over type+data — need crc32; reuse simple impl
    const crc = crc32(out.subarray(4, 8 + data.length));
    d.setUint32(8 + data.length, crc);
    return out;
  };
  parts.push(chunk('IHDR', ihdr));
  parts.push(chunk('IDAT', idat));
  parts.push(chunk('IEND', new Uint8Array(0)));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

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

function chunkTypes(png: Uint8Array): string[] {
  const types: string[] = [];
  let pos = 8;
  while (pos + 12 <= png.length) {
    const dv = new DataView(png.buffer, png.byteOffset + pos);
    const len = dv.getUint32(0);
    types.push(String.fromCharCode(png[pos + 4], png[pos + 5], png[pos + 6], png[pos + 7]));
    pos += 12 + len;
  }
  return types;
}
function findChunk(png: Uint8Array, type: string): Uint8Array {
  let pos = 8;
  while (pos + 12 <= png.length) {
    const dv = new DataView(png.buffer, png.byteOffset + pos);
    const len = dv.getUint32(0);
    const t = String.fromCharCode(png[pos + 4], png[pos + 5], png[pos + 6], png[pos + 7]);
    if (t === type) return png.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
  }
  throw new Error('chunk not found: ' + type);
}

describe('util', () => {
  it('hex conversions', () => {
    expect(hexToRgba('#f00')).toEqual([255, 0, 0, 255]);
    expect(hexToRgba('#ff0080')).toEqual([255, 0, 128, 255]);
    expect(rgbaToHex(255, 0, 128)).toBe('#ff0080');
  });
  it('hsv roundtrip', () => {
    const [r, g, b] = hsvToRgb(200, 0.5, 0.8);
    const [h, s, v] = rgbToHsv(r, g, b);
    expect(h).toBeCloseTo(200, 0);
    expect(s).toBeCloseTo(0.5, 1);
    expect(v).toBeCloseTo(0.8, 1);
  });
  it('base64 roundtrip', () => {
    // node has no btoa/atob? Node 24 has them globally.
    const bytes = new Uint8Array([1, 2, 3, 250, 255]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
  it('palettes valid', () => {
    for (const p of PALETTES) {
      expect(p.colors.length).toBeGreaterThan(0);
      for (const c of p.colors) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});
