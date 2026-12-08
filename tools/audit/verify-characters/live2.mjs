// Skeptic live run 2 (production build served by the game server): sneak footstep classification at 60 Hz, and corner peek at 0.30 m on an enterable vs a solid building.
// Run: NODE_PATH=$(npm root -g) node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/live2.mjs   (server on :2623 with DEBUG_HOOKS=1)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const DIR = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters';
const C = JSON.parse(fs.readFileSync(DIR + '/coords.json', 'utf8'));
const URL = process.env.CLIENT_URL ?? 'http://localhost:2623';
const log = (...a) => console.log(...a); const f = (v, d = 3) => +(+v).toFixed(d);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const INIT = () => {
  const FR = (window.__fr = { steps: [] });
  window.__hookSteps = () => { const g = window.__dr.game; for (const p of g.players.values()) { if (p.__hooked) continue; p.__hooked = true; const orig = p.char.onStep; p.char.onStep = () => { FR.steps.push([p.id, p.speed01]); if (orig) orig(); }; } };
  window.__stub = (on) => { const g = window.__dr.game; if (on) { if (!g.__realRender) g.__realRender = g.renderer.render.bind(g.renderer); g.renderer.render = () => {}; } else if (g.__realRender) g.renderer.render = g.__realRender; };
};
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } }); await ctx.addInitScript(INIT); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR: ${e.message}`)); await page.goto(URL); return page; };
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m); const sleep = (p, ms) => p.waitForTimeout(ms);
const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await sleep(a, 1500);
for (const p of [a, b]) await p.evaluate(() => { window.__dr.game.input.enabled = true; window.__hookSteps(); window.__stub(true); });
const you = await a.evaluate(() => window.__dr.game.you);
await send(a, { t: 'dbg', c: 'tp', a: C.open.x, b: C.open.z }); await send(b, { t: 'dbg', c: 'tp', a: C.open.x + 1.5, b: C.open.z }); await sleep(a, 1200);
const steps = async (p) => p.evaluate((id) => { const s = window.__fr.steps.filter((x) => x[0] === id); window.__fr.steps = []; return s.map((x) => x[1]); }, you);
for (const [label, keys] of [['RUN (W)', ['KeyW']], ['SNEAK (Shift+W)', ['ShiftLeft', 'KeyW']]]) {
  await steps(a); await steps(b); for (const k of keys) await a.keyboard.down(k); await sleep(a, 4000); for (const k of keys.slice().reverse()) await a.keyboard.up(k); await sleep(a, 500);
  const sa = await steps(a), sb = await steps(b); const q = (v) => `${v.length} footsteps, ${v.filter((x) => x < 0.6).length} played with the quiet (sneak) radius, speed01 at footfall ${v.length ? f(Math.min(...v), 2) + '..' + f(Math.max(...v), 2) : 'n/a'}`;
  log(`${label} for 4 s at a real 60 fps game loop: on the walker's OWN client: ${q(sa)} | on the OTHER client: ${q(sb)}`);
}
// ---- peek at 0.30 m
await send(a, { t: 'dbg', c: 'grow', a: 1 }); await sleep(a, 500);
for (const p of [a, b]) await p.evaluate(() => window.__stub(false));
for (const kind of ['enterable', 'solid']) {
  const P = C.peek[kind];
  await send(a, { t: 'dbg', c: 'tp', a: P.start.x, b: P.start.z }); await send(b, { t: 'dbg', c: 'tp', a: P.start.x + P.tx * 1.2 - P.tz * 0.6, b: P.start.z + P.tz * 1.2 + P.tx * 0.6 }); await sleep(a, 1500);
  await a.evaluate((yaw) => { window.__dr.game.camYaw = yaw; window.__dr.game.camPitch = -0.2; }, P.yaw); await sleep(a, 300);
  await a.keyboard.press('KeyQ'); await sleep(a, 900);
  const inCover = await a.evaluate(() => ({ hud: window.__dr.hud.cover, cv: window.__dr.game.debugState().snap.cv }));
  await a.keyboard.down('KeyW'); await sleep(a, 3500);
  const r = await a.evaluate((P) => { const g = window.__dr.game; const s = g.debugState().snap; const sAct = (s.x - P.ax) * P.tx + (s.z - P.az) * P.tz; return { hudPeek: window.__dr.hud.peek, hudCover: window.__dr.hud.cover, fPeek: !!(s.f & 256), fCover: !!(s.f & 8), cv: s.cv, h: s.h, sAct, r: s.h * 0.28 }; }, P);
  const rb = await b.evaluate((id) => { const p = window.__dr.game.debugState().players.find((q) => q.id === id); return { fPeek: !!(p.s.f & 256) }; }, you);
  await a.screenshot({ path: `${DIR}/shots/peek-${kind}-A.png` });
  await a.keyboard.up('KeyW'); await sleep(a, 300); await a.keyboard.press('KeyQ'); await sleep(a, 400);
  log(`peek at h=${r.h} on ${kind} b#${P.b} (${P.cat}) edge ${P.e}: after Q cover=${JSON.stringify(inCover)}; after holding toward the corner 3.5 s: HUD cover=${r.hudCover} HUD peek=${r.hudPeek}, server F.cover=${r.fCover} F.peek=${r.fPeek}, other client sees F.peek=${rb.fPeek}; server body position along the wall = ${f(r.sAct, 4)} m from the corner (${f(-r.sAct / r.r, 2)} radii PAST it; design 1.7; sim said ${P.simPastRadii})`);
}
await browser.close();
