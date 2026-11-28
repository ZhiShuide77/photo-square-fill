import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.evaluate(() => document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);

// 沿身体正面中线，从颈部往下采样 uvScale / uv / 世界坐标
const data = await p.evaluate(() => {
  const { camera, parts, painter } = window.__app;
  const mesh = parts[0].mesh;
  const gl = document.getElementById('gl');
  const rect = gl.getBoundingClientRect();
  const out = [];
  for (let y = 1.48; y >= 0.60; y -= 0.04) {
    const v = mesh.position.clone();
    v.set(0.005, y, 0.16);
    v.project(camera);
    const cx = rect.left + (v.x * 0.5 + 0.5) * rect.width;
    const cy = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
    const hit = painter.pick({ clientX: cx, clientY: cy });
    if (!hit || !hit.uv) { out.push({ y: +y.toFixed(2), miss: true }); continue; }
    out.push({
      y: +y.toFixed(2),
      uv: [+hit.uv.x.toFixed(4), +hit.uv.y.toFixed(4)],
      s: +painter.uvScaleAt(hit).toFixed(5),
      wy: +hit.point.y.toFixed(3),
      wz: +hit.point.z.toFixed(3),
    });
  }
  return out;
});
console.log(JSON.stringify({ data, logs }, null, 1));
await b.close();
