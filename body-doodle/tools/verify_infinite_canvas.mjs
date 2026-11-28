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

const state = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const strokeInfo = () => page.evaluate(() => {
  const s = window.__app.painter.history.at(-1);
  if (!s) return null;
  const pts = s.segs.flatMap((g) => g.points);
  const uv = pts.filter((p) => p).map((p) => [p[0], p[1]]);
  const us = uv.map((p) => p[0]);
  return {
    points: uv.length,
    breaks: pts.filter((p) => p === null).length,
    uSpan: us.length > 1 ? Number((Math.max(...us) - Math.min(...us)).toFixed(4)) : 0,
    uStart: us.length ? Number(us[0].toFixed(4)) : null,
    uEnd: us.length ? Number(us.at(-1).toFixed(4)) : null,
  };
});

// 找身体正面的点（facing 高，稳定命中）
const center = await page.evaluate(({ rect }) => {
  const app = window.__app;
  for (const y of [rect.y + 320, rect.y + 360, rect.y + 280, rect.y + 400]) {
    for (let x = rect.x + rect.w / 2 - 120; x < rect.x + rect.w / 2 + 120; x += 4) {
      const hit = app.painter.pick({ clientX: x, clientY: y });
      if (hit && app.painter.facingAt(hit) > 0.9) return { x, y };
    }
  }
  return null;
}, { rect });

const results = { center, consoleErrors: logs };
if (!center) {
  console.log(JSON.stringify({ ...results, error: 'no stable center point' }, null, 2));
  await browser.close();
  process.exit(1);
}

// --- 向左画：皮肤应向右滚（yaw 增大），笔迹沿皮肤延伸 ---
const before = await state();
await page.mouse.move(center.x + 70, center.y);
await page.mouse.down();
const down = await state();
await page.mouse.move(center.x - 90, center.y, { steps: 24 });
const duringLeft = await state();
const strokeLeft = await strokeInfo();
await page.screenshot({ path: path.join(OUT, 'canvas-left.png') });
await page.mouse.up();
await page.evaluate(async () => { for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame); });
const afterLeft = await state();

results.left = {
  yawBefore: before.view.yaw,
  yawDuring: duringLeft.view.yaw,
  yawDelta: Number((duringLeft.view.yaw - before.view.yaw).toFixed(3)),
  distBefore: before.view.dist,
  distDuring: duringLeft.view.dist,
  zoomedDuring: duringLeft.push.zoomed,
  distAfter: afterLeft.view.dist,
  zoomedAfter: afterLeft.push.zoomed,
  stroke: strokeLeft,
};
results.downZoomed = down.push.zoomed;

// --- 向右画：yaw 应减小（与向左相反），验证方向对称 ---
const beforeRight = await state();
await page.mouse.move(center.x - 70, center.y + 20);
await page.mouse.down();
await page.mouse.move(center.x + 90, center.y + 20, { steps: 24 });
const duringRight = await state();
const strokeRight = await strokeInfo();
await page.mouse.up();
results.right = {
  yawBefore: beforeRight.view.yaw,
  yawDuring: duringRight.view.yaw,
  yawDelta: Number((duringRight.view.yaw - beforeRight.view.yaw).toFixed(3)),
  stroke: strokeRight,
};

// --- 上下画：pitch 反向 ---
const beforeUp = await state();
await page.mouse.move(center.x, center.y + 60);
await page.mouse.down();
await page.mouse.move(center.x, center.y - 60, { steps: 18 });
const duringUp = await state();
await page.mouse.up();
results.up = {
  pitchBefore: beforeUp.push.pitch,
  pitchDuring: duringUp.push.pitch,
  pitchDelta: Number((duringUp.push.pitch - beforeUp.push.pitch).toFixed(3)),
};

results.consoleErrors = logs;
console.log(JSON.stringify(results, null, 2));
await browser.close();
