import { describe, expect, it } from 'vitest';
import { rwaLog } from './compose.js';

describe('rwaLog', () => {
  it('calls info on the logger itself (a pino method breaks when detached)', () => {
    const seen: string[] = [];
    const log = { tag: 'L', info(this: { tag: string }, _o: object, m: string) { seen.push(this.tag + m); }, warn() { seen.push('warn'); } };
    rwaLog(log).info({}, 'x');
    expect(seen).toEqual(['Lx']);
  });
  it('falls back to warn without info', () => {
    const seen: string[] = [];
    rwaLog({ warn: (_o, m) => { seen.push(m); } }).info({}, 'y');
    expect(seen).toEqual(['y']);
  });
});
