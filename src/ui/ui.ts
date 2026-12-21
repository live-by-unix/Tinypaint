import { Editor } from '../editor/editor';
import type { ToolId } from '../core/types';
import { PALETTES } from '../core/palette';
import { frameToCanvas, imageFileToRgba, fitToProject, compositeFrame, createLayer } from '../core/project';
import { downloadBlob, hexToRgba, rgbaToHex, clamp, formatBytes } from '../core/util';
import {
  saveProjectFile, openProjectFile, autosave, loadAutosave,
  clearAutosave, hasAutosave, newProject,
} from '../storage';
import { exportImage, EXPORT_FORMATS, type ExportFormatId, type ExportFrame } from '../exporters';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

function btn(label: string, title = '', onClick?: () => void, cls = 'btn'): HTMLButtonElement {
  const b = el('button', cls, label);
  b.type = 'button';
  if (title) b.title = title;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

const TOOLS: { id: ToolId; label: string; key: string }[] = [
  { id: 'pencil', label: 'Pencil', key: 'B' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'fill', label: 'Fill', key: 'G' },
  { id: 'eyedropper', label: 'Eyedropper', key: 'I' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'ellipse', label: 'Ellipse', key: 'O' },
  { id: 'select', label: 'Select / Move', key: 'M' },
  { id: 'pan', label: 'Pan', key: 'H' },
];

// Icon SVGs (simple stroke icons)
const pencilIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`;
const eraserIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>`;
const bucketIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 11.5 12.5 4a2 2 0 0 0-2.8 0l-6.7 6.7a2 2 0 0 0 0 2.8L9 18.5"/><path d="m6 14 7 7"/><path d="M15.5 7.5 18 10"/><path d="M19 5c-1.5 0-3 .5-4 2"/></svg>`;
const dropperIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-4 9.5-9.5 3 3L6 21l-4 1Z"/><path d="m15 5 4 4"/><path d="m18 2 4 4-3 3-4-4 3-3Z"/></svg>`;
const lineIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20 20 4"/></svg>`;
const rectIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="6" width="16" height="12" rx="1"/></svg>`;
const ellipseIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="9" ry="6"/></svg>`;
const selectIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3l7 17 2.5-7.5L21 10 4 3Z"/></svg>`;
const handIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>`;

const ICONS: Record<ToolId, string> = {
  pencil: pencilIcon, eraser: eraserIcon, fill: bucketIcon, eyedropper: dropperIcon,
  line: lineIcon, rect: rectIcon, ellipse: ellipseIcon, select: selectIcon, pan: handIcon,
};

// ---------- modal ----------

function modal(title: string, build: (body: HTMLElement, close: () => void) => void, wide = false): Promise<void> {
  return new Promise((resolve) => {
    const overlay = el('div', 'modal-overlay');
    const box = el('div', 'modal' + (wide ? ' wide' : ''));
    const head = el('div', 'modal-head');
    head.appendChild(el('h2', '', title));
    const closeBtn = btn('✕', 'Close');
    const close = () => { overlay.remove(); resolve(); };
    closeBtn.addEventListener('click', close);
    head.appendChild(closeBtn);
    const body = el('div', 'modal-body');
    box.appendChild(head); box.appendChild(body);
    overlay.appendChild(box);
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
    document.body.appendChild(overlay);
    build(body, close);
  });
}

// ---------- color picker ----------

function colorPickerDialog(initial: string, onPick: (hex: string) => void): Promise<void> {
  return modal('Pick a color', (body, close) => {
    const [r, g, b] = hexToRgba(initial);
    let hsv = rgbToHsvLocal(r, g, b);
    let hex = initial;

    const wrap = el('div', 'cp-wrap');
    const sv = el('canvas', 'cp-sv');
    sv.width = 220; sv.height = 160;
    const hue = el('input', 'cp-hue') as HTMLInputElement;
    hue.type = 'range'; hue.min = '0'; hue.max = '360'; hue.value = String(hsv[0]);
    const hexIn = el('input', 'cp-hex') as HTMLInputElement;
    hexIn.type = 'text'; hexIn.value = hex; hexIn.maxLength = 7;
    const preview = el('div', 'cp-preview');
    const rgbIn = el('input', 'cp-rgb') as HTMLInputElement;
    rgbIn.type = 'text'; rgbIn.value = `${r}, ${g}, ${b}`; rgbIn.placeholder = 'r, g, b';

    const drawSV = () => {
      const ctx = sv.getContext('2d')!;
      const [hh, ss, vv] = hsv;
      const pure = hsvToRgbLocal(hh, 1, 1);
      // horizontal: saturation, vertical: value
      for (let y = 0; y < sv.height; y++) {
        for (let x = 0; x < sv.width; x++) {
          const s = x / sv.width, v = 1 - y / sv.height;
          const [pr, pg, pb] = hsvToRgbLocal(hh, s, v);
          ctx.fillStyle = `rgb(${pr},${pg},${pb})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
      void pure;
      // marker
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      const mx = hsv[1] * sv.width, my = (1 - hsv[2]) * sv.height;
      ctx.strokeRect(mx - 4, my - 4, 8, 8);
      void ss; void vv;
    };

    const sync = () => {
      const [pr, pg, pb] = hsvToRgbLocal(...hsv);
      hex = rgbaToHex(pr, pg, pb);
      hexIn.value = hex;
      rgbIn.value = `${pr}, ${pg}, ${pb}`;
      preview.style.background = hex;
      drawSV();
    };

    const setFromHex = (v: string) => {
      const m = v.trim().replace('#', '');
      if (/^[0-9a-fA-F]{6}$/.test(m)) {
        const n = parseInt(m, 16);
        hsv = rgbToHsvLocal((n >> 16) & 255, (n >> 8) & 255, n & 255);
        hue.value = String(hsv[0]);
        sync();
      }
    };

    sv.addEventListener('pointerdown', (e) => {
      const move = (ev: PointerEvent) => {
        const r = sv.getBoundingClientRect();
        hsv[1] = clamp((ev.clientX - r.left) / r.width, 0, 1);
        hsv[2] = clamp(1 - (ev.clientY - r.top) / r.height, 0, 1);
        sync();
      };
      move(e);
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    hue.addEventListener('input', () => { hsv[0] = Number(hue.value); sync(); });
    hexIn.addEventListener('change', () => setFromHex(hexIn.value));
    rgbIn.addEventListener('change', () => {
      const parts = rgbIn.value.split(',').map((s) => parseInt(s.trim(), 10));
      if (parts.length === 3 && parts.every((n) => !isNaN(n))) {
        hsv = rgbToHsvLocal(clamp(parts[0],0,255), clamp(parts[1],0,255), clamp(parts[2],0,255));
        hue.value = String(hsv[0]);
        sync();
      }
    });

    wrap.appendChild(sv);
    const row = el('div', 'cp-row');
    row.appendChild(preview);
    row.appendChild(el('label', '', 'Hex')).appendChild(hexIn);
    row.appendChild(el('label', '', 'RGB')).appendChild(rgbIn);
    wrap.appendChild(row);
    wrap.appendChild(el('label', '', 'Hue')).appendChild(hue);
    const ok = btn('OK', '', () => { onPick(hex); close(); }, 'btn primary');
    row.appendChild(ok);
    body.appendChild(wrap);
    sync();
  });
}

