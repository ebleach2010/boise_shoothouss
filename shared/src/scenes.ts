/**
 * Debug scenes (D10): small data-driven setups for benchmarks, capture and manual testing, playable from the lobby
 * when the server runs with ALLOW_SCENES=1 and runnable headless from unit tests. A scene is DATA (SceneDef); the
 * server's scenes system applies it through the same debug commands a developer types, so a scene can never do
 * something the debug hooks cannot. This file owns the scene vocabulary, the proving ground (the second map, built
 * in code) and the six scene definitions. RUNNING a scene is the server's business (systems/scenes.ts, migration S5
 * in docs/BUILD_CONTRACTS.md); shared/test/scenes.test.ts replays the driven steps with the shared step functions,
 * so every `expect` below is something today's simulation really does.
 */
import { CONFIG } from './config';
import { HALF_PI, PI, TAU, dcos, dsin } from './physics/dmath';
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

const rect = (x0: number, z0: number, x1: number, z1: number): number[] => [x0, z0, x1, z0, x1, z1, x0, z1];
/** n points on a circle (the first one repeated at the end when `closed`), rounded to the centimetre like map data. */
function ring(cx: number, cz: number, r: number, n: number, closed: boolean): number[] {
  const p: number[] = []; const cm = (v: number) => Math.round(v * 100) / 100 + 0; // + 0: never a negative zero in map data
  for (let i = 0; i < (closed ? n + 1 : n); i++) { const a = (TAU * (i % n)) / n; p.push(cm(cx + r * dcos(a)), cm(cz + r * dsin(a))); }
  return p;
}

/**
 * The synthetic proving ground, built in code (no file, usable from unit tests): a flat disc of radius 400 m.
 * Metres; x = east, z = SOUTH, so north is -z and a vehicle with yaw 0 drives north. Five zones:
 *  - PIT, along the south edge: Pit Road (z = 350) with the 8 spawn points on it, facing north, 30 m apart from
 *    x = -105 to 105. Behind them the two enterable buildings, door in the north wall: the 'retail' Pit Shop
 *    (x -70..-50, z 362..376) and the 'restaurant' Pit Bar (x 50..70), so interiors, venues and door lights exist.
 *    Pit Exit runs north from (0, 350) to the Start Line (z = 150), which joins the lane heads, the skid pad and
 *    the helipad;
 *  - LANES, three parallel strips from the Start Line north:
 *      Main Straight (x = 0, z 150..-150: 300 m, 16 m wide). Its west lane (x = -4) is clean: with Pit Exit it is
 *      a 500 m run for top speed and braking. Its east lane (x = +4) carries the row of MapData.surf features, met
 *      in this order going north: the 0.15 m kerb pad (z 105..95), three speed bumps 0.10 m high and 1.2 m long
 *      (z = 60, 40, 20) and the 1 m ramp, 12 m long and rising northwards (z -34..-46): the jump, with nothing
 *      solid beyond it;
 *      Slalom Lane (x = -40): 10 trees 18 m apart, z = 81 down to -81;
 *      Crash Lane (x = +40): a line of 6 parked cars broadside across it (z = -60, x = 27.5..52.5) and, 60 m
 *      behind them, the Crash Wall;
 *  - four box "buildings": Crash Wall 6 m (x 20..60, z -121..-120: one metre thick, thinner than a car is wide),
 *    Landing Deck 12 m (x 140..180, z -20..20: a roof to land on), Pylon Block 40 m (x 145..175, z -125..-95: the
 *    tall obstacle, one metre too tall for a 39 m giant to flatten) and Win Tower 392 m (x -230..-170,
 *    z -130..-70: the height that wins on Boise, and the tallest building here);
 *  - SKID PAD: a ring road of radius 60 m around (-200, 150). FLIGHT LINE: a helipad, a 0.2 m pad 16 m square at
 *    (160, 110), due south of the Landing Deck (110 m centre to centre);
 *  - ARENA: nothing solid within 115 m of (0, -270): room for a 392 m character (radius 110 m) and open air above.
 * Roads and areas are only drawn (road classes also decide street lamps and pickups); the solids are the six
 * buildings, the cars and the trees; everything raised and drivable is MapData.surf. Pure function: an equal, fresh
 * object on every call and every machine (no RNG; angles through dsin / dcos).
 */
