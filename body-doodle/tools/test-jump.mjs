import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const logs=[]; p.on('pageerror',e=>logs.push('[err] '+e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
await p.waitForTimeout(900);
await p.evaluate(() => window.__app.setFocus('upper'));
await p.waitForTimeout(1500);
async function screenOf(x,y,z){return p.evaluate(([a,b,c])=>{
  const v=window.__app.parts[0].mesh.position.clone();v.set(a,b,c);v.project(window.__app.camera);
  const r=document.getElementById('gl').getBoundingClientRect();
  return {x:r.left+(v.x*.5+.5)*r.width,y:r.top+(-v.y*.5+.5)*r.height};},[x,y,z]);}
async function stroke(pts){const f=await screenOf(...pts[0]);await p.mouse.move(f.x,f.y);await p.mouse.down();
  for(const q of pts.slice(1)){const s=await screenOf(...q);await p.mouse.move(s.x,s.y,{steps:8});}
  await p.mouse.up();await p.waitForTimeout(200);}
await p.evaluate(()=>{const e=document.getElementById('size');e.value='12';e.dispatchEvent(new Event('input',{bubbles:true}));});
// 木偶：从胸口横扫到肩，再到上臂（跨多个木片/UV 岛）
await stroke([[0,1.30,0.10],[0.05,1.31,0.10],[0.10,1.33,0.08],[0.15,1.34,0.04],[0.19,1.32,0.01],[0.22,1.28,0.0]]);
await p.screenshot({path:'shots/fix-mannequin-cross.png'});
const st=await p.evaluate(()=>{
  const s=window.__app.painter.history[0];
  const pts=s.segs[0].points.filter(Boolean);
  // 找出所有相邻"有效点"之间 uv 位移 >0.1 的（真跨岛却没断笔）
  let bad=0;
  for(let i=1;i<s.segs[0].points.length;i++){
    const a=s.segs[0].points[i-1],b=s.segs[0].points[i];
    if(a&&b&&Math.hypot(b[0]-a[0],b[1]-a[1])>0.1) bad++;
  }
  return {breaks:s.segs[0].points.filter(q=>q===null).length, points:pts.length, badJumps:bad};
});
console.log(JSON.stringify({st,logs}));
await b.close();
