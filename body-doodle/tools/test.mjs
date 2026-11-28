import { chromium } from 'playwright';
import fs from 'node:fs';

const OUT = 'shots';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

await page.goto('http://127.0.0.1:4180/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__app?.ready === true, { timeout: 15000 });
await page.waitForTimeout(700);

await page.screenshot({ path: `${OUT}/01-initial.png` });

const info = await page.evaluate(() => ({
  parts: window.__app.parts.length,
  ids: window.__app.parts.map((p) => p.id),
  drawCalls: window.__app.renderer.info.render.calls,
  tris: window.__app.renderer.info.render.triangles,
}));

async function screenOf(x, y, z) {
  return page.evaluate(
    ([px, py, pz]) => {
      const v = window.__app.parts[0].mesh.position.clone();
      v.set(px, py, pz);
      v.project(window.__app.camera);
      const r = document.getElementById('gl').getBoundingClientRect();
      return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
    },
    [x, y, z]
  );
}

async function stroke(points) {
  const first = await screenOf(...points[0]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const p of points.slice(1)) {
    const s = await screenOf(...p);
    await page.mouse.move(s.x, s.y, { steps: 8 });
  }
  await page.mouse.up();
  await page.waitForTimeout(120);
}

// 胸口横线
await stroke([
  [-0.08, 1.28, 0.14],
  [-0.02, 1.24, 0.16],
  [0.04, 1.26, 0.16],
  [0.09, 1.22, 0.13],
]);
// 头部斜线
await stroke([
  [-0.05, 1.63, 0.08],
  [0, 1.6, 0.11],
  [0.05, 1.63, 0.08],
]);
// 大腿竖线
await stroke([
  [-0.09, 0.78, 0.06],
  [-0.1, 0.66, 0.06],
  [-0.1, 0.54, 0.055],
]);

await page.screenshot({ path: `${OUT}/02-painted.png` });

const afterPaint = await page.evaluate(() => ({
  history: window.__app.painter.history.map((s) => ({
    segs: s.segs.map((g) => ({ id: g.partId, n: g.points.length })),
    w: Number(s.width.toFixed(4)),
    color: s.color,
  })),
}));

// 右键拖动旋转
const c = await screenOf(0, 0.95, 0.1);
await page.mouse.move(c.x, c.y);
await page.mouse.down({ button: 'right' });
await page.mouse.move(c.x + 210, c.y - 10, { steps: 20 });
await page.mouse.up({ button: 'right' });
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/03-rotated.png` });

// 背面视角看背面是否被误画
await page.evaluate(() => window.__app.setAngle('back'));
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/04-back.png` });

// 撤销两次
await page.evaluate(() => {
  window.__app.painter.undo();
  window.__app.painter.undo();
});
await page.waitForTimeout(200);
await page.evaluate(() => window.__app.setAngle('front'));
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/05-undo.png` });

const afterUndo = await page.evaluate(() => window.__app.painter.history.length);

// 重做
await page.evaluate(() => {
  window.__app.painter.redo();
  window.__app.painter.redo();
});
await page.waitForTimeout(200);
const afterRedo = await page.evaluate(() => window.__app.painter.history.length);

console.log(JSON.stringify({ info, afterPaint, afterUndo, afterRedo, logs }, null, 2));
await browser.close();
