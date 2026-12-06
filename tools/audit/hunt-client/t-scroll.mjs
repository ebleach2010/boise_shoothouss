// Can the in-menu panels be scrolled by touch on a phone-sized screen? (body has touch-action:none)
import { launch, mk, wait, log, shot } from './lib.mjs';
const browser = await launch();
for (const vp of [{ width: 844, height: 390 }, { width: 667, height: 375 }]) {
  const b = await mk(browser, 'P', { viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2, quality: 'low' });
  const cdp = await b.__ctx.newCDPSession(b);
  const swipe = async (x, y0, y1) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0, id: 1 }] }); for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / 10, id: 1 }] }); await b.waitForTimeout(16); } await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x, y: y1, id: 1 }] }); await b.waitForTimeout(500); };
  for (const [btn, name] of [['SETTINGS', 'settings'], ['HOW TO PLAY', 'howto']]) {
    await b.locator(`text=${btn}`).tap(); await b.waitForTimeout(300);
    const m = await b.evaluate(() => { const c = document.querySelector('.overlay .card'); const r = c.getBoundingClientRect(); const btn = c.querySelector('.btn.primary').getBoundingClientRect(); return { cardTop: Math.round(r.top), cardBottom: Math.round(r.bottom), scrollH: c.scrollHeight, clientH: c.clientHeight, closeBtnBottom: Math.round(btn.bottom), closeBtnTop: Math.round(btn.top), vh: innerHeight, leftText: Math.round(r.left + 40) }; });
    await swipe(m.leftText, m.cardBottom - 60, m.cardTop + 40);
    const st1 = await b.evaluate(() => document.querySelector('.overlay .card').scrollTop);
    // control: same swipe with touch-action:none removed from html/body
    await b.evaluate(() => { document.querySelector('.overlay .card').scrollTop = 0; document.documentElement.style.touchAction = 'auto'; document.body.style.touchAction = 'auto'; });
    await swipe(m.leftText, m.cardBottom - 60, m.cardTop + 40);
    const st2 = await b.evaluate(() => document.querySelector('.overlay .card').scrollTop);
    await b.evaluate(() => { document.documentElement.style.touchAction = ''; document.body.style.touchAction = ''; document.querySelector('.overlay .card').scrollTop = 0; });
    log(`${vp.width}x${vp.height} ${name}:`, m, `needs scroll=${m.scrollH > m.clientH}; close button fully visible=${m.closeBtnBottom <= m.cardBottom}; scrollTop after touch swipe=${st1}; control with touch-action:auto on html/body=${st2}`);
    await shot(b, `t-scroll-${name}-${vp.width}x${vp.height}`);
    await b.evaluate(() => document.querySelector('.overlay').click()); await b.waitForTimeout(200);
  }
  await b.__ctx.close();
}
await browser.close();
