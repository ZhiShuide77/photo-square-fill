import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';import path from 'node:path';
const b=await chromium.launch({channel:'chrome'});const p=await b.newPage();
p.on('pageerror',e=>console.log('[pageerror]',e.message));
p.on('console',m=>console.log('['+m.type()+']',m.text().slice(0,200)));
await p.goto(pathToFileURL(path.resolve('body-doodle-standalone.html')).href,{waitUntil:'domcontentloaded'});
await p.waitForTimeout(4000);
console.log('ready',await p.evaluate(()=>!!window.__app?.ready));
await b.close();
