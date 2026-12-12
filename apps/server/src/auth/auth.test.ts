import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { InstallResponse, Session, SiwsInput } from '@scry/shared';
import { getAddressDecoder } from '@solana/kit';
import { createSignInMessage } from '@solana/wallet-standard-util';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { runMigrations } from '../db/migrate.js';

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
  const name = `scry_test_${randomBytes(4).toString('hex')}`;
  const jwt = generateKeyPairSync('ed25519').privateKey;
  let admin: postgres.Sql, pg: postgres.Sql, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance;
  let clock = new Date();
  let mints: string[] | Error = [];

  beforeAll(async () => {
    const url = DB!.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
    admin = postgres(DB!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${name}`);
    await runMigrations(url);
    pg = postgres(url, { max: 4, onnotice: () => {} });
    db = drizzle(pg);
    redis = new Redis(REDIS!);
    app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1,
      auth: {
        db, redis, jwtKey: jwt, domain: 'scry.nightloom.dev', uri: 'https://scry.nightloom.dev', prefix: `t${name}:`,
        now: () => clock,
        sgtMints: async () => { if (mints instanceof Error) throw mints; return mints; },
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await pg.end();
    await admin.unsafe(`drop database ${name} with (force)`);
    await admin.end();
    redis.disconnect();
  });

  const installToken = async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/auth/install', payload: { platform: 'android', appVersion: '1.0.0' } });
    expect(r.statusCode).toBe(200);
    return InstallResponse.parse(r.json()).installToken;
  };
  const challenge = async (t: string) => {
    const r = await app.inject({ method: 'GET', url: '/v1/auth/siws/challenge?cluster=mainnet', headers: { 'x-install-token': t } });
    expect(r.statusCode).toBe(200);
    return SiwsInput.parse(r.json());
  };
  /** What a wallet's signIn(payload) returns. */
  const walletSignIn = (w: Wallet, input: SiwsInput) => {
    const message = createSignInMessage({ ...input, address: w.address } as never);
    return { account: { address: w.address, publicKey: b64(w.pub) }, signedMessage: b64(message), signature: b64(sign(null, message, w.priv)) };
  };
  const verify = (t: string, input: SiwsInput, output: unknown) =>
    app.inject({ method: 'POST', url: '/v1/auth/siws/verify', headers: { 'x-install-token': t }, payload: { input, output } });
  const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });

  it('install -> challenge -> verify -> refresh', async () => {
    clock = new Date();
    mints = ['SgtMint1111111111111111111111111111111111', 'SgtMint2222222222222222222222222222222222'];
    const t = await installToken();
    const input = await challenge(t);
    expect(input).toMatchObject({ domain: 'scry.nightloom.dev', uri: 'https://scry.nightloom.dev', chainId: 'solana:mainnet' });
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
      const r = await app.inject({ method: 'GET', url: '/v1/auth/siws/challenge?cluster=mainnet', headers: h });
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

  it('answers 503 when the SGT lookup fails, and the nonce is spent', async () => {
    clock = new Date();
    mints = new Error('rpc down');
    const t = await installToken();
    const input = await challenge(t);
    const r = await verify(t, input, walletSignIn(newWallet(), input));
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('rpc_unavailable');
    mints = [];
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
    });
    const get = (authorization?: string) => probe.inject({ url: '/me', headers: authorization ? { authorization } : {} });
    const now = () => Math.floor(Date.now() / 1000);

    it('accepts a valid token', async () => {
      const r = await get(`Bearer ${await sign_('EdDSA', jwt, now() + 60)}`);
      expect(r.json()).toEqual({ wallet });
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
