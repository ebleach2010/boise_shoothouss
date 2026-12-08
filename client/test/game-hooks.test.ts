/**
 * Migration step C1: what Game relies on when it calls the systems. The registry (order, ownership, a system that
 * throws, the match lifecycle), the material and pass hooks, the acknowledgement of commands, and Input reading the
 * controls table. The real Game needs a browser; tools/e2e and the C1 live run cover it there.
 */
import { describe, it, expect, vi, afterEach, onTestFinished } from 'vitest';
import * as THREE from 'three';
import { CONFIG, type GameEvent, type InputCmd, type MatchInit, type PSnap, type Snapshot } from '@dr/shared';
import { CLIENT_SYSTEMS, GameSystems, type ClientHook, type ClientSystemId, type GameCtx, type GameSystem } from '../src/game/system';
import { MaterialHooks } from '../src/game/materials';
import { Passes } from '../src/game/passes';
import { Prediction } from '../src/game/predict';
import { Input } from '../src/game/Input';
import { CONTROLS, resolveKey, type ControlId, type ControlMode } from '../src/config/controls';

const g = {} as GameCtx; const init = { you: 0 } as MatchInit;
const snap = {} as Snapshot; const ev = { k: 'boom', x: 0, y: 0, z: 0, r: 1 } as GameEvent; const cmd = { seq: 1 } as InputCmd;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Every hook Game calls, with the dispatcher it uses for it and arguments of the right shape. */
const CALLS: Record<Exclude<ClientHook, 'usePrompt'>, (r: GameSystems) => unknown> = {
  start: (r) => r.run('start', g, init), snapshot: (r) => r.run('snapshot', g, snap), event: (r) => r.any('event', g, ev), message: (r) => r.run('message', g, { t: 'echo', n: 1 }),
  input: (r) => r.run('input', g, cmd), reconcile: (r) => r.first('reconcile', g, snap, []), predict: (r) => r.first('predict', g, cmd), update: (r) => r.run('update', g, 0.016),
  camera: (r) => r.first('camera', g, 0.016), lateUpdate: (r) => r.run('lateUpdate', g, 0.016),
  render: (r) => r.first('render', g, {} as THREE.WebGLRenderer, {} as THREE.Scene, {} as THREE.PerspectiveCamera), use: (r) => r.first('use', g),
  hud: (r) => r.run('hud', g, {}), debug: (r) => r.run('debug', g, {}), quality: (r) => r.run('quality', g, 'low'), dispose: (r) => r.run('dispose', g),
};
const HOOKS = Object.keys(CALLS) as (keyof typeof CALLS)[];
/** A system whose every hook writes `hook:id` into the log and returns what `answer` says. */
function recorder(id: ClientSystemId, log: string[], answer: (hook: string) => unknown = () => false): GameSystem {
  const s: Record<string, unknown> = { id };
  for (const h of [...HOOKS, 'usePrompt']) s[h] = () => { log.push(`${h}:${id}`); return h === 'usePrompt' ? null : answer(h); };
  return s as unknown as GameSystem;
}

describe('hook order and ownership', () => {
  it('every hook runs in CLIENT_SYSTEMS order, whatever order the systems were registered in', () => {
    const shuffled = [...CLIENT_SYSTEMS].reverse(); shuffled.push(shuffled.splice(3, 1)[0]); shuffled.unshift(shuffled.splice(8, 1)[0]);
    expect(shuffled).not.toEqual([...CLIENT_SYSTEMS]);
    const log: string[] = []; const r = new GameSystems(); for (const id of shuffled) r.add(recorder(id, log));
    expect(r.ids()).toEqual([...CLIENT_SYSTEMS]);
    for (const h of HOOKS) { log.length = 0; CALLS[h](r); expect(log).toEqual(CLIENT_SYSTEMS.map((id) => `${h}:${id}`)); }
    log.length = 0; expect(r.prompts(g)).toEqual([]); expect(log).toEqual(CLIENT_SYSTEMS.map((id) => `usePrompt:${id}`));
  });
  it('reconcile, predict, camera, use, render: the first system that answers true takes over and the later ones are not asked', () => {
    for (const h of ['reconcile', 'predict', 'camera', 'use', 'render'] as const) {
      const log: string[] = []; let owner: ClientSystemId | '' = 'heli';
      const r = new GameSystems(); for (const id of ['replay', 'heli', 'movement', 'seats'] as const) r.add(recorder(id, log, () => id === owner));
      expect(CALLS[h](r)).toBe(true); expect(log).toEqual([`${h}:movement`, `${h}:heli`]); // seats and replay come later and never hear of it
      log.length = 0; owner = ''; expect(CALLS[h](r)).toBe(false); expect(log).toEqual(['movement', 'heli', 'seats', 'replay'].map((id) => `${h}:${id}`)); // nobody: Game's v1 code runs
    }
  });
  it('event: every system hears it even when an early one says it shows the event itself', () => {
    const log: string[] = []; const r = new GameSystems();
    for (const id of ['replay', 'lighting', 'economy'] as const) r.add(recorder(id, log, () => id === 'lighting'));
    expect(r.any('event', g, ev)).toBe(true); expect(log).toEqual(['event:lighting', 'event:economy', 'event:replay']);
    expect(new GameSystems().add(recorder('bag', log)).any('event', g, ev)).toBe(false);
  });
});

