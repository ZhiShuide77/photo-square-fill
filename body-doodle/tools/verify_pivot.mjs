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
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });

const rect = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});
const state = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));

// 把某个世界坐标点投影到屏幕（用来验证枢轴/锚点是否钉住）
const projectWorld = (w) => page.evaluate(({ w }) => {
  const a = window.__app;
  const THREE = a.camera.position.constructor;
  const v = new THREE(w[0], w[1], w[2]).project(a.camera);
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
}, { w });

const strokeInfo = () => page.evaluate(() => {
  const s = window.__app.painter.history.at(-1);
  if (!s) return null;
  const pts = s.segs.flatMap((g) => g.points);
  return { points: pts.filter(Boolean).length, breaks: pts.filter((p) => p === null).length, segments: s.segs.length };
});

const results = { consoleErrors: logs };

// 找胸口稳定命中点，同时拿到它的世界坐标
const hit = await page.evaluate(({ rect }) => {
  const p = window.__app.painter;
  for (const y of [rect.y + 320, rect.y + 360, rect.y + 280, rect.y + 400]) {
    for (let x = rect.x + rect.w / 2 - 100; x < rect.x + rect.w / 2 + 100; x += 4) {
      const h = p.pick({ clientX: x, clientY: y });
      if (h && p.facingAt(h) > 0.9) return { x, y, world: [h.point.x, h.point.y, h.point.z] };
    }
  }
  return null;
}, { rect });
results.hit = hit;

if (hit) {
  // --- 落笔 → 拉近：笔尖那个世界点的屏幕位置应基本不变 ---
  const before = await state();
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  await page.evaluate(async () => { for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame); });
  const zoomed = await state();
  const anchorAfterZoom = await projectWorld(hit.world);
  results.zoom = {
    distBefore: before.view.dist,
    distZoomed: zoomed.view.dist,
    anchorDriftPx: Number(Math.hypot(anchorAfterZoom.x - hit.x, anchorAfterZoom.y - hit.y).toFixed(1)),
    anchorScreen: anchorAfterZoom,
  };

  // --- 向左画：验证「旋转枢轴 = 上一步笔尖点」，即枢轴世界点在旋转中保持不动 ---
  // 记录旋转前的枢轴（当前 lastWorld）与它在屏幕上的投影
  const pivotBefore = await page.evaluate(() => {
    const w = window.__app.painter.lastWorld;
    return w ? [w.x, w.y, w.z] : null;
  });
  const pivotScreenBefore = pivotBefore ? await projectWorld(pivotBefore) : null;

  // 单步移动一小段，只触发一次旋转
  await page.mouse.move(hit.x - 24, hit.y, { steps: 1 });
  const pivotScreenAfter = pivotBefore ? await projectWorld(pivotBefore) : null;
  const during = await state();

  results.rotation = {
    pivotWorld: pivotBefore,
    pivotScreenBefore,
    pivotScreenAfter,
    pivotDriftPx: pivotScreenBefore && pivotScreenAfter
      ? Number(Math.hypot(pivotScreenAfter.x - pivotScreenBefore.x, pivotScreenAfter.y - pivotScreenBefore.y).toFixed(1))
      : null,
    yaw: during.push.yaw,
    pushPivot: during.push.pivot,
  };

  // 继续画完
  await page.mouse.move(hit.x - 110, hit.y, { steps: 30 });
  await page.screenshot({ path: path.join(OUT, 'pivot-left.png') });
  await page.mouse.up();
  await page.evaluate(async () => { for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame); });
  results.stroke = await strokeInfo();
  const after = await state();
  results.restore = { distAfter: after.view.dist, zoomedAfter: after.push.zoomed };
}

results.consoleErrors = logs;
console.log(JSON.stringify(results, null, 2));
await browser.close();
