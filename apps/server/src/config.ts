import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  JWT_PRIVATE_KEY: z.string().min(1).optional(), // Ed25519 PKCS8 PEM ("\n" escapes allowed); required by the api process
  SIWS_DOMAIN: z.string().default('scry.nightloom.dev'),
  SIWS_URI: z.string().default('https://scry.nightloom.dev'),
  SOLANA_RPC_URL: z.string().optional(), // explicit override for the SGT lookup; else Helius if keyed, else the public endpoint
  TRUST_PROXY: z.string().optional(), // Fastify trustProxy: hop count or CIDR list; unset = never trust forwarded headers
  COINGECKO_API_KEY: z.string().optional(),
  CG_DAILY_CREDIT_BUDGET: z.coerce.number().int().positive().default(15000),
  // JSON object {"pumpswap":"<id>","damm_v2":"<id>"} overriding the default CoinGecko DEX ids (SPEC 5.3)
  CG_DEX_IDS: z.string().transform((v, ctx) => {
    try { return JSON.parse(v) as unknown; } catch { ctx.addIssue({ code: 'custom', message: 'not JSON' }); return z.NEVER; }
  }).pipe(z.object({ pumpswap: z.string().min(1).optional(), damm_v2: z.string().min(1).optional() }).strict()).optional(),
  HOST: z.string().default('0.0.0.0'),
  HELIUS_API_KEY: z.string().optional(),
  HELIUS_MAINNET_URL: z.string().default('https://mainnet.helius-rpc.com'),
  HELIUS_DEVNET_URL: z.string().default('https://devnet.helius-rpc.com'),
});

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

/** TRUST_PROXY: unset = off; digits = hop count; otherwise a CIDR list for Fastify. */
export const parseTrustProxy = (v: string | undefined): boolean | number | string =>
  v === undefined ? false : /^\d+$/.test(v) ? Number(v) : v;