describe('a system that throws', () => {
  const boom = (id: ClientSystemId, log: string[], bad: string): GameSystem => recorder(id, log, (h) => { if (h === bad) throw new Error(`${id} broke in ${h}`); return false; });
  it('is logged once, switched off for the rest of the match, and the others carry on in the same call', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {}); const log: string[] = []; const off: ClientSystemId[] = [];
    const r = new GameSystems().add(recorder('scenes', log)).add(boom('items', log, 'update')).add(recorder('lighting', log)); r.onOff = (id) => off.push(id);
    r.begin(g, init); log.length = 0;
    expect(() => r.run('update', g, 0.016)).not.toThrow();
    expect(log).toEqual(['update:lighting', 'update:items', 'update:scenes']); // the frame went on past the broken one
    expect(err).toHaveBeenCalledTimes(1); expect(String(err.mock.calls[0][0])).toContain('[system items] update threw; switched off until the next match');
    expect(r.isOff('items')).toBe(true); expect(r.disabled()).toEqual(['items']); expect(off).toEqual(['items']);
    log.length = 0; for (let i = 0; i < 3; i++) { r.run('update', g, 0.016); r.run('lateUpdate', g, 0.016); r.any('event', g, ev); r.first('camera', g, 0.016); }
    expect(log.some((l) => l.endsWith(':items'))).toBe(false); expect(log.filter((l) => l === 'update:lighting').length).toBe(3);
    expect(err).toHaveBeenCalledTimes(1); expect(off).toEqual(['items']); // said once, not every frame
  });
  it('still gets its dispose at the end of the match and a new chance in the next one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); const log: string[] = []; let broken = true;
    const items = recorder('items', log, (h) => { if (h === 'snapshot' && broken) throw new Error('bad snapshot'); return false; });
    const r = new GameSystems().add(items).add(recorder('lighting', log)); r.begin(g, init); r.run('snapshot', g, snap); expect(r.isOff('items')).toBe(true);
    log.length = 0; r.end(g); expect(log).toEqual(['dispose:lighting', 'dispose:items']);
    broken = false; log.length = 0; r.begin(g, init); expect(r.disabled()).toEqual([]); r.run('snapshot', g, snap);
    expect(log).toEqual(['start:lighting', 'start:items', 'snapshot:lighting', 'snapshot:items']);
  });
  it('in an ownership hook counts as "not handled", so Game falls back to its own code', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); const log: string[] = [];
    const r = new GameSystems().add(boom('movement', log, 'predict')).add(recorder('heli', log, (h) => h === 'camera'));
    expect(r.first('predict', g, cmd)).toBe(false); expect(r.first('camera', g, 0.016)).toBe(true); expect(r.isOff('movement')).toBe(true);
  });
  it('in start or dispose does not stop the others from starting or disposing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {}); const log: string[] = [];
    const r = new GameSystems().add(boom('lighting', log, 'start')).add(boom('items', log, 'dispose')).add(recorder('scenes', log));
    r.begin(g, init); expect(log).toEqual(['start:lighting', 'start:items', 'start:scenes']); expect(r.disabled()).toEqual(['lighting']);
    log.length = 0; r.end(g); expect(log).toEqual(['dispose:lighting', 'dispose:items', 'dispose:scenes']); expect(err).toHaveBeenCalledTimes(2);
  });
});

