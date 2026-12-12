import { ExitPrepareRequest } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { exitIncidentBody, parseExitParams } from './exit';

const W = '11111111111111111111111111111111';

describe('parseExitParams', () => {
  it('принимает 50 и 100', () => {
    expect(parseExitParams('test-1', '50')).toEqual({ incidentId: 'test-1', pct: 50 });
    expect(parseExitParams(['a', 'b'], ' 100 ')).toEqual({ incidentId: 'a', pct: 100 });
  });
  it('отказ: нет incident, чужой pct, мусор', () => {
    for (const pct of [undefined, '', '0', '25', '101', '50.5', '5e1', '-50', 'abc']) expect(parseExitParams('x', pct)).toBeNull();
    expect(parseExitParams(undefined, '50')).toBeNull();
    expect(parseExitParams('  ', '50')).toBeNull();
  });
});

describe('exitIncidentBody', () => {
  it('проходит схему контракта', () => {
    const b = exitIncidentBody('inc-1', 50, 'devnet', W);
    expect(ExitPrepareRequest.parse(b)).toEqual(b);
  });
});
