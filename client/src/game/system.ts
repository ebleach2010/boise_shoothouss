/**
 * GameSystem: how Builds 1-8 add to the client without all editing Game.ts (D8). The mirror image of
 * server/src/gameplay/system.ts.
 *
 * A system is one file under client/src/game/systems/ exporting an object with an `id` and the hooks it needs; its
 * meshes, shaders and sounds live in their own folders (client/src/lighting, vehicles, items, ...) and the system is
 * the only thing that knows about them. Game owns a GameSystems registry (game.systems.add) and calls the hooks at the
 * fixed points listed under CALL SITES. With no system registered every one of them is a no-op and the game is the v1 game.
 * NOBODY EDITS A LIST: main.tsx loads every file in client/src/game/systems/ and adds each system it exports (any
 * export that is an object whose `id` is in CLIENT_SYSTEMS), and loads every file in client/src/ui/panels/, which
 * registers its panel as it loads. Helpers of a system live in the system's own folder, not in systems/.
 * Rules:
 *  - ORDER IS DATA: hooks run in the order of CLIENT_SYSTEMS below, whatever order systems were added in.
 *  - A system reads the game only through GameCtx and never imports Game.ts or another system.
 *  - The server is the authority. A system may PREDICT only with the shared step functions (stepPlayer2,
 *    stepChassis, stepHeli) from the exact state in Snapshot.me, and may never decide damage, pickups or money.
 *  - SHARED CLIENT FILES have one owner, the integrator: Game.ts, Input.ts, ui/App.tsx, styles.css,
 *    config/settings.ts, config/controls.ts, world/CityRenderer.ts, player/Character.ts and player/rig/*. A build
 *    reaches them only through the extension points below and asks the integrator for a new one when it is missing:
 *      views      g.character(id) is the existing Character (socket(name) to attach a bulb, a can, a cigarette;
 *                 animator actions registered with registerAction in player/rig/actions.ts for roll / dive / knockdown /
 *                 throw / drink / bandage poses; setSeated). g.vehicleView / setVehicleView for vehicles; holdPlayer /
 *                 holdVehicle when the system poses the thing itself (a body lying flat, a chassis on a ramp).
 *      controls   a row in config/controls.ts, read with g.pressed / g.held / g.lookDelta. Never a listener. On a touch
 *                 screen the on-screen button of a v2 row is shown with g.touchButton.
 *      HUD data   fields added to HudSlices by declaration merging IN THE SYSTEM'S FILE
 *                 (`declare module '../system' { interface HudSlices { money?: number } }`), written in `hud`.
 *                 Two systems never write the same field. Plain data only; a field left undefined is a field that is
 *                 not there. Write it every time, the store works out whether it changed (store.ts, publishSlices).
 *      HUD view   one React component per system in client/src/ui/panels/<system>.tsx with its own CSS file,
 *                 registered with addPanel into one of the regions of HudSlot; App.tsx draws the registered panels
 *                 and is not edited again. A panel gets the fields named in its `reads` and nothing else, and is drawn
 *                 again only when one of them changed. It talks back to its own system by importing it (a tap on a
 *                 slot, a click in a menu); the system sends the intent.
 *      quality    per-preset numbers of a system live in client/src/config/<system>.ts as a Record<Quality, ...>
 *                 indexed by g.quality; the QUALITY record in settings.ts keeps its shape. Client-only tunables
 *                 (visual, audio) go in the same file, never in shared config.ts.
 *      city       g.decorate (venue signs, counters, lamps, window layers) and g.onMaterial (shader patches).
 *      picture    g.setPass for a full-screen pass (drunk blur, exposure); the `render` hook to replace the frame.
 *  - Everything a system creates on the GPU or the audio graph is released in `dispose`.
 *  - A HOOK THAT THROWS is logged once and its system is switched off until the next match starts (its `dispose` still
 *    runs at the end of this one); the frame loop goes on without it. Game removes that system's pass and material
 *    function and releases every hold, so nothing stays frozen on screen.
 *
 * CALL SITES (Game.ts), each in CLIENT_SYSTEMS order:
 *   match start   Game builds its own scene (city, lights, characters, pickups) -> `start`. A restart or a stop runs
 *                 `dispose` FIRST, while the old scene still exists; then Game drops every pass, material function,
 *                 hold, decoration and replaced vehicle view. A system installs them again in `start`.
 *   snapshot      Game's interpolation buffers -> my own PSnap: mode, height, acknowledged and owed (MeSnap.ow) commands
 *                 dropped -> `reconcile` (first true owns it, else the v1 replay) -> Game blends the correction out
 *                 -> `snapshot`
 *   event         Game applies the STATE the event carries (destroyed set and city mesh, pickup availability, spawn
 *                 reset, victory, my own death) -> `event` on EVERY system -> unless one returned true, Game's v1
 *                 presentation of it (tracer, particles, sound, kill feed, banner)
 *   message       everything that is not snap / ev / start, while a match runs
 *   30 Hz tick    the command is built from Input -> `input` -> sent -> `predict` (first true, else the v1 step) -> it
 *                 joins `pending`
 *   frame         look, the ticks above, v1 fire, Game poses vehicles and players (not the held ones) -> `update` ->
 *                 `camera` (first true, else the v1 camera) -> fog, clip planes, city streaming, audio listener ->
 *                 `lateUpdate` -> `render` (first true, else the scene and then the passes)
 *   about 12 Hz   Game writes its own HUD fields -> `hud`
 *   use key       `use` (first true, else the v1 enter / exit / pick up)
 *   settings      `quality`, when the preset changes during a match
 *   debugState()  `debug`; also the debug overlay while it is open
 *
 * Planned systems (file, owning build):
 *   lighting   systems/lighting.ts    1   LightField textures, static and dynamic light uniforms, "!" markers (buffered by Snapshot.time, depth-tested), exposure meter
 *   movement   systems/movement.ts    2   stepPlayer2 prediction and replay, roll / dive / knockdown animation states
 *   vehicles   systems/vehicles.ts    3   chassis prediction for the driver, views by kind, wheel visuals and the wheel debug overlay (wheelTelemetry), deploy prompt
 *   heli       systems/heli.ts        4   helicopter prediction, mouse cyclic, chase camera, turret view and rounds
 *   seats      systems/seats.ts       3   seat prompts, rider attachment, passenger camera
 *   items      systems/items.ts       5   item meshes from it+ / it- / itr and ItSnap interpolation, held prop (PSnap.hd), throw wind-up
 *   smoking    systems/smoking.ts     5   cigarette prop, smoke puffs, cough visuals and sound
 *   effects    systems/effects.ts     6   drunk sway and post pass, energy, growth
 *   wounds     systems/wounds.ts      7   bleed trail, bandage progress, wound HUD
 *   bag        systems/bag.ts         foundation C2 (3, 5, 6, 7 use it)   MeSnap.bag panel, item selection, `act item`
 *   economy    systems/economy.ts     6   money, venue counters and the buy menu, crates (`crate` public, `loot` private)
 *   interact   systems/interact.ts    3   the single "use" prompt (pickInteraction) shared by seats, counters, crates, items
 *   replay     systems/replay.ts      5   kill replay playback and camera lock
 *   scenes     systems/scenes.ts      foundation C3 / 8   which scene runs and its last step (debug overlay); benchmark overlays, debug commands
 */
