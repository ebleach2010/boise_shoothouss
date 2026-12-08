/** Tiny external store that the React HUD subscribes to. The game loop writes, React reads (at ~12 Hz). */
import type { LobbyState } from '@dr/shared';
import type { HudSlices } from './system';

export interface KillFeedItem { id: number; text: string; sub?: string; color: string; at: number }
export interface ScoreRow { id: number; name: string; color: number; kills: number; streak: number; deaths: number; height: number; connected: boolean; bot: boolean; alive: boolean }
export interface HudState {
  screen: 'menu' | 'lobby' | 'game';
  lobby: LobbyState | null; you: number; error: string; loading: string;
  /** Not empty when the browser refused to start the graphics system (no WebGL): nothing can be played, the menu says so. */
  gfx: string;
  hp: number; maxHp: number; height: number; kills: number; streak: number; mult: number; winHeight: number; tallest: number; tallestName: string; killsNeeded: number;
  weapon: number; mag: number; reserve: number; grenades: number; healthPacks: number; inv: number; reloading: boolean;
  flash: boolean; rampage: boolean; rampageOk: boolean; rampageHint: string; cover: boolean; peek: boolean; alive: boolean; respawnIn: number; protectedNow: boolean;
  inVehicle: boolean; speedMph: number; engine: boolean; lights: boolean; throttle: number; canEnter: boolean; tooBig: boolean; canPickup: string; nearWall: boolean;
  feed: KillFeedItem[]; scores: ScoreRow[]; banner: string; bannerAt: number; hitAt: number; hurtAt: number;
  fps: number; frameP95: number; draws: number; tris: number; mem: number; ping: number; net: string; chunks: number;
  victory: null | { name: string; color: number; height: number; mult: number; kills: number; dur: number; you: boolean };
  pointerLocked: boolean; touch: boolean;
  /** The debug overlay is open (the `debug` row of the controls table, or the settings panel). */
  debug: boolean;
}
export const hud: HudState = {
  screen: 'menu', lobby: null, you: -1, error: '', loading: '', gfx: '',
  hp: 100, maxHp: 100, height: 0.1524, kills: 0, streak: 0, mult: 1, winHeight: 392, tallest: 98, tallestName: '', killsNeeded: 12,
  weapon: 0, mag: 8, reserve: 16, grenades: 0, healthPacks: 0, inv: 3, reloading: false,
  flash: false, rampage: false, rampageOk: false, rampageHint: '', cover: false, peek: false, alive: true, respawnIn: 0, protectedNow: false,
  inVehicle: true, speedMph: 0, engine: true, lights: false, throttle: 0, canEnter: false, tooBig: false, canPickup: '', nearWall: false,
  feed: [], scores: [], banner: '', bannerAt: 0, hitAt: 0, hurtAt: 0,
  fps: 0, frameP95: 0, draws: 0, tris: 0, mem: 0, ping: 0, net: 'offline', chunks: 0, victory: null, pointerLocked: false, touch: false, debug: false,
};
/**
 * The HUD fields of the systems (HudSlices, system.ts). Each system writes its own in its `hud` hook; Game then calls
 * publishSlices, which works out what really changed. A SLICE is one field: React components subscribe to the fields
 * they show (watchSlices) and are told only when one of those holds different DATA than last time. A system that
 * writes the same numbers twelve times a second, into a new object or the old one, causes no drawing at all.
 * Slices hold plain data only: numbers, strings, booleans, null, arrays and plain objects of those.
 */
export const slices: HudSlices = {};
export type SliceKey = keyof HudSlices;
const shown: Record<string, unknown> = {};                 // what subscribers were last told: a private copy per field
const sliceVer: Record<string, number> = {};               // counts the changes of each field
const sliceSubs = new Map<string, Set<() => void>>();
let anyVer = 0; const anySubs = new Set<() => void>();     // "every field": panels that did not say which ones they read

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b); if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}
function copy<T>(v: T): T {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) return v.map(copy) as T;
  const o: Record<string, unknown> = {}; for (const k of Object.keys(v)) o[k] = copy((v as Record<string, unknown>)[k]); return o as T;
}
const badField = new Set<string>(); // fields that could not be compared or copied, reported once each
/**
 * Compare every field of `slices` with what was shown last and tell the subscribers of those that differ. Returns the
 * changed fields. Never throws: a field that cannot be compared or copied (a cycle, a getter that throws) is dropped
 * from the store and reported once, the other fields are published as usual, and a subscriber that throws is
 * reported without stopping the others.
 */
export function publishSlices(): string[] {
  const now = slices as Record<string, unknown>; const changed: string[] = [];
  for (const k of new Set([...Object.keys(shown), ...Object.keys(now)])) {
    try {
      if (now[k] === undefined) { if (!(k in shown)) continue; delete shown[k]; } // a field set to undefined is a field that is not there
      else if (k in shown && same(shown[k], now[k])) continue;
      else shown[k] = copy(now[k]);
    } catch (e) {
      if (!badField.has(k)) { badField.add(k); console.error(`[hud] slice "${k}" holds something that is not plain data; it is left out:`, e); }
      try { delete now[k]; } catch { /* a frozen slices object: nothing more to do */ }
      if (!(k in shown)) continue; delete shown[k];
    }
    sliceVer[k] = (sliceVer[k] ?? 0) + 1; changed.push(k);
  }
  if (!changed.length) return changed;
  anyVer++; const told = new Set<() => void>(); // a subscriber of two changed fields hears once
  for (const k of changed) sliceSubs.get(k)?.forEach((f) => told.add(f));
  anySubs.forEach((f) => told.add(f));
  told.forEach((f) => { try { f(); } catch (e) { console.error('[hud] a slice subscriber threw:', e); } });
  return changed;
}
/** The match is over: every field goes, and whoever showed one is told. */
export function clearSlices(): void { for (const k of Object.keys(slices)) delete (slices as Record<string, unknown>)[k]; publishSlices(); }
/** Call `f` when one of these fields changes (no list = any field). Returns the unsubscribe function. */
export function watchSlices(keys: readonly SliceKey[] | undefined, f: () => void): () => void {
  if (!keys) { anySubs.add(f); return () => { anySubs.delete(f); }; }
  for (const k of keys) { let s = sliceSubs.get(k); if (!s) sliceSubs.set(k, s = new Set()); s.add(f); }
  return () => { for (const k of keys) sliceSubs.get(k)?.delete(f); };
}
/** A number that changes exactly when one of these fields does (no list = any field): the snapshot React compares. */
export function slicesVersion(keys?: readonly SliceKey[]): number {
  if (!keys) return anyVer;
  let v = 0; for (const k of keys) v += sliceVer[k] ?? 0; return v;
}
/** The published values of these fields and of no others (no list = all of them), as a new object. The values are the store's copies: read, never write. */
export function readSlices(keys?: readonly SliceKey[]): Readonly<HudSlices> {
  const out: Record<string, unknown> = {};
  for (const k of keys ?? Object.keys(shown)) if (k in shown) out[k] = shown[k];
  return out as HudSlices;
}

let version = 0;
const subs = new Set<() => void>();
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getVersion = () => version;
export function emit() { version++; subs.forEach((f) => f()); }
export function patch(p: Partial<HudState>) { Object.assign(hud, p); emit(); }
