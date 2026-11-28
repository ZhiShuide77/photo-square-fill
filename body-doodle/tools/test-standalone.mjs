import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1000, height: 760 } });
const logs = [];
p.on('pageerror', (e) => logs.push('[err] ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') logs.push('[console] ' + m.text()); });
const file = pathToFileURL(path.resolve('body-doodle-standalone.html')).href;
await p.goto(file, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 80; i++) { if (await p.evaluate(() => !!window.__app?.ready)) break; await p.waitForTimeout(250); }
await p.waitForTimeout(700);
const st = await p.evaluate(() => ({ ready: !!window.__app?.ready, tris: window.__app?.parts?.[0]?.mesh?.geometry?.index?.count/3 }));
await p.screenshot({ path: 'shots/standalone.png' });
console.log(JSON.stringify({ st, logs }));
await b.close();
