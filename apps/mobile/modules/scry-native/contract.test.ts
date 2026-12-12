// Арх-инвариант: Kotlin-копии контракта совпадают с @scry/shared и src/types.ts.
// Kotlin читается как текст (Gradle не нужен); расхождение молча ломает тревогу.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTH_HEADER, AlarmPush, EntityInput, IncidentAckRequest, INSTALL_HEADER, Level, routes } from '@scry/shared';
import {
  LAUNCH_SOURCES,
  PERMISSION_KINDS,
  PERMISSION_STATUSES,
  type LaunchPayload,
  type Pin,
  type SessionInput,
} from './src/types';

const ktDir = new URL('./android/src/main/java/dev/nightloom/scrynative/', import.meta.url);
const kt = (f: string) =>
  readFileSync(new URL(`${f}.kt`, ktDir), 'utf8');

const text = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** Первая группа регэкспа; пустое совпадение — падение теста, а не тихий пропуск. */
const must = (src: string, re: RegExp) => {
  const m = re.exec(src);
  if (!m) throw new Error(`не найдено: ${re}`);
  return m[1]!;
};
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

  it('Events(...) = JS-подписки addListener (index.ts, native.ts)', () => {
    const events = strings(must(kt('ScryNativeModule'), /Events\(([^)]*)\)/));
    const js = (f: string) => [...new Set([...text(f).matchAll(/addListener\((?:event: )?'(\w+)'/g)].map((m) => m[1]))];
    expect(events.length).toBeGreaterThan(0);
    expect(js('./index.ts').sort()).toEqual([...events].sort());
    expect(js('./src/native.ts').sort()).toEqual([...events].sort());
  });

  it('setSession: ключи ScryNativeModule и Session.kt = SessionInput', () => {
    const probe: Required<SessionInput> = { apiBase: '', installToken: '', jwt: '', locale: '' };
    const expected = Object.keys(probe).sort();
    const uniq = (xs: string[]) => [...new Set(xs)].sort();
    const mod = kt('ScryNativeModule');
    expect(uniq([...mod.matchAll(/\bs\["(\w+)"\]/g)].map((m) => m[1]!))).toEqual(expected);
    const ses = kt('Session');
    expect(uniq([...ses.matchAll(/putString\("(\w+)"/g)].map((m) => m[1]!))).toEqual(expected);
    expect(uniq([...ses.matchAll(/getString\("(\w+)"/g)].map((m) => m[1]!))).toEqual(expected);
  });

  it('LaunchParser: source ⊂ LaunchSource, ключи ⊂ LaunchPayload, entity ⊂ EntityInput', () => {
    const src = kt('LaunchParser');
    const sources = new Set([...src.matchAll(/"source" to "(\w+)"/g)].map((m) => m[1]!));
    expect(sources.size).toBeGreaterThan(0);
    for (const s of sources) expect(LAUNCH_SOURCES as readonly string[]).toContain(s);
    const probe: Required<LaunchPayload> = { source: 'deeplink', text: '', imageUri: '', screen: { texts: [], capturedAt: 0 }, entity: { kind: 'ticker', symbol: '' } };
    const keys = new Set([...src.matchAll(/"(\w+)" to /g)].map((m) => m[1]!));
    for (const k of ['source', 'text', 'imageUri', 'entity']) expect(keys).toContain(k);
    const payloadKeys = Object.keys(probe);
    for (const m of src.matchAll(/mapOf\("source" to[^)]*\)/g))
      for (const k of m[0].matchAll(/"(\w+)" to /g)) expect(payloadKeys).toContain(k[1]);
    const entity = must(src, /val entity = when \{([\s\S]*?)\n {4}\}/);
    const variants = [...entity.matchAll(/mapOf\("kind" to "(\w+)", "(\w+)" to arg\)/g)];
    expect(variants.length).toBe(2);
    for (const [, kind, key] of variants) {
      const opt = EntityInput.options.find((o) => o.shape.kind.value === kind);
      expect(opt, `EntityInput.kind=${kind}`).toBeDefined();
      expect(Object.keys(opt!.shape)).toContain(key);
    }
  });

  it('Permissions: granted/denied/unavailable = PermissionStatus', () => {
    const src = kt('Permissions');
    const vals = ['GRANTED', 'DENIED', 'UNAVAILABLE'].map((n) => must(src, new RegExp(`const val ${n} = "([^"]*)"`)));
    expect(vals.sort()).toEqual([...PERMISSION_STATUSES].sort());
  });

  it('AlarmPayload: "alarm" = AlarmPush.type, "auto_executed" ∈ AlarmPush.status', () => {
    const src = kt('AlarmPayload');
    expect(must(src, /data\["type"\] == "(\w+)"/)).toBe(AlarmPush.shape.type.value);
    expect(AlarmPush.shape.status.options).toContain(must(src, /status == "(\w+)"/));
  });

  it('IncidentAck: путь = routes.incidentAck.path', () => {
    const url = must(kt('IncidentAck'), /trimEnd\('\/'\)\}(\/v1\/[^"]*)"/);
    expect(url.replace('$id', ':id')).toBe(routes.incidentAck.path);
  });

  it('ScryOverlay: getMainComponentName = registerComponent в overlay-entry.tsx', () => {
    const k = must(kt('OverlayActivity'), /getMainComponentName\(\) = "(\w+)"/);
    expect(must(text('../../src/overlay-entry.tsx'), /registerComponent\('(\w+)'/)).toBe(k);
  });

  it('мета: каждый .kt с sendEvent(/Events(/fromMap/getString("…") сверяется через kt(...) или в исключениях', () => {
    // Исключения: файл, причина. Новая копия контракта = новый кейс выше, а не запись сюда.
    const exempt: Record<string, string> = {
      IncomingAlarmActivity: 'только вызывает AlarmPayload.fromMap, своих литералов контракта нет',
    };
    const self = text('./contract.test.ts');
    const read = new Set([...self.matchAll(/\bkt\('(\w+)'\)/g)].map((m) => m[1]));
    const files = readdirSync(ktDir).filter((f) => f.endsWith('.kt')).map((f) => f.slice(0, -3));
    expect(files.length).toBeGreaterThan(0);
    const risky = files.filter((f) => /sendEvent\(|Events\(|fromMap|getString\("/.test(kt(f)));
    expect(risky).toContain('ScryNativeModule');
    for (const f of risky) {
      expect(read.has(f) || f in exempt, `${f}.kt: нет сверки kt('${f}') и нет в исключениях`).toBe(true);
    }
    for (const f of Object.keys(exempt)) expect(risky, `исключение ${f} устарело`).toContain(f);
  });
});