export function buildProvingGround(): MapData {
  return {
    meta: { name: 'Proving Ground', radius: 400, source: 'built in code: shared/src/scenes.ts', license: 'original work, no third-party data', seed: 0,
      tallest: { i: 3, h: 392, n: 'Win Tower' }, center: { lon: 0, lat: 0, label: 'Proving Ground' } },
    buildings: [
      { h: 6, c: 'industrial', n: 'Crash Wall', p: rect(20, -121, 60, -120) },
      { h: 12, c: 'industrial', n: 'Landing Deck', p: rect(140, -20, 180, 20) },
      { h: 40, c: 'office', n: 'Pylon Block', p: rect(145, -125, 175, -95) },
      { h: 392, c: 'office', n: 'Win Tower', p: rect(-230, -130, -170, -70) },
      { h: 5, c: 'retail', n: 'Pit Shop', p: rect(-70, 362, -50, 376), d: [0] },   // edge 0 of a rect is its north wall
      { h: 5, c: 'restaurant', n: 'Pit Bar', p: rect(50, 362, 70, 376), d: [0] },
    ],
    roads: [ // street lamps (CONFIG.light.street.classes) stand on the straight, the skid pad and Pit Road; the 'service' roads stay dark and carry the pickups
      { c: 'primary', w: 16, n: 'Main Straight', p: [0, 150, 0, -150] },
      { c: 'service', w: 10, n: 'Slalom Lane', p: [-40, 150, -40, -150] },
      { c: 'service', w: 10, n: 'Crash Lane', p: [40, 150, 40, -120] },
      { c: 'tertiary', w: 10, n: 'Skid Pad', p: ring(-200, 150, 60, 48, true) },
      { c: 'service', w: 8, n: 'Start Line', p: [-140, 150, 160, 150] },
      { c: 'service', w: 8, n: 'Flight Line', p: [160, 150, 160, 118] },
      { c: 'service', w: 8, n: 'Pit Exit', p: [0, 350, 0, 150] },
      { c: 'residential', w: 8, n: 'Pit Road', p: [-120, 350, 120, 350] },
    ],
    areas: [
      { t: 'plaza', p: rect(-110, 338, 110, 380) },          // pit apron
      { t: 'plaza', p: ring(-200, 150, 75, 48, false) },     // skid pad asphalt
      { t: 'pitch', p: rect(152, 102, 168, 118) },           // helipad marking
      { t: 'grass', p: ring(0, -270, 115, 48, false) },      // the arena
    ],
    waterways: [],
    cars: [0, 1, 2, 3, 4, 5].map((i) => [27.5 + 5 * i, -60, 0, i]),         // angle 0: long axis east-west, so a northbound car hits them broadside
    trees: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [-40, 81 - 18 * i, 5]),
    spawns: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [-105 + 30 * i, 350, -HALF_PI]), // the angle is the direction of travel as (cos, sin) in x, z: north
    surf: [ // [SURFACE_KINDS index, x, z, angle of the long axis, hu, hv, h]
      [0, 4, 100, 0, 3, 5, 0.15],          // kerb pad: 6 m wide, so a car at x = 7 strikes it with one side only
      [1, 4, 60, 0, 3.5, 0.6, 0.1], [1, 4, 40, 0, 3.5, 0.6, 0.1], [1, 4, 20, 0, 3.5, 0.6, 0.1],
      [2, 4, -40, -HALF_PI, 6, 2.5, 1],    // ramp: long axis pointing north, 0 m at z = -34, 1 m at z = -46
      [0, 160, 110, 0, 8, 8, 0.2],         // helipad
    ],
  };
}
type Held = Partial<Omit<InputCmd, 'seq'>>;
type Check = Extract<SceneStep, { expect: unknown }>['expect'];
const hold = (at: number, who: number, ticks: number, inp: Held): SceneStep => ({ at, who, inp, ticks });
const dbg = (at: number, who: number, c: DebugCmd, a: number, b = 0): SceneStep => ({ at, who, c, a, b });
const act = (at: number, who: number, a: string): SceneStep => ({ at, who, act: a });
const want = (at: number, who: number, x: number, z: number, r: number, more: Partial<Check> = {}): SceneStep => ({ at, who, expect: { x, z, r, ...more } });
/** Steps are written slot by slot and handed over in tick order (the sort is stable: equal ticks keep the written order). */
const byTick = (steps: SceneStep[]): SceneStep[] => steps.sort((a, b) => a.at - b.at);

