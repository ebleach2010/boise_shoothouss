/**
 * Frame-time instrumentation. Every rendered frame records how long it took to arrive (what the player feels) and
 * how much main-thread time our own frame function used (what we can fix). Kept in a ring buffer so reading it
 * costs nothing during play. Shown in the stats overlay and read by tools/bench and the desktop smoke test.
 */
const N = 3600; // one minute at 60 fps
export interface PerfStats { frames: number; seconds: number; fps: number; frameMs: { avg: number; p50: number; p95: number; p99: number; max: number }; cpuMs: { avg: number; p95: number; max: number }; over16: number; over33: number }
const r2 = (x: number) => Math.round(x * 100) / 100;
export class Perf {
  private frame_ = new Float32Array(N); private cpu_ = new Float32Array(N); private n = 0; private i = 0;
  /** frameMs: time since the previous frame; cpuMs: time spent in the game's frame function including submitting the draw calls */
  frame(frameMs: number, cpuMs: number) { if (!(frameMs > 0)) return; this.frame_[this.i] = frameMs; this.cpu_[this.i] = cpuMs; this.i = (this.i + 1) % N; if (this.n < N) this.n++; }
  reset() { this.n = 0; this.i = 0; }
  /** Copies the newest frames, oldest first, into `frame` and `cpu` (as many as fit in `frame`) and returns how many: the debug overlay's graph. */
  recent(frame: Float32Array, cpu: Float32Array): number {
    const n = Math.min(this.n, frame.length);
    for (let k = 0; k < n; k++) { const j = (this.i - n + k + N * 2) % N; frame[k] = this.frame_[j]; cpu[k] = this.cpu_[j]; }
    return n;
  }
  /** statistics over the last `lastN` frames (default: everything recorded since reset) */
  stats(lastN = this.n): PerfStats {
    const n = Math.min(this.n, Math.max(0, lastN)); const f: number[] = [], c: number[] = [];
    for (let k = 0; k < n; k++) { const j = (this.i - 1 - k + N * 2) % N; f.push(this.frame_[j]); c.push(this.cpu_[j]); }
    if (!n) return { frames: 0, seconds: 0, fps: 0, frameMs: { avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }, cpuMs: { avg: 0, p95: 0, max: 0 }, over16: 0, over33: 0 };
    const sum = f.reduce((a, b) => a + b, 0); const fs = [...f].sort((a, b) => a - b), cs = [...c].sort((a, b) => a - b);
    const q = (s: number[], p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { frames: n, seconds: r2(sum / 1000), fps: r2((n * 1000) / sum), frameMs: { avg: r2(sum / n), p50: r2(q(fs, 0.5)), p95: r2(q(fs, 0.95)), p99: r2(q(fs, 0.99)), max: r2(fs[n - 1]) },
      cpuMs: { avg: r2(c.reduce((a, b) => a + b, 0) / n), p95: r2(q(cs, 0.95)), max: r2(cs[n - 1]) }, over16: r2(f.filter((x) => x > 16.7).length / n), over33: r2(f.filter((x) => x > 33.4).length / n) };
  }
}
export const perf = new Perf();
