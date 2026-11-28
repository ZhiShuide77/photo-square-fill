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
await p.evaluate(() => { const el = document.getElementById('size'); el.value = '18'; el.dispatchEvent(new Event('input', {bubbles:true})); });
const shot = async (name) => p.screenshot({ path: `shots/${name}.png`, clip: { x: c.x-45, y: c.y-45, width: 90, height: 90 } });

await p.evaluate(() => document.querySelector('.sw[data-color="#D4537E"]').click());
await p.mouse.move(c.x, c.y); await p.waitForTimeout(300); await shot('m-pink');
await p.evaluate(() => document.querySelector('.sw[data-color="#378ADD"]').click());
await p.mouse.move(c.x, c.y+1); await p.waitForTimeout(300); await shot('m-blue');
await p.evaluate(() => { document.querySelector('.sw[data-color="#1D9E75"]').click(); document.querySelector('[data-cursor="cross"]').click(); });
await p.mouse.move(c.x, c.y-1); await p.waitForTimeout(300); await shot('m-green-cross');
await b.close(); console.log('ok');
