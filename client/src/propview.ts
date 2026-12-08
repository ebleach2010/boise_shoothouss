/**
 * Prop viewer (client/props.html). A development page, not part of the game: it shows any entry of the prop
 * catalog under fixed lighting and camera presets, and renders the contact sheets tools/capture/props.mjs saves.
 * Everything is driven by the URL so a picture can be reproduced exactly:
 *   ?obj=<catalog id>            which prop (no obj = clickable index)
 *   &p=k:v,k:v                   factory parameters   (e.g. p=rarity:rare,lid:0.6)
 *   &state=k:v,k:v               extra update() state (e.g. state=looted:true)
 *   &cam=hero|front|six|human|giant|top   camera preset (six = a six-inch player's eye, 0.13 m; giant = a 20 m player)
 *   &light=day|night|dark        studio light / dark street with ONE warm point light / nothing but emissive
 *   &t=<seconds> &viewer=<m> &ref=<m> &bloom=0|1 &yaw=<rad> &w=&h=
 *   ?sheet=<name>                render a contact sheet into <canvas id="sheet"> (names: window.__props.sheets)
 *   ?fx=<effect>&t=<seconds>     one pooled effect at a moment in time
 *   ?bb=<billboard>&eye=x,y,z&look=x,y,z   one world-space UI billboard over a 1.7 m stand-in
 *   ?scene=beacons&viewer=<m>    every ground item under one shared beacon field
 *   ?scene=street                the worst street: 30 lamps, 20 signs, 40 items, 3 shop sets, built from instanced fields
 *   ?scene=cover&state=bb:exposure,cover:wall,gap:0.3   a marker's owner behind a wall / under a roof / in the open
 *   &game=<eye height>           use the GAME camera's planes for that eye height (near 6 mm for a six-inch player, far 400 m)
 *   &people=1 &tag=tag           stand-ins on the prop's anchors; a price tag on an anchor
 * Rendering is deterministic: time comes from the URL, random numbers from fixed seeds, pixel ratio is 1.
 * window.__props.checks() measures what a picture cannot prove (z-fighting under the game camera, markers behind
 * cover, price tags from six inches up, the draw calls of the worst street); tools/capture/props.mjs prints the result.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CATALOG, Params, Prop, catalogEntry, liveResources, makePriceTag } from './props';
import { COVER, SHEETS, Spec, TAGS, Tile, ZFIGHT, stageExtra } from './props/sheets';

const q = new URLSearchParams(location.search);
const kv = (s: string | null): Params => { const o: Params = {}; if (!s) return o; for (const part of s.split(',')) { const i = part.indexOf(':'); if (i < 0) continue; const k = part.slice(0, i), v = part.slice(i + 1); o[k] = v === 'true' ? true : v === 'false' ? false : v !== '' && !Number.isNaN(Number(v)) ? Number(v) : v; } return o; };
const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 0.005, 4000);
const composer = new EffectComposer(renderer), bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.55, 0.9);
composer.addPass(new RenderPass(scene, camera)); composer.addPass(bloom); composer.addPass(new OutputPass());
function resize(w: number, h: number) { renderer.setSize(w, h, false); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; }

const clay = new THREE.MeshStandardMaterial({ color: 0xb9a48c, roughness: 0.9 }), groundMat = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.92 });
/** Scale figure: a plain clay capsule of the given height (0.1524 = the six-inch player). Not the game's character. */
function dummy(h: number, m: THREE.Material = clay) { const g = new THREE.Group(); const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.2 * h, 0.42 * h, 4, 10), m); b.position.y = 0.41 * h; const hd = new THREE.Mesh(new THREE.SphereGeometry(0.19 * h, 10, 8), m); hd.position.y = 0.81 * h; g.add(b, hd); g.traverse((o) => { o.castShadow = true; }); return g; }
/** The game camera's near plane for an eye `h` metres up (client/src/game/Game.ts), and its shortest far plane. */
const gameNear = (h: number) => THREE.MathUtils.clamp(h * 0.035, 0.006, 25), GAME_FAR = 400;

