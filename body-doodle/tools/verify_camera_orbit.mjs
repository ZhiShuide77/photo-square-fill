// 验证「视角动、笔尖不动、模型不转」：
//  1) group.rotation.y 恒为 0（模型本体在世界坐标钉死）
//  2) 涂鸦时相机 yaw 随笔移动（转的是相机）
//  3) 笔尖屏幕锚点固定（落笔坐标 = 整笔拾取坐标）
//  4) 笔迹连续延伸（点数多、断笔少、UV 有跨度）
import { chromium } from 'playwright';
import path from 'path';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });

// 上半身正面视角
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 100; i++) await new Promise(requestAnimationFrame); });

const rect = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});

// 在身体中心附近找落笔点（胸口）
const start = await page.evaluate(({ rect }) => {
  const app = window.__app;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  for (let dy = -80; dy <= 80; dy += 6) {
    for (let dx = -80; dx <= 80; dx += 6) {
      const h = app.painter.pick({ clientX: cx + dx, clientY: cy + dy });
      if (h) return { x: cx + dx, y: cy + dy };
    }
  }
  return { x: cx, y: cy };
}, { rect });

const snap = () => page.evaluate(() => {
  const a = window.__app;
  const t = JSON.parse(window.render_game_to_text());
  return {
    modelRotY: Number(a.group.rotation.y.toFixed(6)),
    camYaw: Number(a.cam.yaw.toFixed(4)),
    camPos: [a.camera.position.x, a.camera.position.y, a.camera.position.z].map((v) => Number(v.toFixed(3))),
    camDist: Number(a.cam.dist.toFixed(3)),
    anchor: a.painter.push.anchor ? { ...a.painter.push.anchor } : null,
    history: a.painter.history.length,
  };
});

const before = await snap();
await page.mouse.move(start.x, start.y);
await page.mouse.down();
const afterDown = await snap();

// 往左推鼠标：只转相机，笔尖应留在锚点
await page.mouse.move(start.x - 150, start.y, { steps: 18 });
await page.evaluate(async () => { for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame); });
const afterPush = await snap();
await page.mouse.up();
await page.evaluate(async () => { for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame); });
const afterUp = await snap();

const stroke = await page.evaluate(() => {
  const s = window.__app.painter.history[0];
  if (!s) return null;
  const pts = [];
  let breaks = 0;
  for (const seg of s.segs) {
    let prev = null;
    for (const p of seg.points) {
      if (p === null) { breaks++; prev = null; continue; }
      if (prev) pts.push(Math.hypot(p[0] - prev[0], p[1] - prev[1]));
      prev = p;
    }
  }
  const all = s.segs.flatMap((g) => g.points.filter(Boolean));
  const us = all.map((p) => p[0]);
  const vs = all.map((p) => p[1]);
  return {
    points: all.length,
    breaks,
    segs: s.segs.length,
    uSpan: us.length ? Number((Math.max(...us) - Math.min(...us)).toFixed(4)) : 0,
    vSpan: vs.length ? Number((Math.max(...vs) - Math.min(...vs)).toFixed(4)) : 0,
  };
});

await page.screenshot({ path: 'shots/verify/camera-orbit-left.png' });

const yawChanged = Math.abs(afterPush.camYaw - before.camYaw) > 0.05;
const modelStill = [before, afterDown, afterPush, afterUp].every((s) => Math.abs(s.modelRotY) < 1e-6);
const anchorFixed = afterDown.anchor && afterPush.anchor &&
  Math.abs(afterDown.anchor.x - afterPush.anchor.x) < 1e-6 &&
  Math.abs(afterDown.anchor.y - afterPush.anchor.y) < 1e-6;
const camMoved = Math.hypot(
  afterPush.camPos[0] - before.camPos[0],
  afterPush.camPos[2] - before.camPos[2]
) > 0.05;

console.log(JSON.stringify({
  start, before, afterDown, afterPush, afterUp, stroke,
  checks: { yawChanged, modelStill, anchorFixed, camMoved },
  errors,
}, null, 2));

await browser.close();
