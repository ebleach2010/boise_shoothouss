/**
 * Vehicle viewer (client/veh.html). Everything is set from the URL so a screenshot of a given URL is always the same
 * picture: nothing animates unless `play=1`. tools/capture/vehicles.mjs drives it to make the contact sheets.
 *
 *   v=taxi|car|moto|heli      cam=front34|rear34|side|rear|front|top|tiny|under|cockpit   (or az, el, dist, tx, ty, tz, fov)
 *   lights=head,brake,reverse,sign,interior,deadl,deadr      dark=1 (night: only the lamps and one street light)
 *   dmg=front,rear,left,right (each 0..1)      comp=c | fl,fr,rl,rr      steer=rad      spin=rad
 *   pose=roll,pitch,heave (chassis attitude, rad / m)      sag=1 (sit at the ride height the tuning predicts under its own weight)
 *   door=left | left,right (each 0..1)      stand=0|1 (motorcycle)
 *   spool=0..1  rphase=rad  tilt=pitch,roll (rotor disc)      gun=yaw,pitch      crash=0..1      alt (m above the ground: lifts the helicopter and frees its gun), kts
 *   deploy=0..1      ghost=ok|bad      debug=1      seats=1 (put a clay character in every seat)      label=text
 * The lights in here are the viewer's own; in the game the lighting system attaches its lights to the anchors.
 */
import * as THREE from 'three';
import { createVehicle } from './vehicles/factory';
import { DIMS, VehicleKind, compression01, staticSag, wheelY } from './vehicles/dims';
import type { VehicleView, LightHint } from './vehicles/view';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => { const v = parseFloat(q.get(k) ?? ''); return Number.isFinite(v) ? v : d; };
const list = (k: string) => (q.get(k) ?? '').split(',').filter((s) => s.length).map(Number);
const kind = (['taxi', 'car', 'moto', 'heli'].includes(q.get('v') ?? '') ? q.get('v') : 'taxi') as VehicleKind;
const dark = q.get('dark') === '1'; const dims = DIMS[kind];

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = dark ? 1.0 : 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color(dark ? 0x04060a : 0x1b2028);
const size = Math.max(dims.length, dims.width, kind === 'heli' ? (dims.rotor?.radius ?? 5) * 1.6 : 0);
// ground: asphalt with painted lines so scale and contact are readable
const ground = new THREE.Mesh(new THREE.PlaneGeometry(size * 14, size * 14).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x25272b, roughness: 0.93 })); ground.receiveShadow = true; scene.add(ground);
for (const x of [-size * 0.9, size * 0.9]) { const l = new THREE.Mesh(new THREE.PlaneGeometry(0.12, size * 12).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8d8a78, roughness: 0.9 })); l.position.set(x, 0.002, 0); l.receiveShadow = true; scene.add(l); }
if (dark) {
  scene.add(new THREE.HemisphereLight(0x5a6c9c, 0x0c0d10, 0.22));
  const lamp = new THREE.SpotLight(0xffc98a, 900, 60, 0.7, 0.6, 2); lamp.position.set(-size * 0.7, 9, size * 0.9); lamp.target.position.set(0, 0, 0); lamp.castShadow = true; lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.bias = -0.0004; scene.add(lamp, lamp.target);
} else {
  scene.add(new THREE.HemisphereLight(0xcfd9ee, 0x3a3c40, 0.95));
  const key = new THREE.DirectionalLight(0xfff3e0, 2.1); key.position.set(-size * 0.8, size * 1.5, -size * 1.1); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004;
  const s = size * 1.2; Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.1, far: size * 6 }); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9db8ff, 0.9); rim.position.set(size, size * 0.6, size); scene.add(rim);
}

const view: VehicleView = createVehicle(kind); scene.add(view.group);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const any = view as any;

