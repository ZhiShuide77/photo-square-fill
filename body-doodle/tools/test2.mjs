import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto('http://127.0.0.1:4180/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__app?.ready, { timeout: 15000 });
await page.waitForTimeout(600);

async function screenOf(x, y, z) {
  return page.evaluate(([px, py, pz]) => {
    const v = window.__app.parts[0].mesh.position.clone();
    v.set(px, py, pz); v.project(window.__app.camera);
    const r = document.getElementById('gl').getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }, [x, y, z]);
}
async function stroke(points) {
  const f = await screenOf(...points[0]);
  await page.mouse.move(f.x, f.y); await page.mouse.down();
  for (const p of points.slice(1)) { const s = await screenOf(...p); await page.mouse.move(s.x, s.y, { steps: 12 }); }
  await page.mouse.up(); await page.waitForTimeout(150);
}

// 近距离：胸口中线横穿
await page.evaluate(() => window.__app.setFocus('upper'));
await page.waitForTimeout(1200);
await stroke([[-0.11, 1.23, 0.12], [-0.03, 1.21, 0.15], [0.04, 1.22, 0.15], [0.11, 1.2, 0.12]]);
await page.screenshot({ path: 'shots/10-closeup.png' });

// 橡皮：横向擦掉一段
await page.evaluate(() => {
  document.querySelector('[data-tool="eraser"]').click();
});
for (const v of [22, 30]) {
  await page.evaluate((px) => {
    const el = document.getElementById('size'); el.value = String(px);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
}
await stroke([[-0.06, 1.215, 0.145], [0.0, 1.215, 0.155], [0.06, 1.215, 0.145]]);
await page.screenshot({ path: 'shots/11-erased.png' });

// 斜向跨胸口 + 肩
await page.evaluate(() => {
  document.querySelector('[data-tool="pen"]').click();
  const el = document.getElementById('size'); el.value = '10';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await stroke([[-0.13, 1.35, 0.08], [-0.05, 1.3, 0.14], [0.03, 1.3, 0.14], [0.12, 1.36, 0.07]]);
await page.screenshot({ path: 'shots/12-sweep.png' });

const info = await page.evaluate(() => ({
  strokes: window.__app.painter.history.length,
  undo: (window.__app.painter.undo(), window.__app.painter.history.length),
}));
console.log(JSON.stringify({ info, logs }, null, 2));
await browser.close();
