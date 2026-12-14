import { createPublicKey, randomBytes, type KeyObject } from 'node:crypto';
import { AUTH_HEADER, INSTALL_HEADER, routes, type AuthKind, type SiwsInput } from '@scry/shared';
import type { SolanaSignInInput, SolanaSignInOutput } from '@solana/wallet-standard-features';
import { verifySignIn } from '@solana/wallet-standard-util';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { IncomingHttpHeaders } from 'node:http';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Redis } from 'ioredis';
import { jwtVerify, SignJWT } from 'jose';
import { fail, within } from '../api/errors.js';
import { hourlyHit } from '../api/rate-limit.js';
import { installs, sessions, sgtClaims, users } from '../db/schema.js';
import { SGT_RECHECK_MS } from '../radar/config.js';
import { installLimited, ROUTE_CAPS } from '../xray/limit.js';
import { deletedKey, deleteWallet, sha256, quoteLimitKeys, voteLimitKeys } from './delete-me.js';

const JWT_TTL_S = 15 * 60;
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000; // SPEC §4.7
const CHALLENGE_TTL_S = 5 * 60;
const INSTALL_PER_IP_HOUR = 30;
const SGT_RECHECK_TIMEOUT_MS = 3000;
/** The SGT lookup of a wallet sign-in. The app gives a request 15 s: a slow RPC answers 503 before that instead of hanging the sign-in. */
const SGT_SIGNIN_TIMEOUT_MS = 8000;

export type AuthDeps = {
  db: PostgresJsDatabase;
  redis: Redis;
  /** Ed25519 private key; the public half is derived from it. */
  jwtKey: KeyObject;
  /** SGT mints held by a wallet (production: getSeekerGenesisTokens over RPC). Throw on RPC error. */
  sgtMints: (address: string) => Promise<string[]>;
  /** How long a sign-in waits for `sgtMints` (default SGT_SIGNIN_TIMEOUT_MS). */
  sgtSignInTimeoutMs?: number;
  domain: string;
  uri: string;
  /** Redis key prefix (tests isolate themselves with it). */
  prefix?: string;
  now?: () => Date;
  /** Override of the install-token lookup (unit tests without Postgres). Default: the `installs` table. */
  installExists?: (token: string) => Promise<boolean>;
};

declare module 'fastify' {
  interface FastifyRequest { wallet?: string; iat?: number; sgt?: { mint: string } }
}

const token = () => randomBytes(32).toString('base64url');
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));