const NORTH = 0, SOUTH = PI;  // yaw as MoveState.yaw: 0 faces -z, positive turns left
const GO = 30;                // scripted drives start after a second, so a live viewer sees them set off
const TAXI = 0, CAR = 1, MOTO = 2, HELI = 3;  // VEHICLE_KINDS indices
const IDLE = 1;               // ScenePlayer.bot: a bot that only does what the script says

/**
 * Graphics benchmark and before / after capture on Boise: the nine poses of client/src/game/bench.ts as data, 8 s
 * each (3 s for the world to stream in, 5 s of frame times). They hang off the restaurant with a door nearest the
 * map centre (Union Block, building 2328, door at (49.8, -39.05) facing West Idaho Street) and the nearest service
 * road beyond 60 m; shared/test/scenes.test.ts derives both from the map again, so a rebuilt map that moves them
 * fails loudly. A second, idle character (1.2 m) stands 5 m down the street so the street poses have a body in
 * frame. The two giant poses teleport INTO downtown and are pushed out by the world, as bench.ts always did: their
 * expects are where today's collision leaves them.
 */
function gfxBench(): SceneDef {
  const SEG = 240;
  const poses: [kills: number, x: number, z: number, yaw: number, pitch: number, ex: number, ez: number, r: number][] = [
    [0, 47.8, -36.18, -0.607, 0.12, 47.8, -36.18, 0.3],    // storefront-6in: on the pavement, facing the door
    [0, 51.06, -40.86, -0.607, 0.12, 51.06, -40.86, 0.3],  // interior-6in: just inside the door, looking in
    [3, 46.38, -34.12, 0.963, 0.02, 46.38, -34.12, 0.3],   // street-1m: 1.2 m tall, looking along the street
    [3, 46.38, -34.12, -0.607, 0.05, 46.38, -34.12, 0.3],  // storefront-1m
    [3, 46.38, -34.12, 0.963, -0.02, 46.38, -34.12, 0.3],  // flashlight-1m: as street-1m with the tactical flashlight on
    [3, 124.3, 27.7, -1.571, 0, 124.3, 27.7, 0.3],         // service-road-1m
    [7, -40, 60, 2.4, -0.1, -27.42, 51.49, 1],             // giant-19m: pushed out of the block it lands in
    [10, -40, 60, 2.4, -0.25, 44, 48, 10],                 // giant-156m: wider than any street, so it never settles
  ];
  // pose 0, taxi-spawn: in the starter taxi with the headlights on
  const steps: SceneStep[] = [act(0, 0, 'lights'), hold(0, 0, SEG, { yaw: -2.194, pitch: -0.12 }), want(SEG - 1, 0, 43.01, -29.63, 0.5, { veh: true, maxSpeed: 0.1 })];
  poses.forEach(([kills, x, z, yaw, pitch, ex, ez, r], i) => {
    const t = SEG * (i + 1);
    steps.push(dbg(t, 0, 'grow', kills), dbg(t, 0, 'tp', x, z), hold(t, 0, SEG, { yaw, pitch }), want(t + SEG - 1, 0, ex, ez, r));
    if (i === 4) steps.push(act(t, 0, 'flash'), act(t + SEG - 1, 0, 'flash'));
  });
  return {
    id: 'gfx-bench', title: 'Graphics benchmark (Boise)', map: 'boise', seed: 0x6f781,
    players: [{ x: 43.01, z: -29.63, yaw: -2.194, seat: [0, 0] }, { x: 42.27, z: -36.98, yaw: 0.963, kills: 3, bot: IDLE }],
    vehicles: [{ kind: TAXI, x: 43.01, z: -29.63, yaw: -2.194 }], items: [], steps: byTick(steps), ticks: SEG * (poses.length + 1),
  };
}

