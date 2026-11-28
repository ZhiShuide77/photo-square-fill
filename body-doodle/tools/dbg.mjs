import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(500);
const d = await p.evaluate(() => {
  const key = window.__app.scene.children.find((o) => o.isDirectionalLight && o.castShadow);
  return {
    pos: key.position.toArray().map((v) => +v.toFixed(2)),
    mapSize: [key.shadow.mapSize.width, key.shadow.mapSize.height],
    map: key.shadow.map ? [key.shadow.map.width, key.shadow.map.height] : null,
    cam: { l: key.shadow.camera.left, r: key.shadow.camera.right, t: key.shadow.camera.top, b: key.shadow.camera.bottom, near: key.shadow.camera.near, far: key.shadow.camera.far },
    bias: key.shadow.bias, normalBias: key.shadow.normalBias,
    shadowType: window.__app.renderer.shadowMap.type,
    intensity: key.intensity,
  };
});
console.log(JSON.stringify(d, null, 2));
await b.close();
