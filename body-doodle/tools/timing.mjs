import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1200, height: 860 } });
const t0 = Date.now();
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'domcontentloaded' });
const tDom = Date.now() - t0;
await p.waitForFunction(() => window.__app?.ready, { timeout: 60000 });
const tReady = Date.now() - t0;
const nav = await p.evaluate(() => {
  const n = performance.getEntriesByType('navigation')[0];
  return { domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), transfer: Math.round(n.transferSize/1024) };
});
console.log(JSON.stringify({ tDom, tReady, nav }));
await b.close();
