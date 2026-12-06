/**
 * Deterministic movement steps. The server runs these for authority; the client runs the very
 * same functions for prediction and replays un-acknowledged inputs after each server snapshot.
 */
import { CONFIG, playerRadius, playerSpeed } from './config';
import { clamp } from './math';
import type { World } from './world';

export interface CoverState { b: number; e: number; s: number }
export interface MoveState { x: number; z: number; yaw: number; h: number; cover: CoverState | null; rampage: boolean; peek: number; moving: number }
export interface VehState { x: number; z: number; yaw: number; speed: number; engine: boolean }
export interface InputCmd {
  seq: number;
  mx: number; my: number;      // stick: right / forward, each -1..1
  yaw: number; pitch: number;  // look direction
  sneak: boolean; cover: boolean; rampage: boolean;
  throttle: number; steer: number; brake: boolean; // driving
}
export const DT = 1 / CONFIG.tickRate;
export const emptyInput = (seq = 0): InputCmd => ({ seq, mx: 0, my: 0, yaw: 0, pitch: 0, sneak: false, cover: false, rampage: false, throttle: 0, steer: 0, brake: false });

/** forward for a yaw (three.js convention: yaw 0 looks down -Z, positive yaw turns left) */
export const fwdX = (yaw: number) => -Math.sin(yaw);
export const fwdZ = (yaw: number) => -Math.cos(yaw);

const pos = { x: 0, z: 0 };

export function stepPlayer(p: MoveState, inp: InputCmd, dt: number, world: World, destroyed: Set<number>, rampageHits?: number[]) {
  p.yaw = inp.yaw;
  p.rampage = inp.rampage && p.h >= CONFIG.rampage.minHeight;
  let mx = clamp(inp.mx, -1, 1), my = clamp(inp.my, -1, 1);
  const mag = Math.hypot(mx, my); if (mag > 1) { mx /= mag; my /= mag; }
  const r = playerRadius(p.h);
  let speed = playerSpeed(p.h) * (inp.sneak ? CONFIG.player.sneakFactor : 1);
  // world-space wish direction
  const wx = Math.cos(p.yaw) * mx + fwdX(p.yaw) * my, wz = -Math.sin(p.yaw) * mx + fwdZ(p.yaw) * my;

  // ---- cover handling
  if (p.cover) {
    const b = world.buildings[p.cover.b];
    if (!inp.cover || destroyed.has(p.cover.b) || p.h > b.h || p.rampage) p.cover = null;
  } else if (inp.cover && !p.rampage) {
    const w = world.nearestWall(p.x, p.z, Math.max(0.5, p.h * 1.6) + r, p.h, destroyed);
    if (w && world.edge(world.buildings[w.b], w.e).len > r * 2) p.cover = { b: w.b, e: w.e, s: w.s };
  }
  p.peek = 0;
  if (p.cover) {
    const e = world.edge(world.buildings[p.cover.b], p.cover.e);
    if (wx * e.nx + wz * e.nz > 0.65 && Math.hypot(mx, my) > 0.5) p.cover = null; // pushing away from the wall leaves cover
    else {
      const peekMax = r * 1.7; const bl = world.buildings[p.cover.b];
      // walls are often several nearly collinear segments: keep sliding onto the next one instead of "peeking" into it
      if (p.cover.s > e.len) { const n2 = world.edge(bl, (p.cover.e + 1) % bl.n); if (n2.tx * e.tx + n2.tz * e.tz > 0.85) { p.cover = { b: p.cover.b, e: (p.cover.e + 1) % bl.n, s: p.cover.s - e.len }; return stepPlayer(p, inp, dt, world, destroyed, rampageHits); } }
      else if (p.cover.s < 0) { const pe = (p.cover.e + bl.n - 1) % bl.n; const n2 = world.edge(bl, pe); if (n2.tx * e.tx + n2.tz * e.tz > 0.85) { p.cover = { b: p.cover.b, e: pe, s: n2.len + p.cover.s }; return stepPlayer(p, inp, dt, world, destroyed, rampageHits); } }
      p.cover.s = clamp(p.cover.s + (wx * e.tx + wz * e.tz) * speed * CONFIG.player.coverSpeedFactor * dt, -peekMax, e.len + peekMax);
      const s = p.cover.s;
      pos.x = e.ax + e.tx * s + e.nx * (r + 0.01); pos.z = e.az + e.tz * s + e.nz * (r + 0.01);
      const tx = pos.x, tz = pos.z;
      world.collideCircle(pos, r, p.h, { destroyed });
      if (Math.hypot(pos.x - tx, pos.z - tz) > r * 0.8) { // something else is in the way at that spot
        p.cover.s = clamp(s, 0, e.len);
        pos.x = e.ax + e.tx * p.cover.s + e.nx * (r + 0.01); pos.z = e.az + e.tz * p.cover.s + e.nz * (r + 0.01);
      }
      p.peek = s < 0 ? -1 : s > e.len ? 1 : 0;
      p.moving = Math.abs(wx * e.tx + wz * e.tz) * CONFIG.player.coverSpeedFactor * (inp.sneak ? CONFIG.player.sneakFactor : 1);
      p.x = pos.x; p.z = pos.z;
      return;
    }
  }

  // ---- free movement (sub-stepped so nobody tunnels through thin walls at giant speeds)
  const dist = speed * dt * Math.min(1, Math.hypot(mx, my));
  const steps = Math.max(1, Math.min(8, Math.ceil(dist / Math.max(0.03, r * 0.9))));
  pos.x = p.x; pos.z = p.z;
  for (let i = 0; i < steps; i++) {
    pos.x += (wx * speed * dt) / steps; pos.z += (wz * speed * dt) / steps;
    world.collideCircle(pos, r, p.h, { destroyed, rampage: p.rampage, hits: rampageHits });
  }
  p.moving = Math.hypot(pos.x - p.x, pos.z - p.z) / dt / Math.max(0.001, playerSpeed(p.h));
  p.x = pos.x; p.z = pos.z;
}