describe('match lifecycle', () => {
  it('dispose runs on stop and on restart, once per start, and never without one', () => {
    const log: string[] = []; const r = new GameSystems().add(recorder('scenes', log)).add(recorder('lighting', log));
    r.end(g); expect(log).toEqual([]);                                                                    // a stop before any match
    r.begin(g, init); expect(log).toEqual(['start:lighting', 'start:scenes']);
    log.length = 0; r.begin(g, init); expect(log).toEqual(['dispose:lighting', 'dispose:scenes', 'start:lighting', 'start:scenes']); // restart: the old match is disposed first
    log.length = 0; r.end(g); expect(log).toEqual(['dispose:lighting', 'dispose:scenes']);            // stop
    log.length = 0; r.end(g); expect(log).toEqual([]);                                                    // a second stop has nothing left to release
  });
});

describe('GameCtx.onMaterial', () => {
  const mat = () => new THREE.MeshLambertMaterial();
  it('tells a system once about every material: those alive when it registers and those that come later', () => {
    const systems = new GameSystems(); const hooks = new MaterialHooks(systems); const seen: [THREE.Material, string][] = [];
    const a = mat(), b = mat(), c = mat(); hooks.add(a, 'city'); hooks.add(b, 'vehicle');
    hooks.set('lighting', (m, kind) => seen.push([m, kind])); expect(seen).toEqual([[a, 'city'], [b, 'vehicle']]);
    hooks.add(a, 'city'); hooks.add(c, 'character'); hooks.add(c, 'character'); expect(seen).toEqual([[a, 'city'], [b, 'vehicle'], [c, 'character']]);
  });
  it('finds the materials of a model, forgets disposed ones, and calls the systems in CLIENT_SYSTEMS order', () => {
    const systems = new GameSystems(); const hooks = new MaterialHooks(systems); const log: string[] = [];
    const body = mat(), glass = mat(), gone = mat(); body.name = 'body'; glass.name = 'glass'; gone.name = 'gone';
    const root = new THREE.Group(); const inner = new THREE.Group(); root.add(inner, new THREE.Mesh(new THREE.BufferGeometry(), body)); inner.add(new THREE.Mesh(new THREE.BufferGeometry(), [glass, body]));
    hooks.add(gone, 'prop'); gone.dispose();
    hooks.set('effects', (m) => log.push(`effects:${m.name}`)); hooks.set('lighting', (m) => log.push(`lighting:${m.name}`)); expect(log).toEqual([]);
    hooks.scan(root, 'vehicle'); expect(log).toEqual(['lighting:glass', 'effects:glass', 'lighting:body', 'effects:body']);
  });
  it('a function that throws switches its system off and the other systems still hear of the material', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {}); const systems = new GameSystems(); const hooks = new MaterialHooks(systems); const log: string[] = [];
    hooks.set('lighting', () => { throw new Error('bad patch'); }); hooks.set('effects', (m) => log.push(m.name));
    const a = mat(); a.name = 'a'; const b = mat(); b.name = 'b'; hooks.add(a, 'city'); hooks.add(b, 'city');
    expect(log).toEqual(['a', 'b']); expect(systems.isOff('lighting')).toBe(true); expect(err).toHaveBeenCalledTimes(1);
  });
  it('removing a function stops the calls; a new match starts from nothing', () => {
    const hooks = new MaterialHooks(new GameSystems()); const log: string[] = []; const a = mat(); a.name = 'a';
    hooks.set('lighting', (m) => log.push(m.name)); hooks.set('lighting', null); hooks.add(a, 'city'); expect(log).toEqual([]);
    hooks.set('lighting', (m) => log.push(m.name)); expect(log).toEqual(['a']);
    hooks.clear(); hooks.add(a, 'city'); expect(log).toEqual(['a']);                       // the function went with the match
    hooks.set('lighting', (m) => log.push(m.name)); expect(log).toEqual(['a', 'a']);     // the next match's function sees the shared material again
  });
});

