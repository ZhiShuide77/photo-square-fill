// 回归：放大/拉近时光标环保持合理屏幕尺寸；绘画中滚轮不再动相机
import { chromium } from 'playwright';
import path from 'path';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.waitForTimeout(400);

const wait = (n) => page.evaluate(async (k) => { for (let i = 0; i < k; i++) await new Promise(requestAnimationFrame); }, n);
const readCursor = () => page.evaluate(() => {
  const a = window.__app;
  const g = a.scene.children.find((o) => o.type === 'Group' && o.children.some((c) => c.geometry?.type === 'PlaneGeometry'));
  const ringScale = g.children[1].scale.x;
  const wpp = a.painter.worldPerPixel(a.cam.dist);
  return {
    dist: +a.cam.dist.toFixed(3),
    ringScale: +ringScale.toFixed(5),
    ringPx: +(ringScale / wpp).toFixed(1),
    dotScale: +g.children[3].scale.x.toFixed(5),
  };
});
const bodyPoint = () => page.evaluate(() => {
  const a = window.__app;
  const r = document.getElementById('gl').getBoundingClientRect();
  for (let dy = -40; dy <= 40; dy += 5) for (let dx = -40; dx <= 40; dx += 5) {
    const x = r.x + r.width / 2 + dx, y = r.y + r.height / 2 + dy;
    if (a.painter.pick({ clientX: x, clientY: y })) return { x, y };
  }
  return null;
});

// 全身视角：环应约 18px，而不是几十/几百 px
await page.evaluate(() => { window.__app.setFocus('full'); window.__app.setAngle('front'); });
await wait(80);
let p = await bodyPoint();
await page.mouse.move(p.x, p.y);
await page.waitForTimeout(100);
const full = await readCursor();

// 拉近到上身：再测一次
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await wait(80);
p = await bodyPoint();
await page.mouse.move(p.x, p.y);
await page.waitForTimeout(100);
const upper = await readCursor();

// 绘画中滚轮：相机必须静止，笔迹仍完成
const before = await page.evaluate(() => ({ dist: window.__app.cam.distGoal, history: window.__app.painter.history.length }));
await page.mouse.down();
const zoomGoalAfterDown = await page.evaluate(() => +window.__app.cam.distGoal.toFixed(4));
await page.mouse.move(p.x + 40, p.y, { steps: 12 });
await page.mouse.wheel(0, -400);
await wait(30);
const during = await page.evaluate(() => ({
  distGoal: +window.__app.cam.distGoal.toFixed(4),
  stroke: !!window.__app.painter.stroke,
  zoomed: window.render_game_to_text().includes('"zoomed":true'),
}));
await page.mouse.up();
await wait(40);
const after = await page.evaluate(() => ({
  distGoal: +window.__app.cam.distGoal.toFixed(4),
  history: window.__app.painter.history.length,
}));

const checks = {
  ringReasonableFull: full.ringPx >= 14 && full.ringPx <= 24,
  ringReasonableUpper: upper.ringPx >= 14 && upper.ringPx <= 24,
  ringNotHuge: Math.max(full.ringScale, upper.ringScale) < 0.07,
  zoomLockedWhilePainting: Math.abs(during.distGoal - zoomGoalAfterDown) < 1e-4 && during.stroke,
  strokeCommitted: after.history === before.history + 1,
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ full, upper, before, during, after, checks, errors }, null, 2));
if (Object.values(checks).some((v) => !v)) process.exitCode = 1;
await browser.close();
