import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 520, height: 760 } });
for (const id of ['mannequin', 'woman', 'man']) {
  await p.goto(`http://127.0.0.1:4180/tools/viewer.html?b=${id}&t=` + Date.now(), { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__viewerReady, { timeout: 20000 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: `shots/v-${id}.png` });
}
await b.close();
console.log('ok');
