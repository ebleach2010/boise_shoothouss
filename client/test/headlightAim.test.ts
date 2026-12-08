import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { fwdX, fwdZ } from '@dr/shared';
import { noseXZ } from '../src/vehicles/pose';

// The car's headlight beam is aimed with noseXZ of the body's own quaternion (client/src/game/vehicles.ts). It must
// point out of the front of the drawn model at every heading, and stay level-forward on a slope or in a roll.
describe('headlight beam aim follows the drawn body', () => {
  const out = [0, 0];
  it('matches the v1 forward for a flat body at every heading', () => {
    for (let k = 0; k < 64; k++) {
      const yaw = -Math.PI + (k / 64) * 2 * Math.PI; const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
      expect(noseXZ(q.x, q.y, q.z, q.w, out)).toBe(true);
      expect(out[0]).toBeCloseTo(fwdX(yaw), 9); expect(out[1]).toBeCloseTo(fwdZ(yaw), 9);
    }
  });
  it('is the ground projection of the model nose (-Z) when pitched and rolled', () => {
    for (let k = 0; k < 24; k++) {
      const yaw = k * 0.27, pitch = ((k % 5) - 2) * 0.2, roll = ((k % 7) - 3) * 0.15;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
      const nose = new THREE.Vector3(0, 0, -1).applyQuaternion(q); const l = Math.hypot(nose.x, nose.z);
      expect(noseXZ(q.x, q.y, q.z, q.w, out)).toBe(true);
      expect(out[0]).toBeCloseTo(nose.x / l, 9); expect(out[1]).toBeCloseTo(nose.z / l, 9);
      expect(out[0] * fwdX(yaw) + out[1] * fwdZ(yaw)).toBeGreaterThan(0.9); // still out of the front, never the rear
    }
  });
});
