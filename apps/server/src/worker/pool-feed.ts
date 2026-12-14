// On-chain fast path (SPEC 7.2 point 1): vault reserves from accountSubscribe, logsSubscribe on the pool, and getTransaction when the
// quote outflow in a slot is >= OUTFLOW_TRIGGER_SHARE of the reserve (signer, operation type, own amounts of each transaction). Feeds the Detector.
import type { Cluster } from '@scry/shared';
import { WSOL_MINT } from '@scry/shared';
import { address, getAddressDecoder } from '@solana/kit';
import { within } from '../api/errors.js';
import { parsePool } from '../dex/damm-v2.js';
import { OUTFLOW_TRIGGER_SHARE, RPC_CALL_MS } from '../detector/detector.config.js';
import { objectKey, type Detector, type WatchRow } from '../detector/detector.js';
import type { Rpc } from '../rpc/client.js';
import { backoffMs } from '../backoff.js';
import { amountAt64, bytesOf } from '../trade/market.js';
import {
  ATTRIBUTION_BOTH_DROP, ATTRIBUTION_BOTH_WINDOW_MS, ATTRIBUTION_MIN_INTERVAL_MS, ATTRIBUTION_OUTFLOW_SHARE, PAIR_DELAY_MS, RESEED_BACKOFF, RESOLVE_BACKOFF, TX_RETRY_MS,
} from './feed.config.js';
import { Seen } from './seen.js';
import type { Notify, StreamHub, Sub } from './stream-hub.js';

const addr = getAddressDecoder();
const key32 = (d: Uint8Array, o: number) => addr.decode(d.subarray(o, o + 32)) as string;
// PumpSwap Pool account: 8 disc, bump u8, index u16, creator, base_mint, quote_mint, lp_mint, pool_base_token_account, pool_quote_token_account.
// Offsets are from the public IDL, not verified on a live pool: `resolve` checks the mint of both vault accounts before trusting them.
const PUMP = { baseMint: 43, quoteMint: 75, baseVault: 139, quoteVault: 171 };
const OPS = { remove: /Instruction: (RemoveLiquidity|RemoveAllLiquidity|Withdraw)\b/, swap: /Instruction: (Swap|Buy|Sell)\b/ };
const backoff = (b: { baseMs: number; maxMs: number }, attempt: number) => backoffMs(b.baseMs, b.maxMs, attempt - 1);

/** A layout or mint mismatch: retrying cannot help. Everything else (RPC timeout, account not there yet) is transient. */
class PermanentError extends Error {}

type Log = { sig: string; slot: number; op: 'remove' | 'swap' | 'other' };
/** Vault notifications of one slot, waiting for the other vault. */
type Pending = { slot: number; base?: bigint; quote?: bigint; timer?: NodeJS.Timeout };
type PoolState = {
  cluster: Cluster; pool: string; object: string; baseMint: string; quoteMint: string; baseVault: string; quoteVault: string; baseDec: number; solQuote: boolean;
  /** Guard (mode auto): the only kind of pool that gets CoinGecko attribution. */
  guard: boolean;
  base: bigint; quote: bigint; lastSlot: number; pending: Map<number, Pending>; hist: { at: number; base: bigint; quote: bigint }[];
  logs: Log[]; anomalySlot?: number; lastAttrAt: number; reseedTimer?: NodeJS.Timeout;
};
export type FeedDeps = {
  detector: Detector; hub: StreamHub; rpc: (c: Cluster) => Rpc; now?: () => number;
  /** SOL price in USD (poll cache); undefined on devnet or before the first poll. */
  solUsd: () => number | undefined;
  /** CoinGecko attribution at P0 (mainnet only), called on a strong anomaly of a Guard pool. */
  attribute?: (a: { cluster: Cluster; pool: string; object: string }) => Promise<void>;
  /** Signatures already ingested, shared with the CoinGecko attribution (the first source wins). */
  seen?: Seen;
  log?: { warn(o: unknown, m?: string): void };
};
type TxMeta = {
  err?: unknown; preTokenBalances?: { accountIndex: number; uiTokenAmount: { amount: string } }[]; postTokenBalances?: { accountIndex: number; uiTokenAmount: { amount: string } }[];
  loadedAddresses?: { writable?: string[]; readonly?: string[] };
};

export class PoolFeed {
  private pools = new Map<string, PoolState>();
  private bad = new Set<string>(); // permanent: layout or mint mismatch; cleared when the watch goes away
  private retry = new Map<string, { attempt: number; next: number }>(); // transient resolve failures
  private seen: Seen;
  private inflight = new Set<string>();
  private now: () => number;
  constructor(private d: FeedDeps) { this.seen = d.seen ?? new Seen(); this.now = d.now ?? Date.now; }

