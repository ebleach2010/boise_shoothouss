/**
 * Character rig viewer (client/rig.html). Everything is set from the URL and time only moves when it is told to, so a
 * given URL is always the same picture. tools/capture/rig.mjs drives it to make the contact sheets.
 *
 *   h=1.7           height in metres            color=0..3 | rrggbb
 *   speed=0..1.45   share of a full run         dir=deg (0 forward, 90 to its right, 180 backwards)
 *   pitch=deg       aim, + up                   weapon=pistol|blade|smg|rifle|sniper|grenade|rocket (or 0..6)
 *   sneak=0|1       (left out: worked out from the speed)      cover=1   peek=-1|1
 *   action=name     at=0..1 (its progress)      seat=driver|passenger|rider|pilot|gunner   steer=-1..1
 *   lean=-1..1 (rider)   aimyaw=deg (gunner; pitch aims it up and down)   stickx, sticky=-1..1, collective=0..1 (pilot)
 *   strip=0,0.2,..  an action photographed as it plays: the canvas is cut into one tile per moment (progress 0..1; past
 *                   1 is that many action-lengths after it ended). Its clock really runs from 0, 240 steps per action,
 *                   so springs, cross-fades and marks happen as they would in a match. dur=seconds overrides its length;
 *                   travel=x moves the body at x times its run speed along dir while it plays (the game moves a rolling
 *                   body, the rig only tumbles it); pre=name plays another action first (ko_front before getup_front);
 *                   own=1 hands the clock to the character (Character.play); disarm=1 calls disarm() instead and
 *                   rearm=x re-arms at progress x
 *   hits=0,45,..    one tile per blow: the way it travels, deg (0 = struck from behind, 90 = from its left, 180 = from
 *                   the front); hitstr=strength; each photographed `after` scaled seconds after it lands
 *   armed=0         empty-handed       dots=1   mark mouth() (blue) and heldPoint() (red)
 *   t=seconds       how long to run before the picture. Scaled seconds (seconds for a 1.7 m body), so the same t is
 *                   the same pose at every height. phase=0..1 then runs on until the gait clock reaches that phase.
 *   kick=recoil  slash=1  grow=fromMetres     an event fired after t, then `after` scaled seconds more (default 0.05)
 *   inplace=1       walk on the spot (CharPose.inPlace) instead of really moving through the scene
 *   cam=front|side|left|back|34|rear34|top|face   or az, el (deg), dist, ty (in body heights), fov
 *   bones=1 skeleton overlay   ref=0 hide the real-size reference objects   play=1 keep running in real time   label=text
 *
 * window.__rig: { ready, char, step(dt, n), info() }. step(dt, n) advances n updates of dt real seconds and redraws.
 * info().events lists the marks the action reported and the progress at which each arrived.
 */
import * as THREE from 'three';
import { CONFIG, WEAPON_ORDER, PLAYER_COLORS, playerSpeed } from '@dr/shared';
import { Character } from './player/Character';
import { bodyTriangles } from './player/body';
import { timeScale } from './player/rig/animator';
import { ACTION_INFO } from './player/rig/actions';
import { BONES, N, TAIL } from './player/rig/skeleton';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => { const v = parseFloat(q.get(k) ?? ''); return Number.isFinite(v) ? v : d; };
const h = Math.max(0.02, num('h', 1.7)), tau = timeScale(h), deg = Math.PI / 180;
const speed = Math.max(0, num('speed', 0)), dir = num('dir', 0) * deg, pitch = num('pitch', 0) * deg, inPlace = q.get('inplace') === '1';
const wq = q.get('weapon') ?? 'rifle'; const weapon = Math.max(0, /^\d+$/.test(wq) ? Math.min(6, parseInt(wq, 10)) : (WEAPON_ORDER as readonly string[]).indexOf(wq));
const cq = q.get('color') ?? '1'; const color = /^[0-9a-f]{6}$/i.test(cq) ? parseInt(cq, 16) : (PLAYER_COLORS[(parseInt(cq, 10) || 0) % PLAYER_COLORS.length] ?? PLAYER_COLORS[0]).hex;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x20242b);

