import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { encodeAPNG } from './apng';
import { scaleNearest } from '../core/raster';
import { rgbaToHex } from '../core/util';

export interface ExportFrame {
  data: Uint8ClampedArray; // RGBA
  width: number;
  height: number;
}

export interface ExportOptions {
  /** frames per second for animated formats */
  fps: number;
  /** background used when flattening alpha for formats without transparency */
  background: string; // hex
}

function canvasFromRgba(f: ExportFrame): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = f.width; c.height = f.height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(f.width, f.height);
  img.data.set(f.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

function blobFromCanvas(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve(b) : reject(new Error(`Could not encode ${type}`))), type, quality);
  });
}

/** Flatten RGBA over a solid background color. */
export function flatten(data: Uint8ClampedArray, bgHex: string): Uint8ClampedArray {
  const h = bgHex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const br = (n >> 16) & 255, bg = (n >> 8) & 255, bb = n & 255;
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    out[i] = data[i] * a + br * (1 - a);
    out[i + 1] = data[i + 1] * a + bg * (1 - a);
    out[i + 2] = data[i + 2] * a + bb * (1 - a);
    out[i + 3] = 255;
  }
  return out;
}

export async function exportPNG(frame: ExportFrame): Promise<Blob> {
  return blobFromCanvas(canvasFromRgba(frame), 'image/png');
}

export async function exportJPEG(frame: ExportFrame, opts: ExportOptions): Promise<Blob> {
  const flat: ExportFrame = { data: flatten(frame.data, opts.background), width: frame.width, height: frame.height };
  return blobFromCanvas(canvasFromRgba(flat), 'image/jpeg', 0.92);
}

export async function exportWebP(frame: ExportFrame, opts: ExportOptions): Promise<Blob> {
  const flat: ExportFrame = { data: flatten(frame.data, opts.background), width: frame.width, height: frame.height };
  return blobFromCanvas(canvasFromRgba(flat), 'image/webp', 0.95);
}

/** 32-bit BMP (BITMAPINFOHEADER). Alpha is preserved in the 4th byte. */
export function encodeBMP(frame: ExportFrame): Uint8Array {
  const { width: w, height: h, data } = frame;
  const rowSize = w * 4;
  const imgSize = rowSize * h;
  const out = new Uint8Array(54 + imgSize);
  const dv = new DataView(out.buffer);
  // BITMAPFILEHEADER
  out[0] = 0x42; out[1] = 0x4d; // 'BM'
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, 54, true);
  // BITMAPINFOHEADER
  dv.setUint32(14, 40, true);
  dv.setInt32(18, w, true);
  dv.setInt32(22, h, true); // positive = bottom-up
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 32, true);
  dv.setUint32(34, imgSize, true);
  dv.setUint32(38, 2835, true);
  dv.setUint32(42, 2835, true);
  // pixel data, bottom-up, BGRA
  for (let y = 0; y < h; y++) {
    const srcY = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const si = (srcY * w + x) * 4;
      const di = 54 + y * rowSize + x * 4;
      out[di] = data[si + 2];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si];
      out[di + 3] = data[si + 3];
    }
  }
  return out;
}

export function exportBMP(frame: ExportFrame): Blob {
  return new Blob([encodeBMP(frame).buffer as ArrayBuffer], { type: 'image/bmp' });
}

