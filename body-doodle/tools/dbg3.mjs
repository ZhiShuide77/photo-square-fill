import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(500);

const res = await p.evaluate(() => {
  const key = window.__app.scene.children.find((o) => o.isDirectionalLight && o.castShadow);
  const cam = key.shadow.camera;
  const before = [cam.left, cam.right, cam.top, cam.bottom, cam.near, cam.far];
  cam.left = -0.85; cam.right = 0.85; cam.top = 1.9; cam.bottom = -0.1;
  cam.updateProjectionMatrix();
  key.shadow.needsUpdate = true;
  const proj = Array.from(cam.projectionMatrix.elements).map((v) => +v.toFixed(3));
  return { before, after: [cam.left, cam.right, cam.top, cam.bottom], proj };
});
console.log(JSON.stringify(res));
await p.waitForTimeout(400);
await p.screenshot({ path: 'shots/dbg-d-tight.png' });
await b.close();
