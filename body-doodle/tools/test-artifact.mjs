import { chromium } from 'playwright';
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1000,height:900},deviceScaleFactor:2});
const logs=[];p.on('pageerror',e=>logs.push('[err] '+e.message));
await p.goto('http://127.0.0.1:4180/index.html?t='+Date.now(),{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(2200);
const box=await p.locator('#gl').boundingBox();
// 全身正面
await p.screenshot({path:'shots/art-full.png',clip:box});
// 腿部特写
await p.evaluate(()=>{const c=window.__app.cam;c.targetGoal.set(0,0.5,0);c.distGoal=1.0;c.pitchGoal=0.05;});
await p.waitForTimeout(1500);
await p.screenshot({path:'shots/art-legs.png',clip:{x:box.x+box.width*0.2,y:box.y+box.height*0.15,width:box.width*0.6,height:box.height*0.7}});
console.log(JSON.stringify({logs}));
await b.close();
