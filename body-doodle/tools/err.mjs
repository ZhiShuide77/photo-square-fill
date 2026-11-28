import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage();
p.on('console', (m) => console.log('[' + m.type() + ']', m.text()));
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
await p.goto('http://127.0.0.1:4180/index.html?t=' + Date.now(), { waitUntil: 'networkidle' });
await p.waitForTimeout(3000);
console.log('ready:', await p.evaluate(() => !!window.__app?.ready));
await b.close();
