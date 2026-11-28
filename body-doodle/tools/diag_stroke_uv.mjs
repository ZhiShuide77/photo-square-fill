import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => window.__app.setFocus('upper'));
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top }; });
const edge = await page.evaluate(({ rect }) => {
  const app = window.__app;
  const xs = [];
  for (let x = 40; x < 900; x += 2) {
    const hit = app.painter.pick({ clientX: rect.x + x, clientY: rect.y + 340 });
    if (hit && app.painter.facingAt(hit) < 0.32) xs.push(x);
  }
  return rect.x + xs[xs.length - 1];
}, { rect });
await page.mouse.move(edge - 12, rect.y + 340);
await page.mouse.down();
await page.mouse.move(edge, rect.y + 340, { steps: 4 });
for (let i = 1; i <= 12; i++) await page.mouse.move(edge + i * 12, rect.y + 340, { steps: 2 });
const info = await page.evaluate(() => {
  const app = window.__app;
  const s = app.painter.stroke || app.painter.history[0];
  return {
    hasStroke: !!app.painter.stroke,
    historyLen: app.painter.history.length,
    stroke: s ? s.segs.map((g) => g.points.map((p) => p ? [Number(p[0].toFixed(4)), Number(p[1].toFixed(4))] : null)) : null,
    push: JSON.parse(window.render_game_to_text()).push,
  };
});
await page.mouse.up();
console.log(JSON.stringify(info, null, 2));
await browser.close();
