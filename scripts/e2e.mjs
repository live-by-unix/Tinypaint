// E2E smoke test for Tinypaint using puppeteer-core + system Chrome.
// Usage: node scripts/e2e.mjs [url]
import puppeteer from 'puppeteer-core';

const URL = process.argv[2] || 'http://localhost:8931/';
const results = [];
const ok = (name, pass, extra = '') => {
  results.push({ name, pass, extra });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,800'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.setViewport({ width: 1280, height: 800 });
await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await page.waitForSelector('canvas.art-canvas', { timeout: 10000 });
await new Promise((r) => setTimeout(r, 800));

ok('app loads without JS errors', errors.length === 0, errors.slice(0, 3).join(' | '));

// canvas exists and has nonzero size
const canvasInfo = await page.evaluate(() => {
  const c = document.querySelector('canvas.art-canvas');
  return { w: c.width, h: c.height };
});
ok('canvas sized', canvasInfo.w > 100 && canvasInfo.h > 100, JSON.stringify(canvasInfo));

// tool buttons present
const toolCount = await page.$$eval('.tool-btn', (b) => b.length);
ok('9 tools rendered', toolCount === 9, `got ${toolCount}`);

// palette swatches rendered
await page.waitForFunction(() => document.querySelectorAll('.palette-grid .swatch').length > 0);
const swatchCount = await page.$$eval('.palette-grid .swatch', (s) => s.length);
ok('palette swatches rendered', swatchCount >= 8, `${swatchCount} swatches`);

// draw a stroke with pencil: find canvas center, drag
const box = await page.$eval('canvas.art-canvas', (c) => {
  const r = c.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
await page.mouse.move(cx - 60, cy);
await page.mouse.down();
await page.mouse.move(cx + 60, cy, { steps: 12 });
await page.mouse.up();
await new Promise((r) => setTimeout(r, 300));

// verify pixels were painted: sample the art canvas backing store via 2d readback is not possible (it's the display canvas).
// Instead check undo button works / dirty state via localStorage autosave.
const autosaved = await page.evaluate(() => localStorage.getItem('tinypaint.autosave.v1') !== null);
ok('autosave written after drawing', autosaved);

// undo via keyboard
await page.keyboard.down('Control');
await page.keyboard.press('z');
await page.keyboard.up('Control');
await new Promise((r) => setTimeout(r, 200));

// redo
await page.keyboard.down('Control');
await page.keyboard.down('Shift');
await page.keyboard.press('z');
await page.keyboard.up('Shift');
await page.keyboard.up('Control');

// switch tool via keyboard shortcut 'g' (fill) then click center — should not error
await page.keyboard.press('g');
await page.mouse.click(cx, cy);
await new Promise((r) => setTimeout(r, 200));

// add a frame via timeline button
const frameBtns = await page.$$eval('.tl-left .btn', (b) => b.map((x) => x.textContent));
await page.evaluate(() => {
  const btns = [...document.querySelectorAll('.tl-left .btn')];
  btns[0].click(); // add frame
});
await new Promise((r) => setTimeout(r, 300));
const thumbCount = await page.$$eval('.frame-thumb', (t) => t.length);
ok('frame added', thumbCount === 2, `${thumbCount} thumbnails`);

// add layer (layer tools are inside the .grow panel section)
await page.evaluate(() => {
  const btns = [...document.querySelectorAll('.panel-section.grow .pal-tools .btn')];
  btns[0].click();
});
await new Promise((r) => setTimeout(r, 200));
const layerRows = await page.$$eval('.layer-row', (r) => r.length);
ok('layer added', layerRows === 2, `${layerRows} layer rows`);

// switch back to frame 1 so exports contain the painted stroke
await page.evaluate(() => document.querySelectorAll('.frame-thumb')[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
await new Promise((r) => setTimeout(r, 200));

// ---- custom RGB color entry ----
const before = await page.$$eval('.palette-grid .swatch', (s) => s.length);
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.rgb-in')];
  inputs[0].value = '255'; inputs[1].value = '0'; inputs[2].value = '128';
  inputs.forEach((i) => i.dispatchEvent(new Event('input', { bubbles: true })));
  const btns = [...document.querySelectorAll('.custom-btns .btn')];
  btns[1].click(); // + Pal
});
await new Promise((r) => setTimeout(r, 200));
const after = await page.$$eval('.palette-grid .swatch', (s) => s.length);
ok('custom RGB color added to palette', after === before + 1, `${before} → ${after}`);
const primaryHex = await page.evaluate(() => window.__tinypaint.editor.settings.color);
ok('custom color became primary', primaryHex === '#ff0080', primaryHex);

// ---- brush size slider ----
await page.evaluate(() => {
  const s = document.querySelector('.brush-slider');
  s.value = '5';
  s.dispatchEvent(new Event('input', { bubbles: true }));
});
const brushSize = await page.evaluate(() => window.__tinypaint.editor.settings.brushSize);
ok('brush size slider works', brushSize === 5, `size=${brushSize}`);
await page.evaluate(() => {
  const s = document.querySelector('.brush-slider');
  s.value = '1';
  s.dispatchEvent(new Event('input', { bubbles: true }));
});

// ---- right-drag paints with secondary color ----
await page.evaluate(() => {
  const { editor } = window.__tinypaint;
  editor.settings.color = '#ff0000';
  editor.settings.color2 = '#00ff00';
});
const rcx = box.x + box.w * 0.7, rcy = box.y + box.h * 0.3;
await page.mouse.move(rcx - 20, rcy);
await page.mouse.down({ button: 'right' });
await page.mouse.move(rcx + 20, rcy, { steps: 5 });
await page.mouse.up({ button: 'right' });
await new Promise((r) => setTimeout(r, 300));
const greenCount = await page.evaluate(() => {
  const { editor } = window.__tinypaint;
  const l = editor.frame.layers[0];
  let n = 0;
  for (let i = 0; i < l.data.length; i += 4) {
    if (l.data[i] === 0 && l.data[i+1] === 255 && l.data[i+2] === 0 && l.data[i+3] === 255) n++;
  }
  return n;
});
ok('right-drag uses secondary color', greenCount > 0, `${greenCount} green px`);

// export dialog opens and lists 8 formats
await page.evaluate(() => {
  document.querySelectorAll('.menu summary')[0].click();
});
await new Promise((r) => setTimeout(r, 200));
await page.evaluate(() => {
  const items = [...document.querySelectorAll('.menu-item')];
  const exp = items.find((i) => i.textContent.includes('Export'));
  exp?.click();
});
await new Promise((r) => setTimeout(r, 400));
const fmtOptions = await page.$$eval('.modal select option', (o) => o.length);
ok('export dialog shows 8 formats', fmtOptions === 8, `${fmtOptions} options`);

// ---- verify all 8 export formats produce valid files via real downloads ----
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
const dlDir = '/tmp/tinypaint-dl';
rmSync(dlDir, { recursive: true, force: true });
mkdirSync(dlDir, { recursive: true });
const client = await page.createCDPSession();
await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });

const formats = ['png', 'jpeg', 'webp', 'bmp', 'ico', 'svg', 'gif', 'apng'];
const magic = {
  png: (b) => b[0] === 0x89 && b[1] === 0x50,
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
  webp: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  bmp: (b) => b[0] === 0x42 && b[1] === 0x4d,
  ico: (b) => b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0,
  svg: (b) => b.toString('latin1', 0, 200).includes('<svg'),
  gif: (b) => b.toString('latin1', 0, 3) === 'GIF',
  apng: (b) => {
    if (!(b[0] === 0x89 && b[1] === 0x50)) return false;
    return b.toString('latin1').includes('acTL') && b.toString('latin1').includes('fcTL');
  },
};
const extFor = { png: 'png', jpeg: 'jpg', webp: 'webp', bmp: 'bmp', ico: 'ico', svg: 'svg', gif: 'gif', apng: 'apng' };

for (const fmt of formats) {
  await page.evaluate((f) => {
    const sel = document.querySelector('.modal select');
    sel.value = f;
    sel.dispatchEvent(new Event('change'));
  }, fmt);
  const before = readdirSync(dlDir).length;
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.modal .btn')];
    const exp = btns.find((b) => b.textContent.includes('Export'));
    exp?.click();
  });
  // wait for a completed download with the expected extension
  const ext = '.' + extFor[fmt];
  let file = null;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const all = readdirSync(dlDir);
    const done = all.find((f) => f.endsWith(ext) && !all.includes(f + '.crdownload'));
    if (done) { file = done; break; }
  }
  if (!file) {
    const hint = await page.evaluate(() => document.querySelector('.modal .hint')?.textContent || '');
    ok(`export ${fmt}`, false, `no download produced (${hint})`);
    continue;
  }
  const buf = readFileSync(`${dlDir}/${file}`);
  ok(`export ${fmt}`, buf.length > 40 && magic[fmt](buf), `${file} ${buf.length}B`);
}
await page.evaluate(() => document.querySelector('.modal-overlay')?.remove());