import type * as THREE from 'three';
import type { ComponentType } from 'react';
import type { ClientMsg, GameEvent, InputCmd, MatchInit, MoveState, ServerMsg, Snapshot, World } from '@dr/shared';
import type { ControlId } from '../config/controls';
import type { Quality } from '../config/settings';
import type { Character } from '../player/Character';
import type { VehicleView } from '../vehicles/view';

/** Canonical hook order. Append; do not reorder casually (camera and input overrides depend on it). */
export const CLIENT_SYSTEMS = ['lighting', 'movement', 'vehicles', 'heli', 'seats', 'items', 'smoking', 'effects', 'wounds', 'bag', 'economy', 'interact', 'replay', 'scenes'] as const;
export type ClientSystemId = (typeof CLIENT_SYSTEMS)[number];

/** HUD fields contributed by systems. Empty here on purpose: each system merges its own fields in from its own file. */
export interface HudSlices {}
/** The prompt for the one "use" key. */
export interface UsePrompt { text: string; x: number; y: number; z: number; ok: boolean } // label, world position, false = shown greyed out with the reason as text
/** Interpolated pose of a remote thing at the current render time. `y` is the height of its origin (a rider's comes from the vehicle and its seat). */
export interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }
/** A vehicle's pose: the body origin and its full orientation (VSnap.q interpolated on the short arc; upright at `yaw` for a v1 vehicle). */
export interface VehiclePose extends Pose { qx: number; qy: number; qz: number; qw: number }
/** Which kind of surface a material belongs to (GameCtx.onMaterial). */
export type MaterialKind = 'city' | 'prop' | 'vehicle' | 'character';

