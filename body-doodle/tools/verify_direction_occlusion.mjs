// 验证两项修复：
//  1) 左右方向：往左推 → 锚点命中点在皮肤上向左走（世界 x 减小），往右推反之
//  2) 遮挡不跳：转相机时相邻两笔世界位移始终小于阈值（不再从躯干瞬移到手臂）
import { chromium } from 'playwright';
import path from 'path';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 100; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });

const snap = () => page.evaluate(() => {
  const a = window.__app, p = a.painter;
  return {
    yaw: +a.cam.yaw.toFixed(3),
    w: p.lastWorld ? [p.lastWorld.x, p.lastWorld.y, p.lastWorld.z].map(v => +v.toFixed(4)) : null,
  };
});

async function run(dir) {
  await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
  await page.evaluate(async () => { for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame); });
  // 胸口落笔
  const start = await page.evaluate(({ rect }) => {
    const app = window.__app;
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h * 0.42;
    for (let dy = -20; dy <= 20; dy += 4) for (let dx = -20; dx <= 20; dx += 4) {
      const h = app.painter.pick({ clientX: cx + dx, clientY: cy + dy });
      if (h) return { x: cx + dx, y: cy + dy };
    }
    return { x: cx, y: cy };
  }, { rect });

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const first = await snap();
  const traj = [first];
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(start.x + dir * i * 8, start.y, { steps: 1 });
    traj.push(await snap());
  }
  await page.mouse.up();
  // 统计相邻世界位移
  let maxDW = 0, jumps = 0;
  for (let i = 1; i < traj.length; i++) {
    const a = traj[i-1].w, b = traj[i].w;
    if (!a || !b) continue;
    const d = Math.hypot(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
    if (d > maxDW) maxDW = d;
    if (d > 0.05) jumps++;
  }
  const stroke = await page.evaluate(() => {
    const s = window.__app.painter.history[0];
    if (!s) return null;
    const all = s.segs.flatMap(g => g.points.filter(Boolean));
    let breaks = 0; for (const g of s.segs) for (const p of g.points) if (p === null) breaks++;
    return { points: all.length, breaks };
  });
  return {
    dir, start, first, last: traj[traj.length-1],
    yawDelta: +(traj[traj.length-1].yaw - first.yaw).toFixed(3),
    worldXDelta: +(traj[traj.length-1].w[0] - first.w[0]).toFixed(4),
    maxDW: +maxDW.toFixed(4), jumps, stroke,
  };
}

const left = await run(-1);
const right = await run(1);
console.log(JSON.stringify({
  left, right,
  checks: {
    // 往左推（dir=-1）：世界 x 应减小；往右推应增大
    directionOK: left.worldXDelta < -0.005 && right.worldXDelta > 0.005,
    // 遮挡不跳：相邻世界位移无 > 0.05 的瞬移
    noJump: left.jumps === 0 && right.jumps === 0,
  },
  errors,
}, null, 2));
await browser.close();
