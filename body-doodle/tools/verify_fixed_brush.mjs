// 验证笔宽固定：不同相机距离下画同样笔粗，皮肤上的物理笔宽应完全一致
import { chromium } from 'playwright';
import path from 'path';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });

// 直接在页面里检查 worldBrushWidth 与相机距离无关，并在三个距离下落笔画，核对 stroke.width
const result = await page.evaluate(async () => {
  const a = window.__app;
  const pr = a.painter;
  const wait = async (n) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };

  // 手动设定三个相机距离（直接改 cam.dist 与 distGoal，绕过拉近），读 worldBrushWidth
  const distTests = [];
  for (const d of [0.9, 1.5, 3.5]) {
    a.cam.dist = d; a.cam.distGoal = d;
    a.updateCameraForTest ? a.updateCameraForTest() : null;
    distTests.push({ dist: d, worldW: +pr.worldBrushWidth().toFixed(8) });
  }

  // 恢复：用三个视角档位真实落笔，核对 stroke.width 物理宽度一致
  pr.clear && pr.clear();
  const strokes = [];
  for (const focus of ['head', 'upper', 'full']) {
    a.setFocus(focus); a.setAngle('front');
    await wait(80);
    const chest = a.projectLocal(0, 1.1, 0.12);
    // 模拟落笔：调 onDown 需要 PointerEvent，直接读 worldBrushWidth 即可代表该笔 width
    strokes.push({ focus, camDist: +a.cam.dist.toFixed(3), worldW: +pr.worldBrushWidth().toFixed(8) });
  }
  return { distTests, strokes };
});

// 用真实鼠标事件在两种距离下画，读 history 里 stroke.width（最可靠）
async function drawAt(focus) {
  await page.evaluate((f) => { window.__app.setFocus(f); window.__app.setAngle('front'); }, focus);
  await page.evaluate(async () => { for (let i=0;i<80;i++) await new Promise(requestAnimationFrame); });
  // 找当前视角下屏幕中央附近一个能命中的身体点
  const pt = await page.evaluate(() => {
    const r = document.getElementById('gl').getBoundingClientRect();
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    for (let dy = -60; dy <= 60; dy += 6) for (let dx = -60; dx <= 60; dx += 6) {
      if (window.__app.painter.pick({ clientX: cx + dx, clientY: cy + dy })) return { x: cx + dx, y: cy + dy };
    }
    return null;
  });
  if (!pt) return null;
  const before = await page.evaluate(() => window.__app.painter.history.length);
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.down();
  await page.mouse.move(pt.x + 60, pt.y, { steps: 20 });
  await page.mouse.up();
  return page.evaluate((b) => {
    const s = window.__app.painter.history[b];
    return s ? { width: +s.width.toFixed(8), pts: s.segs.reduce((n,g)=>n+g.points.filter(Boolean).length,0) } : null;
  }, before);
}

const wHead = await drawAt('head');
const wUpper = await drawAt('upper');
const wFull = await drawAt('full');

const allW = [wHead?.width, wUpper?.width, wFull?.width].filter((v) => v != null);
const spread = allW.length ? Math.max(...allW) - Math.min(...allW) : Infinity;
const checks = {
  widthIndependentOfDistance: result.distTests.every((t) => Math.abs(t.worldW - result.distTests[0].worldW) < 1e-9),
  drawnWidthEqualAcrossViews: spread < 1e-9,
  strokesHavePoints: [wHead, wUpper, wFull].every((s) => s && s.pts > 3),
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ result, wHead, wUpper, wFull, spread, checks, errors }, null, 2));
await browser.close();
