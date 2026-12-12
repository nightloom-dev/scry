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
  HOST: z.string().default('0.0.0.0'),
  HELIUS_API_KEY: z.string().optional().transform((v) => v || undefined), // empty (as in .env.example) = unset
  HELIUS_MAINNET_URL: z.string().default('https://mainnet.helius-rpc.com'),
  HELIUS_DEVNET_URL: z.string().default('https://devnet.helius-rpc.com'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    // names only, never values: they may be secrets
    throw new Error(`invalid config: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return r.data;
}
