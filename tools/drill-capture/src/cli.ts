// drill-capture CLI: find | capture | replay. Run: pnpm --filter @scry/drill-capture exec tsx src/cli.ts <command> ...
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import type { CgFetch } from '../../../apps/server/src/cg/client.js';
import { makeApi, type Api } from './api.js';
import { capture, CutError } from './capture.js';
import { find, formatCandidate } from './find.js';
import { formatReplay, replay } from './replay.js';
import { parseTime } from './time.js';

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; // same alphabet and length the server accepts for addresses
const USAGE = `usage:
  find [--max-pools N] [--since <iso>] [--dex pumpswap,damm-v2] [--json] [--out <dir>]
  capture --pool <address> --from <iso|unix> --to <iso|unix> --slug <name> --out <dir> [--mint <address>] [--allow-repo] [--max-pages N]
  replay <pack dir> [--json]
CoinGecko key: environment variable COINGECKO_API_KEY (find and capture).`;

export type Io = { env: Record<string, string | undefined>; out: (s: string) => void; err: (s: string) => void; fetch?: CgFetch; pauseMs?: number; now?: () => number };

export async function main(argv: string[], io: Io): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'replay') {
      const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
      if (positionals.length !== 1) { io.err(USAGE); return 2; }
      const r = await replay(positionals[0]!);
      io.out(values.json ? JSON.stringify(r, null, 1) : formatReplay(r));
      return r.ok ? 0 : 1;
    }
    if (cmd !== 'find' && cmd !== 'capture') { io.err(USAGE); return 2; }
    const key = io.env.COINGECKO_API_KEY;
    const api: Api | undefined = key ? makeApi({ key, fetch: io.fetch, pauseMs: io.pauseMs }) : undefined;
    if (cmd === 'find') {
      const { values } = parseArgs({ args: rest, options: { 'max-pools': { type: 'string' }, since: { type: 'string' }, dex: { type: 'string' }, json: { type: 'boolean' }, out: { type: 'string' } } });
      if (!api) { io.err('COINGECKO_API_KEY is not set: find needs a CoinGecko key'); return 2; }
      const now = (io.now ?? Date.now)();
      const maxPools = values['max-pools'] ? Number(values['max-pools']) : 30;
      if (!Number.isInteger(maxPools) || maxPools < 1) { io.err('--max-pools must be a positive integer'); return 2; }
      const r = await find(api, { maxPools, since: values.since ? parseTime(values.since) : now - 24 * 3_600_000, dexes: (values.dex ?? 'pumpswap,damm-v2').split(',').map((s) => s.trim()).filter(Boolean), now, out: values.out });
      if (values.json) io.out(JSON.stringify(r, null, 1));
      else {
        for (const c of r.candidates) io.out(formatCandidate(c));
        io.out(`examined ${r.examined} pools (${r.failed} failed), ${r.candidates.length} candidates, ${r.calls} CoinGecko calls`);
      }
      return 0;
    }
    const { values } = parseArgs({ args: rest, options: { pool: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, slug: { type: 'string' }, out: { type: 'string' }, mint: { type: 'string' }, 'allow-repo': { type: 'boolean' }, 'max-pages': { type: 'string' } } });
    if (!values.pool || !values.from || !values.to || !values.slug || !values.out) { io.err(`capture needs --pool --from --to --slug --out\n${USAGE}`); return 2; }
    if (!api) { io.err('COINGECKO_API_KEY is not set: capture needs a CoinGecko key'); return 2; }
    const maxPages = values['max-pages'] ? Number(values['max-pages']) : undefined;
    if (maxPages !== undefined && (!Number.isInteger(maxPages) || maxPages < 1)) { io.err('--max-pages must be a positive integer'); return 2; }
    for (const [name, v] of [['--pool', values.pool], ['--mint', values.mint]] as const) if (v !== undefined && !BASE58.test(v)) { io.err(`${name} must be a base58 Solana address (32 to 44 characters)`); return 2; }
    const r = await capture(api, { pool: values.pool, from: parseTime(values.from), to: parseTime(values.to), slug: values.slug, out: values.out, mint: values.mint, allowRepo: values['allow-repo'], maxPages, now: io.now });
    io.out(`captured ${r.files.length} files into ${r.dir} (${r.calls} CoinGecko calls)\nnext: replay ${r.dir}`);
    return 0;
  } catch (e) {
    io.err(`error: ${(e as Error).message}`);
    if (e instanceof CutError) return 1; // CgError messages carry the endpoint path only, never the key
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2), { env: process.env, out: (s) => console.log(s), err: (s) => console.error(s) }).then((c) => { process.exitCode = c; });
}