// ---- state from the URL
const L = (q.get('lights') ?? '').split(','); const on = (k: string) => L.includes(k);
view.setLights({ head: on('head'), brake: on('brake'), reverse: on('reverse'), sign: on('sign'), interior: on('interior'), damageLeft: on('deadl'), damageRight: on('deadr') });
const dm = list('dmg'); if (dm.length) view.setDamage({ front: dm[0] ?? 0, rear: dm[1] ?? 0, left: dm[2] ?? 0, right: dm[3] ?? 0 });
const sag = q.get('sag') === '1' ? staticSag(dims) : 0; const comp = sag ? [compression01(dims, sag)] : list('comp'); const steer = num('steer', 0), spin = num('spin', 0.4);
view.setWheels(dims.wheels.map((_, i) => ({ compression: comp.length ? comp[Math.min(i, comp.length - 1)] : dims.suspension.rest, steer, spin, slip: num('slip', 0), contact: q.get('air') !== '1' })));
const pose = list('pose'); const roll = pose[0] ?? 0, pitch = pose[1] ?? 0, heave = (pose[2] ?? 0) - sag; // springs compressed by `sag` metres: the body comes down that far
const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, num('yaw', 0), roll, 'YXZ'));
const centre = new THREE.Vector3(0, dims.com[1], 0).applyQuaternion(quat); centre.y += heave + (kind === 'heli' ? num('alt', 0) : 0); // centre of mass of a vehicle whose model origin stays at (0, heave, 0)
view.setChassis(centre, quat);
const door = list('door'); door.forEach((o, i) => any.setDoor?.(i, o));
if (q.has('stand')) any.setStand?.(num('stand', 0));
if (q.has('spool')) any.setRotor?.(num('spool', 0), num('rphase', 0.35));
const tilt = list('tilt'); if (tilt.length) any.setRotorTilt?.(tilt[0] ?? 0, tilt[1] ?? 0);
const gun = list('gun'); if (gun.length) any.setGun?.(gun[0] ?? 0, gun[1] ?? 0);
if (q.has('crash')) any.setCrashed?.(num('crash', 0));
any.setInstruments?.(num('alt', 0) || 126, num('kts', 0) || 48, num('spool', 0), true);
any.setGroundClearance?.(num('alt', 0)); // the panel may read a made-up height; the gun is limited by where the skids really are
if (q.has('deploy')) view.setDeploy(num('deploy', 1));
view.tick(0);

// ---- real lights on the anchors, as the lighting system will do in the game (viewer only)
for (const [name, a] of Object.entries(view.anchors)) {
  const h = a.userData.light as LightHint | undefined; if (!h) continue;
  const lv = name.startsWith('headlight') ? view.lights.head * (1 - (name.endsWith('_l') ? view.lights.damageLeft : view.lights.damageRight)) : name.startsWith('taillight') ? Math.max(view.lights.head * 0.3, view.lights.brake) : name === 'sign' ? view.lights.sign : name === 'interior' ? view.lights.interior : name === 'searchlight' ? view.lights.head : 0;
  if (lv <= 0) continue;
  if (h.kind === 'spot') { const s = new THREE.SpotLight(h.color, h.intensity * 6 * lv, h.distance, h.angle ?? 0.6, 0.5, 2); a.add(s); s.position.set(0, 0, 0); s.target.position.set(0, 0, -1); a.add(s.target); }
  else { const p = new THREE.PointLight(h.color, h.intensity * 4 * lv, h.distance, 2); a.add(p); }
}

// ---- optional extras, loaded only when asked for so a half-edited neighbour cannot break the viewer
const extras: Promise<unknown>[] = [];
if (q.get('seats') === '1') extras.push(import('./player/Character').then(({ Character }) => { dims.seats.forEach((_, i) => { const c = new Character([0xe4572e, 0x4f9dde, 0x76b041, 0xffc914][i % 4]); c.update(0.016, { h: num('h', 0.1524), speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 0, hidden: false }); view.setSeat(i, c); }); view.tick(0); }).catch((e) => console.warn('no character', e)));
if (q.get('debug') === '1') extras.push(import('./vehicles/VehicleDebug').then(({ VehicleDebug, telemetryFromView }) => { const d = new VehicleDebug(); scene.add(d.object); d.update(telemetryFromView(view, { velocity: [0.6, 0, -5], slip: num('slip', 0.35) })); }).catch((e) => console.warn('no debug overlay', e)));
if (q.has('ghost')) extras.push(import('./vehicles/Deploy').then(({ PlacementGhost }) => { const g = new PlacementGhost(kind); g.setValid(q.get('ghost') !== 'bad'); g.group.position.set(0, 0, 0); scene.add(g.group); view.group.visible = false; if (q.get('ghost') === 'bad') { const wall = new THREE.Mesh(new THREE.BoxGeometry(dims.width * 1.2, dims.height * 1.2, 0.4), new THREE.MeshStandardMaterial({ color: 0x6b5a4a, roughness: 0.9 })); wall.position.set(dims.width * 0.5, dims.height * 0.6, -dims.length * 0.2); scene.add(wall); } }).catch((e) => console.warn('no ghost', e)));