describe('GameCtx.setPass', () => {
  const fake = () => {
    const calls: string[] = []; const info = { autoReset: true };
    const r = { info, render: (o: THREE.Object3D) => calls.push(o instanceof THREE.Scene ? 'scene' : `pass:${((o as THREE.Mesh).material as THREE.ShaderMaterial).name}:${info.autoReset}`),
      getDrawingBufferSize: (v: THREE.Vector2) => v.set(640, 360), copyFramebufferToTexture: () => calls.push('copy') };
    return { calls, info, renderer: r as unknown as THREE.WebGLRenderer };
  };
  const pass = (name: string) => { const m = new THREE.ShaderMaterial(); m.name = name; return m; };
  it('with no pass the frame is one plain render of the scene, nothing else', () => {
    const { calls, renderer } = fake(); const p = new Passes(); const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera();
    p.render(renderer, scene, cam); expect(calls).toEqual(['scene']); expect(p.count).toBe(0);
  });
  it('passes draw after the scene in CLIENT_SYSTEMS order, each over a copy of the frame so far', () => {
    const { calls, info, renderer } = fake(); const p = new Passes(); const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera();
    const drunk = pass('drunk'), exposure = pass('exposure'); p.set('effects', drunk); p.set('lighting', exposure);
    p.render(renderer, scene, cam);
    expect(calls).toEqual(['scene', 'copy', 'pass:exposure:false', 'copy', 'pass:drunk:false']); // autoReset off: the scene's draw counts survive the passes
    expect(info.autoReset).toBe(true);
    const frame = drunk.uniforms.tDiffuse.value as THREE.FramebufferTexture; expect(frame).toBe(exposure.uniforms.tDiffuse.value); expect([frame.image.width, frame.image.height]).toEqual([640, 360]);
    expect([drunk.depthTest, drunk.depthWrite]).toEqual([false, false]);
    calls.length = 0; p.set('lighting', null); p.render(renderer, scene, cam); expect(calls).toEqual(['scene', 'copy', 'pass:drunk:false']);
    calls.length = 0; p.clear(); p.render(renderer, scene, cam); expect(calls).toEqual(['scene']);
  });
});

describe('acknowledged commands', () => {
  const ps = (sq: number, vh = -1) => ({ sq, vh, h: 0.5 }) as PSnap;
  const pending = (p: Prediction, ...seqs: number[]) => { p.pending = seqs.map((seq) => ({ seq }) as InputCmd); };
  it('drops what the server processed and nothing more: MeSnap.ow (the debt of the server) never deletes a command the server has not seen', () => {
    const p = new Prediction(); pending(p, 3, 4, 5, 6, 7);
    expect(p.ack(ps(4), 0)).toBe(false); expect(p.pending.map((c) => c.seq)).toEqual([5, 6, 7]); expect(p.me.h).toBe(0.5);
    expect(p.ack(ps(4), 2)).toBe(false); expect(p.pending.map((c) => c.seq)).toEqual([5, 6, 7]);
    expect(p.ack(ps(6), 5)).toBe(false); expect(p.pending.map((c) => c.seq)).toEqual([7]);
  });
  it('entering or leaving a vehicle voids everything predicted so far', () => {
    const p = new Prediction(); pending(p, 8, 9); expect(p.ack(ps(7, 0), 0)).toBe(true); expect(p.pending).toEqual([]); expect(p.myVeh).toBe(0);
    pending(p, 10); expect(p.ack(ps(9, 0), 0)).toBe(false); expect(p.pending.map((c) => c.seq)).toEqual([10]);
  });
});

