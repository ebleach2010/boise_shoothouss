import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire('/opt/node-tools/node_modules/')('playwright');
const map = JSON.parse(fs.readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8'));
const browser = await chromium.launch(); const page = await browser.newPage(); page.on('pageerror', (e) => console.error('PAGEERROR', e.message));
await page.setContent('<!doctype html><html><body></body></html>');
await page.addScriptTag({ path: new URL('./jolt-browser.bundle.js', import.meta.url).pathname, type: 'module' }); await page.waitForFunction(() => typeof window.runJoltParity === 'function', null, { timeout: 30000 });
console.log(JSON.stringify(await page.evaluate((m) => window.runJoltParity(m), map))); await browser.close();
