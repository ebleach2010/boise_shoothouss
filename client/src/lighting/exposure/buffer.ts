/**
 * MeSnap.ex held back to the render clock. The server lists the players whose "!" I qualify to see as of the
 * snapshot's time; remote players are drawn CONFIG.interpDelayMs in the past (GameCtx.renderTime()). Applying the list
 * on arrival would put a "!" over a body that is still drawn where it was before it stepped out of cover, so the list
 * is kept with its Snapshot.time and the one in force at render time t is the newest entry with time <= t.
 *
 * Plain data, no THREE, no allocation per call (the arrays stored are the ones JSON.parse made for the snapshot).
 */
const EMPTY: readonly number[] = Object.freeze([]);

export class ExposureBuffer {
  private times: number[] = [];
  private lists: (readonly number[])[] = [];
  private head = 0;   // index of the oldest entry still kept
  private applied = false;
  constructor(private readonly cap = 64) {}

  /** Entries held (for tests and the debug row). */
  get size(): number { return this.times.length - this.head; }

  /**
   * One snapshot's list. `ids` absent = nobody (the field is omitted when empty). A snapshot older than the newest one
   * already held (a reordered or repeated packet) is ignored.
   */
  push(time: number, ids: readonly number[] | undefined): void {
    if (!Number.isFinite(time)) return;
    const n = this.times.length; if (n > this.head && time < this.times[n - 1]) return;
    const list = Array.isArray(ids) ? ids : EMPTY;
    if (n > this.head && time === this.times[n - 1]) { this.lists[n - 1] = list; return; }
    this.times.push(time); this.lists.push(list);
    if (this.size > this.cap) this.head++;
    if (this.head > 32 && this.head * 2 > this.times.length) this.compact();
  }

  /**
   * The list in force at render time `t`: the newest entry with time <= t. Entries older than that one are dropped
   * (the render clock only moves forward). Before the first entry's time: nobody. If the clock steps back behind the
   * entry already applied (a clock resync), that entry stays in force rather than blinking the markers off.
   */
  at(t: number): readonly number[] {
    let i = -1;
    for (let k = this.times.length - 1; k >= this.head; k--) if (this.times[k] <= t) { i = k; break; }
    if (i < 0) return this.applied && this.times.length > this.head ? this.lists[this.head] : EMPTY;
    this.head = i; this.applied = true;
    return this.lists[i];
  }

  clear(): void { this.times.length = 0; this.lists.length = 0; this.head = 0; this.applied = false; }

  private compact(): void { this.times.splice(0, this.head); this.lists.splice(0, this.head); this.head = 0; }
}
