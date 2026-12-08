/**
 * Audit 08 (browser client): keys latched across RETURN TO LOBBY, a held Tab walking the focus to the gear button, the
 * mouse wheel over the settings card switching weapons. Input runs against a fake window / document / canvas.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Input } from '../src/game/Input';

afterEach(() => { vi.unstubAllGlobals(); });
type Ev = Record<string, unknown>;
function setup() {
  const ls = new Map<string, ((e: Ev) => void)[]>();
  const on = (who: string) => ({ addEventListener: (t: string, f: (e: Ev) => void) => { ls.set(`${who}:${t}`, [...(ls.get(`${who}:${t}`) ?? []), f]); } });
  const canvas = { ...on('canvas'), requestPointerLock() {} }; const doc = { ...on('document'), getElementById: () => ({}), pointerLockElement: null as unknown };
  vi.stubGlobal('window', { ...on('window'), innerWidth: 1280 }); vi.stubGlobal('document', doc);
  const input = new Input(canvas as unknown as HTMLCanvasElement); const log: string[] = [];
  input.onPress = (id) => log.push(`press:${id}`); input.onRelease = (id) => log.push(`release:${id}`); input.onAction = (a, v) => log.push(v === undefined ? a : `${a}:${v}`);
  /** Sends one event; returns whether its default was prevented. */
  const send = (name: string, e: Ev = {}) => { let prevented = false; for (const f of ls.get(name) ?? []) f({ preventDefault() { prevented = true; }, target: {}, ...e }); return prevented; };
  const key = (code: string, down = true, e: Ev = {}) => send(`window:key${down ? 'down' : 'up'}`, { code, ...e });
  return { input, log, send, key, canvas };
}

describe('Input: what is held never outlives the match', () => {
  it('W held when the host returns everyone to the lobby and released there does not drive the next match', () => {
    const { input, key } = setup(); input.enabled = true; input.driving = true; input.mode = 'drive';
    key('KeyW'); input.poll(); expect(input.throttle).toBe(1);
    input.enabled = false;           // Game.teardown: the lobby
    key('KeyW', false);              // released in the lobby
    input.enabled = true; input.poll(); // next match, nothing pressed
    expect([input.my, input.throttle]).toEqual([0, 0]);
  });
  it('a key released over a settings slider (an INPUT element) is released too', () => {
    const { input, key, log } = setup(); input.enabled = true;
    key('KeyW'); key('Tab'); key('KeyW', false, { target: { tagName: 'INPUT' } }); key('Tab', false, { target: { tagName: 'INPUT' } });
    input.poll(); expect(input.my).toBe(0); expect(log).toEqual(['press:scores', 'release:scores']);
  });
  it('a held Tab never reaches the browser: the auto-repeats are prevented as well', () => {
    const { input, key, log } = setup(); input.enabled = true;
    expect([key('Tab'), key('Tab'), key('Tab'), key('Tab', false)]).toEqual([true, true, true, true]);
    expect(log).toEqual(['press:scores', 'release:scores']); // still one press
    input.enabled = false; expect(key('Tab')).toBe(false);   // in the menus Tab walks the focus as usual
  });
  it('the wheel picks weapons over the game picture only, never over the settings card', () => {
    const { input, log, send, canvas } = setup(); input.enabled = true;
    send('window:wheel', { deltaY: 100, target: { tagName: 'DIV' } }); expect(log).toEqual([]);
    send('window:wheel', { deltaY: 100, target: canvas }); expect(log).toEqual(['weaponNext']);
  });
});
