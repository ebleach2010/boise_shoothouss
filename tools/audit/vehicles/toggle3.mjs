// Where does the time go between pressing L / X and the HUD showing it? Adds a raw Node websocket observer (3rd player)
// so server-side flag changes are timestamped independently of the browser main thread.
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const WS = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5102';
const SERVER_WS = process.env.SERVER_WS ?? 'ws://localhost:2602/ws';
const N = Number(process.argv[2] ?? 2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (let it = 0; it < N; it++) {
  const mk = async (opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); await page.goto(URL); return page; };
  const a = await mk(), b = await mk({ ...devices['iPhone 13 landscape'] });
  await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
  const code = (await a.textContent('[data-testid=code]')).trim();
  await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
  await b.tap('text=READY UP');
  // raw observer
  const obs = { ev: [], flags: new Map(), snaps: 0 };
  const ws = new WS(SERVER_WS); await new Promise((r) => ws.on('open', r));
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') { obs.snaps++; for (const v of m.v) { if (obs.flags.get(v.i) !== v.f) { obs.ev.push([Date.now(), `OBSERVER(node ws) sees vehicle ${v.i} flags=${v.f}`]); obs.flags.set(v.i, v.f); } } } });
  ws.send(JSON.stringify({ t: 'join', code, name: 'Obs' })); ws.send(JSON.stringify({ t: 'ready', v: true }));
  await a.waitForSelector('.tag.ok:has-text("READY")'); await a.waitForTimeout(300);
  await a.click('text=START GAME');
  for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
  await a.waitForTimeout(1500);
  const inst = () => {
    const g = window.__dr.game, net = window.__dr.net; const T = (window.__T = { ev: [], snapLag: [], frames: [] });
    const r = g.renderer; const orig = r.render.bind(r);
    r.render = (s, c) => { const t0 = Date.now(); orig(s, c); const d = Date.now() - t0; if (d > 40) T.ev.push([t0, `render() blocked ${d} ms (programs now ${r.info.programs.length})`]); };
    const of = g.frame.bind(g); g.frame = (now) => { const t0 = Date.now(); of(now); T.frames.push([t0, Date.now() - t0]); };
    let lh = ''; const oh = g.updateHud.bind(g); g.updateHud = (...x) => { oh(...x); const d = window.__dr.hud.lights + '/' + window.__dr.hud.engine; if (d !== lh) { T.ev.push([Date.now(), 'HUD lights/engine=' + d]); lh = d; } };
    let lf = null; const os = g.onSnapshot.bind(g); g.onSnapshot = (s) => { os(s); const v = s.v.find((q) => q.i === g.myVeh); T.snapLag.push([Date.now(), s.time]); if (v && v.f !== lf) { T.ev.push([Date.now(), 'client processes snapshot with own vehicle flags=' + v.f]); lf = v.f; } };
    const osend = net.send.bind(net); net.send = (m) => { if (m.t === 'act') T.ev.push([Date.now(), 'client net.send act ' + m.a]); osend(m); };
    window.addEventListener('keydown', (e) => T.ev.push([Date.now(), 'keydown ' + e.code]), true);
    window.addEventListener('keyup', (e) => T.ev.push([Date.now(), 'keyup ' + e.code]), true);
    g.input.enabled = true;
  };
  await a.evaluate(inst);
  const myVeh = await a.evaluate(() => window.__dr.game.myVeh);
  await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW');
  await a.waitForTimeout(400); await b.evaluate(() => window.__dr.game.debugState().x);
  const ev = [];
  ev.push([Date.now(), 'node: keyboard.press(KeyL) issued']);
  await a.keyboard.press('KeyL'); ev.push([Date.now(), 'node: press(KeyL) resolved; press(KeyX) issued']); await a.keyboard.press('KeyX');
  ev.push([Date.now(), 'node: press(KeyX) resolved; 400 ms sleep starts']);
  await a.waitForTimeout(400);
  ev.push([Date.now(), 'node: sleep over, evaluate(read HUD) issued']);
  const at = await a.evaluate(() => ({ t: Date.now(), lights: window.__dr.hud.lights, engine: window.__dr.hud.engine, ping: window.__dr.hud.ping, fps: window.__dr.hud.fps }));
  ev.push([at.t, `E2E CHECK reads HUD in page: lights=${at.lights} engine=${at.engine}  => check ${at.lights === true && at.engine === false ? 'PASS' : 'FAIL'}   (hud.ping=${at.ping} ms, hud.fps=${at.fps})`]);
  ev.push([Date.now(), 'node: evaluate resolved']);
  await a.waitForTimeout(2500);
  const T = await a.evaluate(() => window.__T);
  const t0 = T.ev.find((e) => e[1] === 'keydown KeyL')[0];
  const all = [...ev, ...T.ev.filter((e) => e[0] > t0 - 800), ...obs.ev.filter((e) => e[0] > t0 - 800 && e[1].includes(`vehicle ${myVeh} `))].sort((x, y) => x[0] - y[0]);
  console.log(`--- iteration ${it} (times in ms relative to the KeyL keydown handler in page A) ---`);
  for (const e of all) console.log(String(e[0] - t0).padStart(7) + '  ' + e[1]);
  const fr = T.frames.filter((f) => f[0] > t0 - 1200 && f[0] < t0 + 2600);
  console.log('game.frame() start (duration) :', fr.map((f) => `${f[0] - t0}(${f[1]})`).join(' '));
  const lag = T.snapLag.map((s) => s[0] - s[1]); const base = Math.min(...lag);
  const win = T.snapLag.filter((s) => s[0] > t0 - 1200 && s[0] < t0 + 2600);
  console.log('snapshot processing: client receive time rel KeyL [extra delay vs best-case ms]:', win.map((s) => `${s[0] - t0}[${s[0] - s[1] - base}]`).join(' '));
  ws.close(); await a.context().close(); await b.context().close();
}
await browser.close();
