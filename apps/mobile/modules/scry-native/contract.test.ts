// Арх-инвариант: Kotlin-копии контракта совпадают с @scry/shared и src/types.ts.
// Kotlin читается как текст (Gradle не нужен); расхождение молча ломает тревогу.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTH_HEADER, AlarmPush, IncidentAckRequest, INSTALL_HEADER } from '@scry/shared';
import { PERMISSION_KINDS } from './src/types';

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
    const skipped = ['type', 'signature', 'cluster']; // нативу не нужны (тип — маршрутизация, остальное — опционально)
    const expected = Object.keys(AlarmPush.shape).filter((k) => !skipped.includes(k));
    expect(fields.sort()).toEqual(expected.sort());
    // toExtras несёт те же ключи
    const extras = strings(/fun toExtras\(\)[\s\S]*?\)\n/.exec(src)?.[0] ?? '').filter((s) => /^[a-zA-Z]+$/.test(s) && s !== 'String');
    expect(extras.sort()).toEqual(expected.sort());
  });

  it('Permissions.KINDS = PERMISSION_KINDS (порядок тоже)', () => {
    expect(listOf(kt('Permissions'), /val KINDS = listOf\(([^)]*)\)/)).toEqual([...PERMISSION_KINDS]);
  });
});
