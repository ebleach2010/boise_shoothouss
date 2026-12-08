/**
 * Renders the Boise map. The map is cut into square chunks; a chunk's meshes are generated the first time the
 * camera gets close enough (a couple per frame), hidden when out of view range and disposed when far away.
 * View range grows with the player: six inches tall -> a block or so; skyscraper sized -> all of downtown.
 *
 * Facades have no textures: windows, storefronts and the few lit rooms are computed in the fragment shader from
 * "metres along the wall / metres up" coordinates, so they stay crisp at 6-inch scale and cost nothing at giant scale.
 *
 * Two extension points for the game's systems (GameCtx.decorate and GameCtx.onMaterial, client/src/game/system.ts):
 * decorate() hangs an object on a building, and watchMaterials() reports every material a lit surface is drawn with.
 */
import * as THREE from 'three';
import { World, Building, CONFIG, mulberry32 } from '@dr/shared';
import { GeoBuf, hash01 } from './geo';
import { QUALITY, Quality } from '../config/settings';
import { LOOK } from '../config/lighting';
import { casters } from '../lighting/moon';

/** Build 1 (CONFIG.features.lighting): meshes cast and receive shadows, roads and water are PBR surfaces. False = exactly the v1 city. */
const LIT = CONFIG.features.lighting;

const CHUNK = 160;
/** Chunk meshes built per frame: at least BUILD_MIN, then more while the frame has spent less than BUILD_MS on them. */
const BUILD_MIN = 2, BUILD_MS = 6;
const ckey = (ix: number, iz: number) => ix * 1000 + iz;
interface Chunk { ix: number; iz: number; cx: number; cz: number; b: number[]; cars: number[]; trees: number[]; group: THREE.Group | null; ranges: Map<number, [number, number]>; mesh: THREE.Mesh | null; decor: THREE.Group | null }
interface InteriorView { id: number; group: THREE.Group; d: number }

const C = (h: number) => new THREE.Color(h);
const PAL: Record<string, number[]> = {
  office: [0x5d6878, 0x6f7885, 0x4c5a6b, 0x7d7468, 0x596069], retail: [0x8a5a44, 0x9a7b5c, 0x7c4a3c, 0x8f8372, 0x6b5a4e],
  restaurant: [0x94513c, 0x86694f, 0xa0744e, 0x74463a], civic: [0xa39c8c, 0x978f80, 0xb0a898], hotel: [0x7b6c5e, 0x6a7482],
  garage: [0x6e6e6c, 0x7a7a76], industrial: [0x5f6660, 0x6d6a60], apartments: [0x8c7361, 0x7f8790, 0x94826c, 0x6f6259],
  house: [0x9c9484, 0x86907f, 0x8c8fa0, 0xa08f7a, 0x7d8a92, 0xa3a093, 0x92806e], shed: [0x6f6a60, 0x5f5a52, 0x77736a],
};
const ROOF = [0x2a2b2e, 0x33312e, 0x26282b, 0x3a3632];
const CAR_COLORS = [0x8a8f96, 0x2c3e55, 0x5c1f22, 0x1d1f22, 0xb9b9b4, 0x3d5244, 0x6e6250, 0x24456e];

export class CityRenderer {
  root = new THREE.Group();
  buildingMat: THREE.MeshLambertMaterial;
  flatMat: THREE.MeshLambertMaterial;
  interiorMat: THREE.MeshLambertMaterial;
  activeChunks = 0;
  private chunks = new Map<number, Chunk>();
  private chunkOf = new Map<number, Chunk>();
  private interiors = new Map<number, InteriorView>();
  private interiorLights: THREE.PointLight[] = [];
  private carGeo: THREE.BufferGeometry; private trunkGeo: THREE.BufferGeometry; private crownGeo: THREE.BufferGeometry;
  private carMat: THREE.MeshLambertMaterial; private trunkMat: THREE.MeshLambertMaterial; private crownMat: THREE.MeshLambertMaterial; private lampMat: THREE.MeshBasicMaterial;
  private mats = new Set<THREE.Material>(); private matHook: ((m: THREE.Material) => void) | null = null;
  private decor = new Map<number, THREE.Object3D[]>();
  private sky: THREE.Group; private stars: THREE.Points; private moon: THREE.Mesh; private dome: THREE.Mesh;
  private rubble = new THREE.Group();
  moonDir = new THREE.Vector3(-0.45, 0.62, -0.64).normalize();
  private q: (typeof QUALITY)[Quality];

