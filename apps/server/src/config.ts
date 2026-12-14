import { createPrivateKey } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';

/** A variable holding JSON: parsed here, then checked by the schema piped after it. Not JSON = one `not JSON` issue. */
const jsonEnv = z.string().transform((v, ctx) => {
  try { return JSON.parse(v) as unknown; } catch { ctx.addIssue({ code: 'custom', message: 'not JSON' }); return z.NEVER; }
});

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  JWT_PRIVATE_KEY: z.string().min(1).optional(), // Ed25519 PKCS8 PEM ("\n" escapes allowed); required by the api process
  RECEIPT_SIGNING_KEY: z.string().min(1).optional(), // Ed25519 PKCS8 PEM ("\n" escapes allowed) that signs receipts (SPEC 9.3); unset = POST /v1/receipts answers 503
  RECEIPT_CLUSTER: z.enum(['mainnet', 'devnet']).default('mainnet'), // where receipt memos go and the page's explorer links point
  RECEIPT_BASE_URL: z.string().optional(), // origin of receipt links; unset = the origin of SIWS_URI
  SIWS_DOMAIN: z.string().default('scry.nightloom.dev'),
  SIWS_URI: z.string().default('https://scry.nightloom.dev'),
  SOLANA_RPC_URL: z.string().optional(), // mainnet RPC override: the SGT lookup and the simulation of mainnet buys (MUST be a mainnet URL: a devnet one makes every mainnet buy 502); else Helius if keyed, else the public endpoint
  TRUST_PROXY: z.string().optional(), // Fastify trustProxy: comma-separated IPs, CIDRs or loopback/linklocal/uniquelocal; unset = never trust forwarded headers
  COINGECKO_API_KEY: z.string().optional(),
  CG_DAILY_CREDIT_BUDGET: z.coerce.number().int().positive().default(16000),
  FCM_SERVICE_ACCOUNT: z.string().optional(), // Firebase service-account JSON as a string; unset = pushes are skipped
  // JSON object {"pumpswap":"<id>","damm_v2":"<id>"} overriding the default CoinGecko DEX ids (SPEC 5.3)
  CG_DEX_IDS: jsonEnv.pipe(z.object({ pumpswap: z.string().min(1).optional(), damm_v2: z.string().min(1).optional() }).strict()).optional(),
  KEEPER_KEYPAIR: z.string().min(1).optional(), // a FILE PATH to the keeper's Solana keypair JSON (SPEC 5.9.2 name); read only by the worker; unset = auto-exit answers manual
  SCRY_GUARD_PROGRAM_ID: z.string().min(32).optional(), // default: the address in the committed IDL
  // JSON object {"<mint>":"<DAMM v2 pool>"}: devnet training pools not (yet) recorded in `drills`
  DEVNET_DAMM_POOLS: jsonEnv.pipe(z.record(z.string(), z.string())).optional(),
  // Rug Drill (SPEC 8): packs directory (unset = <repo root>/drill-packs), the pack slug to use (unset = first by slug), synthetic packs (tests and local development only),
  // and a FILE PATH to the drill authority's keypair (worker only; read by the devnet chain in drill/chain-devnet.ts, never in this file)
  DRILL_PACKS_DIR: z.string().min(1).optional(),
  DRILL_PACK: z.string().min(1).optional(),
  DRILL_ALLOW_SYNTHETIC: z.enum(['0', '1']).optional(),
  DRILL_AUTHORITY_KEYPAIR: z.string().min(1).optional(),
  // SKR (SPEC 9.5): mint, the cluster it lives on, and the balance that gives premium (whole SKR; unset = no balance-based premium)
  SKR_MINT: z.string().min(32).default('SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'),
  SKR_CLUSTER: z.enum(['mainnet', 'devnet']).default('mainnet'),
  SKR_PREMIUM_MIN: z.coerce.number().positive().optional(),
  HOST: z.string().default('0.0.0.0'),
  JUPITER_API_KEY: z.string().optional(), // Jupiter Swap API v2 key (x-api-key), server only; unset = mainnet quotes answer 501
  HELIUS_API_KEY: z.string().optional(),
  HELIUS_MAINNET_URL: z.string().default('https://mainnet.helius-rpc.com'),
  HELIUS_DEVNET_URL: z.string().default('https://devnet.helius-rpc.com'),
});

/** Names of every variable the server reads (infra/.env.example must list each; see config.env.test.ts). */
export const CONFIG_KEYS = Object.keys(schema.shape);

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // empty value (as .env.example ships) = unset: optionals stay undefined, defaults apply, for every variable
  const r = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  if (!r.success) {
    // names only, never values: they may be secrets
    throw new Error(`invalid config: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return r.data;
}

/** An Ed25519 PKCS8 PEM key ("\n" escapes allowed). The error names the variable only: the parser's text may quote the key. */
export const ed25519Key = (name: string, pem: string) => {
  try {
    const k = createPrivateKey(pem.replaceAll('\\n', '\n'));
    if (k.asymmetricKeyType === 'ed25519') return k;
  } catch { /* see the doc comment */ }
  throw new Error(`invalid config: ${name} must be an Ed25519 PKCS8 PEM key`);
};

const RANGE_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);
const validTrustToken = (t: string): boolean => {
  if (RANGE_NAMES.has(t) || isIP(t)) return true;
  const [ip, bits, ...rest] = t.split('/');
  const max = isIP(ip ?? '') === 4 ? 32 : isIP(ip ?? '') === 6 ? 128 : -1;
  return rest.length === 0 && bits !== undefined && /^\d+$/.test(bits) && Number(bits) <= max;
};

/**
 * TRUST_PROXY: unset = off; otherwise a comma-separated list of IPs, CIDRs or range names
 * (loopback, linklocal, uniquelocal). Hop counts are not accepted: Fastify 5.12+ ignores a numeric
 * trustProxy (fails closed), so a digits-only value is a config error instead of a silent "off".
 */
export const parseTrustProxy = (v: string | undefined): false | string => {
  if (v === undefined) return false;
  const tokens = v.split(',').map((t) => t.trim());
  if (!tokens.every(validTrustToken)) {
    throw new Error('invalid config: TRUST_PROXY must be IPs, CIDRs or loopback/linklocal/uniquelocal (hop counts are ignored by Fastify)');
  }
  return tokens.join(',');
};

/** ioredis options for every connection: a Redis command that stalls fails after 500 ms and is retried once, so cache reads and rate limits stay bounded. */
export const REDIS_COMMAND_TIMEOUT_MS = 500;
export const REDIS_MAX_RETRIES_PER_REQUEST = 1;
export const REDIS_OPTIONS = { commandTimeout: REDIS_COMMAND_TIMEOUT_MS, maxRetriesPerRequest: REDIS_MAX_RETRIES_PER_REQUEST } as const;
