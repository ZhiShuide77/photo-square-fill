import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
const t0 = Date.now();
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 60; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(200); }
const loadMs = Date.now() - t0;
await p.waitForTimeout(1200);
const perf = await p.evaluate(async () => {
  const t = []; let last = performance.now();
  await new Promise((res) => { let n = 0; const step = () => { const now = performance.now(); t.push(now-last); last=now; n++; if (n<80) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); });
  t.sort((a,b)=>a-b);
  return { median: +t[40].toFixed(1), p95: +t[76].toFixed(1) };
});
await p.evaluate(() => document.querySelector('[data-body="nude-m"]').click());
await p.waitForTimeout(4500);
await p.screenshot({ path: 'shots/a-man.png' });
const tris = await p.evaluate(() => window.__app.parts[0].mesh.geometry.index.count/3);
console.log(JSON.stringify({ loadMs, perf, tris, logs }));
await b.close();
