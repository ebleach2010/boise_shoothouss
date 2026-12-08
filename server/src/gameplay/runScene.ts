/**
 * Headless scene runner: plays a debug scene (shared/src/scenes.ts) in a real Match with no sockets, so a scene is a
 * regression test as well as a set-up. Owns the building of the scene's world (Boise from the map file, the proving
 * ground from code), the roster in slot order and the tick loop. The script itself (held inputs, act, fire, debug
 * steps, expects) is run by the scenes system, here told that nobody else sends input (headless).
 * tools/scenes/run.ts is the command-line face of this; server/test/scenes.test.ts runs every scene through it.
 */
import { readFileSync } from 'node:fs';
import { World, buildProvingGround, sceneDef, type GameEvent, type LobbyPlayer, type MapData, type SceneDef, type SceneId } from '@dr/shared';
import { Match } from './match';
import type { MatchSystem } from './system';
import { scenes, type ExpectResult } from './systems/scenes';
import { findMapFile } from '../world/loadMap';

let boise: World | null = null;
/** The world a scene plays on. The proving ground is built fresh (a scene may flatten it); Boise is loaded once and shared, as the server shares it between rooms. */
export const sceneWorld = (def: SceneDef, boiseWorld?: World): World =>
  def.map === 'proving' ? new World(buildProvingGround()) : boiseWorld ?? (boise ??= new World(JSON.parse(readFileSync(findMapFile(), 'utf8')) as MapData));

export interface SceneRun {
  def: SceneDef; match: Match;
  events: GameEvent[];                  // every public event of the run
  expects: ExpectResult[];              // every `expect` step that was judged, in script order
  failed: ExpectResult[];               // the ones that did not hold
  ok: boolean;                          // every `expect` of the definition was judged and held
  tickMs: { avg: number; p50: number; max: number }; // cost of Match.tick on this machine (bench.tickBudgetMs is what phys-bench is held to)
}
export interface RunSceneOpts {
  boise?: World;                        // a Boise world that is already loaded (tests share one)
  systems?: MatchSystem[];              // systems of a build that is not switched on yet
}

/** Runs a scene for def.ticks ticks. A definition may be given instead of an id (a test that bends one). Never throws for a failed expect: read `ok` / `failed`. */
export function runScene(scene: SceneId | SceneDef, opts: RunSceneOpts = {}): SceneRun {
  const def = typeof scene === 'string' ? sceneDef(scene) : scene;
  const roster: LobbyPlayer[] = def.players.map((sp, i) => ({ id: i, name: 'Slot ' + i, color: i, ready: true, connected: true, bot: !!sp.bot }));
  const sys = scenes(def, { headless: true });
  const match = new Match(sceneWorld(def, opts.boise), roster, { seed: def.seed, ws: def.seed, systems: [sys, ...(opts.systems ?? [])] });
  const events: GameEvent[] = []; match.onEvent = (e) => events.push(e);
  const ms = new Float64Array(def.ticks);
  for (let t = 0; t < def.ticks; t++) { const t0 = performance.now(); match.tick(); ms[t] = performance.now() - t0; }
  sys.finish(match);
  const sorted = Array.from(ms).sort((a, b) => a - b); const sum = sorted.reduce((a, b) => a + b, 0);
  const failed = sys.expects.filter((r) => !r.ok);
  return {
    def, match, events, expects: sys.expects, failed,
    ok: failed.length === 0 && sys.expects.length === def.steps.filter((s) => 'expect' in s).length,
    tickMs: { avg: sum / (sorted.length || 1), p50: sorted[sorted.length >> 1] ?? 0, max: sorted[sorted.length - 1] ?? 0 },
  };
}