// ground: a checker whose squares are a round number of metres, so the size of the body can be read off the floor
const tile = Math.pow(10, Math.round(Math.log10(h * 0.6)));
const chk = new Uint8Array(2 * 2 * 4); [150, 122, 122, 150].forEach((v, i) => { chk[i * 4] = v; chk[i * 4 + 1] = v + 3; chk[i * 4 + 2] = v + 8; chk[i * 4 + 3] = 255; });
const floorTex = new THREE.DataTexture(chk, 2, 2, THREE.RGBAFormat); floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.magFilter = THREE.NearestFilter; floorTex.colorSpace = THREE.SRGBColorSpace; floorTex.needsUpdate = true;
const span = Math.ceil((h * 60) / (tile * 2)) * tile * 2; floorTex.repeat.set(span / (tile * 2), span / (tile * 2));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 })); ground.receiveShadow = true; scene.add(ground);
scene.add(new THREE.HemisphereLight(0xd5def0, 0x40424a, 0.95));
const key = new THREE.DirectionalLight(0xfff1dc, 2.2); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02;
Object.assign(key.shadow.camera, { left: -h * 1.6, right: h * 1.6, top: h * 1.6, bottom: -h * 1.6, near: h * 0.1, far: h * 12 }); scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0x9db8ff, 0.9); scene.add(rim, rim.target);
// real-size things to stand next to: a person-sized post (1.7 m) and a taxi-sized block (4.5 x 1.5 x 1.8 m)
const refs = new THREE.Group(); scene.add(refs); refs.visible = q.get('ref') !== '0';
{ const post = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.26, 4, 12), new THREE.MeshStandardMaterial({ color: 0x8b93a1, roughness: 0.9 })); post.position.set(0, 0.85, 0); post.castShadow = true;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.5, 4.5), new THREE.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.8 })); cab.position.set(0, 0.75, 0); cab.castShadow = true; refs.add(post, cab);
  post.name = 'post'; cab.name = 'cab'; }

const char = new Character(color); scene.add(char.group);
const pose = { h, speed01: speed, pitch, cover: q.get('cover') === '1', peek: q.has('peek') && num('peek', 0) !== 0, peekSide: num('peek', -1) > 0 ? 1 : -1, alive: true, protectedNow: q.get('protected') === '1', weapon, hidden: false,
  sneak: q.has('sneak') ? q.get('sneak') === '1' : undefined, steer: num('steer', 0), blocked: num('blocked', 0), inPlace, moveDir: dir,
  armed: q.has('armed') ? q.get('armed') !== '0' : undefined, lean: num('lean', 0), aimYaw: num('aimyaw', 0) * deg, stickX: num('stickx', 0), stickY: num('sticky', 0), collective: num('collective', 0.3) };
if (q.has('seat')) char.setSeated(q.get('seat') as 'driver');
const action = q.get('action'), at = num('at', 0.5);
const list = (k: string) => (q.get(k) ?? '').split(',').map(parseFloat).filter(Number.isFinite);
const strip = list('strip'), hits = list('hits'), tiles = Math.max(1, strip.length, hits.length), tileW = Math.floor(innerWidth / tiles);
const events: [string, number][] = []; let clock = 0, heard = ''; char.onEvent = (_a, mark) => { events.push([mark, +clock.toFixed(3)]); heard += ' ' + mark; };

// skeleton overlay
const bones = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6), 3)), new THREE.LineBasicMaterial({ color: 0xff4fd8, depthTest: false })); bones.renderOrder = 10; bones.visible = q.get('bones') === '1'; bones.frustumCulled = false; char.group.add(bones);
const tv = new THREE.Vector3(), tq = new THREE.Quaternion();
function drawBones() {
  if (!bones.visible) return; const a = char.animator, p = bones.geometry.attributes.position as THREE.BufferAttribute; bones.scale.setScalar(char.displayHeight);
  for (let i = 0; i < N; i++) { tv.set(TAIL[i * 3], TAIL[i * 3 + 1], TAIL[i * 3 + 2]).applyQuaternion(tq.set(a.wq[i * 4], a.wq[i * 4 + 1], a.wq[i * 4 + 2], a.wq[i * 4 + 3])); p.setXYZ(i * 2, a.wp[i * 3], a.wp[i * 3 + 1], a.wp[i * 3 + 2]); p.setXYZ(i * 2 + 1, a.wp[i * 3] + tv.x, a.wp[i * 3 + 1] + tv.y, a.wp[i * 3 + 2] + tv.z); }
  p.needsUpdate = true;
}