  /** Subscribes the pools of `auto` and `pin` watches (the call_only ones are polled, SPEC 7.2 point 4). */
  async sync(watches: WatchRow[]): Promise<void> {
    const want = new Map<string, { w: WatchRow; guard: boolean }>();
    for (const w of watches) if (w.pool && w.mode !== 'call_only') {
      const k = `${w.cluster}|${w.pool}`;
      want.set(k, { w: want.get(k)?.w ?? w, guard: !!want.get(k)?.guard || w.mode === 'auto' });
    }
    for (const [k, p] of [...this.pools]) if (!want.has(k)) this.drop(k, p);
    for (const k of [...this.bad, ...this.retry.keys()]) if (!want.has(k)) { this.bad.delete(k); this.retry.delete(k); }
    for (const [k, { w, guard }] of want) {
      const known = this.pools.get(k);
      if (known) { known.guard = guard; continue; }
      const r = this.retry.get(k);
      if (this.bad.has(k) || (r && this.now() < r.next)) continue;
      try {
        const p = await this.resolve(w, guard);
        this.pools.set(k, p); this.retry.delete(k);
        this.publish(p, p.lastSlot, this.now(), undefined); // reference state for the engine: the first change is measured against it
      } catch (e) {
        if (e instanceof PermanentError) this.bad.add(k);
        else { const attempt = (r?.attempt ?? 0) + 1; this.retry.set(k, { attempt, next: this.now() + backoff(RESOLVE_BACKOFF, attempt) }); }
        this.d.log?.warn({ errName: (e as Error | null)?.name, pool: w.pool, permanent: e instanceof PermanentError }, 'pool not streamable');
      }
    }
    for (const c of ['mainnet', 'devnet'] as const) this.d.hub.sync(c, this.subs(c));
  }

  /** Has the feed read the pool of this object (`<cluster>:<mint>`) at least once, so its reserve changes reach the detector? */
  holds(object: string): boolean { for (const p of this.pools.values()) if (p.object === object) return true; return false; }

  stop(): void { for (const [k, p] of [...this.pools]) this.drop(k, p); }
  private drop(k: string, p: PoolState): void { for (const x of p.pending.values()) clearTimeout(x.timer); clearTimeout(p.reseedTimer); this.pools.delete(k); }

  private subs(cluster: Cluster): Sub[] {
    const out: Sub[] = [];
    for (const p of this.pools.values()) if (p.cluster === cluster) out.push(
      { key: `b|${p.pool}`, method: 'accountSubscribe', params: [p.baseVault, { encoding: 'base64', commitment: 'confirmed' }] },
      { key: `q|${p.pool}`, method: 'accountSubscribe', params: [p.quoteVault, { encoding: 'base64', commitment: 'confirmed' }] },
      { key: `l|${p.pool}`, method: 'logsSubscribe', params: [{ mentions: [p.pool] }, { commitment: 'confirmed' }] });
    return out;
  }

  /** Both vaults with their balances at one slot. */
  private async readVaults(cluster: Cluster, baseVault: string, quoteVault: string, baseMint: string, quoteMint: string) {
    const r = await within(this.d.rpc(cluster).getMultipleAccounts([address(baseVault), address(quoteVault)], { encoding: 'base64' }).send(), RPC_CALL_MS);
    const [b, q] = r.value.map((a) => (a ? bytesOf(a.data as unknown as [string, string]) : undefined));
    if (!b || !q) throw new Error('vault missing');
    if (key32(b, 0) !== baseMint || key32(q, 0) !== quoteMint) throw new PermanentError('vault mint mismatch');
    return { slot: Number(r.context.slot), base: amountAt64(b), quote: amountAt64(q) };
  }

  private async resolve(w: WatchRow, guard: boolean): Promise<PoolState> {
    const rpc = this.d.rpc(w.cluster);
    const acc = (await within(rpc.getMultipleAccounts([address(w.pool!), address(w.mint)], { encoding: 'base64' }).send(), RPC_CALL_MS)).value;
    if (!acc[0] || !acc[1]) throw new Error('pool or mint missing');
    const data = bytesOf(acc[0].data as unknown as [string, string]);
    let baseMint: string, quoteMint: string, baseVault: string, quoteVault: string;
    try {
      if (w.dex === 'damm_v2') {
        const p = parsePool(data);
        const baseIsA = p.tokenAMint === w.mint;
        [baseMint, quoteMint] = baseIsA ? [p.tokenAMint, p.tokenBMint] : [p.tokenBMint, p.tokenAMint];
        [baseVault, quoteVault] = baseIsA ? [p.tokenAVault, p.tokenBVault] : [p.tokenBVault, p.tokenAVault];
      } else if (w.dex === 'pumpswap') {
        baseMint = key32(data, PUMP.baseMint); quoteMint = key32(data, PUMP.quoteMint); baseVault = key32(data, PUMP.baseVault); quoteVault = key32(data, PUMP.quoteVault);
      } else throw new Error('unsupported dex');
    } catch (e) { throw new PermanentError((e as Error).message); }
    if (baseMint !== w.mint) throw new PermanentError('pool does not trade this mint');
    const v = await this.readVaults(w.cluster, baseVault, quoteVault, baseMint, quoteMint);
    return {
      cluster: w.cluster, pool: w.pool!, object: objectKey(w.cluster, w.mint), baseMint, quoteMint, baseVault, quoteVault, solQuote: quoteMint === WSOL_MINT, guard,
      baseDec: bytesOf(acc[1].data as unknown as [string, string])[44]!, base: v.base, quote: v.quote, lastSlot: v.slot, hist: [], pending: new Map(), logs: [], lastAttrAt: -Infinity,
    };
  }

