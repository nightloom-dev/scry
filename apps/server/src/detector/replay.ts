// Drill pack replay (SPEC 8.3): a manifest.json plus raw CoinGecko responses go through the same engine as the live path.
// Manifest: { slug, synthetic?, mint, pool, captured_at, files: [{ endpoint, params?, file, sha256 }] } with endpoint one of
// ohlcv/second, trades/range, liquidity_events, tokens/info, top_holders, top_traders, pools. Several files of one endpoint
// (paged liquidity_events) are concatenated. The real packs come with scry-0ow.39; this reader verifies sha256 and ignores unknown endpoints.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import * as cg from './cgshapes.js';
import type { EngineEvent, Signal, TrackMeta } from './engine.js';

const Manifest = z.object({
  slug: z.string(), synthetic: z.boolean().optional(), mint: z.string(), pool: z.string(), captured_at: z.string(),
  files: z.array(z.object({ endpoint: z.string(), params: z.record(z.string(), z.unknown()).optional(), file: z.string(), sha256: z.string() })),
});
type Unbound<T> = T extends unknown ? Omit<T, 'object'> : never;
export type Pack = { slug: string; mint: string; pool: string; meta: TrackMeta; events: Unbound<EngineEvent>[]; minPriceAt?: number };

export function loadPack(dir: string): Pack {
  const m = Manifest.parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')));
  const docs = new Map<string, unknown[]>();
  for (const f of m.files) {
    const raw = readFileSync(join(dir, f.file));
    if (createHash('sha256').update(raw).digest('hex') !== f.sha256) throw new Error(`drill pack ${m.slug}: sha256 mismatch for ${f.file}`);
    docs.set(f.endpoint, [...(docs.get(f.endpoint) ?? []), JSON.parse(raw.toString('utf8'))]);
  }
  const all = <T>(ep: string, parse: (d: unknown) => T[]) => (docs.get(ep) ?? []).flatMap(parse);
  const first = (ep: string) => docs.get(ep)?.[0];
  const liq = all('liquidity_events', cg.parseLiquidityEvents).sort((a, b) => a.at - b.at);
  const set = cg.buildInsiderSet({ info: cg.parseTokenInfo(first('tokens/info')), holders: cg.parseHolders(first('top_holders')), traders: cg.parseTraders(first('top_traders')), lpAdds: liq });

  // Share of the reserve a removal took: volume / reserve before it. The pool snapshot is taken after the incident, so the reserve
  // before event i = snapshot + removals from i on - adds from i on (trades move the reserve too; ignored: a reading, not exact).
  const snap = cg.parseReserveUsd(first('pools'));
  const events: Pack['events'] = [];
  liq.forEach((e, i) => {
    const before = snap === undefined ? undefined : snap + liq.slice(i).reduce((a, x) => a + (x.kind === 'remove' ? x.usd : -x.usd), 0);
    events.push({ type: 'liquidity', at: e.at, kind: e.kind, provider: e.provider, pct: e.kind === 'remove' && before ? e.usd / before : undefined });
  });
  for (const t of all('trades/range', cg.parseTrades)) events.push({ type: 'trade', sig: t.sig ?? `${t.at}:${t.wallet}:${t.amount}`, at: t.at, side: t.side, wallet: t.wallet, amount: t.amount, usd: t.usd });
  const candles = all('ohlcv/second', cg.parseOhlcv);
  for (const c of candles) events.push({ type: 'price', at: c.at, usd: c.close });
  const low = candles.reduce<{ at: number; close: number } | undefined>((b, c) => (!b || c.close < b.close ? c : b), undefined);
  events.sort((a, b) => a.at - b.at);
  return { slug: m.slug, mint: m.mint, pool: m.pool, events, minPriceAt: low?.at, meta: { kind: 'pool', cp: true, supply: set.supply, creator: set.creator, creatorBalance: set.creatorBalance, topHolders: set.topHolders, insiders: set.insiders } };
}

export type ReplayReport = { events: number; startAt: number; fired: { id: Signal['id']; level: number; at: number; afterMs: number }[]; leadMs?: number };

/** Feeds the pack through `ingest` (the engine, or a Detector) and reports when each signal first reached each level. */
export async function replayPack(pack: Pack, object: string, ingest: (ev: EngineEvent) => Promise<Signal[]> | Signal[]): Promise<ReplayReport> {
  const startAt = pack.events[0]?.at ?? 0, seen = new Set<string>(), fired: ReplayReport['fired'] = [];
  for (const e of pack.events) {
    for (const s of await ingest({ ...e, object } as EngineEvent)) {
      const k = `${s.id}${s.level}`;
      if (!seen.has(k)) { seen.add(k); fired.push({ id: s.id, level: s.level, at: s.at, afterMs: s.at - startAt }); }
    }
  }
  const l3 = fired.filter((f) => f.level === 3).sort((a, b) => a.at - b.at)[0];
  return { events: pack.events.length, startAt, fired, leadMs: l3 && pack.minPriceAt !== undefined ? pack.minPriceAt - l3.at : undefined };
}
