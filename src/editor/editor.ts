import type { Layer, Project, Selection, EditorSettings, ToolId } from '../core/types';
import { getFrame, clampIndex, compositeFrame, createProject, createFrame, createLayer } from '../core/project';
import {
  drawLine, drawRect, drawEllipse, floodFill, compositeLayers, colorsEqual,
  flipHorizontal, flipVertical, rotate90, setPixel, getPixel, inBounds,
  scaleNearest,
} from '../core/raster';
import { hexToRgba, rgbaToHex, uid, clamp } from '../core/util';

export interface Pt { x: number; y: number }

interface UndoEntry {
  layerId: string;
  before: Uint8ClampedArray;
  after?: Uint8ClampedArray;
}
type UndoGroup = UndoEntry[];

interface StrokeState {
  kind: 'free' | 'shape' | 'select';
  layer: Layer | null;
  start: Pt;
  last: Pt;
  end: Pt;
  undoGroup: UndoGroup | null;
  color?: [number, number, number, number];
  selHome?: Pt; // original selection position while moving
  moved?: boolean;
}

const MAX_UNDO = 100;

export class Editor {
  project: Project;
  settings: EditorSettings;
  activeLayerIndex = 0;
  selection: Selection | null = null;
  clipboard: { data: Uint8ClampedArray; w: number; h: number } | null = null;
  zoom = 8; // screen px per art px
  panX = 0;
  panY = 0;
  hover: Pt | null = null;
  playing = false;
  fps = 8;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private stroke: StrokeState | null = null;
  private pointers = new Map<number, Pt>();
  private panPointers = new Set<number>();
  private spaceDown = false;
  private pinchDist = 0;
  private undoStack: UndoGroup[] = [];
  private redoStack: UndoGroup[] = [];
  private dirty = true;
  private renderQueued = false;
  onChange: (() => void) | null = null; // structural change (project/frames/layers/selection/undo)
  onDirty: (() => void) | null = null; // pixel data changed (autosave)
  onStatus: ((msg: string) => void) | null = null;

  constructor(project: Project, settings?: Partial<EditorSettings>) {
    this.project = project;
    this.settings = {
      tool: 'pencil',
      color: '#ffffff',
      color2: '#000000',
      brushSize: 1,
      grid: true,
      onionSkin: true,
      showCheckerboard: true,
      ...settings,
    };
    this.clampLayerIndex();
  }

  // ---------- accessors ----------

  get frame() {
    return getFrame(this.project, this.project.activeFrame);
  }

  get layer(): Layer {
    const f = this.frame;
    return f.layers[clampIndex(this.activeLayerIndex, f.layers.length)];
  }

  set activeFrame(i: number) {
    this.project.activeFrame = clampIndex(i, this.project.frames.length);
    this.clampLayerIndex();
    this.selection = null;
    this.changed();
  }

  private clampLayerIndex() {
    this.activeLayerIndex = clampIndex(this.activeLayerIndex, this.frame.layers.length);
  }

  colorRgba(): [number, number, number, number] {
    return hexToRgba(this.settings.color);
  }

  color2Rgba(): [number, number, number, number] {
    return hexToRgba(this.settings.color2);
  }

  swapColors() {
    const t = this.settings.color;
    this.settings.color = this.settings.color2;
    this.settings.color2 = t;
    this.changed();
  }

  // ---------- undo ----------

  private snapshotLayers(layers: Layer[]): UndoGroup {
    return layers.map((l) => ({ layerId: l.id, before: l.data.slice() }));
  }

  private finishGroup(group: UndoGroup, layers: Layer[]) {
    const byId = new Map(layers.map((l) => [l.id, l]));
    for (const e of group) {
      const l = byId.get(e.layerId);
      if (l) e.after = l.data.slice();
    }
    this.undoStack.push(group);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
    this.onDirty?.();
    this.changed();
  }

  /** Run a mutation on the given layers with undo support. */
  private mutate(layers: Layer[], fn: () => void) {
    const group = this.snapshotLayers(layers);
    fn();
    this.finishGroup(group, layers);
  }

