# Tinypaint

[![License: BSD-3-Clause](https://img.shields.io/badge/License-BSD--3--Clause-blue.svg)](LICENSE)

A cross-platform, browser-based pixel art and animation editor inspired by [PixelMaker](https://play.google.com/store/apps/details?id=com.NostaticSoftware.PixelMaker). Create pixel artwork, manage color palettes, build animations, and export to eight image formats. Works on desktop, tablet, and mobile — no install required.

![Tinypaint screenshot](docs/screenshots/desktop.png)

## Features

**Drawing tools**

- Pencil and eraser with brush sizes 1–15
- Pixel-perfect line, rectangle, and ellipse tools (hold `Shift` while dragging for filled shapes)
- Flood fill and color replacement
- Eyedropper (pick any color from the canvas)
- Rectangular selection with move, cut, copy, paste, flip, and rotate
- Pan tool, scroll-wheel zoom, pinch-to-zoom on touch devices
- Undo/redo (up to 100 steps)

**Colors & palettes**

- Visual color picker (HSV pad + RGB/hex input)
- Custom RGB color entry — type values directly, set as primary or add to palette
- Primary + secondary colors: right-drag paints with the secondary, `X` swaps
- Brush size slider (1–15) plus `[` / `]` shortcuts
- Eight built-in palettes inspired by classic pixel-art color sets (PICO-8, Endesga 16, Resurrect 64, Sweetie 16, Game Boy, Grayscale, Warm, Ocean)
- Editable palette: add current color, remove swatches, load palette presets

**Layers**

- Multiple layers per frame with per-layer visibility and opacity
- Add, duplicate, delete, reorder, and rename layers

**Animation**

- Multi-frame timeline with thumbnails
- Add, duplicate, delete, and reorder frames
- Adjustable FPS playback with play/pause
- Onion-skinning to see the previous frame while drawing

**Projects**

- Save/load `.tinypaint.json` project files (frames, layers, palette, pixels)
- Automatic save to browser storage — your work is restored if you close the tab
- Import images onto a new layer (nearest-neighbor scaled to canvas)
- Resize canvas with nearest-neighbor scaling

**Export — 8 formats**

| Format | Animation | Notes |
|---|---|---|
| PNG | — | Current frame, full alpha |
| JPEG | — | Current frame, configurable background |
| WebP | — | Current frame, configurable background |
| BMP | — | Current frame, 32-bit |
| ICO | — | Multi-size icon (16/32/48/256 px) |
| SVG | — | Vector output, one element per pixel run |
| GIF | ✅ all frames | Global palette, 1-bit transparency |
| APNG | ✅ all frames | Animated PNG, full alpha |

**Progressive Web App**

- Installable, works offline after first load (service worker caches the app shell)
- Responsive layout for desktop, tablet, and phone — touch gestures included

## Screenshots

| Desktop | Tablet | Mobile |
|---|---|---|
| ![desktop](docs/screenshots/desktop.png) | ![tablet](docs/screenshots/tablet.png) | ![mobile](docs/screenshots/mobile.png) |

## Usage

1. Open the app in any modern browser (or install it as a PWA).
2. Pick a tool from the left toolbar (or press a shortcut — see below).
3. Choose a color from the palette or the color picker.
4. Draw on the canvas. Use the scroll wheel to zoom and the pan tool (or `Space`+drag) to navigate.
5. Add frames in the bottom timeline and flip between them to animate.
6. Export via **File → Export image…**.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `B` / `E` / `G` / `I` | Pencil / Eraser / Fill / Eyedropper |
| `L` / `R` / `O` | Line / Rectangle / Ellipse |
| `M` / `H` | Select-Move / Pan |
| `Space` (hold) | Temporary pan |
| `X` | Swap primary/secondary color |
| Right-drag | Paint with secondary color |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+C` / `X` / `V` / `A` | Copy / Cut / Paste / Select all |
| `Delete` | Delete selection |
| `[` / `]` | Brush size down / up |
| `+` / `-` / `0` (wheel) | Zoom in / out / fit |

## Installation

No installation needed — Tinypaint is a static web app:

- **Live demo:** deployed on Cloudflare Pages (see repository homepage).
- **Local:** serve the `dist/` folder with any static file server.
- **PWA:** open the app in Chrome/Edge/Firefox/Safari and use "Install app" / "Add to Home Screen".

## Development

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev        # dev server with hot reload
npm test           # unit tests (vitest)
npm run typecheck  # TypeScript check
npm run build      # production build → dist/
npm run preview    # serve the production build locally
node scripts/e2e.mjs   # browser e2e checks (requires `vite preview` running)
```

### Project structure

```
src/
  core/       types, raster algorithms, palettes, project model & serialization
  editor/     Editor controller: tools, selection, undo, pointer input, rendering
  ui/         DOM UI: toolbar, panels, timeline, dialogs
  exporters/  PNG/JPEG/WebP/BMP/ICO/SVG/GIF/APNG encoders
  storage/    save/open/autosave
  tests/      vitest unit tests
public/       manifest, service worker, app icon
scripts/      e2e + screenshot tooling (puppeteer-core)
```

The project file format (`.tinypaint.json`) is plain JSON with base64-encoded RGBA layer data — easy to inspect or migrate.

## Static deployment

Tinypaint builds to a fully static `dist/` directory — deploy it to any static host:

- **Cloudflare Pages:** connect the repo, build command `npm run build`, output directory `dist`. The app is offline-first via its service worker.
- **GitHub Pages / Netlify / Vercel:** same build settings; make sure the base path matches your deployment URL (set `base` in `vite.config.ts` if needed).
- **Any web server:** `npm run build && npx serve dist`.

## Browser compatibility

Tinypaint targets modern browsers with ES2022 + Canvas2D + Pointer Events:

- Chrome / Edge 100+
- Firefox 100+
- Safari 16+

All features work on touch devices; pinch-zoom and pan are supported. Older browsers may lack APNG decoding for exported files (the exported files themselves are standard).

## Contributing

Contributions are welcome!

1. Fork the repository and create a branch.
2. Keep changes focused; match the existing TypeScript style.
3. Run `npm test`, `npm run typecheck`, and `npm run build` before submitting.
4. Open a pull request describing what changed and why.

## Security

Tinypaint runs entirely in the browser — no data leaves your device except files you explicitly export. Project autosave uses `localStorage` only.

To report a security vulnerability, please open a [GitHub Security Advisory](https://github.com/live-by-unix/Tinypaint/security/advisories/new) or contact the maintainer — do not open a public issue for sensitive reports.

## License

Tinypaint is licensed under the [BSD 3-Clause License](LICENSE). PixelMaker is a trademark of Nostatic Software; Tinypaint is an independent, browser-based project inspired by its feature set.
