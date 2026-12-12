// AC-0.3: все фикстуры контракта @scry/shared проходят zod-схемы своих маршрутов.
// Имя файла: <routeName>[.<вариант>].json; push.<type>.json — FCM payload.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Push, routes, type RouteName } from '@scry/shared';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '../../packages/shared/fixtures');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('AC-0.3 фикстуры контракта', () => {
  it('фикстуры есть', () => expect(files.length).toBeGreaterThan(20));

  it.each(files)('%s проходит схему', (file) => {
    const data: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const name = file.split('.')[0] as string;
    if (name === 'push') return void Push.parse(data);
    expect(Object.keys(routes)).toContain(name);
    routes[name as RouteName].response.parse(data);
  });

  it('у каждого факта вердикта есть источник', () => {
    for (const f of files.filter((n) => n.startsWith('xrayToken'))) {
      const v = routes.xrayToken.response.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      for (const fact of v.verdict.facts) expect(fact.sources.length).toBeGreaterThan(0);
      expect(v.verdict.computedBy).toBe('SCRY');
    }
  });
});
