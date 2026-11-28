import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 60000 });
fs.mkdirSync('shots/verify', { recursive: true });

async function shot(name, angle, focus) {
  await page.evaluate(([a, f]) => { window.__app.setAngle(a); window.__app.setFocus(f); }, [angle, focus]);
  await page.evaluate(async () => { for (let i=0;i<90;i++) await new Promise(requestAnimationFrame); });
  await page.screenshot({ path: `shots/verify/${name}.png` });
}
await shot('real-v2-front', 'front', 'upper');
await shot('real-v2-side', 'right', 'upper');
await shot('real-v2-back', 'back', 'upper');

const sss = await page.evaluate(() => {
  const a = window.__app;
  const m = a.parts[0].mesh.material;
  return {
    emissive: m.emissive.getHexString(),
    emissiveIntensity: m.emissiveIntensity,
    clearcoat: m.clearcoat,
    hasSSS: !!m.userData.sss,
    programErr: !!m.program?.diagnostics,
  };
});
console.log(JSON.stringify({ sss, errors }, null, 2));
await browser.close();
