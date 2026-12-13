import { describe, expect, it } from 'vitest';
import { HEARTBEAT_KEY, HEARTBEAT_TTL_S, readHeartbeat, writeHeartbeat } from './heartbeat.js';

describe('worker heartbeat', () => {
  it('write puts the ISO time under the key with a TTL; read returns it', async () => {
    const store = new Map<string, string>(); const calls: unknown[][] = [];
    const redis = { set: (async (...a: unknown[]) => { calls.push(a); store.set(a[0] as string, a[1] as string); return 'OK'; }) as never, get: (async (k: string) => store.get(k) ?? null) as never };
    await writeHeartbeat(redis, new Date('2026-12-12T10:00:00.000Z'));
    expect(calls[0]).toEqual([HEARTBEAT_KEY, '2026-12-12T10:00:00.000Z', 'EX', HEARTBEAT_TTL_S]);
    expect(await readHeartbeat(redis)).toBe('2026-12-12T10:00:00.000Z');
  });
  it('absent, malformed or failing Redis is null', async () => {
    expect(await readHeartbeat({ get: (async () => null) as never })).toBeNull();
    expect(await readHeartbeat({ get: (async () => 'not a time') as never })).toBeNull();
    for (const bad of ['2026-12-13', 'Sun Dec 13 2026']) expect(await readHeartbeat({ get: (async () => bad) as never })).toBeNull();
    expect(await readHeartbeat({ get: (async () => { throw new Error('down'); }) as never })).toBeNull();
  });
});
