import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => window.__app.setFocus('upper'));
await page.evaluate(async () => {
  for (let i = 0; i < 120; i++) await new Promise(requestAnimationFrame);
});

const rect = await page.evaluate(() => {
  const r = document.getElementById('stage').getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
});
await page.screenshot({ path: path.join(OUT, 'skin-light-upper.png'), clip: rect });

await page.evaluate(() => window.__app.setFocus('full'));
await page.evaluate(async () => {
  for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame);
});
await page.screenshot({ path: path.join(OUT, 'skin-light-full.png'), clip: rect });

console.log(JSON.stringify({ logs, rect, state: JSON.parse(await page.evaluate(() => window.render_game_to_text())) }, null, 2));
await browser.close();
