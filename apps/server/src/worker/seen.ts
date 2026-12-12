import { SEEN_MAX, SEEN_TTL_MS } from './feed.config.js';

/** Bounded set of keys with an age: the first source to add a key wins, old keys and the oldest over the cap are dropped. */
export class Seen {
  private m = new Map<string, number>();
  constructor(private max = SEEN_MAX, private ttlMs = SEEN_TTL_MS, private now: () => number = Date.now) {}
  /** true if the key is new (and now remembered). */
  add(key: string): boolean {
    const t = this.now();
    const at = this.m.get(key);
    if (at !== undefined && t - at <= this.ttlMs) return false;
    this.m.delete(key); // re-insert at the end
    this.m.set(key, t);
    for (const [k, v] of this.m) { if (t - v > this.ttlMs || this.m.size > this.max) this.m.delete(k); else break; } // insertion order = age order
    return true;
  }
  has(key: string): boolean { const at = this.m.get(key); return at !== undefined && this.now() - at <= this.ttlMs; }
  get size(): number { return this.m.size; }
}
