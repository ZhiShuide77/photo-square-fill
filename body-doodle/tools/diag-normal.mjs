import { chromium } from 'playwright';
const b=await chromium.launch({channel:'chrome'});
const p=await b.newPage({viewport:{width:1100,height:860}});
await p.goto('http://127.0.0.1:4180/index.html?t='+Date.now(),{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__app?.ready,{timeout:60000});
await p.evaluate(()=>document.querySelector('[data-body="nude-f"]').click());
await p.waitForTimeout(2000);
await p.evaluate(()=>{const c=window.__app.cam;c.targetGoal.set(0.45,1.02,0.22);c.distGoal=0.55;c.pitchGoal=0.1;c.yawGoal=-0.35;});
await p.waitForTimeout(1600);
const data=await p.evaluate(()=>{
  const {painter}=window.__app;const r=document.getElementById('gl').getBoundingClientRect();
  const cx=r.x+140,cy=r.y+r.height*0.60;const out=[];let prev=null;
  for(let dx=-90;dx<=90;dx+=3){
    const hit=painter.pick({clientX:cx+dx,clientY:cy});
    if(!hit||!hit.face){out.push({dx,miss:true});prev=null;continue;}
    const n=hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    let ang=null,dUV=null;
    if(prev){ang=+(n.angleTo(prev.n)*180/Math.PI).toFixed(1);dUV=+Math.hypot(hit.uv.x-prev.uv.x,hit.uv.y-prev.uv.y).toFixed(4);}
    out.push({dx,ang,dUV,p:[+hit.point.x.toFixed(3),+hit.point.y.toFixed(3),+hit.point.z.toFixed(3)]});
    prev={n,uv:hit.uv.clone()};
  }
  return out;
});
for(const d of data){
  if(d.miss){console.log(d.dx,'MISS');continue;}
  const flag=d.ang!==null&&d.ang>25?'  <<< JUMP':'';
  console.log(`${d.dx}\tang ${d.ang}\tdUV ${d.dUV}\tp ${d.p}${flag}`);
}
await b.close();
