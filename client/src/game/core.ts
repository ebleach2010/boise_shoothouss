/**
 * What the pieces of the client game share with each other. Game implements it and hands itself to them; this is the
 * inside of the game (client/src/game only). Systems of Builds 1-8 never see it: they get GameCtx (system.ts).
 */
import type * as THREE from 'three';
import type { World } from '@dr/shared';
import { lerp, lerpAngle, clamp } from '@dr/shared';
import type { CityRenderer } from '../world/CityRenderer';
import type { Effects } from './Effects';
import type { Input } from './Input';
import type { MaterialHooks } from './materials';
import type { Prediction } from './predict';
import type { Players } from './players';
import type { Vehicles } from './vehicles';
import type { Pickups } from './pickups';

export interface Core {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly world: World | null;
  readonly destroyed: Set<number>;
  readonly you: number;
  readonly city: CityRenderer | null;
  readonly fx: Effects;
  readonly input: Input;
  readonly mats: MaterialHooks;
  readonly pred: Prediction;
  readonly players: Players;
  readonly vehicles: Vehicles;
  readonly pickups: Pickups;
  camYaw: number; camPitch: number;
  /** Camera shake 0..1, decays by itself. */
  shake: number;
  /** Set once somebody has won: the camera orbits the winner and input stops. */
  victory: { id: number; t: number } | null;
  /** performance.now() of my last death (respawn countdown). */
  deadAt: number;
}

/** One entry of an interpolation buffer: where a remote thing was at server time t. */
export interface Sample { t: number; x: number; z: number; yaw: number; pitch: number }
/** Interpolate a buffer at time t. False when it is empty. */
export function sample(buf: Sample[], t: number, out: Sample) {
  if (!buf.length) return false;
  let i = buf.length - 1; while (i > 0 && buf[i].t > t) i--;
  const a = buf[i], b = buf[Math.min(i + 1, buf.length - 1)]; const k = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
  out.x = lerp(a.x, b.x, k); out.z = lerp(a.z, b.z, k); out.yaw = lerpAngle(a.yaw, b.yaw, k); out.pitch = lerp(a.pitch, b.pitch, k); return true;
}
/** Where the crosshair points. */
export function aimDir(g: { camYaw: number; camPitch: number }, out: THREE.Vector3) { const cp = Math.cos(g.camPitch); return out.set(-Math.sin(g.camYaw) * cp, Math.sin(g.camPitch), -Math.cos(g.camYaw) * cp); }
