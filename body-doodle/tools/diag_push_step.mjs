import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => window.__app.setFocus('upper'));
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top }; });

const edge = await page.evaluate(({ rect }) => {
  const app = window.__app;
  const xs = [];
  for (let x = 40; x < 900; x += 2) {
    const hit = app.painter.pick({ clientX: rect.x + x, clientY: rect.y + 480 });
    if (hit && app.painter.facingAt(hit) < 0.32) xs.push(x);
  }
  return rect.x + xs[xs.length - 1];
}, { rect });

await page.mouse.move(edge - 12, rect.y + 480);
await page.mouse.down();
await page.mouse.move(edge, rect.y + 480, { steps: 4 });
const trace = [];
for (let i = 1; i <= 16; i++) {
  await page.mouse.move(edge + i * 10, rect.y + 480);
  const row = await page.evaluate(({ rect, edge }) => {
    const app = window.__app;
    const p = JSON.parse(window.render_game_to_text()).push;
    const hit = app.painter.pick({ clientX: edge, clientY: rect.y + 480 });
    const pts = app.painter.stroke ? app.painter.stroke.segs[0].points.length : -1;
    return {
      yaw: p.yaw, facing: p.facing, active: p.active, pts,
      uv: hit ? [Number(hit.uv.x.toFixed(4)), Number(hit.uv.y.toFixed(4))] : null,
      local: hit ? [Number(hit.point.x.toFixed(3)), Number(hit.point.y.toFixed(3)), Number(hit.point.z.toFixed(3))] : null,
    };
  }, { rect, edge });
  trace.push({ i, ...row });
}
await page.mouse.up();
console.log('edge', edge, 'trace:');
console.log(trace.map((r) => `${String(r.i).padStart(2)} yaw=${r.yaw.toFixed(3)} face=${r.facing.toFixed(2)} pts=${r.pts} uv=${r.uv} loc=${r.local}`).join('\n'));
await browser.close();