/** What a system may use of the game. Game implements this from migration step C1 on; tests may pass a small fake. */
export interface GameCtx {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly world: World | null;
  readonly destroyed: Set<number>;
  readonly you: number;                 // my player id, -1 before the match starts
  readonly me: MoveState;               // my PREDICTED state
  readonly init: MatchInit | null;
  readonly quality: Quality;            // preset NAME: index your own Record<Quality, ...> with it
  readonly systems: GameSystems;
  /** Render clock in server milliseconds: the time remote things are drawn at (server time minus CONFIG.interpDelayMs). */
  renderTime(): number;
  /** Latest snapshot received, or null. */
  latest(): Snapshot | null;
  /** Interpolated pose of a player / vehicle at renderTime(). False when unknown. */
  playerPose(id: number, out: Pose): boolean;
  vehiclePose(id: number, out: VehiclePose): boolean;
  /** Send a message to the server (intents only). */
  send(m: ClientMsg): void;

  // ---- views ----
  /** The drawn character of a player, or null when it has none right now. */
  character(id: number): Character | null;
  /** The drawn vehicle: the view a system installed, else Game's own taxi when that is a VehicleView. Null for an unknown id. */
  vehicleView(id: number): VehicleView | null;
  /**
   * Replace the view Game made for a vehicle (a taxi for every VSnap) with one from createVehicle(kind). Game adds it to
   * the scene, reports its materials to onMaterial and disposes the one it replaces; null puts Game's default back.
   * Until it is held Game poses it from vehiclePose, lights it and seats the driver in seat 0. Throws on an unknown id.
   */
  setVehicleView(id: number, view: VehicleView | null): void;
  /** While held, Game does not pose that character / vehicle each frame (position, heading, animation input, the driver's seat): the holding system does, in `update`. Game releases the hold itself when the thing leaves the match, when the match ends and when any system fails. */
  holdPlayer(id: number, hold: boolean): void;
  holdVehicle(id: number, hold: boolean): void;

  // ---- controls (client/src/config/controls.ts) ----
  /** True during the one frame in which the action's key or button went down (and its context is live). */
  pressed(action: ControlId): boolean;
  /** True while it is down. */
  held(action: ControlId): boolean;
  /**
   * Pointer motion since the last frame, radians after sensitivity and invert: x > 0 = moved right, y > 0 = moved down.
   * With `take` this frame's motion is NOT added to the look direction: the pilot's mouse cyclic uses it instead, and a
   * gunner's look stays free. Take it every frame, from `update`: while a system does, the command of that frame is
   * built with the untouched look direction.
   */
  lookDelta(out: { x: number; y: number }, take?: boolean): void;
  /**
   * Touch screens: show the on-screen button of a v2 row of the controls table (a row with a `touch` label and
   * build > 0) with this label, or hide it with null. `active` draws it highlighted. The label is markup the system
   * wrote itself (text and <br>), never something a player typed. A press then answers pressed / held like a key.
   * Call it from `hud`, every time: Game hides every such button when the match ends and when any system fails. Does
   * nothing without a touch screen. The button's place on screen is a `.t-<action>` rule in ui/styles.css (integrator;
   * `.t-driving` is set while in a vehicle). Today only bagUse has one: ask for yours before you show a button.
   */
  touchButton(action: ControlId, label: string | null, active?: boolean): void;

