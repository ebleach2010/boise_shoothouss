/**
 * Debug scenes on the client (foundation C3; Build 8 adds the benchmark overlays and the debug commands): which scene
 * the host picked in the lobby is running and how far its script got, as rows of the debug overlay and of
 * Game.debugState(). A normal match has no scene and this system reports nothing.
 */
import type { GameEvent, MatchInit } from '@dr/shared';
import type { GameCtx, GameSystem } from '../system';

class Scenes implements GameSystem {
  readonly id = 'scenes';
  private scene = '';
  private step = 0;      // last `scn` step; negative = the check of step -(step + 1) failed (shared/src/scenes.ts)

  start(_g: GameCtx, init: MatchInit) { this.scene = init.scene ?? ''; this.step = 0; }
  event(_g: GameCtx, e: GameEvent) { if (e.k === 'scn') { this.scene = e.id; this.step = e.st; } }
  debug(_g: GameCtx, out: Record<string, unknown>) {
    if (!this.scene) return;
    out.scene = this.scene; out.sceneStep = this.step;
    if (this.step < 0) out.sceneCheck = `FAILED at step ${-this.step - 1}`;
  }
  dispose() { this.scene = ''; this.step = 0; }
}
export const scenes = new Scenes();