/**
 * Physics benchmark on the proving ground: CONFIG.bench.physTicks of the simulation under load; whoever runs it
 * holds a tick to CONFIG.bench.tickBudgetMs. TODAY the load is the four contract sizes shuttling into solids every 5 s,
 * and the expects are that each is stopped at the same place in the first and in the last cycle (no creep, no tunnelling):
 *   slot 0, 0.1524 m: Crash Wall from the south (it walks under nothing: the lane is clear)
 *   slot 1, 2.44 m:   the same wall, 10 m further east
 *   slot 2, 39 m:     Pylon Block with rampage held, which a 39 m body may not flatten (the block is 40 m)
 *   slot 3, 312 m:    the edge of the world from the middle of the arena (the largest size a Boise match reaches).
 *                     With move2 on (stepPlayer2) it needs ~40 ticks to get there (inertia), and while it keeps pushing it
 *                     creeps up to the edge at ~2.7 m/s (under 2% of its speed) from 1-4 m short: the walk is 45 ticks
 *                     and the mark allows 4.5 m and 3 m/s (re-recorded by the gate when move2 was switched on)
 * The parked vehicles and the items are layout for the builds that can simulate them: Build 3 drives the car and the
 * motorcycle round the skid pad, Build 4 flies the helicopter, Build 5 throws the cans and trips over the crate;
 * each adds its own steps and expects when its switch goes on.
 */
function physBench(): SceneDef {
  const CYCLE = 150, cycles = CONFIG.bench.physTicks / CYCLE;
  // per slot: kills, start x, z, ticks walking north, ticks walking back, where it is stopped (x, z), tolerance, the speed that counts as stopped
  const lanes: [kills: number, x: number, z: number, out: number, back: number, ex: number, ez: number, r: number, still: number][] = [
    [0, 30, -117, 110, 40, 30, -119.96, 0.2, 0.5],
    [4, 40, -100, 110, 40, 40, -119.32, 0.5, 0.5],
    [8, 160, -60, 45, 20, 160, -84.08, 1.5, 0.5],
    [11, 0, -270, 45, 20, 0, -312.61, 4.5, 3],
  ];
  const steps: SceneStep[] = [];
  lanes.forEach(([, , , out, back, ex, ez, r, still], who) => {
    for (let c = 0; c < cycles; c++) {
      const t = CYCLE * c;
      steps.push(hold(t, who, out, { my: 1, yaw: NORTH, rampage: who === 2 }), hold(t + out, who, back, { my: 1, yaw: SOUTH }));
      if (c === 0 || c === cycles - 1) steps.push(want(t + out - 1, who, ex, ez, r, { maxSpeed: still }));
    }
  });
  return {
    id: 'phys-bench', title: 'Physics benchmark (proving ground)', map: 'proving', seed: 0x9b175, ambient: 0.5,
    players: lanes.map(([kills, x, z]) => ({ x, z, yaw: NORTH, kills })),
    vehicles: [{ kind: CAR, x: -120, z: 150, yaw: HALF_PI }, { kind: MOTO, x: -120, z: 156, yaw: HALF_PI }, { kind: HELI, x: 160, z: 110, yaw: NORTH }],
    items: [ // a row along the foot of the Crash Wall, clear of the two walkers' lines (x = 30 and x = 40)
      { kind: 2, sub: 0, x: 22, z: -112 }, { kind: 2, sub: 0, x: 24, z: -112 }, { kind: 2, sub: 0, x: 26, z: -112 },  // cans
      { kind: 1, sub: 0, x: 34, z: -112 },             // throwing knife
      { kind: 0, sub: 3, x: 46, z: -112, n: 18 },      // a dropped rifle with a full magazine
      { kind: 3, sub: 0, x: 50, z: -112, n: 50 },      // cash
      { kind: 5, sub: 0, x: 54, z: -112, n: 1 },       // a bandage pack
      { kind: 4, sub: 0, x: 58, z: -112 },             // crate
    ],
    steps: byTick(steps), ticks: CONFIG.bench.physTicks,
  };
}