  constructor(private scene: THREE.Scene, private world: World, quality: Quality, private destroyed: Set<number>) {
    this.q = QUALITY[quality];
    scene.add(this.root); this.root.add(this.rubble);
    this.buildingMat = this.own(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'city-building');
    this.buildingMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 wuv; attribute float bseed; varying vec2 vWuv; varying float vSeed;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWuv = wuv; vSeed = bseed;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vWuv; varying float vSeed; float winLit = 0.0;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        if (vSeed >= 0.0) {
          if (gl_FrontFacing) {
            float sd = floor(vSeed + 0.5);
            vec2 cell = vec2(3.1, 3.3); vec2 g = vWuv / cell; vec2 id = floor(g); vec2 f = fract(g);
            float ground = step(id.y, 0.5);
            float wx = mix(0.2, 0.08, ground), wy0 = mix(0.3, 0.12, ground), wy1 = mix(0.82, 0.78, ground);
            float win = step(wx, f.x) * step(f.x, 1.0 - wx) * step(wy0, f.y) * step(f.y, wy1);
            float fw = max(fwidth(g.x), fwidth(g.y)); win *= 1.0 - smoothstep(0.25, 0.7, fw);
            float r = h21(id + sd * 1.37);
            float lit = win * step(0.955, r) * (1.0 - ground * 0.5);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.05, 0.075) + 0.05 * h21(id * 1.7 + sd), win * 0.92);
            diffuseColor.rgb *= 0.88 + 0.12 * step(0.06, f.y);           // floor line
            winLit = lit * (0.55 + 0.45 * h21(id + 3.3));
          } else { diffuseColor.rgb = vec3(0.42, 0.40, 0.36); }             // inside face of exterior walls
        }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += winLit * vec3(1.0, 0.78, 0.45) * 0.55;`);
    };
    this.flatMat = this.own(new THREE.MeshLambertMaterial({ vertexColors: true }), 'city-flat');
    this.interiorMat = this.own(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0xffe2b0, emissiveIntensity: 0.035 }), 'city-interior');
    this.carMat = this.own(new THREE.MeshLambertMaterial({ vertexColors: true }), 'city-car'); this.trunkMat = this.own(new THREE.MeshLambertMaterial({ color: 0x2c2118 }), 'city-trunk'); this.crownMat = this.own(new THREE.MeshLambertMaterial({ color: 0x15301a }), 'city-crown');
    this.lampMat = this.own(new THREE.MeshBasicMaterial({ color: 0xffe8c0 }), 'city-lamp');
    this.carGeo = makeCarGeometry(); this.trunkGeo = new THREE.CylinderGeometry(0.3, 0.38, 1, 6).translate(0, 0.5, 0); this.crownGeo = new THREE.IcosahedronGeometry(1, 1);

    // --- chunk index
    const chunk = (x: number, z: number) => {
      const ix = Math.floor(x / CHUNK), iz = Math.floor(z / CHUNK); let c = this.chunks.get(ckey(ix, iz));
      if (!c) { c = { ix, iz, cx: (ix + 0.5) * CHUNK, cz: (iz + 0.5) * CHUNK, b: [], cars: [], trees: [], group: null, ranges: new Map(), mesh: null, decor: null }; this.chunks.set(ckey(ix, iz), c); }
      return c;
    };
    for (const b of world.buildings) { const c = chunk(b.cx, b.cz); c.b.push(b.id); this.chunkOf.set(b.id, c); }
    world.cars.forEach((c, i) => chunk(c.x, c.z).cars.push(i));
    world.trees.forEach((t, i) => chunk(t.x, t.z).trees.push(i));

    this.buildGround();
    for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0xffd9a0, 0, 26, 1.6); this.interiorLights.push(l); scene.add(l); }
    this.sky = new THREE.Group(); this.stars = this.makeStars(); this.moon = this.makeMoon(); this.dome = this.makeDome();
    this.sky.add(this.dome, this.stars, this.moon); this.sky.name = 'city-sky'; scene.add(this.sky); // named so the lighting system can swap in its own sky
  }

  // ------------------------------------------------------------------ extension points
  private own<T extends THREE.Material>(m: T, name: string): T { m.name = name; this.mats.add(m); this.matHook?.(m); return m; }
  /** `fn` is called for every material a lit surface of the city is drawn with (never the sky): those that exist now and those made later, decorations included. */
  watchMaterials(fn: ((m: THREE.Material) => void) | null) { this.matHook = fn; if (fn) for (const m of this.mats) fn(m); }
  /**
   * Hang an object (world coordinates) on a building. It is shown while the building's chunk is in view range, whether
   * or not the chunk's own mesh has been built yet, hidden for good when the building collapses, and disposed with the city.
   */
  decorate(buildingId: number, obj: THREE.Object3D) {
    const c = this.chunkOf.get(buildingId); if (!c) throw new Error(`no such building: ${buildingId}`);
    if (!c.decor) { c.decor = new THREE.Group(); this.root.add(c.decor); }
    c.decor.add(obj); if (this.destroyed.has(buildingId)) obj.visible = false;
    const list = this.decor.get(buildingId); if (list) list.push(obj); else this.decor.set(buildingId, [obj]);
    obj.traverse((o) => { const m = (o as THREE.Mesh).material; for (const x of Array.isArray(m) ? m : m ? [m] : []) if (!this.mats.has(x)) { this.mats.add(x); this.matHook?.(x); } });
  }

  // ------------------------------------------------------------------ static ground layers
  private buildGround() {
    const layer = (g: GeoBuf, offset: number, emissive = 0, surface?: 'road' | 'water') => {
      const base = { vertexColors: true, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset * 4, emissive: emissive ? 0x10283a : 0, emissiveIntensity: emissive };
      // Build 1: roads and water take highlights (userData.surface tells the lighting patch which); everything else stays Lambert
      const m = this.own(LIT && surface ? new THREE.MeshStandardMaterial({ ...base, roughness: LOOK[surface].rough, metalness: 0 }) : new THREE.MeshLambertMaterial(base), 'city-layer');
      if (LIT && surface) m.userData.surface = surface;
      const mesh = new THREE.Mesh(g.build(), m); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.receiveShadow = LIT; this.root.add(mesh);
    };
    const ground = new THREE.Mesh(new THREE.CircleGeometry(this.world.radius + 2500, 48).rotateX(-Math.PI / 2),
      this.own(new THREE.MeshLambertMaterial({ color: 0x191b1a, polygonOffset: true, polygonOffsetFactor: 6, polygonOffsetUnits: 24 }), 'city-ground'));
    ground.receiveShadow = LIT; this.root.add(ground);
    const AC: Record<string, number> = { park: 0x18301c, grass: 0x1b3320, pitch: 0x1d3a22, plaza: 0x3b3a37, water: 0x0a2233 };
    const areas = new GeoBuf(), water = new GeoBuf();
    for (const a of this.world.map.areas) (a.t === 'water' ? water : areas).poly(a.p, 0, C(AC[a.t] ?? 0x222222));
    for (const w of this.world.map.waterways) water.ribbon(w.p, w.w / 2, 0, C(0x0a2233));
    layer(areas, 5); layer(water, 4, 0.6, 'water');
    const RC: Record<string, number> = { footway: 0x4a4a48, path: 0x3d3a33, cycleway: 0x3a3d3a, steps: 0x55534f, pedestrian: 0x4b4a46, track: 0x35322b, service: 0x26272a, rail: 0x2e2a26 };
    const paths = new GeoBuf(), roads = new GeoBuf(), marks = new GeoBuf();
    for (const r of this.world.map.roads) {
      const minor = r.c in RC && r.c !== 'service';
      if (minor) paths.ribbon(r.p, r.w / 2, 0, C(RC[r.c]));
      else {
        if (r.c !== 'service' && r.c !== 'motorway') paths.ribbon(r.p, r.w / 2 + 2.4, 0, C(0x444442)); // sidewalk apron either side of streets
        roads.ribbon(r.p, r.w / 2, 0, C(RC[r.c] ?? 0x1c1d21));
        if (r.c === 'primary' || r.c === 'secondary' || r.c === 'tertiary') marks.ribbon(r.p, 0.09, 0, C(0x7d6c22));
      }
    }
    layer(paths, 3); layer(roads, 2, 0, 'road'); layer(marks, 1);
    // edge of the playable area
    const ring = new THREE.Mesh(new THREE.RingGeometry(this.world.radius - 0.6, this.world.radius + 0.6, 128).rotateX(-Math.PI / 2), this.own(new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.35, polygonOffset: true, polygonOffsetFactor: -1 }), 'city-ring'));
    this.root.add(ring);
  }

  // ------------------------------------------------------------------ sky
  private makeDome() {
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { moon: { value: this.moonDir } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 vDir; uniform vec3 moon; void main(){ float h = clamp(vDir.y, -0.2, 1.0);
        vec3 c = mix(vec3(0.030,0.040,0.070), vec3(0.004,0.006,0.016), smoothstep(-0.05, 0.75, h));
        c += vec3(0.05,0.06,0.09) * pow(max(dot(normalize(vDir), moon), 0.0), 6.0);   // moon haze
        c += vec3(0.05,0.035,0.02) * (1.0 - smoothstep(0.0, 0.18, h));                  // faint city glow at the horizon
        gl_FragColor = vec4(c, 1.0); }`,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), m); mesh.renderOrder = -10; return mesh;
  }
  private makeStars() {
    const rng = mulberry32(2024); const n = 1400; const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const y = rng() * 0.98 + 0.02, a = rng() * Math.PI * 2, r = Math.sqrt(1 - y * y); pos.set([Math.cos(a) * r * 0.95, y * 0.95, Math.sin(a) * r * 0.95], i * 3);
      const b = 0.35 + rng() * rng() * 0.65; col.set([b, b, b * (0.85 + rng() * 0.3)], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, transparent: true }));
    p.renderOrder = -9; return p;
  }
  private makeMoon() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 20, 64, 64, 64); grad.addColorStop(0, 'rgba(235,240,255,1)'); grad.addColorStop(0.42, 'rgba(225,232,250,1)'); grad.addColorStop(0.46, 'rgba(160,180,230,0.35)'); grad.addColorStop(1, 'rgba(120,150,220,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128); g.fillStyle = 'rgba(150,160,185,0.5)';
    for (const [x, y, r] of [[52, 54, 7], [74, 70, 5], [66, 48, 3], [58, 76, 4], [78, 54, 3]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, fog: false, depthWrite: false }));
    m.position.copy(this.moonDir).multiplyScalar(0.9); m.lookAt(0, 0, 0); m.renderOrder = -8; return m;
  }

  // ------------------------------------------------------------------ chunk generation
  private buildChunk(c: Chunk) {
    const g = new GeoBuf(); const group = new THREE.Group(); c.ranges.clear();
    for (const id of c.b) { const start = g.count; this.addBuilding(g, this.world.buildings[id]); c.ranges.set(id, [start, g.count]); }
    if (g.count) {
      c.mesh = new THREE.Mesh(g.build(true), this.buildingMat); c.mesh.matrixAutoUpdate = false; c.mesh.castShadow = c.mesh.receiveShadow = LIT; group.add(c.mesh);
      for (const id of c.b) if (this.destroyed.has(id)) this.collapse(c, id);
    }
    if (c.cars.length) {
      const im = new THREE.InstancedMesh(this.carGeo, this.carMat, c.cars.length); const m = new THREE.Matrix4(); const col = new THREE.Color();
      c.cars.forEach((ci, i) => { const car = this.world.cars[ci]; m.makeRotationY(Math.atan2(-car.uz, car.ux)); m.setPosition(car.x, 0, car.z); im.setMatrixAt(i, m); im.setColorAt(i, col.setHex(CAR_COLORS[car.color ?? 0])); });
      im.matrixAutoUpdate = false; im.castShadow = LIT && casters.small; im.receiveShadow = LIT; group.add(im);
    }
    if (c.trees.length) {
      const tr = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, c.trees.length), cr = new THREE.InstancedMesh(this.crownGeo, this.crownMat, c.trees.length); const m = new THREE.Matrix4();
      c.trees.forEach((ti, i) => { const t = this.world.trees[ti]; m.makeScale(1, t.h * 0.55, 1); m.setPosition(t.x, 0, t.z); tr.setMatrixAt(i, m); const s = t.h * 0.3; m.makeScale(s, s * 1.25, s); m.setPosition(t.x, t.h * 0.68, t.z); cr.setMatrixAt(i, m); });
      tr.castShadow = cr.castShadow = LIT && casters.small; tr.receiveShadow = cr.receiveShadow = LIT; group.add(tr, cr);
    }
    c.group = group; this.root.add(group);
  }

  private addBuilding(g: GeoBuf, b: Building) {
    const pal = PAL[b.cat] ?? PAL.office; const base = C(pal[Math.floor(hash01(b.id) * pal.length)]); base.offsetHSL(0, 0, (hash01(b.id + 0.5) - 0.5) * 0.08);
    const roofC = C(ROOF[Math.floor(hash01(b.id + 9) * ROOF.length)]);
    const seed = Math.floor(hash01(b.id * 3.3) * 400); // integer so interpolation noise cannot change it
    const flip = b.sign > 0;
    const pitched = (b.cat === 'house' || b.cat === 'shed') && b.n <= 8 && b.h > 3.2;
    const capitol = b.name === 'Idaho State Capitol';
    const wallTop = capitol ? b.h * 0.36 : pitched ? b.h * 0.7 : b.h;
    const it = b.doorEdges ? this.world.getInterior(b) : null; const DH = CONFIG.interior.doorHeight;
    let u = 0;
    for (let e = 0; e < b.n; e++) {
      const ed = this.world.edge(b, e); const door = it?.doors.find((d) => d.edge === e);
      if (door) {
        const p = (t: number): [number, number] => [ed.ax + ed.tx * t, ed.az + ed.tz * t]; const a = p(door.t0), c2 = p(door.t1);
        g.wall(ed.ax, ed.az, a[0], a[1], 0, wallTop, ed.nx, ed.nz, flip, base, u, u + door.t0, seed);
        g.wall(c2[0], c2[1], ed.bx, ed.bz, 0, wallTop, ed.nx, ed.nz, flip, base, u + door.t1, u + ed.len, seed);
        g.wall(a[0], a[1], c2[0], c2[1], DH, wallTop, ed.nx, ed.nz, flip, base, u + door.t0, u + door.t1, seed);
        // door frame so entrances read in the dark
        const fr = C(0x8a6a3a); const o = 0.03;
        g.wall(a[0] + ed.nx * o, a[1] + ed.nz * o, a[0] + ed.tx * 0.1 + ed.nx * o, a[1] + ed.tz * 0.1 + ed.nz * o, 0, DH, ed.nx, ed.nz, flip, fr, 0, 0, -1);
        g.wall(c2[0] - ed.tx * 0.1 + ed.nx * o, c2[1] - ed.tz * 0.1 + ed.nz * o, c2[0] + ed.nx * o, c2[1] + ed.nz * o, 0, DH, ed.nx, ed.nz, flip, fr, 0, 0, -1);
        g.wall(a[0] + ed.nx * o, a[1] + ed.nz * o, c2[0] + ed.nx * o, c2[1] + ed.nz * o, DH, DH + 0.12, ed.nx, ed.nz, flip, fr, 0, 0, -1);
      } else g.wall(ed.ax, ed.az, ed.bx, ed.bz, 0, wallTop, ed.nx, ed.nz, flip, base, u, u + ed.len, b.cat === 'shed' ? -1 : seed);
      u += ed.len;
    }
    if (pitched) { // simple hipped roof
      for (let e = 0; e < b.n; e++) { const ed = this.world.edge(b, e); const ny = 0.75, k = 0.66;
        if (flip) g.tri(ed.bx, wallTop, ed.bz, ed.ax, wallTop, ed.az, b.cx, b.h, b.cz, ed.nx * k, ny, ed.nz * k, roofC); else g.tri(ed.ax, wallTop, ed.az, ed.bx, wallTop, ed.bz, b.cx, b.h, b.cz, ed.nx * k, ny, ed.nz * k, roofC); }
    } else {
      g.poly(b.pts, wallTop, roofC);
      if (capitol) this.addDome(g, b, wallTop);
      else if (b.h > 24 && b.area > 500) { // mechanical penthouse on towers
        const s = Math.sqrt(b.area) * 0.16; const ed = this.world.edge(b, 0); g.box(b.cx, b.cz, s, s * 0.7, ed.tx, ed.tz, b.h, b.h + 3.2, C(0x3a3d42), roofC);
        if (b.id === this.world.map.meta.tallest.i) g.box(b.cx, b.cz, 0.5, 0.5, ed.tx, ed.tz, b.h + 3.2, b.h + 16, C(0x8a8f96)); // spire on the tallest tower
      }
    }
  }

  /** The Idaho State Capitol is the one landmark that is not box-shaped; give it a drum and dome so it reads. */
  private addDome(g: GeoBuf, b: Building, y0: number) {
    const stone = C(0xb5ad9c), R = Math.min(12, Math.sqrt(b.area) * 0.12), top = b.h; const N = 16;
    const prof: [number, number][] = [[R, y0], [R, y0 + (top - y0) * 0.45]];
    for (let i = 1; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; prof.push([R * Math.cos(a) * 0.98 + 0.4, y0 + (top - y0) * (0.45 + 0.42 * Math.sin(a))]); }
    prof.push([0.3, top]);
    for (let i = 0; i < prof.length - 1; i++) for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2; const [r0, h0] = prof[i], [r1, h1] = prof[i + 1];
      const nx = Math.cos((a0 + a1) / 2), nz = Math.sin((a0 + a1) / 2); const ny = i < 1 ? 0 : 0.6;
      const p = (r: number, a: number): [number, number] => [b.cx + Math.cos(a) * r, b.cz + Math.sin(a) * r];
      const A = p(r0, a0), B = p(r0, a1), Cc = p(r1, a1), D = p(r1, a0);
      g.tri(A[0], h0, A[1], Cc[0], h1, Cc[1], B[0], h0, B[1], nx, ny, nz, stone); g.tri(A[0], h0, A[1], D[0], h1, D[1], Cc[0], h1, Cc[1], nx, ny, nz, stone);
    }
  }

  private collapse(c: Chunk, id: number) {
    const r = c.ranges.get(id); if (!r || !c.mesh) return;
    const pos = c.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = r[0]; i < r[1]; i++) pos.setXYZ(i, 0, -50, 0); // degenerate triangles: the intact building vanishes
    pos.needsUpdate = true;
  }

  /** Called when the server says a building is gone. Leaves a low rubble field behind (same seed on every client). */
  destroyBuilding(id: number, seed: number) {
    const c = this.chunkOf.get(id); if (c?.group) this.collapse(c, id);
    const iv = this.interiors.get(id); if (iv) { this.root.remove(iv.group); disposeGroup(iv.group); this.interiors.delete(id); }
    for (const o of this.decor.get(id) ?? []) o.visible = false;
    const b = this.world.buildings[id]; const rng = mulberry32(seed); const g = new GeoBuf();
    g.poly(b.pts, 0, C(0x2b2927));
    const n = Math.min(70, 8 + Math.floor(b.area / 14)); const size = Math.max(0.5, Math.min(4, Math.sqrt(b.area) * 0.07 + b.h * 0.03));
    for (let i = 0; i < n * 4 && g.count < n * 36; i++) {
      const x = b.minX + rng() * (b.maxX - b.minX), z = b.minZ + rng() * (b.maxZ - b.minZ); if (!this.world.pointInBuilding(b, x, z)) continue;
      const a = rng() * 6.28, s = size * (0.4 + rng()); const shade = 0.16 + rng() * 0.2;
      g.box(x, z, s, s * (0.4 + rng() * 0.8), Math.cos(a), Math.sin(a), 0, s * (0.25 + rng() * 0.9), new THREE.Color(shade, shade * 0.96, shade * 0.9));
    }
    const mesh = new THREE.Mesh(g.build(), this.flatMat); mesh.matrixAutoUpdate = false; mesh.castShadow = LIT && casters.small; mesh.receiveShadow = LIT; this.rubble.add(mesh);
  }

  // ------------------------------------------------------------------ interiors
  private buildInterior(b: Building): THREE.Group {
    const it = this.world.getInterior(b); const I = CONFIG.interior; const g = new GeoBuf(); const group = new THREE.Group();
    const floorC: Record<string, number> = { restaurant: 0x6b4a34, retail: 0x8a8578, office: 0x4c5560, garage: 0x55554f, industrial: 0x4a4a46, civic: 0x8f8573, hotel: 0x6e3b3b };
    g.poly(b.pts, 0.004, C(floorC[b.cat] ?? 0x666666)); g.poly(b.pts, I.ceiling, C(0xa8a49a), false);
    const wallC = C(0xb9b2a2);
    for (const w of it.partitions) { const dx = w.bx - w.ax, dz = w.bz - w.az, l = Math.hypot(dx, dz) || 1; g.box((w.ax + w.bx) / 2, (w.az + w.bz) / 2, l / 2, I.wall / 2, dx / l, dz / l, 0, I.ceiling, wallC); }
    const KC: Record<string, number> = { table: 0x8a5a2e, chair: 0x9a3b2e, counter: 0x3c5d6e, stove: 0x9a9a9e, shelf: 0x70583c, crate: 0x8a6d3d, pillar: 0x8d8d88, desk: 0x7a6a55, sofa: 0x3d6a4a };
    const prod = [0xc04a3a, 0x3a7ac0, 0xd0b040, 0x4aa060, 0x9050b0];
    for (const o of it.boxes) {
      const c = C(KC[o.kind] ?? 0x777777);
      if (o.kind === 'table' || o.kind === 'desk') { // slab + legs: tiny players really can walk underneath
        g.box(o.x, o.z, o.hu, o.hv, o.ux, o.uz, o.clear, o.h, c);
        for (const su of [-1, 1]) for (const sv of [-1, 1]) { const lx = o.x + o.ux * (o.hu - 0.06) * su - o.uz * (o.hv - 0.06) * sv, lz = o.z + o.uz * (o.hu - 0.06) * su + o.ux * (o.hv - 0.06) * sv; g.box(lx, lz, 0.035, 0.035, o.ux, o.uz, 0, o.clear, C(0x3a3a3a)); }
      } else if (o.kind === 'chair') {
        g.box(o.x, o.z, o.hu, o.hv, o.ux, o.uz, o.clear, o.h, c); g.box(o.x - o.uz * o.hv * 0.85, o.z + o.ux * o.hv * 0.85, o.hu, 0.03, o.ux, o.uz, o.h, o.h + 0.42, c);
        for (const su of [-1, 1]) for (const sv of [-1, 1]) g.box(o.x + o.ux * (o.hu - 0.03) * su - o.uz * (o.hv - 0.03) * sv, o.z + o.uz * (o.hu - 0.03) * su + o.ux * (o.hv - 0.03) * sv, 0.02, 0.02, o.ux, o.uz, 0, o.clear, C(0x2a2a2a));
      } else if (o.kind === 'shelf') {
        g.box(o.x, o.z, o.hu, o.hv, o.ux, o.uz, 0, 0.12, c);
        for (let k = 0; k < 4; k++) { g.box(o.x, o.z, o.hu, o.hv, o.ux, o.uz, 0.4 + k * 0.42, 0.44 + k * 0.42, c); g.box(o.x, o.z, o.hu * 0.92, o.hv * 0.8, o.ux, o.uz, 0.44 + k * 0.42 - 0.3, 0.44 + k * 0.42 - 0.04 + 0.3 * 0, C(prod[(k + (o.color ?? 0)) % 5])); }
      } else if (o.kind === 'pcar') {
        const cc = C(CAR_COLORS[(o.color ?? 0) % 8]); g.box(o.x, o.z, o.hu, o.hv, o.ux, o.uz, o.clear, 0.85, cc); g.box(o.x, o.z, o.hu * 0.9, o.hv * 0.5, o.ux, o.uz, 0.85, o.h, C(0x15181c));
        for (const su of [-1, 1]) for (const sv of [-1, 1]) g.box(o.x + o.ux * o.hu * 0.95 * su - o.uz * o.hv * 0.62 * sv, o.z + o.uz * o.hu * 0.95 * su + o.ux * o.hv * 0.62 * sv, 0.1, 0.32, o.ux, o.uz, 0, 0.64, C(0x0c0c0c));
      } else g.box(o.x, o.z, o.hu, o.hv, o.ux, o.uz, o.clear, o.h, c, o.kind === 'counter' ? C(0xd8d2c4) : undefined);
    }
    const mesh = new THREE.Mesh(g.build(), this.interiorMat); mesh.matrixAutoUpdate = false; mesh.receiveShadow = LIT; group.add(mesh);   // casts nothing: the shader takes no moon shadow indoors
    // a visible ceiling lamp so the light has a source
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.06, 0.3), this.lampMat); lamp.position.set(b.cx, I.ceiling - 0.05, b.cz); group.add(lamp);
    return group;
  }

  // ------------------------------------------------------------------ per-frame streaming
  private toBuild: { c: Chunk; d: number }[] = [];
  update(cam: THREE.Camera, far: number, viewRange: number, px: number, pz: number, playerH: number) {
    const cx = cam.position.x, cz = cam.position.z; let active = 0;
    const diag = CHUNK * 0.75; const todo = this.toBuild; todo.length = 0;
    for (const c of this.chunks.values()) {
      const d = Math.hypot(c.cx - cx, c.cz - cz) - diag;
      if (c.decor) c.decor.visible = d < viewRange;
      if (d < viewRange) { if (!c.group) todo.push({ c, d }); else { c.group.visible = true; active++; } }
      else if (c.group) {
        c.group.visible = false;
        if (d > viewRange * 2 + 400) { this.root.remove(c.group); disposeGroup(c.group); c.group = null; c.mesh = null; } // free GPU memory far behind us
      }
    }
    // missing chunks in view: the nearest first, at least BUILD_MIN a frame and more while this frame's BUILD_MS last
    // (after a growth spurt or a teleport about a hundred appear at once; two a frame took seconds to fill the skyline)
    if (todo.length) {
      todo.sort((a, b) => a.d - b.d); const t0 = performance.now();
      for (let i = 0; i < todo.length; i++) {
        if (i >= BUILD_MIN && performance.now() - t0 > BUILD_MS) break;
        const c = todo[i].c; this.buildChunk(c); if (c.group) { c.group.visible = true; active++; }
      }
      todo.length = 0;
    }
    this.activeChunks = active;
    // interiors: only the few nearest enterable buildings exist as meshes, and only while we are small enough to care
    const want = interiorsWanted(this.world, this.destroyed, (ix, iz) => this.chunks.get(ckey(ix, iz))?.b, px, pz, playerH, this.q.interiors);
    const keep = new Set(want.map((w) => w.b.id));
    for (const [id, iv] of this.interiors) if (!keep.has(id)) { this.root.remove(iv.group); disposeGroup(iv.group); this.interiors.delete(id); }
    for (const w of want) if (!this.interiors.has(w.b.id)) { const group = this.buildInterior(w.b); this.root.add(group); this.interiors.set(w.b.id, { id: w.b.id, group, d: w.d }); }
    this.interiorLights.forEach((l, i) => {
      const w = want[i]; if (!w) { l.intensity = 0; return; }
      l.position.set(w.b.cx, CONFIG.interior.ceiling - 0.4, w.b.cz); l.distance = Math.max(14, Math.sqrt(w.b.area) * 1.3); l.intensity = 18;
    });
    // sky follows the camera and always sits just inside the far plane
    this.sky.position.copy(cam.position); this.sky.scale.setScalar(far * 0.95);
  }

  dispose() {
    for (const list of this.decor.values()) for (const o of list) o.traverse((x) => { const m = (x as THREE.Mesh).material; for (const y of Array.isArray(m) ? m : m ? [m] : []) y.dispose(); }); // their geometries go with the root below
    this.decor.clear(); this.matHook = null;
    this.scene.remove(this.root, this.sky); disposeGroup(this.root); disposeGroup(this.sky); for (const l of this.interiorLights) this.scene.remove(l);
  }
}