// camera: framed in body heights so every size fills the picture the same way
const cam = new THREE.PerspectiveCamera(num('fov', 30), tileW / innerHeight, h * 0.02, h * 400);
const dots = [0x4fb4ff, 0xff4f4f].map((c) => { const m = new THREE.Mesh(new THREE.SphereGeometry(h * 0.012, 8, 6), new THREE.MeshBasicMaterial({ color: c, depthTest: false })); m.renderOrder = 11; m.visible = q.get('dots') === '1'; scene.add(m); return m; });
const presets: Record<string, [number, number, number, number]> = { front: [0, 6, 2.7, 0.5], side: [90, 4, 2.7, 0.5], left: [-90, 4, 2.7, 0.5], back: [180, 8, 2.7, 0.5], '34': [-38, 12, 2.8, 0.5], rear34: [142, 14, 2.8, 0.5], top: [0, 88, 3.6, 0.4], face: [-14, 4, 1.25, 0.82] };
const pr = presets[q.get('cam') ?? '34'] ?? presets['34']; const az = num('az', pr[0]) * deg, el = num('el', pr[1]) * deg, dist = num('dist', pr[2]) * h, ty = num('ty', pr[3]) * h;
function frame() {
  const g = char.group.position; cam.position.set(g.x + Math.sin(az) * Math.cos(el) * dist, ty + Math.sin(el) * dist, g.z - Math.cos(az) * Math.cos(el) * dist); if (el > 1.5) cam.up.set(0, 0, -1); cam.lookAt(g.x, ty, g.z);
  key.position.set(g.x - h * 2.2, h * 4.5, g.z - h * 3); key.target.position.set(g.x, h * 0.4, g.z); rim.position.set(g.x + h * 3, h * 2, g.z + h * 3); rim.target.position.copy(key.target.position);
  // the references stand on the far side of the body from the camera, one to each side, so they never hide it
  const ax = -Math.sin(az), azz = Math.cos(az), post = refs.children[0], cab = refs.children[1];
  post.position.set(g.x + ax * (h * 0.5 + 0.3) - azz * (h * 0.95 + 0.3), 0.85, g.z + azz * (h * 0.5 + 0.3) + ax * (h * 0.95 + 0.3)); cab.position.set(g.x + ax * (h * 1.1 + 2.6) + azz * (h * 1.0 + 1.2), 0.75, g.z + azz * (h * 1.1 + 2.6) - ax * (h * 1.0 + 1.2)); cab.rotation.y = -az;
}

/** One update of dt real seconds: the body really moves over the floor (unless inplace=1) and the character has to work out its own gait from that. */
function tick(dt: number, v = speed) {
  if (!inPlace && v > 0 && !q.has('seat')) { const s = v * playerSpeed(h) * dt; char.group.position.x += Math.sin(dir) * s; char.group.position.z -= Math.cos(dir) * s; }
  if (action && !strip.length) char.setAction(action, at);
  char.update(dt, pose);
}
const cap = document.getElementById('cap')!; let maxCalls = 0;
/** Draw the scene; in a strip, into tile i only, with a note above it. */
function render(i = 0, note = '') {
  frame(); drawBones(); if (dots[0].visible) { char.mouth(dots[0].position); char.heldPoint(dots[1].position); }
  if (tiles > 1) { renderer.setScissorTest(true); renderer.setViewport(i * tileW, 0, tileW, innerHeight); renderer.setScissor(i * tileW, 0, tileW, innerHeight); }
  renderer.info.reset(); renderer.render(scene, cam); maxCalls = Math.max(maxCalls, renderer.info.render.calls);
  if (note) { const e = document.createElement('div'); e.className = 'tag'; e.style.left = i * tileW + 8 + 'px'; e.textContent = note; document.body.append(e); }
  const a = char.animator; const label = q.get('label') ?? `${WEAPON_ORDER[weapon]} h=${h} speed=${speed}`;
  cap.innerHTML = `<b>${label}</b>\nfloor squares ${tile} m  |  body ${bodyTriangles()} tris, ${tiles > 1 ? 'at most ' + maxCalls : renderer.info.render.calls} draw calls in frame (floor and references included, shadow pass not)` + (tiles > 1 ? '' : `  |  phase ${a.phase.toFixed(2)} stride ${(a.stride * h).toFixed(2)} m`);
}
function step(dt: number, n = 1) { for (let i = 0; i < n; i++) tick(dt); render(); }
const info = () => { const a = char.animator, g = char.group.position, m = char.muzzle(new THREE.Vector3()); return { h, phase: a.phase, stride: a.stride, duty: a.duty, speed01: a.speed01, crouch: a.crouch, planted: [a.planted(0), a.planted(1)], pos: [g.x, g.z], muzzle: [m.x, m.y, m.z], calls: Math.max(maxCalls, renderer.info.render.calls), triangles: renderer.info.render.triangles, bodyTriangles: bodyTriangles(), runSpeed: playerSpeed(h), refHeight: CONFIG.player.refHeight, bones: BONES.length, events, wrap: char.bandage, weaponShown: a.weaponShown }; };