  /** After a reconnect the stream missed what happened meanwhile: re-read both vaults (retried with backoff) and feed the difference. */
  onReopen(cluster: Cluster): void { for (const p of this.pools.values()) if (p.cluster === cluster) void this.reseed(p, 1); }

  private async reseed(p: PoolState, attempt: number): Promise<void> {
    try {
      const v = await this.readVaults(p.cluster, p.baseVault, p.quoteVault, p.baseMint, p.quoteMint);
      if (this.pools.get(`${p.cluster}|${p.pool}`) !== p || v.slot < p.lastSlot) return;
      for (const x of p.pending.values()) clearTimeout(x.timer);
      p.pending.clear();
      const prevQuote = p.quote, changed = v.base !== p.base || v.quote !== p.quote;
      p.base = v.base; p.quote = v.quote; p.lastSlot = v.slot;
      if (changed) this.publish(p, v.slot, this.now(), prevQuote);
    } catch (e) {
      if (attempt >= RESEED_BACKOFF.attempts) { this.d.log?.warn({ errName: (e as Error | null)?.name, pool: p.pool }, 'reserve re-read failed'); return; }
      p.reseedTimer = setTimeout(() => void this.reseed(p, attempt + 1), backoff(RESEED_BACKOFF, attempt));
    }
  }

  readonly onNotify: Notify = (cluster, key, result, rx) => {
    const [kind, pool] = key.split('|') as [string, string];
    const p = this.pools.get(`${cluster}|${pool}`);
    if (!p) return;
    const slot = result.context.slot;
    if (kind === 'l') {
      const v = result.value as { signature: string; err: unknown; logs: string[] };
      if (v.err) return;
      const text = v.logs.join('\n');
      p.logs.push({ sig: v.signature, slot, op: OPS.remove.test(text) ? 'remove' : OPS.swap.test(text) ? 'swap' : 'other' });
      p.logs = p.logs.slice(-30);
      if (p.anomalySlot !== undefined && slot >= p.anomalySlot - 1 && slot <= p.anomalySlot + 2) void this.attribute(p, rx);
      return;
    }
    if (slot < p.lastSlot) return; // older than the last emitted state or the re-read
    const amount = amountAt64(bytesOf((result.value as { data: [string, string] }).data));
    // Per slot: a slot goes out when both of its vaults reported, or PAIR_DELAY_MS after its first notification. A later slot never flushes an earlier one.
    const pd = p.pending.get(slot) ?? { slot };
    if (kind === 'b') pd.base = amount; else pd.quote = amount;
    p.pending.set(slot, pd);
    if (pd.base !== undefined && pd.quote !== undefined) this.flush(p, slot, rx);
    else pd.timer ??= setTimeout(() => this.flush(p, slot, this.now()), PAIR_DELAY_MS);
  };

  /** Emits the reserves of one slot. A vault that did not notify in that slot did not change: its last value is current. Older pending slots are superseded. */
  private flush(p: PoolState, slot: number, at: number): void {
    const pd = p.pending.get(slot);
    if (!pd) return;
    for (const [n, x] of p.pending) if (n <= slot) { clearTimeout(x.timer); p.pending.delete(n); }
    if (slot < p.lastSlot) return;
    const prevQuote = p.quote;
    p.base = pd.base ?? p.base; p.quote = pd.quote ?? p.quote; p.lastSlot = slot;
    this.publish(p, slot, at, prevQuote);
  }

