// 回退版验证：涂鸦时相机不动、笔尖跟随鼠标、划出身体断笔、落笔拉近/松手还原、空白拖拽转台
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });

const snap = () => page.evaluate(() => {
  const a = window.__app;
  return {
    yaw: +a.cam.yaw.toFixed(4),
    pitch: +a.cam.pitch.toFixed(4),
    distGoal: +a.cam.distGoal.toFixed(3),
    rotY: +a.group.rotation.y.toFixed(6),
    zoomed: !!JSON.parse(window.render_game_to_text()).push.zoomed,
    history: a.painter.history.length,
  };
});

// 用胸口投影点作为稳定落笔点（避开边缘/手指等复杂 UV 区域）
async function findBody() {
  return page.evaluate(() => window.__app.projectLocal(0, 1.15, 0.13));
}

await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i=0;i<90;i++) await new Promise(requestAnimationFrame); });

const body = await findBody();
const before = await snap();

// 落笔 → 横向拖 120px → 松手
await page.mouse.move(body.x, body.y);
await page.mouse.down();
const afterDown = await snap();
await page.mouse.move(body.x + 120, body.y, { steps: 30 });
const during = await snap();
await page.mouse.up();
await page.evaluate(async () => { for (let i=0;i<40;i++) await new Promise(requestAnimationFrame); });
const afterUp = await snap();

const stroke = await page.evaluate(() => {
  const s = window.__app.painter.history[0];
  if (!s) return null;
  let breaks = 0, pts = 0, minU=9, maxU=-9;
  for (const g of s.segs) for (const p of g.points) {
    if (p === null) { breaks++; continue; }
    pts++; minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0]);
  }
  return { points: pts, breaks, segs: s.segs.length, uSpan: +(maxU-minU).toFixed(4) };
});

// 划出身体断笔测试：从身体点往外拖到背景
const blankMove = await page.evaluate(({b}) => {
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.x + r.width - 12, y: b.y };
}, {b: body});
await page.mouse.move(body.x, body.y);
await page.mouse.down();
await page.mouse.move(blankMove.x, blankMove.y, { steps: 40 });
await page.mouse.up();
const strokeOut = await page.evaluate(() => {
  const s = window.__app.painter.history[window.__app.painter.history.length - 1];
  if (!s) return null;
  let breaks = 0, pts = 0;
  for (const g of s.segs) for (const p of g.points) { if (p===null) breaks++; else pts++; }
  return { points: pts, breaks };
});

// 空白拖拽转台方向
const blank = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  for (const [fx,fy] of [[0.9,0.1],[0.1,0.1],[0.9,0.9],[0.1,0.9]]) {
    const x=r.x+r.width*fx, y=r.y+r.height*fy;
    if (!window.__app.painter.pick({clientX:x,clientY:y})) return {x,y};
  }
  return {x:r.x+r.width*0.9, y:r.y+r.height*0.1};
});
const frontX = () => page.evaluate(() => window.__app.projectLocal(0, 1.1, 0.12).x);
const fx0 = await frontX();
await page.mouse.move(blank.x, blank.y);
await page.mouse.down();
await page.mouse.move(blank.x + 200, blank.y, { steps: 20 });
await page.mouse.up();
await page.evaluate(async () => { for (let i=0;i<60;i++) await new Promise(requestAnimationFrame); });
const fx1 = await frontX();

const checks = {
  // 涂鸦期间相机不旋转（yaw/pitch 不变、模型 rotY 恒 0）
  cameraStill: Math.abs(during.yaw - before.yaw) < 1e-3 && Math.abs(during.pitch - before.pitch) < 1e-3 && before.rotY === 0 && during.rotY === 0,
  // 笔迹跟随鼠标延伸（U 有跨度、有点）
  strokeFollows: stroke && stroke.points > 5 && stroke.uSpan > 0.01,
  // 落笔拉近、松手还原
  zoomWorks: afterDown.zoomed === true && afterDown.distGoal < before.distGoal && afterUp.zoomed === false && Math.abs(afterUp.distGoal - before.distGoal) < 0.01,
  // 划出身体有断笔
  outBreaks: strokeOut && strokeOut.breaks >= 1,
  // 空白拖拽往右 → 模型正面右移
  dragDirOK: (fx1 - fx0) > 3,
  noErrors: errors.length === 0,
};

console.log(JSON.stringify({ before, afterDown, during, afterUp, stroke, strokeOut, dragDelta:+(fx1-fx0).toFixed(1), checks, errors }, null, 2));
await browser.close();
