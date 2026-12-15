import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { InstallResponse, routes, Session, SiwsInput } from '@scry/shared';
import { getAddressDecoder } from '@solana/kit';
import { createSignInMessage } from '@solana/wallet-standard-util';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { createTestDb } from '../testdb.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const REDIS = process.env.SCRY_TEST_REDIS_URL;
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

type Wallet = { priv: KeyObject; address: string; pub: Uint8Array };
function newWallet(): Wallet {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
  return { priv: privateKey, pub, address: getAddressDecoder().decode(pub) };
}

describe.skipIf(!DB || !REDIS)('auth (Postgres + Redis)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, pg: postgres.Sql, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  const logs: string[] = [];
  const logStream = { write: (m: string) => { logs.push(m); } };
  let clock = new Date();
  let mints: string[] | Error | 'hang' = [];

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    pg = tdb.pg;
    db = drizzle(pg);
    redis = new Redis(REDIS!);
    app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1,
      auth: {
        db, redis, jwtKey: jwt, domain: 'scry.nightloom-dev.com', uri: 'https://scry.nightloom-dev.com', prefix,
        now: () => clock,
        sgtMints: async () => { const m = mints; if (m === 'hang') return new Promise<string[]>(() => {}); if (m instanceof Error) throw m; return m; },
        sgtSignInTimeoutMs: 50,
      },
    }, { logger: { level: 'warn', stream: logStream } });
  });
  afterAll(async () => {
    await app.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop();
    redis.disconnect();
  });

  const installToken = async () => {
    const r = await app.inject({ method: 'POST', url: routes.authInstall.path, payload: { platform: 'android', appVersion: '1.0.0' } });
    expect(r.statusCode).toBe(200);
    return InstallResponse.parse(r.json()).installToken;
  };
  const challenge = async (t: string) => {
    const r = await app.inject({ method: 'GET', url: `${routes.siwsChallenge.path}?cluster=mainnet`, headers: { 'x-install-token': t } });
    expect(r.statusCode).toBe(200);
    return SiwsInput.parse(r.json());
  };
  /** What a wallet's signIn(payload) returns. */
  const walletSignIn = (w: Wallet, input: SiwsInput) => {
    const message = createSignInMessage({ ...input, address: w.address } as never);
    return { account: { address: w.address, publicKey: b64(w.pub) }, signedMessage: b64(message), signature: b64(sign(null, message, w.priv)) };
  };
  const verify = (t: string, input: SiwsInput, output: unknown) =>
    app.inject({ method: 'POST', url: routes.siwsVerify.path, headers: { 'x-install-token': t }, payload: { input, output } });
  const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: routes.authRefresh.path, payload: { refreshToken } });

  it('install -> challenge -> verify -> refresh', async () => {
    clock = new Date();
    mints = ['SgtMint1111111111111111111111111111111111', 'SgtMint2222222222222222222222222222222222'];
    const t = await installToken();
    const input = await challenge(t);
    expect(input).toMatchObject({ domain: 'scry.nightloom-dev.com', uri: 'https://scry.nightloom-dev.com', chainId: 'solana:mainnet' });
    expect(Date.parse(input.expirationTime!) - Date.parse(input.issuedAt)).toBe(5 * 60 * 1000);

    const w = newWallet();
    const r = await verify(t, input, walletSignIn(w, input));
    expect(r.statusCode).toBe(200);
    const s = Session.parse(r.json());
    expect(s.user).toEqual({ address: w.address, sgtMints: mints });
    expect(await pg`select sgt_mint from sgt_claims where wallet = ${w.address}`).toHaveLength(2);

    // an SGT moves to another wallet: the claim follows
    const w2 = newWallet();
    mints = [mints[0]!];
    const i2 = await challenge(t);
    expect((await verify(t, i2, walletSignIn(w2, i2))).statusCode).toBe(200);
    expect((await pg`select wallet from sgt_claims where sgt_mint = ${mints[0]!}`)[0]!.wallet).toBe(w2.address);

    // rotation
    const r2 = await refresh(s.refreshToken);
    expect(r2.statusCode).toBe(200);
    const s2 = Session.parse(r2.json());
    expect(s2.refreshToken).not.toBe(s.refreshToken);
    expect(s2.user.address).toBe(w.address);
    expect(await pg`select refresh_hash from sessions where wallet = ${w.address}`).toHaveLength(2);
    expect(JSON.stringify(await pg`select * from sessions`)).not.toContain(s.refreshToken); // only hashes stored
    // reuse of the rotated token is rejected; the new one still works
    const reuse = await refresh(s.refreshToken);
    expect(reuse.statusCode).toBe(401);
    expect(reuse.json().error.code).toBe('invalid_refresh');
    expect((await refresh(s2.refreshToken)).statusCode).toBe(200);
  });

  it('SIWS verify links the install to the wallet; another wallet on the same install takes it over', async () => {
    clock = new Date();
    const t = await installToken();
    const [w1, w2] = [newWallet(), newWallet()];
    const i1 = await challenge(t);
    expect((await verify(t, i1, walletSignIn(w1, i1))).statusCode).toBe(200);
    expect((await pg`select wallet from installs where install_token = ${t}`)[0]!.wallet).toBe(w1.address);
    const i2 = await challenge(t);
    expect((await verify(t, i2, walletSignIn(w2, i2))).statusCode).toBe(200);
    expect((await pg`select wallet from installs where install_token = ${t}`)[0]!.wallet).toBe(w2.address);
  });

  it('refresh token expires after 30 days', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const s = Session.parse((await verify(t, input, walletSignIn(newWallet(), input))).json());
    clock = new Date(clock.getTime() + 31 * 24 * 3600 * 1000);
    expect((await refresh(s.refreshToken)).statusCode).toBe(401);
  });

  it('requires a known install token', async () => {
    for (const h of [{}, { 'x-install-token': 'nope' }]) {
      const r = await app.inject({ method: 'GET', url: `${routes.siwsChallenge.path}?cluster=mainnet`, headers: h });
      expect(r.statusCode).toBe(401);
      expect(r.json().error.code).toBe('unauthorized');
    }
  });

  it('rejects a wrong signature', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const w = newWallet();
    const out = walletSignIn(w, input);
    out.signature = b64(sign(null, Buffer.from('other message'), w.priv));
    const r = await verify(t, input, out);
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('invalid_signature');
  });

  it('rejects an address that does not match the public key', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const w = newWallet();
    const out = walletSignIn(w, input);
    out.account.address = newWallet().address;
    expect((await verify(t, input, out)).statusCode).toBe(401);
  });

  it('rejects a reused nonce and an unknown nonce', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const out = walletSignIn(newWallet(), input);
    expect((await verify(t, input, out)).statusCode).toBe(200);
    const again = await verify(t, input, out);
    expect(again.statusCode).toBe(401);
    expect(again.json().error.code).toBe('invalid_challenge');
    const forged = { ...input, nonce: 'forged-nonce-123456' };
    expect((await verify(t, forged, walletSignIn(newWallet(), forged))).statusCode).toBe(401);
  });

  it('rejects an expired challenge', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const out = walletSignIn(newWallet(), input);
    clock = new Date(clock.getTime() + 6 * 60 * 1000);
    const r = await verify(t, input, out);
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('invalid_challenge');
  });

  it('503 when the SGT lookup hangs: the sign-in answers within its time limit instead of waiting for the RPC', async () => {
    clock = new Date();
    mints = 'hang';
    const t = await installToken();
    const input = await challenge(t);
    const r = await verify(t, input, walletSignIn(newWallet(), input));
    expect([r.statusCode, r.json().error.code]).toEqual([503, 'rpc_unavailable']);
    expect(logs.join('')).toContain('"errName":"TimeoutError"');
    mints = [];
  });

  it('503 when the SGT lookup fails: nonce is spent, URL with key reaches neither response nor logs', async () => {
    clock = new Date();
    const URL_WITH_KEY = 'https://rpc.example/?api-key=SECRET-KEY-123';
    mints = new Error(`fetch failed ${URL_WITH_KEY}`);
    const t = await installToken();
    const input = await challenge(t);
    const out = walletSignIn(newWallet(), input);
    const r = await verify(t, input, out);
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('rpc_unavailable');
    expect(r.body).not.toContain('SECRET-KEY-123');
    expect(logs.join('')).toContain('sgt lookup failed');
    expect(logs.join('')).not.toContain('SECRET-KEY-123');
    mints = [];
    const again = await verify(t, input, out);
    expect(again.statusCode).toBe(401);
    expect(again.json().error.code).toBe('invalid_challenge');
  });

  it('verifies against the stored challenge, not the client copy', async () => {
    clock = new Date();
    const t = await installToken();
    const base = await challenge(t);
    const w = newWallet();
    const changes: Partial<SiwsInput>[] = [
      { domain: 'evil.example' }, { uri: 'https://evil.example' }, { chainId: 'solana:devnet' },
      { expirationTime: new Date(Date.now() + 3600_000).toISOString() },
    ];
    for (const c of changes) {
      const input = await challenge(t);
      const altered = { ...input, ...c };
      const r = await verify(t, altered, walletSignIn(w, altered)); // valid signature over the altered text
      expect(r.statusCode, JSON.stringify(c)).toBe(401);
      expect(r.json().error.code).toBe('invalid_signature');
    }
    expect((await verify(t, base, walletSignIn(w, base))).statusCode).toBe(200);
  });

  it('two verifies with the same nonce: exactly one succeeds', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const out = walletSignIn(newWallet(), input);
    const rs = await Promise.all([verify(t, input, out), verify(t, input, out)]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 401]);
  });

  it('two refreshes with the same token: exactly one succeeds', async () => {
    clock = new Date();
    const t = await installToken();
    const input = await challenge(t);
    const s = Session.parse((await verify(t, input, walletSignIn(newWallet(), input))).json());
    const rs = await Promise.all([refresh(s.refreshToken), refresh(s.refreshToken)]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 401]);
  });

  it('install is rate limited per client IP (429); trustProxy decides what the IP is', async () => {
    const mk = (trustProxy: boolean) => buildApp({
      pingDb: async () => 1, pingRedis: async () => 1,
      auth: { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix: `${prefix}rl${trustProxy}:`, sgtMints: async () => [] },
    }, { trustProxy });
    const install = (a: FastifyInstance, xff: string) => a.inject({
      method: 'POST', url: routes.authInstall.path, remoteAddress: '10.9.9.9', headers: { 'x-forwarded-for': xff },
      payload: { platform: 'android', appVersion: '1' },
    });
    const trusting = mk(true), plain = mk(false);
    for (let i = 0; i < 30; i++) expect((await install(trusting, '1.1.1.1')).statusCode).toBe(200);
    const limited = await install(trusting, '1.1.1.1');
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('rate_limited');
    expect((await install(trusting, '2.2.2.2')).statusCode).toBe(200); // other client behind the proxy
    // not trusting: forwarded header is ignored, everyone shares the socket address
    for (let i = 0; i < 30; i++) await install(plain, `3.3.3.${i}`);
    expect((await install(plain, '4.4.4.4')).statusCode).toBe(429);
    const ttl = await redis.ttl(`${prefix}rltrue:rl:install:1.1.1.1`);
    expect(ttl).toBeGreaterThan(0);
    await Promise.all([trusting.close(), plain.close()]);
  });

  it('trustProxy as a CIDR string: forwarded client is used only from a trusted peer', async () => {
    const app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1,
      auth: { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix: `${prefix}cidr:`, sgtMints: async () => [] },
    }, { trustProxy: '10.0.0.0/8' });
    const install = (remoteAddress: string, xff: string) => app.inject({
      method: 'POST', url: routes.authInstall.path, remoteAddress, headers: { 'x-forwarded-for': xff },
      payload: { platform: 'android', appVersion: '1' },
    });
    expect((await install('10.1.2.3', '1.1.1.1')).statusCode).toBe(200);
    expect((await install('203.0.113.9', '2.2.2.2')).statusCode).toBe(200); // spoofed header from an untrusted peer
    expect(await redis.exists(`${prefix}cidr:rl:install:1.1.1.1`)).toBe(1); // keyed on the forwarded client
    expect(await redis.exists(`${prefix}cidr:rl:install:2.2.2.2`)).toBe(0); // spoof ignored
    expect(await redis.exists(`${prefix}cidr:rl:install:203.0.113.9`)).toBe(1); // keyed on the socket address
    await app.close();
  });

  describe('jwt preHandler', () => {
    const wallet = 'W'.repeat(40);
    let probe: FastifyInstance;
    const sign_ = (alg: string, key: KeyObject, exp: number) =>
      new SignJWT({}).setProtectedHeader({ alg }).setSubject(wallet).setIssuedAt().setExpirationTime(exp).sign(key);
    beforeAll(async () => {
      // second app sharing the same key, with a route behind jwtAuth
      const { createAuth } = await import('./index.js');
      const a = createAuth({ db, redis, jwtKey: jwt, sgtMints: async () => [], domain: 'd', uri: 'u' });
      probe = buildApp({ pingDb: async () => 1, pingRedis: async () => 1 });
      probe.get('/me', { preHandler: a.jwtAuth }, async (req) => ({ wallet: req.wallet }));
      probe.get('/sgt', { preHandler: a.guard.jwt_sgt }, async () => ({ ok: true }));
    });
    const get = (authorization?: string) => probe.inject({ url: '/me', headers: authorization ? { authorization } : {} });
    const now = () => Math.floor(Date.now() / 1000);

    it('accepts a valid token', async () => {
      const r = await get(`Bearer ${await sign_('EdDSA', jwt, now() + 60)}`);
      expect(r.json()).toEqual({ wallet });
    });
    it('rejects a correctly signed token without exp', async () => {
      const t = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(wallet).sign(jwt);
      expect((await get(`Bearer ${t}`)).statusCode).toBe(401);
    });
    it('jwt_sgt fails closed: 401 without a token, 403 with a valid one', async () => {
      const sgt = (h: Record<string, string>) => probe.inject({ url: '/sgt', headers: h });
      expect((await sgt({})).statusCode).toBe(401);
      const r = await sgt({ authorization: `Bearer ${await sign_('EdDSA', jwt, now() + 60)}` });
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('forbidden');
    });
    it('rejects expired, wrong-alg, wrong-key and missing tokens', async () => {
      const bad = [
        await sign_('EdDSA', jwt, now() - 60),
        await sign_('EdDSA', generateKeyPairSync('ed25519').privateKey, now() + 60),
        // HS256 token: any non-EdDSA alg must be refused
        await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(wallet).setExpirationTime(now() + 60).sign(randomBytes(32)),
        // alg none
        `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"sub":"${wallet}"}`).toString('base64url')}.`,
        'garbage',
      ];
      for (const t of bad) {
        const r = await get(`Bearer ${t}`);
        expect(r.statusCode).toBe(401);
        expect(r.json().error.code).toBe('unauthorized');
      }
      expect((await get()).statusCode).toBe(401);
    });
  });
});
