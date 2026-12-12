import { ExitPrepareRequest } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { exitIncidentBody, exitLockIds, parseExitParams } from './exit';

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
    for (const id of ['a'.repeat(129), 'a b', ' a', 'a/b', '../x', 'a?b']) expect(parseExitParams(id, '50')).toBeNull();
    for (const id of ['inc_1', 'test-1700000000000', '3f2b8c1e-0a4d-4e7b-9c11-5d6e7f809a1b']) expect(parseExitParams(id, '50')?.incidentId).toBe(id);
  });
});

describe('exitIncidentBody', () => {
  it('проходит схему контракта', () => {
    const b = exitIncidentBody('inc-1', 50, 'devnet', W);
    expect(ExitPrepareRequest.parse(b)).toEqual(b);
  });
});

describe('exitLockIds', () => {
  it('замок на выход и на Guard из refId без дублей', () => {
    expect(exitLockIds('i1')).toEqual(['exit:i1']);
    expect(exitLockIds('i1', { transactions: [{ refId: 'g1' }, {}, { refId: 'g1' }, { refId: 'g2' }] })).toEqual(['exit:i1', 'guard:g1', 'guard:g2']);
  });
});
