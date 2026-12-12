import { ArmParams, GuardPrepareResponse, GuardsResponse, routes } from '@scry/shared';
import guardsFx from '@scry/shared/fixtures/guards.json';
import cancelFx from '@scry/shared/fixtures/guardCancelPrepare.json';
import { describe, expect, it } from 'vitest';
import { LOCK_TTL_MS } from '../../wallet/util/sign-lock';
import { signLockKey } from '../../wallet/util/sign-lock';
import { DEFAULT_ARM } from '../../trade/util/trade';
import { armBody, canCancel, clampFloor, nextFloor, exitAllBody, FLOOR_MAX, FLOOR_MIN, guardLockId, hasProtected, lockedIds, STATUS_VIEW, stepFloor } from './guard';

const W = '11111111111111111111111111111111';
const guards = GuardsResponse.parse(guardsFx).guards;

describe('порог 15-60', () => {
  it('clamp и шаг не выходят за границы', () => {
    expect(clampFloor(5)).toBe(FLOOR_MIN);
    expect(clampFloor(99)).toBe(FLOOR_MAX);
    expect(clampFloor(30.4)).toBe(30);
    expect(clampFloor(NaN)).toBe(30);
    expect(stepFloor(15, -1)).toBe(15);
    expect(stepFloor(60, 1)).toBe(60);
    expect(stepFloor(30, 1)).toBe(35);
  });
});

describe('статусы', () => {
  it('у каждого статуса контракта свой вид: текст, иконка и цвет различаются', () => {
    const statuses = ['ARMED', 'NEEDS_RESIGN', 'CALL_ONLY', 'EXECUTED', 'CANCELLED'] as const;
    for (const s of statuses) expect(STATUS_VIEW[s].labelKey).toBe(`guard.status.${s}`);
    expect(new Set(statuses.map((s) => STATUS_VIEW[s].icon)).size).toBe(5);
    expect(new Set(statuses.map((s) => STATUS_VIEW[s].color.light)).size).toBeGreaterThanOrEqual(4);
  });
  it('отмена только живого Guard; exit-all — если есть защищённые', () => {
    expect(guards.map(canCancel)).toEqual([true]);
    expect(canCancel({ status: 'CALL_ONLY' })).toBe(false);
    expect(hasProtected(guards)).toBe(true);
    expect(hasProtected([{ status: 'EXECUTED' }, { status: 'CALL_ONLY' }])).toBe(false);
  });
});

describe('запросы', () => {
  it('guardPrepare валиден по схеме контракта, порог зажат', () => {
    const body = armBody(guards[0]!.mint, 'devnet', W, { floorPct: 80, stageB: true, sensitivity: 'combat' });
    expect(body.params.floorPct).toBe(60);
    expect(routes.guardPrepare.body.safeParse(body).success).toBe(true);
    expect(ArmParams.safeParse(guards[0]!.params).success).toBe(true);
  });
  it('exit all — kind=all, 100%, валиден по схеме', () => {
    const body = exitAllBody('mainnet', W);
    expect(body.target).toEqual({ kind: 'all' });
    expect(routes.exitPrepare.body.safeParse(body).success).toBe(true);
  });
  it('отмена: фикстура — один tx purpose=cancel', () => {
    expect(GuardPrepareResponse.parse(cancelFx).bundle.transactions.map((x) => x.purpose)).toEqual(['cancel']);
  });
});

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe('доступность', () => {
  it('иконка статуса даёт контраст >=3:1 с плашкой в обеих темах', () => {
    for (const v of Object.values(STATUS_VIEW)) for (const th of ['light', 'dark'] as const) expect(contrast(v.color[th], v.bg[th])).toBeGreaterThanOrEqual(3);
  });
});

describe('lockedIds', () => {
  const at = 1000;
  const locks = { [guardLockId('a')]: { signatures: [], at, tag: 'ARMED' }, [guardLockId('b')]: { signatures: [], at, tag: 'ARMED' } };
  it('ключ Guard — отдельное пространство имён рядом с mint', () => {
    expect(guardLockId('a')).toBe('guard:a');
    expect(signLockKey('devnet', guardLockId('a'))).toEqual(['sign-lock', 'devnet', 'guard:a']);
  });
  it('блок, пока статус в списке не сменился', () => {
    expect([...lockedIds(locks, [{ id: 'a', status: 'ARMED' }, { id: 'b', status: 'EXECUTED' }], at + 1)]).toEqual(['a']);
    expect(lockedIds(locks, [{ id: 'a', status: 'CANCELLED' }], at + 1).size).toBe(0);
  });
  it('по истечении TTL блок снимается; без замка и чужие Guard свободны', () => {
    expect(lockedIds(locks, [{ id: 'a', status: 'ARMED' }], at + LOCK_TTL_MS - 1).size).toBe(1);
    expect(lockedIds(locks, [{ id: 'a', status: 'ARMED' }], at + LOCK_TTL_MS).size).toBe(0);
    expect(lockedIds(locks, [{ id: 'z', status: 'ARMED' }], at + 1).size).toBe(0);
  });
  it('замок без тега держит при любом статусе', () => {
    expect(lockedIds({ [guardLockId('a')]: { signatures: ['s'], at } }, [{ id: 'a', status: 'CANCELLED' }], at + 1).size).toBe(1);
  });
});

describe('floor Auto (ADR-0008)', () => {
  it('тело prepare: null по умолчанию, число после ручного выбора, снова null после Auto', () => {
    expect(armBody('m', 'devnet', W, DEFAULT_ARM).params.floorPct).toBeNull();
    const manual = { ...DEFAULT_ARM, floorPct: nextFloor(DEFAULT_ARM.floorPct, 27, -1) };
    expect(armBody('m', 'devnet', W, manual).params.floorPct).toBe(22);
    expect(armBody('m', 'devnet', W, { ...manual, floorPct: null }).params.floorPct).toBeNull();
  });
  it('первый шаг от итога сервера, иначе от 30; дальше от числа', () => {
    expect(nextFloor(null, 27, 1)).toBe(32);
    expect(nextFloor(null, undefined, 1)).toBe(35);
    expect(nextFloor(null, undefined, -1)).toBe(25);
    expect(nextFloor(25, 27, -1)).toBe(20);
    expect(nextFloor(60, null, 1)).toBe(60);
  });
});
