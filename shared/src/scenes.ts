/**
 * Debug scenes (D10): small data-driven setups for benchmarks, capture and manual testing, playable from the lobby
 * when the server runs with ALLOW_SCENES=1 and runnable headless from unit tests. A scene is DATA (SceneDef); the
 * server's scenes system applies it through the same debug commands a developer types, so a scene can never do
 * something the debug hooks cannot. CONTRACT: types and ids are live; the builders throw until Build 8 / the
 * foundation's scene step (docs/BUILD_CONTRACTS.md, migration S5).
 */
import type { DebugCmd } from './protocol';
import type { InputCmd } from './sim';
import type { MapData } from './world';

/** Scene ids (append only). */
export const SCENE_IDS = ['gfx-bench', 'phys-bench', 'veh-course', 'flight-school', 'air-vs-giant',
  'slice',                // Build 8: the end-to-end vertical slice of the directive, scripted on Boise (tools/e2e/slice.mjs drives the same steps through real clients)
] as const;
export type SceneId = (typeof SCENE_IDS)[number];

export interface ScenePlayer {
  x: number; z: number; yaw: number;
  kills?: number;         // sets the height through the normal growth ladder (heightForKills)
  bot?: 0 | 1 | 2;        // 0 / absent = a human slot (filled in lobby order), 1 = idle bot, 2 = normal bot
  weapon?: number;        // WEAPON_ORDER index to give and select
  seat?: [vehicle: number, seat: number]; // start inside vehicle index (into SceneDef.vehicles)
}
export interface SceneVehicle { kind: number; x: number; z: number; yaw: number; y?: number } // VEHICLE_KINDS index; y for a helicopter starting in the air
export interface SceneItem { kind: number; sub: number; x: number; z: number; n?: number }    // ITEM_KINDS index, sub-kind, amount
/**
 * A scripted step for player slot `who`, starting at tick `at`. Exactly one of:
 *   c       issue debug command `c` with numeric arguments (as ClientMsg `dbg`)
 *   inp     HOLD these input fields for `ticks` ticks (merged over emptyInput; yaw / pitch stay where the last step
 *           left them unless given): drive the course, fly the pattern, sprint and roll. Later steps of the same slot
 *           replace earlier ones; when none is active the slot sends neutral input
 *   act     send an `act` intent (v, w as in ClientMsg), and `fire` = fire once along the slot's look direction
 *   expect  pass / fail check at tick `at`: the slot's character (or its vehicle when `veh`) must be within r of (x, z),
 *           and, when given, at least minY high, alive (1) or dead (0), at most maxSpeed m/s. A failed check fails
 *           runScene (unit tests) and raises `scn` with st = -(step index + 1) in a live scene
 */
export type SceneStep =
  | { at: number; who: number; c: DebugCmd; a?: number; b?: number; d?: number }
  | { at: number; who: number; inp: Partial<Omit<InputCmd, 'seq'>>; ticks: number }
  | { at: number; who: number; act: string; v?: number; w?: number }
  | { at: number; who: number; fire: true }
  | { at: number; who: number; expect: { x: number; z: number; r: number; veh?: boolean; minY?: number; alive?: 0 | 1; maxSpeed?: number } };
export interface SceneDef {
  id: SceneId; title: string;
  map: 'boise' | 'proving';
  seed: number;           // match seed AND world seed (MatchOpts.seed / .ws): a scene always plays out the same way
  players: ScenePlayer[]; vehicles: SceneVehicle[]; items: SceneItem[];
  ambient?: number;       // ambient light override 0..1
  steps: SceneStep[];     // ascending `at`
  ticks: number;          // length of the headless run (runScene), 0 = open ended. veh-course, phys-bench and flight-school are DRIVEN (inp steps) and end in `expect` steps: they are regression tests, not just set-ups
}

/**
 * The synthetic proving ground, built in code (no file, usable from unit tests): a flat disc of radius 400 m with
 *  - a 300 m straight and a 60 m radius skid pad (roads only, for the client to draw);
 *  - a row of MapData.surf features on the straight: 0.15 m kerb pad, three speed bumps, a 1 m ramp (jump);
 *  - four box "buildings" 6, 12, 40 and 392 m tall (wall, roof landing, tall obstacle, the winning height);
 *  - one enterable 'retail' and one 'restaurant' building so interiors, venues and door lights exist;
 *  - a slalom of 10 trees at 18 m spacing and a line of 6 parked cars to hit;
 *  - 8 spawn points along the south edge.
 * Pure function: the same object on every call and every machine (no RNG; angles through dsin / dcos).
 */
export function buildProvingGround(): MapData {
  throw new Error('not implemented: buildProvingGround');
}
/** The definition of a scene. Throws for an unknown id. */
export function sceneDef(id: SceneId): SceneDef {
  void id;
  throw new Error('not implemented: sceneDef');
}