let live: { prop?: Prop<Params>; extra?: { update(t: number, cam: THREE.Camera): void; dispose(): void }; spec: Spec; temps: THREE.Object3D[]; tags: Prop<Params>[]; marks: THREE.Object3D[] } | null = null;
function clear() {
  if (!live) return; live.prop?.dispose(); live.extra?.dispose(); for (const t of live.tags) t.dispose();
  for (const o of live.temps) { scene.remove(o); o.traverse((n) => { const m = n as THREE.Mesh; if (m.isMesh && m.material !== clay && m.material !== groundMat) (m.material as THREE.Material).dispose?.(); if (m.isMesh) m.geometry.dispose(); (n as THREE.Light).dispose?.(); }); }
  live = null;
}
/** Build the scene a spec describes and point the camera at it. */
function stage(s: Spec) {
  clear(); const temps: THREE.Object3D[] = []; const add = (o: THREE.Object3D) => { scene.add(o); temps.push(o); return o; };
  live = { spec: s, temps, tags: [], marks: [] }; const light = s.light ?? 'day', t = s.t ?? 0, v = new THREE.Vector3();
  let c = new THREE.Vector3(0, 0.1, 0), r = 0.3, from: THREE.Vector3 | null = null, aim: THREE.Vector3 | null = null; const box = new THREE.Box3();
  if (s.obj) {
    const e = catalogEntry(s.obj); if (!e) throw new Error('no such prop: ' + s.obj);
    const prop = e.make({ viewerHeight: s.viewer, ...(s.p ?? {}) }) as Prop<Params>; live.prop = prop; prop.group.rotation.y = s.yaw ?? 0; prop.group.position.y = s.lift ?? 0; scene.add(prop.group);
    prop.group.updateMatrixWorld(true); box.setFromObject(prop.group); if (!box.isEmpty()) { box.getCenter(c); r = Math.max(0.02, box.getSize(new THREE.Vector3()).length() / 2); }
    if (s.fit) { c.set(s.fit[0], s.fit[1], s.fit[2]); r = s.fit[3]; }
    if (s.tag && prop.anchors[s.tag]) { const tag = makePriceTag({ price: 20, label: 'BEER' }) as Prop<Params>; prop.anchors[s.tag].getWorldPosition(tag.group.position); scene.add(tag.group); live.tags.push(tag); live.marks.push(tag.group); aim = tag.group.position.clone().setY(tag.group.position.y + 0.07); }
    if (s.from && prop.anchors[s.from[0]]) { prop.anchors[s.from[0]].getWorldPosition(v); from = new THREE.Vector3(v.x, s.from[1], v.z + s.from[2]); }
    if (s.people) { // who stands where, and what parks where
      const staff = new THREE.MeshStandardMaterial({ color: 0x2fa84a, roughness: 0.9 }), buyer = new THREE.MeshStandardMaterial({ color: 0x2a6de8, roughness: 0.9 }), car = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 }), parked = new Set<string>();
      for (const [n, a] of Object.entries(prop.anchors)) { a.getWorldPosition(v);
        if (/^(serve|customer|pump_\d+)$/.test(n)) { const d = dummy(1.7, n === 'serve' ? staff : buyer); d.position.copy(v); add(d); }
        else if (/^stop_\d+$/.test(n)) { const key = v.x.toFixed(2) + ':' + v.z.toFixed(2); if (parked.has(key)) continue; parked.add(key); const m = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.1, 1.9), car); m.position.set(v.x, v.y + 0.6, v.z); m.castShadow = true; add(m); } // the taxi's collision box: half extents 2.3 x 0.55 x 0.95
        else if (n === 'item' || n === 'tag') { const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshBasicMaterial({ color: n === 'item' ? 0xff2020 : 0xffe14a })); m.position.copy(v); add(m); } }
    }
  } else { const x = stageExtra(s, scene, camera); if (x) { live.extra = x.handle; c = x.center; r = x.radius; if (x.marks) live.marks.push(...x.marks); } }
  if (s.ref) { const d = dummy(s.ref); d.position.set(c.x + r * 0.8 + s.ref * 0.3, 0, c.z - r * 0.55); add(d); } // right and behind: its shadow falls away from the prop
  if (s.ground !== false) { const gs = THREE.MathUtils.clamp(r * 300, 30, 4000), g = new THREE.Mesh(new THREE.PlaneGeometry(gs, gs).rotateX(-Math.PI / 2), groundMat); // sized to the subject: a 4 km triangle cannot place a 5 mm cigarette's depth or shadow
    g.receiveShadow = true; add(g); }
  // ---- light presets
  scene.background = new THREE.Color(light === 'day' ? 0x7d858e : light === 'night' ? 0x05070c : 0x000000);
  if (light === 'day') { add(new THREE.HemisphereLight(0xffffff, 0x50545a, 1.3)); const d = new THREE.DirectionalLight(0xfff4e0, 2.4); d.position.set(c.x - r * 2, c.y + r * 4, c.z + r * 3); d.target.position.copy(c); d.castShadow = true; const sc = d.shadow.camera; sc.left = sc.bottom = -r * 1.6; sc.right = sc.top = r * 1.6; sc.near = r * 0.1; sc.far = r * 12; d.shadow.mapSize.set(1024, 1024); d.shadow.bias = -0.0005; add(d); add(d.target); }
  if (light === 'night') { add(new THREE.HemisphereLight(0x8196d0, 0x15171c, 0.06)); const d = (s.lightDist ?? 2.6) * r, p = new THREE.PointLight(0xffb46a, 7 * d * d, 0, 2); p.position.set(c.x - r * 1.3, c.y + r * 1.7, c.z + r * 1.5); p.castShadow = true; p.shadow.mapSize.set(1024, 1024); p.shadow.camera.near = r * 0.05; p.shadow.camera.far = r * 30; p.shadow.bias = -0.002; add(p); }
  // ---- camera presets
  const cam = s.cam ?? 'hero'; camera.fov = s.fov ?? (cam === 'hero' || cam === 'front' || cam === 'top' ? 34 : 62); camera.updateProjectionMatrix();
  const fitD = (rad: number) => (rad / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2 * Math.min(1, camera.aspect))) * 1.08; const look = c.clone();
  if (from) { camera.position.copy(from); if (aim) look.copy(aim); }
  else if (s.eye) { camera.position.set(s.eye[0], s.eye[1], s.eye[2]); if (s.look) look.set(s.look[0], s.look[1], s.look[2]); }
  else if (cam === 'front') camera.position.set(c.x, c.y, c.z + fitD(r));
  else if (cam === 'top') camera.position.set(c.x, c.y + fitD(r), c.z + 0.001);
  else if (cam === 'six') { const d = Math.max(0.2, fitD(r) * 0.8); camera.position.set(c.x + d * 0.3, 0.13, c.z + d); }
  else if (cam === 'human') { const d = Math.max(1, fitD(r) * 0.8); camera.position.set(c.x + d * 0.22, 1.6, c.z + d); }
  else if (cam === 'giant') { camera.position.set(c.x + 3, 18.6, c.z + 9); }
  else { const d = fitD(r); camera.position.set(c.x + d * 0.42, c.y + d * 0.45, c.z + d * 0.79); }
  camera.near = Math.max(0.003, camera.position.distanceTo(look) * 0.01); camera.far = Math.max(60, camera.position.distanceTo(look) * 40);
  if (s.game) { camera.near = gameNear(s.game); camera.far = GAME_FAR; } // as the game would draw it: this is where z-fighting shows
  const z = s.zoom ?? 1, sz = renderer.getSize(new THREE.Vector2()); if (z > 1) camera.setViewOffset(sz.x * z, sz.y * z, (sz.x * (z - 1)) / 2, (sz.y * (z - 1)) / 2, sz.x, sz.y); else camera.clearViewOffset();
  camera.updateProjectionMatrix(); camera.lookAt(look); camera.updateMatrixWorld(true); bloom.enabled = s.bloom ?? light !== 'day';
  tick(t); return { center: look, radius: r };
}
function tick(t: number) {
  if (!live) return; const s = live.spec; camera.updateMatrixWorld(true);
  live.prop?.update?.({ t, camera, viewerHeight: s.viewer ?? (s.cam === 'six' ? 0.1524 : s.cam === 'giant' ? 20 : 1.7), ...(s.state ?? {}) }); live.extra?.update(t, camera); for (const tag of live.tags) tag.update?.({ camera });
}
function draw() { composer.render(); }
/** Triangles and draw calls of one catalog entry rendered alone (no ground, no lights), straight from renderer.info. */
function measure(id: string, p?: Params) {
  const e = catalogEntry(id)!; clear(); const prop = e.make(p) as Prop<Params>; const sc = new THREE.Scene(); sc.add(prop.group); prop.group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(prop.group), c = box.getCenter(new THREE.Vector3()), r = Math.max(0.05, box.getSize(new THREE.Vector3()).length());
  const cam = new THREE.PerspectiveCamera(50, 1, r * 0.01, r * 100); cam.position.set(c.x + r, c.y + r, c.z + r * 2); cam.lookAt(c); cam.updateMatrixWorld(true);
  prop.update?.({ t: 0, camera: cam, viewerHeight: 1.7 }); renderer.info.reset(); renderer.setRenderTarget(null); renderer.render(sc, cam);
  const out = { id, tris: renderer.info.render.triangles, draws: renderer.info.render.calls, stated: { tris: prop.tris, draws: prop.draws }, max: { tris: e.maxTris, draws: e.maxDraws }, size: box.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)) };
  prop.dispose(); return out;
}

