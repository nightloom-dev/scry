// Every @scry/shared contract fixture passes the zod schema of its route.
// File name: <routeName>[.<variant>].json; push.<type>.json is an FCM payload.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Push, routes, type RouteName } from '@scry/shared';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '../../packages/shared/fixtures');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('contract fixtures', () => {
  it('fixtures exist', () => expect(files.length).toBeGreaterThan(20));

  it.each(files)('%s passes its schema', (file) => {
    const data: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const name = file.split('.')[0] as string;
    if (name === 'push') return void Push.parse(data);
    expect(Object.keys(routes)).toContain(name);
    routes[name as RouteName].response.parse(data);
  });

  it('every verdict fact has a source', () => {
    for (const f of files.filter((n) => n.startsWith('xrayToken'))) {
      const v = routes.xrayToken.response.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      for (const fact of v.verdict.facts) expect(fact.sources.length).toBeGreaterThan(0);
      expect(v.verdict.computedBy).toBe('SCRY');
    }
  });
});
