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

async function findEdge(side, y) {
  return page.evaluate(({ rect, side, y }) => {
    const app = window.__app;
    const xs = [];
    for (let x = 40; x < rect.w - 40; x += 2) {
      const hit = app.painter.pick({ clientX: rect.x + x, clientY: rect.y + y });
      if (hit && app.painter.facingAt(hit) < 0.32) xs.push(x);
    }
    if (!xs.length) return null;
    const x = side === 'right' ? xs[xs.length - 1] : xs[0];
    return { x: rect.x + x, y: rect.y + y };
  }, { rect, side, y });
}

async function strokeState() {
  return page.evaluate(() => {
    const s = window.__app.painter.history[0];
    if (!s) return null;
    const segs = s.segs.map((g) => ({
      id: g.partId,
      points: g.points.length,
      breaks: g.points.filter((p) => p === null).length,
    }));
    return { segs, total: segs.reduce((a, b) => a + b.points, 0), breaks: segs.reduce((a, b) => a + b.breaks, 0) };
  });
}

const results = {};

// --- 测试 1：右侧边缘向右推（yaw 旋转）---
const right = await findEdge('right', 340);
results.rightEdge = right;
if (right) {
  await page.mouse.move(right.x - 12, right.y);
  await page.mouse.down();
  await page.mouse.move(right.x, right.y, { steps: 4 });
  const engaged = await page.evaluate(() => JSON.parse(window.render_game_to_text()).push);
  results.engagedRight = engaged;
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(right.x + i * 12, right.y + (i % 2 ? 1 : -1), { steps: 2 });
  }
  results.duringRight = await page.evaluate(() => JSON.parse(window.render_game_to_text()).push);
  await page.screenshot({ path: path.join(OUT, 'edge-push-yaw.png') });
  await page.mouse.up();
  results.afterRight = await page.evaluate(() => JSON.parse(window.render_game_to_text()).push);
  results.strokeRight = await strokeState();
}

// --- 测试 2：顶部边缘向上推（pitch 翻仰）---
await page.evaluate(() => { window.__app.painter.clear(); window.__app.applyView(); });
await page.evaluate(async () => { for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame); });
const top = await page.evaluate(({ rect }) => {
  const app = window.__app;
  const cx = rect.x + rect.w / 2;
  for (let y = 30; y < rect.h - 30; y += 2) {
    const hit = app.painter.pick({ clientX: cx, clientY: rect.y + y });
    if (hit && app.painter.facingAt(hit) < 0.32) return { x: cx, y: rect.y + y };
  }
  return null;
}, { rect });
results.topEdge = top;
if (top) {
  await page.mouse.move(top.x - 10, top.y + 10);
  await page.mouse.down();
  await page.mouse.move(top.x, top.y, { steps: 4 });
  results.engagedTop = await page.evaluate(() => JSON.parse(window.render_game_to_text()).push);
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(top.x + (i % 2), top.y - i * 10, { steps: 2 });
  }
  results.duringTop = await page.evaluate(() => JSON.parse(window.render_game_to_text()).push);
  await page.screenshot({ path: path.join(OUT, 'edge-push-pitch.png') });
  await page.mouse.up();
  results.afterTop = await page.evaluate(() => JSON.parse(window.render_game_to_text()).push);
  results.strokeTop = await strokeState();
}

console.log(JSON.stringify({ logs, results }, null, 2));
await browser.close();
