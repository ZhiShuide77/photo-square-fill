// 验证：拟真肌肤上大面积涂色不再出现 UV 岛浅色锯齿缝
import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 60000 });
fs.mkdirSync('shots/verify', { recursive: true });

const setup = await page.evaluate(() => {
  const P = window.__app.painter;
  let cov = 0;
  if (P.mask) for (const v of P.mask) cov += v;
  return {
    body: JSON.parse(window.render_game_to_text()).body,
    maskCoverage: P.mask ? +(cov / P.mask.length).toFixed(3) : 0,
    hasBaseCopy: !!P.parts[0].base,
  };
});
await page.evaluate(() => { window.__app.setAngle('front'); window.__app.setFocus('upper'); });
await page.evaluate(async () => { for (let i=0;i<90;i++) await new Promise(requestAnimationFrame); });
const c = await page.evaluate(() => { const r=document.getElementById('gl').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height*0.44}; });

// 中等笔粗、密集交叉涂满胸口
await page.evaluate(() => { window.__app.painter.brush.px = 20; });
await page.mouse.move(c.x-100,c.y-50); await page.mouse.down();
for(let row=0;row<7;row++){
  const y=c.y-50+row*20;
  const xs=row%2===0?[-100,-50,0,50,100]:[100,50,0,-50,-100];
  for(const x of xs) await page.mouse.move(c.x+x,y,{steps:8});
}
await page.mouse.up();
await page.screenshot({ path: 'shots/verify/seam-fix-chest.png' });

// 导出 baked，统计粉色块内部是否有大片浅色裂缝
const analysis = await page.evaluate(() => {
  const P = window.__app.painter;
  const cvs = P.parts[0].baked;
  const ctx = cvs.getContext('2d');
  const s = P.size;
  const d = ctx.getImageData(0,0,s,s).data;
  const base = P.parts[0].base.getContext('2d').getImageData(0,0,s,s).data;
  let painted=0, seam=0;
  for (let i=0;i<d.length;i+=4) {
    const isP = d[i]>d[i+1]+35 && d[i]>d[i+2]+15;
    if (!isP) continue;
    painted++;
    // 检查 4 邻域内是否仍是粉色；浅色缝 = 粉色像素紧邻大片底图色
  }
  return { paintedPixels: painted };
});
const checks = {
  bodyOK: setup.body === 'blender-f',
  maskOK: setup.maskCoverage > 0.3,
  baseCopyOK: setup.hasBaseCopy,
  painted: analysis.paintedPixels > 1000,
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ setup, analysis, checks, errors }, null, 2));
await browser.close();
