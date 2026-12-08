/**
 * The motorcycle (rare deployable): an original, generic naked bike.
 *
 * It leans because setChassis leans it. The front end is a real telescopic fork: the whole fork turns about the raked
 * steering axis and its lower half slides along that axis with the front wheel; the rear wheel swings on an arm about
 * the swing-arm pivot. So wheel 0 moves along the fork (up AND back as it compresses) and wheel 1 along an arc: the
 * height of each wheel centre is still wheelY(dims, compression), which is what the physics needs to agree on.
 * Chain, sprockets and guard are on the left, the exhaust on the right, the side stand on the left (setStand).
 *
 * Damage is made of things a bike really loses: a mirror hangs from the bar, the bars and the lamp are knocked round on
 * the forks, the tank caves in and shows its scrapes, the tail unit is kicked up and twisted.
 */
import * as THREE from 'three';
import { SURF, Sculpt, V3, smooth, xf } from './sculpt';
import { MOTO_DIMS, VehicleDims, VehicleKind, wheelY } from './dims';
import { PartPose, VehicleBase, clamp, dent, fin } from './view';
import { sculptTyre } from './Taxi';

const L = { head: 0, tail: 1, dash: 2 } as const;
/** Part tags of the body mesh, and of the fork's upper mesh (steering frame): every vertex of the fork carries one of F, which is how the pose function knows whose frame it is in. */
const T = { stand: 1, tail: 2, scuffL: 3, scuffR: 4 } as const;
const F = { rest: 8, top: 9, lamp: 10, mirL: 11, mirR: 12 } as const;

function sculptMotoWheel(R: number, W: number, rear: boolean): Sculpt {
  const s = new Sculpt(); const hw = W / 2, rim = R * 0.72, a = hw * 0.8; const m = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);
  sculptTyre(s, R, W, rim, 24, 1);
  s.ink(0x1d1f23, SURF.satin).revolve([[rim - 0.03, -a], [rim, -a]], 20, m).revolve([[rim, a], [rim - 0.03, a], [rim - 0.03, a], [rim - 0.03, -a]], 20, m);
  for (let i = 0; i < 6; i++) { const f = (i / 6) * Math.PI * 2, r0 = 0.04, r1 = rim - 0.025, mid = (r0 + r1) / 2; s.box(0.026, r1 - r0, 0.04, xf(0, mid * Math.cos(f), mid * Math.sin(f), f)); } // cast spokes
  s.ink(0x8d9298, SURF.chrome).cyl(0.05, 0.05, W + 0.05, 10, xf(0, 0, 0, 0, 0, Math.PI / 2));
  s.ink(0xaeb4ba, SURF.chrome).cyl(0.145, 0.145, 0.006, 16, xf(rear ? hw + 0.014 : -(hw + 0.014), 0, 0, 0, 0, Math.PI / 2)); // brake disc
  if (rear) s.ink(0x3a3d42, SURF.satin).cyl(0.105, 0.105, 0.008, 14, xf(-(hw + 0.022), 0, 0, 0, 0, Math.PI / 2)); // sprocket, on the chain side
  return s;
}