/** An action as it plays, one tile per requested moment. */
function runStrip(name: string) {
  const inf = ACTION_INFO[name], len = num('dur', inf ? inf.seconds * (inf.scaled ? tau : 1) : 1), n = 240, dt = len / n, own = q.get('own') === '1', knock = q.get('disarm') === '1', rearm = num('rearm', -1), travel = num('travel', 0); let next = 0;
  const pre = q.get('pre'), pinf = pre ? ACTION_INFO[pre] : undefined;
  if (pre && pinf) { const plen = pinf.seconds * (pinf.scaled ? tau : 1); for (let i = 0, m = Math.round(Math.max(plen, tau) * 1.2 / d); i <= m; i++) { char.setAction(pre, Math.min(1, (i * d) / plen)); tick(d, 0); } }
  if (knock) char.disarm(); else if (own) char.play(name, len);
  for (let i = 0, m = Math.round(Math.max(1, strip[strip.length - 1]) * n); i <= m && next < strip.length; i++) {
    clock = i / n; if (!own && !knock) char.setAction(clock <= 1 ? name : null, Math.min(1, clock));
    if (rearm >= 0 && clock >= rearm) char.rearm();
    tick(i ? dt : 0, clock <= 1 && (travel > 0 || inf?.body) ? travel : speed);
    while (next < strip.length && clock >= strip[next] - 1e-9) { render(next, strip[next].toFixed(2) + heard); heard = ''; next++; }
  }
}
/** One tile per blow, each from a body that has had time to settle. */
function runHits() {
  const str = num('hitstr', 1), wait = Math.round(num('after', 0.09) * 240);
  for (let i = 0; i < hits.length; i++) {
    for (let k = 0; k < 90; k++) tick(d); const a = hits[i] * deg; char.hit(Math.sin(a), -Math.cos(a), str); for (let k = 0; k < wait; k++) tick(d / 4);
    const from = (((Math.round(hits[i]) + 180) % 360) + 360) % 360; render(i, 'from ' + (({ 0: 'the front', 90: 'its right', 180: 'behind', 270: 'its left' } as Record<number, string>)[from] ?? from + ' deg'));
  }
}

// ---- run up to the requested moment: fixed steps of 1/60 scaled second
const d = tau / 60; tick(0);
for (let i = 0, n = Math.round(num('t', strip.length || hits.length ? 1 : 2) * 60); i < n; i++) tick(d);
if (q.has('phase')) { const want = ((num('phase', 0) % 1) + 1) % 1; for (let i = 0; i < 600; i++) { const p0 = char.animator.phase; tick(d / 4); const p1 = char.animator.phase; if (p1 >= p0 ? p0 < want && want <= p1 : want > p0 || want <= p1) break; } }
const after = Math.round(num('after', 0.05) * 240);
if (q.has('kick')) { char.kick(num('kick', 0.05)); for (let i = 0; i < after; i++) tick(d / 4); }
if (q.get('slash') === '1') { char.slash(); for (let i = 0; i < after; i++) tick(d / 4); }
if (q.has('grow')) { pose.h = num('grow', h); for (let i = 0; i < 30; i++) tick(1 / 60); pose.h = h; for (let i = 0; i < after; i++) tick(1 / 240); }
if (strip.length && action) runStrip(action); else if (hits.length) runHits(); else render();
Object.assign(window, { __rig: { ready: true, char, step, info } });
if (q.get('play') === '1' && tiles === 1) { let last = performance.now(); const loop = (now: number) => { step(Math.min(0.1, (now - last) / 1000)); last = now; requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
addEventListener('resize', () => { if (tiles > 1) return; renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); render(); });
