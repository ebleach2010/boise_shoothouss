/**
 * light (Build 1, CONFIG.features.lighting): the server half of the shared light model (shared/src/lighting). The
 * server decides who is lit, who is exposed and who sees whom; the client only draws what it is told.
 *
 *  - init         the static lights of the map and the PUBLIC world seed, generateStaticLights(world, venues, m.ws)
 *                 (MatchInit.ws carries the same number to every client, so both sides build the same list), and the
 *                 LightField over them. Venues: none while Build 6 is off; the client passes the same empty list, and
 *                 Build 6 switches both sides together.
 *  - afterFire    a FIREARM shot (isFirearm, or the helicopter turret) lights its muzzle from the first tick that
 *                 simulates it (m.tickN + 1: fire() runs between ticks) and exposes the shooter for
 *                 exposureTicks('muzzle') = 12 ticks (0.4 s) from that tick. A blade, a grenade throw do neither.
 *  - postTick     every exposure.evalTicks ticks (and on the first tick): the dynamic lights of this moment
 *                 (collectDynamicLights from players and vehicles, ascending id), each living character's
 *                 illumination (actorIllumination), every exposing beam (the tactical flashlight) against every other
 *                 living character (beamHits against the side of the body facing the light: exposed for
 *                 exposureTicks('flash') = 38 ticks, 1.25 s, from this tick), and per observer the list of exposed characters whose "!" it may see (canSeeMarker: line
 *                 of sight from its eye, range; never through walls).
 *                 Between evaluations a little of the field is baked ahead around the players, inside
 *                 light.field.serverMsPerTick (measured here, outside shared/, and turned into a ray count). It can
 *                 only make a later sample cheaper, never change it. One corner can cost several budgets (its
 *                 raw neighbours): an overrun is paid back by skipping the next prefetches.
 *  - onDestroy    the building's lights go dark and its walls stop casting shadows (LightField.invalidate).
 *  - services     illumination (the last evaluation), canSee (canSeeTarget from the observer's eye, with the target's
 *                 last illumination: the bots system asks this, so a bot is as blind in the dark as a player),
 *                 expose (any system can expose a player for some ticks).
 *  - writeMe      MeSnap.il (my illumination, 0..15, always sent while the switch is on), xp (ticks I stay exposed,
 *                 omitted at 0), ex (ids of exposed players whose "!" I may see, omitted when empty; anyone whose
 *                 exposure ran out since the evaluation is left out).
 *  - hidePlayer   (only asked while exposure.cullHidden is on, which it is not: docs/BUILD_CONTRACTS.md, open questions)
 *                 a player the viewer cannot make out.
 * The tactical flashlight's damage rule (x2 dealt, x2 taken) is NOT here: it stays on the v1 path (combat.ts, flashOn,
 * applied by m.damage only), and this system has no modifyDamage, so damageExact never sees it.
 * Every hook is a no-op while CONFIG.features.lighting is off and no service is installed: the game is the v1 game.
 * REGISTRATION (systems/index.ts rule): in BUILTIN since Build 1's switch-on commit, which set CONFIG.features.lighting,
 * re-recorded server/test/golden.test.ts C (bots that cannot see in the dark play differently: 91564489 -> 53b5532a) and
 * the built-in lists of server/test/systems.test.ts, server/test/hooks.test.ts and shared/test/config2.test.ts.
 * Nothing here draws a random number. All timers are integer ticks.
 */
import {
  CAUSE, CONFIG, LightField, WEAPON_ORDER, actorIllumination, beamHits, canSeeMarker, canSeeTarget, collectDynamicLights, exposureTicks,
  generateStaticLights, isFirearm, playerRadius, quantIllum, type DynLight, type LightActor, type LightVehicle, type Seen, type StaticLight, type Venue, type WeaponId,
} from '@dr/shared';
import type { Player } from '../match';
import type { MatchHost, MatchSystem, VehicleBody } from '../system';
import { flashOn } from '../combat';

const on = () => CONFIG.features.lighting;
/** Radius of the ground baked ahead around a player, m: the cells a character reaches in a few seconds. */
const PREFETCH_R = 48;

/** Per character. */
interface LightState {
  il: number;                           // illumination 0..1 at the last evaluation
  xpEnd: number;                        // exposed while m.tickN < xpEnd
  muzzle: number;                       // first tick that simulates the last firearm shot, -1 = none this life
  ex: number[];                         // ids of exposed players whose "!" this observer may see (last evaluation)
}

/** What the light system exposes besides its hooks (tests, the bench, the debug overlay). */
export interface LightSystem extends MatchSystem {
  readonly field: LightField | null;
  readonly lights: readonly StaticLight[];
  /** Per-player state, or undefined (switch off, unknown id). */
  state(id: number): Readonly<LightState> | undefined;
  /** Dynamic lights of the last evaluation. */
  dynamic(): readonly DynLight[];
  /** Work counters: evaluations run, field rays they cast (on-demand corner bakes) and their time; the same for prefetching. Clock readings: never fed back into an answer. */
  readonly stats: { evals: number; evalRays: number; evalMs: number; evalMaxMs: number; prefetchRays: number; prefetchMs: number; prefetchMaxMs: number };
}

