/**
 * HUD kit gallery (client/hud.html). A development page, not part of the game. Everything is selected by the URL so a
 * screenshot can be repeated exactly (animations are frozen unless &live=1):
 *   (no query)                       every component in every state, over a painted night street
 *   ?bg=flash                        the same over a muzzle flash filling the frame (readability check)
 *   ?only=<group>                    one group of tiles (stamina, health, wound, channel, status, money, hotbar, toast,
 *                                    crate, shop, vehicle, deploy, heli, horizon, gunner, seat, replay, disarm, debug, preset, icons)
 *   ?view=full&scene=<scene>         the kit composed over a stand-in for the existing HUD, at the window's real size.
 *        scene: foot | hurt | bandage | legacy | shop | crate | deploy | vehicle | heli | gunner | replay | debug | all
 *        scene: ... | lowrotor (the helicopter alarm)
 *        &touch=1   touch layout and the stand-in thumb buttons
 *        &worst=1   the old HUD at its fullest, in the game's own words: 5 feed rows with 14-character names and their
 *                   HAS GROWN TO lines, the YOU GREW TO banner (ELIMINATED BY when dead), 4 prompts, the click hint, the
 *                   stats line, every touch button the state can show
 *        &old=box   outline the stand-ins (default)  &old=real  draw them as the game does   &boxes=1  outline kit boxes and paint overlaps red
 *   ?view=probe                      re-render check: 30 parent renders with rebuilt but equal props, then one real change
 *   ?view=audit&touch=1              every interactive component at once, for the keyboard and 44 px checks
 *   ?view=lab                        regression bench: a live counter menu beside a text field and a stand-in for the game's
 *                                    key handler; tools/capture/hud.mjs drives it
 * The stand-in uses the real class names from src/ui/styles.css and the strings App.tsx and Game.ts produce, so its boxes
 * are measured by the browser from the real rules, not copied by hand. window.__hud.check() returns every overlap between a kit box and an
 * old box (and between kit boxes); tools/capture/hud.mjs calls it at four window sizes.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import './ui/styles.css';
import './ui/hud/hud.css';
import {
  ChannelBar, CrateCard, DeployPrompt, DisarmNotice, FrameGraph, GunnerReticle, HealthBar, HeliHud, Horizon, HudLayer, ICON_NAMES, Icon, ItemHotbar, KillReplay, MoneyCounter,
  PickupToasts, PresetPicker, SeatBadge, ShopMenu, StaminaBar, StatusTray, Telemetry, VehicleHud, WoundStrip, Zone, probe,
  type HotbarSlot, type Preset, type ShopItem, type StatusEffect, type TelemetryRow,
} from './ui/hud';

const q = new URLSearchParams(location.search);
const flag = (k: string) => q.get(k) === '1';
const VIEW = q.get('view') ?? 'index', TOUCH = flag('touch'), BG = q.get('bg') === 'flash' ? 'flash' : 'night', LIVE = flag('live');
const BOOT = /hud\.html$/.test(location.pathname);   // imported from anywhere else (a script mounting scene() inside the running game) this module only exports

// ------------------------------------------------------------------------------------------------------- backdrop
/** A night street painted with fixed numbers: dark sky, building blocks with a few lit windows, warm pools on wet asphalt. `flash` adds a muzzle flash that washes most of the frame out. */
function paint(c: HTMLCanvasElement, w: number, h: number, flash: boolean) {
  c.width = w; c.height = h; const g = c.getContext('2d')!; let s = 12345; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const sky = g.createLinearGradient(0, 0, 0, h * 0.62); sky.addColorStop(0, '#04060c'); sky.addColorStop(1, '#131c36'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
  const hz = h * 0.6, u = w / 1280;
  for (let x = -20 * u; x < w;) {
    const bw = (50 + rnd() * 110) * u, bh = (0.16 + rnd() * 0.42) * h; g.fillStyle = `rgb(${8 + rnd() * 8 | 0}, ${11 + rnd() * 9 | 0}, ${20 + rnd() * 14 | 0})`; g.fillRect(x, hz - bh, bw, bh);
    for (let wy = hz - bh + 8 * u; wy < hz - 14 * u; wy += 13 * u) for (let wx = x + 6 * u; wx < x + bw - 8 * u; wx += 11 * u) { const r = rnd(); if (r < 0.2) { g.fillStyle = r < 0.13 ? 'rgba(255, 205, 120, 0.75)' : 'rgba(150, 190, 255, 0.55)'; g.fillRect(wx, wy, 5 * u, 7 * u); } }
    x += bw + rnd() * 6 * u;
  }
  const road = g.createLinearGradient(0, hz, 0, h); road.addColorStop(0, '#0a0c13'); road.addColorStop(1, '#191b22'); g.fillStyle = road; g.fillRect(0, hz, w, h - hz);
  g.fillStyle = 'rgba(255, 190, 110, 0.9)'; g.fillRect(0.06 * w, hz - 0.12 * h, 0.2 * w, 0.1 * h); // an open bar front
  for (const [px, py, pr, col] of [[0.16, 0.7, 0.3, '255, 180, 100'], [0.52, 0.74, 0.22, '255, 214, 150'], [0.83, 0.68, 0.26, '170, 200, 255'], [0.36, 0.92, 0.25, '255, 190, 120']] as const) {
    const p = g.createRadialGradient(px * w, py * h, 0, px * w, py * h, pr * w); p.addColorStop(0, `rgba(${col}, 0.42)`); p.addColorStop(1, `rgba(${col}, 0)`); g.fillStyle = p; g.fillRect(0, 0, w, h);
  }
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(255, 220, 170, ${0.03 + rnd() * 0.07})`; g.fillRect(rnd() * w, hz + rnd() * (h - hz), 2 * u, (20 + rnd() * 60) * u); }
  if (flash) {
    g.fillStyle = 'rgba(255, 240, 214, 0.5)'; g.fillRect(0, 0, w, h);
    const f = g.createRadialGradient(0.52 * w, 0.55 * h, 0, 0.52 * w, 0.55 * h, 0.8 * Math.max(w, h)); f.addColorStop(0, 'rgba(255, 253, 244, 1)'); f.addColorStop(0.3, 'rgba(255, 232, 160, 0.92)'); f.addColorStop(0.65, 'rgba(255, 176, 70, 0.5)'); f.addColorStop(1, 'rgba(255, 150, 40, 0)');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
  }
}
const tileBg = !BOOT ? '' : (() => { const c = document.createElement('canvas'); paint(c, 640, 360, BG === 'flash'); return `url(${c.toDataURL('image/jpeg', 0.85)})`; })();

// --------------------------------------------------------------------------------------------------- sample data
const noop = () => {};
const FX: Record<string, StatusEffect> = {
  drunk: { kind: 'drunk', seconds: 38, total: 45, stacks: 2, value: 3, value2: 1.25 }, energy: { kind: 'energy', seconds: 14, total: 20, value: 1.35 }, shield: { kind: 'shield', value: 25, detail: 'fading' },
  growth: { kind: 'growth', seconds: 24, total: 30 }, smoking: { kind: 'smoking', seconds: 31, total: 40 }, cough: { kind: 'cough', seconds: 72, total: 90, value: 750 },
  exposed: { kind: 'exposed', seconds: 1.2, total: 1.25, detail: 'flashlight' }, down: { kind: 'down', seconds: 1.4, total: 2.2 }, stun: { kind: 'stun', seconds: 0.8, total: 1.1 }, limb: { kind: 'limb', detail: 'leg' },
};
const FX_ALL = Object.values(FX);
const SLOTS: HotbarSlot[] = [
  { id: 'bandage', name: 'BANDAGE', icon: 'bandage', count: 2, hotkey: 'B' }, { id: 'food', name: 'FOOD', icon: 'food', count: 1, hotkey: 'N' },
  { id: 'energy', name: 'ENERGY', icon: 'can', count: 2, hotkey: 'M', cooldown: 0.62 }, { id: 'cigs', name: 'SMOKES', icon: 'cig', count: 0, hotkey: 'K' },
  { id: '', hotkey: 'J' }, { id: 'kitCar', name: 'CAR KIT', icon: 'car', count: 1, hotkey: 'U', kit: true },
];
const BAR: ShopItem[] = [
  { id: 'beer', name: 'BEER', price: 40, icon: 'mug', effect: 'Deal ×3 damage for 45 s', drawback: 'Take +25% · aim wanders' },
  { id: 'whiskey', name: 'WHISKEY', price: 70, icon: 'bottle', effect: 'Deal ×3 damage for 90 s', drawback: 'Take +25% · aim is a mess' },
  { id: 'food', name: 'BAR FOOD', price: 35, icon: 'food', effect: '+25 overshield', drawback: 'Fades · 2 s to eat', have: 1, max: 2 },
  { id: 'cigs', name: 'CIGARETTES', price: 25, icon: 'cig', effect: 'Next kill counts ×2', drawback: '90 s cough, heard at 750 m', have: 0, max: 1 },
];
const SHOP: ShopItem[] = [
  { id: 'food', name: 'HOT FOOD', price: 35, icon: 'food', effect: '+25 overshield', drawback: 'Fades · 2 s to eat', have: 2, max: 2 },
  { id: 'energy', name: 'ENERGY DRINK', price: 45, icon: 'can', effect: 'Sprint +35% for 20 s', drawback: 'Loud burp', have: 1, max: 2 },
  { id: 'bandage', name: 'BANDAGE', price: 30, icon: 'bandage', effect: 'Stops bleeding', drawback: '3 s · a hit cancels it', have: 1, max: 3 },
  { id: 'cigs', name: 'CIGARETTES', price: 25, icon: 'cig', effect: 'Next kill counts ×2', drawback: '90 s cough, heard at 750 m', have: 0, max: 1 },
  { id: 'knife', name: 'THROWING KNIFE', price: 50, icon: 'knife', effect: 'Quiet kill', drawback: 'Go pick it up after', have: 0, max: 4 },
  { id: 'ammo', name: 'AMMO', price: 30, icon: 'ammo', effect: 'Half a reserve', drawback: 'For the gun in hand only' },
];
const GAS = SHOP.filter((i) => i.id !== 'knife');
const NINE: ShopItem[] = [...SHOP, { ...BAR[0] }, { ...BAR[1] }, { id: 'kit', name: 'CAR KIT', price: 150, icon: 'car', effect: 'A car where you stand', drawback: 'Needs open ground', have: 0, max: 1 }];   // more than a venue sells (six): for the scroll check
const TEL_VEH: TelemetryRow[] = [
  { label: 'speed', value: 21.04, unit: 'm/s' }, { label: 'throttle', value: 0.62, unit: '' }, { label: 'steer', value: -0.18, unit: 'rad' }, { label: 'yaw rate', value: -0.41, unit: 'rad/s' },
  { label: 'slip FL', value: 0.04, unit: '' }, { label: 'slip FR', value: 0.05, unit: '' }, { label: 'slip RL', value: 0.31, unit: '', warn: true }, { label: 'slip RR', value: 0.12, unit: '' },
  { label: 'susp FL', value: 0.061, unit: 'm' }, { label: 'susp FR', value: 0.048, unit: 'm' }, { label: 'susp RL', value: 0.118, unit: 'm', warn: true }, { label: 'susp RR', value: 0.07, unit: 'm' },
  { label: 'load F/R', value: '54 / 46', unit: '%' }, { label: 'contacts', value: '4 / 4', unit: 'wheels' },
];
const TEL_PHYS: TelemetryRow[] = [
  { label: 'tick', value: '30 Hz', unit: '' }, { label: 'substeps', value: '4', unit: '' }, { label: 'bodies', value: '37', unit: '' }, { label: 'contacts', value: '112', unit: '' },
  { label: 'step', value: 1.84, unit: 'ms' }, { label: 'worst pen', value: 0.012, unit: 'm' }, { label: 'replay', value: '11', unit: 'ticks', warn: true },
];
const frames = (kind: 'steady' | 'spiky' | 'slow', n = 120) => Array.from({ length: n }, (_, i) => (kind === 'slow' ? 31 + ((i * 7) % 9) : 15.6 + ((i * 13) % 5) * 0.5 + (kind === 'spiky' && i % 17 === 9 ? 22 + (i % 3) * 9 : 0)));
const F_STEADY = frames('steady'), F_SPIKY = frames('spiky'), F_SLOW = frames('slow');
/** `n` steady frames ending in one 48 ms hitch: wherever the newest sample is drawn, that is the red column. */
const framesEndingInAHitch = (n: number) => { const f = frames('steady', n); f[n - 1] = 48; return f; };
const heli = { alt: 124, vspeed: 2.1, speedMph: 38, rotor: 1, spool: 0 as const, collective: 0.58, pitch: -0.06, roll: 0.12, assist: true, health: 0.86 };
const NAMES = ['Bartholomew_77', 'xX_Maverick_Xx', 'CaptainBoise14', 'GooseIsLoose99'];   // 14 characters: the longest a name can be

// --------------------------------------------------------------------------------------------------- gallery tiles
interface TileDef { id: string; label: string; node: ReactNode; w?: number; h?: number; touch?: boolean; cls?: string; after?: (el: HTMLElement) => void }
const t = (id: string, label: string, node: ReactNode, w = 380, h = 64, extra: Partial<TileDef> = {}): TileDef => ({ id, label, node, w, h, ...extra });
const T = { touch: true }, TIGHT = { cls: 'hk-tight' }, COMPACT = { cls: 'hk-tight hk-compact' };
const clickRow = (n: number) => (el: HTMLElement) => (el.querySelectorAll<HTMLElement>('.hk-shop-row')[n])?.click();
function PresetDemo({ start }: { start: Preset }) { const [v, setV] = useState(start); return <div style={{ width: 420 }}><PresetPicker value={v} onChange={setV} /></div>; }
const shop = (kind: 'bar' | 'shop' | 'gas', money: number, more: Partial<Parameters<typeof ShopMenu>[0]> = {}) => {
  const p = kind === 'bar' ? { title: 'BAR', keeper: 'BARTENDER', icon: 'mug' as const, items: BAR } : kind === 'gas' ? { title: 'GAS STATION', keeper: 'ATTENDANT', icon: 'can' as const, items: GAS } : { title: 'CORNER SHOP', keeper: 'CLERK', icon: 'cash' as const, items: SHOP };
  return <ShopMenu {...p} money={money} onBuy={noop} onClose={noop} hotkeys={false} {...more} />;
};

const GROUPS: { id: string; title: string; note: string; tiles: TileDef[] }[] = [
  { id: 'stamina', title: 'STAMINA BAR', note: 'The yellow end piece is what one dodge roll takes. Sprint boost adds moving stripes; exhausted latches until the white mark.', tiles: [
    t('full', 'full: roll ready', <StaminaBar value={1} />, 470), t('mid', '55 %', <StaminaBar value={0.55} />, 470), t('noroll', '18 %: less than one roll', <StaminaBar value={0.18} />, 470),
    t('exhausted', 'exhausted: no sprint until the mark', <StaminaBar value={0.09} exhausted />, 470), t('boost', 'energy drink: sprint boost, 14 s left', <StaminaBar value={0.7} boost boostSeconds={14} />, 470),
    t('boost-low', 'boost while too low to roll', <StaminaBar value={0.12} boost boostSeconds={3.4} />, 470),
  ] },
  { id: 'health', title: 'HEALTH BAR V2', note: 'Same footprint as the old .hpbar. Every figure sits on its own dark plate. Overshield is a striped strip along the top with its own number. Bleeding is a tag at the right end: dark with one drop (minor), red with two drops and a red frame (major).', tiles: [
    t('full', '100 / 100', <HealthBar hp={100} maxHp={100} />), t('hurt', 'under half', <HealthBar hp={46} maxHp={100} />), t('critical', 'under a quarter: warning mark + red frame', <HealthBar hp={18} maxHp={100} />),
    t('last', 'a sliver left reads 1', <HealthBar hp={0.1} maxHp={100} />), t('zero', 'dead reads 0', <HealthBar hp={0} maxHp={100} />),
    t('shield', 'overshield +25 on a full green bar, cap mark at +50', <HealthBar hp={100} maxHp={100} shield={25} shieldCap={50} />), t('shield-fade', 'overshield draining away', <HealthBar hp={61} maxHp={100} shield={12} shieldCap={50} shieldDecay />),
    t('max-up', 'max health doubled by a kill', <HealthBar hp={200} maxHp={200} maxDelta={100} maxSeq={1} />, 520), t('max-down', 'max health reset by a death', <HealthBar hp={100} maxHp={100} maxDelta={-700} maxSeq={2} />, 520),
    t('max-touch', 'touch: the note covers the number for 3 s', <HealthBar hp={200} maxHp={200} maxDelta={100} maxSeq={3} />, 380, 64, T),
    t('bleed-minor', 'bleeding, minor', <HealthBar hp={70} maxHp={100} bleed={1} />), t('bleed-major', 'bleeding, major', <HealthBar hp={70} maxHp={100} bleed={2} />),
    t('bleed-major-os', 'major bleeding, low, with overshield', <HealthBar hp={34} maxHp={100} bleed={2} shield={10} shieldCap={50} />),
    t('bleed-touch', 'touch width: the numbers slide left for the tag', <HealthBar hp={100} maxHp={100} bleed={2} shield={25} shieldCap={50} />, 380, 64, T),
    t('giant', 'a giant: 25600 max', <HealthBar hp={19340} maxHp={25600} bleed={1} />),
  ] },
  { id: 'wound', title: 'WOUND STRIP', note: 'Bleeding severity, drain per second, and the bandage hint. One press starts the 3.0 s wrap (that is the server\'s contract); the same line shows the wrap and why it stopped.', tiles: [
    t('minor', 'minor, two bandages in the bag', <WoundStrip bleed={1} drain={0.8} bandages={2} />, 440), t('major', 'major', <WoundStrip bleed={2} drain={1.8} bandages={1} />, 440),
    t('none', 'bleeding with no bandage', <WoundStrip bleed={1} drain={0.8} bandages={0} />, 440), t('wrap-start', 'bandaging: 3.0 s to go', <WoundStrip bleed={2} drain={1.8} bandages={1} bandaging={3} />, 440),
    t('wrap-mid', 'bandaging: 1.8 s left', <WoundStrip bleed={2} drain={1.8} bandages={1} bandaging={1.8} />, 440), t('wrap-end', 'bandaging: 0.3 s left', <WoundStrip bleed={1} drain={0.8} bandages={1} bandaging={0.3} />, 440),
    t('cancelled', 'wrap cancelled, with the reason', <WoundStrip bleed={2} drain={1.8} bandages={1} cancelled="YOU SPRINTED" />, 470), t('hold', 'mode="hold", for a client that cancels on key-up', <WoundStrip bleed={1} drain={0.8} bandages={2} mode="hold" />, 440),
    t('narrow', 'in a 192 px effects column (800 px window): wraps', <div style={{ width: 192 }}><WoundStrip bleed={2} drain={1.8} bandages={2} /></div>, 260, 100),
    t('touch', 'touch wording: the bandage slot is right above it', <WoundStrip bleed={2} drain={1.8} bandages={2} touch />, 440, 64, T),
  ] },
  { id: 'channel', title: 'TIMED ACTION BAR', note: 'Centre-screen progress for anything that takes time. Bandage is 3.0 s; a cancel says why.', tiles: [
    t('bandage', 'bandage, 1.8 s of 3.0 left', <ChannelBar label="BANDAGING" left={1.8} total={3} />, 340, 70), t('drink', 'drinking', <ChannelBar label="DRINKING" icon="mug" left={0.9} total={1.6} />, 340, 70),
    t('crate', 'opening a crate', <ChannelBar label="OPENING CRATE" icon="crate" left={0.5} total={1.2} />, 340, 70), t('deploy', 'deploying', <ChannelBar label="DEPLOYING CAR" icon="car" left={1.1} total={1.5} />, 340, 70),
    t('hold', 'an action that really is hold-to-keep', <ChannelBar label="HOT-WIRING" icon="wrench" left={2.2} total={4} holdKey="E" />, 340, 70),
    t('cancelled', 'cancelled by a hit', <ChannelBar label="BANDAGING" left={1.2} total={3} cancelled="YOU TOOK A HIT" />, 340, 70),
  ] },
  { id: 'status', title: 'STATUS EFFECT TRAY', note: 'Mark shape says good (▲), bad (▼), both (◆), on loan (◇, hatched) or spotted (!). Each row: what it is, what it does, time left. Numbers in the notes come from the props (config), not from the kit.', tiles: [
    ...FX_ALL.map((e) => t(e.kind, e.kind, <StatusTray effects={[e]} />, 440, 50)),
    t('drunk-3', 'drunk, three drinks deep', <StatusTray effects={[{ kind: 'drunk', seconds: 96, total: 120, stacks: 3, value: 3, value2: 1.25 }]} />, 440, 50), t('limb-arm', 'arm wound', <StatusTray effects={[{ kind: 'limb', detail: 'arm' }]} />, 440, 50),
    t('exposed-muzzle', 'seen: your own muzzle flash', <StatusTray effects={[{ kind: 'exposed', seconds: 0.4, total: 1.25, detail: 'muzzle' }]} />, 440, 50), t('exposed-plain', 'seen: cause not given', <StatusTray effects={[{ kind: 'exposed', seconds: 0.9, total: 1.25 }]} />, 440, 50),
    t('all', 'everything at once (roomy desktop column)', <StatusTray effects={FX_ALL} />, 470, 280),
    t('all-tight', 'tight (under 1280 x 700): 293 px column, notes under the names', <div style={{ width: 293, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}><StatusTray effects={FX_ALL} /></div>, 340, 390, TIGHT),
    t('all-compact', 'compact (800 x 450): 192 px column, rows, notes dropped except growth', <div style={{ width: 192, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}><StatusTray effects={FX_ALL} /></div>, 260, 260, COMPACT),
    t('all-touch', 'touch: wrapped, notes dropped except growth', <div style={{ width: 345 }}><StatusTray effects={FX_ALL} /></div>, 380, 150, T),
  ] },
  { id: 'money', title: 'MONEY COUNTER', note: 'Gain and spend ticks carry a sign and an arrow as well as a colour.', tiles: [
    t('plain', '$240', <MoneyCounter amount={240} />, 240), t('gain', 'kill reward', <MoneyCounter amount={300} delta={60} seq={1} />, 240), t('spend', 'bought a drink', <MoneyCounter amount={195} delta={-45} seq={2} />, 240),
    t('zero', 'broke', <MoneyCounter amount={0} />, 240), t('max', 'cap', <MoneyCounter amount={9999} delta={57} seq={3} />, 240), t('touch-gain', 'touch: the tick covers the number', <MoneyCounter amount={300} delta={60} seq={4} />, 240, 64, T),
  ] },
  { id: 'hotbar', title: 'ITEM HOTBAR', note: 'Count top right, key top left. Selected: yellow frame and notch. Kits: inverted name band and a square corner. Empty slots stay. A cooling-down or used-up slot dims its picture, not its name.', tiles: [
    t('mixed', 'selected, cooling down, out, empty, kit', <ItemHotbar slots={SLOTS} selected="bandage" />, 320, 70), t('none', 'nothing selected', <ItemHotbar slots={SLOTS} />, 320, 70),
    t('empty', 'all empty', <ItemHotbar slots={SLOTS.map((s) => ({ id: '', hotkey: s.hotkey }))} />, 320, 70),
    t('kits', 'deploy kits, helicopter selected', <ItemHotbar slots={[{ id: 'kitCar', name: 'CAR KIT', icon: 'car', count: 1, hotkey: 'U', kit: true }, { id: 'kitMoto', name: 'BIKE KIT', icon: 'moto', count: 1, hotkey: 'I', kit: true }, { id: 'kitHeli', name: 'HELI KIT', icon: 'heli', count: 1, hotkey: 'O', kit: true }]} selected="kitHeli" />, 320, 70),
    t('cooldown', 'cooldown sweep at 95, 75, 50, 25 and 5 %', <ItemHotbar slots={[0.95, 0.75, 0.5, 0.25, 0.05].map((c, i) => ({ id: 'e' + i, name: 'ENERGY', icon: 'can' as const, count: 2, cooldown: c }))} />, 320, 70),
    t('touch', 'touch: 44 px slots, no keys', <ItemHotbar slots={SLOTS} selected="energy" touch onUse={noop} />, 320, 70, T),
  ] },
  { id: 'toast', title: 'PICKUP TOASTS', note: '', tiles: [
    t('one', 'one pickup', <PickupToasts toasts={[{ id: 1, text: '+1 ENERGY DRINK', icon: 'can' }]} />, 260), t('three', 'three in a row, newest at the bottom', <PickupToasts toasts={[{ id: 3, text: '+1 BANDAGE', icon: 'bandage' }, { id: 2, text: '+$45', icon: 'cash' }, { id: 1, text: '+1 MOTORCYCLE KIT', icon: 'moto' }]} />, 260, 96),
    t('lose', 'something used up', <PickupToasts toasts={[{ id: 4, text: '−1 BANDAGE', icon: 'bandage', lose: true }]} />, 260),
  ] },
  { id: 'crate', title: 'LOOT CRATE CARD', note: 'Rarity is a colour, a word and one to three diamonds.', tiles: [
    t('cash', 'cash only', <CrateCard cash={38} />, 360, 90), t('common', 'common item', <CrateCard cash={24} item="BANDAGE" icon="bandage" rarity="common" />, 360, 90), t('car', 'car kit (common)', <CrateCard cash={51} item="CAR KIT" icon="car" rarity="common" />, 360, 90),
    t('rare', 'motorcycle kit (rare)', <CrateCard cash={45} item="MOTORCYCLE KIT" icon="moto" rarity="rare" />, 360, 90), t('very-rare', 'helicopter kit (very rare)', <CrateCard cash={33} item="HELICOPTER KIT" icon="heli" rarity="veryRare" />, 360, 90),
    t('growth', 'growth shot, with its warning', <CrateCard cash={20} item="GROWTH SHOT" icon="grow" rarity="rare" note="TEMPORARY · DOES NOT COUNT TO WIN" />, 360, 100),
    t('narrow', '800 px window: 284 px between the feed columns', <div style={{ width: 284, display: 'flex', justifyContent: 'center' }}><CrateCard cash={33} item="HELICOPTER KIT" icon="heli" rarity="veryRare" /></div>, 320, 110),
    t('touch', 'touch: the 146 px beside the crosshair', <div style={{ width: 146, display: 'flex' }}><CrateCard cash={20} item="GROWTH SHOT" icon="grow" rarity="rare" note="TEMPORARY · DOES NOT COUNT TO WIN" /></div>, 220, 130, T),
  ] },
  { id: 'shop', title: 'COUNTER MENU', note: 'Number keys buy, arrows or Tab pick, E / Enter buys the picked row, click or tap buys, Esc closes. One press, one order. Rows you cannot afford stay listed and say so. One status line: hints, then whatever was said last.', tiles: [
    t('bar', 'bar: can afford beer and smokes', shop('bar', 60), 380, 240), t('shop', 'corner shop: food bag is full', shop('shop', 240), 380, 320),
    t('gas', 'gas station: the longest title and keeper', shop('gas', 120), 380, 280),
    t('no-cash', 'refusal: not enough cash (whiskey was clicked)', shop('bar', 60), 380, 240, { after: clickRow(1) }), t('bag-full', 'refusal: bag full (food was clicked)', shop('shop', 240), 380, 320, { after: clickRow(0) }),
    t('far', 'stepped away: too far from the counter', shop('bar', 240, { far: true }), 380, 240), t('far-click', 'refusal: too far (beer was clicked)', shop('bar', 240, { far: true }), 380, 240, { after: clickRow(0) }),
    t('bought', 'the server said yes', shop('bar', 200, { notice: 'BOUGHT BEER · DRINK UP', noticeOk: true, noticeSeq: 1 }), 380, 240), t('denied', 'the server said no', shop('gas', 120, { notice: 'SOLD OUT', noticeSeq: 1 }), 380, 280),
    t('tab-keys', 'arrows={false}: Up / Down stay with the game, Tab picks', shop('bar', 60, { arrows: false }), 380, 240),
    t('nine', 'more rows than fit: the list scrolls and keeps the pick in view', <div style={{ width: 356, height: 250, display: 'flex', flexDirection: 'column' }}><ShopMenu title="CORNER SHOP" keeper="CLERK" items={NINE} money={240} onBuy={noop} onClose={noop} hotkeys={false} /></div>, 380, 270),
    t('tight', 'tight form (under 1280 x 700): two columns, status line in the header', <div style={{ width: 400 }}>{shop('shop', 95)}</div>, 430, 210, TIGHT),
    t('tight-far', 'tight form, stepped away', <div style={{ width: 400 }}>{shop('gas', 120, { far: true })}</div>, 430, 210, TIGHT),
    t('touch', 'touch: 44 px tiles, 44 px close', <div style={{ width: 322 }}>{shop('shop', 95, { touch: true })}</div>, 370, 220, T),
    t('touch-refused', 'touch: refusal (knife was tapped with $40)', <div style={{ width: 322 }}>{shop('shop', 40, { touch: true })}</div>, 370, 220, { touch: true, after: clickRow(4) }),
    t('touch-far', 'touch: stepped away', <div style={{ width: 322 }}>{shop('bar', 240, { far: true, touch: true })}</div>, 370, 180, T),
  ] },
  { id: 'vehicle', title: 'VEHICLE HUD V2', note: 'Speed in mph, analog throttle with quarter marks, gear box, engine and headlights as two separate switches, handbrake, body.', tiles: [
    t('off', 'parked, engine off, handbrake on', <VehicleHud speedMph={0} throttle={0} gear="P" engine={false} lights={false} handbrake health={1} />, 300, 164),
    t('crawl', 'quiet crawl: 6 % throttle, lights off', <VehicleHud speedMph={3.4} throttle={0.06} gear="D" engine lights={false} handbrake={false} health={1} />, 300, 164),
    t('cruise', 'cruising with headlights', <VehicleHud speedMph={47} throttle={0.62} gear="D" engine lights handbrake={false} health={0.78} />, 300, 164),
    t('flat-out', 'flat out', <VehicleHud speedMph={120} throttle={1} gear="D" engine lights handbrake={false} health={0.92} />, 300, 164),
    t('reverse', 'reversing', <VehicleHud speedMph={8.2} throttle={-0.35} gear="R" engine lights handbrake={false} health={0.78} />, 300, 164),
    t('handbrake', 'handbrake turn: both amber switches on', <VehicleHud speedMph={33} throttle={0.2} gear="D" engine lights handbrake health={0.61} />, 300, 164),
    t('damaged', 'damaged body', <VehicleHud kind="CAR" speedMph={26} throttle={0.4} gear="D" engine lights={false} handbrake={false} health={0.42} />, 300, 164),
    t('critical', 'critical body', <VehicleHud kind="MOTORCYCLE" speedMph={61} throttle={0.8} gear="D" engine lights handbrake={false} health={0.12} />, 300, 164),
    t('wrecked', 'wrecked', <VehicleHud speedMph={0} throttle={0} gear="N" engine={false} lights={false} handbrake={false} health={0} />, 300, 164),
    t('buttons', 'switches as buttons (handlers given)', <VehicleHud speedMph={12} throttle={0.2} gear="D" engine lights={false} handbrake={false} health={1} onEngine={noop} onLights={noop} />, 300, 164),
    t('touch', 'compact strip (touch, short windows): every switch named', <VehicleHud speedMph={47} throttle={0.62} gear="D" engine lights handbrake={false} health={0.78} touch />, 300, 90, T),
    t('touch-rev', 'compact strip: reversing, handbrake, critical body', <VehicleHud speedMph={8.2} throttle={-0.35} gear="R" engine lights={false} handbrake health={0.12} touch />, 300, 90, T),
    t('touch-off', 'compact strip: engine off, wrecked', <VehicleHud kind="MOTORCYCLE" speedMph={0} throttle={0} gear="N" engine={false} lights={false} handbrake={false} health={0} touch />, 300, 90, T),
  ] },
  { id: 'deploy', title: 'DEPLOY PROMPT', note: 'Whether the spot works, and the reason in words when it does not. No put-away key is shown unless the game passes its binding (Q is cover).', tiles: [
    t('clear', 'spot is clear', <DeployPrompt what="CAR" valid />, 440, 70), t('wall', 'blocked: wall', <DeployPrompt what="CAR" valid={false} reason="TOO CLOSE TO A WALL" />, 440, 70),
    t('indoors', 'blocked: indoors', <DeployPrompt what="HELICOPTER" icon="heli" valid={false} reason="INDOORS" />, 440, 70), t('player', 'blocked: someone there', <DeployPrompt what="MOTORCYCLE" icon="moto" valid={false} reason="SOMEONE IS STANDING THERE" />, 440, 70),
    t('cap', 'blocked: vehicle cap', <DeployPrompt what="CAR" valid={false} reason="TOO MANY VEHICLES OUT" />, 440, 70), t('key', 'with the put-away key passed in', <DeployPrompt what="CAR" valid cancelKey="Z" />, 440, 70),
    t('touch', 'touch wording', <DeployPrompt what="CAR" valid touch />, 440, 70, T),
  ] },
  { id: 'heli', title: 'HELICOPTER HUD', note: 'Attitude, height, climb, speed, rotor speed with the lift mark, collective with the hover mark, hover assist, body. The low-rotor alarm takes the rotor gauge\'s label place and covers nothing. Seats are the SeatBadge below.', tiles: [
    t('spool', 'on the ground, spooling up: no lift yet', <HeliHud {...heli} alt={0} vspeed={0} speedMph={0} rotor={0.42} spool={1} collective={0.1} pitch={0} roll={0} />, 400, 140),
    t('hover', 'hover with assist', <HeliHud {...heli} vspeed={0} speedMph={2} collective={0.53} pitch={0} roll={0} />, 400, 140),
    t('bank', 'banked climbing turn', <HeliHud {...heli} roll={0.52} pitch={0.17} vspeed={4.6} collective={0.74} speedMph={71} assist={false} />, 400, 140),
    t('dive', 'nose down, sinking', <HeliHud {...heli} roll={-0.2} pitch={-0.38} vspeed={-6.2} collective={0.3} speedMph={96} assist={false} />, 400, 140),
    t('low-rotor', 'low rotor in the air, damaged body: alarm', <HeliHud {...heli} rotor={0.71} spool={-1} lowRotor vspeed={-8.9} collective={0.9} health={0.31} assist={false} />, 400, 140),
    t('slowing', 'rotor winding down, still lifting', <HeliHud {...heli} rotor={0.91} spool={-1} vspeed={-0.6} collective={0.4} />, 400, 140),
    t('critical', 'body critical', <HeliHud {...heli} health={0.14} />, 400, 140),
    t('assist-button', 'hover assist as a button, with the game\'s key', <HeliHud {...heli} onAssist={noop} assistKey="V" />, 400, 140),
    t('touch', 'compact strip (touch): every figure named, 44 px hover switch', <HeliHud {...heli} onAssist={noop} touch />, 320, 90, T),
    t('touch-low', 'touch: low rotor. Speed and body stay readable', <HeliHud {...heli} rotor={0.7} spool={-1} lowRotor vspeed={-8.9} speedMph={120} health={0.31} assist={false} onAssist={noop} touch />, 320, 90, T),
    t('touch-spool', 'touch: spooling up', <HeliHud {...heli} alt={0} vspeed={0} speedMph={0} rotor={0.42} spool={1} collective={0.1} pitch={0} roll={0} assist={false} onAssist={noop} touch />, 320, 90, T),
    t('compact', 'compact strip in a short desktop window: hover assist as a read-out', <HeliHud {...heli} vspeed={-12.4} health={0.14} />, 320, 90, COMPACT),
  ] },
  { id: 'horizon', title: 'ARTIFICIAL HORIZON', note: 'Ground is hatched, sky is plain; the yellow mark is the aircraft.', tiles: [
    t('level', 'level', <Horizon pitch={0} roll={0} />, 120, 100), t('up', 'nose up 20°', <Horizon pitch={0.35} roll={0} />, 120, 100), t('down', 'nose down 20°', <Horizon pitch={-0.35} roll={0} />, 120, 100),
    t('right', 'rolled right 30°', <Horizon pitch={0} roll={0.52} />, 120, 100), t('left', 'rolled left 60°', <Horizon pitch={0} roll={-1.05} />, 120, 100), t('both', 'climbing right turn', <Horizon pitch={0.2} roll={0.6} />, 120, 100),
  ] },
  { id: 'gunner', title: 'GUNNER RETICLE', note: '', tiles: [
    t('cool', 'heat 20 %', <GunnerReticle heat={0.2} />, 220, 150), t('hot', 'heat 82 %', <GunnerReticle heat={0.82} />, 220, 150), t('over', 'overheated: locked for 1.4 s', <GunnerReticle heat={1} overheated coolIn={1.4} />, 220, 150),
    t('ammo', 'belt-fed: rounds left', <GunnerReticle ammo={212} />, 220, 150), t('empty', 'out of rounds', <GunnerReticle ammo={0} />, 220, 150), t('both', 'heat and rounds', <GunnerReticle heat={0.55} ammo={148} />, 260, 150),
  ] },
  { id: 'seat', title: 'SEAT BADGE', note: 'No switch key is shown unless the game passes its binding (F is the flashlight).', tiles: [
    t('pilot-free', 'pilot, gunner seat free', <SeatBadge mine={0} />, 340), t('key', 'with the switch key passed in', <SeatBadge mine={0} switchKey="V" />, 340), t('pilot-taken', 'pilot, gunner seat taken', <SeatBadge mine={0} otherTaken />, 340),
    t('gunner-free', 'gunner, pilot seat free', <SeatBadge mine={1} />, 340), t('car', 'car seats', <SeatBadge mine={1} a="DRIVER" b="PASSENGER" otherTaken />, 380), t('button', 'switch as a button', <SeatBadge mine={0} onSwitch={noop} switchKey="V" />, 340),
    t('touch', 'touch: stacked seats, 44 px switch', <SeatBadge mine={0} onSwitch={noop} touch />, 340, 70, T), t('touch-taken', 'touch: other seat taken', <SeatBadge mine={1} otherTaken onSwitch={noop} touch />, 340, 70, T),
    t('touch-car', 'touch: car seats', <SeatBadge mine={0} a="DRIVER" b="PASSENGER" onSwitch={noop} touch />, 340, 70, T),
  ] },
  { id: 'replay', title: 'KILL REPLAY OVERLAY', note: 'For the player who died. Framing bars, killer, weapon, progress. No skip control exists, and the caption says so.', tiles: [
    t('start', 'just started', <KillReplay killer={NAMES[1]} killerColor="#3d9bff" weapon="THROWING KNIFE" progress={0.08} left={4.6} />, 440, 200), t('mid', 'half way', <KillReplay killer={NAMES[1]} killerColor="#3d9bff" weapon="THROWING KNIFE" progress={0.5} left={2.5} />, 440, 200),
    t('end', 'nearly over', <KillReplay killer={NAMES[3]} killerColor="#c56bff" weapon="THROWING KNIFE" progress={0.95} left={0.3} />, 440, 200), t('long', 'the widest name there can be (14 W) and the longest weapon', <KillReplay killer="WWWWWWWWWWWWWW" killerColor="#ff9a3d" weapon="ROCKET LAUNCHER" weaponIcon="ammo" progress={0.3} left={3.5} />, 440, 200),
  ] },
  { id: 'disarm', title: 'DISARM NOTICE', note: 'The arrow turns to where the weapon landed; the words say the same thing.', tiles: [
    t('left', 'to the left, 4 m', <DisarmNotice weapon="ASSAULT RIFLE" bearing={-1.2} distance={4} />, 440, 80), t('behind', 'behind, 9 m', <DisarmNotice weapon="SMG" bearing={3.0} distance={9} />, 440, 80),
    t('ahead', 'ahead, 2 m', <DisarmNotice weapon="SNIPER RIFLE" bearing={0.2} distance={2} />, 440, 80), t('behind-right', 'behind and right, 14 m', <DisarmNotice weapon="ROCKET LAUNCHER" bearing={2.3} distance={14} />, 440, 80),
    t('fumble', 'pistol and blade are fumbled, never lost', <DisarmNotice weapon="PISTOL" bearing={0} distance={0} fumble={1.5} />, 440, 80), t('touch', 'touch wording', <DisarmNotice weapon="ASSAULT RIFLE" bearing={1.1} distance={6} touch />, 440, 80, T),
  ] },
  { id: 'debug', title: 'DEBUG TELEMETRY AND FRAME GRAPH', note: 'Rows are { label, value, unit, warn }. The graph draws one column per frame, newest at the right edge, with rules at 16.7 and 33.3 ms; with more samples than columns it draws the newest.', tiles: [
    t('vehicle', 'vehicle telemetry with two warnings', <Telemetry title="TAXI #2 · CHASSIS" rows={TEL_VEH} />, 280, 280), t('physics', 'physics telemetry', <Telemetry title="PHYSICS" rows={TEL_PHYS} />, 280, 280),
    t('digits', 'digits={4}', <Telemetry title="SUSPENSION" rows={TEL_VEH.slice(8, 12)} digits={4} />, 280, 120),
    t('fg-steady', 'steady 60 fps, 120 samples fill the plot', <FrameGraph times={F_STEADY} version={1} />, 220, 80), t('fg-spiky', 'hitches', <FrameGraph times={F_SPIKY} version={1} />, 220, 80), t('fg-slow', 'around 30 fps', <FrameGraph times={F_SLOW} version={1} />, 220, 80),
    t('fg-30', '30 samples ending in a hitch', <FrameGraph times={framesEndingInAHitch(30)} version={1} />, 220, 80), t('fg-240', '240 samples ending in a hitch: the newest 150 are drawn', <FrameGraph times={framesEndingInAHitch(240)} version={1} />, 220, 80),
    t('fg-3600', 'a minute of samples ending in a hitch', <FrameGraph times={framesEndingInAHitch(3600)} version={1} />, 220, 80), t('fg-empty', 'no samples yet', <FrameGraph times={[]} version={0} />, 220, 80),
  ] },
  { id: 'preset', title: 'GRAPHICS PRESET ROWS', note: 'For the settings panel. A radio group: arrows move, Space / Enter picks.', tiles: [
    t('low', 'low in use', <PresetDemo start="low" />, 460, 190), t('medium', 'medium in use', <PresetDemo start="medium" />, 460, 190), t('high', 'high in use', <PresetDemo start="high" />, 460, 190),
  ] },
  { id: 'icons', title: 'PICTOGRAMS', note: 'All drawn in kit.tsx.', tiles: [
    t('all', `${ICON_NAMES.length} pictograms at 22 px`, <div className="hk" style={{ display: 'grid', gridTemplateColumns: 'repeat(11, 62px)', gap: '10px 0', fontSize: 9, textAlign: 'center' }}>{ICON_NAMES.map((n) => <span key={n}><span style={{ fontSize: 18 }}><Icon name={n} /></span><br />{n}</span>)}</div>, 720, 220),
  ] },
];

function Tile({ group, d }: { group: string; d: TileDef }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (d.after && ref.current) d.after(ref.current); }, [d]);
  return (
    <figure className="tile" data-tile={`${group}-${d.id}`}>
      <div ref={ref} className={'stage' + (d.touch ? ' hk-touch hk-tight hk-compact' : '') + (d.cls ? ' ' + d.cls : '') + (LIVE ? '' : ' hk-still')} style={{ width: d.w, height: d.h, backgroundImage: tileBg }}>{d.node}</div>
      <figcaption>{group}/{d.id} · {d.label}</figcaption>
    </figure>
  );
}
const SIZES: [number, number, boolean, string][] = [[1280, 720, false, '1280 x 720'], [1024, 642, false, '1024 x 642 (Mac benchmark window)'], [800, 450, false, '800 x 450'], [844, 390, true, '844 x 390 phone landscape (touch)']];
const SCENES = ['foot', 'hurt', 'bandage', 'legacy', 'shop', 'crate', 'deploy', 'vehicle', 'heli', 'gunner', 'replay', 'debug', 'all'];
function Gallery() {
  const only = q.get('only'); const groups = GROUPS.filter((g) => !only || only.split(',').includes(g.id));
  return (
    <div id="gal">
      <h1>Downtown Rampage · HUD kit</h1>
      <p>Presentational React components for Builds 2-8 (<code>client/src/ui/hud</code>). Every state below is a real render of the component with the props in its caption's name; nothing is a picture.</p>
      <p><a href="?">night</a><a href="?bg=flash">muzzle flash</a><a href="?view=probe">re-render probe</a><a href="?view=audit&touch=1">interactive audit</a><a href="?view=lab">regression bench</a>{SCENES.map((s) => <a key={s} href={`?view=full&scene=${s}`}>full: {s}</a>)}</p>
      {groups.map((g) => (
        <section key={g.id} data-group={g.id}>
          <h2>{g.title}</h2>{g.note && <p>{g.note}</p>}
          <div className="tiles" style={{ marginTop: 8 }}>{g.tiles.map((d) => <Tile key={d.id} group={g.id} d={d} />)}</div>
        </section>
      ))}
      {!only && <section><h2>FULL HUD AT FOUR SIZES</h2><p>Live frames of <code>?view=full&worst=1</code>: the old HUD at its fullest. Pink dashed boxes are the existing HUD (stand-ins built from its real CSS and the game's own strings); dotted white boxes are old elements a kit component replaces in place.</p>
        {SIZES.map(([w, h, touch, name]) => ['foot', 'shop'].map((scene) => { const k = Math.min(1, 620 / w); return (
          <span className="frame" key={name + scene}><div style={{ width: w * k, height: h * k }}><iframe title={name + ' ' + scene} src={`?view=full&scene=${scene}&worst=1${touch ? '&touch=1' : ''}&bg=${BG}`} width={w} height={h} style={{ transform: `scale(${k})` }} /></div><span>{name} · {scene} · worst case</span></span>); }))}
      </section>}
    </div>
  );
}

// ----------------------------------------------------------------------------- stand-in for the existing HUD (App.tsx)
type Mode = 'foot' | 'drive' | 'dead';
interface OldCfg { mode: Mode; keepHealth: boolean; prompts: string[]; worst: boolean; stats: boolean }
// The fullest each state gets in the real game, in the game's own words (App.tsx Hud(), Game.ts onEvent / updateHud).
const TALL = 'TOO TALL: Eighth & Main (98 m)';
const WORST_PROMPTS: Record<Mode, (touch: boolean) => string[]> = {
  foot: (touch) => (touch ? ['TOO BIG TO FIT IN THE TAXI', 'PICK UP ROCKET LAUNCHER', 'RAMPAGE OFF · ' + TALL] : ['TOO BIG TO FIT IN THE TAXI', '[E] PICK UP ROCKET LAUNCHER', '[Q] TAKE COVER', '[G] RAMPAGE OFF · ' + TALL]),
  drive: (touch) => (touch ? [] : ['[E] EXIT']),
  dead: (touch) => [(touch ? '' : '[G] ') + 'RAMPAGE OFF · ' + TALL],
};
const FEED_WORST = ([[0, 1, '30.5 CM'], [2, 3, '61.0 CM'], [1, 2, '30.5 CM'], [3, 0, '1.22 METERS'], [0, 3, '30.5 CM']] as const).map(([a, b, h]) => [`${NAMES[a]} eliminated ${NAMES[b]}`, `${NAMES[a]} HAS GROWN TO ${h}`]);
const FEED_TYPICAL = [['Riley eliminated Sam', 'Riley HAS GROWN TO 30.5 CM'], ['Sam eliminated themselves', '']];
/** The old HUD's elements with the real class names and the real strings, each tagged data-old so the overlap check can find it. `data-replaced` marks one whose place a kit component takes. */
function OldHud({ c, children }: { c: OldCfg; children: ReactNode }) {
  const rep = (on: boolean) => (on ? { 'data-replaced': '' } : {});
  const banner = c.mode === 'dead' ? `ELIMINATED BY ${c.worst ? NAMES[0] : 'Sam'}` : c.worst ? 'YOU GREW TO 1.22 METERS  (8x)' : '';
  return (
    <div className={'hud' + (q.get('old') === 'real' ? '' : ' oldbox')}>
      {children}
      {c.mode === 'foot' && <div className="cross"><i data-old="crosshair" /><i data-old="crosshair" /><i data-old="crosshair" /><i data-old="crosshair" /></div>}
      <div className="tl">
        <div className="minimap" data-old="minimap" />
        <div className="hpanel" data-old="height panel">
          <div className="hline big">HEIGHT: {c.worst ? '1.22 METERS' : '15.2 CM'}</div><div className="hline">GROWTH: {c.worst ? 8 : 1}x · KILLS: {c.worst ? 3 : 0}</div>
          <div className="hline dim">VICTORY HEIGHT: 392 M = 4x Eighth & Main (98 M)</div><div className="hline dim">{c.worst ? 9 : 12} MORE KILLS WITHOUT DYING TO WIN</div>
        </div>
      </div>
      <div className="meter" data-old="height meter">
        <div className="mfill" style={{ height: '0%' }} />
        <div className="mmark" style={{ bottom: '82.3%' }}><span data-old="meter label">tallest 98m</span></div><div className="mmark win" style={{ bottom: '100%' }}><span data-old="meter label">WIN 392m</span></div><div className="mmark me" style={{ bottom: c.worst ? '26%' : '0%' }}><span data-old="meter label">YOU</span></div>
      </div>
      <div className="feed">{(c.worst ? FEED_WORST : FEED_TYPICAL).map(([a, b], i) => <div key={i} className="fitem" data-old="kill feed"><b style={{ color: '#3d9bff' }}>{a}</b>{b && <div className="fsub">{b}</div>}</div>)}</div>
      {banner && <div className="banner" data-old="banner" style={{ animation: 'none' }}>{banner}</div>}
      {c.mode === 'dead' && <div className="respawn" data-old="respawn countdown">RESPAWNING IN 2.4</div>}
      {c.worst && c.mode !== 'dead' && <div className="prot" data-old="spawn protection">SPAWN PROTECTION</div>}
      <div className="bl">
        <div className="hpbar" data-old="health bar" {...rep(!c.keepHealth)}><div className="hpfill" style={{ width: '87%', background: '#4fe07a' }} /><span>87 / 100</span></div>
        <div className="chip" data-old="health pack chip" {...rep(!c.keepHealth)}>✚ × 2 {!TOUCH && <em>[H]</em>}</div>
      </div>
      {c.mode !== 'drive' ? (
        <div className="br" data-old="weapon bar">
          <div className="wname">{c.worst ? 'Rocket Launcher' : 'Assault Rifle'}{c.worst && <span className="flash-on"> ◉ LIGHT ON · 2× DMG BOTH WAYS</span>}</div>
          <div className="ammo">18<small> / 54</small>{c.worst && <span className="rel"> RELOADING</span>}</div>
          <div className="slots">{['Pistol', 'Blade', 'SMG', 'Assault', 'Sniper', 'Grenade', 'Rocket'].map((n, i) => <span key={n} className={'slot' + (i < 4 ? ' own' : '') + (i === 3 ? ' cur' : '')}>{i + 1}<small>{n}</small></span>)}</div>
        </div>
      ) : (
        <div className="br drive" data-old="drive block" data-replaced="">
          <div className="speed">47<small> MPH</small></div><div className="thr"><div style={{ width: '62%', background: '#f2b705' }} /></div>
          <div className="row"><span className="tag ok">ENGINE ON{!TOUCH && ' [X]'}</span><span className="tag warn">HEADLIGHTS ON{!TOUCH && ' [L]'}</span></div>
        </div>
      )}
      <div className="prompts">{c.prompts.map((p) => <div key={p} className="prompt" data-old="prompt">{p}</div>)}</div>
      {c.stats && <div className="stats" data-old="stats line">60 FPS · p95 17.9 ms · 412 draws · 1840k tris · 9 chunks · 212 MB · 38 ms</div>}
      <button className="gear" data-old="settings gear" tabIndex={-1}>⚙</button>
      {c.worst && !TOUCH && <div className="clickhint" data-old="click hint">CLICK TO CAPTURE THE MOUSE · TAB = SCORES</div>}
    </div>
  );
}
/** The touch controls Input.ts builds, as inert copies in #touch (same classes, so the same positions), shown by the rules of Input.setContext. */
function OldTouch({ mode, worst }: { mode: Mode; worst: boolean }) {
  const b = (cls: string, label: string) => <button className={'tb ' + cls} tabIndex={-1} data-old={'touch ' + label.toLowerCase()} dangerouslySetInnerHTML={{ __html: label.replace(' ', '<br>') }} />;
  return (
    <>
      <div className="t-stick" data-old="touch stick"><div className="t-knob" /></div>
      {mode === 'drive' ? <><div className="t-thr" data-old="touch gas slider"><div className="t-thr-fill" style={{ height: '62%' }} /><div className="t-thr-knob" style={{ bottom: 'calc(62% - 18px)' }}>GAS</div></div>{b('t-brake', 'BRAKE REV')}{b('t-engine', 'ENGINE ON')}{b('t-lights', 'LAMPS ON')}{b('t-use', 'EXIT TAXI')}</>
        : <>{b('t-fire', 'FIRE')}{b('t-reload', 'RELOAD')}{b('t-swap', 'SWAP')}{b('t-flash', 'LIGHT')}{(mode === 'foot' || worst) && b('t-use', worst ? 'PICK UP ROCKET' : 'ENTER TAXI')}{worst && mode === 'foot' && b('t-cover', 'COVER')}{worst && b('t-rampage', 'RAMPAGE')}{worst && b('t-heal', 'HEAL')}</>}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ full compositions
const TOASTS = [{ id: 1, text: '+1 ENERGY DRINK', icon: 'can' as const }];
const log: string[] = [], onBuy = (id: string) => { log.push('buy ' + id); };
const api: Record<string, unknown> = { ready: false, log, gameKeys: [] as string[] };
/** The counter menu as its owner would run it: at the counter (0), stepped out of reach (1), walked off or closed (2: unmounted). __hud.walk(n) moves between them. */
function ShopLive({ touch }: { touch: boolean }) {
  const [stage, setStage] = useState(0);
  useEffect(() => { api.walk = (n: number) => flushSync(() => setStage(n)); }, []);
  const close = useCallback(() => { log.push('close'); setStage(2); }, []);
  return stage === 2 ? null : <ShopMenu title="CORNER SHOP" keeper="CLERK" items={SHOP} money={200} far={stage === 1} onBuy={onBuy} onClose={close} touch={touch} />;
}
/** The kit as a build would mount it for one moment of play, and the old-HUD state that goes with it. Exported so a script can mount the same compositions inside the running game. */
export function scene(name: string, touch: boolean): { old: Omit<OldCfg, 'worst' | 'stats'>; kit: ReactElement } {
  const foot = (o: { hp?: ReactNode; stam?: ReactNode; fx?: ReactNode; sel?: string; money?: ReactNode; toasts?: ReactNode; over?: 'health'; rest?: ReactNode }) => (
    <>
      <Zone at="bl" over={o.over}>{o.over ? null : o.hp ?? <HealthBar hp={87} maxHp={100} />}{o.stam ?? <StaminaBar value={0.72} />}</Zone>
      <Zone at="fx" over={o.over}>{o.fx ?? <StatusTray effects={[FX.energy, FX.smoking]} />}</Zone>
      <Zone at="br" over="weapons"><ItemHotbar slots={SLOTS} selected={o.sel ?? 'bandage'} touch={touch} onUse={touch ? noop : undefined} />{o.money ?? <MoneyCounter amount={240} />}{o.toasts}</Zone>
      {o.rest}
    </>
  );
  const seat = <SeatBadge mine={name === 'gunner' ? 1 : 0} otherTaken={name === 'gunner'} onSwitch={noop} touch={touch} />;
  const ride = (kind: 'vehicle' | 'heli', cluster: ReactNode, rest?: ReactNode, toasts?: ReactNode) => (
    <>
      <Zone at="bl"><HealthBar hp={87} maxHp={100} /><StaminaBar value={1} /></Zone>
      <Zone at="fx"><StatusTray effects={[FX.drunk]} /></Zone>
      <Zone at="br" over={kind}><ItemHotbar slots={SLOTS} touch={touch} onUse={touch ? noop : undefined} /><MoneyCounter amount={240} />{toasts}</Zone>
      <Zone at="ride">{cluster}{kind === 'heli' && seat}</Zone>
      {rest}
    </>
  );
  const veh = <VehicleHud speedMph={47} throttle={0.62} gear="D" engine lights handbrake={false} health={0.78} touch={touch} />;
  const hel = (more: Partial<Parameters<typeof HeliHud>[0]> = {}) => <HeliHud {...heli} onAssist={touch ? noop : undefined} touch={touch} {...more} />;
  const k = (s: string) => (touch ? s.replace(/^\[.\] /, '') : s);
  switch (name) {
    case 'hurt': return { old: { mode: 'foot', keepHealth: false, prompts: [k('[Q] TAKE COVER')] }, kit: foot({ hp: <HealthBar hp={34} maxHp={100} bleed={2} shield={10} shieldCap={50} />, stam: <StaminaBar value={0.09} exhausted />,
      fx: <><WoundStrip bleed={2} drain={1.8} bandages={2} touch={touch} /><StatusTray effects={[FX.drunk, FX.limb, FX.exposed]} /></>, rest: <Zone at="low"><DisarmNotice weapon="ASSAULT RIFLE" bearing={-1.2} distance={4} touch={touch} /></Zone> }) };
    case 'bandage': return { old: { mode: 'foot', keepHealth: false, prompts: [] }, kit: foot({ hp: <HealthBar hp={52} maxHp={100} bleed={1} />, stam: <StaminaBar value={0.6} />,
      fx: <><WoundStrip bleed={1} drain={0.8} bandages={1} bandaging={1.8} touch={touch} /><StatusTray effects={[FX.energy]} /></>, rest: <Zone at="low"><ChannelBar label="BANDAGING" left={1.8} total={3} touch={touch} /></Zone> }) };
    case 'legacy': return { old: { mode: 'foot', keepHealth: true, prompts: [k('[E] ENTER TAXI')] }, kit: foot({ over: 'health', fx: <StatusTray effects={[FX.energy]} /> }) };
    case 'shop': return { old: { mode: 'foot', keepHealth: false, prompts: [] }, kit: foot({ hp: <HealthBar hp={71} maxHp={100} bleed={1} shield={25} shieldCap={50} />, money: <MoneyCounter amount={200} delta={-40} seq={1} />, toasts: <PickupToasts toasts={[{ id: 2, text: '+1 BEER', icon: 'mug' }]} />,
      fx: <><WoundStrip bleed={1} drain={0.8} bandages={1} touch={touch} /><StatusTray effects={[FX.drunk, FX.energy, FX.shield]} /></>, rest: <Zone at="side"><ShopLive touch={touch} /></Zone> }) };
    case 'crate': return { old: { mode: 'foot', keepHealth: false, prompts: [] }, kit: foot({ money: <MoneyCounter amount={285} delta={45} seq={1} />, toasts: touch ? null : <PickupToasts toasts={[{ id: 2, text: '+1 MOTORCYCLE KIT', icon: 'moto' }, { id: 1, text: '+$45', icon: 'cash' }]} />,   // on a phone the card is the notice
      rest: <Zone at="top"><CrateCard cash={45} item="MOTORCYCLE KIT" icon="moto" rarity="rare" /></Zone> }) };
    case 'deploy': return { old: { mode: 'foot', keepHealth: false, prompts: [] }, kit: foot({ sel: 'kitCar', rest: <Zone at="low"><DeployPrompt what="CAR" valid={false} reason="TOO CLOSE TO A WALL" touch={touch} /></Zone> }) };
    case 'vehicle': return { old: { mode: 'drive', keepHealth: false, prompts: [k('[E] EXIT')].filter((p) => !touch || !p) }, kit: ride('vehicle', veh) };
    case 'heli': return { old: { mode: 'drive', keepHealth: false, prompts: touch ? [] : ['[E] EXIT'] }, kit: ride('heli', hel()) };
    case 'lowrotor': return { old: { mode: 'drive', keepHealth: false, prompts: touch ? [] : ['[E] EXIT'] }, kit: ride('heli', hel({ rotor: 0.7, spool: -1, lowRotor: true, vspeed: -8.9, speedMph: 120, health: 0.31, assist: false })) };
    case 'gunner': return { old: { mode: 'drive', keepHealth: false, prompts: [] }, kit: ride('heli', hel(), <Zone at="mid"><GunnerReticle heat={0.62} /></Zone>, <PickupToasts toasts={[{ id: 1, text: '+$60', icon: 'cash' }]} />) };
    case 'replay': return { old: { mode: 'dead', keepHealth: false, prompts: [] }, kit: <>
      <Zone at="bl"><HealthBar hp={0} maxHp={100} /><StaminaBar value={0} exhausted /></Zone>
      <Zone at="br" over="weapons"><ItemHotbar slots={SLOTS} touch={touch} /><MoneyCounter amount={240} /></Zone>
      <Zone at="third"><KillReplay killer={NAMES[1]} killerColor="#3d9bff" weapon="THROWING KNIFE" progress={0.36} left={3.2} /></Zone></> };
    case 'debug': return { old: { mode: 'drive', keepHealth: false, prompts: [] }, kit: ride('vehicle', veh, <Zone at="dev"><FrameGraph times={F_SPIKY} version={1} /><Telemetry title="TAXI #2 · CHASSIS" rows={TEL_VEH} /></Zone>) };
    case 'all': return { old: { mode: 'foot', keepHealth: false, prompts: [k('[E] PICK UP SMG')] }, kit: foot({ hp: <HealthBar hp={34} maxHp={100} bleed={2} shield={25} shieldCap={50} shieldDecay maxDelta={100} maxSeq={1} />, stam: <StaminaBar value={0.4} boost boostSeconds={14} />,
      fx: <><WoundStrip bleed={2} drain={1.8} bandages={2} cancelled="YOU SPRINTED" touch={touch} /><StatusTray effects={FX_ALL} /></>, money: <MoneyCounter amount={300} delta={60} seq={1} />, toasts: <PickupToasts toasts={[{ id: 2, text: '+1 BANDAGE', icon: 'bandage' }, { id: 1, text: '+1 ENERGY DRINK', icon: 'can' }]} />,
      rest: <><Zone at="top"><CrateCard cash={20} item="GROWTH SHOT" icon="grow" rarity="rare" note="TEMPORARY · DOES NOT COUNT TO WIN" /></Zone><Zone at="low"><DisarmNotice weapon="ASSAULT RIFLE" bearing={2.3} distance={14} touch={touch} /><DeployPrompt what="CAR" valid touch={touch} /></Zone></> }) };
    default: return { old: { mode: 'foot', keepHealth: false, prompts: [k('[E] ENTER TAXI')] }, kit: foot({ toasts: <PickupToasts toasts={TOASTS} /> }) };
  }
}

interface Box { n: string; el: Element; x: number; y: number; w: number; h: number }
const EXTRA = '.hk-hp-max, .hk-money-tick, .hk-gun-read, .hk-stam-tag';   // parts that are drawn outside their component's own box
const seen = (e: Element) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0.5 && r.height > 0.5 && s.visibility !== 'hidden' && s.display !== 'none'; };
/** Every overlap between a kit box and an old-HUD box, and between two kit boxes that are not parent and child; and every kit box that leaves the window. */
function check() {
  const box = (n: string, e: Element): Box => { const r = e.getBoundingClientRect(); return { n, el: e, x: r.left, y: r.top, w: r.width, h: r.height }; };
  const old = [...document.querySelectorAll('[data-old]:not([data-replaced])')].filter(seen).map((e) => box('old: ' + (e as HTMLElement).dataset.old, e));
  const kit: Box[] = [];
  document.querySelectorAll('.hk-layer .hk-zone').forEach((z) => {
    const at = [...z.classList].find((c) => c.startsWith('hk-z-'))!.slice(5), name = (e: Element) => `${at}: ${[...e.classList].find((c) => c.startsWith('hk-') && c !== 'hk-i') ?? e.tagName.toLowerCase()}`;
    for (const e of z.children) if (!e.classList.contains('hk-replay-bars') && seen(e)) kit.push(box(name(e), e));
    z.querySelectorAll(EXTRA).forEach((e) => { if (seen(e)) kit.push(box(name(e), e)); });
  });
  const hits: { a: string; b: string; x: number; y: number; w: number; h: number }[] = [];
  const cut = (a: Box, b: Box) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y; if (w > 0.6 && h > 0.6) hits.push({ a: a.n, b: b.n, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }); };
  for (const a of kit) for (const b of old) cut(a, b);
  for (let i = 0; i < kit.length; i++) for (let j = i + 1; j < kit.length; j++) if (!kit[i].el.contains(kit[j].el) && !kit[j].el.contains(kit[i].el)) cut(kit[i], kit[j]);
  const rnd = (k: Box) => ({ n: k.n, x: Math.round(k.x), y: Math.round(k.y), w: Math.round(k.w), h: Math.round(k.h) });
  const off = kit.filter((b) => b.x < -0.5 || b.y < -0.5 || b.x + b.w > innerWidth + 0.5 || b.y + b.h > innerHeight + 0.5).map(rnd);
  // old parts the kit's stylesheet has switched off (the menu on a short window): not an overlap, but the report has to say so
  const hidden = [...document.querySelectorAll<HTMLElement>('[data-old]:not([data-replaced])')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5 && getComputedStyle(e).visibility === 'hidden'; }).map((e) => e.dataset.old!);
  return { size: [innerWidth, innerHeight], old: old.length, kit: kit.length, kitBoxes: kit.map(rnd), oldBoxes: old.map(rnd), hits, off, hidden };
}
/** Interactive elements of the kit on this page: accessible name, size, whether Tab can reach them. Also every kit root's numeric font setting. */
function audit() {
  const buttons = [...document.querySelectorAll<HTMLElement>('.hk button, button.hk')].map((b) => { const r = b.getBoundingClientRect(); return { name: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 40), cls: b.className.split(' ')[0], w: Math.round(r.width), h: Math.round(r.height), tab: b.tabIndex, role: b.getAttribute('role') ?? 'button' }; });
  const roots = [...document.querySelectorAll('.hk')]; const notTabular = roots.filter((e) => !getComputedStyle(e).fontVariantNumeric.includes('tabular-nums')).map((e) => e.className);
  return { buttons, roots: roots.length, notTabular };
}
const where = (e: Element) => ({ tile: e.closest<HTMLElement>('[data-tile]')?.dataset.tile ?? '', cls: (e.getAttribute('class') ?? '').split(' ').find((c) => c.startsWith('hk-')) ?? e.tagName, text: (e.textContent ?? '').trim().slice(0, 40) });
/** Text that does not fit its box: every kit element that clips (overflow other than visible) and holds more than it shows. A list that scrolls on purpose is not one. */
function clipped() {
  const out: (ReturnType<typeof where> & { over: number })[] = [];
  document.querySelectorAll<HTMLElement>('.hk, .hk *').forEach((e) => {
    const s = getComputedStyle(e); if (s.display === 'none' || !e.textContent?.trim() || e.classList.contains('hk-sr') || e.classList.contains('hk-shop-list')) return;
    const dx = s.overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0, dy = s.overflowY !== 'visible' ? e.scrollHeight - e.clientHeight : 0;
    if ((dx > 1 || dy > 1) && e.clientWidth > 0) out.push({ ...where(e), over: Math.max(dx, dy) });
  });
  return out;
}
/** Every kit element that holds text of its own in type smaller than `min` px. */
function small(min = 9) {
  const out: (ReturnType<typeof where> & { px: number })[] = [];
  document.querySelectorAll<HTMLElement>('.hk, .hk *').forEach((e) => {
    if (e.closest('.hk-sr') || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !e.getClientRects().length) return;
    const px = parseFloat(getComputedStyle(e).fontSize); if (px < min - 0.01) out.push({ ...where(e), px });
  });
  return out;
}
type RGBA = [number, number, number, number];
const rgba = (s: string): RGBA => { if (s[0] === '#') return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 1]; const m = (s.match(/[\d.]+/g) ?? ['0', '0', '0', '0']).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
const lay = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as RGBA;
const lum = (c: RGBA) => { const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
/**
 * WCAG contrast of the text in every visible element matching `sel`. `under` is the colour painted beneath it (a bar fill,
 * the street, a muzzle flash); the background colours of the element and of its ancestors up to `stop` are laid over
 * that in order, and opacity along the same chain fades the text. Gradients are not read: pass their colour as `under`.
 */
function ratio(sel: string, under: string, stop = '.hk') {
  return [...document.querySelectorAll<HTMLElement>(sel)].filter(seen).map((e) => {
    const chain: HTMLElement[] = []; for (let x: HTMLElement | null = e; x; x = x.parentElement) { chain.unshift(x); if (x.matches(stop)) break; }
    let bg = rgba(under), a = 1; for (const x of chain) { const s = getComputedStyle(x); bg = lay(rgba(s.backgroundColor), bg); a *= parseFloat(s.opacity); }
    const ink = rgba(getComputedStyle(e).color), fg = lay([ink[0], ink[1], ink[2], ink[3] * a], bg), l1 = lum(fg), l2 = lum(bg);
    return { ...where(e), ratio: Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100, px: parseFloat(getComputedStyle(e).fontSize) };
  });
}
/** What a frame graph actually drew: the colour of its first and last plot column and of the label strip beside them. */
function fgProbe(tile: string) {
  const c = document.querySelector<HTMLCanvasElement>(`[data-tile="${tile}"] canvas`); if (!c) return null;
  const g = c.getContext('2d')!, k = c.width / parseFloat(c.style.width), plot = Math.floor(c.width - 30 * k), px = (x: number) => [...g.getImageData(x, c.height - 2, 1, 1).data].slice(0, 3).join(',');
  return { plot, first: px(0), last: px(plot - 1), strip: px(plot + 2) };
}
function Full() {
  const name = q.get('scene') ?? 'foot', s = scene(name, TOUCH), worst = flag('worst');
  const cfg: OldCfg = { ...s.old, prompts: worst ? WORST_PROMPTS[s.old.mode](TOUCH) : s.old.prompts, worst, stats: flag('stats') || worst || name === 'debug' };
  useEffect(() => {
    const mark = () => {
      document.querySelectorAll('.mark, #verdict').forEach((e) => e.remove()); if (!flag('boxes')) return;
      const r = check(), add = (cls: string, b: { x: number; y: number; w: number; h: number }) => { const d = document.createElement('div'); d.className = 'mark ' + cls; d.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`; document.body.appendChild(d); };
      r.kitBoxes.forEach((b) => add('kit', b)); r.hits.forEach((b) => add('hit', b));
      const v = document.createElement('div'); v.id = 'verdict'; v.className = r.hits.length ? 'bad' : ''; v.textContent = `${innerWidth} x ${innerHeight}${TOUCH ? ' touch' : ''} · ${name}${worst ? ' · worst case' : ''} · ${r.kit} kit boxes vs ${r.old} old boxes · ${r.hits.length} overlap${r.hits.length === 1 ? '' : 's'}`; document.body.appendChild(v);
    };
    mark(); const again = setTimeout(mark, 80); addEventListener('resize', mark); return () => { clearTimeout(again); removeEventListener('resize', mark); };   // again: the touch buttons mount a tick later
  });
  return <OldHud c={cfg}><div className={LIVE ? '' : 'hk-still'} style={{ display: 'contents' }}><HudLayer touch={TOUCH}>{s.kit}</HudLayer></div></OldHud>;
}

