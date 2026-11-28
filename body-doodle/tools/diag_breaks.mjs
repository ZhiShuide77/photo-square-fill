import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots/verify');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto('file://' + path.join(ROOT, 'body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });

// 关闭滚动，纯测跨边缘断笔
await page.evaluate(() => {
  window.__app.painter.onPushRotate = null;
  const a = window.__app;
  a.setFocus('full');
  a.setAngle('front');
});
await page.evaluate(async () => { for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame); });

const rect = await page.evaluate(() => {
  const r = document.getElementById('gl').getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});

// 扫描每个高度的身体命中范围
const scan = await page.evaluate(({ rect }) => {
  const out = [];
  for (let y = 60; y < rect.h - 40; y += 45) {
    const xs = [];
    for (let x = 40; x < rect.w - 40; x += 3) {
      const hit = window.__app.painter.pick({ clientX: rect.x + x, clientY: rect.y + y });
      if (hit) xs.push(x);
    }
    if (xs.length) out.push({ y, x0: xs[0], x1: xs[xs.length - 1], n: xs.length });
  }
  return out;
}, { rect });

// 装 hook，记录每次 pushHit 的详情
await page.evaluate(() => {
  const p = window.__app.painter;
  const orig = p.pushHit.bind(p);
  p.__trace = [];
  p.pushHit = (hit, pushing) => {
    const r = orig(hit, pushing);
    p.__trace.push({
      part: hit.object.userData.part?.id ?? '?',
      face: hit.faceIndex ?? -1,
      uv: [Number(hit.uv.x.toFixed(4)), Number(hit.uv.y.toFixed(4))],
      crossed: !!p.lastCrossed,
      nj: Number((p.lastNormalJump || 0).toFixed(1)),
      pushed: !!r,
    });
    return r;
  };
});

async function drawLine(x0, y0, x1, y1) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 70 });
  await page.mouse.up();
  return page.evaluate(() => {
    const p = window.__app.painter;
    const s = p.history.at(-1);
    const tr = p.__trace;
    p.__trace = [];
    if (!s) return { trace: tr, segs: [], total: 0, breaks: 0 };
    const segs = s.segs.map((g) => ({ id: g.partId, pts: g.points.length }));
    const all = s.segs.flatMap((g) => g.points);
    return {
      trace: tr,
      segs,
      total: all.filter(Boolean).length,
      breaks: all.filter((v) => v === null).length,
      crossCount: tr.filter((t) => t.crossed).length,
    };
  });
}

const results = { viewport: rect, scan, consoleErrors: logs, lines: {} };

// 沿命中范围内横扫，找跨部位/跨UV岛的断笔
for (const row of scan) {
  if (row.x1 - row.x0 < 120) continue;
  const y = rect.y + row.y;
  const r = await drawLine(rect.x + row.x0 + 2, y, rect.x + row.x1 - 2, y);
  const crossPoints = r.trace.filter((t) => t.crossed).map((t) => ({ part: t.part, uv: t.uv, nj: t.nj }));
  results.lines[`y${row.y}`] = {
    segs: r.segs, total: r.total, breaks: r.breaks, crossCount: r.crossCount,
    crossPoints,
    parts: [...new Set(r.trace.map((t) => t.part))],
    traceLen: r.trace.length,
  };
}

// 竖扫：正中间头顶到脚
const mid = scan.reduce((a, b) => (b.n > a.n ? b : a), scan[0]);
results.lines.vertical = await (async () => {
  const cx = rect.x + (mid.x0 + mid.x1) / 2;
  const top = scan[0].y;
  const bottom = scan[scan.length - 1].y;
  const r = await drawLine(cx, rect.y + top, cx, rect.y + bottom);
  const crossPoints = r.trace.filter((t) => t.crossed).map((t) => ({ part: t.part, uv: t.uv, nj: t.nj }));
  return { segs: r.segs, total: r.total, breaks: r.breaks, crossCount: r.crossCount, crossPoints, parts: [...new Set(r.trace.map((t) => t.part))], traceLen: r.trace.length };
})();

console.log(JSON.stringify(results, null, 2));
await browser.close();