const BUMPERS = [-1.45, 0, 1.45];
export function stepVehicle(v: VehState, inp: InputCmd, dt: number, world: World, destroyed: Set<number>) {
  const C = CONFIG.vehicle;
  const thr = v.engine ? clamp(inp.throttle, -1, 1) : 0;
  if (inp.brake) {
    v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), C.brake * dt);
  } else if (thr > 0.001) {
    const target = Math.pow(thr, 1.6) * C.maxSpeed; // gentle low end -> easy to hold a crawl
    if (v.speed < target) v.speed = Math.min(target, v.speed + C.accel * (1 - 0.6 * Math.max(0, v.speed) / C.maxSpeed) * dt);
    else v.speed = Math.max(target, v.speed - (C.coastDrag + C.airDrag * Math.abs(v.speed)) * dt);
  } else if (thr < -0.001) {
    if (v.speed > 0.3) v.speed = Math.max(0, v.speed - C.brake * -thr * dt);
    else v.speed = Math.max(thr * C.maxReverse, v.speed - C.accel * 0.6 * dt);
  } else {
    const drag = (C.coastDrag + C.airDrag * Math.abs(v.speed)) * dt;
    v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), drag);
  }
  const steer = clamp(inp.steer, -1, 1);
  const ang = (C.maxSteer * steer) / (1 + Math.abs(v.speed) / C.steerSpeedFalloff);
  v.yaw -= ((v.speed * Math.tan(ang)) / C.wheelBase) * dt;
  const fx = fwdX(v.yaw), fz = fwdZ(v.yaw);
  const steps = Math.max(1, Math.ceil((Math.abs(v.speed) * dt) / 0.8));
  for (let s = 0; s < steps; s++) {
    v.x += (fx * v.speed * dt) / steps; v.z += (fz * v.speed * dt) / steps;
    let px = 0, pz = 0;
    for (const o of BUMPERS) {
      pos.x = v.x + fx * o; pos.z = v.z + fz * o; const sx = pos.x, sz = pos.z;
      if (world.collideCircle(pos, 0.95, C.height, { destroyed, vehicle: true })) { px += pos.x - sx; pz += pos.z - sz; }
    }
    const pm = Math.hypot(px, pz);
    if (pm > 1e-4) {
      v.x += px; v.z += pz;
      const head = ((px / pm) * fx + (pz / pm) * fz) * Math.sign(v.speed || 1);
      v.speed *= head < -0.35 ? 0.25 : 0.94; // head-on crunch vs. scraping along a wall
      if (head < -0.35) break;
    }
  }
}
