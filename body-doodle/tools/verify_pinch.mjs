// 验证「捏捏乐」：局部拉伸、松手回弹、不影响笔迹/相机
import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 60000 });
fs.mkdirSync('shots/verify', { recursive: true });

const snap = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const frames = (n) => page.evaluate(async (k) => { for (let i=0;i<k;i++) await new Promise(requestAnimationFrame); }, n);

await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await frames(90);

// 选中捏工具
await page.click('#tools [data-tool="pinch"]');
await frames(10);
const toolOn = await snap();

// 找胸口可捏点
const pt = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  for (let dy=-60; dy<=60; dy+=5) for (let dx=-60; dx<=60; dx+=5) {
    if (window.__app.painter.pick({ clientX: cx+dx, clientY: cy+dy })) return { x: cx+dx, y: cy+dy };
  }
  return null;
});

// 顶点位移采样：比较捏前后同一区域顶点到锚点的最大位移
const anchorBefore = await page.evaluate(() => {
  const g = window.__app.parts[0].mesh.geometry;
  return Float32Array.from(g.attributes.position.array);
});

await page.mouse.move(pt.x, pt.y);
await page.mouse.down();
await frames(5);
const held = await snap();
await page.mouse.move(pt.x + 75, pt.y + 18, { steps: 14 });
await frames(10);
const stretched = await snap();

const displacement = await page.evaluate((before) => {
  const g = window.__app.parts[0].mesh.geometry;
  const after = g.attributes.position.array;
  let max = 0, count = 0;
  for (let i=0;i<after.length;i+=3) {
    const d = Math.hypot(after[i]-before[i], after[i+1]-before[i+1], after[i+2]-before[i+2]);
    if (d > 1e-5) count++;
    if (d > max) max = d;
  }
  return { max: +max.toFixed(5), count };
}, Array.from(anchorBefore));

await page.screenshot({ path: 'shots/verify/pinch-stretched.png' });
await page.mouse.up();
await frames(120); // 等回弹动画走完
const restored = await snap();

const displacementAfter = await page.evaluate((before) => {
  const g = window.__app.parts[0].mesh.geometry;
  const after = g.attributes.position.array;
  let max = 0;
  for (let i=0;i<after.length;i+=3) {
    const d = Math.hypot(after[i]-before[i], after[i+1]-before[i+1], after[i+2]-before[i+2]);
    if (d > max) max = d;
  }
  return +max.toFixed(5);
}, Array.from(anchorBefore));

// 捏工具下不应该产生笔迹/拉近/转相机
const noSideEffects = stretched.stroke.history === 0 && !stretched.push.zoomed &&
  Math.abs(stretched.view.yaw - toolOn.view.yaw) < 1e-6;

// 短距离：松手应几乎瞬间归位
await page.mouse.move(pt.x, pt.y);
await page.mouse.down();
await page.mouse.move(pt.x + 3, pt.y, { steps: 2 });
await frames(3);
const tiny = await snap();
await page.mouse.up();
await frames(25);
const tinyRestored = await snap();

const checks = {
  toolSelected: toolOn.tool === 'pinch',
  holdStarts: held.pinch.state === 'hold' && held.pinch.amount < 1e-4,
  stretchGrows: stretched.pinch.state === 'hold' && stretched.pinch.amount > 0.01 && stretched.pinch.goal > 0.01,
  geometryMoved: displacement.max > 0.005 && displacement.count > 20,
  releaseSettles: restored.pinch.state === 'idle' && restored.pinch.amount === 0,
  geometryRestored: displacementAfter < 1e-4,
  noSideEffects,
  tinySnapBack: tinyRestored.pinch.state === 'idle' && tinyRestored.pinch.amount === 0,
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ toolOn, held: held.pinch, stretched: stretched.pinch, displacement, restored: restored.pinch,
  displacementAfter, tiny: tiny.pinch, tinyRestored: tinyRestored.pinch, checks, errors }, null, 2));
await browser.close();
