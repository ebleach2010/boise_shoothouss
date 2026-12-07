/**
 * Desktop (WASD + mouse with pointer lock) and mobile (virtual stick, look pad, big buttons, analog throttle).
 * What a key, a mouse button or an on-screen button means comes from the one table in config/controls.ts; only the
 * things that table reserves are wired here by hand (movement keys, digits and wheel, mouse motion, the touch stick,
 * look pad, GAS slider, BRAKE / REV pedal and SWAP).
 * The game reads plain fields from this object every frame. A press of a live row is announced at once through
 * `onPress` and can be asked for with pressed() during the next frame; held() answers for any row. The reserved
 * discrete things (pointer lock, weapon select) arrive through `onAction`.
 */
import { CONFIG } from '@dr/shared';
import { settings, IS_TOUCH } from '../config/settings';
import { CONTROLS, controlKeys, controlOn, ctxLive, resolveKey, type ControlDef, type ControlId, type ControlMode } from '../config/controls';
import { audio } from '../audio/Audio';

export interface TouchContext { driving: boolean; use: string; cover: boolean; inCover: boolean; rampage: boolean; rampageOn: boolean; heal: boolean; flash: boolean; engine: boolean; lights: boolean }
const IDS = Object.keys(CONTROLS) as ControlId[];
const row = (id: ControlId): ControlDef => CONTROLS[id];
/** Keys whose browser default (focus walk, page scroll) is suppressed while a match runs. */
const GAME_KEYS: ReadonlySet<string> = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown']);

