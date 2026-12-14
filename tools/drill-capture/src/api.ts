// The only way this tool talks to CoinGecko: the server's CgClient (pacing, retries, credit accounting), no cache, no second HTTP client.
import { CgClient, CgError, CreditGovernor, type CgFetch } from '../../../apps/server/src/cg/client.js';

export type Query = Record<string, string | number | boolean | undefined>;
export interface Api {
  /** Body bytes exactly as received. */
  raw(path: string, query: Query): Promise<Buffer>;
  /** Parsed body (for `find`, which only reads). */
  json(path: string, query: Query): Promise<unknown>;
  /** HTTP attempts made so far (retries count). */
  calls(): number;
}

export const SOL = '/onchain/networks/solana';
export const TIMEOUT_MS = 20_000; // trades/range answers in up to 6 s cold (measured live); the server's 4 s is for requests of users
const PAUSE_MS = 300; // measured live: 2 calls a second without a 429

export function makeApi(o: { key: string; fetch?: CgFetch; pauseMs?: number; sleep?: (ms: number) => Promise<void> }): Api {
  const governor = new CreditGovernor(1e9); // a tool run is bounded by its own limits, not by the server's daily budget
  const client = new CgClient({ apiKey: o.key, governor, cache: { get: async () => null, set: async () => undefined }, fetch: o.fetch, ...(o.sleep ? { sleep: o.sleep } : {}) });
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pause = o.pauseMs ?? PAUSE_MS;
  let first = true;
  const opts = { ttlSec: 0, priority: 0, timeoutMs: TIMEOUT_MS } as const;
  const paced = async <T>(f: () => Promise<T>) => { if (!first && pause > 0) await sleep(pause); first = false; return f(); };
  return {
    raw: (path, query) => paced(async () => (await client.get<Buffer>(path, query, { ...opts, raw: true })).data),
    json: (path, query) => paced(async () => (await client.get(path, query, opts)).data),
    calls: () => governor.spent,
  };
}
export { CgError };