describe('controls table: today\'s keys mean today\'s actions', () => {
  const V1: Record<'foot' | 'drive', Record<string, ControlId[]>> = {
    foot: { KeyR: ['reload'], KeyF: ['flash'], KeyL: [], KeyX: [], KeyE: ['use'], KeyQ: ['cover'], KeyG: ['rampage'], KeyH: ['heal'], ShiftLeft: ['sneak'], ShiftRight: ['sneak'], KeyC: ['sneak'], Space: [], Tab: ['scores'] },
    drive: { KeyR: ['reload'], KeyF: ['lights'], KeyL: ['lights'], KeyX: ['engine'], KeyE: ['use'], KeyQ: [], KeyG: [], KeyH: ['heal'], ShiftLeft: ['sneak'], ShiftRight: ['sneak'], KeyC: ['sneak'], Space: ['brake'], Tab: ['scores'] },
  };
  it('resolveKey with every v2 switch off', () => {
    for (const mode of ['foot', 'drive'] as const) for (const [key, ids] of Object.entries(V1[mode])) expect([mode, key, resolveKey(key, mode, {})]).toEqual([mode, key, ids]);
    for (const key of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'Digit1', 'Digit7', 'Enter']) for (const mode of ['foot', 'drive', 'fly', 'ride'] as ControlMode[]) expect(resolveKey(key, mode, {})).toEqual([]); // reserved or unbound
    expect(CONTROLS.fire.mouse).toBe(0); expect(CONTROLS.cover.mouse).toBe(2);
  });
  it('a flagged v2 row is dead until its switch is on, and then owns its keys', () => {
    expect(resolveKey('Space', 'foot', {})).toEqual([]); expect(resolveKey('ShiftLeft', 'foot', {})).toEqual(['sneak']);
    expect(resolveKey('Space', 'foot', { move2: true })).toEqual(['roll']); expect(resolveKey('ShiftLeft', 'foot', { move2: true })).toEqual(['sprint']); expect(resolveKey('KeyC', 'foot', { move2: true })).toEqual(['sneak']);
    expect(resolveKey('Space', 'drive', { move2: true })).toEqual(['brake']);
  });
  it('a row is live only in its context: seats and the helicopter rows never fire on foot', () => {
    expect(resolveKey('KeyZ', 'foot', {})).toEqual([]); expect(resolveKey('KeyZ', 'ride', {})).toEqual(['seatNext']); expect(resolveKey('KeyT', 'fly', {})).toEqual(['hover']); expect(resolveKey('KeyT', 'foot', {})).toEqual(['altFire']);
    expect(resolveKey('KeyX', 'ride', {})).toEqual(['engine']); expect(resolveKey('Space', 'fly', {})).toEqual([]); expect(resolveKey('Space', 'ride', {})).toEqual([]);
  });
});

