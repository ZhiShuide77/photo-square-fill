import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 60; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(250); }
await p.waitForTimeout(1200);

async function screenOf(x, y, z) {
  return p.evaluate(([px, py, pz]) => {
    const v = window.__app.parts[0].mesh.position.clone();
    v.set(px, py, pz); v.project(window.__app.camera);
    const r = document.getElementById('gl').getBoundingClientRect();
    return { x: r.left + (v.x*0.5+0.5)*r.width, y: r.top + (-v.y*0.5+0.5)*r.height };
  }, [x, y, z]);
}
async function stroke(pts) {
  const f = await screenOf(...pts[0]);
  await p.mouse.move(f.x, f.y); await p.mouse.down();
  for (const q of pts.slice(1)) { const s = await screenOf(...q); await p.mouse.move(s.x, s.y, { steps: 10 }); }
  await p.mouse.up(); await p.waitForTimeout(150);
}
await p.evaluate(() => { const el = document.getElementById('size'); el.value='14'; el.dispatchEvent(new Event('input',{bubbles:true})); });
await stroke([[-0.10, 1.30, 0.08], [-0.02, 1.26, 0.11], [0.06, 1.28, 0.10], [0.12, 1.25, 0.07]]);
await stroke([[-0.05, 1.60, 0.05], [0, 1.57, 0.08], [0.05, 1.60, 0.05]]);
await p.screenshot({ path: 'shots/a-painted.png' });

// 橡皮擦中间一段
await p.evaluate(() => { document.querySelector('[data-tool="eraser"]').click(); const el=document.getElementById('size'); el.value='26'; el.dispatchEvent(new Event('input',{bubbles:true})); });
await stroke([[-0.03, 1.27, 0.105], [0.02, 1.275, 0.105]]);
await p.screenshot({ path: 'shots/a-erased.png' });

// 切女生素体
await p.evaluate(() => document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(3500);
await p.screenshot({ path: 'shots/a-woman.png' });

const st = await p.evaluate(() => ({ tris: window.__app.parts[0].mesh.geometry.index.count/3, strokes: window.__app.painter.history.length }));
console.log(JSON.stringify({ st, logs }));
await b.close();