// decode exported PNG and verify painted pixels exist
import { inflateSync } from 'node:zlib';
{
  const b = readFileSync(`${dlDir}/Untitled.png`);
  let pos = 8; const idat = []; let w = 0, h = 0;
  while (pos < b.length) {
    const len = b.readUInt32BE(pos);
    const t = b.toString('latin1', pos + 4, pos + 8);
    const d = b.subarray(pos + 8, pos + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); }
    if (t === 'IDAT') idat.push(d);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4, stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const fl = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, bb = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (fl === 1) v += a; else if (fl === 2) v += bb; else if (fl === 3) v += (a + bb) >> 1;
      else if (fl === 4) { const p = a + bb - c, pa = Math.abs(p - a), pb = Math.abs(p - bb), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? bb : c); }
      cur[x] = v & 255;
    }
  }
  let opaque = 0;
  for (let i = 3; i < out.length; i += 4) if (out[i] > 0) opaque++;
  ok('exported PNG contains painted pixels', opaque > 0, `${opaque} opaque px`);
}

// viewport checks at multiple sizes
const viewports = [
  [1440, 900], [1024, 768], [1180, 820], [820, 1180], [390, 844], [360, 800],
];
for (const [w, h] of viewports) {
  await page.setViewport({ width: w, height: h });
  await new Promise((r) => setTimeout(r, 400));
  const vis = await page.evaluate(() => {
    const c = document.querySelector('canvas.art-canvas');
    const r = c.getBoundingClientRect();
    const toolbar = document.querySelector('.toolbar').getBoundingClientRect();
    const panel = document.querySelector('.sidepanel').getBoundingClientRect();
    const tl = document.querySelector('.timeline').getBoundingClientRect();
    return {
      canvasVisible: r.width > 50 && r.height > 50,
      toolbarVisible: toolbar.width > 0,
      panelVisible: panel.width > 0,
      timelineVisible: tl.height > 0,
      scrollW: document.documentElement.scrollWidth <= window.innerWidth + 1,
      stageH: r.height,
      toolbarTop: toolbar.top,
      stageBottom: r.bottom,
      innerW: window.innerWidth,
    };
  });
  const orderOk = vis.innerW > 860 || vis.toolbarTop >= vis.stageBottom - 2;
  ok(`viewport ${w}x${h} layout`, vis.canvasVisible && vis.toolbarVisible && vis.panelVisible && vis.timelineVisible && vis.scrollW && orderOk && vis.stageH > 150,
    JSON.stringify(vis));
}

// test export actually produces files: intercept download by calling exportImage directly in page context
const exportCheck = await page.evaluate(async () => {
  // access module internals is hard; instead simulate via UI is complex — test that exporters work by importing the built bundle is not exposed.
  return 'skipped';
});
void exportCheck;

ok('no page errors at end', errors.length === 0, errors.slice(0, 5).join(' | '));

await browser.close();
const fails = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - fails}/${results.length} checks passed`);
process.exit(fails ? 1 : 0);
