import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 900, height: 800 }, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 40; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(250); }
await p.waitForTimeout(700);
await p.evaluate(() => window.__app.setFocus('upper'));
await p.waitForTimeout(1400);

async function screenOf(x, y, z) {
  return p.evaluate(([px, py, pz]) => {
    const v = window.__app.parts[0].mesh.position.clone();
    v.set(px, py, pz); v.project(window.__app.camera);
    const r = document.getElementById('gl').getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }, [x, y, z]);
}
// 先刷一块颜色
await p.evaluate(() => { const el = document.getElementById('size'); el.value = '28'; el.dispatchEvent(new Event('input', {bubbles:true})); });
const c = await screenOf(0, 1.24, 0.12);
await p.mouse.move(c.x - 40, c.y); await p.mouse.down();
await p.mouse.move(c.x + 40, c.y, { steps: 12 }); await p.mouse.up();
await p.waitForTimeout(300);

for (const sz of [1, 4, 8]) {
  await p.evaluate((v) => { const el = document.getElementById('size'); el.value = String(v); el.dispatchEvent(new Event('input', {bubbles:true})); }, sz);
  await p.mouse.move(c.x, c.y - 6);
  await p.waitForTimeout(350);
  await p.screenshot({ path: `shots/cursor-${sz}.png`, clip: { x: c.x - 45, y: c.y - 45, width: 90, height: 90 } });
}
await b.close();
console.log('ok');
