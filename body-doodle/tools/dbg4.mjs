import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(600);
const d = await p.evaluate(() => {
  const { camera, renderer, controls } = window.__app;
  const st = document.getElementById('stage');
  const cv = document.getElementById('gl');
  return {
    fov: camera.fov, aspect: +camera.aspect.toFixed(3), dist: +camera.position.distanceTo(controls.target).toFixed(2),
    stage: [st.clientWidth, st.clientHeight],
    canvasCss: [cv.clientWidth, cv.clientHeight],
    drawing: [renderer.domElement.width, renderer.domElement.height],
    pos: camera.position.toArray().map(v => +v.toFixed(2)),
  };
});
console.log(JSON.stringify(d, null, 2));
await b.close();
