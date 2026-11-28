import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => window.__app.setFocus('upper'));
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });

const rect = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});

const grid = await page.evaluate(({ rect }) => {
  const app = window.__app;
  const out = [];
  for (let y = 60; y < rect.h - 40; y += 28) {
    let row = '';
    for (let x = 60; x < rect.w - 40; x += 18) {
      const hit = app.painter.pick({ clientX: rect.x + x, clientY: rect.y + y });
      if (!hit) { row += '.'; continue; }
      const f = app.painter.facingAt(hit);
      row += f < 0.34 ? 'E' : f < 0.55 ? 'e' : f < 0.8 ? '+' : '#';
    }
    out.push(String(y).padStart(4) + ' ' + row);
  }
  return out;
}, { rect });
console.log('facing grid (# front, + mid, e nearEdge, E edge, . miss)');
console.log(grid.join('\n'));
console.log('logs', JSON.stringify(logs));
await browser.close();
