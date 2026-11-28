import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' });

// 桌面
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto('http://127.0.0.1:4180/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__app?.ready, { timeout: 15000 });
await page.waitForTimeout(800);
await page.screenshot({ path: 'shots/20-desktop.png' });

const perf = await page.evaluate(async () => {
  const t = [];
  let last = performance.now();
  await new Promise((res) => {
    let n = 0;
    const step = () => {
      const now = performance.now();
      t.push(now - last); last = now; n++;
      if (n < 90) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
  t.sort((a, b) => a - b);
  return { medianFrame: +t[Math.floor(t.length / 2)].toFixed(2), p95: +t[Math.floor(t.length * 0.95)].toFixed(2) };
});

// 手机
const m = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
m.on('pageerror', (e) => logs.push(`[m-pageerror] ${e.message}`));
await m.goto('http://127.0.0.1:4180/index.html', { waitUntil: 'networkidle' });
await m.waitForFunction(() => window.__app?.ready, { timeout: 15000 });
await m.waitForTimeout(800);
await m.screenshot({ path: 'shots/21-mobile.png' });
await m.evaluate(() => document.getElementById('panelToggle').click());
await m.waitForTimeout(400);
await m.screenshot({ path: 'shots/22-mobile-panel.png' });

console.log(JSON.stringify({ perf, logs }, null, 2));
await browser.close();