function buildMoto(d: VehicleDims, paint: number) {
  const B = new Sculpt(), U = new Sculpt(), Lo = new Sculpt(), S = new Sculpt();
  const R = d.wheelRadius, zr = d.wheelbase / 2; const [, hy, hz] = d.fork!.head, rake = d.fork!.rake, [, py, pz] = d.fork!.pivot; const Lf = (hy - R) / Math.cos(rake), sy = d.seats[0]?.y ?? 0.8;
  const FRAME = 0x1a1b1e, CHROME = 0xcdd2d7, STEEL = 0x70757b, BLACK = 0x0e0e10;
  // ---- frame
  B.ink(FRAME, SURF.satin).tube([[0, hy - 0.05, hz + 0.02], [0, 0.85, 0.08], [0, 0.75, 0.42]], 0.022, 5);
  for (const s of [-1, 1]) {
    B.tube([[s * 0.05, hy - 0.12, hz], [s * 0.1, 0.4, hz + 0.1], [s * 0.1, 0.26, -0.08], [s * 0.1, 0.29, 0.16], [s * 0.1, py, pz]], 0.019, 5);
    B.tube([[s * 0.09, 0.75, 0.28], [s * 0.1, sy - 0.02, 0.9]], 0.016, 5).tube([[s * 0.1, py + 0.04, pz + 0.02], [s * 0.1, 0.76, 0.6]], 0.016, 5);
    B.ink(BLACK, SURF.matte).tube([[s * 0.1, 0.31, 0.17], [s * 0.23, 0.31, 0.17]], 0.014, 5).ink(FRAME, SURF.satin); // foot pegs
    B.ink(0xb5332a, SURF.satin).tube([[s * 0.118, 0.7, 0.54], [s * 0.118, 0.4, 0.67]], 0.03, 6).ink(CHROME, SURF.chrome).tube([[s * 0.118, 0.76, 0.515], [s * 0.118, 0.34, 0.695]], 0.013, 5).ink(FRAME, SURF.satin); // rear shocks
    B.ink(paint).rbox(0.03, 0.16, 0.28, 0.012, xf(s * 0.128, 0.63, 0.34)).ink(FRAME, SURF.satin);
  }
  // ---- engine and exhaust
  B.ink(STEEL, SURF.satin).rbox(0.3, 0.24, 0.44, 0.08, xf(0, 0.4, -0.03)).rbox(0.23, 0.26, 0.22, 0.03, xf(0, 0.62, -0.13, -0.2));
  B.ink(0x9a9fa6, SURF.chrome); for (let i = 0; i < 5; i++) B.box(0.29, 0.011, 0.27, xf(0, 0.535 + i * 0.045, -0.112 - i * 0.009, -0.2));
  B.ink(0x26282c, SURF.satin).rbox(0.25, 0.06, 0.24, 0.025, xf(0, 0.765, -0.158, -0.2)).rbox(0.2, 0.14, 0.2, 0.04, xf(0, 0.6, 0.14)).rbox(0.18, 0.15, 0.2, 0.03, xf(0, 0.6, 0.38));
  B.ink(CHROME, SURF.chrome).cyl(0.1, 0.1, 0.05, 12, xf(0.16, 0.4, 0.04, 0, 0, Math.PI / 2)).cyl(0.085, 0.085, 0.05, 12, xf(-0.16, 0.41, -0.1, 0, 0, Math.PI / 2));
  B.tube([[0.06, 0.66, -0.26], [0.1, 0.5, -0.37], [0.16, 0.3, -0.24], [0.185, 0.26, 0.15]], 0.024, 6).tube([[0.185, 0.26, 0.13], [0.2, 0.29, 0.4], [0.212, 0.39, 0.98]], [0.03, 0.058, 0.058], 8);
  B.ink(BLACK, SURF.matte).cyl(0.04, 0.04, 0.02, 8, xf(0.213, 0.392, 0.99, Math.PI / 2 - 0.16));
  // ---- tank, saddle, tail
  B.ink(paint).ball(1, 12, 8, xf(0, 0.9, -0.08, 0.06, 0, 0, 0.2, 0.15, 0.31)); B.ink(CHROME, SURF.chrome).cyl(0.032, 0.032, 0.016, 8, xf(0, 1.046, -0.15));
  B.ink(0xf4f1e6, SURF.paint).rbox(0.405, 0.035, 0.3, 0.012, xf(0, 0.9, -0.08, 0.06)); // a pale band round the tank
  // scrapes on the tank: bare metal streaks lying on its sides, folded away to nothing until that side is hit
  const tank = xf(0, 0.9, -0.08, 0.06, 0, 0, 0.2, 0.15, 0.31), on = (u: number, v: number): V3 => { const c = Math.sqrt(Math.max(0, 1 - u * u - v * v)) * 1.03; return [c, v * 1.03, u * 1.03]; }; // a point 3 % proud of the unit ball the tank is made from
  for (const [u0, u1, v, wv] of [[-0.62, 0.3, 0.22, 0.05], [-0.4, 0.55, -0.02, 0.035], [-0.7, -0.05, -0.3, 0.045], [0.05, 0.6, 0.42, 0.03]]) {
    const from = B.vertices; B.tag(T.scuffR).decal().ink(0xb9bdc2, SURF.chrome);
    for (let i = 0; i < 4; i++) { const a = u0 + ((u1 - u0) * i) / 4, b = u0 + ((u1 - u0) * (i + 1)) / 4, ta = i === 0 ? 0.3 : 1, tb = i === 3 ? 0.3 : 1; B.face([on(a, v - (wv * ta) / 2), on(b, v - (wv * tb) / 2), on(b, v + (wv * tb) / 2), on(a, v + (wv * ta) / 2)], 1, 0, 0); }
    B.transform(from, tank); B.mirror(from, () => T.scuffL);
  }
  B.tag(0).decal(false);
  B.ink(BLACK, SURF.matte).rbox(0.3, 0.09, 0.7, 0.04, xf(0, sy - 0.045, 0.38), 2);
  // ---- tail unit: cowl, lamp, plate and the mudguard, one part that a hit from behind kicks up and twists. It ends where
  // the tyre ends: the mudguard covers the top of the wheel and nothing reaches behind the collision box.
  B.tag(T.tail).ink(paint).rbox(0.22, 0.1, 0.3, 0.045, xf(0, sy - 0.01, 0.85, 0.12));
  const fr = R + d.suspension.bump + 0.015, a0 = 44; const arc: V3[] = []; for (let i = 0; i <= 7; i++) { const a = ((a0 + i * 12) * Math.PI) / 180; arc.push([0, R + fr * Math.sin(a), zr + fr * Math.cos(a)]); }
  B.ink(FRAME, SURF.satin).tube(arc, 0.008, 6, undefined, 9, [0, Math.sin((a0 * Math.PI) / 180), Math.cos((a0 * Math.PI) / 180)]); // thin along the radius, wide across the tyre
  const pz0 = zr + R - 0.004; // the plate hangs level with the back of the tyre
  B.ink(0x6f0d08, SURF.lamp + L.tail).rbox(0.11, 0.055, 0.05, 0.02, xf(0, sy - 0.03, 1.01)); B.ink(0xe9ebe6, SURF.paint).box(0.19, 0.12, 0.008, xf(0, 0.675, pz0)); B.decal().ink(0x15255e, SURF.matte).text('DR 17', [0, 0.675, pz0 + 0.006], [1, 0, 0], [0, 1, 0], 0.0055).decal(false);
  B.ink(FRAME, SURF.satin).tube([[0, sy - 0.06, 1.0], [0, 0.7, pz0 - 0.01]], 0.012, 4).tag(0);
  // ---- side stand, modelled DOWN (the bike rests on it leaning standLean to the left); stowed by rotating about its pivot
  const pivot: V3 = [-0.11, 0.27, 0.12], foot: V3 = [-0.34, 0.34 * Math.tan(d.fork!.standLean) + 0.012, 0.05];
  B.tag(T.stand).ink(0x2a2c30, SURF.satin).tube([pivot, foot], 0.012, 5).box(0.06, 0.012, 0.045, xf(foot[0] - 0.01, foot[1] - 0.008, foot[2], 0, 0, d.fork!.standLean)).tag(0);
  // ---- fork, upper half (steering frame: origin at the head, +Y up the steering axis)
  U.tag(F.rest).ink(CHROME, SURF.chrome); for (const s of [-1, 1]) U.cyl(0.018, 0.018, 0.58, 8, xf(s * 0.095, -0.2, 0));
  U.ink(FRAME, SURF.satin).box(0.25, 0.03, 0.085, xf(0, 0.06, 0)).box(0.25, 0.03, 0.085, xf(0, -0.13, 0)).cyl(0.024, 0.024, 0.2, 6, xf(0, -0.03, 0));
  U.tag(F.top).ink(0x3a3d42, SURF.chrome).tube([[-0.37, 0.15, 0.07], [-0.2, 0.155, 0.01], [-0.07, 0.09, -0.01], [0.07, 0.09, -0.01], [0.2, 0.155, 0.01], [0.37, 0.15, 0.07]], 0.012, 5);
  for (const s of [-1, 1]) {
    U.tag(F.top).ink(BLACK, SURF.matte).cyl(0.019, 0.019, 0.12, 6, xf(s * 0.325, 0.151, 0.055, 0, s * -0.33, Math.PI / 2)).tube([[s * 0.26, 0.16, 0.02], [s * 0.36, 0.165, 0.005]], 0.006, 4);
    U.tag(s < 0 ? F.mirL : F.mirR).ink(FRAME, SURF.satin).tube([[s * 0.23, 0.155, 0.02], [s * 0.3, 0.3, 0.03]], 0.006, 4).ink(0xaab4bd, SURF.chrome).cyl(0.05, 0.05, 0.012, 10, xf(s * 0.3, 0.31, 0.03, Math.PI / 2 - rake));
    U.tag(F.top).ink(0x26282c, SURF.satin).cyl(0.042, 0.042, 0.045, 10, xf(s * 0.05, 0.125, -0.02, 0.45)); U.ink(0xbfeee6, SURF.lamp + L.dash).revolve([[0.036, 0.024], [0, 0.024]], 10, xf(s * 0.05, 0.125, -0.02, 0.45));
  }
  const hm = new THREE.Matrix4().makeTranslation(0, -0.1, -0.15).multiply(new THREE.Matrix4().makeRotationX(-rake - Math.PI / 2)); // lamp axis: level and forward once the fork's rake is added
  U.tag(F.lamp).ink(0x15161a, SURF.satin).revolve([[0, -0.13], [0.06, -0.105], [0.095, -0.04], [0.1, 0.0], [0.1, 0.02]], 12, hm); U.ink(CHROME, SURF.chrome).revolve([[0.1, 0.02], [0.1, 0.036], [0.088, 0.036]], 12, hm);
  U.ink(0xb9bfc6, SURF.lamp + L.head).revolve([[0.088, 0.036], [0.05, 0.05], [0, 0.055]], 12, hm).tag(0);
  // ---- fork, lower half (slides along +Y with the wheel)
  Lo.ink(0x9aa0a6, SURF.satin); for (const s of [-1, 1]) Lo.cyl(0.027, 0.027, Lf - 0.4, 8, xf(s * 0.095, -(0.42 + Lf) / 2 + 0.01, 0));
  Lo.ink(CHROME, SURF.chrome).cyl(0.012, 0.012, 0.25, 6, xf(0, -Lf, 0, 0, 0, Math.PI / 2));
  const ff = R + 0.035; const farc: V3[] = []; for (let i = 0; i <= 7; i++) { const a = (-78 + i * 19) * Math.PI / 180; farc.push([0, -Lf + ff * Math.cos(a), ff * Math.sin(a)]); }
  Lo.ink(paint).tube(farc, 0.007, 6, undefined, 8, [0, Math.cos((-78 * Math.PI) / 180), Math.sin((-78 * Math.PI) / 180)]); // a mudguard: thin along the radius, wide across the tyre Lo.ink(0x8a1f18, SURF.satin).box(0.03, 0.075, 0.05, xf(-0.085, -Lf + 0.125, 0.045));
  // ---- swing arm with the chain run (pivot frame)
  const ay = R - py, az = zr - pz;
  for (const s of [-1, 1]) S.ink(0x9aa0a6, SURF.satin).tube([[s * 0.1, 0, 0], [s * 0.1, ay, az]], 0.03, 6, undefined, 0.6);
  S.tube([[-0.1, -0.005, 0.07], [0.1, -0.005, 0.07]], 0.02, 5).ink(CHROME, SURF.chrome).cyl(0.02, 0.02, 0.27, 6, xf(0, ay, az, 0, 0, Math.PI / 2));
  S.ink(0x2b2d31, SURF.chrome).cyl(0.04, 0.04, 0.012, 8, xf(-0.135, 0.005, -0.04, 0, 0, Math.PI / 2)).tube([[-0.135, 0.045, -0.04], [-0.135, ay + 0.105, az]], 0.008, 4).tube([[-0.135, -0.035, -0.04], [-0.135, ay - 0.105, az]], 0.008, 4);
  S.ink(BLACK, SURF.matte).tube([[-0.15, 0.085, 0.06], [-0.15, ay + 0.135, az - 0.08]], 0.02, 4, undefined, 0.35); S.ink(0x8a1f18, SURF.satin).box(0.03, 0.06, 0.07, xf(0.085, ay + 0.1, az - 0.09));
  return { B, U, Lo, S, Lf, pivot, foot, arm: Math.hypot(ay, az), tail: [0, sy - 0.03, 1.04] as V3 };
}

