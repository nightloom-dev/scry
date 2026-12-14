import { LiveMessage } from '@scry/shared';
import type { Redis } from 'ioredis';
import { backoffMs } from '../backoff.js';
import type { CreditGovernor } from '../cg/client.js';
import type { WsLike } from '../worker/stream-hub.js';
import { LIVE_MAX_POOLS, LIVE_WANT_KEY, livePoolChannel } from './config.js';
import { errName } from '../api/log.js';

/** CoinGecko WebSocket. The API key travels in this header, never in the URL. */
export const STATS_URL = 'wss://stream.coingecko.com/v1';
export const STATS_KEY_HEADER = 'x-cg-pro-api-key';
export const STATS_CHANNEL = 'OnchainPoolStats';
/** The wanted set is read this often (and the connection closes after the set has been empty for this long). */
export const STATS_READ_MS = 5000;
/** CoinGecko pings every 10 s (measured live); silence for this long is a dead connection. */
export const STATS_DEAD_MS = 30_000;
export const STATS_BACKOFF = { baseMs: 1000, maxMs: 60_000 } as const;
/** One WebSocket message costs 0.1 credit (charged to the governor; measured live: 425 messages = 42 credits). */
export const STATS_MESSAGE_CREDITS = 0.1;
/** Lowest priority (P3): the governor refuses it first when spending runs ahead of the daily pace. */
export const STATS_PRIORITY = 3;
// Fixed hold after a refusal (the spec gives no length for "until the governor's next window"); then the governor is asked again.
export const STATS_REFUSED_HOLD_MS = 5 * 60_000;
/** `{code: 2000}` answers a successful subscription (measured live). */
const STATS_CODE_OK = 2000;
const SOLANA = 'solana:';

/** Handlers off, but an `error` listener stays: a closed socket's late error (ws emits one when closed while CONNECTING) must never be thrown. */
const detach = (ws: WsLike): void => { ws.onopen = ws.onmessage = ws.onclose = null; ws.onerror = () => {}; };