/** ICO file embedding PNG-compressed images at 16/32/48/256 px. */
export async function exportICO(frame: ExportFrame): Promise<Blob> {
  const sizes = [16, 32, 48, 256];
  const pngs: { size: number; data: Uint8Array }[] = [];
  for (const s of sizes) {
    const scaled: ExportFrame = {
      data: scaleNearest(frame.data, frame.width, frame.height, s, s),
      width: s,
      height: s,
    };
    const blob = await exportPNG(scaled);
    pngs.push({ size: s, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  const headerSize = 6 + 16 * pngs.length;
  const total = headerSize + pngs.reduce((n, p) => n + p.data.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out[2] = 1; // idType = icon (bytes 0-1 reserved = 0)
  dv.setUint16(4, pngs.length, true); // idCount
  let off = headerSize;
  pngs.forEach((p, i) => {
    const e = 6 + i * 16;
    out[e] = p.size >= 256 ? 0 : p.size; // width (0 = 256)
    out[e + 1] = p.size >= 256 ? 0 : p.size; // height
    out[e + 2] = 0; // palette
    out[e + 3] = 0; // reserved
    dv.setUint16(e + 4, 1, true); // planes
    dv.setUint16(e + 6, 32, true); // bpp
    dv.setUint32(e + 8, p.data.length, true);
    dv.setUint32(e + 12, off, true);
    out.set(p.data, off);
    off += p.data.length;
  });
  return new Blob([out.buffer as ArrayBuffer], { type: 'image/x-icon' });
}

/** SVG with one <rect> per horizontal run of identical pixels. */
export function exportSVG(frame: ExportFrame): Blob {
  const { width: w, height: h, data } = frame;
  const rects: string[] = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const i = (y * w + x) * 4;
      const color = rgbaToHex(data[i], data[i + 1], data[i + 2]);
      const alpha = data[i + 3] / 255;
      if (alpha === 0) { x++; continue; }
      let x2 = x;
      while (x2 + 1 < w) {
        const j = (y * w + x2 + 1) * 4;
        if (data[j + 3] === 0 || rgbaToHex(data[j], data[j + 1], data[j + 2]) !== color || data[j + 3] !== data[i + 3]) break;
        x2++;
      }
      const fill = alpha === 1 ? color : `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
      rects.push(`<rect x="${x}" y="${y}" width="${x2 - x + 1}" height="1" fill="${fill}"/>`);
      x = x2 + 1;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" shape-rendering="crispEdges" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#00000000"/>${rects.join('')}</svg>`;
  return new Blob([svg], { type: 'image/svg+xml' });
}

export async function exportGIF(frames: ExportFrame[], opts: ExportOptions): Promise<Blob> {
  if (frames.length === 0) throw new Error('No frames');
  const w = frames[0].width, h = frames[0].height;
  // Concatenate all frames for a single global quantization pass.
  const all = new Uint8ClampedArray(w * h * 4 * frames.length);
  frames.forEach((f, i) => all.set(f.data, i * w * h * 4));
  const palette = quantize(all, 256, { format: 'rgba4444', oneBitAlpha: true });
  const indexed = applyPalette(all, palette, 'rgba4444');
  // Find a fully-transparent palette index to use as GIF transparency.
  let transparentIndex = -1;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    if (p.length === 4 && p[3] === 0) { transparentIndex = i; break; }
  }
  const delay = Math.max(20, Math.round(1000 / Math.max(1, opts.fps)));
  const gif = GIFEncoder();
  const pxPerFrame = w * h;
  frames.forEach((f, fi) => {
    const idx = indexed.slice(fi * pxPerFrame, (fi + 1) * pxPerFrame);
    // Force sub-opaque source pixels onto the transparent index.
    if (transparentIndex >= 0) {
      for (let p = 0; p < pxPerFrame; p++) {
        if (f.data[p * 4 + 3] < 128) idx[p] = transparentIndex;
      }
    }
    const frameOpts: Record<string, unknown> = { delay };
    if (fi === 0) {
      frameOpts.palette = palette;
      frameOpts.repeat = 0;
    }
    if (transparentIndex >= 0) {
      frameOpts.transparent = true;
      frameOpts.transparentIndex = transparentIndex;
    }
    gif.writeFrame(idx, w, h, frameOpts);
  });
  gif.finish();
  return new Blob([gif.bytes().slice().buffer as ArrayBuffer], { type: 'image/gif' });
}

async function canvasToPngBytes(c: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await blobFromCanvas(c, 'image/png');
  return new Uint8Array(await blob.arrayBuffer());
}

export async function exportAPNG(frames: ExportFrame[], opts: ExportOptions): Promise<Blob> {
  if (frames.length === 0) throw new Error('No frames');
  const pngs: Uint8Array[] = [];
  for (const f of frames) pngs.push(await canvasToPngBytes(canvasFromRgba(f)));
  const delayMs = 1000 / Math.max(1, opts.fps);
  const bytes = encodeAPNG(pngs, delayMs);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/apng' });
}

export type ExportFormatId = 'png' | 'jpeg' | 'webp' | 'bmp' | 'ico' | 'svg' | 'gif' | 'apng';

export const EXPORT_FORMATS: { id: ExportFormatId; label: string; ext: string; animated: boolean }[] = [
  { id: 'png', label: 'PNG image', ext: 'png', animated: false },
  { id: 'jpeg', label: 'JPEG image', ext: 'jpg', animated: false },
  { id: 'webp', label: 'WebP image', ext: 'webp', animated: false },
  { id: 'bmp', label: 'BMP image', ext: 'bmp', animated: false },
  { id: 'ico', label: 'ICO icon (multi-size)', ext: 'ico', animated: false },
  { id: 'svg', label: 'SVG vector', ext: 'svg', animated: false },
  { id: 'gif', label: 'Animated GIF', ext: 'gif', animated: true },
  { id: 'apng', label: 'Animated PNG (APNG)', ext: 'apng', animated: true },
];

/** Dispatch an export. `frames` should contain every animation frame for animated formats.
 *  `activeIndex` selects which frame static formats export (defaults to last). */
export async function exportImage(format: ExportFormatId, frames: ExportFrame[], opts: ExportOptions, baseName: string, activeIndex?: number): Promise<{ blob: Blob; filename: string }> {
  const def = EXPORT_FORMATS.find((f) => f.id === format)!;
  const current = frames[activeIndex ?? frames.length - 1] ?? frames[0];
  let blob: Blob;
  switch (format) {
    case 'png': blob = await exportPNG(current); break;
    case 'jpeg': blob = await exportJPEG(current, opts); break;
    case 'webp': blob = await exportWebP(current, opts); break;
    case 'bmp': blob = exportBMP(current); break;
    case 'ico': blob = await exportICO(current); break;
    case 'svg': blob = exportSVG(current); break;
    case 'gif': blob = await exportGIF(frames, opts); break;
    case 'apng': blob = await exportAPNG(frames, opts); break;
  }
  return { blob, filename: `${baseName || 'untitled'}.${def.ext}` };
}
