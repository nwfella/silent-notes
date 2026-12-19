#!/usr/bin/env node
/* Dev helper: renders the app icon PNGs (192, 512, maskable 512) with headless Chrome canvas. */
'use strict';
const fs = require('fs');
const path = require('path');
const { withPage } = require('./cdp');

const ROOT = path.resolve(__dirname, '..');

/* Full-bleed square so Android's adaptive launcher mask (circle / squircle / rounded square) crops cleanly.
   maskable variant keeps the glyph inside the central safe zone (~60% of the canvas). */
function iconSvg(size, maskable) {
  const g = maskable
    ? { x1: 176, x2: 336, x3: 304, ys: [190, 256, 322], w: 20 }
    : { x1: 152, x2: 360, x3: 308, ys: [178, 256, 334], w: 28 };
  const L = (y, x2) => '<path d="M' + g.x1 + ' ' + y + 'H' + x2 + '" stroke="#ffffff" stroke-width="' + g.w + '" stroke-linecap="round" fill="none"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="' + size + '" height="' + size + '">' +
    '<rect width="512" height="512" fill="#2f5d50"/>' +
    L(g.ys[0], g.x2) + L(g.ys[1], g.x2) + L(g.ys[2], g.x3) +
    '</svg>';
}

const JOBS = [
  { file: 'icon-192.png', out: 192, maskable: false },
  { file: 'icon-512.png', out: 512, maskable: false },
  { file: 'icon-maskable-512.png', out: 512, maskable: true }
];

(async () => {
  await withPage({ url: 'about:blank', width: 600, height: 600, dpr: 1, waitMs: 100 }, async (api) => {
    for (const job of JOBS) {
      const svg = iconSvg(1024, job.maskable);
      const dataUrl = await api.evaluate(
        '(async () => {' +
        ' const svg = ' + JSON.stringify(svg) + ';' +
        ' const img = new Image();' +
        ' img.src = "data:image/svg+xml," + encodeURIComponent(svg);' +
        ' await img.decode();' +
        ' const c = document.createElement("canvas"); c.width = c.height = ' + job.out + ';' +
        ' c.getContext("2d").drawImage(img, 0, 0, ' + job.out + ', ' + job.out + ');' +
        ' return c.toDataURL("image/png");' +
        '})()'
      );
      const b64 = String(dataUrl).split(',')[1];
      const buf = Buffer.from(b64, 'base64');
      const dest = path.join(ROOT, job.file);
      fs.writeFileSync(dest, buf);
      console.log(dest + '  ' + buf.length + ' bytes');
    }
  });
})().catch(e => { console.error('icon render failed: ' + e.message); process.exit(1); });
