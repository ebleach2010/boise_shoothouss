/** Rows for the settings panel. */
import { useRef, type KeyboardEvent } from 'react';
import { Icon, cx, hk, type IconName } from './kit';

export type Preset = 'low' | 'medium' | 'high';
const ROWS: { id: Preset; name: string; icon: IconName; text: string }[] = [
  { id: 'low', name: 'LOW', icon: 'bars1', text: 'Fewest lights, no bloom, short view. For older laptops.' },
  { id: 'medium', name: 'MEDIUM', icon: 'bars2', text: 'Shadows near you, some bloom. The safe pick.' },
  { id: 'high', name: 'HIGH', icon: 'bars3', text: 'Every light, soft shadows, long view. Wants a recent MacBook.' },
];
export interface PresetProps {
  value: Preset;
  onChange: (p: Preset) => void;
  low?: string; medium?: string; high?: string;   // replace a row's one-line description
}
/** Graphics preset as three radio rows, each with one line saying what you get. Arrow keys move, Space / Enter picks. */
export const PresetPicker = hk<PresetProps>('PresetPicker', ({ value, onChange, ...text }) => {
  const box = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
    e.preventDefault(); const j = (i + d + ROWS.length) % ROWS.length; onChange(ROWS[j].id);
    (box.current?.children[j] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="hk hk-preset" role="radiogroup" aria-label="Graphics" ref={box}>
      {ROWS.map((r, i) => (
        <button type="button" key={r.id} role="radio" aria-checked={value === r.id} tabIndex={value === r.id ? 0 : -1} className={cx('hk-preset-row', value === r.id && 'is-on')} onClick={() => onChange(r.id)} onKeyDown={(e) => onKey(e, i)}>
          <i className="hk-preset-dot" /><Icon name={r.icon} /><b>{r.name}</b><span>{text[r.id] ?? r.text}</span>{value === r.id && <em>IN USE</em>}
        </button>
      ))}
    </div>
  );
}, {}, ['onChange']);
