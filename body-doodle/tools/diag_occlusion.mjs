// 诊断：涂鸦转相机时，锚点射线是否从躯干跳到遮挡的手臂
// 记录每一步的 camYaw、锚点命中世界坐标、与上一笔的世界距离
import { chromium } from 'playwright';
import path from 'path';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 100; i++) await new Promise(requestAnimationFrame); });

const rect = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});

// 在胸口偏右找落笔点（躯干，靠近右臂一侧，容易在转到侧面时被右臂遮挡）
const start = await page.evaluate(({ rect }) => {
  const app = window.__app;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h * 0.42;
  for (let dx = 20; dx <= 90; dx += 4) {
    for (let dy = -30; dy <= 30; dy += 4) {
      const h = app.painter.pick({ clientX: cx + dx, clientY: cy + dy });
      if (h) return { x: cx + dx, y: cy + dy, w: [h.point.x, h.point.y, h.point.z].map(v => +v.toFixed(3)) };
    }
  }
  return { x: cx + 40, y: cy };
}, { rect });

const sample = () => page.evaluate(() => {
  const a = window.__app;
  const p = a.painter;
  const last = p.stroke ? p.stroke.segs[p.stroke.segs.length - 1] : null;
  const pts = last ? last.points.filter(Boolean) : [];
  const lastUV = pts.length ? pts[pts.length - 1] : null;
  return {
    yaw: +a.cam.yaw.toFixed(3),
    w: p.lastWorld ? [p.lastWorld.x, p.lastWorld.y, p.lastWorld.z].map(v => +v.toFixed(3)) : null,
    uv: lastUV ? [+lastUV[0].toFixed(4), +lastUV[1].toFixed(4)] : null,
    jump: +p.lastNormalJump.toFixed(1),
    crossed: p.lastCrossed,
  };
});

await page.mouse.move(start.x, start.y);
await page.mouse.down();
const s0 = await sample();
const traj = [s0];

// 往左推 320px，每步 10px，记录轨迹
for (let i = 1; i <= 32; i++) {
  await page.mouse.move(start.x - i * 10, start.y, { steps: 1 });
  traj.push(await sample());
}
await page.mouse.up();

// 计算相邻世界位移
const steps = [];
for (let i = 1; i < traj.length; i++) {
  const a = traj[i - 1], b = traj[i];
  const d = (a.w && b.w) ? Math.hypot(b.w[0]-a.w[0], b.w[1]-a.w[1], b.w[2]-a.w[2]) : null;
  steps.push({ i, yaw: b.yaw, w: b.w, uv: b.uv, dW: d == null ? null : +d.toFixed(4), jump: b.jump, crossed: b.crossed });
}
console.log(JSON.stringify({ start, steps, errors }, null, 2));
await browser.close();
