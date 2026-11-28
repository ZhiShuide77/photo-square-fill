import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => logs.push(m.text()));
page.on('pageerror', (e) => logs.push('ERR ' + e.message));
await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => window.__app.setFocus('upper'));
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });
await page.evaluate(() => {
  const p = window.__app.painter;
  p.onPushStart = () => console.log('PUSH START');
  p.onPushEnd = () => console.log('PUSH END');
  const origDown = p.onDown.bind(p);
  p.onDown = (e) => { console.log('DOWN', e.clientX, e.clientY); origDown(e); };
  const origUp = p.onUp.bind(p);
  p.onUp = (e) => { console.log('UP'); origUp(e); };
});
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top }; });

const edge = await page.evaluate(({ rect }) => {
  const app = window.__app;
  for (let x = 40; x < 900; x += 2) {
    const hit = app.painter.pick({ clientX: rect.x + x, clientY: rect.y + 340 });
    if (hit && app.painter.facingAt(hit) < 0.32) return rect.x + x;
  }
}, { rect });
console.log('edge', edge);
await page.mouse.move(edge - 12, rect.y + 340);
await page.mouse.down();
let s = await page.evaluate(() => ({ stroke: !!window.__app.painter.stroke, push: window.__app.painter.push.active }));
console.log('after down', s);
await page.mouse.move(edge, rect.y + 340, { steps: 4 });
s = await page.evaluate(() => ({ stroke: !!window.__app.painter.stroke, push: window.__app.painter.push.active, pts: window.__app.painter.stroke?.segs[0].points.length }));
console.log('after reach edge', s);
await page.mouse.move(edge + 20, rect.y + 340);
s = await page.evaluate(() => ({ stroke: !!window.__app.painter.stroke, push: window.__app.painter.push.active, pts: window.__app.painter.stroke?.segs[0].points.length, yaw: JSON.parse(window.render_game_to_text()).push.yaw }));
console.log('after push 20', s);
await page.mouse.move(edge + 40, rect.y + 340);
s = await page.evaluate(() => ({ stroke: !!window.__app.painter.stroke, push: window.__app.painter.push.active, pts: window.__app.painter.stroke?.segs[0].points.length, yaw: JSON.parse(window.render_game_to_text()).push.yaw }));
console.log('after push 40', s);
console.log('logs', logs.join('\n'));
await browser.close();
