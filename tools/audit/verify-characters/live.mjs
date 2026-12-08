// Skeptic live run against the PRODUCTION build served by the game server itself (client/dist).
// Server: cd /home/user/boise_shoothouss && PORT=2623 DEBUG_HOOKS=1 npx tsx server/src/index.ts &
// Run:    NODE_PATH=$(npm root -g) node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/live.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const DIR = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters';
const C = JSON.parse(fs.readFileSync(DIR + '/coords.json', 'utf8'));
const URL = process.env.CLIENT_URL ?? 'http://localhost:2623';
const log = (...a) => console.log(...a);
const f = (v, d = 3) => +(+v).toFixed(d);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

const INIT = () => {
  // --- one-way network delay on the game socket (both directions), controlled by window.__lag (ms)
  const RealWS = window.WebSocket; window.__lag = 0;
  class LagWS extends RealWS {
    constructor(u, p) {
      super(u, p); let handler = null;
      Object.defineProperty(this, 'onmessage', { configurable: true, set: (h) => { handler = h; }, get: () => handler });
      this.addEventListener('message', (ev) => { const lag = window.__lag; if (!lag) { if (handler) handler(ev); } else setTimeout(() => { if (handler) handler(ev); }, lag); });
    }
    send(d) { const lag = window.__lag; if (!lag) return super.send(d); setTimeout(() => { if (this.readyState === 1) super.send(d); }, lag); }
  }
  window.WebSocket = LagWS;
  // --- per-frame recorder (+ optional synthetic frame timestamps)
  const realRAF = window.requestAnimationFrame.bind(window);
  const FR = (window.__fr = { rec: false, samples: [], fake: 0, ft: 0, steps: [], every: 1, n: 0 });
  window.requestAnimationFrame = (cb) => realRAF(function h(t) {
    if (FR.every > 1 && (++FR.n % FR.every) !== 0) { realRAF(h); return; }
    let tt = t; if (FR.fake) { FR.ft = (FR.ft || t) + FR.fake; tt = FR.ft; } else FR.ft = 0;
    cb(tt);
    if (FR.rec) { const g = window.__dr && window.__dr.game; if (g && g.running) { const out = [t, tt, g.me.x, g.me.z, g.seq]; for (const p of g.players.values()) out.push(p.id, p.x, p.z, p.speed01); FR.samples.push(out); } }
  });
  window.__hookSteps = () => { const g = window.__dr.game; for (const p of g.players.values()) { if (p.__hooked) continue; p.__hooked = true; const orig = p.char.onStep; p.char.onStep = () => { FR.steps.push([p.id, p.speed01]); if (orig) orig(); }; } };
  window.__stub = (on) => { const g = window.__dr.game; if (on) { if (!g.__realRender) { g.__realRender = g.renderer.render.bind(g.renderer); } g.renderer.render = () => {}; } else if (g.__realRender) g.renderer.render = g.__realRender; };
};