export class Input {
  mx = 0; my = 0; lookX = 0; lookY = 0; fire = false; firePressed = false; sneak = false;
  throttle = 0; steer = 0; brake = false; throttleLimit = 1;
  enabled = false; driving = false; locked = false;
  /** Set by the game every frame: it decides which rows of the table are live. */
  mode: ControlMode = 'foot';
  lastLookAt = 0;
  onAction: (a: string, v?: number) => void = () => {};
  onPress: (id: ControlId) => void = () => {};
  onRelease: (id: ControlId) => void = () => {};
  private keys = new Set<string>(); private buttons = new Set<number>(); private touchDown = new Set<ControlId>();
  private downBy = new Map<string, ControlId[]>();          // what each held key pressed, so the release matches even if the mode changed meanwhile
  private queued = new Set<ControlId>(); private now = new Set<ControlId>(); // presses since the last poll / during the frame being built
  private keysOf = Object.fromEntries(IDS.map((id) => [id, controlKeys(id, CONFIG.features)])) as Record<ControlId, string[]>;
  private touchRoot: HTMLElement; private stick!: HTMLElement; private knob!: HTMLElement; private thr!: HTMLElement; private thrKnob!: HTMLElement;
  private btn: Record<string, HTMLElement> = {};
  private stickId = -1; private stickOx = 0; private stickOy = 0; private lookId = -1; private lookPx = 0; private lookPy = 0; private lastTap = 0; private thrId = -1;
  private touchThrottle = 0; private touchBrake = false; private tmx = 0; private tmy = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.touchRoot = document.getElementById('touch')!;
    window.addEventListener('keydown', (e) => this.key(e, true)); window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => { // the key-up will never arrive: everything held counts as released
      for (const ids of this.downBy.values()) for (const id of ids) this.onRelease(id);
      this.keys.clear(); this.downBy.clear(); this.buttons.clear(); this.fire = false;
    });
    canvas.addEventListener('mousedown', (e) => {
      audio.unlock(); if (!this.enabled || IS_TOUCH) return; if (!this.locked) { void canvas.requestPointerLock?.(); return; }
      this.buttons.add(e.button); for (const id of IDS) if (row(id).mouse === e.button) this.press(id);
    });
    window.addEventListener('mouseup', (e) => { this.buttons.delete(e.button); if (e.button === row('fire').mouse) this.fire = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dblclick', () => { if (this.enabled && this.locked) this.press('cover'); });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === canvas; if (!this.locked) { this.fire = false; this.buttons.clear(); } this.onAction('lock'); });
    window.addEventListener('mousemove', (e) => { if (!this.locked || !this.enabled) return; this.look(e.movementX * 0.0022, e.movementY * 0.0022); });
    window.addEventListener('wheel', (e) => {
      if (!this.enabled || e.target !== canvas) return; // a wheel over the settings card scrolls the card, never the weapons
      if (this.driving) this.throttleLimit = Math.max(0.04, Math.min(1, this.throttleLimit * (e.deltaY < 0 ? 1.25 : 0.8)));
      else this.onAction(e.deltaY > 0 ? 'weaponNext' : 'weaponPrev');
    }, { passive: true });
    if (IS_TOUCH) this.buildTouch();
  }
  private look(dx: number, dy: number) { this.lookX += dx * settings.sensitivity; this.lookY += dy * settings.sensitivity * (settings.invertY ? -1 : 1); this.lastLookAt = performance.now(); }

  private key(e: KeyboardEvent, down: boolean) {
    const k = e.code;
    // a release always counts, wherever it happens (a settings slider, the lobby): a key let go there must not stay held into the next match
    if (!down) { this.keys.delete(k); const ids = this.downBy.get(k); this.downBy.delete(k); if (ids) for (const id of ids) this.onRelease(id); if (this.enabled && GAME_KEYS.has(k)) e.preventDefault(); return; }
    if (!this.enabled || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (GAME_KEYS.has(k)) e.preventDefault(); // auto-repeats too: a held Tab must not walk the focus to the gear button
    if (this.keys.has(k)) return;
    this.keys.add(k);
    audio.unlock();
    const digit = /^Digit([1-7])$/.exec(k); if (digit) return this.onAction('weapon', Number(digit[1]) - 1);
    const ids = resolveKey(k, this.mode, CONFIG.features); if (!ids.length) return;
    this.downBy.set(k, ids); for (const id of ids) this.press(id);
  }
  /** Whether the row is switched on and its context is live right now. */
  private live(id: ControlId) { return controlOn(id, CONFIG.features) && ctxLive(row(id).ctx, this.mode); }
  private press(id: ControlId) {
    if (!this.live(id)) return;
    this.queued.add(id); if (id === 'fire') { this.fire = true; this.firePressed = true; }
    this.onPress(id);
  }
  private keyDown(id: ControlId) { const ks = this.keysOf[id]; for (let i = 0; i < ks.length; i++) if (this.keys.has(ks[i])) return true; return false; }
  /** True during the one frame after the action's key or button went down. */
  pressed(id: ControlId) { return this.now.has(id); }
  /** True while the action's key or button is down and its context is live. */
  held(id: ControlId) {
    if (!this.live(id)) return false;
    const mouse = row(id).mouse; // `fire` is the plain field: the touch FIRE button and the test tools hold it down too
    return this.keyDown(id) || this.touchDown.has(id) || (id === 'fire' ? this.fire : mouse !== undefined && this.buttons.has(mouse));
  }

  /** Combine keyboard + touch into the fields the game reads. Call once per frame. */
  poll() {
    const done = this.now; this.now = this.queued; this.queued = done; done.clear();
    const k = this.keys; const kx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0), ky = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    this.mx = kx || this.tmx; this.my = ky || this.tmy; this.sneak = this.keyDown('sneak');
    if (this.driving) {
      this.steer = kx || this.tmx;
      const crawl = this.sneak ? 0.12 : 1;
      this.throttle = ky > 0 ? this.throttleLimit * crawl : ky < 0 ? -1 : this.touchBrake ? -1 : this.touchThrottle;
      this.brake = this.keyDown('brake');
    } else { this.throttle = 0; this.steer = 0; this.brake = false; }
  }
  consumeLook() { const r = [this.lookX, this.lookY]; this.lookX = 0; this.lookY = 0; return r; }
  consumeFirePressed() { const p = this.firePressed; this.firePressed = false; return p; }

  // ------------------------------------------------------------------ touch
  private buildTouch() {
    const r = this.touchRoot; r.classList.add('touch-on');
    // one button per row that has a label, styled by its id (.t-fire, .t-use ...), plus the two the table reserves; a v2 row's button stays hidden until its system offers it
    r.innerHTML = `<div class="t-stick"><div class="t-knob"></div></div>
      <div class="t-thr"><div class="t-thr-fill"></div><div class="t-thr-knob">GAS</div></div>
      ${IDS.filter((id) => row(id).touch).map((id) => `<button class="tb t-${id}" data-id="${id}"${row(id).build ? ' style="display:none"' : ''}>${row(id).touch}</button>`).join('')}
      <button class="tb t-swap" data-act="weaponNext">SWAP</button><button class="tb t-brake" data-hold="brake">BRAKE<br>REV</button>`;
    this.stick = r.querySelector('.t-stick')!; this.knob = r.querySelector('.t-knob')!; this.thr = r.querySelector('.t-thr')!; this.thrKnob = r.querySelector('.t-thr-knob')!;
    r.querySelectorAll<HTMLElement>('.tb').forEach((b) => {
      const cls = [...b.classList].find((c) => c.startsWith('t-'))!.slice(2); this.btn[cls] = b; const id = b.dataset.id as ControlId | undefined;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation(); audio.unlock(); b.setPointerCapture(e.pointerId); b.classList.add('down');
        if (id) { this.touchDown.add(id); this.press(id); }
        if (b.dataset.act) this.onAction(b.dataset.act);
        if (id === 'fire') { this.lookId = e.pointerId; this.lookPx = e.clientX; this.lookPy = e.clientY; } // the thumb that fires also aims
        if (b.dataset.hold === 'brake') this.touchBrake = true;
      });
      b.addEventListener('pointermove', (e) => { if (id === 'fire' && e.pointerId === this.lookId) { this.look((e.clientX - this.lookPx) * 0.005, (e.clientY - this.lookPy) * 0.005); this.lookPx = e.clientX; this.lookPy = e.clientY; } });
      const up = (e: PointerEvent) => {
        b.classList.remove('down'); if (id && this.touchDown.delete(id)) this.onRelease(id);
        if (id === 'fire') { this.fire = false; if (this.lookId === e.pointerId) this.lookId = -1; } if (b.dataset.hold === 'brake') this.touchBrake = false;
      };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    });
    const setThr = (e: PointerEvent) => { const rc = this.thr.getBoundingClientRect(); this.touchThrottle = Math.max(0, Math.min(1, 1 - (e.clientY - rc.top) / rc.height)); this.paintThr(); };
    this.thr.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.thr.setPointerCapture(e.pointerId); this.thrId = e.pointerId; setThr(e); });
    this.thr.addEventListener('pointermove', (e) => { if (e.pointerId === this.thrId) setThr(e); });
    const thrUp = (e: PointerEvent) => { if (e.pointerId === this.thrId) { this.thrId = -1; this.touchThrottle = 0; this.paintThr(); } };
    this.thr.addEventListener('pointerup', thrUp); this.thr.addEventListener('pointercancel', thrUp);
    // background: left half = movement stick (appears where you touch), right half = look. Double tap on the right = cover.
    r.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.target !== r) return; audio.unlock(); r.setPointerCapture(e.pointerId);
      if (e.clientX < window.innerWidth * 0.42 && this.stickId < 0) {
        this.stickId = e.pointerId; this.stickOx = e.clientX; this.stickOy = e.clientY; this.stick.style.left = e.clientX + 'px'; this.stick.style.top = e.clientY + 'px'; this.stick.classList.add('on');
      } else if (this.lookId < 0) {
        this.lookId = e.pointerId; this.lookPx = e.clientX; this.lookPy = e.clientY;
        const now = performance.now(); if (now - this.lastTap < 300) this.press('cover'); this.lastTap = now;
      }
    });
    r.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickId) {
        let dx = (e.clientX - this.stickOx) / 52, dy = (e.clientY - this.stickOy) / 52; const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
        this.tmx = Math.abs(dx) < 0.12 ? 0 : dx; this.tmy = Math.abs(dy) < 0.12 ? 0 : -dy; this.knob.style.transform = `translate(${dx * 42}px, ${dy * 42}px)`;
      } else if (e.pointerId === this.lookId) { this.look((e.clientX - this.lookPx) * 0.005, (e.clientY - this.lookPy) * 0.005); this.lookPx = e.clientX; this.lookPy = e.clientY; }
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.stickId) { this.stickId = -1; this.tmx = this.tmy = 0; this.knob.style.transform = ''; this.stick.classList.remove('on'); }
      if (e.pointerId === this.lookId) this.lookId = -1;
    };
    r.addEventListener('pointerup', up); r.addEventListener('pointercancel', up);
  }
  /** The GAS knob stays inside the slider at both ends (at rest it was half cut off). */
  private paintThr() { (this.thr.querySelector('.t-thr-fill') as HTMLElement).style.height = this.touchThrottle * 100 + '%'; this.thrKnob.style.bottom = `calc(${this.touchThrottle * 100}% - ${this.touchThrottle * 36}px)`; }

  /** Show only the buttons that make sense right now (contextual controls). */
  setContext(c: TouchContext) {
    if (!IS_TOUCH) return;
    this.touchRoot.style.display = this.enabled ? 'block' : 'none';
    const show = (k: string, on: boolean, label?: string, active = false) => { const b = this.btn[k]; if (!b) return; b.style.display = on ? '' : 'none'; if (label) b.innerHTML = label; b.classList.toggle('active', active); };
    const d = c.driving; this.touchRoot.classList.toggle('t-driving', d); // styles.css places a v2 button by it
    show('fire', !d); show('reload', !d); show('swap', !d); show('flash', !d, undefined, c.flash); show('cover', !d && (c.cover || c.inCover), c.inCover ? 'LEAVE<br>COVER' : 'COVER', c.inCover);
    show('rampage', !d && c.rampage, undefined, c.rampageOn); show('heal', !d && c.heal); show('use', !!c.use, c.use);
    show('brake', d); show('engine', d, c.engine ? 'ENGINE<br>ON' : 'ENGINE<br>OFF', c.engine); show('lights', d, c.lights ? 'LAMPS<br>ON' : 'LAMPS<br>OFF', c.lights);
    this.thr.style.display = d ? '' : 'none';
  }
  /** GameCtx.touchButton: show the on-screen button of a v2 row with this label, or hide it (null). The v1 buttons follow setContext. */
  offer(id: ControlId, label: string | null, active = false) {
    const b = this.btn[id]; if (!b || row(id).build === 0) return;
    b.style.display = label === null ? 'none' : ''; if (label !== null && b.innerHTML !== label) b.innerHTML = label; b.classList.toggle('active', active);
  }
  /** Hides every button a system asked for: the match ended, or a system failed and can no longer take its own back. */
  clearOffers() { for (const id of IDS) if (row(id).build) this.offer(id, null); }
}
