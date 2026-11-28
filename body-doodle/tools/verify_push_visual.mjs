import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots/verify');
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push('ERR ' + e.message));
await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => window.__app.setFocus('upper'));
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });
// 醒目粗笔
await page.evaluate(() => {
  const app = window.__app;
  app.painter.brush.px = 22;
  app.painter.brush.color = '#ff2200';
  app.painter.brush.alpha = 1;
});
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

await page.mouse.move(edge - 30, rect.y + 340);
await page.mouse.down();
// 逐像素靠近边缘，确保采样点进入边缘带
for (let x = edge - 28; x <= edge + 2; x += 2) await page.mouse.move(x, rect.y + 340);
await page.waitForTimeout(60);
const during = await page.evaluate(() => ({
  stroke: !!window.__app.painter.stroke,
  push: window.__app.painter.push.active,
  pts: window.__app.painter.stroke?.segs[0].points.length,
}));
for (let i = 1; i <= 10; i++) await page.mouse.move(edge + i * 12, rect.y + 340, { steps: 2 });
const after = await page.evaluate(() => ({
  push: JSON.parse(window.render_game_to_text()).push,
  pts: window.__app.painter.stroke?.segs[0].points.length,
  breaks: window.__app.painter.stroke?.segs[0].points.filter((p) => p === null).length,
}));
await page.mouse.up();
// 转回正面看笔迹
await page.evaluate(() => { window.__app.setAngle('front'); window.__app.setFocus('upper'); });
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });
await page.screenshot({ path: path.join(OUT, 'push-stroke-front.png') });
console.log(JSON.stringify({ logs, edge, during, after }, null, 2));
await browser.close();
