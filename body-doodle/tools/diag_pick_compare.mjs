// 模拟真实作画步长（每步 ~8px = 0.03rad）转相机一圈：
// 对比旧 pick()（最近命中）与 pickContinuous()（沿上一笔皮肤）的世界位移跳变
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 80; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });

const out = await page.evaluate(async ({ rect }) => {
  const a = window.__app, p = a.painter;
  const frame = async () => { for (let i=0;i<1;i++) await new Promise(requestAnimationFrame); };
  const cx = rect.x + rect.w/2, cy = rect.y + rect.h*0.42;
  const anchor = { clientX: cx, clientY: cy };
  const base = a.cam.yaw;
  const step = (Math.PI*2)/220; // 一圈220步，接近真实步长

  // 两条独立的 lastWorld 轨迹：旧（最近命中）vs 新（连续拾取）
  const h0 = p.pick(anchor);
  p.lastWorld = h0.point.clone();
  let oldW = h0.point.clone();
  let newW = h0.point.clone();
  const oldJumps=[], newJumps=[];
  let oldBreaks=0, newBreaks=0;
  for (let k = 1; k <= 220; k++) {
    a.cam.yaw = base + k * step;
    a.cam.yawGoal = a.cam.yaw;
    await frame();
    // 旧逻辑：最近命中，无条件推进
    const near = p.pick(anchor);
    if (near) {
      const d = near.point.distanceTo(oldW);
      if (d > 0.05) oldJumps.push({deg:Math.round(k*360/220), d:+d.toFixed(3)});
      oldW.copy(near.point);
    } else oldBreaks++;
    // 新逻辑：连续拾取
    p.lastWorld.copy(newW);
    const cont = p.pickContinuous(anchor, 0.05);
    if (cont) {
      const d = cont.point.distanceTo(newW);
      if (d > 0.05) newJumps.push({deg:Math.round(k*360/220), d:+d.toFixed(3)});
      newW.copy(cont.point);
    } else newBreaks++;
  }
  a.cam.yaw = base; a.cam.yawGoal = base; await frame();
  return { oldJumps, newJumps, oldBreaks, newBreaks };
}, { rect });

console.log(JSON.stringify({
  oldJumps: out.oldJumps.slice(0,10), oldJumpCount: out.oldJumps.length,
  newJumps: out.newJumps.slice(0,10), newJumpCount: out.newJumps.length,
  oldBreaks: out.oldBreaks, newBreaks: out.newBreaks,
}, null, 2));
await browser.close();
