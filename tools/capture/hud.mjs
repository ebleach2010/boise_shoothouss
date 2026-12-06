// HUD kit screenshots and regression checks. Opens the HUD gallery (client/hud.html) in headless Chromium and writes, under <outDir>:
//   sheets/<night|flash>/<group>.png   every state of one component group, over a night street and over a muzzle flash
//   tiles/<group>-<state>.png          each state alone (skip with --no-tiles)
//   full/<W>x<H>[-touch]/<scene>[-worst].png        the kit composed over the stand-in for the existing HUD, drawn as the game draws it
//   full/.../<scene>[-worst]-boxes.png              the same with old boxes outlined pink, kit boxes cyan and any overlap painted red
//   report.json                        overlap table, text fit and contrast, button sizes and keyboard walk, menu key checks, re-render counts, animated properties
// Sizes: 1280x720, 1024x642, 800x450 and 844x390 touch with safe-area insets of 47 / 47 / 21 px (left / right / bottom).
// "worst" is the old HUD at its fullest: five kill-feed rows of 14-character names, the growth banner, the click hint and every prompt the mode can stack.
//   node tools/capture/hud.mjs <outDir> [--only=group,group] [--scenes=foot,shop] [--no-tiles] [--no-sheets] [--no-full]
// The gallery must be reachable at HUD_URL (default http://localhost:5333/hud.html). If nothing answers there, this
// starts "npx vite --port 5333" in client/ for the run and stops it again afterwards. Exit code 1 if any check fails.
// There is no DOM environment under vitest in this repo, so every regression check for the kit lives here.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; }, has = (n) => process.argv.includes('--' + n);
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'test-results/hud';
const only = arg('only', '') ? arg('only', '').split(',') : null, URL_ = process.env.HUD_URL ?? 'http://localhost:5333/hud.html';
const SCENES = (arg('scenes', '') || 'foot,hurt,bandage,legacy,shop,crate,deploy,vehicle,heli,lowrotor,gunner,replay,debug,all').split(',');
const SIZES = [{ w: 1280, h: 720 }, { w: 1024, h: 642 }, { w: 800, h: 450 }, { w: 844, h: 390, touch: true, insets: { top: 0, left: 47, right: 47, bottom: 21 } }];
const short = (s) => !!s.touch || s.h <= 520;
// Overlaps that are meant: [kit box starts with, old box, why, at which sizes]. Anything else that overlaps fails the run.
const ALLOW = [
  ['side: hk-shop', 'old: crosshair', 'the counter menu is modal: on a window 520 px high or less, and on a phone, it takes the middle of the screen', short],
];
// Text that is cut on purpose in a composition: [class, scene, at which sizes, why]. Anything else that is cut fails the run.
const CUT = [
  ['hk-fx-l', 'shop', (s) => !!s.touch, 'beside an open menu a phone leaves the effects a 150 px column: a long effect name ends in an ellipsis'],
  ['hk-tel', 'debug', short, 'the telemetry table shows the rows that fit above the prompts on a short window'],
];
// The "all" scene mounts things that never share a screen (crate card, disarm notice, deploy prompt, every effect at once).
// It is there to look at; its overlaps are listed in the report as stress, not counted as failures.
const STRESS = ['all'];
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
dir();