  /** Reserve event to the detector, and the anomaly checks that start the getTransaction path and the CoinGecko attribution. */
  private publish(p: PoolState, slot: number, at: number, prevQuote: bigint | undefined): void {
    const sol = this.d.solUsd();
    this.d.detector.ingest({ type: 'reserve', object: p.object, at, slot, base: Number(p.base), quote: Number(p.quote), quoteUsd: p.solQuote && sol ? (Number(p.quote) / 1e9) * sol : undefined }, at).catch((e: Error | null) => this.d.log?.warn({ errName: e?.name }, 'reserve ingest failed'));
    p.hist = p.hist.filter((h) => at - h.at <= ATTRIBUTION_BOTH_WINDOW_MS);
    const peakBase = p.hist.reduce((m, h) => (h.base > m ? h.base : m), p.base), peakQuote = p.hist.reduce((m, h) => (h.quote > m ? h.quote : m), p.quote);
    p.hist.push({ at, base: p.base, quote: p.quote });
    if (prevQuote === undefined || prevQuote <= 0n) return;
    const outflow = Number(prevQuote - p.quote) / Number(prevQuote);
    if (outflow >= OUTFLOW_TRIGGER_SHARE) { p.anomalySlot = slot; void this.attribute(p, at); }
    const strong = outflow >= ATTRIBUTION_OUTFLOW_SHARE
      || (peakBase > 0n && peakQuote > 0n && 1 - Number(p.base) / Number(peakBase) >= ATTRIBUTION_BOTH_DROP && 1 - Number(p.quote) / Number(peakQuote) >= ATTRIBUTION_BOTH_DROP);
    if (strong && p.guard && at - p.lastAttrAt >= ATTRIBUTION_MIN_INTERVAL_MS) {
      p.lastAttrAt = at;
      void this.d.attribute?.({ cluster: p.cluster, pool: p.pool, object: p.object })?.catch((e: Error | null) => this.d.log?.warn({ errName: e?.name }, 'attribution failed'));
    }
  }

  /** getTransaction for the signatures of the anomaly slot: signer, operation type and the amounts of that transaction itself -> liquidity / trade events. */
  private async attribute(p: PoolState, rx: number): Promise<void> {
    const todo = p.logs.filter((l) => l.op !== 'other' && !this.seen.has(l.sig) && !this.inflight.has(l.sig) && p.anomalySlot !== undefined && l.slot >= p.anomalySlot - 1 && l.slot <= p.anomalySlot + 2).slice(0, 3);
    for (const l of todo) {
      this.inflight.add(l.sig);
      try {
        let tx = await this.fetchTx(p, l.sig);
        if (!tx) { await new Promise((r) => setTimeout(r, TX_RETRY_MS)); tx = await this.fetchTx(p, l.sig); } // the node may not have indexed it yet
        const signer = tx?.transaction.message.accountKeys[0];
        if (!tx || !signer || tx.meta?.err) continue; // not marked seen: the other source may still bring it
        // Block time (whole seconds), never in the future: a skewed node clock must not push the engine's "newest" ahead.
        const now = this.now(), at = tx.blockTime ? Math.min(Number(tx.blockTime) * 1000, now) : now;
        if (l.op === 'remove') await this.d.detector.ingest({ type: 'liquidity', object: p.object, at, kind: 'remove', provider: signer }, rx);
        else {
          const keys = [...tx.transaction.message.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
          const bd = vaultDelta(tx.meta, keys, p.baseVault), qd = vaultDelta(tx.meta, keys, p.quoteVault);
          if (bd !== 0n) { // a transaction that did not move the base vault is not a trade of this pool
            const sol = this.d.solUsd();
            await this.d.detector.ingest({
              type: 'trade', sig: l.sig, object: p.object, at, side: bd > 0n ? 'sell' : 'buy', wallet: signer, // base vault grew: the token was sold into the pool
              amount: Math.abs(Number(bd)) / 10 ** p.baseDec, usd: p.solQuote && sol ? (Math.abs(Number(qd)) / 1e9) * sol : undefined,
            }, rx);
          }
        }
        this.seen.add(l.sig); // only after a successful ingest
      } catch (e) { this.d.log?.warn({ errName: (e as Error | null)?.name }, 'getTransaction failed'); }
      finally { this.inflight.delete(l.sig); }
    }
  }

  private async fetchTx(p: PoolState, sig: string) {
    return await within(this.d.rpc(p.cluster).getTransaction(sig as never, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'confirmed' } as never).send(), RPC_CALL_MS) as unknown as
      { blockTime?: number | bigint | null; transaction: { message: { accountKeys: string[] } }; meta?: TxMeta } | null;
  }
}

/** Balance change of one token account inside one transaction (post - pre of its token balance entry). */
function vaultDelta(meta: TxMeta | undefined, keys: string[], vault: string): bigint {
  const i = keys.indexOf(vault);
  const amount = (l: TxMeta['preTokenBalances']) => BigInt(l?.find((b) => b.accountIndex === i)?.uiTokenAmount.amount ?? '0');
  return i < 0 ? 0n : amount(meta?.postTokenBalances) - amount(meta?.preTokenBalances);
}