export class Motorcycle extends VehicleBase {
  readonly kind: VehicleKind = 'moto';
  private fork = new THREE.Object3D(); private lower = new THREE.Object3D(); private swing = new THREE.Object3D(); private standPose = new PartPose(); private qStow = new THREE.Quaternion(); private q = new THREE.Quaternion(); private qI = new THREE.Quaternion();
  private stand = 0; private pivot: V3; private arm: number; private elev0: number; private Lf: number; private steerNode = new THREE.Object3D();
  private tail = new PartPose(); private top = new PartPose(); private lamp = new PartPose(); private mirL = new PartPose(); private mirR = new PartPose();

  constructor(dims: VehicleDims = MOTO_DIMS, paint = 0xb3261b) {
    super(dims); const b = buildMoto(dims, paint); const f = dims.fork!; this.pivot = b.pivot; this.arm = b.arm; this.Lf = b.Lf; this.elev0 = Math.asin((dims.wheelRadius - f.pivot[1]) / b.arm);
    this.mesh(b.B, this.body, 'body', this.mat, true);
    // fork and swing arm hang from the chassis node, so whatever hides or leans the body (the deploy capsule does) takes them with it
    this.steerNode.position.set(f.head[0], f.head[1], f.head[2]); this.steerNode.rotation.x = f.rake; this.steerNode.add(this.fork); this.fork.add(this.lower); this.body.add(this.steerNode);
    this.mesh(b.U, this.fork, 'fork', this.mat, true); this.mesh(b.Lo, this.lower, 'fork-lower');
    this.swing.position.set(f.pivot[0], f.pivot[1], f.pivot[2]); this.body.add(this.swing); this.mesh(b.S, this.swing, 'swing-arm');
    const wheel = (i: number, name: string, parent: THREE.Object3D, y: number, z: number) => {
      const w = dims.wheels[i]; const g = sculptMotoWheel(w.radius, w.width, i === 1).build(); this.geos.push(g); const node = new THREE.Object3D(); node.name = `wheel_${name}`; node.position.set(0, y, z);
      const m = new THREE.Mesh(g, this.mat); m.castShadow = m.receiveShadow = true; node.add(m); parent.add(node); this.wheelNodes[i] = node; this.wheelMeshes[i] = m; this.contacts[i] = this.anchor(`contact_${name}`, this.group, 0, 0, w.z);
    };
    wheel(0, 'f', this.lower, -b.Lf, 0); wheel(1, 'r', this.swing, dims.wheelRadius - f.pivot[1], dims.wheelbase / 2 - f.pivot[2]);
    this.addSeats();
    this.anchor('headlight', this.fork, 0, -0.1, -0.24, 0, -f.rake, { kind: 'spot', color: 0xfff1d6, intensity: 45, distance: 60, angle: 0.55 });
    this.anchor('taillight', this.body, b.tail[0], b.tail[1], b.tail[2], Math.PI, 0, { kind: 'point', color: 0xff2010, intensity: 1, distance: 5 });
    this.anchor('exhaust', this.body, 0.213, 0.395, 1.02, Math.PI); this.anchor('smoke', this.body, 0, 0.72, -0.12); this.anchor('stand', this.body, b.foot[0], 0, b.foot[2]);
    const down = new THREE.Vector3(b.foot[0] - b.pivot[0], b.foot[1] - b.pivot[1], b.foot[2] - b.pivot[2]).normalize(); this.qStow.setFromUnitVectors(down, new THREE.Vector3(-0.04, 0.1, 1).normalize());
    this.pose = (p, n, tag) => {
      const D = this.damage;
      if (tag >= F.rest) { // the fork's upper mesh, in the steering frame: whole parts move, nothing is crumpled
        if (tag === F.lamp) this.lamp.apply(p, n); else if (tag === F.mirL) this.mirL.apply(p, n); else if (tag === F.mirR) this.mirR.apply(p, n); else if (tag === F.top) this.top.apply(p, n);
        return 0;
      }
      if ((tag === T.scuffL && D.left < 0.25) || (tag === T.scuffR && D.right < 0.25)) { p.set(0, 0.9, -0.08); return 0; }
      let w = 0; const x = p.x, y = p.y, z = p.z, s = Math.sign(x) || 1;
      const ws = (s < 0 ? D.left : D.right) * smooth(0.02, 0.2, Math.abs(x)), wr = D.rear * smooth(0.3, 1.0, z), wf = D.front * smooth(0.1, -0.5, z);
      if (ws > 0.001) { p.x -= s * ws * (0.04 + 0.07 * smooth(0.7, 0.85, y)) * (1 + 0.25 * dent(z, y, 0)); p.y -= ws * 0.015 * (1 + dent(0, z, y, 2)); w = ws; } // the tank side caves in the most
      if (wr > 0.001) { p.y += wr * 0.05 * dent(x, y, 0, 1.4); p.x += wr * 0.04 * dent(z, 0, y); w = Math.max(w, wr); }
      if (wf > 0.001) { p.z += wf * 0.05 * (0.5 + 0.5 * dent(x, y, 0)); w = Math.max(w, wf * 0.7); }
      if (tag === T.stand) this.standPose.apply(p, n); else if (tag === T.tail) this.tail.apply(p, n);
      return tag === T.scuffL || tag === T.scuffR ? Math.max(w, 0.5) : w;
    };
    this.applyLights(); this.poseStand(); this.repose();
  }
  private poseStand() { this.q.copy(this.qI).slerp(this.qStow, 1 - this.stand); this.standPose.setQ(this.pivot[0], this.pivot[1], this.pivot[2], this.q); }
  /** Side stand: 0 = folded up, 1 = down (the bike then rests leaning dims.fork.standLean to its left; lean it with setChassis). */
  setStand(down: number | boolean) { const v = Math.round(clamp(down === true ? 1 : down === false ? 0 : fin(down, this.stand), 0, 1) * 8) / 8; if (v === this.stand) return; this.stand = v; this.poseStand(); this.repose(); }
  get standDown() { return this.stand; }

