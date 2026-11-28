import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 760, height: 820 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 40; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(250); }
await p.waitForTimeout(700);

async function setShape(o) {
  await p.evaluate((cfg) => {
    const map = { height: 'shapeHeight', build: 'shapeBuild', muscle: 'shapeMuscle', shoulder: 'shapeShoulder' };
    for (const [k, v] of Object.entries(cfg)) {
      const el = document.getElementById(map[k]);
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, o);
  await p.waitForTimeout(500);
}
const box = await p.locator('#stage').boundingBox();
const clip = { x: box.x, y: box.y, width: box.width, height: box.height };

await setShape({ height: 100, build: 0, muscle: 0, shoulder: 0 });
await p.screenshot({ path: 'shots/s-00-base.png', clip });

await setShape({ build: 100, muscle: 60, shoulder: 40 });
await p.screenshot({ path: 'shots/s-01-heavy.png', clip });

await setShape({ build: -80, muscle: 0, shoulder: -50 });
await p.screenshot({ path: 'shots/s-02-slim.png', clip });

await setShape({ build: 20, muscle: 100, shoulder: 100, height: 108 });
await p.screenshot({ path: 'shots/s-03-strong.png', clip });

console.log(JSON.stringify({ logs, fps: await p.evaluate(() => window.__app.renderer.info.render.triangles) }));
await b.close();
