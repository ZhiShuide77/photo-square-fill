// 扫描：固定屏幕锚点，转一整圈相机，列出锚点射线所有命中（判断手臂遮挡躯干）
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => { window.__app.setFocus('upper'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 100; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });

const result = await page.evaluate(async ({ rect }) => {
  const a = window.__app, p = a.painter;
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h * 0.45;
  const frame = async () => { for (let i=0;i<3;i++) await new Promise(requestAnimationFrame); };
  const scanPoint = async (px, py) => {
    const seq = [];
    const baseYaw = a.cam.yaw;
    for (let k = 0; k <= 36; k++) {
      a.cam.yaw = baseYaw + k * (Math.PI * 2 / 36);
      a.cam.yawGoal = a.cam.yaw;
      await frame();
      const ndc = { x: ((px-rect.left)/rect.width)*2-1, y: -((py-rect.top)/rect.height)*2+1 };
      p.ray.setFromCamera(ndc, p.camera);
      const hits = p.ray.intersectObjects(p.pickTargets, false);
      seq.push({
        yaw: +(a.cam.yaw % (Math.PI*2)).toFixed(2),
        n: hits.length,
        h0: hits[0] ? [hits[0].point.x,hits[0].point.y,hits[0].point.z].map(v=>+v.toFixed(3)) : null,
        gap: hits.length>1 ? +hits[0].point.distanceTo(hits[1].point).toFixed(3) : null,
      });
    }
    a.cam.yaw = baseYaw; a.cam.yawGoal = baseYaw; await frame();
    return seq;
  };
  const out = {};
  for (const [dx, dy] of [[0,0],[40,0],[-40,0],[60,30],[-60,30],[0,60]]) {
    out[`${dx},${dy}`] = await scanPoint(cx+dx, cy+dy);
  }
  return out;
}, { rect });

for (const [pt, seq] of Object.entries(result)) {
  const jumps = [];
  for (let i=1;i<seq.length;i++){
    const a=seq[i-1].h0,b=seq[i].h0;
    if(!a||!b) continue;
    const d=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    if(d>0.05) jumps.push({yaw:seq[i].yaw,d:+d.toFixed(3),gap:seq[i].gap,from:a,to:b});
  }
  const maxJump = jumps.length ? Math.max(...jumps.map(j=>j.d)) : 0;
  console.log(`PT ${pt}: jumps=${jumps.length} maxJump=${maxJump.toFixed(3)}`, JSON.stringify(jumps.slice(0,5)));
}
await browser.close();
