import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1100, height: 860 }, deviceScaleFactor: 2 });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.evaluate(() => document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);
await p.evaluate(() => {
  const c = window.__app.cam;
  c.targetGoal.set(0, 1.44, 0); c.distGoal = 1.15; c.pitchGoal = 0.38;
});
await p.waitForTimeout(1600);
const box = await p.locator('#gl').boundingBox();
await p.screenshot({ path: 'shots/neck-cap.png', clip: { x: box.x+box.width*0.25, y: box.y, width: box.width*0.5, height: box.height*0.45 } });
console.log(JSON.stringify({ logs }));
await b.close();