/**
 * Driving course on the proving ground: braking, slalom, speed bumps, kerb strike, jump and collision in one run of
 * four taxis. Slot 0 is the human slot; slots 1-3 are idle bots the script drives, so a live viewer can watch the
 * course being driven while trying it. All four are open-loop (held inputs by tick): the expects are where TODAY's
 * taxi (stepVehicle: no suspension, it does not feel the surface features) is at those ticks. Build 3 re-records them
 * in the commit that switches the chassis on, and adds the height checks (minY over the ramp) this model cannot pass.
 *   slot 0, feature lane (x = +4): 40 mph over the kerb pad, the three bumps and the ramp, then stops on the run-out
 *   slot 1, Slalom Lane: starts 2.3 m west of the tree line, weaves east of the first tree, west of the second, ...
 *           (steer flips every 54 ticks = one tree spacing at 10.4 m/s); a touched tree costs speed and every later gate
 *   slot 2, Crash Lane: full throttle into the line of parked cars, and is stopped by them
 *   slot 3, clean lane (x = -4) from Pit Road: full throttle to 120 mph (reached 266 m out), full brake abeam the last bump
 */
function vehCourse(): SceneDef {
  const Q = 27, LEAD = 163, THR = 0.36, STEER = 0.4;  // quarter of a weave in ticks; ticks from standstill to 18 m before the first tree
  // With CONFIG.features.chassis on, the expects below are RE-RECORDED, not retuned (the gate, at the chassis switch-on):
  // the same open-loop inputs drive the rigid-body taxi, which accelerates slower, stops on `brake` (the handbrake,
  // rear wheels only) far later, and in the slalom hits a tree after the third gate and stays there. Build 3 owes a
  // retuned course (foot brake, slalom timing) and the minY checks over the ramp.
  const C3 = CONFIG.features.chassis;
  const steps: SceneStep[] = [
    hold(GO, 0, 420, { throttle: 0.5 }), hold(GO + 420, 0, 60, { brake: true }),
    want(GO + 123, 0, 4, C3 ? 112.2 : 94.8, 3, { veh: true }), want(GO + 250, 0, 4, C3 ? 36.24 : 19.9, 3, { veh: true }), want(GO + 362, 0, 4, C3 ? -30.97 : -46.2, 3, { veh: true }), // off the kerb pad, on the third bump, at the top of the ramp
    C3 ? want(GO + 479, 0, 4, -93.69, 2, { veh: true }) : want(GO + 479, 0, 4, -87.9, 2, { veh: true, maxSpeed: 0.5 }), // chassis: still 12.2 m/s after 2 s of handbrake
    hold(GO, 1, LEAD, { throttle: THR }),
  ];
  let t = GO + LEAD;
  for (let k = 0; k <= 10; k++) { // right for a quarter, then left / right for half a weave each, and a last quarter to straighten up
    const n = k === 0 || k === 10 ? Q : 2 * Q;
    steps.push(hold(t, 1, n, { throttle: THR, steer: k % 2 ? -STEER : STEER })); t += n;
    if (k === 0 || k === 4 || k === 9) steps.push(C3 ? want(t + Q, 1, k === 0 ? -36.85 : k === 4 ? -41.2 : -41.24, k === 0 ? 84.1 : 29.31, 1.5, { veh: true }) // chassis: stopped by a tree after the third gate
      : want(t + Q, 1, k % 2 ? -42.3 : -37.7, 81 - 18 * k, 1.5, { veh: true })); // abeam trees 0, 4 and 9, on the right side of each
  }
  steps.push(hold(t, 1, 45, { brake: true }), want(t + 44, 1, C3 ? -41.24 : -42.3, C3 ? 29.3 : -84.2, 2, { veh: true, maxSpeed: 0.5 }));
  steps.push(
    hold(GO, 2, 300, { throttle: 1 }), hold(GO + 300, 2, 30, { brake: true }),
    C3 ? want(GO + 299, 2, 40, -42.86, 1.5, { veh: true }) : want(GO + 299, 2, 40, -56.7, 1.5, { veh: true, maxSpeed: 3 }), // chassis: 32.8 m/s, 14 m short of the cars
    want(GO + 329, 2, 40, C3 ? -54.54 : -56.7, 1.5, { veh: true, maxSpeed: C3 ? 3.5 : 0.5 }), // nose against the cars at z = -60 (chassis: bouncing back off them at 3.1 m/s)
    hold(GO, 3, 294, { throttle: 1 }), hold(GO + 294, 3, 100, { brake: true }),
    want(GO + 294, 3, -4, C3 ? 162.59 : 19.5, 6, { veh: true }), // chassis: 32.5 m/s at the end of the throttle, not 53.6
    C3 ? want(GO + 393, 3, -4, 70.34, 3, { veh: true }) : want(GO + 393, 3, -4, -51.5, 3, { veh: true, maxSpeed: 0.5 }), // 71 m of braking (chassis: still 23.5 m/s, handbrake only)
  );
  return {
    id: 'veh-course', title: 'Driving course (proving ground)', map: 'proving', seed: 0x7c0a5, ambient: 0.5,
    players: [{ x: 4, z: 150, yaw: NORTH, seat: [0, 0] }, { x: -42.3, z: 150, yaw: NORTH, bot: IDLE, seat: [1, 0] },
      { x: 40, z: 150, yaw: NORTH, bot: IDLE, seat: [2, 0] }, { x: -4, z: 350, yaw: NORTH, bot: IDLE, seat: [3, 0] }],
    vehicles: [{ kind: TAXI, x: 4, z: 150, yaw: NORTH }, { kind: TAXI, x: -42.3, z: 150, yaw: NORTH }, { kind: TAXI, x: 40, z: 150, yaw: NORTH }, { kind: TAXI, x: -4, z: 350, yaw: NORTH }],
    items: [], steps: byTick(steps), ticks: 900,
  };
}

