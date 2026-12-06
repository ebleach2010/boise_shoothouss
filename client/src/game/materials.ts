/**
 * GameCtx.onMaterial: one function per system, told once about every material the game draws the world with (city,
 * props, vehicles, characters), those alive when it registers and those reported later. Game reports materials as it
 * creates things; nothing here looks at the scene per frame.
 */
import type * as THREE from 'three';
import { CLIENT_SYSTEMS, type ClientSystemId, type GameSystems, type MaterialKind } from './system';

export type MaterialFn = (m: THREE.Material, kind: MaterialKind) => void;
interface Slot { id: ClientSystemId; fn: MaterialFn; seen: WeakSet<THREE.Material> }

export class MaterialHooks {
  private slots: Slot[] = [];
  private live = new Map<THREE.Material, MaterialKind>();
  constructor(private systems: GameSystems) {}

  /** Install, replace or (null) remove a system's function. A new function is called for everything alive right now. */
  set(id: ClientSystemId, fn: MaterialFn | null) {
    const old = this.slots.find((s) => s.id === id); if (old?.fn === fn) return;
    this.slots = this.slots.filter((s) => s.id !== id); if (!fn) return;
    const slot: Slot = { id, fn, seen: new WeakSet() }; this.slots.push(slot);
    this.slots.sort((a, b) => CLIENT_SYSTEMS.indexOf(a.id) - CLIENT_SYSTEMS.indexOf(b.id));
    for (const [m, kind] of this.live) this.tell(slot, m, kind);
  }
  /** A material is in use. Reporting it again is free; it is forgotten when it is disposed or the match ends. */
  add(m: THREE.Material, kind: MaterialKind) {
    if (!this.live.has(m)) { this.live.set(m, kind); m.addEventListener('dispose', this.gone); }
    for (const s of this.slots) this.tell(s, m, kind);
  }
  /** Report every material found under `root`. */
  scan(root: THREE.Object3D, kind: MaterialKind) {
    root.traverse((o) => { const m = (o as THREE.Mesh).material; if (!m) return; if (Array.isArray(m)) for (const x of m) this.add(x, kind); else this.add(m, kind); });
  }
  /** The match ended: forget what was alive and every function. Shared materials are reported again by the next match. */
  clear() { for (const m of this.live.keys()) m.removeEventListener('dispose', this.gone); this.live.clear(); this.slots = []; }

  private gone = (e: { target: THREE.Material }) => { e.target.removeEventListener('dispose', this.gone); this.live.delete(e.target); };
  private tell(s: Slot, m: THREE.Material, kind: MaterialKind) {
    if (s.seen.has(m) || this.systems.isOff(s.id)) return; s.seen.add(m);
    try { s.fn(m, kind); } catch (e) { this.systems.fail(s.id, 'onMaterial', e); }
  }
}
