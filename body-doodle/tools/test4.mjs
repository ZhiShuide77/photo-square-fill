import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') logs.push('[console] ' + m.text()); });
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__app?.ready);
await p.waitForTimeout(800);

async function screenOf(x, y, z) {
  return p.evaluate(([px, py, pz]) => {
    const v = window.__app.parts[0].mesh.position.clone();
    v.set(px, py, pz); v.project(window.__app.camera);
    const r = document.getElementById('gl').getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }, [x, y, z]);
}

// 悬停在胸口
const chest = await screenOf(0.02, 1.24, 0.14);
await p.mouse.move(chest.x, chest.y);
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/40-hover-chest.png' });

// 放大到头部再悬停
await p.evaluate(() => window.__app.setFocus('head'));
await p.waitForTimeout(1400);
const face = await screenOf(0.02, 1.6, 0.1);
await p.mouse.move(face.x, face.y);
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/41-hover-head.png' });

// 细笔画一条 + 悬停
await p.evaluate(() => {
  const el = document.getElementById('size'); el.value = '4';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
const a = await screenOf(-0.05, 1.63, 0.07);
await p.mouse.move(a.x, a.y); await p.mouse.down();
for (const q of [[-0.02, 1.61, 0.095], [0.02, 1.62, 0.09], [0.05, 1.6, 0.075]]) {
  const s2 = await screenOf(...q); await p.mouse.move(s2.x, s2.y, { steps: 6 });
}
await p.mouse.up();
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/42-thin-stroke.png' });

// 转台：拖空白处旋转
await p.evaluate(() => window.__app.setFocus('full'));
await p.waitForTimeout(1200);
await p.mouse.move(200, 400); await p.mouse.down();
await p.mouse.move(320, 400, { steps: 14 }); await p.mouse.up();
await p.waitForTimeout(600);
await p.screenshot({ path: 'shots/43-turntable.png' });
const yaw = await p.evaluate(() => +window.__app.cam.yawGoal.toFixed(2));
console.log(JSON.stringify({ yaw, logs }));
await b.close();