  // ---- city and picture ----
  /**
   * Attach an object to a building (sign, counter, lamp, window layer), in world coordinates. It is drawn while the
   * building's map chunk is in view range, whether that chunk's mesh exists yet or not. Game hides it when the building
   * collapses and disposes its geometries and materials with the city (textures stay the system's). Its materials are
   * reported to onMaterial as 'city'. Only during a match; throws on an unknown building.
   */
  decorate(buildingId: number, obj: THREE.Object3D): void;
  /**
   * Call `fn` for every material of the city, props, vehicles and characters, those that exist and those made later
   * (one function per system; null removes it). Each material is passed once per function. 'city' is every lit surface
   * of CityRenderer (named city-building, city-flat, city-interior, city-ground, city-layer, city-ring, city-car,
   * city-trunk, city-crown, city-lamp) and every decoration, never the sky; 'prop' the pickups; 'vehicle' and
   * 'character' whatever those views draw with, weapons in hand included.
   */
  onMaterial(system: ClientSystemId, fn: ((m: THREE.Material, kind: MaterialKind) => void) | null): void;
  /**
   * Install (or with null remove) this system's full-screen pass: a material with a `tDiffuse` uniform, drawn after
   * the scene in CLIENT_SYSTEMS order. With no pass installed Game renders straight to the screen, as today.
   * `tDiffuse` is the FINISHED frame as it would have reached the screen (8 bits, display colours, antialiased), so a
   * pass that only copies it changes nothing. The pass is drawn on one triangle that covers the screen: `position.xy`
   * is already in clip space and `uv` runs 0..1 across the screen
   * (`void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`). Game switches depth test and depth write
   * off on the material.
   */
  setPass(system: ClientSystemId, material: THREE.ShaderMaterial | null): void;
}

/** Hooks, all optional. `g` is the game. Where a hook returns boolean the meaning is in its comment. */
export interface GameSystem {
  readonly id: ClientSystemId;
  /** The match started or was rejoined: build scene objects from MatchInit. */
  start?(g: GameCtx, init: MatchInit): void;
  /** Every snapshot, after Game has updated its own interpolation buffers. */
  snapshot?(g: GameCtx, s: Snapshot): void;
  /**
   * Reset predicted state from the snapshot's private block and replay unacknowledged inputs. Game has already
   * dropped the first MeSnap.ow commands from `pending` (the server stepped without them). Return true when this
   * system owns the local player's prediction right now (on foot v2: movement, from mv and cv; driving: vehicles,
   * flying: heli, from vs).
   */
  reconcile?(g: GameCtx, s: Snapshot, pending: readonly InputCmd[]): boolean;
  /**
   * A game event. EVERY system sees every event (GameSystems.any). Game has already applied the state the event
   * carries (g.destroyed, pickup availability, the spawn reset of my prediction, victory). Return true to make Game
   * skip its own v1 PRESENTATION of it (tracer, particles, sound, kill feed, banner); that never hides the event from
   * another system. Branch on the sign of `w` before using it as a weapon index: a turret `shot` carries CAUSE.turret
   * (Game's v1 presentation ignores such a shot).
   */
  event?(g: GameCtx, e: GameEvent): boolean | void;
  /** Any other server message while a match runs (replay, echo, lobby). The echo is already answered by the network layer. */
  message?(g: GameCtx, m: ServerMsg): void;
  /** The input command being built for this tick, before it is sent and predicted: a system may change it (sprint and roll bits, mouse cyclic into mx / my, replay lock). Drunk drift is NOT applied here: the step function adds it from MoveV2.ph. */
  input?(g: GameCtx, cmd: InputCmd): void;
  /** Advance the predicted local state by one command (only called while I am alive). Return true when handled (same ownership rule as reconcile). */
  predict?(g: GameCtx, cmd: InputCmd): boolean;
  /** Every frame before the camera is placed: interpolation, animation, posing what this system holds. dt in seconds. */
  update?(g: GameCtx, dt: number): void;
  /** Place the camera. Return true to take it over this frame (helicopter chase, kill replay); the first system that does wins. */
  camera?(g: GameCtx, dt: number): boolean;
  /** Every frame after the camera is final: billboards, markers, light uniforms that depend on the view. */
  lateUpdate?(g: GameCtx, dt: number): void;
  /** Draw the frame instead of Game (picture in picture, a benchmark's own targets). Return true when drawn; the first system that does wins and Game's render call, passes included, is skipped. Ordinary post effects use g.setPass instead. */
  render?(g: GameCtx, renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean;
  /** What the "use" key would do right now, or null. The interact system asks every system and shows the nearest. */
  usePrompt?(g: GameCtx): UsePrompt | null;
  /** The "use" key was pressed. Return true when handled; when nobody does, Game's v1 use applies (exit, enter, pick up). */
  use?(g: GameCtx): boolean;
  /** About 12 times a second: write this system's HudSlices fields. */
  hud?(g: GameCtx, h: HudSlices): void;
  /**
   * Add to Game.debugState() (end-to-end tests and capture scripts read it). The same fields are the rows of the debug
   * overlay's table (the `debug` row of the controls table), which asks about four times a second while it is open:
   * keep it cheap, and prefer a few short numbers and strings (anything else is shown as JSON, cut short).
   */
  debug?(g: GameCtx, out: Record<string, unknown>): void;
  /** The quality preset changed: resize pools, rebuild what depends on it. */
  quality?(g: GameCtx, q: Quality): void;
  /** The match ended, restarts or the page is leaving it: release GPU and audio resources. Called once per `start`, before Game takes its own scene down. */
  dispose?(g: GameCtx): void;
}
export type ClientHook = Exclude<keyof GameSystem, 'id'>;
type HookArgs<K extends ClientHook> = Parameters<NonNullable<GameSystem[K]>>;
type AnyHook = (this: GameSystem, a?: unknown, b?: unknown, c?: unknown, d?: unknown) => unknown;

/** Holds the client systems and runs their hooks in CLIENT_SYSTEMS order. A hook that throws switches its system off (see `fail`). */
export class GameSystems {
  private byId = new Map<ClientSystemId, GameSystem>();
  private ordered: GameSystem[] = [];
  private off = new Set<ClientSystemId>();
  private live = false;
  /** Told when a system is switched off, so its owner can take that system's pass, material function and holds away. */
  onOff: ((id: ClientSystemId) => void) | null = null;

