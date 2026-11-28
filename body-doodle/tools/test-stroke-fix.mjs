import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.evaluate(() => document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);

async function screenOf(x, y, z) {
  return p.evaluate(([px,py,pz]) => {
    const { camera, parts } = window.__app;
    const v = parts[0].mesh.position.clone(); v.set(px,py,pz); v.project(camera);
    const r = document.getElementById('gl').getBoundingClientRect();
    return { x: r.left+(v.x*0.5+0.5)*r.width, y: r.top+(-v.y*0.5+0.5)*r.height };
  }, [x,y,z]);
}
async function strokeWorld(pts) {
  const f = await screenOf(...pts[0]);
  await p.mouse.move(f.x, f.y); await p.mouse.down();
  for (const q of pts.slice(1)) { const s = await screenOf(...q); await p.mouse.move(s.x, s.y, { steps: 8 }); }
  await p.mouse.up(); await p.waitForTimeout(250);
}

await p.evaluate(() => { const el=document.getElementById('size'); el.value='12'; el.dispatchEvent(new Event('input',{bubbles:true})); });

// 颈 -> 腰 竖线（z 跟随表面）
const vert = [
  [0.005,1.43,0.075],[0.005,1.39,0.085],[0.005,1.35,0.10],[0.005,1.31,0.115],
  [0.005,1.27,0.13],[0.005,1.23,0.145],[0.005,1.19,0.155],[0.005,1.15,0.16],
  [0.005,1.11,0.155],[0.005,1.07,0.15],[0.005,1.03,0.145],[0.005,0.99,0.145],
  [0.005,0.95,0.14],[0.005,0.91,0.135],[0.005,0.87,0.125]
];
await strokeWorld(vert);
await p.screenshot({ path: 'shots/fix-vertical.png' });

const stat = await p.evaluate(() => {
  const st = window.__app.painter.history[0];
  const pts = st.segs[0].points.filter(Boolean);
  const w = pts.map(q => q[2] * st.s); // 归一回"相对落笔尺度的世界笔宽"
  const breaks = st.segs[0].points.filter(q => q === null).length;
  return {
    n: pts.length, breaks,
    uvWRatio: [+(Math.min(...w)/Math.max(...w)).toFixed(3), +(Math.max(...w)/Math.min(...w)).toFixed(3)],
    uvWRange: [+Math.min(...pts.map(q=>q[2])).toFixed(5), +Math.max(...pts.map(q=>q[2])).toFixed(5)],
  };
});

// 横向画：从中心到左边缘（会经过 UV 岛边界）测乱跳
await strokeWorld([[0.005,1.18,0.16],[-0.04,1.18,0.16],[-0.08,1.18,0.155],[-0.12,1.18,0.15],[-0.16,1.18,0.14],[-0.2,1.18,0.12]]);
await p.screenshot({ path: 'shots/fix-horizontal.png' });
const hstat = await p.evaluate(() => {
  const st = window.__app.painter.history[1];
  return { breaks: st.segs[0].points.filter(q=>q===null).length, points: st.segs[0].points.filter(Boolean).length };
});
console.log(JSON.stringify({ stat, hstat, logs }, null, 1));
await b.close();
