import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 900, height: 800 }, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 40; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(250); }
await p.waitForTimeout(700);
await p.evaluate(() => window.__app.setFocus('upper'));
await p.waitForTimeout(1400);
const c = await p.evaluate(() => {
  const v = window.__app.parts[0].mesh.position.clone(); v.set(0, 1.24, 0.12); v.project(window.__app.camera);
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left + (v.x*0.5+0.5)*r.width, y: r.top + (-v.y*0.5+0.5)*r.height };
});
await p.evaluate(() => { const el = document.getElementById('size'); el.value = '8'; el.dispatchEvent(new Event('input', {bubbles:true})); });
// 分别截「点」和「十字」两种样式
await p.evaluate(() => document.querySelector('[data-cursor="dot"]').click());
await p.mouse.move(c.x, c.y); await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/c-dot.png', clip: { x: c.x-40, y: c.y-40, width: 80, height: 80 } });
await p.evaluate(() => document.querySelector('[data-cursor="cross"]').click());
await p.mouse.move(c.x+2, c.y); await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/c-cross.png', clip: { x: c.x-38, y: c.y-40, width: 80, height: 80 } });
await b.close(); console.log('ok');