/**
 * Flight training on the proving ground: one helicopter on the helipad with its pilot (slot 0) and gunner (slot 1).
 * The pattern is laid out on the map: lift off, 110 m north to the Landing Deck (a 12 m roof), on round the Pylon
 * Block (40 m), a climb beside Win Tower (392 m, into the altitude where thrust fades) and back to the pad.
 * TODAY there is no helicopter (CONFIG.features.heli): the crew stands on the pad and that is all the expects say.
 * Build 4 adds the held inputs of the pattern and its checks (minY over the deck, a landing inside the pad, both
 * seats filled) when it switches the helicopter on.
 */
function flightSchool(): SceneDef {
  return {
    id: 'flight-school', title: 'Flight training (proving ground)', map: 'proving', seed: 0xf1167, ambient: 0.5,
    players: [{ x: 160, z: 110, yaw: NORTH, seat: [0, 0] }, { x: 160, z: 110, yaw: NORTH, seat: [0, 1] }],
    vehicles: [{ kind: HELI, x: 160, z: 110, yaw: NORTH }], items: [],
    steps: [want(59, 0, 160, 110, 3, { alive: 1 }), want(59, 1, 160, 110, 3, { alive: 1 })], ticks: 60,
  };
}

/**
 * Air combat against a giant on the proving ground: the helicopter and its crew on the helipad, a 39 m character in
 * the middle of the arena 410 m away with a clear line of sight between them. The giant is an idle bot, so the
 * headless run is a gunnery test with one outcome; a live host makes it fight back with `dbg bot`.
 * TODAY (no helicopter) the expects only say that everybody is where the scene put them. Build 4 adds the attack
 * run, the turret fire and its outcome (the giant's death, or the helicopter's).
 */
function airVsGiant(): SceneDef {
  return {
    id: 'air-vs-giant', title: 'Air combat against a giant (proving ground)', map: 'proving', seed: 0xa1269,
    players: [{ x: 160, z: 110, yaw: 0.4, seat: [0, 0] }, { x: 160, z: 110, yaw: 0.4, seat: [0, 1] }, { x: 0, z: -270, yaw: 0.4 + PI, kills: 8, bot: IDLE }],
    vehicles: [{ kind: HELI, x: 160, z: 110, yaw: 0.4 }], items: [],
    steps: [want(59, 0, 160, 110, 3, { alive: 1 }), want(59, 1, 160, 110, 3, { alive: 1 }), want(59, 2, 0, -270, 1, { alive: 1 })], ticks: 60,
  };
}

