/**
 * GameSystem: how Builds 1-8 add to the client without all editing Game.ts (D8). The mirror image of
 * server/src/gameplay/system.ts.
 *
 * A system is one file under client/src/game/systems/ exporting an object with an `id` and the hooks it needs; its
 * meshes, shaders and sounds live in their own folders (client/src/lighting, vehicles, items, ...) and the system is
 * the only thing that knows about them. Game owns a GameSystems registry and calls the hooks at fixed points
 * (migration step C1 in docs/BUILD_CONTRACTS.md adds those calls; until then Game.ts is untouched and no system runs).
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
 *      controls   a row in config/controls.ts, read with g.pressed / g.held / g.lookDelta. Never a listener.
 *      HUD data   fields added to HudSlices by declaration merging IN THE SYSTEM'S FILE
 *                 (`declare module '../system' { interface HudSlices { money?: number } }`), written in `hud`.
 *                 Two systems never write the same field.
 *      HUD view   one React component per system in client/src/ui/panels/<system>.tsx with its own CSS file,
 *                 registered with addPanel; App.tsx draws the registered panels and is not edited again.
 *      quality    per-preset numbers of a system live in client/src/config/<system>.ts as a Record<Quality, ...>
 *                 indexed by g.quality; the QUALITY record in settings.ts keeps its shape. Client-only tunables
 *                 (visual, audio) go in the same file, never in shared config.ts.
 *      city       g.decorate (venue signs, counters, lamps, window layers) and g.onMaterial (shader patches).
 *      picture    g.setPass for a full-screen pass (drunk blur, exposure); the `render` hook to replace the frame.
 *  - Everything a system creates on the GPU or the audio graph is released in `dispose`.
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
 *   bag        systems/bag.ts         foundation C1 (3, 5, 6, 7 use it)   MeSnap.bag panel, item selection, `act item`
 *   economy    systems/economy.ts     6   money, venue counters and the buy menu, crates (`crate` public, `loot` private)
 *   interact   systems/interact.ts    3   the single "use" prompt (pickInteraction) shared by seats, counters, crates, items
 *   replay     systems/replay.ts      5   kill replay playback and camera lock
 *   scenes     systems/scenes.ts      foundation C3 / 8   scene picker hooks, benchmark overlays, debug commands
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
  /** The drawn vehicle, or null. */
  vehicleView(id: number): VehicleView | null;
  /** Replace the view Game made for a vehicle (a taxi for every VSnap) with one from createVehicle(kind). Game adds it to the scene and disposes the one it replaces; null puts Game's default back. */
  setVehicleView(id: number, view: VehicleView | null): void;
  /** While held, Game does not pose that character / vehicle each frame (position, heading, animation input): the holding system does, in `update`. Game releases the hold itself when the thing leaves the match. */
  holdPlayer(id: number, hold: boolean): void;
  holdVehicle(id: number, hold: boolean): void;

  // ---- controls (client/src/config/controls.ts) ----
  /** True during the one frame in which the action's key or button went down (and its context is live). */
  pressed(action: ControlId): boolean;
  /** True while it is down. */
  held(action: ControlId): boolean;
  /** Pointer motion since the last frame, radians after sensitivity and invert. With `take` this frame's motion is NOT added to the look direction: the pilot's mouse cyclic uses it instead, and a gunner's look stays free. */
  lookDelta(out: { x: number; y: number }, take?: boolean): void;

  // ---- city and picture ----
  /** Attach an object to a building (sign, counter, lamp, window layer). Game hides it when the building collapses and disposes it with the city. */
  decorate(buildingId: number, obj: THREE.Object3D): void;
  /** Call `fn` for every material of the city, props, vehicles and characters, those that exist and those made later (one function per system; null removes it). */
  onMaterial(system: ClientSystemId, fn: ((m: THREE.Material, kind: MaterialKind) => void) | null): void;
  /** Install (or with null remove) this system's full-screen pass: a material with a `tDiffuse` uniform, drawn after the scene in CLIENT_SYSTEMS order. With no pass installed Game renders straight to the screen, as today. */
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
   * A game event. EVERY system sees every event (GameSystems.any). Return true to make Game skip its own v1 handling
   * of it (tracer, sound); that never hides the event from another system. Branch on the sign of `w` before using it
   * as a weapon index: a turret `shot` carries CAUSE.turret.
   */
  event?(g: GameCtx, e: GameEvent): boolean | void;
  /** Any other server message (replay, echo). */
  message?(g: GameCtx, m: ServerMsg): void;
  /** The input command being built for this tick, before it is sent and predicted: a system may change it (sprint and roll bits, mouse cyclic into mx / my, replay lock). Drunk drift is NOT applied here: the step function adds it from MoveV2.ph. */
  input?(g: GameCtx, cmd: InputCmd): void;
  /** Advance the predicted local state by one command. Return true when handled (same ownership rule as reconcile). */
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
  /** The "use" key was pressed. Return true when handled. */
  use?(g: GameCtx): boolean;
  /** About 12 times a second: write this system's HudSlices fields. */
  hud?(g: GameCtx, h: HudSlices): void;
  /** Add to Game.debugState() (end-to-end tests and capture scripts read it). */
  debug?(g: GameCtx, out: Record<string, unknown>): void;
  /** The quality preset changed: resize pools, rebuild what depends on it. */
  quality?(g: GameCtx, q: Quality): void;
  /** The match ended or the page is leaving it: release GPU and audio resources. */
  dispose?(g: GameCtx): void;
}
export type ClientHook = Exclude<keyof GameSystem, 'id'>;
type HookArgs<K extends ClientHook> = Parameters<NonNullable<GameSystem[K]>>;
type AnyHook = (...a: unknown[]) => unknown;

/** Holds the client systems and runs their hooks in CLIENT_SYSTEMS order. */
export class GameSystems {
  private byId = new Map<ClientSystemId, GameSystem>();
  private ordered: GameSystem[] = [];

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

  /** Calls `hook` on every system that has it, in order. */
  run<K extends ClientHook>(hook: K, ...args: HookArgs<K>): void {
    for (const s of this.ordered) { const f = s[hook] as AnyHook | undefined; if (f) f.apply(s, args); }
  }
  /** Calls `hook` in order until one returns true (reconcile, predict, camera, use, render): exclusive ownership. Returns whether any did. */
  first<K extends ClientHook>(hook: K, ...args: HookArgs<K>): boolean {
    for (const s of this.ordered) { const f = s[hook] as AnyHook | undefined; if (f && f.apply(s, args) === true) return true; }
    return false;
  }
  /** Calls `hook` on EVERY system, in order, and returns whether any returned true (event): nobody can hide it from a later system. */
  any<K extends ClientHook>(hook: K, ...args: HookArgs<K>): boolean {
    let hit = false;
    for (const s of this.ordered) { const f = s[hook] as AnyHook | undefined; if (f && f.apply(s, args) === true) hit = true; }
    return hit;
  }
  /** Collects the non-null results of `usePrompt` in order. */
  prompts(g: GameCtx): UsePrompt[] {
    const out: UsePrompt[] = [];
    for (const s of this.ordered) { const p = s.usePrompt?.(g); if (p) out.push(p); }
    return out;
  }
}

/** Where a HUD panel is laid out; the HUD layer has one flex container per slot. */
export type HudSlot = 'top' | 'left' | 'right' | 'bottom' | 'center' | 'full';
/** A system's HUD view: a React component that receives the HudSlices (about 12 Hz). */
export interface HudPanel { id: ClientSystemId; slot: HudSlot; view: ComponentType<{ hud: Readonly<HudSlices> }> }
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
