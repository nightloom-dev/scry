/** Time series [t ms, value], non-decreasing in t. `ref(t)` is the value in force at time t (state at the window start). */
export class Series {
  private s: [number, number][] = [];

  /** Keeps the series sorted by time: a late sample is inserted where it belongs. */
  push(t: number, v: number): void {
    let i = this.s.length;
    while (i > 0 && this.s[i - 1]![0] > t) i--;
    this.s.splice(i, 0, [t, v]);
  }
  tail(n: number): [number, number][] { return this.s.slice(-n); }
  last(): [number, number] | undefined { return this.s[this.s.length - 1]; }
  /** The last sample at or before t, else the oldest sample. */
  ref(t: number): [number, number] | undefined {
    let hit: [number, number] | undefined;
    for (const x of this.s) { if (x[0] <= t) hit = x; else break; }
    return hit ?? this.s[0];
  }
  /** First sample after t whose value is below v. */
  firstBelow(t: number, v: number): [number, number] | undefined { return this.s.find((x) => x[0] > t && x[1] < v); }
  samplesAfter(t: number): [number, number][] { return this.s.filter((x) => x[0] > t); }
  /** Drop what no window needs any more, keeping the state in force at `cutoff`. */
  prune(cutoff: number): void {
    let i = 0;
    while (i + 1 < this.s.length && this.s[i + 1]![0] <= cutoff) i++;
    if (i > 0) this.s.splice(0, i);
  }
}
