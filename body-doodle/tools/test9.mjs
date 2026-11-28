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
for (const sz of [14, 30]) {
  await p.evaluate((v) => { const el = document.getElementById('size'); el.value = String(v); el.dispatchEvent(new Event('input', {bubbles:true})); }, sz);
  await p.mouse.move(c.x, c.y);
  await p.waitForTimeout(350);
  await p.screenshot({ path: `shots/ring-${sz}.png`, clip: { x: c.x - 50, y: c.y - 50, width: 100, height: 100 } });
}
await b.close(); console.log('ok');