// ---- camera
const cam = new THREE.PerspectiveCamera(num('fov', 34), innerWidth / innerHeight, 0.02, 800);
const preset = q.get('cam') ?? 'front34'; const tgt = new THREE.Vector3(0, dims.height * (kind === 'heli' ? 0.55 : 0.42), kind === 'heli' ? 1.0 : 0);
const orbit = (az: number, el: number, dist: number) => { cam.position.set(tgt.x + Math.sin(az) * Math.cos(el) * dist, tgt.y + Math.sin(el) * dist, tgt.z - Math.cos(az) * Math.cos(el) * dist); cam.lookAt(tgt); };
const far = (kind === 'heli' ? 2.05 : kind === 'moto' ? 2.5 : 1.95) * size;
switch (preset) {
  case 'front34': orbit(-0.66, 0.27, far); break;
  case 'rear34': orbit(Math.PI - 0.7, 0.3, far); break;
  case 'side': orbit(Math.PI / 2, 0.06, far * 0.95); break;
  case 'left': orbit(-Math.PI / 2, 0.06, far * 0.95); break;
  case 'front': orbit(0, 0.1, far * 0.9); break;
  case 'rear': orbit(Math.PI, 0.12, far * 0.9); break;
  case 'top': orbit(0.0001, 1.5, far * 1.05); cam.up.set(0, 0, -1); cam.lookAt(tgt); break;
  case 'under': cam.position.set(dims.width * 0.9, 0.08, -dims.length * 0.62); cam.fov = 62; cam.lookAt(0, dims.clearance + 0.05, 0); break;
  case 'tiny': { // a six-inch player standing by the front wheel: eye 14 cm off the ground, the game's 62 degree lens
    const w = dims.wheels[0] ?? { x: -dims.width / 2, z: -dims.length / 3 }; const side = kind === 'moto' ? -1 : Math.sign(w.x) || -1;
    cam.fov = 62; cam.position.set((kind === 'heli' ? -1.9 : w.x + side * 0.62), 0.14, (kind === 'heli' ? -3.4 : w.z - 0.72)); cam.lookAt(kind === 'heli' ? 0 : w.x - side * 0.25, kind === 'heli' ? 1.3 : wheelY(dims, dims.suspension.rest) + 0.16, kind === 'heli' ? -0.6 : w.z + 0.5); break;
  }
  case 'cockpit': { const a = view.anchors.camera_cockpit; cam.fov = 70; view.setSeatHidden(0, true); scene.updateMatrixWorld(true); if (a) { a.getWorldPosition(cam.position); a.getWorldQuaternion(cam.quaternion); } break; }
  default: orbit(-0.66, 0.27, far);
}
if (q.has('az') || q.has('el') || q.has('dist')) { tgt.set(num('tx', tgt.x), num('ty', tgt.y), num('tz', tgt.z)); orbit(num('az', -0.66), num('el', 0.27), num('dist', far)); }
cam.updateProjectionMatrix();

const cap = document.getElementById('cap')!;
function render() {
  renderer.info.reset(); renderer.render(scene, cam);
  const st = view.stats(); const info = { kind, triangles: st.triangles, draws: st.draws, frameTriangles: renderer.info.render.triangles, frameCalls: renderer.info.render.calls, materials: view.materials.length };
  cap.innerHTML = `<b>${q.get('label') ?? `${kind} ${preset}`}</b>\n${kind}: ${st.triangles} tris, ${st.draws} draws (frame incl. ground + shadows: ${info.frameTriangles} tris, ${info.frameCalls} calls)`;
  return info;
}
const api = { view, scene, cam, renderer, render, info: null as ReturnType<typeof render> | null, ready: false };
(window as unknown as { __veh: typeof api }).__veh = api;
Promise.all(extras).then(() => {
  render(); api.info = render(); api.ready = true; // twice: the first frame compiles programs and uploads the lamp textures
  if (q.get('play') === '1') { let last = performance.now(), ph = 0; const loop = (t: number) => { const dt = Math.min(0.05, (t - last) / 1000); last = t; ph += dt; any.setRotor?.(num('spool', 1)); view.tick(dt); render(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
});
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); render(); });
