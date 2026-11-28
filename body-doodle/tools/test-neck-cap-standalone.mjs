import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs=[];p.on('pageerror',e=>logs.push('[err] '+e.message));
await p.goto(pathToFileURL(path.resolve('body-doodle-standalone.html')).href,{waitUntil:'domcontentloaded'});
for(let i=0;i<80;i++){if(await p.evaluate(()=>!!window.__app?.ready))break;await p.waitForTimeout(250);}
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);
// 从上方看颈部切口
await p.evaluate(()=>{const c=window.__app.cam;c.targetGoal.set(0,1.40,0);c.distGoal=1.0;c.pitchGoal=0.62;});
await p.waitForTimeout(1600);
await p.screenshot({path:'shots/cap-before.png'});
async function screenOf(x,y,z){return p.evaluate(([a,b,c])=>{
  const v=window.__app.parts[0].mesh.position.clone();v.set(a,b,c);v.project(window.__app.camera);
  const r=document.getElementById('gl').getBoundingClientRect();
  return {x:r.left+(v.x*.5+.5)*r.width,y:r.top+(-v.y*.5+.5)*r.height};},[x,y,z]);}
async function stroke(pts){const f=await screenOf(...pts[0]);await p.mouse.move(f.x,f.y);await p.mouse.down();
  for(const q of pts.slice(1)){const s=await screenOf(...q);await p.mouse.move(s.x,s.y,{steps:8});}
  await p.mouse.up();await p.waitForTimeout(200);}
await p.evaluate(()=>{const e=document.getElementById('size');e.value='14';e.dispatchEvent(new Event('input',{bubbles:true}));});
// 在封盖上画（封盖 y≈1.46，水平面）
await stroke([[-0.03,1.463,0.02],[0.0,1.463,0.03],[0.03,1.463,0.02]]);
await p.screenshot({path:'shots/cap-after-top.png'});
// 转回正面看全身，检查胯部有没有被误画
await p.evaluate(()=>{window.__app.setFocus('full');window.__app.setAngle('front');});
await p.waitForTimeout(1800);
await p.screenshot({path:'shots/cap-after-front.png'});
const st=await p.evaluate(()=>{
  const s=window.__app.painter.history[0];
  const pts=s.segs[0].points.filter(Boolean);
  return {points:pts.length, uvRange:[Math.min(...pts.map(q=>q[0])),Math.max(...pts.map(q=>q[0]))].map(v=>+v.toFixed(3)),
    vRange:[Math.min(...pts.map(q=>q[1])),Math.max(...pts.map(q=>q[1]))].map(v=>+v.toFixed(3))};
});
console.log(JSON.stringify({st,logs},null,1));
await b.close();