// ---------------------------------------------------------------- contact sheets
const sleep = (ms = 0) => new Promise<void>((res) => setTimeout(res, ms));
/** Render the staged scene `n` times with a pause between: an occlusion probe's answer only arrives once the page has yielded. */
async function settle(n: number, render: () => void) { for (let i = 1; i < n; i++) { render(); await sleep(20); tick(live?.spec.t ?? 0); } render(); }
async function sheet(name: string) {
  const def = SHEETS[name]; if (!def) throw new Error('no such sheet: ' + name + ' (have: ' + Object.keys(SHEETS).join(', ') + ')');
  const tiles: Tile[] = def.tiles(), tw = def.w, th = def.h, cap = 20, cols = def.cols, rows = Math.ceil(tiles.length / cols), head = 34;
  const out = document.getElementById('sheet') as HTMLCanvasElement; out.width = cols * tw; out.height = head + rows * (th + cap); out.style.display = 'block';
  // The WebGL canvas stays in the page, behind the sheet: a canvas with display none is never presented, and Chromium then never answers its occlusion queries (measured: flush() does not help), so every probed marker would be missing from the sheets.
  canvas.style.position = 'fixed'; canvas.style.left = canvas.style.top = '0'; canvas.style.zIndex = '-1';
  const g = out.getContext('2d')!; g.fillStyle = '#0b0d12'; g.fillRect(0, 0, out.width, out.height); g.fillStyle = '#f2b24a'; g.font = '700 16px Arial, sans-serif'; g.textBaseline = 'middle'; g.fillText(def.title, 10, head / 2);
  resize(tw, th);
  for (let i = 0; i < tiles.length; i++) {
    const x = (i % cols) * tw, y = head + Math.floor(i / cols) * (th + cap); stage(tiles[i].spec); await settle(tiles[i].spec.frames ?? (tiles[i].spec.bb ? 3 : 1), draw); g.drawImage(canvas, x, y); // a probed marker draws nothing until its probe has answered
    g.fillStyle = '#c9ced6'; g.font = '12px Arial, sans-serif'; g.fillText(tiles[i].cap, x + 6, y + th + cap / 2, tw - 10); g.strokeStyle = '#1c2029'; g.strokeRect(x + 0.5, y + 0.5, tw - 1, th + cap - 1);
    await sleep();
  }
  clear(); return { name, tiles: tiles.length, width: out.width, height: out.height };
}

