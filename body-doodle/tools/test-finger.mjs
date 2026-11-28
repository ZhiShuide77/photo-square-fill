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
await p.evaluate(()=>{const e=document.getElementById('size');e.value='10';e.dispatchEvent(new Event('input',{bubbles:true}));});
// 横向扫过手指（复现用户的画法）
const r=await p.locator('#gl').boundingBox();
const cx=r.x+140,cy=r.y+r.height*0.60;
await p.mouse.move(Math.max(2,cx-90),cy);await p.mouse.down();
await p.mouse.move(Math.min(r.x+r.width-2,cx+90),cy,{steps:40});await p.mouse.up();
await p.waitForTimeout(300);
await p.screenshot({path:'shots/finger-after.png',clip:{x:r.x+40,y:r.y+r.height*0.3,width:340,height:r.height*0.6}});
const st=await p.evaluate(()=>{
  const s=window.__app.painter.history[0];
  if(!s)return{no:true};
  const pts=s.segs[0].points.filter(Boolean);
  let bad=0;
  for(let i=1;i<s.segs[0].points.length;i++){
    const a=s.segs[0].points[i-1],b=s.segs[0].points[i];
    if(a&&b&&Math.hypot(b[0]-a[0],b[1]-a[1])>0.03)bad++;
  }
  return{points:pts.length,breaks:s.segs[0].points.filter(q=>q===null).length,badJumps:bad};
});
console.log(JSON.stringify({st,logs}));
await b.close();
