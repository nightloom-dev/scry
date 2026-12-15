import { ArmParams, GuardPrepareResponse, GuardsResponse, routes } from '@scry/shared';
import guardsFx from '@scry/shared/fixtures/guards.json';
import cancelFx from '@scry/shared/fixtures/guardCancelPrepare.json';
import { describe, expect, it } from 'vitest';
import { LOCK_TTL_MS } from '../../wallet/util/sign-lock';
import { signLockKey } from '../../wallet/util/sign-lock';
import { armDefaults, DEFAULT_ARM } from '../../trade/util/trade';
import { armBody, canCancel, clampFloor, exitAllBody, FLOOR_MAX, FLOOR_MIN, guardLockId, hasProtected, lockedIds } from './guard';

const W = '11111111111111111111111111111111';
const guards = GuardsResponse.parse(guardsFx).guards;

describe('threshold 15-60', () => {
  it('clamp and step stay within bounds', () => {
    expect(clampFloor(5)).toBe(FLOOR_MIN);
    expect(clampFloor(99)).toBe(FLOOR_MAX);
    expect(clampFloor(30.4)).toBe(30);
    expect(clampFloor(NaN)).toBe(30);
  });
});

describe('statuses', () => {
  it('only a live Guard can be cancelled; exit-all if there are protected positions', () => {
    expect(guards.map(canCancel)).toEqual([true]);
    expect(canCancel({ status: 'CALL_ONLY' })).toBe(false);
    expect(hasProtected(guards)).toBe(true);
    expect(hasProtected([{ status: 'EXECUTED' }, { status: 'CALL_ONLY' }])).toBe(false);
  });
});

describe('requests', () => {
  it('guardPrepare is valid against the contract schema, threshold clamped', () => {
    const body = armBody(guards[0]!.mint, 'devnet', W, { floorPct: 80, stageB: true, sensitivity: 'combat' });
    expect(body.params.floorPct).toBe(60);
    expect(routes.guardPrepare.body.safeParse(body).success).toBe(true);
    expect(ArmParams.safeParse(guards[0]!.params).success).toBe(true);
  });
  it('exit all - kind=all, 100%, valid against the schema', () => {
    const body = exitAllBody('mainnet', W);
    expect(body.target).toEqual({ kind: 'all' });
    expect(routes.exitPrepare.body.safeParse(body).success).toBe(true);
  });
  it('cancel: the fixture is one tx with purpose=cancel', () => {
    expect(GuardPrepareResponse.parse(cancelFx).bundle.transactions.map((x) => x.purpose)).toEqual(['cancel']);
  });
});

describe('lockedIds', () => {
  const at = 1000;
  const locks = { [guardLockId('a')]: { signatures: [], at, tag: 'ARMED' }, [guardLockId('b')]: { signatures: [], at, tag: 'ARMED' } };
  it('the guard: prefix keeps Guard lock keys apart from mint keys', () => {
    expect(guardLockId('a')).toBe('guard:a');
    expect(signLockKey('devnet', guardLockId('a'))).toEqual(['sign-lock', 'devnet', 'guard:a']);
  });
  it('blocked until the list status changes', () => {
    expect([...lockedIds(locks, [{ id: 'a', status: 'ARMED' }, { id: 'b', status: 'EXECUTED' }], at + 1)]).toEqual(['a']);
    expect(lockedIds(locks, [{ id: 'a', status: 'CANCELLED' }], at + 1).size).toBe(0);
  });
  it('block lifts after the TTL; a Guard without a lock is free', () => {
    expect(lockedIds(locks, [{ id: 'a', status: 'ARMED' }], at + LOCK_TTL_MS - 1).size).toBe(1);
    expect(lockedIds(locks, [{ id: 'a', status: 'ARMED' }], at + LOCK_TTL_MS).size).toBe(0);
    expect(lockedIds(locks, [{ id: 'z', status: 'ARMED' }], at + 1).size).toBe(0);
  });
  it('a lock without a tag holds for any status', () => {
    expect(lockedIds({ [guardLockId('a')]: { signatures: ['s'], at } }, [{ id: 'a', status: 'CANCELLED' }], at + 1).size).toBe(1);
  });
});

describe('floor Auto (ADR-0008)', () => {
  it('prepare body: null by default, a number after manual choice, null again after Auto', () => {
    expect(armBody('m', 'devnet', W, DEFAULT_ARM).params.floorPct).toBeNull();
    const manual = { ...DEFAULT_ARM, floorPct: 22 };
    expect(armBody('m', 'devnet', W, manual).params.floorPct).toBe(22);
    expect(armBody('m', 'devnet', W, { ...manual, floorPct: null }).params.floorPct).toBeNull();
  });
});

describe('armDefaults', () => {
  it('sensitivity from settings, Auto threshold, Stage B as in DEFAULT_ARM', () => {
    expect(armDefaults('combat')).toEqual({ ...DEFAULT_ARM, sensitivity: 'combat' });
    expect(armDefaults('quiet').floorPct).toBeNull();
  });
});
