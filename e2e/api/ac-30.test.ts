// The README for judges has the required sections and working in-repo links; .env.example holds no values.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../..');
const readme = existsSync(join(root, 'README.md')) ? readFileSync(join(root, 'README.md'), 'utf8') : '';
const links = [...readme.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] as string).filter((l) => !/^(https?:|#|mailto:)/.test(l));
const shots = links.filter((l) => l.startsWith('docs/screenshots/'));

describe('README for judges', () => {
  it.each(['## Quick start for judges', '## Run the app', '## Run the server', '## How CoinGecko API is used', '## How Solana Mobile is used', '## Screenshots'])(
    'has section %s',
    (h) => expect(readme).toContain(h),
  );

  it('links to the GitHub Release with the APK', () => expect(readme).toMatch(/github\.com\/nightloom-dev\/scry\/releases/));

  it('in-repo links (except screenshots) point to existing files', () => {
    const dead = links.filter((l) => !l.startsWith('docs/screenshots/') && !existsSync(join(root, l.split('#')[0] as string)));
    expect(dead).toEqual([]);
  });

  it('2 to 4 screenshots exist in docs/screenshots', () => {
    expect(shots.length).toBeGreaterThanOrEqual(2);
    expect(shots.length).toBeLessThanOrEqual(4);
    expect(shots.filter((s) => !existsSync(join(root, s)))).toEqual([]);
  });

  it('.env.example has names only, with empty values', () => {
    const env = readFileSync(join(root, '.env.example'), 'utf8');
    const vars = env.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
    expect(vars.length).toBeGreaterThan(0);
    expect(vars.filter((l) => !/^[A-Z][A-Z0-9_]*=$/.test(l.trim()))).toEqual([]);
  });
});
