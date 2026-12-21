import { clamp } from './util';

export type PutPixel = (x: number, y: number) => void;

export function inBounds(w: number, h: number, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < w && y < h;
}

export function makeBuffer(w: number, h: number, fill?: [number, number, number, number]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  if (fill) {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = fill[0]; d[i + 1] = fill[1]; d[i + 2] = fill[2]; d[i + 3] = fill[3];
    }
  }
  return d;
}

export function getPixel(data: Uint8ClampedArray, w: number, h: number, x: number, y: number): [number, number, number, number] {
  if (!inBounds(w, h, x, y)) return [0, 0, 0, 0];
  const i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

export function setPixel(data: Uint8ClampedArray, w: number, h: number, x: number, y: number, rgba: [number, number, number, number]): void {
  if (!inBounds(w, h, x, y)) return;
  const i = (y * w + x) * 4;
  data[i] = rgba[0]; data[i + 1] = rgba[1]; data[i + 2] = rgba[2]; data[i + 3] = rgba[3];
}

/** Brush sizes are odd numbers 1..15; stamp is a centered square. */
export function brushRadius(size: number): number {
  return Math.max(0, Math.floor(size / 2));
}

export function stampBrush(w: number, h: number, cx: number, cy: number, size: number, put: PutPixel): void {
  const r = brushRadius(size);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, y = cy + dy;
      if (inBounds(w, h, x, y)) put(x, y);
    }
  }
}

/** Pixel-perfect Bresenham line. */
export function drawLine(w: number, h: number, x0: number, y0: number, x1: number, y1: number, size: number, put: PutPixel): void {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    stampBrush(w, h, x0, y0, size, put);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

export function drawRect(w: number, h: number, x0: number, y0: number, x1: number, y1: number, size: number, filled: boolean, put: PutPixel): void {
  let xa = Math.min(x0, x1), xb = Math.max(x0, x1);
  let ya = Math.min(y0, y1), yb = Math.max(y0, y1);
  xa = clamp(Math.round(xa), 0, w - 1); xb = clamp(Math.round(xb), 0, w - 1);
  ya = clamp(Math.round(ya), 0, h - 1); yb = clamp(Math.round(yb), 0, h - 1);
  if (filled) {
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) put(x, y);
  } else {
    drawLine(w, h, xa, ya, xb, ya, size, put);
    drawLine(w, h, xb, ya, xb, yb, size, put);
    drawLine(w, h, xb, yb, xa, yb, size, put);
    drawLine(w, h, xa, yb, xa, ya, size, put);
  }
}

export function drawEllipse(w: number, h: number, x0: number, y0: number, x1: number, y1: number, size: number, filled: boolean, put: PutPixel): void {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rx = Math.max(0.5, Math.abs(x1 - x0) / 2);
  const ry = Math.max(0.5, Math.abs(y1 - y0) / 2);
  if (filled) {
    const r = brushRadius(size);
    for (let y = Math.max(0, Math.floor(cy - ry - r)); y <= Math.min(h - 1, Math.ceil(cy + ry + r)); y++) {
      const dy = Math.abs(y - cy);
      if (dy > ry) continue;
      const dx = rx * Math.sqrt(1 - (dy * dy) / (ry * ry));
      const lx = Math.round(cx - dx), hx = Math.round(cx + dx);
      for (let x = Math.max(0, lx - r); x <= Math.min(w - 1, hx + r); x++) {
        for (let oy = -r; oy <= r; oy++) {
          const yy = y + oy;
          if (inBounds(w, h, x, yy)) put(x, yy);
        }
      }
    }
    return;
  }
  // Sample the ellipse boundary densely, then connect samples with lines.
  const steps = Math.max(64, Math.ceil(Math.PI * (rx + ry)) * 2);
  let px = 0, py = 0;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const nx = Math.round(cx + rx * Math.cos(t));
    const ny = Math.round(cy + ry * Math.sin(t));
    if (i > 0) drawLine(w, h, px, py, nx, ny, size, put);
    px = nx; py = ny;
  }
}

