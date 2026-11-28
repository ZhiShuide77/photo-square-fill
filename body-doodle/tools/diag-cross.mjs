import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.evaluate(() => document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);
const data = await p.evaluate(() => {
  const { camera, parts, painter } = window.__app;
  const mesh = parts[0].mesh;
  const rect = document.getElementById('gl').getBoundingClientRect();
  const out = [];
  for (let y of [1.35, 1.18, 1.02]) {
    const row = [];
    for (let x = -0.22; x <= 0.22; x += 0.025) {
      const v = mesh.position.clone(); v.set(x, y, 0.15); v.project(camera);
      const cx = rect.left + (v.x*0.5+0.5)*rect.width;
      const cy = rect.top + (-v.y*0.5+0.5)*rect.height;
      const hit = painter.pick({ clientX: cx, clientY: cy });
      row.push(hit?.uv ? [+x.toFixed(3), +hit.uv.x.toFixed(4), +hit.uv.y.toFixed(4), +painter.uvScaleAt(hit).toFixed(3)] : [+x.toFixed(3), null]);
    }
    out.push({ y, row });
  }
  return out;
});
for (const r of data) {
  console.log('y=' + r.y);
  let prev = null;
  for (const c of r.row) {
    const jump = prev && c[1]!==null && prev[1]!==null ? Math.hypot(c[1]-prev[1], c[2]-prev[2]).toFixed(4) : '-';
    console.log('  x=%s uv=%s,%s s=%s jump=%s', c[0], c[1], c[2], c[3] ?? '-', jump);
    if (c[1]!==null) prev = c;
  }
}
await b.close();