// ------------------------------------------------------------------------------------------------- re-render probe
/**
 * One of everything. `noise` moves every continuous number by less than the HUD can show and rebuilds every array, and every
 * handler is a fresh closure on every render (as in App's Hud(), which re-renders from the store at 12 Hz); `v` makes one
 * visible change per component.
 */
function Everything({ v, noise }: { v: number; noise: number }) {
  const e = noise * 1e-5, fx = FX_ALL.map((x) => ({ ...x, seconds: x.seconds === undefined ? undefined : x.seconds + e - v * 3 })), slots = SLOTS.map((s) => ({ ...s, cooldown: s.cooldown ? s.cooldown + e - v * 0.3 : s.cooldown }));
  return (
    <div className="hk-still">
      <StaminaBar value={0.6 + e - v * 0.2} /><HealthBar hp={86.5 + e - v * 9} maxHp={100} shield={9.5 + e} shieldCap={50} bleed={1} /><WoundStrip bleed={1} drain={0.8 + e * 0.1 + v} bandages={2} /><ChannelBar label="BANDAGING" left={1.8 + e - v} total={3} />
      <StatusTray effects={fx} /><MoneyCounter amount={240 + v * 60} delta={v * 60} seq={v} /><ItemHotbar slots={slots} selected="bandage" onUse={() => {}} /><PickupToasts toasts={[{ id: 1, text: v ? '+2 ENERGY DRINK' : '+1 ENERGY DRINK', icon: 'can' }]} />
      <CrateCard cash={45 + v} item="MOTORCYCLE KIT" icon="moto" rarity="rare" /><ShopMenu title="BAR" items={BAR.map((i) => ({ ...i }))} money={60 + v * 100} onBuy={() => {}} onClose={() => {}} hotkeys={false} />
      <VehicleHud speedMph={47 + e + v * 5} throttle={0.62 + e * 0.1 + v * 0.1} gear="D" engine lights handbrake={false} health={0.78 + e * 0.1 - v * 0.2} onEngine={() => {}} onLights={() => {}} /><DeployPrompt what="CAR" valid={!v} reason="INDOORS" />
      <HeliHud {...heli} alt={124 + e + v * 20} vspeed={2.1 + e} rotor={1 - e * 0.1 - v * 0.2} collective={0.58 + e * 0.1} pitch={-0.06 + e * 0.1 + v * 0.1} roll={0.12 + e * 0.1} onAssist={() => {}} /><GunnerReticle heat={0.4 + e + v * 0.3} /><SeatBadge mine={0} otherTaken={!!v} onSwitch={() => {}} />
      <KillReplay killer={NAMES[1]} weapon="THROWING KNIFE" progress={0.3 + e * 0.1 + v * 0.3} left={3.5 + e - v * 1.5} /><DisarmNotice weapon="SMG" bearing={1 + e + v} distance={4 + e} />
      <Telemetry title="CHASSIS" rows={TEL_VEH.map((r) => ({ ...r, value: typeof r.value === 'number' ? r.value + e * 0.1 + v : r.value }))} /><FrameGraph times={F_STEADY} version={v} /><PresetPicker value={v ? 'low' : 'high'} onChange={() => {}} />
    </div>
  );
}
function runProbe() {
  const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-9999px;top:0;width:1200px'; document.body.appendChild(host); const r = createRoot(host);
  probe.on = true; probe.n = {};
  flushSync(() => r.render(<Everything v={0} noise={0} />)); const mount = { ...probe.n };
  for (let i = 1; i <= 30; i++) flushSync(() => r.render(<Everything v={0} noise={i} />)); const same = { ...probe.n };
  flushSync(() => r.render(<Everything v={1} noise={0} />)); const changed = { ...probe.n };
  probe.on = false; r.unmount(); host.remove();
  return Object.keys(mount).sort().map((name) => ({ name, mount: mount[name], extraOnSameProps: same[name] - mount[name], extraOnChange: changed[name] - same[name] }));
}
function ProbeView({ rows }: { rows: ReturnType<typeof runProbe> }) {
  return (
    <div id="gal"><h1>Re-render probe</h1>
      <p>Every component mounted once, then its parent rendered 30 more times with freshly built arrays, fresh inline handlers and numbers nudged by less than one display step, then once with a real change. The middle column must be 0.</p>
      <table className="probe"><thead><tr><th>component</th><th>renders at mount</th><th>extra renders, 30 parent renders, equal props</th><th>extra renders after one real change</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.mount}</td><td className={r.extraOnSameProps ? 'bad' : ''}>{r.extraOnSameProps}</td><td className={r.extraOnChange ? '' : 'bad'}>{r.extraOnChange}</td></tr>)}</tbody></table>
    </div>
  );
}
/** Everything a player can press, in one place, for the keyboard walk and the 44 px measurement. */
function AuditView() {
  const [p, setP] = useState<Preset>('medium');
  return (
    <div id="gal" className={TOUCH ? 'hk-touch hk-tight hk-compact' : ''}><h1>Interactive audit{TOUCH ? ' (touch layout)' : ''}</h1>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }} className="hk-still">
        <div style={{ width: TOUCH ? 322 : 356 }}><ShopMenu title="CORNER SHOP" keeper="CLERK" items={SHOP} money={95} onBuy={noop} onClose={noop} hotkeys={false} touch={TOUCH} /></div>
        <ItemHotbar slots={SLOTS} selected="bandage" onUse={noop} touch={TOUCH} />
        <SeatBadge mine={0} onSwitch={noop} touch={TOUCH} />
        <VehicleHud speedMph={12} throttle={0.2} gear="D" engine lights={false} handbrake={false} health={1} onEngine={noop} onLights={noop} touch={TOUCH} />
        <HeliHud {...heli} onAssist={noop} touch={TOUCH} />
        <div style={{ width: 420 }}><PresetPicker value={p} onChange={setP} /></div>
      </div>
    </div>
  );
}
/**
 * Regression bench, driven by tools/capture/hud.mjs: a live counter menu beside a text field, a slider and a stand-in for
 * the game's key handler (Input.ts: a window listener that swallows Tab, Space and the vertical arrows), and single
 * components whose props the script changes through __hud.lab({...}).
 */
