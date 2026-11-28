// 回归测试：预览面板被瞬间压到 1~2px 时，3D 光标不能被放大成满屏条纹
import { chromium } from 'playwright';
import path from 'path';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + path.resolve('body-doodle-standalone.html'));
await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 40000 });
await page.waitForTimeout(400);

// 把视口压到面板高度只剩 2px，并在此时移动鼠标
await page.setViewportSize({ width: 900, height: 109 });
await page.waitForTimeout(150);
const tiny = await page.evaluate(() => {
  const gl = document.getElementById('gl');
  const r = gl.getBoundingClientRect();
  return { clientH: gl.clientHeight, rect: [r.x, r.y, r.width, r.height] };
});
await page.mouse.move(tiny.rect[0] + tiny.rect[2] / 2, tiny.rect[1] + tiny.rect[3] / 2);
await page.waitForTimeout(100);

const readCursor = () => page.evaluate(() => {
  const a = window.__app;
  const g = a.scene.children.find((o) => o.type === 'Group' && o.children.some((c) => c.geometry?.type === 'PlaneGeometry'));
  return {
    worldPerPixel: a.painter.worldPerPixel(3.5),
    worldBrushWidth: a.painter.worldBrushWidth(),
    scales: g ? g.children.map((c) => +c.scale.x.toFixed(4)) : [],
  };
});
const during = await readCursor();

// 恢复正常尺寸：旧的巨大缩放不允许残留
await page.setViewportSize({ width: 900, height: 760 });
await page.waitForTimeout(400);
const after = await readCursor();

const MAX_SCALE = 0.17; // halo 的上限；ring/dot 更小
const checks = {
  viewportWasTiny: tiny.clientH <= 5,
  wppStable: during.worldPerPixel < 0.02 && after.worldPerPixel < 0.02,
  brushWidthStable: Math.abs(during.worldBrushWidth - after.worldBrushWidth) < 1e-6,
  cursorNotHuge: [...during.scales, ...after.scales].every((s) => s <= MAX_SCALE),
  noErrors: errors.length === 0,
};
console.log(JSON.stringify({ tiny, during, after, checks, errors }, null, 2));
if (Object.values(checks).some((v) => !v)) process.exitCode = 1;
await browser.close();