export type StatsLog = { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
export type StatsDeps = {
  redis: Pick<Redis, 'zremrangebyscore' | 'zrevrange' | 'publish'>;
  governor: Pick<CreditGovernor, 'allows' | 'charge'>;
  /** Without a key there is no connection at all. */
  apiKey: string | undefined;
  factory: (url: string, headers: Record<string, string>) => WsLike & { terminate?: () => void };
  log: StatsLog;
  wantKey?: string; now?: () => number; random?: () => number;
};

const identifier = JSON.stringify({ channel: STATS_CHANNEL });
const poolsCmd = (action: 'set_pools' | 'unset_pools', pools: string[]) =>
  JSON.stringify({ command: 'message', identifier, data: JSON.stringify({ 'network_id:pool_addresses': pools.map((p) => SOLANA + p), action }) });

/** Window `m5` of an OnchainPoolStats message as the contract's `stats`; undefined when it does not parse. */
export function toStats(m5: unknown): LiveMessage | undefined {
  const w = (m5 ?? {}) as Record<string, unknown>;
  const r = LiveMessage.safeParse({ type: 'stats', buyers5m: w.by, sellers5m: w.sl, buyUsd5m: w.bvo, sellUsd5m: w.svo });
  return r.success ? r.data : undefined;
}

/** One CoinGecko connection, channel OnchainPoolStats, for the pools in the wanted zset. `stop()` leaves no socket and no timer. */
export class StatsStream {
  private readonly wantKey: string;
  private readonly now: () => number;
  private readonly random: () => number;
  private ws?: WsLike & { terminate?: () => void };
  private tick?: NodeJS.Timeout; private retry?: NodeJS.Timeout; private dead?: NodeJS.Timeout;
  private stopped = false; private channelUp = false; private attempt = 0;
  private wanted: string[] = [];          // latest read, newest expiry first, at most LIVE_MAX_POOLS
  private told = new Set<string>();       // pools the server has been asked for on this connection
  private emptySince?: number; private holdUntil = 0; private noKeyLogged = false;
  private createLogged = false;
  private codesLogged = new Set<unknown>();
  dropped = 0;

  constructor(private readonly d: StatsDeps) {
    this.wantKey = d.wantKey ?? LIVE_WANT_KEY;
    this.now = d.now ?? Date.now;
    this.random = d.random ?? Math.random;
  }

  start(): void {
    if (this.tick || this.stopped) return;
    if (!this.d.apiKey) { if (!this.noKeyLogged) { this.noKeyLogged = true; this.d.log.info({}, 'COINGECKO_API_KEY is not set: no pool stats stream'); } return; }
    this.tick = setInterval(() => void this.read(), STATS_READ_MS);
    void this.read();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.tick); clearTimeout(this.retry); clearTimeout(this.dead);
    this.tick = this.retry = this.dead = undefined;
    this.close();
  }

  private async read(): Promise<void> {
    const t = this.now();
    try {
      await this.d.redis.zremrangebyscore(this.wantKey, '-inf', t);
      this.wanted = await this.d.redis.zrevrange(this.wantKey, 0, LIVE_MAX_POOLS - 1);
    } catch (e) { this.d.log.warn({ errName: errName(e) }, 'stats: reading the wanted pools failed'); return; }
    if (this.stopped) return;
    if (t < this.holdUntil) this.wanted = [];
    if (this.wanted.length === 0) {
      this.emptySince ??= t;
      if (this.ws && t - this.emptySince >= STATS_READ_MS) { this.close(); this.attempt = 0; }
      return;
    }
    this.emptySince = undefined;
    if (!this.ws && !this.retry) this.connect();
    else this.reconcile();
  }

  private connect(): void {
    let ws: NonNullable<StatsStream['ws']>;
    try { ws = this.d.factory(STATS_URL, { [STATS_KEY_HEADER]: this.d.apiKey! }); } catch (e) {
      if (!this.createLogged) { this.createLogged = true; this.d.log.warn({ errName: errName(e) }, 'stats: could not create the socket'); }
      this.reconnect(); return;
    }
    this.ws = ws; this.channelUp = false; this.told.clear();
    this.d.log.info({ host: new URL(STATS_URL).host }, 'stats: connecting');
    this.arm(); // bounds the handshake too: a connect that never completes is a dead connection after STATS_DEAD_MS
    ws.onopen = () => this.arm();
    ws.onmessage = (e) => this.onMessage(String(e.data));
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => { if (this.ws === ws) { this.ws = undefined; this.channelUp = false; clearTimeout(this.dead); this.reconnect(); } };
  }

  private reconnect(): void {
    if (this.stopped || this.retry) return;
    const cap = backoffMs(STATS_BACKOFF.baseMs, STATS_BACKOFF.maxMs, this.attempt++);
    this.retry = setTimeout(() => { this.retry = undefined; if (!this.stopped && this.wanted.length) this.connect(); }, cap / 2 + this.random() * (cap / 2));
  }

  /** Close for good (this connection only): no reconnect, no watchdog. */
  private close(): void {
    const ws = this.ws; this.ws = undefined; this.channelUp = false; this.told.clear();
    clearTimeout(this.dead); this.dead = undefined;
    if (!ws) return;
    detach(ws);
    ws.close();
  }

  private arm(): void {
    clearTimeout(this.dead);
    this.dead = setTimeout(() => {
      this.d.log.warn({}, 'stats: no heartbeat, dropping the connection');
      const ws = this.ws; if (!ws) return;
      this.ws = undefined; this.channelUp = false; detach(ws);
      (ws.terminate ?? ws.close).call(ws);
      this.reconnect();
    }, STATS_DEAD_MS);
  }

  private onMessage(raw: string): void {
    this.arm();
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { this.dropped++; return; }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const m = parsed as Record<string, unknown>;
    if (m.type === 'welcome') { this.ws?.send(JSON.stringify({ command: 'subscribe', identifier })); return; }
    if (m.type === 'confirm_subscription') { this.channelUp = true; this.attempt = 0; this.reconcile(); return; }
    if (m.type === 'reject_subscription') { this.d.log.warn({}, 'stats: subscription rejected, holding'); this.hold(); this.close(); return; }
    if (m.type === 'disconnect') {
      this.d.log.warn({ reason: typeof m.reason === 'string' ? m.reason.slice(0, 100) : undefined }, 'stats: server disconnect');
      if (m.reconnect === false) { this.hold(); this.close(); } // otherwise the close that follows takes the normal reconnect path
      return;
    }
    // Only a flat message with a pool address is data (measured on the live stream 13.12); every other frame is a service frame and is free.
    if (typeof m.pa !== 'string') { this.service(m); return; }
    this.d.governor.charge(STATS_PRIORITY, STATS_MESSAGE_CREDITS);
    if (!this.d.governor.allows(STATS_PRIORITY)) { this.refuse(); return; }
    const pa = m.pa;
    const stats = toStats(m.m5);
    if (!stats || !this.wanted.includes(pa)) { if (!stats) this.dropped++; return; }
    void this.d.redis.publish(livePoolChannel(pa), JSON.stringify(stats)).catch(() => { /* the next message replaces it */ });
  }

  /** `{code, message}` answers (with `uuid` before the welcome) and pings: no charge. A code other than success is logged once, never interpreted. */
  private service(m: Record<string, unknown>): void {
    if (m.code === undefined || m.code === STATS_CODE_OK || this.codesLogged.has(m.code)) return;
    this.codesLogged.add(m.code);
    this.d.log.warn({ code: typeof m.code === 'number' || typeof m.code === 'string' ? m.code : undefined }, 'stats: unexpected service code');
  }

  /** Unsubscribe everything and ask for nothing until the hold ends. */
  private hold(): void { this.holdUntil = this.now() + STATS_REFUSED_HOLD_MS; this.wanted = []; }

  private refuse(): void {
    this.hold();
    this.d.log.warn({}, 'stats: credit governor refused, unsubscribed');
    this.reconcile();
  }

  private reconcile(): void {
    if (!this.ws || !this.channelUp) return;
    const want = new Set(this.wanted);
    const gone = [...this.told].filter((p) => !want.has(p));
    const added = this.wanted.filter((p) => !this.told.has(p));
    if (gone.length) this.ws.send(poolsCmd('unset_pools', gone));
    if (added.length) this.ws.send(poolsCmd('set_pools', this.wanted));
    this.told = want;
  }
}