const seenOf = (p: Player, il: number, out: Seen): Seen => { out.x = p.x; out.y = p.y ?? 0; out.z = p.z; out.h = p.h; out.il = il; return out; };
const firearmShot = (weapon: number) => weapon === CAUSE.turret || (weapon >= 0 && weapon < WEAPON_ORDER.length && isFirearm(WEAPON_ORDER[weapon] as WeaponId));

export function light(): LightSystem {
  const st = new Map<number, LightState>();
  const dyn: DynLight[] = []; let nDyn = 0;
  const actors: LightActor[] = []; const vehicles: LightVehicle[] = [];
  const order: Player[] = [];
  const BODY: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 };
  const A: Seen = { x: 0, y: 0, z: 0, h: 1, il: 0 }, B: Seen = { x: 0, y: 0, z: 0, h: 1, il: 0 };
  const seeCache = new Map<number, boolean>(); let seeTick = -1;
  let evaluated = false, prefetchNext = 0, rest = 0, rayUs = CONFIG.light.field.rayCostUs;
  const stats = { evals: 0, evalRays: 0, evalMs: 0, evalMaxMs: 0, prefetchRays: 0, prefetchMs: 0, prefetchMaxMs: 0 };

  const S = (id: number): LightState => { let s = st.get(id); if (!s) { s = { il: 0, xpEnd: 0, muzzle: -1, ex: [] }; st.set(id, s); } return s; };
  const expose = (m: MatchHost, p: Player, ticks: number) => { const s = S(p.id), end = m.tickN + Math.max(0, Math.round(ticks)); if (end > s.xpEnd) s.xpEnd = end; };
  const live = (p: Player) => p.alive && !p.gone;

  /** The players in ascending id (determinism rule 3), into `order`. */
  function roster(m: MatchHost) {
    order.length = 0; for (const p of m.players.values()) if (!p.gone) order.push(p);
    order.sort((a, b) => a.id - b.id);
  }

  function evaluate(m: MatchHost) {
    const sys = self; const field = sys.field!; const world = m.world, destroyed = m.destroyedSet, amb = CONFIG.light.ambient;
    const rays0 = field.rays, t0 = performance.now(); roster(m);
    // 1. the dynamic lights of this moment
    let na = 0;
    for (const p of order) {
      const a = actors[na] ?? (actors[na] = { id: 0, x: 0, z: 0, h: 1, yaw: 0, pitch: 0, y: 0, flash: false, firearm: false, muzzleTick: -1, ember: false, hidden: true }); na++;
      a.id = p.id; a.x = p.x; a.z = p.z; a.y = p.y ?? 0; a.h = p.h; a.yaw = p.yaw; a.pitch = p.pitch;
      a.hidden = !p.alive || p.vehicle >= 0; a.flash = flashOn(p); a.firearm = isFirearm(p.weapon); a.muzzleTick = S(p.id).muzzle; a.ember = false;   // Build 5 lights the ember
    }
    actors.length = na;
    let nv = 0;
    for (const v of m.vehicles) {
      if (v.gone || !v.lights || !m.services.vehicleBody(v, BODY)) continue;
      const l = vehicles[nv] ?? (vehicles[nv] = { id: 0, kind: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, lights: false }); nv++;
      l.id = v.id; l.kind = v.kind ?? 0; l.x = BODY.x; l.y = BODY.y; l.z = BODY.z; l.qx = BODY.qx; l.qy = BODY.qy; l.qz = BODY.qz; l.qw = BODY.qw; l.lights = true;
    }
    vehicles.length = nv;
    nDyn = collectDynamicLights(actors, vehicles, m.tickN, dyn);
    // 2. how lit every living character is
    for (const p of order) {
      const s = S(p.id); if (!live(p)) { s.il = 0; continue; }
      s.il = actorIllumination(p.id, p.x, p.y ?? 0, p.z, p.h, isFirearm(p.weapon) && p.vehicle < 0, field, dyn, nDyn, world, destroyed, amb);
    }
    // 3. who a beam exposes (the holder never exposes itself; a head light's owner is a vehicle: its riders are left out)
    const flashT = exposureTicks('flash');
    for (let i = 0; i < nDyn; i++) {
      const l = dyn[i]; if (!l.exposes) continue;
      for (const q of order) {
        if (!live(q) || (l.kind === 'head' ? q.vehicle === l.owner : q.id === l.owner)) continue;
        // the beam is tested against the side of the body that faces it: beamHits takes an axis, and a giant's axis is
        // further from its skin than a flashlight reaches (392 m tall: 110 m), so the axis is moved towards the light by
        // the body's radius (never past the light). For a 1.7 m body that is 0.48 m
        const dx = l.x - q.x, dz = l.z - q.z, pd = Math.sqrt(dx * dx + dz * dz), r = playerRadius(q.h);
        const k = pd > 1e-6 ? Math.max(0, Math.min(r, pd - 0.05)) / pd : 0;
        if (beamHits(l, q.x + dx * k, q.y ?? 0, q.z + dz * k, q.h, world, destroyed)) expose(m, q, flashT);
      }
    }
    // 4. per observer: the exposed characters whose "!" it may see
    for (const o of order) {
      const so = S(o.id); so.ex.length = 0; if (!live(o)) continue;
      seenOf(o, so.il, A);
      for (const q of order) {
        if (q === o || !live(q)) continue; const sq = S(q.id); if (sq.xpEnd <= m.tickN) continue;
        if (canSeeMarker(A, seenOf(q, sq.il, B), world, destroyed)) so.ex.push(q.id);
      }
    }
    const dt = performance.now() - t0; stats.evals++; stats.evalRays += field.rays - rays0; stats.evalMs += dt; if (dt > stats.evalMaxMs) stats.evalMaxMs = dt; evaluated = true;
  }

  /** Bake a little of the field ahead around one living player per tick (round robin), inside the server's budget. */
  function prefetch(m: MatchHost) {
    const field = self.field!; if (rest > 0) { rest--; return; } if (!order.length) roster(m);
    const n = order.length; if (!n) return;
    for (let k = 0; k < n; k++) {
      const p = order[(prefetchNext + k) % n]; if (!live(p)) continue;
      prefetchNext = (prefetchNext + k + 1) % n;
      const budget = Math.max(1, Math.floor(CONFIG.light.field.serverMsPerTick * 1000 / rayUs));
      const r0 = field.rays, t0 = performance.now();
      field.bake(p.x, p.z, PREFETCH_R, 0, m.destroyedSet, budget);
      const dt = performance.now() - t0, r = field.rays - r0;
      stats.prefetchRays += r; stats.prefetchMs += dt; if (dt > stats.prefetchMaxMs) stats.prefetchMaxMs = dt;
      const ms = CONFIG.light.field.serverMsPerTick; if (dt > ms) rest = Math.min(30, Math.ceil(dt / ms) - 1);   // one corner can cost far more than the budget: pay the overrun back with idle ticks
      if (r >= 16) rayUs += ((dt * 1000) / r - rayUs) * 0.2;   // this machine's real cost of a ray, smoothed
      return;
    }
  }

  const self: LightSystem & { field: LightField | null; lights: StaticLight[] } = {
    id: 'light',
    field: null,
    lights: [],
    stats,
    state: (id) => st.get(id),
    dynamic: () => dyn.slice(0, nDyn),
    init(m) {
      if (!on()) return;
      const venues: Venue[] = [];   // Build 6 (economy) brings the venues; the client uses the same empty list until then
      self.lights = generateStaticLights(m.world, venues, m.ws);
      self.field = new LightField(m.world, self.lights);
      m.services.illumination = (p) => st.get(p.id)?.il ?? 0;
      m.services.expose = (p, ticks) => expose(m, p, ticks);
      m.services.canSee = (a, b) => {
        if (a === b) return true;
        if (!live(a) || !live(b) || !self.field) return false;
        if (seeTick !== m.tickN) { seeTick = m.tickN; seeCache.clear(); }
        const key = a.id * 65536 + b.id; const c = seeCache.get(key); if (c !== undefined) return c;
        if (!evaluated) evaluate(m);
        const v = canSeeTarget(seenOf(a, S(a.id).il, A), seenOf(b, S(b.id).il, B), m.world, m.destroyedSet);
        seeCache.set(key, v); return v;
      };
    },
    onSpawn(_m, p) { if (!on()) return; const s = S(p.id); s.xpEnd = 0; s.muzzle = -1; s.ex.length = 0; },   // a new life starts unexposed; il is the next evaluation's
    onRemove(_m, p) { st.delete(p.id); },
    afterFire(m, p, weapon) {
      if (!on() || !firearmShot(weapon)) return;
      const s = S(p.id); s.muzzle = m.tickN + 1;
      const end = s.muzzle + exposureTicks('muzzle'); if (end > s.xpEnd) s.xpEnd = end;
    },
    postTick(m) {
      if (!on() || !self.field) return;
      if (!evaluated || m.tickN % CONFIG.exposure.evalTicks === 0) evaluate(m); else prefetch(m);
    },
    onDestroy(_m, id) {
      if (!on() || !self.field) return;
      self.field.invalidate(id);
      if (seeTick >= 0) seeCache.clear();   // walls that blocked a line of sight may be gone
    },
    writeMe(m, p, me) {
      if (!on() || !self.field) return;
      const s = st.get(p.id); if (!s) { me.il = 0; return; }
      me.il = quantIllum(s.il);
      const xp = s.xpEnd - m.tickN; if (xp > 0) me.xp = xp;
      let ex: number[] | null = null;
      for (const id of s.ex) { const q = st.get(id); if (q && q.xpEnd > m.tickN) (ex ??= []).push(id); }
      if (ex) me.ex = ex;
    },
    hidePlayer(m, viewer, target) { return on() && !!self.field && !m.services.canSee(viewer, target); },
  };
  return self;
}