export function createAuth(d: AuthDeps) {
  const pre = d.prefix ?? 'scry:';
  const now = d.now ?? (() => new Date());
  const pub = createPublicKey(d.jwtKey);

  const installExists = d.installExists ??
    (async (t: string) => (await d.db.select({ t: installs.installToken }).from(installs).where(eq(installs.installToken, t)).limit(1)).length > 0);

  /** The install token of a request's headers when it is a known install, else null (also used by the WebSocket upgrade). */
  const installOf = async (headers: IncomingHttpHeaders): Promise<string | null> => {
    const t = headers[INSTALL_HEADER];
    return typeof t === 'string' && t.length > 0 && (await installExists(t)) ? t : null;
  };
  /** preHandler for `install` auth: header `x-install-token` must be a known install. */
  const installAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!(await installOf(req.headers))) return fail(reply, 401, 'unauthorized', 'invalid install token');
  };

  /** Deletion time (unix s) of a wallet, -1 when none. Redis trouble or a garbage value fail open: never a 401. */
  async function deletedAt(wallet: string, log: FastifyRequest['log']): Promise<number> {
    try {
      const v = await d.redis.get(deletedKey(pre, wallet));
      const n = v === null ? NaN : Number(v);
      return Number.isFinite(n) ? n : -1;
    } catch {
      log.warn('deleted-wallet lookup failed');
      return -1;
    }
  }

  /** Wallet and `iat` of a valid bearer JWT in `headers`, else null (also used by the WebSocket upgrade). */
  const jwtOf = async (headers: IncomingHttpHeaders, log: FastifyRequest['log'], afterDelete = false): Promise<{ wallet: string; iat: number } | null> => {
    const h = headers[AUTH_HEADER];
    const m = typeof h === 'string' ? /^Bearer (\S+)$/.exec(h) : null;
    try {
      if (!m) throw new Error('no bearer');
      const { payload } = await jwtVerify(m[1]!, pub, { algorithms: ['EdDSA'], currentDate: now(), requiredClaims: ['exp', 'sub'] });
      if (!payload.sub) throw new Error('no sub');
      if (!afterDelete && await deletedAt(payload.sub, log) >= (payload.iat ?? 0)) throw new Error('wallet deleted');
      return { wallet: payload.sub, iat: payload.iat ?? 0 };
    } catch {
      return null;
    }
  };
  /**
   * preHandler for `jwt` auth: Bearer EdDSA JWT; sets `req.wallet`. A token issued at or before the wallet's deletion
   * (DELETE /v1/me) is refused, unless `afterDelete` (that route only: it answers the repeat itself).
   */
  const jwtGuard = (afterDelete: boolean) => async (req: FastifyRequest, reply: FastifyReply) => {
    const j = await jwtOf(req.headers, req.log, afterDelete);
    if (!j) return fail(reply, 401, 'unauthorized', 'invalid or expired token');
    req.iat = j.iat;
    req.wallet = j.wallet;
  };
  const jwtAuth = jwtGuard(false);

  /**
   * The SGT a wallet votes with (SPEC 9.2): its lowest claimed mint, re-verified over RPC when the claim
   * is older than 24 h. `mint: null` = no SGT; `ok: false` = the check failed or timed out (never "no SGT").
   */
  async function resolveSgt(wallet: string, log: FastifyRequest['log']): Promise<{ ok: true; mint: string | null } | { ok: false }> {
    const claims = await d.db.select().from(sgtClaims).where(eq(sgtClaims.wallet, wallet)).orderBy(sgtClaims.sgtMint);
    let live = claims;
    if (claims.some((c) => now().getTime() - c.verifiedAt.getTime() > SGT_RECHECK_MS)) {
      let held: Set<string>;
      try { held = new Set(await within(d.sgtMints(wallet), SGT_RECHECK_TIMEOUT_MS)); } catch (err) {
        log.warn({ errName: (err as { name?: string }).name }, 'sgt lookup failed');
        return { ok: false };
      }
      live = claims.filter((c) => held.has(c.sgtMint));
      // a wallet that no longer holds the SGT loses the claim (it signs in again to claim a new one); no repeat RPC calls
      const gone = claims.filter((c) => !held.has(c.sgtMint));
      if (gone.length) await d.db.delete(sgtClaims).where(and(eq(sgtClaims.wallet, wallet), inArray(sgtClaims.sgtMint, gone.map((c) => c.sgtMint))));
      if (live.length) await d.db.update(sgtClaims).set({ verifiedAt: now() }).where(inArray(sgtClaims.sgtMint, live.map((c) => c.sgtMint)));
    }
    // Limit: a wallet with several SGTs votes as the lowest mint; a per-SGT choice would need a client field.
    return { ok: true, mint: live[0]?.sgtMint ?? null };
  }

  /** preHandler for `jwt_sgt`: a valid JWT whose wallet holds a verified SGT; sets `req.sgt` (SPEC 9.2). */
  const jwtSgt = async (req: FastifyRequest, reply: FastifyReply) => {
    await jwtAuth(req, reply);
    if (reply.sent) return;
    const r = await resolveSgt(req.wallet!, req.log);
    if (!r.ok) return fail(reply, 503, 'rpc_unavailable', 'could not read SGT mints');
    if (!r.mint) return fail(reply, 403, 'forbidden', 'a Seeker Genesis Token is required');
    req.sgt = { mint: r.mint };
  };

  async function issue(wallet: string, sgtMintList: string[], log: FastifyRequest['log']) {
    // a login in the same second as a deletion must still outlive its marker (`iat` has second resolution)
    const iat = Math.max(Math.floor(now().getTime() / 1000), (await deletedAt(wallet, log)) + 1);
    const accessToken = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' })
      .setSubject(wallet).setIssuedAt(iat).setExpirationTime(iat + JWT_TTL_S).sign(d.jwtKey);
    const refreshToken = token();
    await d.db.insert(sessions).values({
      refreshHash: sha256(refreshToken), wallet, expiresAt: new Date(now().getTime() + REFRESH_TTL_MS),
    });
    return {
      accessToken, refreshToken, expiresAt: new Date((iat + JWT_TTL_S) * 1000).toISOString(),
      user: { address: wallet, sgtMints: sgtMintList },
    };
  }

  // total map: every auth kind has an explicit preHandler; `refresh` checks its token in the handler body
  const noop = async () => {};
  const guard: Record<AuthKind, (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>> = {
    none: noop, refresh: noop, install: installAuth, jwt: jwtAuth,
    jwt_sgt: async (req, reply) => jwtSgt(req, reply),
  };

  const plugin = async (app: FastifyInstance) => {
    const r1 = routes.authInstall;
    app.route({
      method: r1.method, url: r1.path, preHandler: guard[r1.auth],
      handler: async (req, reply) => {
        const body = r1.body.safeParse(req.body);
        if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
        const k = `${pre}rl:install:${req.ip}`;
        if (await hourlyHit(d.redis, k) > INSTALL_PER_IP_HOUR) return fail(reply, 429, 'rate_limited', 'too many installs');
        const installToken = token();
        await d.db.insert(installs).values({ installToken, platform: body.data.platform, appVersion: body.data.appVersion });
        return r1.response.parse({ installToken });
      },
    });

    const r2 = routes.siwsChallenge;
    app.route({
      method: r2.method, url: r2.path, preHandler: installLimited(d, 'siws-challenge', ROUTE_CAPS.siwsChallenge, guard[r2.auth] as preHandlerAsyncHookHandler),
      handler: async (req, reply) => {
        if (!r2.query.safeParse(req.query).success) return fail(reply, 400, 'bad_request', 'invalid query');
        const t = now();
        const input: SiwsInput = {
          domain: d.domain, statement: 'Sign in to SCRY', uri: d.uri, version: '1',
          chainId: 'solana:mainnet', // A-37: always mainnet, whatever the `cluster` query says
          nonce: randomBytes(16).toString('hex'), issuedAt: t.toISOString(),
          expirationTime: new Date(t.getTime() + CHALLENGE_TTL_S * 1000).toISOString(),
        };
        await d.redis.set(`${pre}siws:${input.nonce}`, JSON.stringify(input), 'EX', CHALLENGE_TTL_S);
        return r2.response.parse(input);
      },
    });

    const r3 = routes.siwsVerify;
    app.route({
      method: r3.method, url: r3.path, preHandler: guard[r3.auth],
      handler: async (req, reply) => {
        const body = r3.body.safeParse(req.body);
        if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
        const { output } = body.data;
        // single use: GETDEL; the stored challenge, not the client's copy, is what the wallet must have signed
        const raw = await d.redis.getdel(`${pre}siws:${body.data.input.nonce}`);
        const input = raw ? (JSON.parse(raw) as SiwsInput) : null;
        if (!input || !input.expirationTime || new Date(input.expirationTime) <= now()) {
          return fail(reply, 401, 'invalid_challenge', 'unknown, used or expired nonce');
        }
        const signIn = {
          account: { address: output.account.address, publicKey: bytes(output.account.publicKey), chains: [], features: [] },
          signature: bytes(output.signature), signedMessage: bytes(output.signedMessage),
        } as unknown as SolanaSignInOutput;
        let valid = false;
        try { valid = verifySignIn(input as SolanaSignInInput, signIn); } catch { /* malformed input is just invalid */ }
        if (!valid) return fail(reply, 401, 'invalid_signature', 'sign-in verification failed');

        const wallet = output.account.address;
        let mints: string[];
        const late = () => Object.assign(new Error('sgt lookup timeout'), { name: 'TimeoutError' }); // told apart from an RPC failure in the log
        try { mints = await within(d.sgtMints(wallet), d.sgtSignInTimeoutMs ?? SGT_SIGNIN_TIMEOUT_MS, late); } catch (err) {
          // the error message may carry the RPC URL with its key: log the name only
          req.log.warn({ errName: (err as { name?: string }).name }, 'sgt lookup failed');
          return fail(reply, 503, 'rpc_unavailable', 'could not read SGT mints');
        }
        await d.db.insert(users).values({ wallet }).onConflictDoNothing();
        // the last wallet to sign in on an install owns it: alarms and acks are addressed by wallet through `installs`
        const it = req.headers[INSTALL_HEADER] as string;
        await d.db.update(installs).set({ wallet }).where(eq(installs.installToken, it));
        for (const sgtMint of mints) {
          await d.db.insert(sgtClaims).values({ sgtMint, wallet })
            .onConflictDoUpdate({ target: sgtClaims.sgtMint, set: { wallet: sql`excluded.wallet`, verifiedAt: now() } });
        }
        return r3.response.parse(await issue(wallet, mints, req.log));
      },
    });

    const r4 = routes.authRefresh;
    app.route({
      method: r4.method, url: r4.path, preHandler: guard[r4.auth],
      handler: async (req, reply) => {
        const body = r4.body.safeParse(req.body);
        if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
        // atomic rotation: only one caller can flip a live row to revoked; a replayed token matches nothing
        const [row] = await d.db.update(sessions).set({ revoked: true })
          .where(and(eq(sessions.refreshHash, sha256(body.data.refreshToken)), eq(sessions.revoked, false), gt(sessions.expiresAt, now())))
          .returning({ wallet: sessions.wallet });
        if (!row) return fail(reply, 401, 'invalid_refresh', 'refresh token is invalid, used or expired');
        const claims = await d.db.select({ m: sgtClaims.sgtMint }).from(sgtClaims).where(eq(sgtClaims.wallet, row.wallet));
        return r4.response.parse(await issue(row.wallet, claims.map((c) => c.m), req.log));
      },
    });

    const r5 = routes.deleteMe;
    app.route({
      method: r5.method, url: r5.path, preHandler: jwtGuard(true),
      handler: async (req, reply) => {
        const wallet = req.wallet!, key = deletedKey(pre, wallet), iat = req.iat ?? 0;
        try {
          const v = await d.redis.get(key);
          const marker = v === null || !Number.isFinite(Number(v)) ? null : Number(v);
          if (marker !== null && iat <= marker) {
            // the marker is written before the transaction, so it proves a deletion only when the account is really gone:
            // no users row, or one created after the marker's second began (the user came back) = nothing to delete
            const [u] = await d.db.select({ at: users.createdAt }).from(users).where(eq(users.wallet, wallet)).limit(1);
            if (!u || u.at.getTime() >= marker * 1000) return r5.response.parse({ ok: true });
            // else an earlier deletion did not complete: run it now
          }
          // the marker is never ahead of the clock and never older than the calling token: let the token's second pass first
          for (let waited = 0; Math.floor(now().getTime() / 1000) <= iat && waited < 2000; waited += 50) await new Promise((r) => setTimeout(r, 50));
          // marker first: if Redis is down nothing is deleted, and no old access token can outlive the deletion
          await d.redis.set(key, String(Math.floor(now().getTime() / 1000)), 'EX', JWT_TTL_S + 60);
        } catch (err) {
          req.log.error({ errName: (err as { name?: string }).name }, 'deletion marker failed');
          return fail(reply, 503, 'unavailable', 'try again later');
        }
        let mints: string[];
        try {
          mints = await deleteWallet(d.db, wallet);
        } catch (err) {
          req.log.error({ errName: (err as { name?: string }).name }, 'account deletion failed');
          await d.redis.del(key).catch(() => {});
          return fail(reply, 500, 'internal', 'internal error');
        }
        await d.redis.del(...voteLimitKeys(pre, wallet, mints), ...quoteLimitKeys(pre, wallet)).catch(() => req.log.warn('rate-limit key cleanup failed'));
        return r5.response.parse({ ok: true });
      },
    });
  };

  return { installAuth, jwtAuth, guard, plugin, resolveSgt, installOf, jwtOf };
}
export type Auth = ReturnType<typeof createAuth>;
