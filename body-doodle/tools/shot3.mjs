import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1100, height: 900 } });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(700);
for (const id of ['male', 'male-muscular']) {
  await p.evaluate((x) => window.__app.setBody(x), id);
  await p.waitForTimeout(900);
  const box = await p.locator('#stage').boundingBox();
  await p.screenshot({ path: `shots/chk-${id}.png`, clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
}
await b.close();
console.log('ok');
