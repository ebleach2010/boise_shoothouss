/**
 * The v1 taxi as core keeps it until Build 3's chassis takes over: the ground box that rays and the ram test see, the
 * answers core gives for it to services.vehicleBody / damageVehicle, and its phase of the tick (a driverless taxi
 * coasts to a stop, a driven one runs people over). Who sits in it, engine and lights are the seats system's;
 * stepping a driven taxi is Match.exec. Everything here skips a vehicle with a `kind`: those belong to their system.
 */
import { CONFIG, DT, VehState, Box, stepVehicle, emptyInput, fwdX, fwdZ, playerRadius, qfromYaw, quat } from '@dr/shared';
import type { Match } from './match';

const Q = quat(); // scratch (single thread; read before anything else can run)

/** The v1 taxi as a ground box for rays and the ram test. */
export function vehBox(v: VehState): Box {
  const C = CONFIG.vehicle;
  return { x: v.x, z: v.z, hu: C.length / 2, hv: C.width / 2, ux: fwdX(v.yaw), uz: fwdZ(v.yaw), h: C.height, clear: 0.2, kind: 'taxi' };
}

/**
 * The v1 answers of the two vehicle services. vehicles / heli replace them in their `init`, keep the function they
 * found and call it for the vehicles that are not theirs (v1 taxis: `kind` absent).
 */
export function taxiServices(m: Match) {
  m.services.vehicleBody = (v, out) => {
    if (v.gone || v.kind !== undefined) return false;
    const C = CONFIG.vehicle; qfromYaw(Q, v.yaw);
    out.id = v.id; out.x = v.x; out.y = C.height / 2; out.z = v.z; out.qx = Q.x; out.qy = Q.y; out.qz = Q.z; out.qw = Q.w;
    out.hx = C.width / 2; out.hy = C.height / 2; out.hz = C.length / 2;
    out.vx = fwdX(v.yaw) * v.speed; out.vy = 0; out.vz = fwdZ(v.yaw) * v.speed; out.mass = CONFIG.vehicles.taxi.mass;
    return true;
  };
  // a v1 taxi has no hit points of its own: its driver takes the armour share as a weapon hit, exactly as v1's hitscan did
  m.services.damageVehicle = (id, hp, by, cause) => {
    const v = m.vehicles[id]; if (!v || v.gone || v.kind !== undefined) return 0;
    const d = m.players.get(v.driver); if (d) m.damage(d, by, hp * CONFIG.vehicle.armor, cause, 1, undefined, by?.x, by?.z);
    return 0;
  };
}

/** After the player loop: driverless taxis keep rolling until drag stops them; occupied ones can run people over. */
export function taxiPhase(m: Match) {
  const idle = emptyInput();
  for (const veh of m.vehicles) {
    if (veh.gone || veh.kind !== undefined) continue;
    if (veh.driver < 0) { if (Math.abs(veh.speed) > 0.01) stepVehicle(veh, idle, DT, m.world, m.destroyedSet); continue; }
    if (CONFIG.features.move2 || Math.abs(veh.speed) < CONFIG.vehicle.ramMinSpeed) continue; // with move2 on, knockdown's strike is the one path
    const driver = m.players.get(veh.driver)!; const box = vehBox(veh);
    for (const q of [...m.players.values()]) {
      if (q === driver || !q.alive || q.vehicle >= 0 || q.h > 3 || m.time < q.ramUntil) continue;
      const ex = q.x - box.x, ez = q.z - box.z; const lu = ex * box.ux + ez * box.uz, lv = -ex * box.uz + ez * box.ux; const r = playerRadius(q.h);
      if (Math.abs(lu) < box.hu + r && Math.abs(lv) < box.hv + r) { q.ramUntil = m.time + 0.7; m.damage(q, driver, Math.abs(veh.speed) * CONFIG.vehicle.ramDamagePerMps, -3, 1, 1, box.x, box.z); }
    }
  }
}
