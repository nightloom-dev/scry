// AC-30: README для судей — разделы §14.1, ссылки внутри репо живые, .env.example без значений.
// Скриншоты (2–4) снимаются на эмуляторе людьми/лидом; пока их нет — тест скриншотов fixme (снять при закрытии M3).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../..');
const readme = existsSync(join(root, 'README.md')) ? readFileSync(join(root, 'README.md'), 'utf8') : '';
const links = [...readme.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] as string).filter((l) => !/^(https?:|#|mailto:)/.test(l));
const shots = links.filter((l) => l.startsWith('docs/screenshots/'));

describe('AC-30 README', () => {
  it.each(['## Quick start for judges', '## Run the app', '## Run the server', '## How CoinGecko API is used', '## How Solana Mobile is used', '## Screenshots'])(
    'есть раздел %s',
    (h) => expect(readme).toContain(h),
  );

  it('ссылка на GitHub Release с APK', () => expect(readme).toMatch(/github\.com\/nightloom-dev\/scry\/releases/));

  it('внутренние ссылки (кроме скриншотов) ведут на существующие файлы', () => {
    const dead = links.filter((l) => !l.startsWith('docs/screenshots/') && !existsSync(join(root, l.split('#')[0] as string)));
    expect(dead).toEqual([]);
  });

  it.fails('2–4 скриншота лежат в docs/screenshots (fixme до M3)', () => {
    expect(shots.length).toBeGreaterThanOrEqual(2);
    expect(shots.length).toBeLessThanOrEqual(4);
    expect(shots.filter((s) => !existsSync(join(root, s)))).toEqual([]);
  });

  it('.env.example — только имена, значения пустые', () => {
    const env = readFileSync(join(root, '.env.example'), 'utf8');
    const vars = env.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
    expect(vars.length).toBeGreaterThan(0);
    expect(vars.filter((l) => !/^[A-Z][A-Z0-9_]*=$/.test(l.trim()))).toEqual([]);
  });
});
