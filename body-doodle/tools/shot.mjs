import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
p.on('console', (m) => { if (m.type() === 'error') console.log('[err]', m.text()); });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 40; i++) {
  if (await p.evaluate(() => !!window.__app?.ready)) break;
  await p.waitForTimeout(250);
}
await p.waitForTimeout(900);
await p.screenshot({ path: 'shots/30-final.png' });
const info = await p.evaluate(() => ({
  ready: !!window.__app?.ready,
  tris: window.__app?.parts?.[0]?.mesh?.geometry?.index?.count / 3,
}));
console.log(JSON.stringify(info));
await b.close();
