import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WS_BACKOFF } from '../detector/detector.config.js';
import { StreamHub, type Sub, type WsLike } from './stream-hub.js';

class FakeWs implements WsLike {
  sent: { id: number; method: string; params: unknown[] }[] = [];
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() { this.onclose?.(); }
  reply(id: number, result: number) { this.onmessage?.({ data: JSON.stringify({ jsonrpc: '2.0', id, result }) }); }
  notify(subscription: number, slot: number, value: unknown) { this.onmessage?.({ data: JSON.stringify({ method: 'accountNotification', params: { subscription, result: { context: { slot }, value } } }) }); }
}
const A: Sub = { key: 'b|P', method: 'accountSubscribe', params: ['VAULT', { encoding: 'base64' }] };
const L: Sub = { key: 'l|P', method: 'logsSubscribe', params: [{ mentions: ['P'] }] };

describe('StreamHub', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    const sockets: FakeWs[] = []; const got: unknown[][] = [];
    const hub = new StreamHub({ url: () => 'wss://x', factory: () => { const w = new FakeWs(); sockets.push(w); return w; }, random: () => 0, now: () => 42,
      onNotify: (c, k, r, rx) => got.push([c, k, r.context.slot, rx]) });
    return { sockets, got, hub };
  };
  const subscribes = (w: FakeWs) => w.sent.filter((m) => m.method.endsWith('Subscribe'));

  it('subscribes after open, routes notifications by subscription id', () => {
    const { sockets, got, hub } = setup();
    hub.sync('devnet', [A, L]);
    sockets[0]!.onopen!();
    const subs = subscribes(sockets[0]!);
    expect(subs.map((s) => s.method)).toEqual(['accountSubscribe', 'logsSubscribe']);
    sockets[0]!.reply(subs[0]!.id, 77);
    sockets[0]!.notify(77, 9, { data: ['AA==', 'base64'] });
    expect(got).toEqual([['devnet', 'b|P', 9, 42]]);
  });

  it('reconnects with exponential backoff and resubscribes everything', () => {
    const { sockets, hub } = setup();
    hub.sync('mainnet', [A, L]);
    sockets[0]!.onopen!();
    sockets[0]!.onclose!();
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(WS_BACKOFF.baseMs / 2);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onclose!(); // never opened: attempt 2, longer wait
    vi.advanceTimersByTime(WS_BACKOFF.baseMs * 2 / 2 - 1);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    sockets[2]!.onopen!();
    expect(subscribes(sockets[2]!).map((s) => s.method)).toEqual(['accountSubscribe', 'logsSubscribe']);
    // backoff resets after a successful open
    sockets[2]!.onclose!();
    vi.advanceTimersByTime(WS_BACKOFF.baseMs / 2);
    expect(sockets).toHaveLength(4);
  });

  it('a changed subscription list unsubscribes the removed and subscribes the new one; stop closes for good', () => {
    const { sockets, hub } = setup();
    hub.sync('devnet', [A]);
    sockets[0]!.onopen!();
    sockets[0]!.reply(subscribes(sockets[0]!)[0]!.id, 5);
    hub.sync('devnet', [L]);
    const methods = sockets[0]!.sent.map((m) => m.method);
    expect(methods).toContain('accountUnsubscribe');
    expect(methods.filter((m) => m === 'logsSubscribe')).toHaveLength(1);
    hub.stop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });
});