/**
 * The end-to-end slice of the directive on Boise, outside the benchmark restaurant (West Idaho Street). The cast and
 * the opening are here; each later stage is added by the build that owns its feature, in the commit that switches it on.
 * TODAY, scripted and checked: slot 0 spawns in a taxi 40 m up the street, turns the headlights on, drives down and
 * stops across from the door, gets out, walks to the storefront, turns the tactical flashlight on and fires one
 * pistol shot towards the idle opponent 10 m along the pavement.
 * Cast: slot 1 is the second human (passenger, then helicopter gunner), slot 2 the opponent, slot 3 a 39 m giant at
 * the Capitol Boulevard end of the block for the last stage.
 * STILL TO COME: real chassis (Build 3), illumination and the exposure marker on that shot (Build 1), car impact
 * ragdoll (Build 2), bleeding and the three-second bandage (Build 7), shop purchase, drink and crate (Build 6), the
 * thrown can (Build 5), deploying a vehicle (Build 3), helicopter co-op (Build 4), the giant fight and the run through
 * real clients, tools/e2e/slice.mjs (Build 8).
 */
function slice(): SceneDef {
  // chassis on (re-recorded by the gate): the rigid-body taxi brakes on the handbrake alone, so it lets go of the
  // throttle 40 ticks earlier and is still rolling at 3.6 m/s when it reaches the door (slower than a knock on exit)
  const C3 = CONFIG.features.chassis, LET_GO = C3 ? 90 : 130;
  const steps: SceneStep[] = [
    act(0, 0, 'lights'), hold(GO, 0, LET_GO, { throttle: 0.35 }), hold(GO + LET_GO, 0, 175 - LET_GO, { brake: true }),
    want(GO + 175, 0, C3 ? 42.3 : 43.02, C3 ? -30.15 : -29.63, 2, { veh: true, maxSpeed: C3 ? 4 : 0.5 }), // stopped across from the door
    act(GO + 176, 0, 'exit'), want(GO + 180, 0, 43.77, -30.68, 2),                        // out on the driver's side, which faces the restaurant
    hold(GO + 185, 0, 198, { my: 1, yaw: -0.632 }), want(GO + 385, 0, 47.8, -36.18, 1),   // 6.8 m on six-inch legs, under the parked cars
    hold(GO + 385, 0, 60, { yaw: 0.964, pitch: 0 }), act(GO + 390, 0, 'flash'), { at: GO + 400, who: 0, fire: true },
    want(GO + 444, 0, 47.8, -36.18, 1), want(GO + 444, 2, 39.59, -41.88, 0.5),
  ];
  return {
    id: 'slice', title: 'End-to-end slice (Boise)', map: 'boise', seed: 0x51ce8,
    players: [{ x: 10.24, z: -53.19, yaw: -2.194, seat: [0, 0] }, { x: 49.44, z: -35.03, yaw: 2.534 }, { x: 39.59, z: -41.88, yaw: -2.178, bot: IDLE }, { x: 88, z: 2, yaw: 0.947, kills: 8, bot: IDLE }],
    vehicles: [{ kind: TAXI, x: 10.24, z: -53.19, yaw: -2.194 }], items: [], steps: byTick(steps), ticks: GO + 445,
  };
}

const SCENES: Record<SceneId, () => SceneDef> = { 'gfx-bench': gfxBench, 'phys-bench': physBench, 'veh-course': vehCourse, 'flight-school': flightSchool, 'air-vs-giant': airVsGiant, slice };

/**
 * The definition of a scene: a fresh object on every call, equal every time. Throws for an unknown id.
 * What the six definitions assume of whoever runs them (shared/test/scenes.test.ts holds them to it):
 *  - ticks count from 0. A step with `at: t` is applied before simulation tick t; an `expect` at t sees the world
 *    after t ticks. Every expect allows for two ticks of travel, so a runner that checks one tick later passes too;
 *  - a slot's command for a tick is emptyInput with the look direction it had, overlaid with the `inp` of its LATEST
 *    step that has started, as long as that step still runs;
 *  - yaw is MoveState.yaw / VehState.yaw (0 faces north, positive turns left). A player with `seat` starts at its
 *    vehicle's pose; a taxi starts with the engine running, as at a match start; a vehicle of a kind the server
 *    cannot build yet is left out and its crew starts on foot at the same spot.
 */
export function sceneDef(id: SceneId): SceneDef {
  if (!(SCENE_IDS as readonly string[]).includes(id)) throw new Error(`unknown scene id: ${String(id)}`); // not a lookup: 'constructor' must not find Object's
  return SCENES[id]();
}
