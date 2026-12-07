/**
 * Scene runner for the command line: plays debug scenes headless (server/src/gameplay/runScene.ts) and prints every
 * `expect` with what was found. Exit code 0 when every scene asked for passed, 1 when an expect failed, never ran,
 * or the median tick of a scene went over CONFIG.bench.tickBudgetMs, 2 for a wrong call.
 *   npx tsx tools/scenes/run.ts <sceneId> [<sceneId> ...]
 *   npx tsx tools/scenes/run.ts --all
 *   npx tsx tools/scenes/run.ts my-scene.json     a SceneDef in a file: a scene that is still being written
 */
import { existsSync, readFileSync } from 'node:fs';
import { CONFIG, SCENE_IDS, type SceneDef, type SceneId } from '@dr/shared';
import { runScene } from '../../server/src/gameplay/runScene';

const args = process.argv.slice(2);
const ids = args.includes('--all') ? [...SCENE_IDS] : args;
const isFile = (a: string) => a.endsWith('.json');
const unknown = ids.filter((id) => (isFile(id) ? !existsSync(id) : !(SCENE_IDS as readonly string[]).includes(id)));
if (!ids.length || unknown.length) {
  if (unknown.length) console.error(`unknown scene: ${unknown.join(', ')}`);
  console.error(`usage: npx tsx tools/scenes/run.ts <sceneId | file.json> [...] | --all\nscenes: ${SCENE_IDS.join(', ')}`);
  process.exit(2);
}

const f2 = (v: number) => v.toFixed(2);
let bad = 0;
for (const id of ids) {
  const run = runScene(isFile(id) ? JSON.parse(readFileSync(id, 'utf8')) as SceneDef : id as SceneId); const def = run.def; const B = CONFIG.bench.tickBudgetMs;
  console.log(`${def.id}: ${def.title}  (${def.map}, ${def.players.length} slots, ${def.ticks} ticks)`);
  for (const r of run.expects) {
    const s = def.steps[r.step]; const e = 'expect' in s ? s.expect : null; if (!e) continue;
    const want = [`within ${e.r} m of (${e.x}, ${e.z})`, e.minY !== undefined ? `at least ${e.minY} m high` : '', e.alive !== undefined ? (e.alive ? 'alive' : 'dead') : '', e.maxSpeed !== undefined ? `at most ${e.maxSpeed} m/s` : ''].filter(Boolean).join(', ');
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  step ${r.step}  tick ${r.at}  slot ${r.who}${r.veh ? ' (vehicle)' : ''}: ${want}  ->  at (${f2(r.x)}, ${f2(r.z)}), ${f2(r.y)} m high, ${f2(r.speed)} m/s${r.why ? '  [' + r.why + ']' : ''}`);
  }
  const missing = def.steps.filter((s) => 'expect' in s).length - run.expects.length;
  if (missing) console.log(`  FAIL  ${missing} expect step(s) never ran (the match ended early)`);
  const slow = run.tickMs.p50 > B;
  console.log(`  tick ms: avg ${run.tickMs.avg.toFixed(3)}  p50 ${run.tickMs.p50.toFixed(3)}  max ${run.tickMs.max.toFixed(3)}  (budget ${B} ms${slow ? ': OVER' : ''})`);
  console.log(`  ${run.ok && !slow ? 'ok' : 'FAILED'}: ${run.expects.length - run.failed.length}/${run.expects.length + missing} expects held\n`);
  if (!run.ok || slow) bad++;
}
process.exit(bad ? 1 : 0);
