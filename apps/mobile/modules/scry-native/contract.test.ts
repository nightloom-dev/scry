// Architecture invariant: the Kotlin copies of the contract match @scry/shared and src/types.ts.
// Kotlin is read as text (no Gradle needed); a mismatch would silently break the alarm.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTH_HEADER, AlarmPush, Cluster, EntityInput, GuardsResponse, GuardStatus, IncidentAckRequest, INSTALL_HEADER, Level, NoticePush, ResolveQuickRequest, routes, WidgetPush } from '@scry/shared';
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
/** First regex group; an empty match fails the test instead of passing silently. */
const must = (src: string, re: RegExp) => {
  const m = re.exec(src);
  if (!m) throw new Error(`not found: ${re}`);
  return m[1]!;
};
const strings = (s: string) => [...s.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
/** String literals inside `<decl> ... (...)` or `= ...` up to the end of the first parenthesized group. */
const listOf = (src: string, decl: RegExp) => {
  const m = decl.exec(src);
  if (!m) throw new Error(`Kotlin: declaration not found: ${decl}`);
  return strings(m[1]!);
};

describe('Kotlin <-> contract', () => {
  it('IncidentAck: headers and ack actions', () => {
    const src = kt('IncidentAck');
    expect(src.match(/const val INSTALL_HEADER = "([^"]*)"/)?.[1]).toBe(INSTALL_HEADER);
    expect(src.match(/const val AUTH_HEADER = "([^"]*)"/)?.[1]).toBe(AUTH_HEADER);
    const actions = listOf(src, /val ACTIONS = setOf\(([^)]*)\)/);
    expect([...actions].sort()).toEqual([...IncidentAckRequest.shape.action.options].sort());
  });

  it('AlarmPayload: fields = AlarmPush without type/signature/cluster', () => {
    const src = kt('AlarmPayload');
    const fields = [...(/data class AlarmPayload\(([^)]*)\)/.exec(src)?.[1] ?? '').matchAll(/val (\w+):/g)].map((m) => m[1]);
    const skipped = ['type', 'signature', 'cluster']; // the alarm screen shows neither signature (auto-exit tx) nor cluster; type is routing
    const expected = Object.keys(AlarmPush.shape).filter((k) => !skipped.includes(k));
    expect(fields.sort()).toEqual(expected.sort());
    // toExtras carries the same keys
    const extras = strings(/fun toExtras\(\)[\s\S]*?\)\n/.exec(src)?.[0] ?? '').filter((s) => /^[a-zA-Z]+$/.test(s));
    expect(extras.sort()).toEqual(expected.sort());
    // the wire is read by fromMap: keys s("…") / m?.get("…")
    const body = /fun fromMap[\s\S]*?\n {4}}\n/.exec(src)?.[0] ?? '';
    const wire = [...new Set([...body.matchAll(/(?:s|get)\("(\w+)"/g)].map((m) => m[1]))];
    expect(wire.length).toBeGreaterThan(0);
    expect(wire.sort()).toEqual(expected.sort());
  });

  it('AlarmPayload.PUSH_KEYS = required AlarmPush fields without type/signature/cluster', () => {
    const skipped = ['type', 'signature', 'cluster'];
    const push = listOf(kt('AlarmPayload'), /PUSH_KEYS = listOf\(([^)]*)\)/);
    const required = Object.entries(AlarmPush.shape)
      .filter(([k, v]) => !v.isOptional() && !skipped.includes(k))
      .map(([k]) => k);
    expect(push.sort()).toEqual(required.sort());
  });

  it('levelTone (ScryUi): strings = Level; BubbleLogic: fromMap keys = Pin keys', () => {
    const tone = /fun levelTone[\s\S]*?\n}\n/.exec(kt('ScryUi'))?.[0] ?? '';
    expect(strings(tone).sort()).toEqual([...Level.options].sort());
    const src = kt('BubbleLogic');
    const from = /fun fromMap[\s\S]*?\n {2}}\n/.exec(src)?.[0] ?? '';
    const keys = [...new Set([...from.matchAll(/m\["(\w+)"\]/g)].map((x) => x[1]))];
    const pin: Pin = { mint: '', level: null, incidentLevel: 0, symbol: '' };
    expect(keys.sort()).toEqual(Object.keys(pin).sort());
  });

  it('Permissions.KINDS = PERMISSION_KINDS (order too)', () => {
    expect(listOf(kt('Permissions'), /val KINDS = listOf\(([^)]*)\)/)).toEqual([...PERMISSION_KINDS]);
  });

  it('Events(...) = JS subscriptions addListener (index.ts, native.ts)', () => {
    const events = listOf(kt('ScryNativeModule'), /^\s*Events\(([^)]*)\)/m);
    const js = (f: string) => [...new Set([...text(f).matchAll(/addListener\((?:event: )?'(\w+)'/g)].map((m) => m[1]))];
    expect(events.length).toBeGreaterThan(0);
    expect(js('./index.ts').sort()).toEqual([...events].sort());
    expect(js('./src/native.ts').sort()).toEqual([...events].sort());
    // names in sendEvent/OnStartObserving/OnStopObserving across all .kt are in Events
    let seen = 0;
    for (const f of readdirSync(ktDir).filter((n) => n.endsWith('.kt'))) {
      for (const m of kt(f.slice(0, -3)).matchAll(/(?:sendEvent|OnStartObserving|OnStopObserving)\("(\w+)"/g)) {
        seen++;
        expect(events, `${f}: event ${m[1]}`).toContain(m[1]);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('event payloads: onPushToken {token}, onBubble ← BubbleEvent', () => {
    expect(kt('ScryNativeModule')).toMatch(/onPushToken", mapOf\("token" to it\)/);
    expect(text('./src/native.ts')).toMatch(/'onPushToken', cb: \(e: \{ token: string \}\)/);
    const kot = [...kt('BubbleService').matchAll(/emit\?\.invoke\(mapOf\("type" to "(\w+)"(?:, "(\w+)" to \w+)?\)\)/g)].map((m) => `${m[1]}:${m[2] ?? ''}`);
    const ev = must(text('./src/types.ts'), /type BubbleEvent =([^\n]*)/);
    const js = [...ev.matchAll(/\{ type: '(\w+)'(?:; (\w+): string)? \}/g)].map((m) => `${m[1]}:${m[2] ?? ''}`);
    expect(js.length).toBe(2);
    expect(kot.sort()).toEqual(js.sort());
  });

  it('setSession: ScryNativeModule and Session.kt keys = SessionInput', () => {
    const probe: Required<SessionInput> = { apiBase: '', installToken: '', jwt: '', locale: '' };
    const expected = Object.keys(probe).sort();
    const uniq = (xs: string[]) => [...new Set(xs)].sort();
    const mod = kt('ScryNativeModule');
    expect(uniq([...mod.matchAll(/\bs\["(\w+)"\]/g)].map((m) => m[1]!))).toEqual(expected);
    const ses = kt('Session');
    expect(uniq([...ses.matchAll(/putString\("(\w+)"/g)].map((m) => m[1]!))).toEqual(expected);
    expect(uniq([...ses.matchAll(/getString\("(\w+)"/g)].map((m) => m[1]!))).toEqual(expected);
  });

  it('ClipboardLogic.source: values ⊂ LaunchSource', () => {
    const fn = must(kt('ClipboardLogic'), /fun source\(([^\n]*)/);
    const values = [...fn.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
    expect(values).toEqual(expect.arrayContaining(['tile', 'clipboard', 'process_text']));
    for (const v of values) expect(LAUNCH_SOURCES as readonly string[]).toContain(v);
  });

  it('LaunchParser: source ⊂ LaunchSource, keys ⊂ LaunchPayload, entity ⊂ EntityInput', () => {
    const src = kt('LaunchParser');
    const sources = new Set([...src.matchAll(/"source" to "(\w+)"/g)].map((m) => m[1]!));
    expect(sources.size).toBeGreaterThan(0);
    for (const s of sources) expect(LAUNCH_SOURCES as readonly string[]).toContain(s);
    const probe: Required<LaunchPayload> = { source: 'deeplink', text: '', imageUri: '', screen: { texts: [], capturedAt: 0 }, entity: { kind: 'ticker', symbol: '' } };
    const keys = new Set([...src.matchAll(/"(\w+)" to /g)].map((m) => m[1]!));
    for (const k of ['source', 'text', 'imageUri', 'entity']) expect(keys).toContain(k);
    const payloadKeys = Object.keys(probe);
    const entity = must(src, /val entity = when \{([\s\S]*?)\n {4}\}/);
    for (const k of src.replace(entity, '').matchAll(/"(\w+)" to /g)) expect(payloadKeys).toContain(k[1]);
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
    expect(AlarmPush.shape.status.options).toContain(must(src, /^[^/\n]*status == "(\w+)"/m));
  });

  it('NoticeLogic: type, required keys, level/style/exit/drill values and channels = NoticePush', () => {
    const src = kt('NoticeLogic');
    expect(must(src, /const val TYPE = "(\w+)"/)).toBe(NoticePush.shape.type.value);
    const required = Object.entries(NoticePush.shape)
      .filter(([k, v]) => k !== 'type' && !v.isOptional())
      .map(([k]) => k);
    expect(listOf(src, /PUSH_KEYS = listOf\(([^)]*)\)/).sort()).toEqual(required.sort());
    expect(listOf(src, /val LEVELS = listOf\(([^)]*)\)/)).toEqual([...NoticePush.shape.level.options]);
    expect(listOf(src, /val FLAGS = listOf\(([^)]*)\)/)).toEqual([...NoticePush.shape.drill.options]);
    expect(NoticePush.shape.exit.options).toEqual(NoticePush.shape.drill.options);
    // styles: wire values of the NoticeStyle enum
    const styles = [...src.matchAll(/^\s+(?:QUIET|HEADSUP)\("(\w+)", "scry_\w+"\)/gm)].map((m) => m[1]);
    expect(styles.sort()).toEqual([...NoticePush.shape.style.options].sort());
    // fromPush reads the optional detail field and the required fields by their wire keys
    const body = /fun fromPush[\s\S]*?\n {4}}\n/.exec(src)?.[0] ?? '';
    const wire = new Set([...body.matchAll(/data\["(\w+)"\]/g)].map((m) => m[1]!));
    for (const k of ['type', 'incidentId', 'style', 'symbol', 'reason', 'detail', 'exit']) expect(wire.has(k), k).toBe(true);
  });

  it('IncidentAck: path = routes.incidentAck.path', () => {
    const url = must(kt('IncidentAck'), /trimEnd\('\/'\)\}(\/v1\/[^"]*)"/);
    expect(url.replace('$id', ':id')).toBe(routes.incidentAck.path);
  });

  it('ScryOverlay: getMainComponentName = registerComponent in overlay-entry.tsx', () => {
    const k = must(kt('OverlayActivity'), /getMainComponentName\(\) = "(\w+)"/);
    expect(must(text('../../src/overlay-entry.tsx'), /registerComponent\('(\w+)'/)).toBe(k);
  });

  it('meta: every .kt with sendEvent(/Events(/fromMap/getString("…") is checked via kt(...) or listed in the exceptions', () => {
    // Exceptions: file, reason. A new copy of the contract means a new case above, not an entry here.
    const exempt: Record<string, string> = {
      IncomingAlarmActivity: 'only calls AlarmPayload.fromMap, has no contract literals of its own',
      ScryWidgetProvider: 'getString("…") reads the widget internal prefs, not the contract; WidgetLogic parses the wire',
    };
    const self = text('./contract.test.ts');
    const read = new Set([...self.replace(/\/\/.*$/gm, '').matchAll(/\bkt\('(\w+)'\)/g)].map((m) => m[1]));
    const files = readdirSync(ktDir).filter((f) => f.endsWith('.kt')).map((f) => f.slice(0, -3));
    expect(files.length).toBeGreaterThan(0);
    const risky = files.filter((f) => /sendEvent\(|Events\(|fromMap|getString\("|emit\?\.invoke\(mapOf\(/.test(kt(f)));
    expect(risky).toContain('ScryNativeModule');
    for (const f of risky) {
      expect(read.has(f) || f in exempt, `${f}.kt: no kt('${f}') check and not in the exceptions`).toBe(true);
    }
    for (const f of Object.keys(exempt)) expect(risky, `exception ${f} is stale`).toContain(f);
  });

  it('Widget: WidgetPush (type, keys), path and clusters GET /v1/guards', () => {
    const logic = kt('WidgetLogic');
    expect(must(logic, /const val PUSH_TYPE = "(\w+)"/)).toBe(WidgetPush.shape.type.value);
    const keys = Object.keys(WidgetPush.shape).filter((k) => k !== 'type');
    // fromPush reads exactly these wire keys
    const body = /fun fromPush[\s\S]*?\n {2}}\n/.exec(logic)?.[0] ?? '';
    const wire = [...new Set([...body.matchAll(/data\["(\w+)"\]/g)].map((m) => m[1]!))];
    expect(wire.sort()).toEqual(['type', ...keys].sort());
    expect(must(logic, /const val GUARDS_PATH = "([^"]*)"/)).toBe(routes.guards.path);
    expect(listOf(logic, /val CLUSTERS = listOf\(([^)]*)\)/)).toEqual([...Cluster.options]);
    // GuardsResponse: the fields Kotlin parses and the ARMED status
    expect([must(logic, /val GUARDS = Regex\("{4}(\w+)"/), must(logic, /val HEARTBEAT = Regex\("{4}(\w+)"/)].sort()).toEqual(Object.keys(GuardsResponse.shape).sort());
    expect(GuardStatus.options).toContain(must(logic, /"status"\\s\*:\\s\*"(\w+)"/));
  });

  it('AssistChips: resolve/quick — path, entity limit, levels', () => {
    const src = kt('AssistChips');
    expect(src.match(/const val PATH = "([^"]*)"/)?.[1]).toBe(routes.resolveQuick.path);
    const max = Number(src.match(/const val MAX_ENTITIES = (\d+)/)?.[1]);
    const req = (n: number) => ResolveQuickRequest.safeParse({ entities: Array.from({ length: n }, () => ({ kind: 'ticker', symbol: 'A' })) }).success;
    expect([req(max), req(max + 1)]).toEqual([true, false]);
    expect(listOf(src, /val LEVELS = listOf\(([^)]*)\)/)).toEqual([...Level.options]);
  });
});
