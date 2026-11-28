import { chromium } from 'playwright';
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1100,height:860}});
await p.goto('http://127.0.0.1:4180/index.html?t='+Date.now(),{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(2000);
await p.evaluate(()=>{const c=window.__app.cam;c.targetGoal.set(0.45,1.02,0.22);c.distGoal=0.55;c.pitchGoal=0.1;c.yawGoal=-0.35;});
await p.waitForTimeout(1600);
// 沿手指横向密集采样，记录 uv 跳变
const data=await p.evaluate(()=>{
  const {painter}=window.__app;
  const r=document.getElementById('gl').getBoundingClientRect();
  const cx=r.left+140, cy=r.top+r.height*0.60;
  const out=[];let prev=null;
  for(let dx=-90;dx<=90;dx+=3){
    const hit=painter.pick({clientX:cx+dx,clientY:cy});
    if(!hit||!hit.uv){out.push({dx,miss:true});prev=null;continue;}
    const uv=[+hit.uv.x.toFixed(4),+hit.uv.y.toFixed(4)];
    const s=+painter.uvScaleAt(hit).toFixed(3);
    let jump=null,expect=null,dW=null;
    if(prev){
      jump=+Math.hypot(uv[0]-prev.uv[0],uv[1]-prev.uv[1]).toFixed(4);
      dW=+hit.point.distanceTo(prev.world).toFixed(4);
      expect=+(dW/Math.max(s,0.05)).toFixed(4);
    }
    out.push({dx,uv,s,jump,expect,dW,p:[+hit.point.x.toFixed(3),+hit.point.y.toFixed(3),+hit.point.z.toFixed(3)]});
    prev={uv,world:hit.point.clone()};
  }
  return out;
});
for(const d of data){
  if(d.miss){console.log(d.dx,'MISS');continue;}
  const flag=d.jump!==null && d.jump>d.expect*2.8+0.012 ? '  <<< CROSS' : '';
  console.log(`${d.dx}\tuv ${d.uv}\ts ${d.s}\tjump ${d.jump}\texp ${d.expect}\tdW ${d.dW}${flag}`);
}
await p.screenshot({path:'shots/finger-diag.png'});
await b.close();
