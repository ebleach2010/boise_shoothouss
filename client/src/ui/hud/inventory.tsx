/**
 * What you carry and what you can buy: money, the item hotbar, pickup toasts, the loot crate card and the counter menu
 * of bars, shops and gas stations. The server decides every purchase; these only show state and report intent.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon, Key, clamp01, cx, hk, int, type IconName } from './kit';

// ------------------------------------------------------------------------------------------------------------ money
export interface MoneyProps {
  amount: number;
  delta?: number;   // last change: +60 for a kill, -45 for a drink. 0 = no tick
  seq?: number;     // bump on every change so the same delta twice still ticks
}
/** Cash on hand. A gain ticks up with a "▲ +60", a spend ticks down with a "▼ -45". */
export const MoneyCounter = hk<MoneyProps>('MoneyCounter', ({ amount, delta = 0, seq = 0 }) => (
  <div className="hk hk-money" role="status" aria-label={`Cash ${int(amount)} dollars`}>
    <span className="hk-money-s">$</span><b className="hk-money-n">{int(amount)}</b>
    {delta !== 0 && <span key={seq} className={cx('hk-money-tick', delta < 0 && 'is-spend')}>{delta > 0 ? '▲ +' : '▼ −'}{int(Math.abs(delta))}</span>}
  </div>
));

// ----------------------------------------------------------------------------------------------------------- hotbar
export interface HotbarSlot {
  id: string;          // '' for an empty slot
  name?: string;       // short label under the picture: BANDAGE, ENERGY, CAR KIT
  icon?: IconName;
  count?: number;
  hotkey?: string;
  cooldown?: number;   // share of the cooldown still to run, 1 = just used, 0 = ready
  kit?: boolean;       // deployable (car, motorcycle, helicopter kit): cut corner and an inverted name band
}
interface SlotProps extends HotbarSlot { selected: boolean; touch: boolean; onUse?: (id: string) => void }
const HotSlot = hk<SlotProps>('HotSlot', ({ id, name = '', icon = 'pack', count = 0, hotkey = '', cooldown = 0, kit = false, selected, touch, onUse }) => {
  if (!id) return <span className="hk-slot is-empty" role="img" aria-label="Empty slot">{!touch && hotkey && <span className="hk-slot-k">{hotkey}</span>}<span className="hk-slot-none">EMPTY</span></span>;
  const cd = clamp01(cooldown), gone = (1 - cd) * 360;
  const cls = cx('hk-slot', selected && 'is-sel', kit && 'is-kit', cd > 0 && 'is-cd', count <= 0 && 'is-out'), say = `${name}, ${count} left${selected ? ', selected' : ''}${hotkey && !touch ? `, key ${hotkey}` : ''}${cd > 0 ? ', cooling down' : ''}`;
  const body = <>
    {!touch && hotkey && <span className="hk-slot-k">{hotkey}</span>}
    <Icon name={icon} />
    <span className="hk-slot-n">{name}</span>
    <b className="hk-slot-c">×{count}</b>
    {cd > 0 && <span className="hk-cd"><i className="hk-cd-r"><b style={{ transform: `rotate(${Math.min(180, gone)}deg)` }} /></i><i className="hk-cd-l"><b style={{ transform: `rotate(${Math.max(0, gone - 180)}deg)` }} /></i></span>}
    {selected && <i className="hk-slot-sel" />}
  </>;
  // a button only when something will answer the press: without onUse it is a read-out and takes neither focus nor taps
  return onUse ? <button type="button" className={cls} aria-label={say} aria-pressed={selected} onClick={() => onUse(id)}>{body}</button> : <span className={cls} role="img" aria-label={say}>{body}</span>;
}, { cooldown: 0.01 });

export interface HotbarProps {
  slots: readonly HotbarSlot[];
  selected?: string;                 // id of the selected slot
  onUse?: (id: string) => void;      // click or tap. Keys are the game's job
  touch?: boolean;
}
/** Consumables and deploy kits, next to the weapon bar. Fixed slots: an empty one stays visible so nothing shifts. */
export const ItemHotbar = hk<HotbarProps>('ItemHotbar', ({ slots, selected = '', onUse, touch = false }) => (
  <div className="hk hk-bar" role="group" aria-label="Items">
    {slots.map((s, i) => <HotSlot key={i} {...s} selected={!!s.id && s.id === selected} touch={touch} onUse={onUse} />)}
  </div>
), { cooldown: 0.01 }, ['onUse']);