  /** Registers a system. Throws on an id that is not in CLIENT_SYSTEMS or is already registered. */
  add(s: GameSystem): this {
    if (!CLIENT_SYSTEMS.includes(s.id)) throw new Error(`unknown system id: ${s.id}`);
    if (this.byId.has(s.id)) throw new Error(`system registered twice: ${s.id}`);
    this.byId.set(s.id, s);
    this.ordered = CLIENT_SYSTEMS.filter((id) => this.byId.has(id)).map((id) => this.byId.get(id)!);
    return this;
  }
  get<T extends GameSystem = GameSystem>(id: ClientSystemId): T | undefined { return this.byId.get(id) as T | undefined; }
  /** Registered ids in run order. */
  ids(): ClientSystemId[] { return this.ordered.map((s) => s.id); }
  /** Ids switched off by a failure since the last `begin`, in run order. */
  disabled(): ClientSystemId[] { return this.ordered.filter((s) => this.off.has(s.id)).map((s) => s.id); }
  isOff(id: ClientSystemId): boolean { return this.off.has(id); }

  /**
   * A system broke (a hook threw, or code Game ran on its behalf did): say so once and switch it off until the next
   * `begin`. A broken system must cost the player that system, never the frame loop.
   */
  fail(id: ClientSystemId, where: string, e: unknown): void {
    const first = !this.off.has(id); this.off.add(id);
    console.error(`[system ${id}] ${where} threw${first ? '; switched off until the next match' : ''}:`, e);
    if (first) this.onOff?.(id);
  }
  /**
   * One guarded hook call. A system that is off only gets its `dispose`. Hooks take at most four arguments after none
   * (render: g, renderer, scene, camera); they are passed one by one so a call allocates nothing (no rest array, no
   * apply array): run / first / any happen many times every frame.
   */
  private call(s: GameSystem, hook: ClientHook, a: unknown, b: unknown, c: unknown, d: unknown): unknown {
    if (this.off.has(s.id) && hook !== 'dispose') return undefined;
    const f = s[hook] as AnyHook | undefined; if (!f) return undefined;
    try { return f.call(s, a, b, c, d); } catch (e) { this.fail(s.id, hook, e); return undefined; }
  }

  /** The match starts: a running one is ended first, switched-off systems get a new chance, then `start` runs. */
  begin(g: GameCtx, init: MatchInit): void { this.end(g); this.off.clear(); this.live = true; this.run('start', g, init); }
  /** The match ends: `dispose` on every system, exactly once per `begin` (a stop without a start does nothing). */
  end(g: GameCtx): void { if (!this.live) return; this.live = false; this.run('dispose', g); }

