import { Sensitivity } from '@scry/shared';
import { COMBAT_EXECUTES_AT_L2, DEDUPE_MS, ESCALATION, PIN_MAX_ACTION, PIN_MAX_LEVEL, type Action } from './detector.config.js';

export const ACTION_RANK: Record<Action, number> = { bubble: 0, silent: 1, headsup: 2, call: 3, call_autoexit: 4 };

/** The escalation matrix, then the watch mode: `pin` stays at heads-up and level 2; auto-exit only for an `auto` watch with status ARMED. */
export function decideAction(level: 1 | 2 | 3, sensitivity: string, mode: 'auto' | 'call_only' | 'pin', status: string): Action {
  const sens = Sensitivity.safeParse(sensitivity).data ?? 'normal';
  const lvl = mode === 'pin' ? (Math.min(level, PIN_MAX_LEVEL) as 1 | 2) : level;
  let a = ESCALATION[lvl][sens];
  if (a === 'call_autoexit' && lvl === 2 && !COMBAT_EXECUTES_AT_L2) a = 'call';
  if (mode === 'pin' && ACTION_RANK[a] > ACTION_RANK[PIN_MAX_ACTION]) a = PIN_MAX_ACTION;
  if (a === 'call_autoexit' && !(mode === 'auto' && status === 'ARMED')) a = 'call';
  return a;
}

type Entry = { level: number; lastAt: number };
/** One active alarm per (key, signal) within DEDUPE_MS (sliding: every emission renews it). A higher level is an escalation. */
export class AlarmBook {
  private m = new Map<string, Entry>();
  observe(key: string, signal: string, level: number, at: number): 'new' | 'escalate' | 'suppress' {
    const k = `${key}|${signal}`, e = this.m.get(k);
    if (!e || at - e.lastAt >= DEDUPE_MS) { this.m.set(k, { level, lastAt: at }); return 'new'; }
    e.lastAt = at;
    if (level > e.level) { e.level = level; return 'escalate'; }
    return 'suppress';
  }
  /** Restores an entry after a restart (from the incident log). */
  seed(key: string, signal: string, level: number, at: number): void { this.m.set(`${key}|${signal}`, { level, lastAt: at }); }
  forget(key: string): void { for (const k of this.m.keys()) if (k.startsWith(`${key}|`)) this.m.delete(k); }
}
