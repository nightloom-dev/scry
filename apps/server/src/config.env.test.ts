import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONFIG_KEYS } from './config.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const listed = new Set([...read('../../../infra/.env.example').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));

// read by the server, deliberately not substituted in docker-compose.yml (see the comments in infra/.env.example)
const NOT_FORWARDED = new Set(['PORT', 'HOST', 'TRUST_PROXY', 'RECEIPT_BASE_URL', 'DRILL_PACKS_DIR']);

describe('infra/.env.example', () => {
  it('lists every variable config.ts reads', () => {
    expect(CONFIG_KEYS.filter((k) => !listed.has(k))).toEqual([]);
  });
  it('lists every ${NAME} that docker-compose.yml substitutes', () => {
    const used = [...read('../../../infra/docker-compose.yml').matchAll(/(?<!\$)\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]);
    expect(used.filter((k) => !listed.has(k ?? ''))).toEqual([]);
  });
  it('compose forwards every config variable except NOT_FORWARDED, secrets only to the right service', () => {
    const compose = read('../../../infra/docker-compose.yml');
    const has = (text: string, name: string) => new RegExp(`\\$\\{${name}[}:]`).test(text);
    expect(CONFIG_KEYS.filter((k) => !NOT_FORWARDED.has(k) && !has(compose, k))).toEqual([]);
    expect(has(compose, 'DRILL_PACK') && has(compose, 'DRILL_PACKS_DIR')).toBe(false); // name boundary: DRILL_PACK is not DRILL_PACKS_DIR
    expectSecretsPerService(compose);
  });
  it('the per-service check fails when a worker key moves into api', () => {
    const compose = read('../../../infra/docker-compose.yml');
    const moved = compose.replace('      KEEPER_KEYPAIR: ${KEEPER_KEYPAIR:-}\n', '').replace('    environment:\n      <<: *app-env\n      # api-only', '    environment:\n      <<: *app-env\n      KEEPER_KEYPAIR: ${KEEPER_KEYPAIR:-}\n      # api-only');
    expect(moved).not.toBe(compose);
    expect(() => expectSecretsPerService(moved)).toThrow();
  });
});

/** Services = the two-space-indented keys under `services:`; the shared `x-app-env` block counts as both api and worker. */
function expectSecretsPerService(compose: string): void {
  const [head = '', body = ''] = compose.split(/^services:\n/m);
  const parts = body.split(/^ {2}(?=[a-z][\w-]*:)/m).slice(1);
  const svc = Object.fromEntries(parts.map((b) => [b.slice(0, b.indexOf(':')), b]));
  const shared = head;
  const where = (name: string, needle = `\\$\\{${name}[}:]`) =>
    Object.keys(svc).filter((n) => new RegExp(needle).test(svc[n] ?? '')).concat(new RegExp(needle).test(shared) ? ['(shared)'] : []);
  for (const k of ['KEEPER_KEYPAIR', 'DRILL_AUTHORITY_KEYPAIR', 'FCM_SERVICE_ACCOUNT']) expect(where(k)).toEqual(['worker']);
  expect(where('', '/run/scry-secrets')).toEqual(['worker']);
  for (const k of ['JWT_PRIVATE_KEY', 'JUPITER_API_KEY', 'RECEIPT_SIGNING_KEY']) expect(where(k)).toEqual(['api']);
}
