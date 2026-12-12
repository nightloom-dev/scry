// Арх-инвариант: Kotlin-копии контракта совпадают с @scry/shared и src/types.ts.
// Kotlin читается как текст (Gradle не нужен); расхождение молча ломает тревогу.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTH_HEADER, AlarmPush, IncidentAckRequest, INSTALL_HEADER, Level } from '@scry/shared';
import { PERMISSION_KINDS, type Pin } from './src/types';

const kt = (f: string) =>
  readFileSync(new URL(`./android/src/main/java/dev/nightloom/scrynative/${f}.kt`, import.meta.url), 'utf8');

const strings = (s: string) => [...s.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
/** Строковые литералы внутри `<decl> ... (...)` или `= ...` до конца первой скобочной группы. */
const listOf = (src: string, decl: RegExp) => {
  const m = decl.exec(src);
  if (!m) throw new Error(`Kotlin: объявление не найдено: ${decl}`);
  return strings(m[1]!);
};

describe('Kotlin ↔ контракт', () => {
  it('IncidentAck: заголовки и действия ack', () => {
    const src = kt('IncidentAck');
    expect(src.match(/const val INSTALL_HEADER = "([^"]*)"/)?.[1]).toBe(INSTALL_HEADER);
    expect(src.match(/const val AUTH_HEADER = "([^"]*)"/)?.[1]).toBe(AUTH_HEADER);
    const actions = listOf(src, /val ACTIONS = setOf\(([^)]*)\)/);
    expect([...actions].sort()).toEqual([...IncidentAckRequest.shape.action.options].sort());
  });

  it('AlarmPayload: поля = AlarmPush без type/signature/cluster', () => {
    const src = kt('AlarmPayload');
    const fields = [...(/data class AlarmPayload\(([^)]*)\)/.exec(src)?.[1] ?? '').matchAll(/val (\w+):/g)].map((m) => m[1]);
    const skipped = ['type', 'signature', 'cluster']; // signature (tx авто-выхода) и cluster экран тревоги не показывает, §4.10 п.3; type — маршрутизация
    const expected = Object.keys(AlarmPush.shape).filter((k) => !skipped.includes(k));
    expect(fields.sort()).toEqual(expected.sort());
    // toExtras несёт те же ключи
    const extras = strings(/fun toExtras\(\)[\s\S]*?\)\n/.exec(src)?.[0] ?? '').filter((s) => /^[a-zA-Z]+$/.test(s));
    expect(extras.sort()).toEqual(expected.sort());
    // провод читает fromMap: ключи s("…") / m?.get("…")
    const body = /fun fromMap[\s\S]*?\n {4}}\n/.exec(src)?.[0] ?? '';
    const wire = [...new Set([...body.matchAll(/(?:s|get)\("(\w+)"/g)].map((m) => m[1]))];
    expect(wire.length).toBeGreaterThan(0);
    expect(wire.sort()).toEqual(expected.sort());
  });

  it('AlarmPayload.PUSH_KEYS = обязательные поля AlarmPush без type/signature/cluster', () => {
    const skipped = ['type', 'signature', 'cluster'];
    const push = listOf(kt('AlarmPayload'), /PUSH_KEYS = listOf\(([^)]*)\)/);
    const required = Object.entries(AlarmPush.shape)
      .filter(([k, v]) => !v.isOptional() && !skipped.includes(k))
      .map(([k]) => k);
    expect(push.sort()).toEqual(required.sort());
  });

  it('BubbleLogic: строки ringColor = Level, ключи fromMap = ключи Pin', () => {
    const src = kt('BubbleLogic');
    const body = /fun ringColor[\s\S]*?\n {2}}\n/.exec(src)?.[0] ?? '';
    expect(strings(body).sort()).toEqual([...Level.options].sort());
    const from = /fun fromMap[\s\S]*?\n {2}}\n/.exec(src)?.[0] ?? '';
    const keys = [...new Set([...from.matchAll(/m\["(\w+)"\]/g)].map((x) => x[1]))];
    const pin: Pin = { mint: '', level: null, incidentLevel: 0, symbol: '' };
    expect(keys.sort()).toEqual(Object.keys(pin).sort());
  });

  it('Permissions.KINDS = PERMISSION_KINDS (порядок тоже)', () => {
    expect(listOf(kt('Permissions'), /val KINDS = listOf\(([^)]*)\)/)).toEqual([...PERMISSION_KINDS]);
  });
});
