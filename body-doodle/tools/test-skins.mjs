import { chromium } from 'playwright';
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1280,height:900}});
const logs=[];p.on('pageerror',e=>logs.push('[err] '+e.message));p.on('console',m=>{if(m.type()==='error')logs.push('[console] '+m.text());});
await p.goto('http://127.0.0.1:4180/index.html?t='+Date.now(),{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(2200);
await p.evaluate(()=>window.__app.setFocus('upper'));
await p.waitForTimeout(1500);
const box=await p.locator('#stage').boundingBox();
const clip={x:box.x+box.width*0.2,y:box.y,width:box.width*0.6,height:box.height*0.75};
for(const id of ['warm','ivory','peach','tan','olive','deep']){
  await p.evaluate((x)=>document.querySelector(`[data-skin="${x}"]`).click(),id);
  await p.waitForTimeout(1400);
  await p.screenshot({path:`shots/skin-${id}.png`,clip});
}
console.log(JSON.stringify({logs}));
await b.close();
