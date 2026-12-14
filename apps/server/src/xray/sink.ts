// Fact bookkeeping shared by the fast and the deep verdict: penalties, partial flag, score, level, headline, ordering.
import type { Fact, I18n } from '@scry/shared';
import { ESTABLISHED, LEVEL_CAUTION_BELOW, LEVEL_DANGER_BELOW } from './rules.config.js';

export type SrcRef = { endpoint: string; fetchedAt: string };
export type Params = Record<string, string | number>;
/** A source that arrived (`v`, fetch time `at`), one that failed or was late, or one not asked for (`undefined`). */
export type Got<T> = { v: T; at: string };
export type Slot<T> = Got<T> | 'failed' | undefined;
export const ref = (endpoint: string, at: string): SrcRef[] => [{ endpoint, fetchedAt: at }];

type Add = Omit<Fact, 'title' | 'sources'> & { key: string; params?: Params; detail?: I18n; pts?: number; at?: number | null; sources: SrcRef[] };

export class Sink {
  readonly facts: Fact[] = [];
  partial = false;
  /** An established token: facts of `ESTABLISHED.softRules` are recorded as info without penalty. Set once before any rule runs. */
  established = false;
  /** Rules that cannot change the level of this token: skipping them is logged but does not make the verdict partial. Set once before any rule runs. */
  readonly quiet = new Set<string>();
  /** Why each skip happened (rule or source codes), for the request log only. */
  readonly skips: string[] = [];
  /** What marked the verdict partial: the rule, or the reason when the skip names no rule. For the request log only. */
  readonly marks: string[] = [];
  private readonly meta = new Map<Fact, { pts: number; at: number }>(); // kept off the wire object

  add({ key, params = {}, pts = 0, at = null, ...f }: Add): Fact {
    const soft = this.established && (ESTABLISHED.softRules as readonly string[]).includes(f.rule) && (f.severity === 'warn' || f.severity === 'critical');
    const fact: Fact = { ...f, ...(soft ? { severity: 'info' as const } : {}), title: { key, params } };
    this.facts.push(fact);
    this.meta.set(fact, { pts: soft ? 0 : pts, at: at ?? -Infinity });
    return fact;
  }

  /** A rule could not be evaluated because its source failed, was late or came in an unexpected shape. */
  skip(why = 'rule', rule?: string): void {
    if (!rule || !this.quiet.has(rule)) { this.partial = true; this.marks.push(rule ?? why); }
    this.skips.push(why);
  }

  /** The data of a slot, or null; a failed slot marks the verdict partial unless the rule it serves is quiet. A slot not asked for is null without a mark. */
  take<T>(s: Slot<T>, rule?: string): Got<T> | null {
    if (s === 'failed') this.skip('source_failed', rule);
    return s === undefined || s === 'failed' ? null : s;
  }

  readonly pts = (f: Fact) => this.meta.get(f)?.pts ?? 0;
  get score() { return Math.max(0, 100 - this.facts.reduce((s, f) => s + this.pts(f), 0)); }
  get level(): 'CLEAN' | 'CAUTION' | 'DANGER' {
    const sev = (s: Fact['severity']) => this.facts.some((f) => f.severity === s);
    return sev('critical') || this.score < LEVEL_DANGER_BELOW ? 'DANGER' : this.score < LEVEL_CAUTION_BELOW || sev('warn') ? 'CAUTION' : 'CLEAN';
  }

  /** SPEC 5.5.4: critical first, freshest event first; then by penalty. Facts without a time keep insertion order. */
  sorted(): Fact[] {
    const m = (f: Fact) => this.meta.get(f)!;
    return [...this.facts].sort((a, b) =>
      Number(b.severity === 'critical') - Number(a.severity === 'critical')
      || (a.severity === 'critical' && b.severity === 'critical' ? m(b).at - m(a).at : 0)
      || m(b).pts - m(a).pts);
  }

  get top(): Fact | undefined {
    const s = this.sorted();
    return s.find((f) => f.severity === 'critical') ?? s.find((f) => f.severity === 'warn');
  }
}
