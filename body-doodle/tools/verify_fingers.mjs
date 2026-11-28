import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots/verify');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

async function settle() {
  await page.evaluate(async () => {
    for (let i = 0; i < 120; i++) await new Promise(requestAnimationFrame);
  });
}

async function loadFresh() {
  await page.goto(`http://127.0.0.1:4180/index.html?t=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 20000 });
  await page.click('[data-focus="upper"]');
  await settle();
}

async function stroke(points) {
  const rect = await page.evaluate(() => {
    const r = window.__app.painter.dom.getBoundingClientRect();
    return { x: r.left, y: r.top };
  });
  await page.mouse.move(rect.x + points[0][0], rect.y + points[0][1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) {
    await page.mouse.move(rect.x + x, rect.y + y, { steps: 14 });
  }
  await page.mouse.up();
  await page.waitForTimeout(180);
}

async function snap(name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const data = await page.evaluate(() => ({
    state: JSON.parse(window.render_game_to_text()),
    dent: window.__app.getDentStats(),
    strokes: window.__app.painter.history.map((s) => ({
      width: Number(s.width.toFixed(5)),
      segs: s.segs.map((g) => {
        const pts = g.points.filter(Boolean);
        const widths = pts.map((p) => p[2]);
        return {
          id: g.partId,
          points: g.points.length,
          breaks: g.points.filter((p) => p === null).length,
          minUVW: widths.length ? Number(Math.min(...widths).toFixed(6)) : null,
          maxUVW: widths.length ? Number(Math.max(...widths).toFixed(6)) : null,
        };
      }),
    })),
  }));
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(data, null, 2));
  return data;
}

const results = {};

await loadFresh();
results.before = await snap('01-before');

await stroke([[930, 470], [940, 480], [950, 490], [960, 500]]);
results.alongFinger = await snap('02-along-finger');

await stroke([[890, 450], [910, 460], [930, 470], [950, 490]]);
results.crossFingers = await snap('03-cross-fingers');

await stroke([[920, 430], [925, 450], [930, 470], [935, 490]]);
results.verticalFinger = await snap('04-vertical-finger');

await loadFresh();
await stroke([[500, 120], [500, 150], [500, 180], [500, 220]]);
results.neck = await snap('05-neck');

console.log(JSON.stringify({ logs, results }, null, 2));
await browser.close();
