/**
 * Desktop (WASD + mouse with pointer lock) and mobile (virtual stick, look pad, big buttons, analog throttle).
 * The game reads plain fields from this object every frame; discrete things arrive through `onAction`.
 */
import { settings, IS_TOUCH } from '../config/settings';
import { audio } from '../audio/Audio';

export interface TouchContext { driving: boolean; use: string; cover: boolean; inCover: boolean; rampage: boolean; rampageOn: boolean; heal: boolean; flash: boolean; engine: boolean; lights: boolean }

export class Input {
  mx = 0; my = 0; lookX = 0; lookY = 0; fire = false; firePressed = false; sneak = false;
  throttle = 0; steer = 0; brake = false; throttleLimit = 1;
  enabled = false; driving = false; locked = false;
  lastLookAt = 0;
  onAction: (a: string, v?: number) => void = () => {};
  private keys = new Set<string>();
  private touchRoot: HTMLElement; private stick!: HTMLElement; private knob!: HTMLElement; private thr!: HTMLElement; private thrKnob!: HTMLElement;
  private btn: Record<string, HTMLElement> = {};
  private stickId = -1; private stickOx = 0; private stickOy = 0; private lookId = -1; private lookPx = 0; private lookPy = 0; private lastTap = 0; private thrId = -1;
  private touchThrottle = 0; private touchBrake = false; private tmx = 0; private tmy = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.touchRoot = document.getElementById('touch')!;
    window.addEventListener('keydown', (e) => this.key(e, true)); window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => { this.keys.clear(); this.fire = false; });
    canvas.addEventListener('mousedown', (e) => { audio.unlock(); if (!this.enabled || IS_TOUCH) return; if (!this.locked) { void canvas.requestPointerLock?.(); return; } if (e.button === 0) { this.fire = true; this.firePressed = true; } if (e.button === 2) this.onAction('cover'); });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.fire = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dblclick', () => { if (this.enabled && this.locked) this.onAction('cover'); });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === canvas; if (!this.locked) this.fire = false; this.onAction('lock'); });
    window.addEventListener('mousemove', (e) => { if (!this.locked || !this.enabled) return; this.look(e.movementX * 0.0022, e.movementY * 0.0022); });
    window.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      if (this.driving) this.throttleLimit = Math.max(0.04, Math.min(1, this.throttleLimit * (e.deltaY < 0 ? 1.25 : 0.8)));
      else this.onAction(e.deltaY > 0 ? 'weaponNext' : 'weaponPrev');
    }, { passive: true });
    if (IS_TOUCH) this.buildTouch();
  }
  private look(dx: number, dy: number) { this.lookX += dx * settings.sensitivity; this.lookY += dy * settings.sensitivity * (settings.invertY ? -1 : 1); this.lastLookAt = performance.now(); }

  private key(e: KeyboardEvent, down: boolean) {
    if (!this.enabled || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    const k = e.code; if (down && this.keys.has(k)) return;
    if (down) this.keys.add(k); else this.keys.delete(k);
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown'].includes(k)) e.preventDefault();
    if (k === 'Tab') this.onAction(down ? 'scoresOn' : 'scoresOff');
    if (!down) return;
    audio.unlock();
    const digit = /^Digit([1-7])$/.exec(k); if (digit) return this.onAction('weapon', Number(digit[1]) - 1);
    switch (k) {
      case 'KeyR': return this.onAction('reload');
      case 'KeyF': return this.onAction(this.driving ? 'lights' : 'flash');
      case 'KeyL': return this.onAction('lights');
      case 'KeyX': return this.onAction('engine');
      case 'KeyE': return this.onAction('use');
      case 'KeyQ': return this.onAction('cover');
      case 'KeyG': return this.onAction('rampage');
      case 'KeyH': return this.onAction('heal');
    }
  }

  /** Combine keyboard + touch into the fields the game reads. Call once per frame. */
  poll() {
    const k = this.keys; const kx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0), ky = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    this.mx = kx || this.tmx; this.my = ky || this.tmy; this.sneak = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyC');
    if (this.driving) {
      this.steer = kx || this.tmx;
      const crawl = this.sneak ? 0.12 : 1;
      this.throttle = ky > 0 ? this.throttleLimit * crawl : ky < 0 ? -1 : this.touchBrake ? -1 : this.touchThrottle;
      this.brake = k.has('Space');
    } else { this.throttle = 0; this.steer = 0; this.brake = false; }
  }
  consumeLook() { const r = [this.lookX, this.lookY]; this.lookX = 0; this.lookY = 0; return r; }
  consumeFirePressed() { const p = this.firePressed; this.firePressed = false; return p; }

  // ------------------------------------------------------------------ touch
  private buildTouch() {
    const r = this.touchRoot; r.classList.add('touch-on');
    r.innerHTML = `<div class="t-stick"><div class="t-knob"></div></div>
      <div class="t-thr"><div class="t-thr-fill"></div><div class="t-thr-knob">GAS</div></div>
      <button class="tb t-fire" data-hold="fire">FIRE</button><button class="tb t-reload" data-act="reload">RELOAD</button>
      <button class="tb t-swap" data-act="weaponNext">SWAP</button><button class="tb t-flash" data-act="flash">LIGHT</button>
      <button class="tb t-use" data-act="use">USE</button><button class="tb t-cover" data-act="cover">COVER</button>
      <button class="tb t-rampage" data-act="rampage">RAMPAGE</button><button class="tb t-heal" data-act="heal">HEAL</button>
      <button class="tb t-brake" data-hold="brake">BRAKE<br>REV</button><button class="tb t-engine" data-act="engine">ENGINE</button><button class="tb t-lights" data-act="lights">LAMPS</button>`;
    this.stick = r.querySelector('.t-stick')!; this.knob = r.querySelector('.t-knob')!; this.thr = r.querySelector('.t-thr')!; this.thrKnob = r.querySelector('.t-thr-knob')!;
    r.querySelectorAll<HTMLElement>('.tb').forEach((b) => {
      const cls = [...b.classList].find((c) => c.startsWith('t-'))!.slice(2); this.btn[cls] = b;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation(); audio.unlock(); b.setPointerCapture(e.pointerId); b.classList.add('down');
        if (b.dataset.act) this.onAction(b.dataset.act);
        if (b.dataset.hold === 'fire') { this.fire = true; this.firePressed = true; this.lookId = e.pointerId; this.lookPx = e.clientX; this.lookPy = e.clientY; }
        if (b.dataset.hold === 'brake') this.touchBrake = true;
      });
      b.addEventListener('pointermove', (e) => { if (b.dataset.hold === 'fire' && e.pointerId === this.lookId) { this.look((e.clientX - this.lookPx) * 0.005, (e.clientY - this.lookPy) * 0.005); this.lookPx = e.clientX; this.lookPy = e.clientY; } });
      const up = (e: PointerEvent) => { b.classList.remove('down'); if (b.dataset.hold === 'fire') { this.fire = false; if (this.lookId === e.pointerId) this.lookId = -1; } if (b.dataset.hold === 'brake') this.touchBrake = false; };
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
        const now = performance.now(); if (now - this.lastTap < 300) this.onAction('cover'); this.lastTap = now;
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
  private paintThr() { (this.thr.querySelector('.t-thr-fill') as HTMLElement).style.height = this.touchThrottle * 100 + '%'; this.thrKnob.style.bottom = `calc(${this.touchThrottle * 100}% - 18px)`; }

  /** Show only the buttons that make sense right now (contextual controls). */
  setContext(c: TouchContext) {
    if (!IS_TOUCH) return;
    this.touchRoot.style.display = this.enabled ? 'block' : 'none';
    const show = (k: string, on: boolean, label?: string, active = false) => { const b = this.btn[k]; if (!b) return; b.style.display = on ? '' : 'none'; if (label) b.innerHTML = label; b.classList.toggle('active', active); };
    const d = c.driving;
    show('fire', !d); show('reload', !d); show('swap', !d); show('flash', !d, undefined, c.flash); show('cover', !d && (c.cover || c.inCover), c.inCover ? 'LEAVE<br>COVER' : 'COVER', c.inCover);
    show('rampage', !d && c.rampage, undefined, c.rampageOn); show('heal', !d && c.heal); show('use', !!c.use, c.use);
    show('brake', d); show('engine', d, c.engine ? 'ENGINE<br>ON' : 'ENGINE<br>OFF', c.engine); show('lights', d, c.lights ? 'LAMPS<br>ON' : 'LAMPS<br>OFF', c.lights);
    this.thr.style.display = d ? '' : 'none';
  }
}