const up = async () => { try { return (await fetch(URL_)).ok; } catch { return false; } };
let vite = null;
if (!(await up())) {
  const port = new URL(URL_).port || '5333';
  vite = spawn('npx', ['vite', '--port', port, '--strictPort'], { cwd: path.join(here, '../../client'), stdio: 'ignore', detached: true });
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await up())) { try { process.kill(-vite.pid); } catch { /* already gone */ } console.log('could not start the gallery at', URL_); process.exit(1); }
  console.log('started vite for this run');
}
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const report = { when: new Date().toISOString(), url: URL_, chromium: browser.version(), sheets: [], tiles: 0, full: [], overlaps: [], allowed: [], stress: [], hidden: [], cut: [], text: {}, audit: {}, keyboard: {}, shop: {}, lab: {}, probe: [], motion: {}, checks: [], errors: [] };
let failed = 0; const fail = (msg) => { failed++; console.log('FAIL', msg); };
const want = (group, list) => { for (const [what, ok, got] of list) { report.checks.push({ group, what, ok: !!ok }); console.log(group.padEnd(5), ok ? 'ok  ' : 'FAIL', what, ok || got === undefined ? '' : '- got ' + JSON.stringify(got).slice(0, 300)); if (!ok) failed++; } };
// The dev server pushes a reload to every open page when anyone saves a file under client/ or shared/, which would kill a
// check half way: the page never gets its hot-reload socket. Each job still gets three tries.
const noReload = () => { const W = window.WebSocket; const P = function (u, p) { if (p === 'vite-hmr' || (Array.isArray(p) && p.includes('vite-hmr'))) return { addEventListener() {}, removeEventListener() {}, send() {}, close() {}, readyState: 0 }; return new W(u, p); }; P.prototype = W.prototype; window.WebSocket = P; };
const context = async (o) => { const c = await browser.newContext({ deviceScaleFactor: 1, ...o }); await c.addInitScript(noReload); return c; };
const open = async (ctx, query, fn, prep) => {
  for (let attempt = 1; ; attempt++) {
    const p = await ctx.newPage(), seen = []; p.on('pageerror', (e) => seen.push(`${query}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') seen.push(`${query}: console: ${m.text().slice(0, 200)}`); });
    try {
      if (prep) await prep(p);
      await p.goto(URL_ + query); await p.waitForFunction(() => window.__hud?.ready === true, null, { timeout: 60000 });
      const r = await fn(p); report.errors.push(...seen); return r;
    } catch (e) { if (attempt >= 3) throw e; console.log('  retry', query, '-', String(e.message ?? e).split('\n')[0].slice(0, 140)); } finally { await p.close().catch(() => {}); }
  }
};
try {
  // ---- every state, grouped ----------------------------------------------------------------------------------
  // The gallery scrolls inside a fixed box (the game's own stylesheet pins html and body); let it flow so a whole group fits one picture.
  const FLOW = 'html, body { height: auto !important; overflow: visible !important; } #root, #gal { position: static !important; overflow: visible !important; }';
  const gal = await context({ viewport: { width: 1400, height: 900 } });
  const groups = (await open(gal, '?only=none', (p) => p.evaluate(() => window.__hud.groups))).filter((g) => !only || only.includes(g.id));
  if (!has('no-sheets')) for (const bg of ['night', 'flash']) for (const g of groups) {
    await open(gal, `?only=${g.id}&bg=${bg}`, async (p) => {
      await p.addStyleTag({ content: FLOW }); const file = path.join(dir('sheets', bg), g.id + '.png');
      await p.locator(`section[data-group="${g.id}"]`).screenshot({ path: file }); report.sheets.push(file);
      if (bg === 'night' && !has('no-tiles')) for (const t of g.tiles) { await p.locator(`[data-tile="${g.id}-${t}"] .stage`).screenshot({ path: path.join(dir('tiles'), `${g.id}-${t}.png`) }); report.tiles++; }
    });
    console.log('sheet', bg, g.id, `${g.tiles.length} states`);
  }

  // ---- every state: does the text fit, is it big enough, can it be read over a white flash, do the words say what they should ----
  if (!only) {
    // [what, selector, painted underneath, stop at]. 4.5 : 1 is the bar; white underneath is a muzzle flash filling the screen.
    const RATIOS = [
      ['health figures, overshield number and bleed tag on the green fill', '.hk-hp-n, .hk-hp-plus, .hk-hp-drip', '#4fe07a', '.hk-hp-txt'], ['the same over white', '.hk-hp-n, .hk-hp-plus, .hk-hp-drip', '#ffffff', '.hk-hp-txt'],
      ['low-rotor alarm', '.hk-alarm', '#ffffff'], ['vehicle and helicopter switches, on and off', '.hk-tog b, .hk-tog .hk-tog-l', '#ffffff', '.hk-tog'], ['hotbar names: full, selected, cooling down, used up, EMPTY', '.hk-slot-n, .hk-slot-none', '#ffffff', '.hk-slot'],
      ['bandage hint, with and without a bandage', '.hk-wound-hint', '#ffffff'], ['menu rows that cannot be bought', '.hk-shop-row.is-no .hk-shop-name b, .hk-shop-row.is-no .hk-shop-fx, .hk-shop-row.is-no .hk-shop-bad, .hk-shop-row.is-no .hk-shop-price', '#ffffff'],
      ['menu status line', '.hk-shop-foot', '#ffffff'], ['effect chips', '.hk-fx-l, .hk-fx-n, .hk-fx-t', '#ffffff'], ['crate rarity tag', '.hk-crate-r', '#ffffff'], ['seat badge', '.hk-seat b, .hk-seat i, .hk-seat em', '#ffffff'], ['telemetry cells', '.hk-tel th, .hk-tel td', '#ffffff'],
    ];
    const t = await open(gal, '?', (p) => p.evaluate((RATIOS) => {
      const H = window.__hud, T = (t) => document.querySelector(`[data-tile="${t}"]`), rc = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
      const words = (t) => (T(t)?.querySelector('.hk')?.innerText ?? '').replace(/\s+/g, ' ').trim(), keys = (t) => [...(T(t)?.querySelectorAll('.hk-k') ?? [])].map((k) => k.textContent);
      const low = T('heli-touch-low');
      return {
        clipped: H.clipped(), small: H.small(9),
        ratios: RATIOS.map(([what, sel, under, stop]) => { const v = H.ratio(sel, under, stop).sort((a, b) => a.ratio - b.ratio); return { what, n: v.length, worst: v[0] ?? null }; }),
        fg: Object.fromEntries(['steady', 'slow', '30', '240', '3600', 'empty'].map((k) => [k, H.fgProbe('debug-fg-' + k)])),
        low: low && { alarm: rc(low.querySelector('.hk-alarm')), speed: rc(low.querySelector('.r-spd')), body: rc(low.querySelector('.hk-body')), alt: rc(low.querySelector('.r-alt')), climb: rc(low.querySelector('.r-vs')), assist: rc(low.querySelector('.hk-assist')), assistTag: low.querySelector('.hk-assist')?.tagName },
        togs: [...(T('vehicle-touch')?.querySelectorAll('.hk-tog') ?? [])].map((x) => x.innerText.replace(/\s+/g, ' ').trim()), heliTog: (T('heli-touch')?.querySelector('.hk-assist')?.innerText ?? '').replace(/\s+/g, ' ').trim(),
        keys: { seat: keys('seat-pilot-free'), deploy: keys('deploy-clear'), heli: keys('heli-hover'), seatKey: keys('seat-key'), deployKey: keys('deploy-key') },
        words: { wound: words('wound-minor'), woundHold: words('wound-hold'), woundTouch: words('wound-touch'), woundNone: words('wound-none'), lowRotor: words('heli-low-rotor'), spool: words('heli-spool'), slowing: words('heli-slowing') },
        hp: { last: T('health-last')?.querySelector('.hk-hp-n')?.textContent, zero: T('health-zero')?.querySelector('.hk-hp-n')?.textContent },
        drops: { minor: T('health-bleed-minor')?.querySelectorAll('.hk-hp-drip svg').length, major: T('health-bleed-major')?.querySelectorAll('.hk-hp-drip svg').length, majorCls: T('health-bleed-major')?.querySelector('.hk-hp')?.className, minorCls: T('health-bleed-minor')?.querySelector('.hk-hp')?.className },
      };
    }, RATIOS));
    report.text = t; const apart = (a, b) => !!a && !!b && a.w > 0 && b.w > 0 && (a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5);
    for (const c of t.clipped) fail(`text does not fit its box: ${c.tile} .${c.cls} "${c.text}" (${c.over} px over)`);
    for (const c of t.small) fail(`type under 9 px: ${c.tile} .${c.cls} "${c.text}" ${c.px} px`);
    for (const r of t.ratios) { console.log('text ', (r.worst?.ratio ?? 0) >= 4.5 ? 'ok  ' : 'FAIL', `contrast, ${r.what}: ${r.n} checked, lowest ${r.worst?.ratio} : 1 (${r.worst?.tile} "${r.worst?.text}")`); if (!((r.worst?.ratio ?? 0) >= 4.5)) failed++; }
    want('text', [
      ['nothing in the gallery is cut off', t.clipped.length === 0, t.clipped.length], ['nothing in the gallery is set under 9 px', t.small.length === 0, t.small.length],
      ['frame graph: a steady run draws up to the right edge', t.fg.steady && t.fg.steady.last !== t.fg.empty.last && t.fg.steady.last === t.fg.steady.first, t.fg],
      ['frame graph: the newest sample is the last column with 30, 240 and 3600 samples (each ends in a red hitch)', ['slow', '30', '240', '3600'].every((k) => t.fg[k]?.last === '255,77,94'), t.fg],
      ['phone helicopter strip in low rotor: SPEED and BODY are still shown, clear of the alarm', apart(t.low?.alarm, t.low?.speed) && apart(t.low?.alarm, t.low?.body) && apart(t.low?.alarm, t.low?.alt) && apart(t.low?.alarm, t.low?.climb), t.low],
      ['phone helicopter strip: hover assist is a button of 44 px or more', t.low?.assistTag === 'BUTTON' && t.low.assist.w >= 44 && t.low.assist.h >= 44, t.low],
      ['phone vehicle strip: every switch carries its name', /ENGINE/.test(t.togs[0]) && /LIGHTS/.test(t.togs[1]) && /BRAKE/.test(t.togs[2]) && /HOVER/.test(t.heliTog), [t.togs, t.heliTog]],
      ['no key hint is shown for seat switch, put-away or hover assist unless the game passes its binding', t.keys.seat.length === 0 && t.keys.heli.length === 0 && t.keys.deploy.join() === '[CLICK]', t.keys],
      ['a binding that is passed is shown', t.keys.seatKey.join() === '[V]' && t.keys.deployKey.includes('[Z]'), t.keys],
      ['bandage hint says press, not hold, unless asked', !/HOLD/.test(t.words.wound) && /\[B\] BANDAGE · 2 LEFT/.test(t.words.wound) && /HOLD \[B\]/.test(t.words.woundHold) && /TAP BANDAGE/.test(t.words.woundTouch) && /NO BANDAGE · FIND ONE/.test(t.words.woundNone), t.words],
      ['rotor wording: LOW ROTOR and NO LIFT below the lift mark, SPOOLING on the way up, SLOWING on the way down', /LOW ROTOR/.test(t.words.lowRotor) && /NO LIFT/.test(t.words.lowRotor) && /SPOOLING/.test(t.words.spool) && /SLOWING/.test(t.words.slowing), t.words],
      ['0.1 hp reads 1, 0 hp reads 0', /^1 \//.test(t.hp.last ?? '') && /^0 \//.test(t.hp.zero ?? ''), t.hp],
      ['major bleeding differs from minor by more than a drop: its own class, two drops', t.drops.minor === 1 && t.drops.major === 2 && /is-major/.test(t.drops.majorCls ?? '') && !/is-major/.test(t.drops.minorCls ?? ''), t.drops],
    ]);
  }
  await gal.close();

  // ---- the kit over the old HUD, four sizes --------------------------------------------------------------------
  const ctxFor = async (s) => {
    const ctx = await context({ viewport: { width: s.w, height: s.h }, hasTouch: !!s.touch });
    // a phone's notch and home bar: Chromium takes safe-area insets over the devtools protocol, per page
    const prep = s.insets ? async (p) => { const c = await ctx.newCDPSession(p); await c.send('Emulation.setSafeAreaInsetsOverride', { insets: s.insets }); } : null;
    return { ctx, prep, tag: `${s.w}x${s.h}${s.touch ? '-touch' : ''}`, q: s.touch ? '&touch=1' : '' };
  };
  if (!has('no-full')) for (const s of SIZES) {
    const { ctx, prep, tag, q } = await ctxFor(s); let hitsHere = 0;
    for (const scene of SCENES) {
      for (const worst of [0, 1]) {
        const r = await open(ctx, `?view=full&scene=${scene}&boxes=1${q}${worst ? '&worst=1' : ''}`, async (p) => {
          await p.evaluate(() => new Promise((done) => { dispatchEvent(new Event('resize')); requestAnimationFrame(() => done()); }));   // redraw the marks now that everything is mounted
          const r = await p.evaluate(() => { const c = window.__hud.check(); return { size: c.size, old: c.old, kit: c.kit, hits: c.hits, off: c.off, hidden: c.hidden, clipped: window.__hud.clipped(), small: window.__hud.small(9) }; });
          const file = path.join(dir('full', tag), `${scene}${worst ? '-worst' : ''}-boxes.png`); await p.screenshot({ path: file }); report.full.push(file); return r;
        }, prep);
        const stress = STRESS.includes(scene), at = `${tag} ${scene}${worst ? ' (worst case)' : ''}`;
        for (const h of r.hits) {
          const why = ALLOW.find(([k, o, , when]) => when(s) && ((h.a.startsWith(k) && h.b === o) || (h.b.startsWith(k) && h.a === o))), row = { size: tag, scene, worst: !!worst, ...h, ...(why ? { why: why[2] } : {}) };
          if (stress) report.stress.push(row); else if (why) report.allowed.push(row); else { report.overlaps.push(row); hitsHere++; fail(`overlap ${at}: ${h.a} x ${h.b} ${h.w}x${h.h} at ${h.x},${h.y}`); }
        }
        if (stress) continue;
        for (const b of r.off) fail(`off screen ${at}: ${b.n} at ${b.x},${b.y} ${b.w}x${b.h}`);
        if (r.hidden.length) report.hidden.push({ size: tag, scene, worst: !!worst, parts: r.hidden });
        for (const c of r.clipped) { const why = CUT.find(([cls, sc, when]) => c.cls === cls && scene === sc && when(s)); if (why) report.cut.push({ size: tag, scene, worst: !!worst, ...c, why: why[3] }); else fail(`text does not fit its box, ${at}: .${c.cls} "${c.text}" (${c.over} px over)`); }
        for (const c of r.small) fail(`type under 9 px, ${at}: .${c.cls} "${c.text}" ${c.px} px`);
      }
      for (const [bg, worst] of [['night', 0], ['night', 1], ...(['foot', 'hurt', 'vehicle', 'heli', 'shop'].includes(scene) ? [['flash', 0]] : [])]) {
        const file = path.join(dir('full', tag), `${scene}${worst ? '-worst' : ''}${bg === 'flash' ? '-flash' : ''}.png`);
        await open(ctx, `?view=full&scene=${scene}&old=real&bg=${bg}${q}${worst ? '&worst=1' : ''}`, (p) => p.screenshot({ path: file }), prep); report.full.push(file);
      }
    }
    console.log('full', tag, `${SCENES.length} scenes x 2 (typical and worst-case old HUD)`, hitsHere ? `${hitsHere} OVERLAPS` : 'no overlaps');
    await ctx.close();
  }
  { // what the kit's stylesheet switches off in the old HUD, said out loud
    const seen = new Map(); for (const h of report.hidden) { const k = `${h.size} ${h.scene}`; seen.set(k, new Set([...(seen.get(k) ?? []), ...h.parts])); }
    for (const [k, v] of seen) console.log('hides', k + ':', [...v].join(', '));
    for (const k of new Set(report.cut.map((c) => `${c.size} ${c.scene}: .${c.cls} "${c.text}" - ${c.why}`))) console.log('cut  ', k);
  }

  // ---- buttons: size, name, keyboard ---------------------------------------------------------------------------
  for (const s of [SIZES[0], SIZES[3]]) {
    const { ctx, prep, tag, q } = await ctxFor(s);
    const a = await open(ctx, `?view=audit${q}`, async (p) => {
      await p.screenshot({ path: path.join(dir(), `audit-${tag}.png`) });
      const a = await p.evaluate(() => window.__hud.audit());
      // walk the page with Tab, then with the arrow keys inside the radio group, and note every kit button that took focus
      const reached = new Set(), mark = async () => { const i = await p.evaluate(() => [...document.querySelectorAll('.hk button, button.hk')].indexOf(document.activeElement)); if (i >= 0) reached.add(i); return i; };
      for (let i = 0; i < a.buttons.length + 4; i++) { await p.keyboard.press('Tab'); const at = await mark(); if (at >= 0 && a.buttons[at].role === 'radio') for (let k = 0; k < 3; k++) { await p.keyboard.press('ArrowDown'); await mark(); } }
      return { ...a, unreachable: a.buttons.filter((_, i) => !reached.has(i)).map((b) => b.name), reached: reached.size };
    }, prep);
    report.audit[tag] = a; const small = s.touch ? a.buttons.filter((b) => b.w < 44 || b.h < 44) : [], unnamed = a.buttons.filter((b) => !b.name);
    console.log('audit', tag, `${a.buttons.length} buttons, ${a.reached} reached by keyboard,`, s.touch ? `smallest ${Math.min(...a.buttons.map((b) => b.w))} x ${Math.min(...a.buttons.map((b) => b.h))} px,` : '', `${a.roots} kit roots, ${a.notTabular.length} without tabular figures`);
    for (const b of small) fail(`touch target under 44 px: ${b.cls} "${b.name}" ${b.w}x${b.h}`); for (const n of a.unreachable) fail(`not reachable by keyboard (${tag}): ${n}`);
    if (unnamed.length) fail(`${unnamed.length} button(s) without a name (${tag})`); if (a.notTabular.length) fail(`no tabular figures on: ${a.notTabular.join(', ')}`);
    if (!a.buttons.some((b) => /hover assist/i.test(b.name))) fail(`the hover-assist button is not in the audit (${tag})`);
    await ctx.close();
  }

  // ---- the counter menu by keyboard, mouse and finger; closing when the player walks off --------------------------
  const state = (p) => p.evaluate(() => {
    const rows = [...document.querySelectorAll('.hk-shop-row')], a = document.activeElement, box = document.querySelector('.hk-shop');
    return { open: !!box, sel: rows.findIndex((r) => r.classList.contains('is-sel')), focus: rows.includes(a) ? rows.indexOf(a) : a?.classList.contains('hk-shop-x') ? 'x' : a?.id || a?.tagName || '', foot: document.querySelector('.hk-shop-foot')?.textContent ?? '', far: !!document.querySelector('.hk-shop.is-far'),
      modal: box?.getAttribute('aria-modal') ?? '', role: box?.getAttribute('role') ?? '', log: [...window.__hud.log], game: [...window.__hud.gameKeys], leaked: window.__leak ?? 0, text: document.getElementById('lab-text')?.value ?? '' };
  });
  {
    const d = await ctxFor(SIZES[0]), keys = await open(d.ctx, '?view=full&scene=shop', async (p) => {
      await p.evaluate(() => { window.__leak = 0; window.addEventListener('keydown', () => { window.__leak++; }); });   // counts keys the menu let through to the game
      const steps = {}; steps.start = await state(p);
      await p.keyboard.press('ArrowDown'); steps.arrowDown = await state(p);
      await p.keyboard.press('Enter'); steps.enterBuysPicked = await state(p);
      await p.keyboard.press('Digit3'); steps.digit3 = await state(p);
      await p.keyboard.press('Digit1'); steps.digit1BagFull = await state(p);
      await p.locator('.hk-shop-row').nth(4).click(); steps.clickRow5 = await state(p);
      await p.evaluate(() => window.__hud.walk(1)); steps.steppedAway = await state(p);
      await p.keyboard.press('Digit2'); steps.digit2WhileFar = await state(p);
      await p.screenshot({ path: path.join(dir(), 'shop-too-far.png') });
      await p.evaluate(() => window.__hud.walk(2)); steps.walkedOff = await state(p);
      await p.keyboard.press('Digit2'); steps.digit2AfterClose = await state(p);
      await p.evaluate(() => window.__hud.walk(0)); await p.keyboard.press('Escape'); steps.escape = await state(p);
      return steps;
    });
    await d.ctx.close();
    const t = await ctxFor(SIZES[3]), tap = await open(t.ctx, '?view=full&scene=shop&touch=1', async (p) => {
      const row = await p.locator('.hk-shop-row').nth(2).boundingBox(); await p.touchscreen.tap(row.x + row.width / 2, row.y + row.height / 2); const afterRow = await state(p);
      const x = await p.locator('.hk-shop-x').boundingBox(); await p.touchscreen.tap(x.x + x.width / 2, x.y + x.height / 2); return { afterRow, afterClose: await state(p), row, close: x };
    }, t.prep);
    await t.ctx.close();
    report.shop = { keys, tap };
    want('shop', [
      ['arrow down moves the pick', keys.start.sel === 0 && keys.arrowDown.sel === 1, keys.arrowDown], ['Enter buys the picked row', keys.enterBuysPicked.log.join() === 'buy energy', keys.enterBuysPicked.log], ['a digit buys that row', keys.digit3.log.at(-1) === 'buy bandage', keys.digit3.log],
      ['a full bag is refused in words, nothing bought', /BAG FULL/.test(keys.digit1BagFull.foot) && keys.digit1BagFull.log.length === 2, keys.digit1BagFull], ['a click buys', keys.clickRow5.log.at(-1) === 'buy knife', keys.clickRow5.log],
      ['a successful order clears the last refusal from the status line', !/BAG FULL/.test(keys.clickRow5.foot), keys.clickRow5.foot],
      ['stepping away shows one warning, on the status line', keys.steppedAway.far && keys.steppedAway.open && /TOO FAR/.test(keys.steppedAway.foot), keys.steppedAway], ['too far is refused in words, nothing bought', /TOO FAR · MOVE CLOSER/.test(keys.digit2WhileFar.foot) && keys.digit2WhileFar.log.length === 3, keys.digit2WhileFar],
      ['menu keys never reach the game while it is open', keys.digit2WhileFar.leaked === 0, keys.digit2WhileFar.leaked], ['walking off closes it', !keys.walkedOff.open], ['after it closes the keys go to the game again', keys.digit2AfterClose.leaked === 1 && keys.digit2AfterClose.log.length === 3, keys.digit2AfterClose],
      ['Escape closes it', !keys.escape.open && keys.escape.log.at(-1) === 'close', keys.escape.log], ['a tap buys', tap.afterRow.log.join() === 'buy bandage', tap.afterRow.log], ['a tap on the close button closes it', !tap.afterClose.open],
    ]);
  }

  // ---- the counter menu on the regression bench: a text field, a slider and a stand-in for Input.ts beside it ----------
  // The stand-in listens on window like the game does, swallows Tab / Space / the vertical arrows, and records every key it
  // is handed in __hud.gameKeys ("repeat:" in front of auto-repeats).
  {
    const ctx = await context({ viewport: { width: 1280, height: 720 } }), L = {};
    const reset = (p) => p.evaluate(() => { window.__hud.log.length = 0; window.__hud.gameKeys.length = 0; });
    const lab = (p, o) => p.evaluate((o) => window.__hud.lab(o), o);
    const hold = async (p, key, n) => { for (let i = 0; i < n; i++) await p.keyboard.down(key); await p.keyboard.up(key); };   // the second and later keydowns carry repeat: true
    L.keys = await open(ctx, '?view=lab', async (p) => {
      const s = {}; s.start = await state(p);
      await hold(p, 'Digit2', 6); s.heldDigit = await state(p);
      await reset(p); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); s.arrows = await state(p);
      await hold(p, 'Enter', 5); s.heldEnter = await state(p);
      await reset(p); await hold(p, 'KeyE', 5); s.heldE = await state(p);
      await reset(p); for (const k of ['Control+Digit2', 'Alt+Digit2', 'Meta+Digit2', 'Control+KeyE', 'Alt+Enter']) await p.keyboard.press(k); s.chords = await state(p);
      await reset(p); await p.keyboard.press('Space'); s.space = await state(p);
      await reset(p); for (const k of ['KeyW', 'ShiftLeft', 'KeyA', 'Space']) await p.keyboard.press(k); s.walk = await state(p);
      for (const k of ['Digit3', 'ArrowDown', 'ArrowUp', 'Tab', 'Home', 'End', 'KeyE', 'Enter', 'Numpad1']) await p.keyboard.press(k); s.owned = await state(p);
      return s;
    });
    L.typing = await open(ctx, '?view=lab', async (p) => {
      const s = {}; await p.locator('#lab-text').click(); await p.keyboard.type('12e3'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); s.typed = await state(p);
      await p.locator('#lab-range').focus(); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Digit2'); s.slider = { ...(await state(p)), value: await p.locator('#lab-range').inputValue() };   // any form control outside the menu keeps its keys, as in Input.ts
      await p.locator('.hk-shop-row').nth(1).click(); s.click = await state(p);
      await p.keyboard.press('Digit3'); s.digitAfterClick = await state(p);
      return s;
    });
    L.held = await open(ctx, '?view=lab', async (p) => {
      const s = {}; await lab(p, { open: false }); await reset(p);
      await p.keyboard.down('KeyE'); await lab(p, { open: true }); for (let i = 0; i < 3; i++) await p.keyboard.down('KeyE'); s.eHeldFromBefore = await state(p);   // the E that opened the menu, still down
      await p.keyboard.up('KeyE'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('KeyE'); s.eFresh = await state(p);
      await reset(p); await p.keyboard.down('Escape'); s.escDown = await state(p); for (let i = 0; i < 3; i++) await p.keyboard.down('Escape'); s.escHeldAfterClose = await state(p);
      await p.keyboard.up('Escape'); await p.keyboard.press('Escape'); s.escFresh = await state(p);
      await lab(p, { open: true }); await reset(p); await p.keyboard.down('Digit2'); await lab(p, { open: false }); for (let i = 0; i < 3; i++) await p.keyboard.down('Digit2'); s.digitHeldAfterWalkOff = await state(p);
      await p.keyboard.up('Digit2'); await p.keyboard.press('Digit2'); s.digitFresh = await state(p);
      return s;
    });
    L.tab = await open(ctx, '?view=lab', async (p) => {
      const s = { seq: [] }; for (let i = 0; i < 7; i++) { await p.keyboard.press('Tab'); s.seq.push((await state(p)).focus); }
      await p.keyboard.press('Shift+Tab'); s.back = await state(p);
      await p.keyboard.press('Enter'); s.enterOnClose = await state(p);
      await lab(p, { open: true, arrows: false }); await reset(p); await p.keyboard.press('ArrowDown'); s.arrowsOff = await state(p);
      await p.keyboard.press('Tab'); s.tabPicks = await state(p);
      return s;
    });
    L.list = await open(ctx, '?view=lab', async (p) => {
      const inView = () => p.evaluate(() => { const r = document.querySelector('.hk-shop-row.is-sel').getBoundingClientRect(), l = document.querySelector('.hk-shop-list').getBoundingClientRect(); return { ok: r.top >= l.top - 0.5 && r.bottom <= l.bottom + 0.5, scrolls: document.querySelector('.hk-shop-list').scrollHeight > document.querySelector('.hk-shop-list').clientHeight + 1 }; });
      const s = {}; await lab(p, { n: 9, h: 250 }); await p.keyboard.press('End'); s.end = { ...(await state(p)), ...(await inView()) };
      await p.screenshot({ path: path.join(dir(), 'shop-nine-end.png') });
      await p.keyboard.press('Home'); s.home = { ...(await state(p)), ...(await inView()) };
      await p.keyboard.press('Digit9'); s.digit9 = await state(p);
      await lab(p, { n: 6, h: 0 }); await reset(p); await p.keyboard.press('Digit1'); s.refused = await state(p);
      await p.keyboard.press('Digit2'); s.bought = await state(p);
      await lab(p, { notice: 'BOUGHT · ENERGY DRINK', ok: true, seq: 1 }); await p.waitForFunction(() => /BOUGHT/.test(document.querySelector('.hk-shop-foot')?.textContent ?? ''), null, { timeout: 3000 }).catch(() => {}); s.reply = await state(p);   // the reply lands one effect later
      const part = () => p.evaluate(() => ({ hp: document.querySelector('#lab-parts .hk-hp-n')?.textContent ?? '', tel: document.querySelector('#lab-parts .hk-tel td')?.textContent ?? '' }));
      await lab(p, { hp: 0.1 }); s.hpLast = await part(); await lab(p, { hp: 0 }); s.hpZero = await part();
      await lab(p, { digits: 4 }); s.tel4 = await part(); await lab(p, { tel: 1.2347 }); s.tel4b = await part();
      return s;
    });
    await ctx.close(); report.lab = L;
    const k = L.keys, y = L.typing, h = L.held, b = L.tab, l = L.list, none = (g, code) => !g.some((x) => x === code || x === 'repeat:' + code);
    want('menu', [
      ['it is a modal dialog and says so', k.start.role === 'dialog' && k.start.modal === 'true', k.start],
      ['opening it puts the focus on the picked row: one cursor', k.start.sel === 0 && k.start.focus === 0, k.start], ['buying by digit moves the cursor to that row, and the arrows move pick and focus together from there', k.heldDigit.sel === 1 && k.heldDigit.focus === 1 && k.arrows.sel === 3 && k.arrows.focus === 3, k.arrows],
      ['a held digit buys once (six keydowns, five of them auto-repeat)', k.heldDigit.log.join() === 'buy energy', k.heldDigit.log], ['a held Enter buys once', k.heldEnter.log.join() === 'buy cigs', k.heldEnter.log], ['a held E buys once', k.heldE.log.join() === 'buy cigs', k.heldE.log],
      ['auto-repeats of a menu key never reach the game either', none(k.heldDigit.game, 'Digit2') && none(k.heldE.game, 'KeyE'), [k.heldDigit.game, k.heldE.game]],
      ['Ctrl, Alt and Cmd chords buy nothing', k.chords.log.length === 0, k.chords.log], ['Space on the focused row buys nothing, and the game still gets it', k.space.log.length === 0 && k.space.game.join() === 'Space', k.space],
      ['WASD, Shift and Space go on to the game with the menu open', k.walk.game.join() === 'KeyW,ShiftLeft,KeyA,Space' && k.walk.log.length === 0, k.walk.game],
      ['digits, arrows, Tab, Home, End, E and Enter never reach the game', k.owned.game.join() === 'KeyW,ShiftLeft,KeyA,Space', k.owned.game],
      ['typing in a field outside the menu buys nothing, closes nothing and keeps the text', y.typed.text === '12e3' && y.typed.log.length === 0 && y.typed.open, y.typed],
      ['the menu does not pull the focus out of that field', y.typed.focus === 'lab-text', y.typed.focus], ['a click on a row buys it and moves the cursor there', y.click.log.join() === 'buy energy' && y.click.sel === 1 && y.click.focus === 1, y.click],
      ['the keys work again after the click', y.digitAfterClick.log.join() === 'buy energy,buy bandage', y.digitAfterClick.log],
      ['the E that opened the menu, still held, buys nothing', h.eHeldFromBefore.log.length === 0 && !/BAG FULL/.test(h.eHeldFromBefore.foot) && h.eHeldFromBefore.game.join() === 'KeyE', h.eHeldFromBefore],
      ['a fresh E then buys the picked row', h.eFresh.log.join() === 'buy energy', h.eFresh.log],
      ['Esc closes; held on, its repeats do not reach the game', !h.escDown.open && h.escDown.log.join() === 'close' && none(h.escHeldAfterClose.game, 'Escape'), h.escHeldAfterClose],
      ['a fresh Esc after that is the game\'s again', h.escFresh.game.join() === 'Escape', h.escFresh.game],
      ['a digit held while the menu closes does not turn into a weapon switch', h.digitHeldAfterWalkOff.log.join() === 'buy energy' && none(h.digitHeldAfterWalkOff.game, 'Digit2'), h.digitHeldAfterWalkOff], ['a fresh digit after that is the game\'s again', h.digitFresh.game.join() === 'Digit2', h.digitFresh.game],
      ['Tab walks the rows, then the close button, then round again, and never leaves the menu', b.seq.join() === '1,2,3,4,5,x,0', b.seq], ['Shift+Tab walks back', b.back.focus === 'x', b.back.focus], ['Tab never reaches the game (it would open the scoreboard)', none(b.back.game, 'Tab'), b.back.game],
      ['Enter on the close button closes', !b.enterOnClose.open && b.enterOnClose.log.at(-1) === 'close', b.enterOnClose],
      ['arrows={false}: the arrows are the game\'s and the pick stays', b.arrowsOff.sel === 0 && b.arrowsOff.game.join() === 'ArrowDown' && /TAB/.test(b.arrowsOff.foot), b.arrowsOff], ['arrows={false}: Tab still moves the pick', b.tabPicks.sel === 1 && b.tabPicks.focus === 1, b.tabPicks],
      ['keys aimed at a slider outside the menu stay with the slider', y.slider.sel === 0 && y.slider.log.length === 0 && y.slider.value === '4', y.slider],
      ['nine rows in a short menu: End scrolls the picked row into view', l.end.sel === 8 && l.end.ok && l.end.scrolls, l.end], ['and Home scrolls back', l.home.sel === 0 && l.home.ok, l.home], ['the ninth row has a key', l.digit9.log.at(-1) === 'buy kit', l.digit9.log],
      ['a refusal is on the status line', /BAG FULL · 2 IS THE LIMIT/.test(l.refused.foot) && l.refused.log.length === 0, l.refused.foot], ['the next successful order takes it off', l.bought.log.join() === 'buy energy' && !/BAG FULL/.test(l.bought.foot), l.bought.foot],
      ['the server\'s reply shows on the same line', /BOUGHT · ENERGY DRINK/.test(l.reply.foot), l.reply.foot],
      ['health: 0.1 hp reads 1, never 0', /^1 \//.test(l.hpLast.hp), l.hpLast], ['health: 0 hp reads 0', /^0 \//.test(l.hpZero.hp), l.hpZero],
      ['telemetry at four decimals shows four and follows a change in the fourth', l.tel4.tel === '1.2346' && l.tel4b.tel === '1.2347', [l.tel4, l.tel4b]],
    ]);
  }

  // ---- re-renders -----------------------------------------------------------------------------------------------
  {
    const ctx = await context({ viewport: { width: 1280, height: 900 } });
    report.probe = await open(ctx, '?view=probe', async (p) => { await p.screenshot({ path: path.join(dir(), 'probe.png') }); return p.evaluate(() => window.__hud.probe); });
    console.log('component'.padEnd(16), 'mount'.padStart(6), 'extra/30 same'.padStart(14), 'extra/1 change'.padStart(15), '  (every handler is a fresh inline closure on every parent render)');
    for (const r of report.probe) { console.log(r.name.padEnd(16), String(r.mount).padStart(6), String(r.extraOnSameProps).padStart(14), String(r.extraOnChange).padStart(15)); if (r.extraOnSameProps) fail(`${r.name} re-rendered ${r.extraOnSameProps} time(s) with equal props`); if (!r.extraOnChange) fail(`${r.name} did not render after a real change`); }
    await ctx.close();
  }

  // ---- motion: which properties move, and what is left when the player asks for less ---------------------------------
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const ctx = await context({ viewport: { width: 1400, height: 900 }, reducedMotion });
    const m = await open(ctx, '?live=1', (p) => p.evaluate(() => {
      const props = new Set(), names = new Set(), moving = new Set(), endless = new Set(); let n = 0;
      for (const a of document.getAnimations()) {
        const el = a.effect?.target; if (!el || !el.closest('.hk')) continue; n++; const name = a.animationName ?? 'transition'; names.add(name);
        const keys = new Set(); for (const k of a.effect.getKeyframes()) for (const key of Object.keys(k)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(key)) keys.add(key);
        for (const k of keys) props.add(k); if (keys.has('transform')) moving.add(name); if (a.effect.getComputedTiming().iterations === Infinity) endless.add(name);
      }
      // transitions are declared, not running: read them from the computed style of every kit element
      const trans = new Set(); for (const el of document.querySelectorAll('.hk, .hk *')) { const s = getComputedStyle(el); if (s.transitionDuration.split(',').some((d) => parseFloat(d) > 0)) for (const t of s.transitionProperty.split(',')) trans.add(t.trim()); }
      return { running: n, animated: [...props].sort(), names: [...names].sort(), moving: [...moving].sort(), endless: [...endless].sort(), transitions: [...trans].sort() };
    }));
    report.motion[reducedMotion] = m; const bad = [...m.animated, ...m.transitions].filter((x) => x !== 'transform' && x !== 'opacity');
    console.log('motion', reducedMotion.padEnd(13), `${m.running} animations running; keyframes animate: ${m.animated.join(', ') || 'nothing'}; transitions on: ${m.transitions.join(', ') || 'nothing'}; moving: ${m.moving.join(', ') || 'none'}; endless: ${m.endless.join(', ') || 'none'}`);
    if (bad.length) fail(`animates something other than transform / opacity (${reducedMotion}): ${[...new Set(bad)].join(', ')}`);
    if (reducedMotion === 'reduce' && (m.moving.length || m.endless.length || m.transitions.length)) fail(`reduced motion still has movement: ${[...m.moving, ...m.endless, ...m.transitions].join(', ')}`);
    await ctx.close();
  }
  if (report.errors.length) { failed += report.errors.length; console.log('page errors:'); for (const e of [...new Set(report.errors)]) console.log('  ', e); }
} catch (e) { failed++; console.log('CAPTURE FAILED', String(e.stack ?? e).split('\n').slice(0, 4).join('\n')); } finally {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  await browser.close(); if (vite) { try { process.kill(-vite.pid); } catch { /* already gone */ } }
}
const passed = report.checks.filter((c) => c.ok).length;
console.log(`${report.sheets.length} sheets, ${report.tiles} tiles, ${report.full.length} compositions in ${out}; ${report.overlaps.length} overlap(s), ${report.allowed.length} allowed by design, ${report.stress.length} in the stress scene; ${passed} of ${report.checks.length} named checks passed; ${failed ? failed + ' FAILURE(S)' : 'all checks passed'}`);
process.exit(failed ? 1 : 0);
