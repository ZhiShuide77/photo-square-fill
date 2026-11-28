import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs=[];
p.on('pageerror',e=>logs.push('[err] '+e.message));
p.on('console',m=>{if(m.type()==='error')logs.push('[console] '+m.text());});
const url = pathToFileURL(path.resolve('body-doodle-standalone.html')).href;
await p.goto(url, { waitUntil: 'domcontentloaded' });
for(let i=0;i<80;i++){if(await p.evaluate(()=>!!window.__app?.ready))break;await p.waitForTimeout(250);}
await p.waitForTimeout(600);
// 用户场景：拟真肌肤·女
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(1800);
async function screenOf(x,y,z){return p.evaluate(([a,b,c])=>{
  const v=window.__app.parts[0].mesh.position.clone();v.set(a,b,c);v.project(window.__app.camera);
  const r=document.getElementById('gl').getBoundingClientRect();
  return {x:r.left+(v.x*.5+.5)*r.width,y:r.top+(-v.y*.5+.5)*r.height};},[x,y,z]);}
async function stroke(pts){const f=await screenOf(...pts[0]);await p.mouse.move(f.x,f.y);await p.mouse.down();
  for(const q of pts.slice(1)){const s=await screenOf(...q);await p.mouse.move(s.x,s.y,{steps:8});}
  await p.mouse.up();await p.waitForTimeout(200);}
await p.evaluate(()=>{const e=document.getElementById('size');e.value='12';e.dispatchEvent(new Event('input',{bubbles:true}));});
// 颈部 -> 腰
await stroke([[0.005,1.43,0.075],[0.005,1.39,0.085],[0.005,1.35,0.10],[0.005,1.31,0.115],
 [0.005,1.27,0.13],[0.005,1.23,0.145],[0.005,1.19,0.155],[0.005,1.15,0.16],
 [0.005,1.11,0.155],[0.005,1.07,0.15],[0.005,1.03,0.145],[0.005,0.99,0.145],
 [0.005,0.95,0.14],[0.005,0.91,0.135],[0.005,0.87,0.125]]);
await p.screenshot({path:'shots/standalone-stroke.png'});
const stat=await p.evaluate(()=>{
  const s=window.__app.painter.history[0], pts=s.segs[0].points.filter(Boolean);
  const w=pts.map(q=>q[2]*s.s);
  return {n:pts.length, breaks:s.segs[0].points.filter(q=>q===null).length,
    widthRatio:+(Math.max(...w)/Math.min(...w)).toFixed(2),
    body:document.querySelector('#bodies .chip.active').textContent.trim()};
});
// 撤销 / 重做
const undo1=await p.evaluate(()=>{window.__app.painter.undo();return window.__app.painter.history.length;});
const redo1=await p.evaluate(()=>{window.__app.painter.redo();return window.__app.painter.history.length;});
console.log(JSON.stringify({stat,undo1,redo1,logs},null,1));
await b.close();
