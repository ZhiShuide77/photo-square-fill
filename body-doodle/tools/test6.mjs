import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1300, height: 900 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') logs.push('[console] ' + m.text()); });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
for (let i = 0; i < 40; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(250); }
await p.waitForTimeout(800);

async function screenOf(x, y, z) {
  return p.evaluate(([px, py, pz]) => {
    const v = window.__app.parts[0].mesh.position.clone();
    v.set(px, py, pz); v.project(window.__app.camera);
    const r = document.getElementById('gl').getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }, [x, y, z]);
}
async function stroke(pts) {
  const f = await screenOf(...pts[0]);
  await p.mouse.move(f.x, f.y); await p.mouse.down();
  for (const q of pts.slice(1)) { const s = await screenOf(...q); await p.mouse.move(s.x, s.y, { steps: 10 }); }
  await p.mouse.up(); await p.waitForTimeout(150);
}

// 木偶：胸口 + 面部
await stroke([[-0.10, 1.28, 0.08], [-0.02, 1.24, 0.11], [0.06, 1.26, 0.10], [0.12, 1.24, 0.07]]);
await stroke([[-0.05, 1.62, 0.05], [0, 1.59, 0.08], [0.05, 1.62, 0.05]]);
await p.screenshot({ path: 'shots/70-mannequin-painted.png' });

// 切到女生素体
await p.evaluate(() => document.querySelector('[data-body="woman"]').click());
await p.waitForTimeout(2500);
await p.screenshot({ path: 'shots/71-woman.png' });
await stroke([[-0.08, 1.22, 0.10], [0, 1.18, 0.13], [0.08, 1.20, 0.11]]);
await p.screenshot({ path: 'shots/72-woman-painted.png' });

// 切到男生素体
await p.evaluate(() => document.querySelector('[data-body="man"]').click());
await p.waitForTimeout(2500);
await p.screenshot({ path: 'shots/73-man.png' });

const st = await p.evaluate(() => ({ strokes: window.__app.painter.history.length, tris: window.__app.parts[0].mesh.geometry.index.count / 3 }));
console.log(JSON.stringify({ st, logs }));
await b.close();
