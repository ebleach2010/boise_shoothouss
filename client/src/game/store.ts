/** Tiny external store that the React HUD subscribes to. The game loop writes, React reads (at ~12 Hz). */
import type { LobbyState } from '@dr/shared';

export interface KillFeedItem { id: number; text: string; sub?: string; color: string; at: number }
export interface ScoreRow { id: number; name: string; color: number; kills: number; streak: number; deaths: number; height: number; connected: boolean; bot: boolean; alive: boolean }
export interface HudState {
  screen: 'menu' | 'lobby' | 'game';
  lobby: LobbyState | null; you: number; error: string; loading: string;
  hp: number; maxHp: number; height: number; kills: number; streak: number; mult: number; winHeight: number; tallest: number; tallestName: string; killsNeeded: number;
  weapon: number; mag: number; reserve: number; grenades: number; healthPacks: number; inv: number; reloading: boolean;
  flash: boolean; rampage: boolean; rampageOk: boolean; rampageHint: string; cover: boolean; peek: boolean; alive: boolean; respawnIn: number; protectedNow: boolean;
  inVehicle: boolean; speedMph: number; engine: boolean; lights: boolean; throttle: number; canEnter: boolean; tooBig: boolean; canPickup: string; nearWall: boolean;
  feed: KillFeedItem[]; scores: ScoreRow[]; banner: string; bannerAt: number; hitAt: number; hurtAt: number;
  fps: number; frameP95: number; draws: number; tris: number; mem: number; ping: number; net: string; chunks: number;
  victory: null | { name: string; color: number; height: number; mult: number; kills: number; dur: number; you: boolean };
  pointerLocked: boolean; touch: boolean;
}
export const hud: HudState = {
  screen: 'menu', lobby: null, you: -1, error: '', loading: '',
  hp: 100, maxHp: 100, height: 0.1524, kills: 0, streak: 0, mult: 1, winHeight: 392, tallest: 98, tallestName: '', killsNeeded: 12,
  weapon: 0, mag: 8, reserve: 16, grenades: 0, healthPacks: 0, inv: 3, reloading: false,
  flash: false, rampage: false, rampageOk: false, rampageHint: '', cover: false, peek: false, alive: true, respawnIn: 0, protectedNow: false,
  inVehicle: true, speedMph: 0, engine: true, lights: false, throttle: 0, canEnter: false, tooBig: false, canPickup: '', nearWall: false,
  feed: [], scores: [], banner: '', bannerAt: 0, hitAt: 0, hurtAt: 0,
  fps: 0, frameP95: 0, draws: 0, tris: 0, mem: 0, ping: 0, net: 'offline', chunks: 0, victory: null, pointerLocked: false, touch: false,
};
let version = 0;
const subs = new Set<() => void>();
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getVersion = () => version;
export function emit() { version++; subs.forEach((f) => f()); }
export function patch(p: Partial<HudState>) { Object.assign(hud, p); emit(); }
