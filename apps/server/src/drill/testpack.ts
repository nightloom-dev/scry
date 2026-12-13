// Test helper: writes a tiny drill pack in the raw CoinGecko shapes. Addresses are obviously fake (repeated bytes), nothing is a recording.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const REMOVAL_AT = Date.parse('2026-12-01T12:08:00Z');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export type TestPack = { slug: string; pct?: number; synthetic?: boolean; dex?: string | null; name?: string; symbol?: string; candles?: boolean; badSha?: boolean };

/** The main removal takes `pct` percent of the reserve: usd = pct * 1000, the reserve snapshot after it is (100 - pct) * 1000. Price 1.0 up to the removal second, 0.4 after. */
export function writeTestPack(root: string, o: TestPack): string {
  const pct = o.pct ?? 42, dir = join(root, o.slug);
  mkdirSync(dir, { recursive: true });
  const files: Record<string, { endpoint: string; body: unknown }> = {
    'liquidity_events.json': { endpoint: 'liquidity_events', body: { data: [{ attributes: {
      tx_hash: 'fake-remove', tx_from_address: 'FakeRemover1111111111111111111111111111111111', block_timestamp: new Date(REMOVAL_AT).toISOString(), kind: 'remove', volume_in_usd: String(pct * 1000),
    } }] } },
    'token_info.json': { endpoint: 'tokens/info', body: { data: { attributes: { name: o.name ?? 'Fake Coin', symbol: o.symbol ?? 'FAKE', normalized_total_supply: '1000000' } } } },
    'pool.json': { endpoint: 'pools', body: { data: { attributes: { reserve_in_usd: String((100 - pct) * 1000) }, relationships: o.dex === null ? {} : { dex: { data: { id: o.dex ?? 'pumpswap' } } } } } },
  };
  if (o.candles !== false) {
    const t0 = REMOVAL_AT / 1000, rows: number[][] = [];
    for (let s = -120; s <= 900; s += 10) { const p = s <= 0 ? 1 : 0.4; rows.push([t0 + s, p, p, p, p, 1]); }
    files['ohlcv_second.json'] = { endpoint: 'ohlcv/second', body: { data: { attributes: { ohlcv_list: rows } } } };
  }
  const manifest = {
    slug: o.slug, ...(o.synthetic ? { synthetic: true } : {}), mint: 'ScrySynth1111111111111111111111111111111111', pool: 'ScrySynth1111111111111111111111111111111111', captured_at: '2026-12-01T12:15:00Z',
    files: Object.entries(files).map(([file, f]) => {
      const text = JSON.stringify(f.body);
      writeFileSync(join(dir, file), text);
      return { endpoint: f.endpoint, file, sha256: o.badSha && file === 'pool.json' ? '0'.repeat(64) : sha(text) };
    }),
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  return dir;
}
