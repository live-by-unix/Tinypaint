// Generates genuine screenshots of Tinypaint with demo artwork for the README.
// Usage: node scripts/screenshot.mjs <outdir>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] || 'docs/screenshots';
mkdirSync(out, { recursive: true });
const URL = 'http://localhost:8931/?w=32&h=32&name=Demo';

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERR', e));
await page.setViewport({ width: 1440, height: 900 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForSelector('canvas.art-canvas');
await new Promise((r) => setTimeout(r, 600));

// Paint a demo sprite directly into the project (two animation frames).
await page.evaluate(() => {
  const { editor } = window.__tinypaint;
  const W = editor.project.width, H = editor.project.height;
  const px = (f, x, y, c) => {
    const fr = editor.project.frames[f];
    const l = fr.layers[0];
    const i = (y * W + x) * 4;
    const n = parseInt(c.slice(1), 16);
    l.data[i] = (n >> 16) & 255; l.data[i+1] = (n >> 8) & 255; l.data[i+2] = n & 255; l.data[i+3] = 255;
  };
  // add two more frames for the animation (3 total: A, B, A)
  editor.addFrame();
  editor.addFrame();
  // sprite: little rocket/character, frame 0 and 1 (blink variant)
  const frames = [
    [ // body
      '................',
      '.....######.....',
      '....#ffffff#....',
      '....#fkkkkf#....', // eyes row variant A
      '....#ffffff#....',
      '...##ffffff##...',
      '..###f####f###..',
      '..##ff####ff##..',
      '..############..',
      '.##############.',
      '.##.########.##.',
      '....#..##..#....',
      '....#..##..#....',
      '...##..##..##...',
    ],
    [
      '................',
      '.....######.....',
      '....#ffffff#....',
      '....#fkffkf#....', // eyes variant B
      '....#ffffff#....',
      '...##ffffff##...',
      '..###f####f###..',
      '..##ff####ff##..',
      '..############..',
      '.##############.',
      '.##.########.##.',
      '....#..##..#....',
      '....#..##..#....',
      '...##..##..##...',
    ],
  ];
  const colors = { '#': '#e63946', f: '#f1faee', k: '#1d3557' };
  frames.forEach((rows, fi) => {
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (colors[ch]) px(fi, x + 2, y + 3, colors[ch]);
        else if (ch !== '.') px(fi, x + 2, y + 3, '#457b9d');
      });
    });
  });
  // frame 2 = copy of frame 0 for a clean loop
  editor.project.frames[2].layers[0].data.set(editor.project.frames[0].layers[0].data);
  editor.activeFrame = 0;
  editor.project.palette = ['#e63946', '#f1faee', '#1d3557', '#457b9d', '#ffd166', '#06d6a0', '#118ab2', '#073b4c'];
  editor.changed();
});
await new Promise((r) => setTimeout(r, 500));

await page.screenshot({ path: `${out}/desktop.png` });
console.log('saved', `${out}/desktop.png`);

for (const [w, h, name] of [[1024, 768, 'desktop-small'], [390, 844, 'mobile'], [820, 1180, 'tablet']]) {
  await page.setViewport({ width: w, height: h });
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('saved', `${out}/${name}.png`);
}

await browser.close();
