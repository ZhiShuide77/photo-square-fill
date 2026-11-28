// 验证 Blender Studio 写实基底替换：模型/贴图/涂鸦/切换/无错误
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

const setup = await page.evaluate(() => {
  const a = window.__app;
  const g = a.parts[0].mesh.geometry;
  const tex = a.painter.baseTex?.image || a.painter.baseImage;
  return {
    body: JSON.parse(window.render_game_to_text()).body,
    verts: g.attributes.position.count,
    tris: g.index.count / 3,
    hasUV: !!g.attributes.uv,
    bbox: { min: g.boundingBox.min.toArray().map(v=>+v.toFixed(3)), max: g.boundingBox.max.toArray().map(v=>+v.toFixed(3)) },
    texW: tex?.naturalWidth || tex?.width || 0,
  };
});

async function shot(name, angle, focus) {
  await page.evaluate(([a, f]) => { window.__app.setAngle(a); window.__app.setFocus(f); }, [angle, focus]);
  await page.evaluate(async () => { for (let i=0;i<90;i++) await new Promise(requestAnimationFrame); });
  await page.screenshot({ path: `shots/verify/${name}.png` });
}
await shot('blender-f-front', 'front', 'upper');
await shot('blender-f-side', 'right', 'upper');

// 胸口落笔测试
await page.evaluate(() => { window.__app.setAngle('front'); window.__app.setFocus('upper'); });
await page.evaluate(async () => { for (let i=0;i<90;i++) await new Promise(requestAnimationFrame); });
const pt = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  for (let dy=-80; dy<=80; dy+=5) for (let dx=-80; dx<=80; dx+=5) {
    if (window.__app.painter.pick({ clientX: cx+dx, clientY: cy+dy })) return { x: cx+dx, y: cy+dy };
  }
  return null;
});
const before = await page.evaluate(() => window.__app.painter.history.length);
if (pt) {
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.down();
  await page.mouse.move(pt.x + 55, pt.y, { steps: 16 });
  await page.mouse.up();
}
const stroke = await page.evaluate((b) => {
  const s = window.__app.painter.history[b];
  return s ? { width: +s.width.toFixed(8), pts: s.segs.reduce((n,g)=>n+g.points.filter(Boolean).length,0) } : null;
}, before);
await page.screenshot({ path: 'shots/verify/blender-f-stroke.png' });

// 切男模再切回
const swapped = await page.evaluate(async () => {
  const a = window.__app;
  const btn = document.querySelector('#bodies [data-body="blender-m"]');
  btn.click();
  await new Promise((r) => setTimeout(r, 2200));
  const male = JSON.parse(window.render_game_to_text()).body;
  document.querySelector('#bodies [data-body="blender-f"]').click();
  await new Promise((r) => setTimeout(r, 2200));
  return { male, back: JSON.parse(window.render_game_to_text()).body };
});

const checks = {
  usesBlenderBase: setup.body === 'blender-f',
  geometryOK: setup.verts === 20111 && setup.tris === 31814 && setup.hasUV,
  textureOK: setup.texW >= 1024,
  bboxOK: setup.bbox.min[1] < 0.01 && setup.bbox.max[1] > 1.55,
  paintOK: !!stroke && stroke.pts >= 4,
  swapOK: swapped.male === 'blender-m' && swapped.back === 'blender-f',
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ setup, stroke, swapped, checks, errors }, null, 2));
await browser.close();