// ---------------------------------------------------------------- checks: what a picture cannot prove
interface Row { check: string; what: string; value: number; limit: string; ok: boolean; note?: string }
const plain = () => { renderer.setRenderTarget(null); renderer.render(scene, camera); }; // no bloom: every pixel is the scene's own
function grab() { const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, b = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b); return { b, w, h }; }
/** Pixels that differ between two frames. `solid` counts only those with three or more differing neighbours: an edge pixel that lands on the other side of a silhouette is not z-fighting, a torn patch is. */
function differ(a: ReturnType<typeof grab>, c: ReturnType<typeof grab>, tol: number, rect?: [x0: number, y0: number, x1: number, y1: number]) {
  const { w, h } = a, n = w * h, bad = new Uint8Array(n), [x0, y0, x1, y1] = rect ?? [0, 0, w, h]; let all = 0, solid = 0; // rect is in GL pixels (y up)
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * w + x, k = i * 4; if (Math.abs(a.b[k] - c.b[k]) + Math.abs(a.b[k + 1] - c.b[k + 1]) + Math.abs(a.b[k + 2] - c.b[k + 2]) > tol) { bad[i] = 1; all++; } }
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y++) for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) { const i = y * w + x; if (bad[i] && bad[i - 1] + bad[i + 1] + bad[i - w] + bad[i + w] + bad[i - w - 1] + bad[i - w + 1] + bad[i + w - 1] + bad[i + w + 1] >= 3) solid++; }
  return { all, solid };
}
/** The staged prop's bounding box on screen (GL pixels), and how near the camera its nearest corner is. */
function propRect(w: number, h: number) {
  const box = new THREE.Box3().setFromObject(live!.prop!.group), v = new THREE.Vector3(); let x0 = w, x1 = 0, y0 = h, y1 = 0, near = Infinity;
  for (let i = 0; i < 8; i++) { v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z); near = Math.min(near, v.distanceTo(camera.position)); v.project(camera); x0 = Math.min(x0, (v.x * 0.5 + 0.5) * w); x1 = Math.max(x1, (v.x * 0.5 + 0.5) * w); y0 = Math.min(y0, (v.y * 0.5 + 0.5) * h); y1 = Math.max(y1, (v.y * 0.5 + 0.5) * h); }
  return { rect: [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(w, Math.ceil(x1)), Math.min(h, Math.ceil(y1))] as [number, number, number, number], near };
}
async function checks(): Promise<Row[]> {
  const rows: Row[] = [], W = 1920, H = 1080; resize(W, H); const was = renderer.info.autoReset;
  // 1. z-fighting: the game camera's frame against the same frame with ample depth precision (a near plane as far out as
  //    the prop allows, 0.5 m at most), compared inside the prop's rectangle on screen
  for (const { cap, spec } of ZFIGHT) { stage({ ...spec, zoom: 1 }); plain(); const a = grab(), near = camera.near, pr = propRect(W, H); camera.near = THREE.MathUtils.clamp(pr.near * 0.3, near, 0.5); camera.updateProjectionMatrix(); plain(); const d = differ(a, grab(), 48, pr.rect);
    rows.push({ check: 'z-fight', what: cap, value: d.solid, limit: '<= 8', ok: d.solid <= 8, note: `${d.all} px differ at all in ${(pr.rect[2] - pr.rect[0]) * (pr.rect[3] - pr.rect[1])}; near ${+near.toFixed(3)} m against ${+camera.near.toFixed(2)} m` }); await sleep(); }
  // 2. markers behind cover: pixels the marker covers = the frame with it against the frame without
  for (const { cap, spec, hidden } of COVER) { stage(spec); await settle(spec.frames ?? 5, plain); const a = grab(); for (const m of live!.marks) m.visible = false; plain(); const d = differ(a, grab(), 30);
    rows.push({ check: 'marker', what: cap, value: d.all, limit: hidden ? '= 0' : '>= 300', ok: hidden ? d.all === 0 : d.all >= 300 }); }
  // 3. price tags from the customer's eye: at least half of the tag's own area must be on screen
  for (const { cap, spec } of TAGS) { stage(spec); await settle(spec.frames ?? 5, plain); const a = grab(), sp = live!.marks[0].children[0], hgt = sp.getWorldScale(new THREE.Vector3()).y, dist = camera.position.distanceTo(sp.getWorldPosition(new THREE.Vector3()));
    const full = Math.round(2 * Math.pow((hgt / dist) * (H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))), 2)); for (const m of live!.marks) m.visible = false; plain(); const d = differ(a, grab(), 30);
    rows.push({ check: 'price tag', what: cap, value: d.all, limit: `>= ${Math.round(full / 2)}`, ok: d.all >= full / 2, note: `${full} px if nothing hid it` }); }
  // 4. the worst street: draw calls and triangles of one frame, without and with one shadow-casting point light
  renderer.info.autoReset = false;
  for (const [light, limit] of [['dark', 200], ['night', 340]] as const) { stage({ scene: 'street', light, fov: 62, eye: [0, 60, 60], look: [0, 0, -70], t: 0.5 }); renderer.info.reset(); plain(); const i = renderer.info.render;
    rows.push({ check: 'street', what: `30 lamps, 20 signs, 40 items + beacons, 3 sets; ${light === 'dark' ? 'no shadow light' : 'one shadow-casting point light (6 shadow passes)'}`, value: i.calls, limit: `<= ${limit} draw calls`, ok: i.calls <= limit, note: `${i.triangles} triangles; includes 3 stand-in draws (ground, two walls)` }); }
  renderer.info.autoReset = was; clear(); rows.push({ check: 'leak', what: 'kit geometries + materials + textures alive after the checks', value: Object.values(liveResources()).reduce((x, y) => x + y, 0), limit: '= 0', ok: Object.values(liveResources()).every((x) => x === 0) });
  return rows;
}

