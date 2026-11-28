import { chromium } from 'playwright';
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1100,height:860},deviceScaleFactor:2});
const logs=[];p.on('pageerror',e=>logs.push('[err] '+e.message));
await p.goto('http://127.0.0.1:4180/index.html?t='+Date.now(),{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(2000);
await p.evaluate(()=>{const c=window.__app.cam;c.targetGoal.set(0.45,1.02,0.22);c.distGoal=0.55;c.pitchGoal=0.1;c.yawGoal=-0.35;});
await p.waitForTimeout(1600);
await p.evaluate(()=>{const e=document.getElementById('size');e.value='8';e.dispatchEvent(new Event('input',{bubbles:true}));});
// 用一根手指的 3D 坐标（中指）：沿 y 从根部到指尖，取表面点投影到屏幕
async function screenOf(x,y,z){return p.evaluate(([a,b,c])=>{
  const v=window.__app.parts[0].mesh.position.clone();v.set(a,b,c);v.project(window.__app.camera);
  const r=document.getElementById('gl').getBoundingClientRect();
  return {x:r.x+(v.x*.5+.5)*r.width,y:r.y+(-v.y*.5+.5)*r.height};},[x,y,z]);}
// 中指大致在 x=0.5, z=0.26, y 从 1.02 到 0.97
const pts=[];
for(const y of [1.02,1.01,1.0,0.99,0.98,0.975]){
  for(const z of [0.28,0.30]){
    const s=await screenOf(0.505,y,z);
    pts.push(s);
  }
}
await p.mouse.move(pts[0].x,pts[0].y);await p.mouse.down();
for(const s of pts.slice(1)) await p.mouse.move(s.x,s.y,{steps:5});
await p.mouse.up();await p.waitForTimeout(300);
const r=await p.locator('#gl').boundingBox();
await p.screenshot({path:'shots/finger-clean.png',clip:{x:r.x+40,y:r.y+r.height*0.35,width:320,height:r.height*0.55}});
const st=await p.evaluate(()=>{const s=window.__app.painter.history[0];if(!s)return{no:true};return{points:s.segs[0].points.filter(Boolean).length,breaks:s.segs[0].points.filter(q=>q===null).length,segs:s.segs.length};});
console.log(JSON.stringify({st,logs}));
await b.close();