  undo(): boolean {
    const group = this.undoStack.pop();
    if (!group) return false;
    this.applyGroup(group, 'before');
    this.redoStack.push(group);
    this.changed();
    return true;
  }

  redo(): boolean {
    const group = this.redoStack.pop();
    if (!group) return false;
    this.applyGroup(group, 'after');
    this.undoStack.push(group);
    this.changed();
    return true;
  }

  private applyGroup(group: UndoGroup, which: 'before' | 'after') {
    const allLayers = this.project.frames.flatMap((f) => f.layers);
    const byId = new Map(allLayers.map((l) => [l.id, l]));
    for (const e of group) {
      const l = byId.get(e.layerId);
      const src = which === 'before' ? e.before : e.after;
      if (l && src) l.data.set(src);
    }
    this.dirty = true;
    this.onDirty?.();
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  clearHistory() {
    this.undoStack = [];
    this.redoStack = [];
  }

  // ---------- project ops ----------

  setProject(p: Project) {
    this.project = p;
    this.project.activeFrame = clampIndex(this.project.activeFrame, p.frames.length - 1);
    this.clampLayerIndex();
    this.selection = null;
    this.clipboard = null;
    this.clearHistory();
    this.changed();
  }

  newProject(w: number, h: number, palette: string[]) {
    this.setProject(createProject(w, h, palette));
    this.project.name = 'Untitled';
  }

  resizeCanvas(nw: number, nh: number) {
    nw = clamp(Math.round(nw), 1, 1024);
    nh = clamp(Math.round(nh), 1, 1024);
    if (nw === this.project.width && nh === this.project.height) return;
    this.mutate(this.project.frames.flatMap((f) => f.layers), () => {
      for (const f of this.project.frames) {
        for (const l of f.layers) {
          l.data = scaleNearest(l.data, l.width, l.height, nw, nh);
          l.width = nw; l.height = nh;
        }
      }
      this.project.width = nw;
      this.project.height = nh;
      if (this.selection) {
        this.selection.x = Math.min(this.selection.x, nw - 1);
        this.selection.y = Math.min(this.selection.y, nh - 1);
        this.selection.w = Math.min(this.selection.w, nw - this.selection.x);
        this.selection.h = Math.min(this.selection.h, nh - this.selection.y);
        this.selection = null;
      }
    });
  }

  // ---------- frames ----------

  addFrame() {
    const f = createFrame(`Frame ${this.project.frames.length + 1}`, this.project.width, this.project.height);
    this.project.frames.push(f);
    this.project.activeFrame = this.project.frames.length - 1;
    this.activeLayerIndex = 0;
    this.selection = null;
    this.changed();
  }

  duplicateFrame(i?: number) {
    const idx = i ?? this.project.activeFrame;
    const src = this.project.frames[idx];
    const f = createFrame(src.name + ' copy', this.project.width, this.project.height);
    f.layers = src.layers.map((l) => ({ ...l, id: uid('layer'), data: l.data.slice() }));
    this.project.frames.splice(idx + 1, 0, f);
    this.project.activeFrame = idx + 1;
    this.clampLayerIndex();
    this.changed();
  }

  deleteFrame(i?: number) {
    if (this.project.frames.length <= 1) return;
    const idx = i ?? this.project.activeFrame;
    this.project.frames.splice(idx, 1);
    this.project.activeFrame = clampIndex(Math.min(idx, this.project.frames.length - 1), this.project.frames.length);
    this.clampLayerIndex();
    this.selection = null;
    this.changed();
  }

  moveFrame(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= this.project.frames.length) return;
    const [f] = this.project.frames.splice(i, 1);
    this.project.frames.splice(j, 0, f);
    this.project.activeFrame = j;
    this.changed();
  }

  // ---------- layers ----------

  addLayer() {
    const l = createLayer(`Layer ${this.frame.layers.length + 1}`, this.project.width, this.project.height);
    this.frame.layers.push(l);
    this.activeLayerIndex = this.frame.layers.length - 1;
    this.changed();
  }

