// Skeptic probe 4: GPU resources left behind after each match (teardown at Game.ts:107-113). Measured in the lobby, where nothing should be alive.
import { launch, startMatch, settle, save, sleep } from './lib.mjs';
const browser = await launch(); const out = { rounds: [] };
const { page, B, send } = await startMatch(browser, { quality: 'high' });
const mem = () => page.evaluate(() => { const g = window.__dr.game; const r = g.renderer; let lights = 0, objs = 0; g.scene.traverse((o) => { objs++; if (o.isLight) lights++; }); return { geometries: r.info.memory.geometries, textures: r.info.memory.textures, programs: r.info.programs.length, sceneObjects: objs, sceneLights: lights, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576), screen: window.__dr.hud.screen, running: g.running }; });
for (let round = 1; round <= 4; round++) {
  // play a little so the usual things exist: on foot, flashlight, a few shots, a weapon swap, pickups in range
  await send({ t: 'dbg', c: 'tp', a: 216.189, b: -89.545 }); await sleep(800); await settle(page); await send({ t: 'dbg', c: 'give' }); await send({ t: 'act', a: 'flash' });
  for (const w of [2, 3, 0]) { await send({ t: 'act', a: 'weapon', v: w }); await sleep(500); await send({ t: 'fire', d: [0.6, 0.05, 0.4] }); await sleep(500); }
  const inMatch = await mem();
  await send({ t: 'lobby' }); await page.waitForFunction(() => window.__dr.hud.screen === 'lobby', null, { timeout: 30000 }); await sleep(1500);
  const inLobby = await mem(); out.rounds.push({ round, inMatch, inLobbyAfter: inLobby }); console.log('round', JSON.stringify({ round, inMatch, inLobbyAfter: inLobby }));
  if (round === 4) break;
  B.send({ t: 'ready', v: true }); await page.waitForSelector('.tag.ok:has-text("READY")'); await page.click('text=START GAME');
  await page.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 }); await sleep(1500);
}
const l = out.rounds.map((r) => r.inLobbyAfter);
out.summary = { geometriesLeftInLobbyAfterEachMatch: l.map((x) => x.geometries), texturesLeftInLobbyAfterEachMatch: l.map((x) => x.textures), programs: l.map((x) => x.programs), sceneObjectsInLobby: l.map((x) => x.sceneObjects) };
console.log('summary', JSON.stringify(out.summary)); save('v4-restart', out); B.close(); await browser.close(); console.log('done');