// ----------------------------------------------------------------------------------------------------------- toasts
export interface Toast { id: number | string; text: string; icon?: IconName; lose?: boolean }
const ToastRow = hk<Toast>('Toast', ({ text, icon, lose = false }) => (
  <div className={cx('hk-toast', lose && 'is-lose')}>{icon && <Icon name={icon} />}<span>{text}</span></div>
));
/** "+1 ENERGY DRINK". Each toast plays once and fades by itself; drop it from the array whenever convenient after 3 s. */
export const PickupToasts = hk<{ toasts: readonly Toast[] }>('PickupToasts', ({ toasts }) => (toasts.length === 0 ? null : (
  <div className="hk hk-toasts" role="log" aria-live="polite">{toasts.map((t) => <ToastRow key={t.id} {...t} />)}</div>
)));

// ------------------------------------------------------------------------------------------------------- loot crate
export type Rarity = 'common' | 'rare' | 'veryRare';
const RARE: Record<Rarity, { label: string; pips: string }> = { common: { label: 'COMMON', pips: '◆' }, rare: { label: 'RARE', pips: '◆◆' }, veryRare: { label: 'VERY RARE', pips: '◆◆◆' } };
export interface CrateProps {
  cash: number;          // every crate has some
  item?: string;         // the one weighted row that came out, '' when it was cash only
  icon?: IconName;
  rarity?: Rarity;       // of the item: colour, word and one to three diamonds
  note?: string;         // one blunt line, e.g. growth shot: "TEMPORARY · DOES NOT COUNT TO WIN"
  seq?: number;          // bump per crate so the card plays again
}
/** What the crate you just opened had in it. */
export const CrateCard = hk<CrateProps>('CrateCard', ({ cash, item = '', icon = 'crate', rarity = 'common', note = '', seq = 0 }) => (
  <div key={seq} className={cx('hk hk-crate', 'r-' + rarity)} role="status">
    <div className="hk-crate-h"><Icon name="crate" />CRATE OPENED</div>
    <div className="hk-crate-row">
      {cash > 0 && <span className="hk-crate-cash"><Icon name="cash" />+${int(cash)}</span>}
      {item && <span className="hk-crate-item"><Icon name={icon} /><b>{item}</b></span>}
      {item && <em className="hk-crate-r"><i>{RARE[rarity].pips}</i>{RARE[rarity].label}</em>}
    </div>
    {note && <div className="hk-crate-note">{note}</div>}
  </div>
));

// ------------------------------------------------------------------------------------------------- counter menu
export interface ShopItem {
  id: string; name: string; price: number;
  effect: string;        // one line: what it does for you
  drawback: string;      // one line: what it costs you besides money
  icon?: IconName;
  have?: number; max?: number;   // carried / bag limit; both omitted for things used on the spot
}
export interface ShopProps {
  title: string;                   // "BAR", "CORNER SHOP", "GAS STATION"
  keeper?: string;                 // who serves: "BARTENDER"
  icon?: IconName;
  items: readonly ShopItem[];
  money: number;
  far?: boolean;                   // stepped out of reach: nothing sells; the owner unmounts the menu when they walk on
  notice?: string;                 // the server's last word: "BOUGHT BEER", "BAG FULL"
  noticeOk?: boolean;              // true = it went through
  noticeSeq?: number;              // bump per reply
  onBuy: (id: string) => void;     // intent only: the server checks reach, cash and bag again
  onClose?: () => void;
  hotkeys?: boolean;               // own the menu keys while mounted (see below). Default true
  arrows?: boolean;                // Up / Down move the pick (default). false leaves them to the game, where they also walk: Tab still moves the pick
  buyKey?: string;                 // letter of the game's use key, which buys the picked row here. Default 'E'
  touch?: boolean;
}
const TEXT = /^(INPUT|TEXTAREA|SELECT)$/;
type Said = { text: string; ok: boolean; row: number; n: number };
/**
 * The menu at a staffed counter. Buy with the row's number, with E / Enter on the picked row, with a click or with a tap.
 * It refuses on the spot when you cannot pay or have stepped away, in words, and never hides a row you cannot afford.
 *
 * Keys, while mounted with `hotkeys` (window, capture phase, so the game never sees the ones the menu uses):
 *   1-9 / numpad buy that row · Up / Down, Home / End move the pick · Tab / Shift+Tab walk close button and rows (the game
 *   swallows Tab for the scoreboard, so the menu moves focus itself and keeps it inside) · E / Enter buy the pick · Esc closes.
 * One cursor: the picked row is the focused row. A press acts once: auto-repeat is swallowed, so is a key that was already
 * down when the menu opened (the E that opened it), until it comes up. Ctrl / Alt / Cmd chords and anything typed into a
 * text field are left alone. Everything else (WASD, Shift, Space) goes on to the game: you can walk away with the menu open.
 */
