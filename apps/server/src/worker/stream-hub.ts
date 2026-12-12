import type { Cluster } from '@scry/shared';
import { backoffMs } from '../backoff.js';
import { WS_BACKOFF, WS_PING_MS } from '../detector/detector.config.js';

/** The slice of WebSocket the hub uses (global WebSocket on Node 24 satisfies it; tests pass a fake). */
export interface WsLike {
  send(data: string): void; close(): void;
  onopen: (() => void) | null; onclose: (() => void) | null; onerror: (() => void) | null; onmessage: ((e: { data: unknown }) => void) | null;
}
export type Sub = { key: string; method: 'accountSubscribe' | 'logsSubscribe'; params: unknown[] };
export type Notify = (cluster: Cluster, key: string, result: { context: { slot: number }; value: unknown }, rx: number) => void;
export type HubOpts = { url: (c: Cluster) => string; factory: (url: string) => WsLike; onNotify: Notify; /** Called after every open (the first too) once the subscriptions are sent: state may have changed meanwhile. */ onOpen?: (c: Cluster) => void; now?: () => number; random?: () => number };

class Conn {
  private subs = new Map<string, Sub>();
  private pending = new Map<number, string>(); // request id -> sub key
  private active = new Map<number, string>(); // subscription id -> key
  private ids = new Map<string, number>(); // key -> subscription id
  private ws?: WsLike; private open = false; private attempt = 0; private seq = 0; private stopped = false;
  private retry?: NodeJS.Timeout; private ping?: NodeJS.Timeout;
  constructor(private cluster: Cluster, private o: HubOpts) {}

  sync(next: Sub[]): void {
    const keep = new Set(next.map((s) => s.key));
    for (const k of this.subs.keys()) if (!keep.has(k)) { const id = this.ids.get(k); if (id !== undefined && this.open) this.send({ method: id >= 0 ? this.unsub(k) : '', params: [id] }); this.drop(k); }
    for (const s of next) if (!this.subs.has(s.key)) { this.subs.set(s.key, s); if (this.open) this.subscribe(s); }
    if (!this.ws && next.length && !this.stopped) this.connect();
  }
  stop(): void { this.stopped = true; clearTimeout(this.retry); clearInterval(this.ping); this.ws?.close(); }

  private unsub(k: string) { return this.subs.get(k)!.method === 'accountSubscribe' ? 'accountUnsubscribe' : 'logsUnsubscribe'; }
  private drop(k: string) { const id = this.ids.get(k); if (id !== undefined) this.active.delete(id); this.ids.delete(k); this.subs.delete(k); }
  private send(m: { method: string; params: unknown[] }) { this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id: ++this.seq, ...m })); }
  private subscribe(s: Sub) { this.pending.set(this.seq + 1, s.key); this.send({ method: s.method, params: s.params }); }

  private connect(): void {
    const ws = this.o.factory(this.o.url(this.cluster));
    this.ws = ws;
    ws.onopen = () => {
      this.open = true; this.attempt = 0;
      this.pending.clear(); this.active.clear(); this.ids.clear();
      for (const s of this.subs.values()) this.subscribe(s); // resubscribe everything on a new socket
      this.ping = setInterval(() => this.send({ method: 'ping', params: [] }), WS_PING_MS); // keepalive; the error reply is ignored
      this.o.onOpen?.(this.cluster); // every open, the first too: a change between a seed read and the subscription must not be lost
    };
    ws.onmessage = (e) => this.message(String(e.data));
    ws.onerror = () => {}; // a close follows
    ws.onclose = () => {
      this.open = false; this.ws = undefined; clearInterval(this.ping);
      if (this.stopped) return;
      const cap = backoffMs(WS_BACKOFF.baseMs, WS_BACKOFF.maxMs, this.attempt++);
      this.retry = setTimeout(() => { if (this.subs.size) this.connect(); }, cap / 2 + (this.o.random ?? Math.random)() * (cap / 2));
    };
  }

  private message(raw: string): void {
    let m: { id?: number; result?: unknown; method?: string; params?: { subscription: number; result: { context: { slot: number }; value: unknown } } };
    try { m = JSON.parse(raw); } catch { return; }
    if (m.id !== undefined && typeof m.result === 'number') {
      const key = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (key && this.subs.has(key)) { this.active.set(m.result, key); this.ids.set(key, m.result); }
    } else if (m.params) {
      const key = this.active.get(m.params.subscription);
      if (key) this.o.onNotify(this.cluster, key, m.params.result, (this.o.now ?? Date.now)());
    }
  }
}

/** One WebSocket per cluster with accountSubscribe/logsSubscribe subscriptions; reconnects with jittered exponential backoff and resubscribes. */
export class StreamHub {
  private conns = new Map<Cluster, Conn>();
  constructor(private o: HubOpts) {}
  sync(cluster: Cluster, subs: Sub[]): void {
    let c = this.conns.get(cluster);
    if (!c) this.conns.set(cluster, (c = new Conn(cluster, this.o)));
    c.sync(subs);
  }
  stop(): void { for (const c of this.conns.values()) c.stop(); this.conns.clear(); }
}
