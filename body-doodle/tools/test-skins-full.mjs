import { chromium } from 'playwright';
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1200,height:860}});
const logs=[];p.on('pageerror',e=>logs.push('[err] '+e.message));p.on('console',m=>{if(m.type()==='error')logs.push('[console] '+m.text());});
await p.goto('http://127.0.0.1:4180/index.html?t='+Date.now(),{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(2200);
async function screenOf(x,y,z){return p.evaluate(([a,b,c])=>{
  const v=window.__app.parts[0].mesh.position.clone();v.set(a,b,c);v.project(window.__app.camera);
  const r=document.getElementById('gl').getBoundingClientRect();
  return {x:r.left+(v.x*.5+.5)*r.width,y:r.top+(-v.y*.5+.5)*r.height};},[x,y,z]);}
async function stroke(pts){const f=await screenOf(...pts[0]);await p.mouse.move(f.x,f.y);await p.mouse.down();
  for(const q of pts.slice(1)){const s=await screenOf(...q);await p.mouse.move(s.x,s.y,{steps:8});}
  await p.mouse.up();await p.waitForTimeout(150);}
await p.evaluate(()=>{const e=document.getElementById('size');e.value='12';e.dispatchEvent(new Event('input',{bubbles:true}));});
// 切到深棕皮肤再画
await p.evaluate(()=>document.querySelector('[data-skin="deep"]').click());
await p.waitForTimeout(1600);
await stroke([[0.005,1.35,0.10],[0.005,1.25,0.14],[0.005,1.15,0.16]]);
await p.screenshot({path:'shots/skin-deep-painted.png'});
const st=await p.evaluate(()=>{
  const app=window.__app;
  const s=app.painter.history[0],pts=s.segs[0].points.filter(Boolean);
  const w=pts.map(q=>q[2]*s.s);
  return {strokes:app.painter.history.length,points:pts.length,
    widthRatio:+(Math.max(...w)/Math.min(...w)).toFixed(2),
    activeSkin:document.querySelector('#skins .skin-chip.active')?.dataset.skin};
});
const undo=await p.evaluate(()=>{window.__app.painter.undo();return window.__app.painter.history.length;});
console.log(JSON.stringify({st,undo,logs}));
await b.close();
