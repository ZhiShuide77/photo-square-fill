// 多落笔点 × 转相机一圈，对比旧 pick() 与新 pickContinuous() 的跳变
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => { window.__app.setFocus('full'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 80; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });

const out = await page.evaluate(async ({ rect }) => {
  const a = window.__app, p = a.painter;
  const frame = async () => { for (let i=0;i<1;i++) await new Promise(requestAnimationFrame); };
  const cx = rect.x + rect.w/2, cy = rect.y + rect.h*0.5;
  const results = [];
  // 多个落笔点：躯干中线、左右腰侧、腋下高度
  const pts = [[0,0],[0,-0.10],[0.05,0],[0.08,-0.06],[-0.08,-0.06],[0.10,0.05],[-0.10,0.05]];
  for (const [fx, fy] of pts) {
    const px = cx + fx*rect.w, py = cy + fy*rect.h;
    const h0 = p.pick({ clientX: px, clientY: py });
    if (!h0) { results.push({fx,fy,skip:true}); continue; }
    const anchor = { clientX: px, clientY: py };
    const base = a.cam.yaw, step = (Math.PI*2)/180;
    let oldW = h0.point.clone(), newW = h0.point.clone();
    p.lastWorld = newW.clone();
    let oldJ=0,newJ=0,oldB=0,newB=0,maxOld=0,maxNew=0;
    for (let k=1;k<=180;k++){
      a.cam.yaw = base + k*step; a.cam.yawGoal=a.cam.yaw; await frame();
      const near=p.pick(anchor);
      if(near){const d=near.point.distanceTo(oldW); if(d>0.05)oldJ++; if(d>maxOld)maxOld=d; oldW.copy(near.point);} else oldB++;
      p.lastWorld.copy(newW);
      const cont=p.pickContinuous(anchor,0.05);
      if(cont){const d=cont.point.distanceTo(newW); if(d>0.05)newJ++; if(d>maxNew)maxNew=d; newW.copy(cont.point);} else newB++;
    }
    a.cam.yaw=base; a.cam.yawGoal=base; await frame();
    results.push({fx,fy,oldJ,newJ,oldB,newB,maxOld:+maxOld.toFixed(3),maxNew:+maxNew.toFixed(3)});
  }
  return results;
}, { rect });

for (const r of out) console.log(JSON.stringify(r));
await browser.close();