  deleteLayer(i?: number) {
    if (this.frame.layers.length <= 1) return;
    const idx = i ?? this.activeLayerIndex;
    this.frame.layers.splice(idx, 1);
    this.clampLayerIndex();
    this.changed();
  }

  duplicateLayer(i?: number) {
    const idx = i ?? this.activeLayerIndex;
    const src = this.frame.layers[idx];
    const copy = { ...src, id: uid('layer'), name: src.name + ' copy', data: src.data.slice() };
    this.frame.layers.splice(idx + 1, 0, copy);
    this.activeLayerIndex = idx + 1;
    this.changed();
  }

  moveLayer(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= this.frame.layers.length) return;
    const [l] = this.frame.layers.splice(i, 1);
    this.frame.layers.splice(j, 0, l);
    this.activeLayerIndex = j;
    this.changed();
  }

  selectLayer(i: number) {
    this.activeLayerIndex = clampIndex(i, this.frame.layers.length);
    this.changed();
  }

  // ---------- canvas edits ----------

  clearActiveLayer() {
    const l = this.layer;
    if (l.data.every((v) => v === 0)) return;
    this.mutate([l], () => l.data.fill(0));
  }

  clearFrame() {
    const layers = this.frame.layers.filter((l) => l.visible);
    this.mutate(layers, () => layers.forEach((l) => l.data.fill(0)));
  }

  fillCanvas(color?: string) {
    const rgba = hexToRgba(color ?? this.settings.color);
    const layers = this.frame.layers.filter((l) => l.visible);
    this.mutate(layers, () => layers.forEach((l) => { for (let i = 0; i < l.data.length; i += 4) { l.data[i] = rgba[0]; l.data[i+1] = rgba[1]; l.data[i+2] = rgba[2]; l.data[i+3] = rgba[3]; } }));
  }

  flipCanvasHorizontal() {
    const layers = this.frame.layers;
    this.mutate(layers, () => layers.forEach((l) => flipHorizontal(l.data, l.width, l.height)));
  }

  flipCanvasVertical() {
    const layers = this.frame.layers;
    this.mutate(layers, () => layers.forEach((l) => flipVertical(l.data, l.width, l.height)));
  }

  replaceColorEverywhere(fromHex: string, toHex: string) {
    const from = hexToRgba(fromHex), to = hexToRgba(toHex);
    const layers = this.project.frames.flatMap((f) => f.layers);
    this.mutate(layers, () => {
      for (const l of layers) {
        for (let i = 0; i < l.data.length; i += 4) {
          if (l.data[i] === from[0] && l.data[i+1] === from[1] && l.data[i+2] === from[2] && l.data[i+3] === from[3]) {
            l.data[i] = to[0]; l.data[i+1] = to[1]; l.data[i+2] = to[2]; l.data[i+3] = to[3];
          }
        }
      }
    });
  }

  // ---------- selection ----------

  private compositeInRect(x: number, y: number, w: number, h: number): Uint8ClampedArray {
    const comp = compositeFrame(this.frame, this.project.width, this.project.height);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const si = ((y + yy) * this.project.width + (x + xx)) * 4;
        const di = (yy * w + xx) * 4;
        for (let k = 0; k < 4; k++) out[di + k] = comp[si + k];
      }
    }
    return out;
  }

  /** Clear pixels where the given RGBA buffer has alpha>0, inside rect, across visible layers. */
  private clearMasked(x: number, y: number, mask: Uint8ClampedArray, mw: number, mh: number, layers: Layer[]) {
    for (const l of layers) {
      for (let yy = 0; yy < mh; yy++) {
        for (let xx = 0; xx < mw; xx++) {
          const mi = (yy * mw + xx) * 4;
          if (mask[mi + 3] === 0) continue;
          const px = x + xx, py = y + yy;
          if (px < 0 || py < 0 || px >= l.width || py >= l.height) continue;
          const li = (py * l.width + px) * 4;
          l.data[li] = l.data[li+1] = l.data[li+2] = l.data[li+3] = 0;
        }
      }
    }
  }

  private stampBuffer(x: number, y: number, buf: Uint8ClampedArray, bw: number, bh: number, layer: Layer) {
    for (let yy = 0; yy < bh; yy++) {
      for (let xx = 0; xx < bw; xx++) {
        const bi = (yy * bw + xx) * 4;
        if (buf[bi + 3] === 0) continue;
        const px = x + xx, py = y + yy;
        if (px < 0 || py < 0 || px >= layer.width || py >= layer.height) continue;
        const li = (py * layer.width + px) * 4;
        for (let k = 0; k < 4; k++) layer.data[li + k] = buf[bi + k];
      }
    }
  }

  copySelection() {
    if (!this.selection) return false;
    const s = this.selection;
    this.clipboard = { data: s.data.slice(), w: s.w, h: s.h };
    return true;
  }

  cutSelection() {
    if (!this.selection) return false;
    const s = this.selection;
    this.copySelection();
    const layers = this.frame.layers.filter((l) => l.visible);
    this.mutate(layers, () => {
      this.clearMasked(s.x, s.y, s.data, s.w, s.h, layers);
    });
    this.selection = null;
    return true;
  }

  pasteClipboard() {
    if (!this.clipboard) return false;
    const l = this.layer;
    const x = Math.max(0, Math.floor((this.project.width - this.clipboard.w) / 2));
    const y = Math.max(0, Math.floor((this.project.height - this.clipboard.h) / 2));
    const clip = this.clipboard;
    this.mutate([l], () => this.stampBuffer(x, y, clip.data, clip.w, clip.h, l));
    this.selection = {
      x, y, w: clip.w, h: clip.h,
      data: this.compositeInRect(x, y, clip.w, clip.h),
    };
    return true;
  }

  deleteSelection() {
    if (!this.selection) return false;
    const s = this.selection;
    const layers = this.frame.layers.filter((l) => l.visible);
    this.mutate(layers, () => this.clearMasked(s.x, s.y, s.data, s.w, s.h, layers));
    this.selection = null;
    return true;
  }

  selectAll() {
    const w = this.project.width, h = this.project.height;
    this.selection = { x: 0, y: 0, w, h, data: this.compositeInRect(0, 0, w, h) };
    this.changed();
  }

  clearSelection() {
    this.selection = null;
    this.changed();
  }

  private transformSelection(fn: (d: Uint8ClampedArray, w: number, h: number) => { data: Uint8ClampedArray; w: number; h: number }) {
    const s = this.selection;
    if (!s) return;
    const res = fn(s.data, s.w, s.h);
    const layers = this.frame.layers.filter((l) => l.visible);
    this.mutate(layers, () => {
      this.clearMasked(s.x, s.y, s.data, s.w, s.h, layers);
      this.stampBuffer(s.x, s.y, res.data, res.w, res.h, this.layer);
    });
    this.selection = {
      x: clamp(s.x, 0, this.project.width - res.w),
      y: clamp(s.y, 0, this.project.height - res.h),
      w: res.w, h: res.h,
      data: this.compositeInRect(clamp(s.x, 0, this.project.width - res.w), clamp(s.y, 0, this.project.height - res.h), res.w, res.h),
    };
    if (this.selection.x + this.selection.w > this.project.width) this.selection.w = this.project.width - this.selection.x;
    if (this.selection.y + this.selection.h > this.project.height) this.selection.h = this.project.height - this.selection.y;
  }

  flipSelectionHorizontal() { this.transformSelection((d, w, h) => { const c = d.slice(); flipHorizontal(c, w, h); return { data: c, w, h }; }); }
  flipSelectionVertical() { this.transformSelection((d, w, h) => { const c = d.slice(); flipVertical(c, w, h); return { data: c, w, h }; }); }
  rotateSelectionCW() { this.transformSelection((d, w, h) => rotate90(d, w, h, 1)); }
  rotateSelectionCCW() { this.transformSelection((d, w, h) => rotate90(d, w, h, -1)); }

  // ---------- pointer / input ----------

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  detach() {
    if (!this.canvas) return;
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas = null;
    this.ctx = null;
  }

  private toArt(e: PointerEvent | WheelEvent | MouseEvent): Pt {
    const rect = this.canvas!.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - this.panX) / this.zoom,
      y: (e.clientY - rect.top - this.panY) / this.zoom,
    };
  }

  private toArtPt(clientX: number, clientY: number): Pt {
    const rect = this.canvas!.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.panX) / this.zoom,
      y: (clientY - rect.top - this.panY) / this.zoom,
    };
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas!.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      this.commitFreeStroke();
      this.stroke = null;
      this.pinchDist = this.pointerDistance();
      return;
    }
    const panTool = this.settings.tool === 'pan' || this.spaceDown || e.button === 1;
    if (panTool) {
      this.panPointers.add(e.pointerId);
      return;
    }
    const p = this.toArt(e);
    const tool = this.settings.tool;
    if (tool === 'eyedropper') {
      this.pickColor(p);
      return;
    }
    if (tool === 'select') {
      const s = this.selection;
      const inside = s && p.x >= s.x && p.x < s.x + s.w && p.y >= s.y && p.y < s.y + s.h;
      if (inside) {
        this.stroke = { kind: 'select', layer: null, start: { x: s.x, y: s.y }, last: { x: p.x, y: p.y }, end: { x: p.x, y: p.y }, undoGroup: null, selHome: { x: s.x, y: s.y } };
      } else {
        this.stroke = { kind: 'select', layer: null, start: { x: p.x, y: p.y }, last: p, end: p, undoGroup: null };
      }
      this.render();
      return;
    }
    if (tool === 'fill') {
      const l = this.layer;
      const rgba = e.button === 2 ? this.color2Rgba() : this.colorRgba();
      const x = Math.floor(p.x), y = Math.floor(p.y);
      const before = getPixel(l.data, l.width, l.height, x, y);
      if (colorsEqual(before, rgba)) return;
      this.mutate([l], () => floodFill(l.data, l.width, l.height, x, y, rgba));
      return;
    }
    // drawing tools — right mouse button paints with the secondary color
    const l = this.layer;
    const strokeColor = e.button === 2 ? this.color2Rgba() : this.colorRgba();
    const group: UndoGroup = [{ layerId: l.id, before: l.data.slice() }];
    this.stroke = { kind: tool === 'pencil' || tool === 'eraser' ? 'free' : 'shape', layer: l, start: p, last: p, end: p, undoGroup: group, color: strokeColor };
    if (this.stroke.kind === 'free') {
      this.paintAt(p, p);
    }
    this.render();
  };

  private paintAt(a: Pt, b: Pt) {
    const st = this.stroke;
    if (!st || !st.layer) return;
    const l = st.layer;
    const put = (x: number, y: number) => {
      if (this.settings.tool === 'eraser') {
        setPixel(l.data, l.width, l.height, x, y, [0, 0, 0, 0]);
      } else {
        setPixel(l.data, l.width, l.height, x, y, st.color ?? this.colorRgba());
      }
    };
    drawLine(l.width, l.height, a.x, a.y, b.x, b.y, this.settings.brushSize, put);
  }

  private pickColor(p: Pt) {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const w = this.project.width, h = this.project.height;
    if (!inBounds(w, h, x, y)) return;
    const comp = compositeFrame(this.frame, w, h);
    const i = (y * w + x) * 4;
    const hex = rgbaToHex(comp[i], comp[i + 1], comp[i + 2]);
    this.settings.color = hex;
    this.changed();
  }

  private pointerDistance(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private onPointerMove = (e: PointerEvent) => {
    const prevClient = this.pointers.get(e.pointerId);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = this.toArt(e);
    this.hover = p;
    // pinch zoom
    if (this.pointers.size === 2) {
      const d = this.pointerDistance();
      if (this.pinchDist > 0 && d > 0) {
        const rect = this.canvas!.getBoundingClientRect();
        const midX = (ptsMid(this.pointers).x - rect.left);
        const midY = (ptsMid(this.pointers).y - rect.top);
        const factor = d / this.pinchDist;
        this.zoomAt(midX, midY, this.zoom * factor);
      }
      this.pinchDist = d;
      this.render();
      return;
    }
    if (this.panPointers.has(e.pointerId) && e.buttons !== 0) {
      if (prevClient) {
        this.panX += e.clientX - prevClient.x;
        this.panY += e.clientY - prevClient.y;
      }
      this.render();
      return;
    }
    const st = this.stroke;
    if (st) {
      if (st.kind === 'free' && st.layer) {
        this.paintAt(st.last, p);
        st.last = p; st.end = p;
        this.dirty = true;
      } else {
        st.end = p;
      }
      this.render();
      return;
    }
    this.render();
  };

  private commitFreeStroke(st: StrokeState | null = this.stroke) {
    if (st && st.kind === 'free' && st.layer && st.undoGroup) {
      st.undoGroup[0].after = st.layer.data.slice();
      this.undoStack.push(st.undoGroup);
      if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
      this.redoStack = [];
      this.dirty = true;
      this.onDirty?.();
      this.changed();
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    this.panPointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
    const st = this.stroke;
    if (!st) { this.render(); return; }
    this.stroke = null;
    if (st.kind === 'free' && st.layer && st.undoGroup) {
      this.commitFreeStroke(st);
    } else if (st.kind === 'shape' && st.layer) {
      const l = st.layer;
      const s = st.start, en = st.end;
      const put = (x: number, y: number) => {
        if (this.settings.tool === 'eraser') setPixel(l.data, l.width, l.height, x, y, [0,0,0,0]);
        else setPixel(l.data, l.width, l.height, x, y, st.color ?? this.colorRgba());
      };
      const tool = this.settings.tool;
      const size = this.settings.brushSize;
      const filled = e.shiftKey; // shift = filled shape
      this.mutate([l], () => {
        if (tool === 'line') drawLine(l.width, l.height, s.x, s.y, en.x, en.y, size, put);
        else if (tool === 'rect') drawRect(l.width, l.height, s.x, s.y, en.x, en.y, size, filled, put);
        else if (tool === 'ellipse') drawEllipse(l.width, l.height, s.x, s.y, en.x, en.y, size, filled, put);
      });
    } else if (st.kind === 'select') {
      this.finishSelect(st, e);
    }
    this.render();
  };

  private finishSelect(st: StrokeState, e: PointerEvent) {
    const a = { x: Math.min(st.start.x, st.end.x), y: Math.min(st.start.y, st.end.y) };
    const b = { x: Math.max(st.start.x, st.end.x), y: Math.max(st.start.y, st.end.y) };
    if (st.selHome) {
      // move selection to new position
      const s = this.selection!;
      const nx = clamp(Math.round(a.x), 0, this.project.width - s.w);
      const ny = clamp(Math.round(a.y), 0, this.project.height - s.h);
      if (nx !== s.x || ny !== s.y) {
        const layers = this.frame.layers.filter((l) => l.visible);
        const ox = s.x, oy = s.y, data = s.data, w = s.w, h = s.h;
        this.mutate(layers, () => {
          this.clearMasked(ox, oy, data, w, h, layers);
          this.stampBuffer(nx, ny, data, w, h, this.layer);
        });
        s.x = nx; s.y = ny;
      }
      this.changed();
      return;
    }
    // tiny drag = click → clear selection
    if (Math.abs(st.start.x - st.end.x) < 1 && Math.abs(st.start.y - st.end.y) < 1) {
      this.selection = null;
      this.changed();
      return;
    }
    const x = clamp(Math.floor(a.x), 0, this.project.width - 1);
    const y = clamp(Math.floor(a.y), 0, this.project.height - 1);
    const x2 = clamp(Math.ceil(b.x), x + 1, this.project.width);
    const y2 = clamp(Math.ceil(b.y), y + 1, this.project.height);
    const w = x2 - x, h = y2 - y;
    if (w <= 0 || h <= 0) { this.selection = null; this.changed(); return; }
    this.selection = { x, y, w, h, data: this.compositeInRect(x, y, w, h) };
    this.changed();
    void e;
  }

  private onPointerLeave = () => {
    this.hover = null;
    this.render();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = this.canvas!.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    this.zoomAt(mx, my, this.zoom * factor);
    this.render();
  };

  zoomAt(sx: number, sy: number, newZoom: number) {
    newZoom = clamp(newZoom, 0.25, 64);
    // keep art point under cursor fixed
    const ax = (sx - this.panX) / this.zoom;
    const ay = (sy - this.panY) / this.zoom;
    this.zoom = newZoom;
    this.panX = sx - ax * newZoom;
    this.panY = sy - ay * newZoom;
  }

  zoomFit() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const zx = (rect.width - 32) / this.project.width;
    const zy = (rect.height - 32) / this.project.height;
    this.zoom = clamp(Math.min(zx, zy), 0.25, 64);
    this.panX = (rect.width - this.project.width * this.zoom) / 2;
    this.panY = (rect.height - this.project.height * this.zoom) / 2;
  }

  zoom100() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.zoom = 1;
    this.panX = (rect.width - this.project.width) / 2;
    this.panY = (rect.height - this.project.height) / 2;
  }

  zoomIn() { if (this.canvas) { const r = this.canvas.getBoundingClientRect(); this.zoomAt(r.width/2, r.height/2, this.zoom * 1.5); } }
  zoomOut() { if (this.canvas) { const r = this.canvas.getBoundingClientRect(); this.zoomAt(r.width/2, r.height/2, this.zoom / 1.5); } }

  // ---------- keyboard ----------

  handleKey(e: KeyboardEvent): boolean {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
    const mod = e.ctrlKey || e.metaKey;
    if (mod) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { this.undo(); return true; }
      if (k === 'z' && e.shiftKey || k === 'y') { this.redo(); return true; }
      if (k === 'c') { this.copySelection(); return true; }
      if (k === 'x') { this.cutSelection(); return true; }
      if (k === 'v') { this.pasteClipboard(); return true; }
      if (k === 'a') { this.selectAll(); return true; }
    }
    if (e.key === ' ') { this.spaceDown = true; return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelection(); return true; }
    if (e.key === 'x' || e.key === 'X') { this.swapColors(); return true; }
    if (e.key === '[') { this.settings.brushSize = Math.max(1, this.settings.brushSize - 2); this.changed(); return true; }
    if (e.key === ']') { this.settings.brushSize = Math.min(15, this.settings.brushSize + 2); this.changed(); return true; }
    const toolKeys: Record<string, ToolId> = {
      b: 'pencil', e: 'eraser', g: 'fill', i: 'eyedropper',
      l: 'line', r: 'rect', o: 'ellipse', m: 'select', h: 'pan',
    };
    const t = toolKeys[e.key.toLowerCase()];
    if (t) { this.settings.tool = t; this.changed(); return true; }
    return false;
  }

  handleKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') this.spaceDown = false;
  }

  // ---------- rendering ----------

  requestRender() {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => { this.renderQueued = false; this.render(); });
  }

  changed() {
    this.dirty = true;
    this.onChange?.();
    this.requestRender();
  }

  render() {
    const ctx = this.ctx, canvas = this.canvas;
    if (!ctx || !canvas) return;
    const cw = canvas.width, ch = canvas.height;
    if (cw === 0 || ch === 0) return;
    ctx.imageSmoothingEnabled = false;
    // checkerboard background
    if (this.settings.showCheckerboard) {
      const s = 8;
      for (let y = 0; y < ch; y += s) {
        for (let x = 0; x < cw; x += s) {
          ctx.fillStyle = ((x / s + y / s) | 0) % 2 === 0 ? '#3a3a3a' : '#2e2e2e';
          ctx.fillRect(x, y, s, s);
        }
      }
    } else {
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, cw, ch);
    }
    const w = this.project.width, h = this.project.height;
    const ox = this.panX, oy = this.panY, z = this.zoom;

    // onion skin (previous frame)
    if (this.settings.onionSkin && this.project.frames.length > 1) {
      const prev = this.project.frames[(this.project.activeFrame - 1 + this.project.frames.length) % this.project.frames.length];
      if (prev) {
        const pc = document.createElement('canvas');
        pc.width = w; pc.height = h;
        const pctx = pc.getContext('2d')!;
        const img = pctx.createImageData(w, h);
        img.data.set(compositeFrame(prev, w, h));
        pctx.putImageData(img, 0, 0);
        ctx.globalAlpha = 0.3;
        ctx.drawImage(pc, ox, oy, w * z, h * z);
        ctx.globalAlpha = 1;
      }
    }

    const st = this.stroke;
    // main frame
    const comp = compositeLayers(this.frame.layers, w, h);
    const fc = document.createElement('canvas');
    fc.width = w; fc.height = h;
    const fctx = fc.getContext('2d')!;
    const img = fctx.createImageData(w, h);
    img.data.set(comp);
    fctx.putImageData(img, 0, 0);
    ctx.drawImage(fc, ox, oy, w * z, h * z);

    // selection overlay
    if (this.selection) {
      const s = this.selection;
      // dim outside
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      const sx = ox + s.x * z, sy = oy + s.y * z, sw = s.w * z, sh = s.h * z;
      ctx.fillRect(0, 0, cw, sy);
      ctx.fillRect(0, sy + sh, cw, ch - sy - sh);
      ctx.fillRect(0, sy, sx, sh);
      ctx.fillRect(sx + sw, sy, cw - sx - sw, sh);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.setLineDash([4 / z * Math.max(1, 1 / Math.max(z, 0.1)), 4]);
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
      ctx.restore();
    }

    // shape preview
    if (st && st.kind === 'shape') {
      const s = st.start, en = st.end;
      const put = (x: number, y: number) => {
        // draw preview onto an overlay by stamping color rects
        if (inBounds(w, h, x, y)) {
          ctx.fillStyle = this.settings.tool === 'eraser' ? 'rgba(255,80,80,0.8)' : (st.color ? rgbaToHex(st.color[0], st.color[1], st.color[2]) : this.settings.color);
          ctx.globalAlpha = this.settings.tool === 'eraser' ? 0.7 : 0.65;
          ctx.fillRect(ox + x * z, oy + y * z, Math.max(1, z), Math.max(1, z));
          ctx.globalAlpha = 1;
        }
      };
      const tool = this.settings.tool;
      const filled = false; // preview always outline; shift-fill applies on commit
      if (tool === 'line') drawLine(w, h, s.x, s.y, en.x, en.y, this.settings.brushSize, put);
      else if (tool === 'rect') drawRect(w, h, s.x, s.y, en.x, en.y, this.settings.brushSize, filled, put);
      else if (tool === 'ellipse') drawEllipse(w, h, s.x, s.y, en.x, en.y, this.settings.brushSize, filled, put);
    }

    // grid
    if (this.settings.grid && z >= 1.5) {
      const step = Math.max(1, Math.round(8 / z));
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= w; x += step) {
        const sx = Math.round(ox + x * z) + 0.5;
        ctx.moveTo(sx, oy); ctx.lineTo(sx, oy + h * z);
      }
      for (let y = 0; y <= h; y += step) {
        const sy = Math.round(oy + y * z) + 0.5;
        ctx.moveTo(ox, sy); ctx.lineTo(ox + w * z, sy);
      }
      ctx.stroke();
    }

    // canvas border
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox - 0.5, oy - 0.5, w * z + 1, h * z + 1);

    // brush outline at hover
    if (this.hover && !st && (this.settings.tool === 'pencil' || this.settings.tool === 'eraser') && this.zoom >= 1) {
      const r = Math.floor(this.settings.brushSize / 2);
      const hx = Math.floor(this.hover.x), hy = Math.floor(this.hover.y);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.strokeRect(ox + (hx - r) * z - 0.5, oy + (hy - r) * z - 0.5, (this.settings.brushSize) * z + 1, (this.settings.brushSize) * z + 1);
    }
  }

  markDirty() {
    this.dirty = true;
    this.onDirty?.();
    this.requestRender();
  }

  isDirty() { return this.dirty; }
  markClean() { this.dirty = false; }
}

function ptsMid(m: Map<number, Pt>): Pt {
  const pts = [...m.values()];
  return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
}