  /** Calls `hook` on every system that has it, in order. */
  run<K extends ClientHook>(hook: K, ...args: HookArgs<K>): void;
  run(hook: ClientHook, a?: unknown, b?: unknown, c?: unknown, d?: unknown): void {
    const o = this.ordered; for (let i = 0; i < o.length; i++) this.call(o[i], hook, a, b, c, d);
  }
  /** Calls `hook` in order until one returns true (reconcile, predict, camera, use, render): exclusive ownership. Returns whether any did. */
  first<K extends ClientHook>(hook: K, ...args: HookArgs<K>): boolean;
  first(hook: ClientHook, a?: unknown, b?: unknown, c?: unknown, d?: unknown): boolean {
    const o = this.ordered; for (let i = 0; i < o.length; i++) if (this.call(o[i], hook, a, b, c, d) === true) return true;
    return false;
  }
  /** Calls `hook` on EVERY system, in order, and returns whether any returned true (event): nobody can hide it from a later system. */
  any<K extends ClientHook>(hook: K, ...args: HookArgs<K>): boolean;
  any(hook: ClientHook, a?: unknown, b?: unknown, c?: unknown, d?: unknown): boolean {
    let hit = false; const o = this.ordered;
    for (let i = 0; i < o.length; i++) if (this.call(o[i], hook, a, b, c, d) === true) hit = true;
    return hit;
  }
  /** Collects the non-null results of `usePrompt` in order. */
  prompts(g: GameCtx): UsePrompt[] {
    const out: UsePrompt[] = [];
    for (const s of this.ordered) { const p = this.call(s, 'usePrompt', g, undefined, undefined, undefined) as UsePrompt | null | undefined; if (p) out.push(p); }
    return out;
  }
}

/**
 * Where a HUD panel is drawn. App.tsx has one container per region and draws the registered panels into it in
 * CLIENT_SYSTEMS order; the first panel sits nearest the v1 element the region belongs to. A region with nothing drawn
 * in it takes no room, so a panel that returns null leaves the v1 HUD exactly as it was.
 *   top     a row at the top right, above the kill feed, filling from the right: money, exposure meter, scene name
 *   left    a row above the health bar, filling from the left: stamina, wounds, effects. Keep it under 34 px high
 *   bottom  a row beside the weapon block (the taxi dials when driving). With a mouse it is left of the block and fills
 *           leftwards; on a touch screen it is right of the block, fills rightwards and must stay under 24 px high (it
 *           runs under the on-screen buttons). The bag
 *   right   with a mouse a column above the weapon block, filling upwards: seat list, turret rounds, hover assist. On
 *           a touch screen that corner is buttons, so it is a second row at the top right, between `top` and the kill feed
 *   center  a column above the v1 prompts, under the crosshair: the use prompt, a channel's progress bar, the throw
 *           wind-up. Not drawn on the victory screen
 *   full    the whole screen, above the other regions, below the score table, the gear and the victory screen. The
 *           panel places itself (position: absolute): kill replay, buy menu, a vignette
 * The HUD lets clicks and touches through to the game. A panel that wants them sets `pointer-events: auto` on that
 * element (a <button> has it already).
 */
export type HudSlot = 'top' | 'left' | 'right' | 'bottom' | 'center' | 'full';
/**
 * A system's HUD view: a React component. `reads` names the HudSlices fields it shows: its `hud` prop then carries
 * those fields and no others, and it is drawn again only when the data of one of them changed. Without `reads` it gets
 * every field and is drawn again whenever any of them changes.
 */
export interface HudPanel { id: ClientSystemId; slot: HudSlot; reads?: readonly (keyof HudSlices)[]; view: ComponentType<{ hud: Readonly<HudSlices> }> }
const panelList: HudPanel[] = [];
/** Registers the panel of a system (called once from client/src/ui/panels/<system>.tsx). One panel per system. */
export function addPanel(p: HudPanel): void {
  if (!CLIENT_SYSTEMS.includes(p.id)) throw new Error(`unknown system id: ${p.id}`);
  if (panelList.some((q) => q.id === p.id)) throw new Error(`panel registered twice: ${p.id}`);
  panelList.push(p);
}
/** The registered panels in CLIENT_SYSTEMS order (App.tsx draws them; `slot` filters one container's share). */
export function hudPanels(slot?: HudSlot): HudPanel[] {
  return CLIENT_SYSTEMS.flatMap((id) => panelList.filter((p) => p.id === id && (slot === undefined || p.slot === slot)));
}
