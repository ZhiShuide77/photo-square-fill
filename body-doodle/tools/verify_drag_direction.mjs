// 验证空白拖拽转台方向：往右拖，模型正面跟着手往右转（正面点屏幕 x 增大）
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });

async function run(dir) {
  await page.evaluate(() => { window.__app.setFocus('full'); window.__app.setAngle('front'); });
  await page.evaluate(async () => { for (let i=0;i<80;i++) await new Promise(requestAnimationFrame); });
  const rect = await page.evaluate(() => { const r=document.getElementById('gl').getBoundingClientRect(); return {x:r.left,y:r.top,w:r.width,h:r.height}; });
  // 找一个空白点（pick 不命中）用于拖拽转台
  const blank = await page.evaluate(({rect}) => {
    const p = window.__app.painter;
    for (const [fx,fy] of [[0.85,0.2],[0.15,0.2],[0.85,0.8],[0.15,0.8]]) {
      const x=rect.x+rect.w*fx, y=rect.y+rect.h*fy;
      if (!p.pick({clientX:x, clientY:y})) return {x,y};
    }
    return {x:rect.x+rect.w*0.9, y:rect.y+rect.h*0.1};
  }, {rect});
  // 模型正面一点（胸口）的屏幕 x
  const frontX = () => page.evaluate(() => window.__app.projectLocal(0, 1.1, 0.12).x);
  const yaw = () => page.evaluate(() => +window.__app.cam.yaw.toFixed(3));

  const x0 = await frontX(), y0 = await yaw();
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x + dir*200, blank.y, { steps: 20 });
  await page.mouse.up();
  await page.evaluate(async () => { for (let i=0;i<60;i++) await new Promise(requestAnimationFrame); });
  const x1 = await frontX(), y1 = await yaw();
  return { dir, blank, frontXBefore:+x0.toFixed(1), frontXAfter:+x1.toFixed(1), frontXDelta:+(x1-x0).toFixed(1), yawBefore:y0, yawAfter:y1 };
}

const right = await run(1);
const left = await run(-1);
console.log(JSON.stringify({
  right, left,
  checks: {
    // 往右拖：正面点屏幕 x 增大（跟着手往右）；往左拖反之
    dirOK: right.frontXDelta > 3 && left.frontXDelta < -3,
  },
  errors,
}, null, 2));
await browser.close();
