import { ExitPrepareRequest } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../../lib/api/client';
import { en } from '../../../lib/i18n/en';
import { exitErrorKey, exitIncidentBody, exitLockIds, parseExitParams } from './exit';

const W = '11111111111111111111111111111111';

describe('parseExitParams', () => {
  it('accepts 50 and 100', () => {
    expect(parseExitParams('test-1', '50')).toEqual({ incidentId: 'test-1', pct: 50 });
    expect(parseExitParams(['a', 'b'], ' 100 ')).toEqual({ incidentId: 'a', pct: 100 });
  });
  it('refuses: no incident, unsupported pct, garbage', () => {
    for (const pct of [undefined, '', '0', '25', '101', '50.5', '5e1', '-50', 'abc']) expect(parseExitParams('x', pct)).toBeNull();
    expect(parseExitParams(undefined, '50')).toBeNull();
    expect(parseExitParams('  ', '50')).toBeNull();
    for (const id of ['a'.repeat(129), 'a b', ' a', 'a/b', '../x', 'a?b']) expect(parseExitParams(id, '50')).toBeNull();
    for (const id of ['inc_1', 'test-1700000000000', '3f2b8c1e-0a4d-4e7b-9c11-5d6e7f809a1b']) expect(parseExitParams(id, '50')?.incidentId).toBe(id);
  });
});

describe('exitIncidentBody', () => {
  it('passes the contract schema', () => {
    const b = exitIncidentBody('inc-1', 50, 'devnet', W);
    expect(ExitPrepareRequest.parse(b)).toEqual(b);
  });
});

describe('exitLockIds', () => {
  it('one key per exit for an incident', () => {
    expect(exitLockIds('i1')).toEqual(['exit:i1']);
  });
});

describe('exitErrorKey', () => {
  it('server codes -> error.<code>, anything else -> exit.error; keys exist in en', () => {
    for (const code of ['nothing_to_sell', 'pool_not_found', 'amount_too_small', 'no_liquidity', 'guard_account_mismatch', 'no_protected_positions', 'not_found', 'rpc_unavailable']) {
      const k = exitErrorKey(new ApiClientError(code, 'x', 400));
      expect([k, k in en]).toEqual([`error.${code}`, true]);
    }
    expect(exitErrorKey(new ApiClientError('weird', 'x', 500))).toBe('exit.error');
    expect(exitErrorKey(new Error('net'))).toBe('exit.error');
  });
});
