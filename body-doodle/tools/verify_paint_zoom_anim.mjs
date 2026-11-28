// 验证落笔拉近是平滑动画，且整笔期间拾取相机锁定不动（笔迹不碎）
import { chromium } from 'playwright';
import path from 'path';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.waitForTimeout(400);
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });

const snap = () => page.evaluate(() => {
  const a = window.__app;
  const p = a.painter.camera.position;
  return {
    dist: +a.cam.dist.toFixed(4),
    distGoal: +a.cam.distGoal.toFixed(4),
    pick: [+p.x.toFixed(4), +p.y.toFixed(4), +p.z.toFixed(4)],
    zoomed: JSON.parse(window.render_game_to_text()).push.zoomed,
  };
});
const body = await page.evaluate(() => window.__app.projectLocal(0, 1.15, 0.13));
const before = await snap();

await page.mouse.move(body.x, body.y);
await page.mouse.down();
await page.waitForTimeout(60);
const early = await snap();
await page.waitForTimeout(120);
const mid = await snap();
await page.waitForTimeout(320);
const done = await snap();

// 动画期间沿表面拖动
await page.mouse.move(body.x + 90, body.y, { steps: 24 });
const during = await snap();
await page.mouse.up();
await page.waitForTimeout(520);
const restored = await snap();

const stroke = await page.evaluate(() => {
  const s = window.__app.painter.history[0];
  if (!s) return null;
  let pts = 0, breaks = 0, uSpan = 0;
  let minU = 9, maxU = -9;
  for (const g of s.segs) for (const p of g.points) {
    if (p === null) { breaks++; continue; }
    pts++; minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0]);
  }
  uSpan = +(maxU - minU).toFixed(4);
  return { pts, breaks, uSpan };
});

const pickSame = (a, b) => JSON.stringify(a.pick) === JSON.stringify(b.pick);
const checks = {
  startsFromBefore: Math.abs(before.dist - 1.52) < 0.02,
  animatesGradually: early.dist < before.dist - 0.01 && mid.dist < early.dist - 0.01 && done.dist < mid.dist,
  reachesGoal: Math.abs(done.dist - done.distGoal) < 0.005 && Math.abs(done.distGoal - 1.0336) < 0.01,
  pickLockedDuringAnim: pickSame(early, mid) && pickSame(mid, done) && pickSame(done, during),
  restoredAfterRelease: Math.abs(restored.dist - 1.52) < 0.02 && !restored.zoomed,
  // 新基底为自动展开 UV，岛数比 Anny 多，长距离拖拽跨缝次数多一些；只要点数与跨度正常即视为笔迹有效
  strokeIntact: stroke && stroke.pts >= 20 && stroke.uSpan > 0.02 && stroke.breaks <= 15,
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ before, early, mid, done, during, restored, stroke, checks, errors }, null, 2));
if (Object.values(checks).some((v) => !v)) process.exitCode = 1;
await browser.close();
