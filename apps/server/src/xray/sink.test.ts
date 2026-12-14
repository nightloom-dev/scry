import { describe, expect, it } from 'vitest';
import { Sink } from './sink.js';

describe('Sink partial bookkeeping', () => {
  it('a quiet rule records the skip reason without marking the verdict partial', () => {
    const s = new Sink();
    s.quiet.add('R12');
    s.skip('x', 'R12');
    s.take('failed', 'R12');
    expect([s.partial, s.skips]).toEqual([false, ['x', 'source_failed']]);
    expect(s.marks).toEqual([]);
    s.skip('y', 'R13');
    expect([s.partial, s.marks]).toEqual([true, ['R13']]);
  });
  it('with no quiet rules, or without a rule, a skip marks the verdict partial', () => {
    const a = new Sink(); a.skip('x', 'R12');
    const b = new Sink(); b.quiet.add('R12'); b.skip('x');
    const c = new Sink(); c.take('failed', 'R12');
    expect([a.partial, b.partial, c.partial, a.skips]).toEqual([true, true, true, ['x']]);
    expect([a.marks, b.marks, c.marks]).toEqual([['R12'], ['x'], ['R12']]); // the rule, or the reason when the skip names none
  });
});