const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } }); await ctx.addInitScript(INIT); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR: ${e.message}`)); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, seq: g.seq, ping: window.__dr.net.ping, hud: { fps: window.__dr.hud.fps, cover: window.__dr.hud.cover, peek: window.__dr.hud.peek, nearWall: window.__dr.hud.nearWall } }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const rec = async (p, on) => p.evaluate((on) => { const F = window.__fr; if (on) { F.samples = []; F.steps = []; F.rec = true; } else { F.rec = false; } return on ? null : { samples: F.samples, steps: F.steps }; }, on);
const sleep = (p, ms) => p.waitForTimeout(ms);

const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await sleep(a, 1500);
for (const p of [a, b]) await p.evaluate(() => { window.__dr.game.input.enabled = true; window.__hookSteps(); });
const built = await a.evaluate(() => ({ dev: !!document.querySelector('script[src*="@vite"]'), scripts: [...document.scripts].map((s) => s.src.replace(location.origin, '')).filter(Boolean) }));
log(`client under test: ${URL} ${JSON.stringify(built)} (production bundle if no @vite client script)`);

// analysis helpers ---------------------------------------------------------
const meCols = (samples, id) => samples.map((s) => { let px = 0, pz = 0, sp = 0; for (let i = 5; i < s.length; i += 4) if (s[i] === id) { px = s[i + 1]; pz = s[i + 2]; sp = s[i + 3]; } return { t: s[0], tt: s[1], mx: s[2], mz: s[3], seq: s[4], px, pz, sp }; });
const stats = (v) => { if (!v.length) return 'n/a'; const s = [...v].sort((x, y) => x - y); const mean = v.reduce((x, y) => x + y, 0) / v.length; return `mean ${f(mean, 2)} min ${f(s[0], 2)} p10 ${f(s[Math.floor(s.length * 0.1)], 2)} p90 ${f(s[Math.floor(s.length * 0.9)], 2)} max ${f(s[s.length - 1], 2)}`; };
function analyse(label, rows, id, steps, speed) {
  if (rows.length < 5) { log(`${label}: too few frames (${rows.length})`); return; }
  const dur = (rows[rows.length - 1].t - rows[0].t) / 1000; const fps = (rows.length - 1) / dur; const gdur = (rows[rows.length - 1].tt - rows[0].tt) / 1000;
  const mid = rows.slice(Math.floor(rows.length * 0.3)); let still = 0; const stepLen = [];
  for (let i = 1; i < mid.length; i++) { const d = Math.hypot(mid[i].px - mid[i - 1].px, mid[i].pz - mid[i - 1].pz); if (d < 1e-7) still++; stepLen.push(d); }
  const moving = stepLen.filter((d) => d > 1e-7); const st = steps.filter((s) => s[0] === id);
  log(`${label}: ${rows.length} frames in ${f(dur, 2)} s wall = ${f(fps, 1)} fps (game-time ${f(gdur, 2)} s, ${f((rows.length - 1) / gdur, 1)} frames per game-second); speed01 over the last 70%: ${stats(mid.map((r) => r.sp))}; frames in which the rendered position did not change: ${still}/${mid.length - 1} (${f(100 * still / (mid.length - 1), 0)}%); rendered step when it does change: ${stats(moving.map((d) => d * 1000))} mm (1 sim tick = ${f(speed / 30 * 1000, 1)} mm); footsteps ${st.length}, classified "sneaking" (speed01<0.6) ${st.filter((s) => s[1] < 0.6).length}`);
}

// ---------------------------------------------------------------- T-A production build, real rendering, on foot
await send(a, { t: 'dbg', c: 'tp', a: C.open.x, b: C.open.z }); await send(b, { t: 'dbg', c: 'tp', a: C.open.x + 1.5, b: C.open.z }); await sleep(a, 900);
{
  let s0 = await st(a); await rec(a, true); const t0 = Date.now(); await a.keyboard.down('KeyW'); await sleep(a, 2500); const s1 = await st(a); await a.keyboard.up('KeyW'); const wall = (Date.now() - t0) / 1000; await sleep(a, 600); const s2 = await st(a); const r = await rec(a, false);
  const d = Math.hypot(s1.snap.x - s0.snap.x, s1.snap.z - s0.snap.z); const ticks = s1.snap.sq - s0.snap.sq;
  const rows = meCols(r.samples, s0.you); const realFps = (rows.length - 1) / ((rows[rows.length - 1].t - rows[0].t) / 1000);
  log(`T-A real rendering (swiftshader): W for ${f(wall, 2)} s wall: server moved ${f(d)} m in ${ticks} acknowledged input ticks -> ${f(d / (ticks / 30))} m/s per game-second, ${f(d / wall)} m/s per wall-second; own h=${s1.h}; drift 0.6 s after release ${f(Math.hypot(s2.snap.x - s1.snap.x, s2.snap.z - s1.snap.z) - 0, 3)} m (includes in-flight inputs)`);
  log(`T-A fps: real requestAnimationFrame rate ${f(realFps, 1)} fps; HUD fps field ${s1.hud.fps}`);
}

// ---------------------------------------------------------------- T-B render stubbed -> real 60 Hz game loop
for (const p of [a, b]) await p.evaluate(() => window.__stub(true)); await sleep(a, 800);
const you = (await st(a)).you;
for (const [label, fake, every] of [['60 Hz real frames', 0, 1], ['30 Hz real frames (every 2nd frame skipped)', 0, 2], ['synthetic 120 Hz timestamps', 1000 / 120, 1], ['synthetic 144 Hz timestamps', 1000 / 144, 1]]) {
  await a.evaluate(([fk, ev]) => { window.__fr.fake = fk; window.__fr.every = ev; }, [fake, every]); await sleep(a, 300);
  await rec(a, true); await rec(b, true); await a.keyboard.down('KeyW'); await sleep(a, fake && fake < 16 ? 5000 : 3000); await a.keyboard.up('KeyW'); const ra = await rec(a, false); const rb = await rec(b, false);
  analyse(`T-B OWN player, ${label}`, meCols(ra.samples, you), you, ra.steps, 1.031);
  if (!fake) analyse(`T-B same player seen REMOTELY on B (interpolated), ${label}`, meCols(rb.samples, you), you, rb.steps, 1.031);
  await sleep(a, 400);
}
await a.evaluate(() => { window.__fr.fake = 0; window.__fr.every = 1; }); await sleep(a, 500);
log(`T-B HUD fps with rendering stubbed: A ${(await st(a)).hud.fps}`);

// ---------------------------------------------------------------- T-C latency: 100 ms each way on A
for (const lag of [0, 100, 250]) {
  await a.evaluate((l) => { window.__lag = l; }, lag); await sleep(a, 3500); // let the ping estimate settle
  await send(a, { t: 'dbg', c: 'tp', a: C.open.x, b: C.open.z }); await sleep(a, 1200 + lag * 2);
  await a.evaluate(() => { const g = window.__dr.game; g.camYaw = 0; }); await sleep(a, 200);
  const s0 = await st(a); await rec(a, true); await a.keyboard.down('KeyW'); await sleep(a, 2500);
  const mid = await st(a); await a.keyboard.up('KeyW'); await sleep(a, 1200); const r = await rec(a, false); const s1 = await st(a);
  const rows = meCols(r.samples, you); // heading is -Z (yaw 0)
  let back = 0, backMax = 0, jump = 0, jumpMax = 0; const tick = 1.031 / 30;
  for (let i = 1; i < rows.length; i++) { const dz = -(rows[i].pz - rows[i - 1].pz); if (dz < -0.002) { back++; backMax = Math.max(backMax, -dz); } if (dz > tick * 2.6) { jump++; jumpMax = Math.max(jumpMax, dz); } }
  const lead = Math.hypot(mid.x - mid.snap.x, mid.z - mid.snap.z);
  log(`T-C lag ${lag} ms each way (measured ping ${f(mid.ping, 0)} ms): walked ${f(Math.hypot(s1.snap.x - s0.snap.x, s1.snap.z - s0.snap.z))} m; prediction lead while running ${f(lead)} m (= ${f(lead / 1.031 * 1000, 0)} ms of travel); rendered own position moved BACKWARDS in ${back} frames (worst ${f(backMax * 1000, 1)} mm); forward jumps >2.6 ticks in ${jump} frames (worst ${f(jumpMax * 1000, 1)} mm); final predicted-vs-server gap at rest ${f(Math.hypot(s1.x - s1.snap.x, s1.z - s1.snap.z), 4)} m`);
  // cover under latency
  await send(a, { t: 'dbg', c: 'tp', a: C.cover.x, b: C.cover.z }); await sleep(a, 1000 + lag * 2);
  const c0 = await st(a); await rec(a, true); await a.keyboard.press('KeyQ'); await sleep(a, 1500 + lag * 2); const rc = await rec(a, false); const c1 = await st(a);
  const cr = meCols(rc.samples, you); let flips = 0; let prevD = null; let maxAfter = 0; const target = { x: c1.x, z: c1.z }; let reached = -1;
  for (let i = 0; i < cr.length; i++) { const d = Math.hypot(cr[i].px - target.x, cr[i].pz - target.z); if (reached < 0 && d < 0.02) reached = i; if (reached >= 0 && d > maxAfter) maxAfter = d; if (prevD !== null && d > prevD + 0.01) flips++; prevD = d; }
  log(`   cover (Q) at lag ${lag}: nearWall=${c0.hud.nearWall} -> hud.cover=${c1.hud.cover} server F.cover=${!!(c1.snap.f & 8)}; snap distance ${f(Math.hypot(c1.x - c0.x, c1.z - c0.z))} m; frames where the rendered body moved AWAY from its final cover spot again by >1 cm: ${flips}; worst excursion after first arriving ${f(maxAfter * 1000, 0)} mm`);
  await a.keyboard.press('KeyQ'); await sleep(a, 400 + lag * 2);
}
await a.evaluate(() => { window.__lag = 0; }); await sleep(a, 2500);

// ---------------------------------------------------------------- T-E cover through a wall at six inches (B is still six inches)
for (const p of [a, b]) await p.evaluate(() => window.__stub(false));
{
  await send(b, { t: 'dbg', c: 'tp', a: C.exit.x, b: C.exit.z }); await sleep(b, 1500);
  const chk = (p) => p.evaluate((bid) => { const g = window.__dr.game; const w = g.world; const s = g.debugState(); const inside = w.buildings.filter((q) => w.pointInBuilding(q, s.snap.x, s.snap.z)).map((q) => q.id); return { x: s.snap.x, z: s.snap.z, h: s.snap.h, inside, cover: !!(s.snap.f & 8), cv: s.snap.cv, hudCover: window.__dr.hud.cover, nearWall: window.__dr.hud.nearWall, wallDist: w.closestOnOutline(w.buildings[bid], s.snap.x, s.snap.z, { e: 0, x: 0, z: 0, s: 0 }) }; }, C.exit.b);
  const e0 = await chk(b); await b.screenshot({ path: DIR + '/shots/exit-before-Q.png' });
  await b.keyboard.press('KeyQ'); await sleep(b, 900); const e1 = await chk(b); await b.screenshot({ path: DIR + '/shots/exit-after-Q.png' });
  log(`T-E six-inch player, real Q key, production client: before ${JSON.stringify({ x: f(e0.x), z: f(e0.z), h: e0.h, insideBuildings: e0.inside, nearWallPrompt: e0.nearWall, distToOwnWall: f(e0.wallDist) })} -> after ${JSON.stringify({ x: f(e1.x), z: f(e1.z), insideBuildings: e1.inside, serverCover: e1.cover, cv: e1.cv })} moved ${f(Math.hypot(e1.x - e0.x, e1.z - e0.z))} m`);
  await b.keyboard.press('KeyQ'); await sleep(b, 300);
}

// ---------------------------------------------------------------- T-D the 4th kill indoors, real key/mouse path, real rendering
{
  await send(a, { t: 'dbg', c: 'grow', a: 3 }); await send(a, { t: 'dbg', c: 'tp', a: C.room.a[0], b: C.room.a[1] }); await send(b, { t: 'dbg', c: 'tp', a: C.room.bb[0], b: C.room.bb[1] }); await sleep(a, 2500);
  const where = (p) => p.evaluate(() => { const g = window.__dr.game; const w = g.world; const s = g.debugState(); return { x: s.snap.x, z: s.snap.z, h: s.snap.h, k: s.snap.k, px: s.x, pz: s.z, inside: w.buildings.filter((q) => w.pointInBuilding(q, s.snap.x, s.snap.z)).map((q) => q.id), alive: !!(s.snap.f & 1) }; });
  const aimAt = async () => { for (let k = 0; k < 4; k++) { await a.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const B = s.players.find((p) => p.id !== s.you); const [cx, cy, cz] = s.cam; const ty = B.s.h * 0.5; g.camYaw = Math.atan2(-(B.x - cx), -(B.z - cz)); g.camPitch = Math.atan2(ty - cy, Math.hypot(B.x - cx, B.z - cz)); }); await sleep(a, 150); } };
  const w0 = await where(a), wb = await where(b); await aimAt(); await a.screenshot({ path: DIR + '/shots/indoor-before-kill.png' });
  await rec(a, true);
  let killed = false; for (let i = 0; i < 10 && !killed; i++) { await aimAt(); await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await sleep(a, 400); await a.evaluate(() => { window.__dr.game.input.fire = false; }); killed = (await where(a)).k >= 4; }
  await sleep(a, 1500); const r = await rec(a, false); const w1 = await where(a); await a.screenshot({ path: DIR + '/shots/indoor-after-kill.png' });
  const rows = meCols(r.samples, you); let worst = 0; for (let i = 1; i < rows.length; i++) worst = Math.max(worst, Math.hypot(rows[i].px - rows[i - 1].px, rows[i].pz - rows[i - 1].pz));
  log(`T-D indoor 4th kill, real fire path: A before ${JSON.stringify({ x: f(w0.x, 2), z: f(w0.z, 2), h: f(w0.h, 2), kills: w0.k, inside: w0.inside })}, B at ${JSON.stringify({ x: f(wb.x, 2), z: f(wb.z, 2), inside: wb.inside })}; kill landed=${killed}; A after ${JSON.stringify({ x: f(w1.x, 2), z: f(w1.z, 2), h: f(w1.h, 2), kills: w1.k, inside: w1.inside })}; A moved ${f(Math.hypot(w1.x - w0.x, w1.z - w0.z), 2)} m with no movement key; biggest single rendered-frame jump of A's own body ${f(worst, 2)} m`);
}
await browser.close();
