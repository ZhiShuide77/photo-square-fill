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
// 收集多个点的按压深度
const results=[];
for(const [label,x,y] of [['finger',r.x+120,r.y+560],['finger2',r.x+90,r.y+600]]){
  await p.mouse.move(x,y);await p.mouse.down();await p.waitForTimeout(250);
  const pr=await p.evaluate(()=>({active:window.__app.press.active,depth:+window.__app.press.depth.toFixed(4),soft:window.__app.press.soft,radius:+window.__app.press.radius.toFixed(3)}));
  results.push({label,...pr});
  await p.mouse.up();await p.waitForTimeout(100);
}
console.log(JSON.stringify({results,logs}));
await b.close();