export const ShopMenu = hk<ShopProps>('ShopMenu', ({ title, keeper = '', icon = 'cash', items, money, far = false, notice = '', noticeOk = false, noticeSeq = 0, onBuy, onClose, hotkeys = true, arrows = true, buyKey = 'E', touch = false }) => {
  const [sel, setSel] = useState(0);
  const [said, setSaid] = useState<Said>({ text: '', ok: false, row: -1, n: 0 }); // what the status line shows: local refusals and the server's replies, latest wins
  const first = useRef(true), box = useRef<HTMLDivElement>(null), rows = useRef<(HTMLButtonElement | null)[]>([]), shut = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (first.current) { first.current = false; if (!notice) return; } setSaid((s) => ({ text: notice, ok: noticeOk, row: -1, n: s.n + 1 })); }, [notice, noticeOk, noticeSeq]);
  const count = items.length, pick = Math.min(sel, Math.max(0, count - 1));
  const refuse = (text: string, row: number) => setSaid((s) => ({ text, ok: false, row, n: s.n + 1 }));
  const buy = (i: number) => {
    const it = items[i]; if (!it) return;
    setSel(i);
    if (far) refuse('TOO FAR · MOVE CLOSER', i);
    else if (it.price > money) refuse(`NOT ENOUGH CASH · $${int(it.price - money)} SHORT`, i);
    else if (it.max !== undefined && (it.have ?? 0) >= it.max) refuse(`BAG FULL · ${it.max} IS THE LIMIT`, i);
    else { setSaid((s) => (s.text && !s.ok ? { text: '', ok: false, row: -1, n: s.n } : s)); onBuy(it.id); }   // an order went out: the last refusal is no longer the news
  };
  const live = useRef({ buy, pick, count, onClose, arrows, buyKey }); live.current = { buy, pick, count, onClose, arrows, buyKey };
  // One cursor. Whenever the pick moves (keys, hover, click, a focus that arrived some other way) the picked row is scrolled
  // into view inside the list and takes the focus, unless someone is typing in a field outside the menu.
  useEffect(() => {
    const el = rows.current[pick], a = document.activeElement as HTMLElement | null; if (!el) return;
    const list = el.parentElement!, lr = list.getBoundingClientRect(), rr = el.getBoundingClientRect();
    if (rr.top < lr.top) list.scrollTop -= lr.top - rr.top + 4; else if (rr.bottom > lr.bottom) list.scrollTop += rr.bottom - lr.bottom + 4;
    if (touch || !hotkeys || a === el || (a && TEXT.test(a.tagName) && !box.current?.contains(a))) return;
    el.focus({ preventScroll: true });
  }, [pick, count, touch, hotkeys]);
  useEffect(() => {
    if (!hotkeys) return;
    const held = new Set<string>(), back = document.activeElement as HTMLElement | null;
    const inside = () => !!box.current?.contains(document.activeElement);
    const down = (e: KeyboardEvent) => {
      const L = live.current, t = e.target as HTMLElement | null, c = e.code, n = Math.max(1, L.count);
      if (e.ctrlKey || e.metaKey || e.altKey || (t && (TEXT.test(t.tagName) || t.isContentEditable) && !box.current?.contains(t))) return;   // a browser shortcut, or text for someone else
      if (c === 'Space') { if (inside()) e.preventDefault(); return; }   // the game's key: it must not also "click" the focused row
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(c), d = digit ? Number(digit[1]) : 0;
      let act: (() => void) | null = null;
      if (d) { if (d <= L.count) act = () => L.buy(d - 1); }
      else if (c === 'ArrowDown' || c === 'ArrowUp') { if (L.arrows) act = () => setSel((L.pick + (c === 'ArrowDown' ? 1 : n - 1)) % n); }
      else if (c === 'Home' || c === 'End') act = () => setSel(c === 'Home' ? 0 : n - 1);
      else if (c === 'Tab') act = () => {   // close button first, then the rows, round and round: the same order the page has
        const stops = [shut.current, ...rows.current.slice(0, L.count)].filter((x): x is HTMLButtonElement => !!x), at = stops.indexOf(document.activeElement as HTMLButtonElement);
        stops[(at < 0 ? (shut.current ? L.pick + 1 : L.pick) : at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length]?.focus({ preventScroll: true });
      };
      else if (c === 'Enter' || c === 'NumpadEnter' || c === 'Key' + L.buyKey) { if (c.startsWith('Key') || document.activeElement !== shut.current) act = () => L.buy(L.pick); else return; }   // Enter on the close button closes
      else if (c === 'Escape') { if (L.onClose) act = L.onClose; }
      if (!act) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat || held.has(c)) return;
      held.add(c); act();
    };
    const up = (e: KeyboardEvent) => { held.delete(e.code); if (e.code === 'Space' && inside()) e.preventDefault(); };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true);
      if (back && back !== document.body && back.isConnected && (!document.activeElement || document.activeElement === document.body)) back.focus({ preventScroll: true });
      if (!held.size) return;
      // The menu closed with one of its keys still down (Esc, or the digit that bought the last thing): the rest of that
      // press must not turn into a weapon switch or a second "use" in the game. Swallow its repeats until it comes up.
      const eat = (e: KeyboardEvent) => { if (held.has(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); } };
      const done = (e?: Event) => { if (e instanceof KeyboardEvent) held.delete(e.code); else held.clear(); if (!held.size) { window.removeEventListener('keydown', eat, true); window.removeEventListener('keyup', done, true); window.removeEventListener('blur', done); } };
      window.addEventListener('keydown', eat, true); window.addEventListener('keyup', done, true); window.addEventListener('blur', done);
    };
  }, [hotkeys]);
  return (
    <div ref={box} className={cx('hk hk-shop', far && 'is-far')} role="dialog" aria-modal="true" aria-label={`${title} menu`}>
      <div className="hk-shop-h">
        <Icon name={icon} /><span className="hk-shop-t"><b>{title}</b>{keeper && <em>{keeper}</em>}</span>
        <span className="hk-shop-cash"><span>CASH </span><b>${int(money)}</b></span>
        {onClose && <button ref={shut} type="button" className="hk-shop-x" onClick={onClose} aria-label="Close menu"><Icon name="cross" /><Key k="ESC" touch={touch} /></button>}
      </div>
      <div className="hk-shop-list">
        {items.map((it, i) => {
          const poor = it.price > money, full = it.max !== undefined && (it.have ?? 0) >= it.max, no = far || poor || full;
          return (
            <button type="button" key={it.id} ref={(el) => { rows.current[i] = el; }} className={cx('hk-shop-row', i === pick && 'is-sel', no && 'is-no', said.row === i && !said.ok && (said.n & 1 ? 'nope-a' : 'nope-b'))} aria-disabled={no || undefined} aria-keyshortcuts={!touch && hotkeys && i < 9 ? String(i + 1) : undefined}
              onClick={() => buy(i)} onFocus={() => setSel(i)} onPointerMove={i === pick ? undefined : () => setSel(i)}>
              {!touch && <span className="hk-shop-key">{i + 1}</span>}
              <Icon name={it.icon ?? 'pack'} />
              <span className="hk-shop-name"><b>{it.name}</b>{it.max !== undefined && <em> {it.have ?? 0}/{it.max}</em>}</span>
              <span className="hk-shop-price">{poor && <Icon name="lock" />}${int(it.price)}{poor ? <em>CAN'T AFFORD</em> : full ? <em>BAG FULL</em> : null}</span>
              <span className="hk-shop-lines"><span className="hk-shop-fx">▲ {it.effect}</span><span className="hk-shop-bad">▼ {it.drawback}</span></span>
            </button>
          );
        })}
      </div>
      <div key={said.n} className={cx('hk-shop-foot', said.text ? (said.ok ? 'is-ok' : 'is-no') : far && 'is-no')} role="status" aria-live="assertive">
        {said.text ? <><Icon name={said.ok ? 'check' : 'cross'} />{said.text}</>
          : far ? <><Icon name="warn" />TOO FAR · MOVE CLOSER OR IT CLOSES</>
          : touch ? 'TAP TO BUY · WALK AWAY TO CLOSE'
          : <><Key k={`1–${Math.max(1, Math.min(9, count))}`} /> BUY · <Key k={arrows ? '↑↓' : 'TAB'} /> PICK · <Key k={buyKey} /> BUY PICKED{onClose && <> · <Key k="ESC" /> CLOSE</>}</>}
      </div>
    </div>
  );
}, {}, ['onBuy', 'onClose']);