// ---------------------------------------------------------------- boot
/* eslint-disable @typescript-eslint/no-explicit-any */
const api = { catalog: CATALOG.map((e) => ({ id: e.id, set: e.set, what: e.what, anchors: e.anchors, maxTris: e.maxTris, maxDraws: e.maxDraws, variants: e.variants ?? [], worst: e.worst ?? null })), sheets: Object.keys(SHEETS), stage, tick, draw, measure, sheet, checks, liveResources, renderer, scene, camera, done: false as boolean, error: '' };
(window as any).__props = api;
const vec = (s: string | null) => (s ? (s.split(',').map(Number) as [number, number, number]) : undefined);
async function boot() {
  const w = Number(q.get('w')) || window.innerWidth, h = Number(q.get('h')) || window.innerHeight;
  if (q.get('sheet')) { await sheet(q.get('sheet')!); return; }
  if (!q.get('obj') && !q.get('fx') && !q.get('bb') && !q.get('scene')) { // index
    const el = document.getElementById('index')!; el.style.display = 'block'; canvas.style.display = 'none';
    el.innerHTML = '<h1>Prop kit</h1><p>Sheets: ' + Object.keys(SHEETS).map((s) => `<a href="?sheet=${s}">${s}</a>`).join(' ') + '</p>' +
      CATALOG.map((e) => `<div><a href="?obj=${e.id}&light=night">${e.id}</a> <a href="?obj=${e.id}&light=day">day</a> <a href="?obj=${e.id}&light=night&cam=six&ref=0.1524">six-inch</a> <span>${e.what}</span></div>`).join('');
    return;
  }
  resize(w, h);
  const spec: Spec = { obj: q.get('obj') ?? undefined, fx: q.get('fx') ?? undefined, bb: q.get('bb') ?? undefined, scene: q.get('scene') ?? undefined, fov: Number(q.get('fov')) || undefined, game: Number(q.get('game')) || undefined, people: q.get('people') === '1', tag: q.get('tag') ?? undefined, lightDist: Number(q.get('lightDist')) || undefined, lift: Number(q.get('lift')) || undefined, p: kv(q.get('p')), state: kv(q.get('state')), cam: (q.get('cam') as Spec['cam']) ?? undefined, light: (q.get('light') as Spec['light']) ?? 'night',
    t: Number(q.get('t')) || 0, viewer: q.get('viewer') ? Number(q.get('viewer')) : undefined, ref: q.get('ref') ? Number(q.get('ref')) : undefined, bloom: q.get('bloom') ? q.get('bloom') === '1' : undefined, yaw: Number(q.get('yaw')) || 0, eye: vec(q.get('eye')), look: vec(q.get('look')) };
  const { center } = stage(spec); await settle(spec.bb || spec.tag || spec.scene === 'cover' ? 3 : 1, draw);
  if (q.get('still') === '1') return; // one deterministic picture, for screenshots
  const orbit = new OrbitControls(camera, canvas); orbit.target.copy(center); orbit.update(); const t0 = performance.now(), tBase = spec.t ?? 0;
  window.addEventListener('resize', () => resize(window.innerWidth, window.innerHeight));
  const loop = () => { orbit.update(); tick(tBase + (performance.now() - t0) / 1000); draw(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
}
boot().then(() => { api.done = true; }, (e) => { api.error = String(e?.stack ?? e); api.done = true; console.error(e); });