  protected placeWheel(i: number) {
    const st = this.wheels[i], d = this.dims, f = d.fork!; const y = wheelY(d, st.compression), dy = y - d.wheelRadius;
    if (i === 0) {
      this.lower.position.y = dy / Math.cos(f.rake); this.fork.rotation.y = st.steer; this.wheelMeshes[0].rotation.x = -st.spin;
      this.contacts[0].position.set(0, dy, d.wheels[0].z + dy * Math.tan(f.rake)); // a telescopic fork shortens the wheelbase as it compresses
    } else {
      const elev = Math.asin(clamp((y - f.pivot[1]) / this.arm, -1, 1)); this.swing.rotation.x = -(elev - this.elev0); this.wheelMeshes[1].rotation.x = -st.spin;
      this.contacts[1].position.set(0, dy, f.pivot[2] + this.arm * Math.cos(elev));
    }
  }
  protected applyLights() {
    const s = this.lights, ok = 1 - Math.max(s.damageLeft, s.damageRight);
    this.lamps.set(L.head, 0xfff1d6, 6.5 * s.head * ok); this.lamps.set(L.tail, 0xff1a0c, Math.max(0.8 * s.head, 4.5 * s.brake)); this.lamps.set(L.dash, 0x7fe6d6, 1.1 * Math.max(s.interior, 0.7 * s.head));
  }
  protected applyDamage() {
    const D = this.damage, sy = this.dims.seats[0]?.y ?? 0.8, side = D.left > D.right ? -1 : 1;
    const kf = smooth(0.3, 1, D.front), kr = smooth(0.3, 1, D.rear), kl = smooth(0.3, 0.8, Math.max(D.left, D.front * 0.6)), krt = smooth(0.3, 0.8, Math.max(D.right, D.front * 0.45));
    // steering frame (origin at the head, +Y up the steering axis): the bars are knocked round on the forks and no longer level, the lamp hangs, a mirror dangles from its bar
    this.top.set(0, 0.09, 0, 0, 0.34 * kf * side, 0.13 * kf * -side); this.lamp.set(0, -0.1, -0.06, 0.4 * kf, 0.3 * kf * side, 0.45 * kf * -side, 0, -0.02 * kf, 0);
    this.mirL.set(-0.23, 0.155, 0.02, 0.3 * kl, 0, 2.5 * kl); this.mirR.set(0.23, 0.155, 0.02, 0.3 * krt, 0, -2.5 * krt);
    if (this.top.active) { this.mirL.m.premultiply(this.top.m); this.mirR.m.premultiply(this.top.m); this.mirL.active = this.mirR.active = true; } // the mirrors ride on the bars
    this.tail.set(0, sy - 0.06, 0.66, -0.2 * kr, 0.16 * kr * side, 0.34 * kr * side); // kicked up and twisted
    super.applyDamage(); this.anchors.smoke.userData.amount = smooth(0.4, 1, Math.max(D.front, D.left, D.right));
  }
  protected deployParts(t: number) { if (t < 1) this.setStand(1); }
  /** A rider too small for the saddle would stand inside the back of the tank: move them forward onto its top, where they can see over the bars. */
  protected fitSeat(i: number) {
    super.fitSeat(i); const a = this.seatNodes[i], s = this.dims.seats[i], c = this.occupants[i]; if (!a) return;
    const small = c ? 1 - smooth(0.5, 1, fin(c.displayHeight, 0.15)) : 0; // 1 = six inches: on the tank top (seat eye - one standing six-inch eye height), sitting or standing
    a.position.z = s.z + (-0.06 - s.z) * small; a.position.y += (s.eye - 0.1372 - a.position.y) * small;
  }
}
export { MOTO_DIMS };
