import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  JWT_PRIVATE_KEY: z.string().min(1).optional(), // Ed25519 PKCS8 PEM ("\n" escapes allowed); required by the api process
  SIWS_DOMAIN: z.string().default('scry.nightloom.dev'),
  SIWS_URI: z.string().default('https://scry.nightloom.dev'),
  SOLANA_RPC_URL: z.string().default('https://api.mainnet-beta.solana.com'),
  HOST: z.string().default('0.0.0.0'),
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