describe('Input reads the controls table', () => {
  type Ev = Record<string, unknown>;
  function setup() {
    const ls = new Map<string, ((e: Ev) => void)[]>();
    const on = (who: string) => ({ addEventListener: (t: string, f: (e: Ev) => void) => { ls.set(`${who}:${t}`, [...(ls.get(`${who}:${t}`) ?? []), f]); } });
    const canvas = { ...on('canvas'), requestPointerLock() {} }; const doc = { ...on('document'), getElementById: () => ({}), pointerLockElement: null as unknown };
    vi.stubGlobal('window', { ...on('window'), innerWidth: 1280 }); vi.stubGlobal('document', doc);
    const input = new Input(canvas as unknown as HTMLCanvasElement); const log: string[] = [];
    input.onPress = (id) => log.push(`press:${id}`); input.onRelease = (id) => log.push(`release:${id}`); input.onAction = (a, v) => log.push(v === undefined ? a : `${a}:${v}`);
    const send = (name: string, e: Ev = {}) => { for (const f of ls.get(name) ?? []) f({ preventDefault() {}, target: {}, ...e }); };
    const key = (code: string, down = true) => send(`window:key${down ? 'down' : 'up'}`, { code }); const tap = (code: string) => { key(code); key(code, false); };
    const lock = () => { doc.pointerLockElement = canvas; send('document:pointerlockchange'); };
    return { input, log, send, key, tap, lock, canvas };
  }
  it('on foot and in the taxi, every v1 key announces exactly its v1 action', () => {
    const { input, log, key, tap } = setup(); input.enabled = true;
    const V1 = { foot: { KeyR: 'reload', KeyF: 'flash', KeyL: '', KeyX: '', KeyE: 'use', KeyQ: 'cover', KeyG: 'rampage', KeyH: 'heal' }, drive: { KeyR: 'reload', KeyF: 'lights', KeyL: 'lights', KeyX: 'engine', KeyE: 'use', KeyQ: '', KeyG: '', KeyH: 'heal' } };
    for (const mode of ['foot', 'drive'] as const) for (const [code, id] of Object.entries(V1[mode])) {
      input.mode = mode; input.driving = mode === 'drive'; log.length = 0; tap(code); expect([mode, code, log]).toEqual([mode, code, id ? [`press:${id}`, `release:${id}`] : []]);
    }
    input.mode = 'foot'; log.length = 0; key('Tab'); key('Tab'); expect(log).toEqual(['press:scores']); key('Tab', false); expect(log).toEqual(['press:scores', 'release:scores']); // a held key repeats; one press
    log.length = 0; tap('Digit3'); tap('Digit7'); expect(log).toEqual(['weapon:2', 'weapon:6']);
    log.length = 0; input.enabled = false; tap('KeyR'); expect(log).toEqual([]);                                                              // menus do not play the game
  });
  it('held keys become the fields the game reads: move, sneak, throttle, steer, handbrake', () => {
    const was = CONFIG.features.move2; CONFIG.features.move2 = false; onTestFinished(() => { CONFIG.features.move2 = was; }); // the v1 keys (with move2 on Shift is sprint: next test)
    const { input, key } = setup(); input.enabled = true;
    key('KeyW'); key('KeyD'); key('ShiftLeft'); key('Space'); input.poll();
    expect([input.mx, input.my, input.sneak, input.throttle, input.steer, input.brake]).toEqual([1, 1, true, 0, 0, false]); // Space is nothing on foot
    input.driving = true; input.mode = 'drive'; input.poll();
    expect([input.sneak, input.steer, input.brake]).toEqual([true, 1, true]); expect(input.throttle).toBeCloseTo(0.12);       // Shift crawls the taxi
    key('ShiftLeft', false); key('KeyW', false); key('KeyS'); input.poll(); expect([input.sneak, input.throttle]).toEqual([false, -1]);
    expect(input.held('brake')).toBe(true); input.mode = 'foot'; expect(input.held('brake')).toBe(false); expect(input.held('sneak')).toBe(false);
  });
  it('with move2 on, Shift is sprint and no longer sneak on foot; C still sneaks; Space is roll', () => {
    const was = CONFIG.features.move2; CONFIG.features.move2 = true; onTestFinished(() => { CONFIG.features.move2 = was; });
    const { input, key } = setup(); input.enabled = true;
    key('KeyW'); key('ShiftLeft'); input.poll();
    expect([input.my, input.sneak, input.held('sprint')]).toEqual([1, false, true]);
    key('ShiftLeft', false); key('KeyC'); key('Space'); input.poll();
    expect([input.sneak, input.held('sprint'), input.held('roll')]).toEqual([true, false, true]);
  });
  it('pressed() is true for exactly the frame after the press; held() while the key is down', () => {
    const { input, key } = setup(); input.enabled = true;
    key('KeyE'); expect(input.pressed('use')).toBe(false); expect(input.held('use')).toBe(true);
    input.poll(); expect(input.pressed('use')).toBe(true); expect(input.pressed('reload')).toBe(false);
    input.poll(); expect(input.pressed('use')).toBe(false); expect(input.held('use')).toBe(true);
    key('KeyE', false); expect(input.held('use')).toBe(false);
  });
  it('mouse: left fires, right takes cover on foot only, double click takes cover, the wheel picks weapons or limits the throttle', () => {
    const { input, log, send, lock, canvas } = setup(); input.enabled = true;
    send('canvas:mousedown', { button: 0 }); expect(input.fire).toBe(false);                                               // first click only grabs the pointer
    lock(); log.length = 0; send('canvas:mousedown', { button: 0 }); expect([input.fire, input.firePressed, input.held('fire')]).toEqual([true, true, true]); expect(log).toEqual(['press:fire']);
    send('window:mouseup', { button: 0 }); expect([input.fire, input.held('fire')]).toEqual([false, false]); expect(input.consumeFirePressed()).toBe(true); expect(input.consumeFirePressed()).toBe(false);
    log.length = 0; send('canvas:mousedown', { button: 2 }); send('canvas:dblclick'); expect(log).toEqual(['press:cover', 'press:cover']);
    log.length = 0; send('window:wheel', { deltaY: 100, target: canvas }); send('window:wheel', { deltaY: -100, target: canvas }); expect(log).toEqual(['weaponNext', 'weaponPrev']);
    input.mode = 'drive'; input.driving = true; log.length = 0; send('canvas:mousedown', { button: 2 }); send('canvas:dblclick'); send('window:wheel', { deltaY: 100, target: canvas });
    expect(log).toEqual([]); expect(input.throttleLimit).toBeCloseTo(0.8);
  });
  it('a window that loses focus releases what was held', () => {
    const { input, log, send, key } = setup(); input.enabled = true;
    key('Tab'); key('KeyW'); log.length = 0; send('window:blur'); expect(log).toEqual(['release:scores']); input.poll(); expect(input.my).toBe(0);
    key('Tab', false); expect(log).toEqual(['release:scores']);
  });
});
