import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ed25519Key, loadConfig } from './config.js';

const base = { DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x' };

describe('JSON variables (CG_DEX_IDS, DEVNET_DAMM_POOLS)', () => {
  it('accepts a valid JSON value and leaves an empty or missing one undefined', () => {
    const c = loadConfig({ ...base, CG_DEX_IDS: '{"pumpswap":"p"}', DEVNET_DAMM_POOLS: '{"mintA":"poolA"}' });
    expect(c.CG_DEX_IDS).toEqual({ pumpswap: 'p' });
    expect(c.DEVNET_DAMM_POOLS).toEqual({ mintA: 'poolA' });
    const e = loadConfig({ ...base, CG_DEX_IDS: '', DEVNET_DAMM_POOLS: '' });
    expect([e.CG_DEX_IDS, e.DEVNET_DAMM_POOLS]).toEqual([undefined, undefined]);
  });
  it.each(['CG_DEX_IDS', 'DEVNET_DAMM_POOLS'])('%s: not JSON fails naming the variable only, never the value', (name) => {
    expect(() => loadConfig({ ...base, [name]: 'secret-not-json' })).toThrow(`invalid config: ${name}`);
    expect(() => loadConfig({ ...base, [name]: 'secret-not-json' })).not.toThrow(/secret-not-json/);
  });
  it('rejects JSON of the wrong shape', () => {
    expect(() => loadConfig({ ...base, CG_DEX_IDS: '{"other":"x"}' })).toThrow('invalid config: CG_DEX_IDS');
    expect(() => loadConfig({ ...base, CG_DEX_IDS: '[]' })).toThrow('invalid config: CG_DEX_IDS');
    expect(() => loadConfig({ ...base, DEVNET_DAMM_POOLS: '{"m":1}' })).toThrow('invalid config: DEVNET_DAMM_POOLS.m');
  });
});

describe('ed25519Key', () => {
  const pem = (type: 'ed25519' | 'x25519') =>
    (type === 'ed25519' ? generateKeyPairSync('ed25519') : generateKeyPairSync('x25519')).privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString();
  it('accepts an Ed25519 PEM, also with "\\n" escapes', () => {
    expect(ed25519Key('K', pem('ed25519')).asymmetricKeyType).toBe('ed25519');
    expect(ed25519Key('K', pem('ed25519').trim().replaceAll('\n', '\\n')).asymmetricKeyType).toBe('ed25519');
  });
  it('rejects garbage and other key types naming the variable, never the key', () => {
    const garbage = `-----BEGIN ${'PRIVATE'} KEY-----\nSECRETBYTES\n-----END ${'PRIVATE'} KEY-----`; // split marker: a fake, kept out of secret scanners
    for (const bad of [garbage, pem('x25519')]) {
      const run = () => ed25519Key('JWT_PRIVATE_KEY', bad);
      expect(run).toThrow('invalid config: JWT_PRIVATE_KEY must be an Ed25519 PKCS8 PEM key');
      expect(run).not.toThrow(/SECRETBYTES|BEGIN/);
    }
  });
});