function Lab() {
  const [s, set] = useState({ open: true, n: 6, money: 200, far: false, arrows: true, h: 0, hp: 87, tel: 1.23456, digits: 2, notice: '', ok: false, seq: 0 });
  useEffect(() => { api.lab = (p: Partial<typeof s>) => flushSync(() => set((o) => ({ ...o, ...p }))); }, []);
  useEffect(() => {
    const keys = api.gameKeys as string[], f = (e: KeyboardEvent) => { if ((e.target as HTMLElement).tagName === 'INPUT') return; keys.push((e.repeat ? 'repeat:' : '') + e.code); if (['Tab', 'Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault(); };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);
  return (
    <div id="gal"><h1>Regression bench</h1>
      <p><input id="lab-text" placeholder="a text field outside the menu" /> <input id="lab-range" type="range" min={0} max={10} defaultValue={5} /> <button id="lab-open" onClick={() => set((o) => ({ ...o, open: true }))}>open the menu</button></p>
      <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', marginTop: 12 }}>
        <div id="lab-shop" style={{ width: 356, height: s.h || undefined, display: 'flex', flexDirection: 'column' }}>
          {s.open && <ShopMenu title="CORNER SHOP" keeper="CLERK" items={s.n === 9 ? NINE : SHOP.slice(0, s.n)} money={s.money} far={s.far} arrows={s.arrows} notice={s.notice} noticeOk={s.ok} noticeSeq={s.seq}
            onBuy={(id) => { log.push('buy ' + id); }} onClose={() => { log.push('close'); set((o) => ({ ...o, open: false })); }} />}
        </div>
        <div id="lab-parts" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}><HealthBar hp={s.hp} maxHp={100} /><Telemetry title="DIGITS" rows={[{ label: 'x', value: s.tel, unit: '' }]} digits={s.digits} /></div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ boot
Object.assign(api, { check, audit, clipped, small, ratio, fgProbe, groups: GROUPS.map((g) => ({ id: g.id, tiles: g.tiles.map((d) => d.id) })) });
if (BOOT) {
  const game = document.getElementById('game') as HTMLCanvasElement, root = createRoot(document.getElementById('root')!);
  (window as unknown as { __hud: unknown }).__hud = api;
  if (VIEW === 'full') {
    const fit = () => paint(game, innerWidth, innerHeight, BG === 'flash'); fit(); addEventListener('resize', fit);
    const s = scene(q.get('scene') ?? 'foot', TOUCH);
    if (TOUCH) { const tr = document.getElementById('touch')!; tr.classList.add('touch-on'); tr.style.display = 'block'; if (q.get('old') !== 'real') tr.classList.add('oldbox'); createRoot(tr).render(<OldTouch mode={s.old.mode} worst={flag('worst')} />); }
    flushSync(() => root.render(<Full />));
  } else if (VIEW === 'probe') { game.style.display = 'none'; const rows = runProbe(); api.probe = rows; flushSync(() => root.render(<ProbeView rows={rows} />)); }
  else if (VIEW === 'audit') { game.style.display = 'none'; flushSync(() => root.render(<AuditView />)); }
  else if (VIEW === 'lab') { game.style.display = 'none'; flushSync(() => root.render(<Lab />)); }
  else { game.style.display = 'none'; flushSync(() => root.render(<Gallery />)); }
  requestAnimationFrame(() => requestAnimationFrame(() => { api.ready = true; }));
}
