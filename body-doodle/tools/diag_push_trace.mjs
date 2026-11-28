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
    const hit = app.painter.pick({ clientX: rect.x + x, clientY: rect.y + 340 });
    if (hit && app.painter.facingAt(hit) < 0.32) xs.push(x);
  }
  return rect.x + xs[xs.length - 1];
}, { rect });

await page.mouse.move(edge - 30, rect.y + 340);
await page.mouse.down();
for (let x = edge - 28; x <= edge + 2; x += 2) await page.mouse.move(x, rect.y + 340);
const trace = [];
for (let i = 1; i <= 10; i++) {
  await page.mouse.move(edge + 2 + i * 12, rect.y + 340);
  const row = await page.evaluate(({ rect }) => {
    const app = window.__app;
    const p = app.painter;
    const st = p.stroke;
    const pts = st ? st.segs[0].points : [];
    const hit = p.pick({ clientX: app.__dummy || 0, clientY: rect.y + 340 });
    return {
      yaw: JSON.parse(window.render_game_to_text()).push.yaw,
      travel: JSON.parse(window.render_game_to_text()).push.travel,
      pts: pts.length,
      lastPt: pts.length ? pts[pts.length - 1] : null,
      crossed: p.lastCrossed,
      normalJump: p.lastNormalJump,
    };
  }, { rect });
  trace.push({ i, ...row });
}
await page.mouse.up();
console.log('edge', edge);
console.log(trace.map((r) => `${String(r.i).padStart(2)} yaw=${r.yaw.toFixed(3)} travel=${r.travel} pts=${r.pts} last=${JSON.stringify(r.lastPt)} crossed=${r.crossed} nj=${r.normalJump}`).join('\n'));
await browser.close();