/**
 * Which enterable buildings get an interior mesh: the `max` nearest within 55 m (distance to the centre minus a share
 * of the size), only while the player is under 12 m. The building the player stands in always comes first, however
 * large or long it is and however many others crowd round it: it used to be left out (an empty dark box with
 * invisible furniture that still collided). `chunk` lists the buildings of a map chunk (CHUNK metres square).
 */
export function interiorsWanted(world: World, destroyed: Set<number>, chunk: (ix: number, iz: number) => readonly number[] | undefined, px: number, pz: number, playerH: number, max: number): { b: Building; d: number }[] {
  const want: { b: Building; d: number }[] = []; if (playerH >= 12 || max <= 0) return want;
  const inside = world.buildingAt(px, pz, destroyed); const own = inside && inside.doorEdges ? inside : null;
  const R = 55;
  for (let ix = Math.floor((px - R) / CHUNK); ix <= Math.floor((px + R) / CHUNK); ix++) for (let iz = Math.floor((pz - R) / CHUNK); iz <= Math.floor((pz + R) / CHUNK); iz++) {
    const c = chunk(ix, iz); if (!c) continue;
    for (const id of c) { const b = world.buildings[id]; if (!b.doorEdges || destroyed.has(id) || b === own) continue; const d = Math.max(0, Math.hypot(b.cx - px, b.cz - pz) - Math.sqrt(b.area) * 0.6); if (d < R) want.push({ b, d }); }
  }
  want.sort((a, b) => a.d - b.d); if (own) want.unshift({ b: own, d: 0 }); want.length = Math.min(want.length, max);
  return want;
}
/** CityRenderer's chunk index of the buildings, for interiorsWanted outside the class (tests). */
export function buildingChunks(world: World): (ix: number, iz: number) => readonly number[] | undefined {
  const m = new Map<number, number[]>(); for (const b of world.buildings) { const k = ckey(Math.floor(b.cx / CHUNK), Math.floor(b.cz / CHUNK)); let l = m.get(k); if (!l) m.set(k, l = []); l.push(b.id); }
  return (ix, iz) => m.get(ckey(ix, iz));
}

function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry && !(m as unknown as THREE.InstancedMesh).isInstancedMesh) m.geometry.dispose(); if ((m as unknown as THREE.InstancedMesh).isInstancedMesh) (m as unknown as THREE.InstancedMesh).dispose(); });
}

/** One low-poly parked car (body + cabin + wheels) with vertex colours; instance colour tints the body only-ish. */
export function makeCarGeometry(): THREE.BufferGeometry {
  const g = new GeoBuf(); const W = new THREE.Color(1, 1, 1), D = new THREE.Color(0.08, 0.09, 0.1), T = new THREE.Color(0.03, 0.03, 0.03);
  g.box(0, 0, 2.25, 0.9, 1, 0, 0.22, 0.86, W); g.box(-0.15, 0, 1.15, 0.8, 1, 0, 0.86, 1.42, D);
  for (const su of [-1, 1]) for (const sv of [-1, 1]) g.box(1.4 * su, 0.82 * sv, 0.33, 0.12, 1, 0, 0, 0.66, T);
  return g.build();
}
