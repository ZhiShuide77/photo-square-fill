import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1100, height: 860 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.evaluate(() => document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);
await p.screenshot({ path: 'shots/headless-front.png' });

// 转到背面，在背后按下
await p.evaluate(() => window.__app.setAngle('back'));
await p.waitForTimeout(1800);
await p.evaluate(() => { window.__basePos = window.__app.parts[0].mesh.geometry.attributes.position.array.slice(); });
const c = await p.evaluate(() => {
  const v = window.__app.parts[0].mesh.position.clone(); v.set(0, 1.25, -0.1); v.project(window.__app.camera);
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left+(v.x*0.5+0.5)*r.width, y: r.top+(-v.y*0.5+0.5)*r.height };
});
await p.evaluate(() => { const el=document.getElementById('size'); el.value='30'; el.dispatchEvent(new Event('input',{bubbles:true})); });
await p.mouse.move(c.x, c.y); await p.mouse.down(); await p.waitForTimeout(400);
const dent = await p.evaluate(() => {
  const a = window.__app.parts[0].mesh.geometry.attributes.position.array;
  const b = window.__basePos;
  let max = 0, at = [0,0,0];
  for (let i=0;i<a.length;i+=3) {
    const d = Math.hypot(a[i]-b[i], a[i+1]-b[i+1], a[i+2]-b[i+2]);
    if (d>max) { max=d; at=[a[i],a[i+1],a[i+2]]; }
  }
  return { max: +max.toFixed(5), at: at.map(v=>+v.toFixed(3)), yaw:+window.__app.cam.yaw.toFixed(2) };
});
await p.screenshot({ path: 'shots/headless-back-press.png' });
await p.mouse.up();
console.log(JSON.stringify({ dent, logs }));
await b.close();
