import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') logs.push('[console] ' + m.text()); });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(900);

const ids = ['female', 'female-curvy', 'female-athletic', 'male', 'male-muscular', 'male-strong', 'lean'];
for (const id of ids) {
  await p.evaluate((x) => x === 'female' ? null : window.__app.setBody(x), id);
  await p.waitForTimeout(id === 'female' ? 200 : 900);
  const box = await p.locator('#stage').boundingBox();
  await p.screenshot({ path: `shots/body-${id}.png`, clip: { x: box.x + 200, y: box.y, width: box.width - 200, height: box.height } });
}
// 拼接对比图
const fs = await import('node:fs');
console.log(JSON.stringify({ logs, files: fs.readdirSync('shots').filter(f => f.startsWith('body-')) }));
await b.close();
