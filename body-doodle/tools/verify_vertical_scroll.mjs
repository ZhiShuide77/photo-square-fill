// 验证：上下滚动不再卡在 0.85rad 上限，能一路画过头顶/脚底
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.evaluate(() => { window.__app.setFocus('full'); window.__app.setAngle('front'); });
await page.evaluate(async () => { for (let i = 0; i < 80; i++) await new Promise(requestAnimationFrame); });
const rect = await page.evaluate(() => { const r=document.getElementById('gl').getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height}; });
const start = await page.evaluate(({rect}) => {
  const p=window.__app.painter; const cx=rect.x+rect.w/2, cy=rect.y+rect.h*0.42;
  for (let dy=-30;dy<=30;dy+=4) for (let dx=-30;dx<=30;dx+=4){
    const h=p.pick({clientX:cx+dx,clientY:cy+dy}); if(h) return {x:cx+dx,y:cy+dy};
  }
  return {x:cx,y:cy};
}, {rect});

const read = () => page.evaluate(() => {
  const a=window.__app, p=a.painter;
  const s=p.stroke;
  let pts=0; if(s) for(const g of s.segs) for(const q of g.points) if(q) pts++;
  return { pitch:+a.cam.pitch.toFixed(3), pts, w:p.lastWorld?[p.lastWorld.x,p.lastWorld.y,p.lastWorld.z].map(v=>+v.toFixed(3)):null };
});

await page.mouse.move(start.x, start.y);
await page.mouse.down();
const samples = [await read()];
// 持续往上推 600px（旧上限 0.85rad ≈ 对应约 270px 就会卡死）
for (let i=1;i<=60;i++){
  await page.mouse.move(start.x, start.y - i*10, {steps:1});
  if (i%10===0) samples.push(await read());
}
await page.mouse.up();
const stroke = await page.evaluate(() => {
  const s=window.__app.painter.history[0]; if(!s) return null;
  const all=s.segs.flatMap(g=>g.points.filter(Boolean));
  let breaks=0; for(const g of s.segs) for(const p of g.points) if(p===null) breaks++;
  const vs=all.map(p=>p[1]);
  return { points:all.length, breaks, vSpan: vs.length?+(Math.max(...vs)-Math.min(...vs)).toFixed(4):0 };
});
await page.screenshot({path:'shots/verify/vertical-scroll.png'});

const maxP = Math.max(...samples.map(s=>Math.abs(s.pitch)));
const ptsGrew = samples[samples.length-1].pts > samples[2].pts;
console.log(JSON.stringify({ samples, stroke, maxAbsPitch:+maxP.toFixed(3),
  checks:{ passedOldLimit: maxP>0.85, ptsGrew, noErrors: errors.length===0 } }, null, 2));
await browser.close();
