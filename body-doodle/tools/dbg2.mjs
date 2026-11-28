import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(600);
await p.screenshot({ path: 'shots/dbg-a-base.png' });

await p.evaluate(() => {
  const key = window.__app.scene.children.find((o) => o.isDirectionalLight && o.castShadow);
  key.shadow.radius = 0;
  window.__app.renderer.shadowMap.type = 1; // PCF
  window.__app.renderer.shadowMap.needsUpdate = true;
  window.__app.parts.forEach((x) => (x.mesh.material.needsUpdate = true));
});
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/dbg-b-pcf.png' });

await p.evaluate(() => {
  const key = window.__app.scene.children.find((o) => o.isDirectionalLight && o.castShadow);
  key.castShadow = false;
});
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/dbg-c-noshadow.png' });
await b.close();
