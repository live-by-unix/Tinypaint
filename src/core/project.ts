import { uid, hexToRgba, base64ToBytes, bytesToBase64 } from './util';
import { makeBuffer, compositeLayers, scaleNearest } from './raster';
import type { Layer, Frame, Project } from './types';

export function createLayer(name = 'Layer 1', w = 32, h = 32): Layer {
  return {
    id: uid('layer'),
    name,
    visible: true,
    opacity: 1,
    width: w,
    height: h,
    data: makeBuffer(w, h),
  };
}

export function createFrame(name: string, w: number, h: number, layers = 1): Frame {
  return {
    id: uid('frame'),
    name,
    layers: Array.from({ length: Math.max(1, layers) }, (_, i) => createLayer(i === 0 ? 'Layer 1' : `Layer ${i + 1}`, w, h)),
  };
}

export function createProject(w = 64, h = 64, palette: string[] = []): Project {
  return {
    name: 'Untitled',
    width: w,
    height: h,
    frames: [createFrame('Frame 1', w, h)],
    palette,
    activeFrame: 0,
  };
}

export function getFrame(project: Project, index = project.activeFrame): Frame {
  return project.frames[clampIndex(index, project.frames.length)];
}

export function clampIndex(i: number, n: number): number {
  return Math.max(0, Math.min(n - 1, i));
}

export function compositeFrame(frame: Frame, w: number, h: number): Uint8ClampedArray {
  return compositeLayers(frame.layers, w, h);
}

export function frameToCanvas(frame: Frame, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  img.data.set(compositeFrame(frame, w, h));
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Serialize a project to a JSON string. Pixels are stored as base64 RGBA. */
export function serializeProject(p: Project): string {
  return JSON.stringify({
    app: 'tinypaint',
    version: 1,
    name: p.name,
    width: p.width,
    height: p.height,
    activeFrame: p.activeFrame,
    palette: p.palette,
    frames: p.frames.map((f) => ({
      id: f.id,
      name: f.name,
      layers: f.layers.map((l) => ({
        id: l.id,
        name: l.name,
        visible: l.visible,
        opacity: l.opacity,
        width: l.width,
        height: l.height,
        data: bytesToBase64(l.data),
      })),
    })),
  });
}

export function deserializeProject(json: string): Project {
  const o = JSON.parse(json);
  if (o.app !== 'tinypaint' || !Array.isArray(o.frames)) {
    throw new Error('Not a Tinypaint project file');
  }
  const frames: Frame[] = o.frames.map((f: any) => ({
    id: f.id || uid('frame'),
    name: f.name || 'Frame',
    layers: (f.layers || []).map((l: any) => {
      const w = l.width || o.width, h = l.height || o.height;
      return {
        id: l.id || uid('layer'),
        name: l.name || 'Layer',
        visible: l.visible !== false,
        opacity: typeof l.opacity === 'number' ? l.opacity : 1,
        width: w,
        height: h,
        data: base64ToClamped(l.data || '', w, h),
      } satisfies Layer;
    }),
  }));
  if (frames.length === 0) frames.push(createFrame('Frame 1', o.width, o.height));
  for (const f of frames) {
    if (f.layers.length === 0) f.layers.push(createLayer('Layer 1', o.width, o.height));
  }
  return {
    name: o.name || 'Untitled',
    width: o.width,
    height: o.height,
    frames,
    palette: Array.isArray(o.palette) ? o.palette : [],
    activeFrame: typeof o.activeFrame === 'number' ? Math.min(o.activeFrame, frames.length - 1) : 0,
  };
}

/** Fit an RGBA buffer of arbitrary size onto the project canvas (nearest neighbor). */
export function fitToProject(data: Uint8ClampedArray, w: number, h: number, pw: number, ph: number): Uint8ClampedArray {
  return scaleNearest(data, w, h, pw, ph);
}

/** Read an image file into an RGBA buffer (no scaling). */
export async function imageFileToRgba(file: Blob): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { data: img.data, width: bmp.width, height: bmp.height };
}

export function rgbaToDataURL(data: Uint8ClampedArray, w: number, h: number): string {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

function base64ToClamped(b64: string, w: number, h: number): Uint8ClampedArray {
  const bytes = base64ToBytes(b64);
  if (bytes.length === w * h * 4) return new Uint8ClampedArray(bytes);
  return makeBuffer(w, h);
}

export { hexToRgba };
