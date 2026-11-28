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
await p.evaluate(()=>{const e=document.getElementById('size');e.value='20';e.dispatchEvent(new Event('input',{bubbles:true}));});
const r=await p.locator('#gl').boundingBox();
// 手指上按下
await p.evaluate(()=>{window.__base=window.__app.parts[0].mesh.geometry.attributes.position.array.slice();});
await p.mouse.move(r.x+120,r.y+560);await p.mouse.down();await p.waitForTimeout(400);
const finger=await p.evaluate(()=>{
  const a=window.__app.parts[0].mesh.geometry.attributes.position.array,b=window.__base;
  let max=0,n=0;for(let i=0;i<a.length;i+=3){const d=Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]);if(d>0.0005)n++;max=Math.max(max,d);}
  return{max:+max.toFixed(4),moved:n};
});
await p.screenshot({path:'shots/dent-finger.png',clip:{x:r.x+40,y:r.y+430,width:300,height:350}});
await p.mouse.up();
// 躯干上按下对比
await p.evaluate(()=>{window.__app.setFocus('upper');});await p.waitForTimeout(1500);
await p.evaluate(()=>{window.__base=window.__app.parts[0].mesh.geometry.attributes.position.array.slice();});
const cx=r.x+r.width*0.45,cy=r.y+r.height*0.5;
await p.mouse.move(cx,cy);await p.mouse.down();await p.waitForTimeout(400);
const body=await p.evaluate(()=>{
  const a=window.__app.parts[0].mesh.geometry.attributes.position.array,b=window.__base;
  let max=0,n=0;for(let i=0;i<a.length;i+=3){const d=Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]);if(d>0.0005)n++;max=Math.max(max,d);}
  return{max:+max.toFixed(4),moved:n};
});
await p.mouse.up();
console.log(JSON.stringify({finger,body,logs}));
await b.close();
