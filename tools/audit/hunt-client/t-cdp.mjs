import { launch, mk, wait, log } from './lib.mjs';
const browser = await launch();
const b = await mk(browser, 'P', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, quality: 'low' });
const cdp = await b.__ctx.newCDPSession(b);
await b.evaluate(() => { window.__pe = []; for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture']) window.addEventListener(t, (e) => window.__pe.push(`${t}#${e.pointerId}@${Math.round(e.clientX)},${Math.round(e.clientY)}`), true); });
const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
await send('touchStart', [{ x: 100, y: 100, id: 1 }]);
await send('touchStart', [{ x: 100, y: 100, id: 1 }, { x: 300, y: 100, id: 2 }]);
await send('touchMove', [{ x: 110, y: 100, id: 1 }, { x: 310, y: 100, id: 2 }]);
log('after 2 starts + move', await b.evaluate(() => window.__pe.splice(0)));
// variant A: touchMove with only id 1
let err = null; await send('touchMove', [{ x: 110, y: 100, id: 1 }]).catch((e) => { err = e.message; });
log('touchMove with id1 only ->', err, await b.evaluate(() => window.__pe.splice(0)));
err = null; await send('touchEnd', [{ x: 310, y: 100, id: 2 }]).catch((e) => { err = e.message; });
log('touchEnd listing id2 ->', err, await b.evaluate(() => window.__pe.splice(0)));
err = null; await send('touchEnd', []).catch((e) => { err = e.message; });
log('touchEnd [] ->', err, await b.evaluate(() => window.__pe.splice(0)));
await browser.close();
