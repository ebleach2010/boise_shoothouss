/**
 * rampage: what a giant does to the small by walking (v1 code, moved at S3). Owns the stomp: at the end of a moving
 * player's turn (playerPost) everyone at least stomp.ratio times smaller under its feet takes stomp.damage, at most
 * once per stomp.interval each (Player.ramUntil, the cool-down a victim shares with the v1 taxi ram).
 * Walking through buildings is not here: the shared movement step reports the buildings hit and core flattens them
 * (Match.destroyBuilding, which draws the debris seed from the main generator).
 */
import { CONFIG, CAUSE, playerRadius } from '@dr/shared';
import type { Player } from '../match';
import type { MatchHost, MatchSystem } from '../system';

function stomp(m: MatchHost, p: Player) {
  const S = CONFIG.stomp; const r = playerRadius(p.h) * 0.85;
  for (const q of [...m.players.values()]) {
    if (q === p || !q.alive || q.vehicle >= 0 || p.h < q.h * S.ratio || m.time < q.ramUntil) continue;
    if (Math.hypot(q.x - p.x, q.z - p.z) > r) continue;
    if (m.world.buildingAt(q.x, q.z, m.destroyedSet) && !m.world.buildingAt(p.x, p.z, m.destroyedSet)) continue; // sheltered indoors
    q.ramUntil = m.time + S.interval; m.damage(q, p, S.damage, CAUSE.stomp, 1, undefined, p.x, p.z);
  }
}

export function rampage(): MatchSystem {
  return {
    id: 'rampage',
    playerPost(m, p) { if (p.alive && p.vehicle < 0 && p.moving > 0.2) stomp(m, p); },
  };
}