export function colorsEqual(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/** Flood fill with exact color match by default; tolerance 0..255. */
export function floodFill(data: Uint8ClampedArray, w: number, h: number, x: number, y: number, rgba: [number, number, number, number], tolerance = 0, put?: PutPixel): void {
  if (!inBounds(w, h, x, y)) return;
  const start = getPixel(data, w, h, x, y);
  if (colorsEqual(start, rgba) && tolerance === 0) return;
  const match = (r: number, g: number, b: number, a: number): boolean => {
    if (tolerance === 0) return r === start[0] && g === start[1] && b === start[2] && a === start[3];
    const dr = Math.abs(r - start[0]), dg = Math.abs(g - start[1]), db = Math.abs(b - start[2]), da = Math.abs(a - start[3]);
    return Math.max(dr, dg, db, da) <= tolerance;
  };
  const visited = new Uint8Array(w * h);
  const stack: [number, number][] = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop()!;
    if (!inBounds(w, h, cx, cy)) continue;
    const idx = cy * w + cx;
    if (visited[idx]) continue;
    const i = idx * 4;
    if (!match(data[i], data[i + 1], data[i + 2], data[i + 3])) continue;
    visited[idx] = 1;
    if (put) put(cx, cy); else setPixel(data, w, h, cx, cy, rgba);
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
}

/** Replace every pixel exactly matching `from` with `to`. Returns count changed. */
export function replaceColor(data: Uint8ClampedArray, w: number, h: number, from: [number, number, number, number], to: [number, number, number, number]): number {
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === from[0] && data[i + 1] === from[1] && data[i + 2] === from[2] && data[i + 3] === from[3]) {
      data[i] = to[0]; data[i + 1] = to[1]; data[i + 2] = to[2]; data[i + 3] = to[3];
      count++;
    }
  }
  return count;
}

export function flipHorizontal(data: Uint8ClampedArray, w: number, h: number): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < Math.floor(w / 2); x++) {
      const a = (y * w + x) * 4, b = (y * w + (w - 1 - x)) * 4;
      for (let k = 0; k < 4; k++) {
        const t = data[a + k]; data[a + k] = data[b + k]; data[b + k] = t;
      }
    }
  }
}

export function flipVertical(data: Uint8ClampedArray, w: number, h: number): void {
  for (let y = 0; y < Math.floor(h / 2); y++) {
    const rowA = y * w * 4, rowB = (h - 1 - y) * w * 4;
    for (let i = 0; i < w * 4; i++) {
      const t = data[rowA + i]; data[rowA + i] = data[rowB + i]; data[rowB + i] = t;
    }
  }
}

/** Rotate 90° clockwise (dir=1) or counter-clockwise (dir=-1). Returns new {data,w,h}. */
export function rotate90(data: Uint8ClampedArray, w: number, h: number, dir: 1 | -1): { data: Uint8ClampedArray; w: number; h: number } {
  const out = new Uint8ClampedArray(data.length);
  const nw = h, nh = w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      let dx: number, dy: number;
      if (dir === 1) { dx = h - 1 - y; dy = x; }
      else { dx = y; dy = w - 1 - x; }
      const di = (dy * nw + dx) * 4;
      for (let k = 0; k < 4; k++) out[di + k] = data[si + k];
    }
  }
  return { data: out, w: nw, h: nh };
}

/** Composite visible layers with opacity into a single RGBA buffer. */
export function compositeLayers(layers: { visible: boolean; opacity: number; width: number; height: number; data: Uint8ClampedArray }[], w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (const layer of layers) {
    if (!layer.visible) continue;
    const op = clamp(layer.opacity, 0, 1);
    for (let i = 0; i < out.length; i += 4) {
      const a = (layer.data[i + 3] / 255) * op;
      if (a <= 0) continue;
      const da = out[i + 3] / 255;
      const oa = a + da * (1 - a);
      if (oa <= 0) continue;
      out[i]     = (layer.data[i]     * a + out[i]     * da * (1 - a)) / oa;
      out[i + 1] = (layer.data[i + 1] * a + out[i + 1] * da * (1 - a)) / oa;
      out[i + 2] = (layer.data[i + 2] * a + out[i + 2] * da * (1 - a)) / oa;
      out[i + 3] = oa * 255;
    }
  }
  return out;
}

/** Scale nearest-neighbor into a new buffer of nw x nh. */
export function scaleNearest(data: Uint8ClampedArray, w: number, h: number, nw: number, nh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 1, Math.floor((y * h) / nh));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 1, Math.floor((x * w) / nw));
      const si = (sy * w + sx) * 4, di = (y * nw + x) * 4;
      for (let k = 0; k < 4; k++) out[di + k] = data[si + k];
    }
  }
  return out;
}