function rgbToHsvLocal(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

function hsvToRgbLocal(h: number, s: number, v: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

// ---------- main UI ----------

export function initUI(editor: Editor) {
  const root = el('div', 'app');
  document.body.appendChild(root);

  // ===== top bar =====
  const top = el('header', 'topbar');
  const brand = el('div', 'brand');
  brand.innerHTML = `<svg viewBox="0 0 32 32" width="26" height="26"><rect x="2" y="2" width="28" height="28" rx="6" fill="#e33e5c"/><rect x="7" y="7" width="8" height="8" fill="#fff"/><rect x="17" y="7" width="8" height="8" fill="#ffd166"/><rect x="7" y="17" width="8" height="8" fill="#4cc9f0"/><rect x="17" y="17" width="8" height="8" fill="#6bcb77"/></svg>`;
  brand.appendChild(el('span', '', 'Tinypaint'));
  top.appendChild(brand);

  const fileMenu = menu('File', [
    ['New…', () => newProjectDialog()],
    ['Open project…', () => openProjectInput.click()],
    ['Save', () => { saveProjectFile(editor.project); status('Project saved.'); }],
    ['Export image…', () => exportDialog()],
    ['Import image…', () => importImageInput.click()],
  ]);
  const editMenu = menu('Edit', [
    ['Undo', () => editor.undo(), 'Ctrl+Z'],
    ['Redo', () => editor.redo(), 'Ctrl+Shift+Z'],
    ['—', null],
    ['Cut', () => editor.cutSelection(), 'Ctrl+X'],
    ['Copy', () => editor.copySelection(), 'Ctrl+C'],
    ['Paste', () => editor.pasteClipboard(), 'Ctrl+V'],
    ['Select all', () => editor.selectAll(), 'Ctrl+A'],
    ['Clear selection', () => editor.clearSelection()],
    ['Delete selection', () => editor.deleteSelection(), 'Del'],
    ['—', null],
    ['Flip selection horizontal', () => editor.flipSelectionHorizontal()],
    ['Flip selection vertical', () => editor.flipSelectionVertical()],
    ['Rotate selection 90° CW', () => editor.rotateSelectionCW()],
    ['Rotate selection 90° CCW', () => editor.rotateSelectionCCW()],
    ['—', null],
    ['Flip canvas horizontal', () => editor.flipCanvasHorizontal()],
    ['Flip canvas vertical', () => editor.flipCanvasVertical()],
    ['Replace color…', () => replaceColorDialog()],
    ['Resize canvas…', () => resizeDialog()],
  ]);
  const viewMenu = menu('View', [
    ['Zoom in', () => editor.zoomIn(), '+'],
    ['Zoom out', () => editor.zoomOut(), '-'],
    ['Zoom to fit', () => { editor.zoomFit(); editor.requestRender(); }, '0'],
    ['Actual pixels (100%)', () => { editor.zoom100(); editor.requestRender(); }],
    ['—', null],
    ['Toggle grid', () => { editor.settings.grid = !editor.settings.grid; editor.changed(); }, 'G?'],
    ['Toggle onion skin', () => { editor.settings.onionSkin = !editor.settings.onionSkin; editor.changed(); }],
    ['Toggle checkerboard', () => { editor.settings.showCheckerboard = !editor.settings.showCheckerboard; editor.changed(); }],
  ]);
  top.appendChild(fileMenu);
  top.appendChild(editMenu);
  top.appendChild(viewMenu);

  const spacer = el('div', 'spacer');
  top.appendChild(spacer);

  // frame playback controls in topbar (compact)
  const playBtn = btn('▶', 'Play animation', () => togglePlay(), 'btn icon-btn');
  top.appendChild(playBtn);
  const fpsInput = el('input', 'fps-input') as HTMLInputElement;
  fpsInput.type = 'number'; fpsInput.min = '1'; fpsInput.max = '60'; fpsInput.value = String(editor.fps);
  fpsInput.title = 'Frames per second';
  fpsInput.addEventListener('change', () => { editor.fps = clamp(parseInt(fpsInput.value, 10) || 8, 1, 60); });
  top.appendChild(fpsInput);
  top.appendChild(el('span', 'fps-label', 'fps'));

  root.appendChild(top);

  // ===== main =====
  const main = el('div', 'main');
  root.appendChild(main);

  // left toolbar
  const left = el('aside', 'toolbar');
  const toolBtns: HTMLButtonElement[] = [];
  for (const t of TOOLS) {
    const b = el('button', 'tool-btn') as HTMLButtonElement;
    b.innerHTML = ICONS[t.id];
    b.title = `${t.label} (${t.key})`;
    b.dataset.tool = t.id;
    b.addEventListener('click', () => { editor.settings.tool = t.id; editor.changed(); });
    left.appendChild(b);
    toolBtns.push(b);
  }
  // brush size control at the bottom of the toolbar
  const brushBox = el('div', 'brush-box');
  brushBox.appendChild(el('label', 'brush-label', 'Size'));
  const brushSlider = el('input', 'brush-slider') as HTMLInputElement;
  brushSlider.type = 'range'; brushSlider.min = '1'; brushSlider.max = '15'; brushSlider.step = '2';
  brushSlider.value = String(editor.settings.brushSize);
  const brushVal = el('span', 'brush-val', String(editor.settings.brushSize));
  brushSlider.addEventListener('input', () => {
    editor.settings.brushSize = parseInt(brushSlider.value, 10);
    brushVal.textContent = brushSlider.value;
    editor.requestRender();
  });
  brushBox.appendChild(brushSlider);
  brushBox.appendChild(brushVal);
  left.appendChild(brushBox);

  main.appendChild(left);

  // stage
  const stage = el('section', 'stage');
  const canvas = el('canvas', 'art-canvas') as HTMLCanvasElement;
  stage.appendChild(canvas);
  main.appendChild(stage);

  // right panel
  const right = el('aside', 'sidepanel');
  main.appendChild(right);

  // colors section
  const colorsBox = el('div', 'panel-section');
  colorsBox.appendChild(el('h3', '', 'Colors'));
  const colorRow = el('div', 'color-row');
  const swatchWrap = el('div', 'swatch-wrap');
  const currentSwatch = el('button', 'swatch current') as HTMLButtonElement;
  currentSwatch.title = 'Primary color — click to edit (X swaps with secondary)';
  const secondSwatch = el('button', 'swatch secondary') as HTMLButtonElement;
  secondSwatch.title = 'Secondary color — right-drag paints with it';
  currentSwatch.addEventListener('click', () => {
    colorPickerDialog(editor.settings.color, (hex) => {
      editor.settings.color = hex;
      editor.changed();
    });
  });
  secondSwatch.addEventListener('click', (e) => {
    e.stopPropagation();
    colorPickerDialog(editor.settings.color2, (hex) => {
      editor.settings.color2 = hex;
      editor.changed();
    });
  });
  swatchWrap.appendChild(currentSwatch);
  swatchWrap.appendChild(secondSwatch);
  colorRow.appendChild(swatchWrap);
  const pickerBtn = btn('Pick', 'Pick color from image (eyedropper tool)', () => {
    editor.settings.tool = 'eyedropper'; editor.changed();
    status('Click the canvas to pick a color.');
  }, 'btn small');
  colorRow.appendChild(pickerBtn);
  colorsBox.appendChild(colorRow);

  // custom RGB color entry
  const customRow = el('div', 'custom-color');
  const customPrev = el('div', 'cp-preview custom-prev');
  const mkNum = (label: string, val: number) => {
    const inp = el('input') as HTMLInputElement;
    inp.type = 'number'; inp.min = '0'; inp.max = '255'; inp.value = String(val);
    inp.className = 'rgb-in';
    inp.title = label;
    inp.setAttribute('aria-label', label);
    return inp;
  };
  const rIn = mkNum('Red', 255), gIn = mkNum('Green', 255), bIn = mkNum('Blue', 255);
  const syncCustom = () => {
    const r = clamp(parseInt(rIn.value, 10) || 0, 0, 255);
    const g = clamp(parseInt(gIn.value, 10) || 0, 0, 255);
    const b = clamp(parseInt(bIn.value, 10) || 0, 0, 255);
    customPrev.style.background = `rgb(${r},${g},${b})`;
    return { r, g, b };
  };
  [rIn, gIn, bIn].forEach((i) => i.addEventListener('input', syncCustom));
  const customBtns = el('div', 'custom-btns');
  customBtns.appendChild(btn('Use', 'Set as primary color', () => {
    const { r, g, b } = syncCustom();
    editor.settings.color = rgbaToHex(r, g, b);
    editor.changed();
  }, 'btn small'));
  customBtns.appendChild(btn('+ Pal', 'Add to palette', () => {
    const { r, g, b } = syncCustom();
    const hex = rgbaToHex(r, g, b);
    if (!editor.project.palette.includes(hex) && editor.project.palette.length < 256) {
      editor.project.palette.push(hex);
      editor.settings.color = hex;
      editor.changed();
    }
  }, 'btn small'));
  customRow.appendChild(customPrev);
  customRow.appendChild(rIn); customRow.appendChild(gIn); customRow.appendChild(bIn);
  customRow.appendChild(customBtns);
  colorsBox.appendChild(customRow);
  syncCustom();

  const palSelect = el('select', 'pal-select') as HTMLSelectElement;
  for (const p of PALETTES) {
    const o = el('option', '', p.name) as HTMLOptionElement;
    o.value = p.id;
    palSelect.appendChild(o);
  }
  palSelect.title = 'Load a palette';
  palSelect.addEventListener('change', () => {
    const p = PALETTES.find((x) => x.id === palSelect.value);
    if (p) { editor.project.palette = p.colors.slice(); editor.changed(); }
  });
  colorsBox.appendChild(palSelect);

  const palGrid = el('div', 'palette-grid');
  colorsBox.appendChild(palGrid);
  const palTools = el('div', 'pal-tools');
  palTools.appendChild(btn('+', 'Add current color to palette', () => {
    if (!editor.project.palette.includes(editor.settings.color) && editor.project.palette.length < 256) {
      editor.project.palette.push(editor.settings.color);
      editor.changed();
    }
  }, 'btn small'));
  palTools.appendChild(btn('Clear', 'Clear palette', () => { editor.project.palette = []; editor.changed(); }, 'btn small'));
  colorsBox.appendChild(palTools);
  right.appendChild(colorsBox);

  // layers section
  const layersBox = el('div', 'panel-section grow');
  layersBox.appendChild(el('h3', '', 'Layers'));
  const layerList = el('div', 'layer-list');
  layersBox.appendChild(layerList);
  const layerTools = el('div', 'pal-tools');
  layerTools.appendChild(btn('+', 'Add layer', () => editor.addLayer(), 'btn small'));
  layerTools.appendChild(btn('⧉', 'Duplicate layer', () => editor.duplicateLayer(), 'btn small'));
  layerTools.appendChild(btn('✕', 'Delete layer', () => editor.deleteLayer(), 'btn small'));
  layerTools.appendChild(btn('▲', 'Move up', () => editor.moveLayer(editor.activeLayerIndex, -1), 'btn small'));
  layerTools.appendChild(btn('▼', 'Move down', () => editor.moveLayer(editor.activeLayerIndex, 1), 'btn small'));
  layersBox.appendChild(layerTools);
  right.appendChild(layersBox);

  // ===== timeline =====
  const timeline = el('footer', 'timeline');
  const tlLeft = el('div', 'tl-left');
  tlLeft.appendChild(btn('＋ Frame', 'Add frame', () => editor.addFrame(), 'btn small'));
  tlLeft.appendChild(btn('⧉', 'Duplicate frame', () => editor.duplicateFrame(), 'btn small'));
  tlLeft.appendChild(btn('✕', 'Delete frame', () => editor.deleteFrame(), 'btn small'));
  tlLeft.appendChild(btn('◀', 'Move frame left', () => editor.moveFrame(editor.project.activeFrame, -1), 'btn small'));
  tlLeft.appendChild(btn('▶', 'Move frame right', () => editor.moveFrame(editor.project.activeFrame, 1), 'btn small'));
  timeline.appendChild(tlLeft);
  const thumbs = el('div', 'frame-thumbs');
  timeline.appendChild(thumbs);
  root.appendChild(timeline);

  // status bar
  const statusbar = el('div', 'statusbar');
  const statusMsg = el('span', 'status-msg');
  const zoomLabel = el('span', 'status-zoom');
  const posLabel = el('span', 'status-pos');
  statusbar.appendChild(statusMsg);
  const sbRight = el('span', 'spacer');
  statusbar.appendChild(sbRight);
  statusbar.appendChild(posLabel);
  statusbar.appendChild(zoomLabel);
  root.appendChild(statusbar);

  // hidden inputs
  const openProjectInput = el('input') as HTMLInputElement;
  openProjectInput.type = 'file'; openProjectInput.accept = '.json,application/json';
  openProjectInput.style.display = 'none';
  openProjectInput.addEventListener('change', async () => {
    const f = openProjectInput.files?.[0];
    if (f) {
      try {
        const p = await openProjectFile(f);
        editor.setProject(p);
        status(`Opened "${p.name}".`);
      } catch (err) { alert('Could not open project: ' + (err as Error).message); }
    }
    openProjectInput.value = '';
  });
  const importImageInput = el('input') as HTMLInputElement;
  importImageInput.type = 'file'; importImageInput.accept = 'image/*';
  importImageInput.style.display = 'none';
  importImageInput.addEventListener('change', async () => {
    const f = importImageInput.files?.[0];
    if (f) {
      try {
        const img = await imageFileToRgba(f);
        const fitted = fitToProject(img.data, img.width, img.height, editor.project.width, editor.project.height);
        const l = createLayer('Imported image', editor.project.width, editor.project.height);
        l.data.set(fitted);
        editor.frame.layers.push(l);
        editor.selectLayer(editor.frame.layers.length - 1);
        status(`Imported ${f.name} as a new layer.`);
      } catch (err) { alert('Could not import image: ' + (err as Error).message); }
    }
    importImageInput.value = '';
  });
  root.appendChild(openProjectInput);
  root.appendChild(importImageInput);

  // autosave restore prompt
  if (hasAutosave()) {
    const p = loadAutosave();
    if (p) {
      modal('Restore session?', (body, close) => {
        body.appendChild(el('p', '', `A previous project "${p.name}" was auto-saved. Restore it?`));
        const row = el('div', 'modal-actions');
        row.appendChild(btn('Restore', '', () => { editor.setProject(p); close(); status('Session restored.'); }, 'btn primary'));
        row.appendChild(btn('Start fresh', '', () => { clearAutosave(); close(); }, 'btn'));
        body.appendChild(row);
      });
    }
  }

  // ===== dialogs =====

  function newProjectDialog() {
    modal('New project', (body, close) => {
      const nameIn = el('input') as HTMLInputElement;
      nameIn.type = 'text'; nameIn.value = 'Untitled'; nameIn.placeholder = 'Project name';
      const sizeRow = el('div', 'form-row');
      const wIn = el('input') as HTMLInputElement;
      wIn.type = 'number'; wIn.min = '1'; wIn.max = '1024'; wIn.value = '64';
      const hIn = el('input') as HTMLInputElement;
      hIn.type = 'number'; hIn.min = '1'; hIn.max = '1024'; hIn.value = '64';
      sizeRow.appendChild(el('label', '', 'Width')).appendChild(wIn);
      sizeRow.appendChild(el('label', '', 'Height')).appendChild(hIn);
      const palSel = el('select') as HTMLSelectElement;
      for (const p of PALETTES) {
        const o = el('option', '', p.name) as HTMLOptionElement;
        o.value = p.id;
        palSel.appendChild(o);
      }
      const actions = el('div', 'modal-actions');
      actions.appendChild(btn('Create', '', () => {
        const p = newProject(clamp(parseInt(wIn.value,10)||64,1,1024), clamp(parseInt(hIn.value,10)||64,1,1024), palSel.value);
        p.name = nameIn.value || 'Untitled';
        editor.setProject(p);
        close();
      }, 'btn primary'));
      actions.appendChild(btn('Cancel', '', close));
      body.appendChild(el('label', '', 'Name')).appendChild(nameIn);
      body.appendChild(sizeRow);
      body.appendChild(el('label', '', 'Palette')).appendChild(palSel);
      body.appendChild(actions);
    });
  }

  function resizeDialog() {
    modal('Resize canvas', (body, close) => {
      const sizeRow = el('div', 'form-row');
      const wIn = el('input') as HTMLInputElement;
      wIn.type = 'number'; wIn.min = '1'; wIn.max = '1024'; wIn.value = String(editor.project.width);
      const hIn = el('input') as HTMLInputElement;
      hIn.type = 'number'; hIn.min = '1'; hIn.max = '1024'; hIn.value = String(editor.project.height);
      sizeRow.appendChild(el('label', '', 'Width')).appendChild(wIn);
      sizeRow.appendChild(el('label', '', 'Height')).appendChild(hIn);
      const note = el('p', 'hint', 'All frames and layers will be scaled with nearest-neighbor.');
      const actions = el('div', 'modal-actions');
      actions.appendChild(btn('Resize', '', () => {
        editor.resizeCanvas(parseInt(wIn.value,10)||editor.project.width, parseInt(hIn.value,10)||editor.project.height);
        close();
      }, 'btn primary'));
      actions.appendChild(btn('Cancel', '', close));
      body.appendChild(sizeRow);
      body.appendChild(note);
      body.appendChild(actions);
    });
  }

  function replaceColorDialog() {
    modal('Replace color', (body, close) => {
      const fromIn = el('input') as HTMLInputElement;
      fromIn.type = 'color'; fromIn.value = editor.settings.color;
      const toIn = el('input') as HTMLInputElement;
      toIn.type = 'color'; toIn.value = '#ffffff';
      const row = el('div', 'form-row');
      row.appendChild(el('label', '', 'From')).appendChild(fromIn);
      row.appendChild(el('label', '', 'To')).appendChild(toIn);
      const actions = el('div', 'modal-actions');
      actions.appendChild(btn('Replace', '', () => {
        editor.replaceColorEverywhere(fromIn.value, toIn.value);
        close();
      }, 'btn primary'));
      actions.appendChild(btn('Cancel', '', close));
      body.appendChild(el('p', 'hint', 'Replaces this color on every layer of every frame.'));
      body.appendChild(row);
      body.appendChild(actions);
    });
  }

  function exportDialog() {
    const frames = editor.project.frames.map((f) => ({
      data: compositeFrame(f, editor.project.width, editor.project.height),
      width: editor.project.width,
      height: editor.project.height,
    }));
    modal('Export image', (body, close) => {
      const fmtSel = el('select') as HTMLSelectElement;
      for (const f of EXPORT_FORMATS) {
        const o = el('option', '', `${f.label} (.${f.ext})${f.animated ? ' — all frames' : ' — current frame'}`) as HTMLOptionElement;
        o.value = f.id;
        fmtSel.appendChild(o);
      }
      const fpsIn = el('input') as HTMLInputElement;
      fpsIn.type = 'number'; fpsIn.min = '1'; fpsIn.max = '60'; fpsIn.value = String(editor.fps);
      const bgIn = el('input') as HTMLInputElement;
      bgIn.type = 'color'; bgIn.value = '#ffffff';
      const row = el('div', 'form-row');
      row.appendChild(el('label', '', 'FPS')).appendChild(fpsIn);
      row.appendChild(el('label', '', 'Background')).appendChild(bgIn);
      const actions = el('div', 'modal-actions');
      const statusEl = el('p', 'hint');
      actions.appendChild(btn('Export & download', '', async () => {
        statusEl.textContent = 'Encoding…';
        try {
          const { blob, filename } = await exportImage(fmtSel.value as ExportFormatId, frames as ExportFrame[], {
            fps: clamp(parseInt(fpsIn.value,10)||8,1,60),
            background: bgIn.value,
          }, editor.project.name || 'untitled', editor.project.activeFrame);
          downloadBlob(blob, filename);
          statusEl.textContent = `Saved ${filename} (${formatBytes(blob.size)}).`;
        } catch (err) {
          statusEl.textContent = 'Export failed: ' + (err as Error).message;
        }
      }, 'btn primary'));
      actions.appendChild(btn('Cancel', '', close));
      body.appendChild(el('label', '', 'Format')).appendChild(fmtSel);
      body.appendChild(row);
      body.appendChild(actions);
      body.appendChild(statusEl);
    }, true);
  }

  function status(msg: string) {
    statusMsg.textContent = msg;
    clearTimeout((status as any)._t);
    (status as any)._t = setTimeout(() => { if (statusMsg.textContent === msg) statusMsg.textContent = ''; }, 4000);
  }

  // ===== refresh UI on editor change =====

  const refreshTools = () => {
    for (const b of toolBtns) {
      b.classList.toggle('active', b.dataset.tool === editor.settings.tool);
    }
  };

  const refreshColors = () => {
    currentSwatch.style.background = editor.settings.color;
    secondSwatch.style.background = editor.settings.color2;
    if (document.activeElement !== brushSlider) {
      brushSlider.value = String(editor.settings.brushSize);
      brushVal.textContent = String(editor.settings.brushSize);
    }
    palGrid.innerHTML = '';
    editor.project.palette.forEach((hex, i) => {
      const s = el('button', 'swatch') as HTMLButtonElement;
      s.style.background = hex;
      s.title = `${hex} — click to use, right-click to remove`;
      s.addEventListener('click', () => { editor.settings.color = hex; editor.changed(); });
      s.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        editor.project.palette.splice(i, 1);
        editor.changed();
      });
      palGrid.appendChild(s);
    });
  };

  const refreshLayers = () => {
    layerList.innerHTML = '';
    const layers = [...editor.frame.layers].reverse(); // top layer first
    for (const l of layers) {
      const idx = editor.frame.layers.indexOf(l);
      const row = el('div', 'layer-row' + (idx === editor.activeLayerIndex ? ' active' : ''));
      const eye = btn(l.visible ? '👁' : '–', 'Toggle visibility', () => { l.visible = !l.visible; editor.changed(); }, 'btn small eye');
      eye.classList.toggle('off', !l.visible);
      const name = el('span', 'layer-name', l.name);
      name.title = 'Double-click to rename';
      name.addEventListener('dblclick', () => {
        const v = prompt('Layer name', l.name);
        if (v) { l.name = v; editor.changed(); }
      });
      const op = el('input', 'layer-opacity') as HTMLInputElement;
      op.type = 'range'; op.min = '0'; op.max = '100'; op.value = String(Math.round(l.opacity * 100));
      op.title = `Opacity ${Math.round(l.opacity * 100)}%`;
      op.addEventListener('input', () => { l.opacity = Number(op.value) / 100; editor.requestRender(); });
      op.addEventListener('change', () => { editor.markDirty(); editor.changed(); });
      row.appendChild(eye);
      row.appendChild(name);
      row.appendChild(op);
      row.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT' && (e.target as HTMLElement).tagName !== 'BUTTON') {
          editor.selectLayer(idx);
        }
      });
      layerList.appendChild(row);
    }
  };

  const refreshFrames = () => {
    thumbs.innerHTML = '';
    editor.project.frames.forEach((f, i) => {
      const d = el('div', 'frame-thumb' + (i === editor.project.activeFrame ? ' active' : ''));
      const c = document.createElement('canvas');
      c.width = 40; c.height = 40;
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      const fc = frameToCanvas(f, editor.project.width, editor.project.height);
      const s = Math.min(40 / editor.project.width, 40 / editor.project.height);
      ctx.drawImage(fc, (40 - fc.width * s) / 2, (40 - fc.height * s) / 2, fc.width * s, fc.height * s);
      const label = el('span', 'frame-num', String(i + 1));
      d.appendChild(c);
      d.appendChild(label);
      d.title = f.name;
      d.addEventListener('click', () => { editor.activeFrame = i; });
      thumbs.appendChild(d);
    });
  };

  const refreshStatus = () => {
    refreshTools();
    refreshColors();
    refreshLayers();
    refreshFrames();
    zoomLabel.textContent = `${Math.round(editor.zoom * 100)}%`;
  };

  editor.onChange = () => { refreshStatus(); editor.requestRender(); };
  editor.onDirty = () => { autosave(editor.project); };
  editor.onStatus = status;

  // canvas sizing
  const resizeCanvasEl = () => {
    const r = stage.getBoundingClientRect();
    // 1:1 backing store so editor coordinates match CSS pixels exactly
    canvas.width = Math.max(1, Math.floor(r.width));
    canvas.height = Math.max(1, Math.floor(r.height));
    canvas.style.width = r.width + 'px';
    canvas.style.height = r.height + 'px';
    editor.requestRender();
    refreshStatus();
  };
  new ResizeObserver(resizeCanvasEl).observe(stage);

  editor.attach(canvas);
  resizeCanvasEl();
  editor.zoomFit();
  editor.requestRender();

  // keyboard
  window.addEventListener('keydown', (e) => {
    if (editor.handleKey(e)) { e.preventDefault(); refreshStatus(); }
  });
  window.addEventListener('keyup', (e) => editor.handleKeyUp(e));

  // play loop
  let last = 0, acc = 0;
  const tick = (t: number) => {
    if (editor.playing) {
      if (!last) last = t;
      acc += t - last;
      const interval = 1000 / editor.fps;
      if (acc >= interval) {
        acc -= interval;
        editor.activeFrame = (editor.project.activeFrame + 1) % editor.project.frames.length;
      }
      last = t;
    } else last = 0;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  function togglePlay() {
    editor.playing = !editor.playing;
    playBtn.textContent = editor.playing ? '⏸' : '▶';
  }

  // hover coords
  canvas.addEventListener('pointermove', (e) => {
    const p = editor.hover;
    if (p) {
      posLabel.textContent = `x:${Math.floor(p.x)} y:${Math.floor(p.y)}`;
    }
  });

  // initial status
  status('Ready. Draw on the canvas — shortcuts: B pencil, E eraser, G fill, M select.');
  refreshStatus();
}

// menu helper
function menu(label: string, items: ([string, (() => void) | null, string?] | 'sep')[]): HTMLElement {
  const det = el('details', 'menu');
  const sum = el('summary', '', label);
  det.appendChild(sum);
  const drop = el('div', 'menu-drop');
  for (const it of items) {
    if (it === 'sep' || it[0] === '—') { drop.appendChild(el('hr')); continue; }
    const [text, fn, shortcut] = it;
    const b = btn('', '', () => { det.open = false; fn?.(); }, 'menu-item');
    b.innerHTML = `<span>${text}</span>${shortcut ? `<kbd>${shortcut}</kbd>` : ''}`;
    drop.appendChild(b);
  }
  det.appendChild(drop);
  // close on outside click
  document.addEventListener('pointerdown', (e) => {
    if (!det.contains(e.target as Node)) det.open = false;
  });
  return det;
}
