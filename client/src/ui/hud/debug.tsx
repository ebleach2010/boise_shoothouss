/** Developer overlays: a monospace telemetry table (vehicle, suspension, physics) and a frame-time sparkline. */
import { useEffect, useRef } from 'react';
import { cx, hk } from './kit';

export interface TelemetryRow { label: string; value: number | string; unit?: string; warn?: boolean }
export interface TelemetryProps { title: string; rows: readonly TelemetryRow[]; digits?: number }
const cell = (v: number | string, digits: number) => (typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(digits) : '--') : v);
/** Table fed by plain rows. A row with `warn` gets a "!" in the last column as well as the warning colour. */
export const Telemetry = hk<TelemetryProps>('Telemetry', ({ title, rows, digits = 2 }) => (
  <table className="hk hk-tel">
    <caption>{title}</caption>
    <tbody>
      {rows.map((r) => (
        <tr key={r.label} className={cx(r.warn && 'is-warn')}>
          <th scope="row">{r.label}</th><td>{cell(r.value, digits)}</td><td>{r.unit ?? ''}</td><td>{r.warn ? '!' : ''}</td>
        </tr>
      ))}
    </tbody>
  </table>
), (a, b) => {   // same table when every cell prints the same text: the step follows `digits`, whatever it is
  const d = a.digits ?? 2; if (a.title !== b.title || d !== (b.digits ?? 2) || a.rows.length !== b.rows.length) return false;
  for (let i = 0; i < a.rows.length; i++) { const x = a.rows[i], y = b.rows[i]; if (x.label !== y.label || x.unit !== y.unit || !x.warn !== !y.warn || cell(x.value, d) !== cell(y.value, d)) return false; }
  return true;
});

export interface FrameGraphProps {
  times: ArrayLike<number>;   // recent frame times in ms, oldest first (or a ring: see `head`)
  head?: number;              // index of the oldest sample when `times` is a ring buffer
  version: number;            // bump when the samples changed: a ring that is written in place keeps its identity
  width?: number; height?: number;
  max?: number;               // ms at the top of the graph
}
/**
 * How the samples map to columns: `w` device pixels per column (never under one, so the bars are as wide as the plot allows:
 * 120 samples fill 150 px), `shown` samples drawn, `first` the offset from the oldest one. When there are more samples
 * than columns it is the newest that are drawn, ending at the right edge of the plot.
 */
export const fgColumns = (n: number, plot: number) => { const w = Math.max(1, plot / Math.max(1, n)), shown = Math.min(n, Math.floor(plot / w + 1e-6)); return { w, shown, first: n - shown }; };
/**
 * Frame-time sparkline on a small canvas, one column per sample, newest at the right, with rules at 16.7 ms (60 fps) and
 * 33.3 ms (30 fps). The caption's average and worst are of the samples drawn. Drawing allocates nothing: one pass over
 * the samples, numbers formatted only for the three captions.
 */
export const FrameGraph = hk<FrameGraphProps>('FrameGraph', ({ times, head = 0, version, width = 180, height = 48, max = 50 }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return; const g = c.getContext('2d'); if (!g) return;
    const k = c.width / width, n = times.length, y = (ms: number) => Math.round((height - (Math.min(ms, max) / max) * (height - 12)) * k);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(6, 8, 14, 0.82)'; g.fillRect(0, 0, c.width, c.height);
    const plot = Math.floor(c.width - 30 * k); let sum = 0, worst = 0, shown = 0;
    if (n > 0) {
      const col = fgColumns(n, plot), w = col.w, first = col.first; shown = col.shown;
      for (let i = 0; i < shown; i++) {
        const ms = times[(head + first + i) % n]; sum += ms; if (ms > worst) worst = ms;
        g.fillStyle = ms > 33.34 ? '#ff4d5e' : ms > 16.67 ? '#ffb23d' : '#4fe07a'; const top = y(ms), x0 = Math.round(i * w), x1 = Math.min(plot, Math.round((i + 1) * w));
        g.fillRect(x0, top, x1 - x0, c.height - top);
      }
    }
    g.font = `${Math.round(9 * k)}px ui-monospace, Menlo, monospace`; g.textBaseline = 'middle';
    for (const ms of RULES) { const yy = y(ms) + 0.5; g.strokeStyle = 'rgba(255, 255, 255, 0.7)'; g.lineWidth = 1; g.setLineDash(ms > 20 ? DASH : SOLID); g.beginPath(); g.moveTo(0, yy); g.lineTo(c.width - 28 * k, yy); g.stroke(); g.fillStyle = '#fff'; g.fillText(ms.toFixed(1), c.width - 26 * k, yy); }
    g.setLineDash(SOLID); g.fillStyle = '#eef1f6'; g.textBaseline = 'top';
    g.fillText(shown ? `avg ${(sum / shown).toFixed(1)}  worst ${worst.toFixed(1)} ms` : 'no samples', 3 * k, 2 * k);
  }, [times, head, version, width, height, max]);
  const dpr = typeof devicePixelRatio === 'number' ? Math.min(2, Math.max(1, Math.round(devicePixelRatio))) : 1;
  return <canvas ref={ref} className="hk hk-fg" width={width * dpr} height={height * dpr} style={{ width, height }} role="img" aria-label="Frame time graph with 16.7 and 33.3 millisecond lines" />;
});
const RULES = [16.7, 33.3], SOLID: number[] = [], DASH = [3, 3];
