import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1100, height: 860 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.waitForTimeout(800);
for (const id of ['nude-f','nude-m']) {
  await p.evaluate((x) => document.querySelector(`[data-body="${x}"]`).click(), id);
  await p.waitForTimeout(1800);
  await p.screenshot({ path: `shots/n-${id}.png` });
}
const st = await p.evaluate(() => ({ tris: window.__app.parts[0].mesh.geometry.index.count/3, shape: window.__app.state }));
console.log(JSON.stringify({ st, logs }));
await b.close();
