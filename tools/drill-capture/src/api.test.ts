import { describe, expect, it } from 'vitest';
import { CgClient, CgError, CreditGovernor } from '../../../apps/server/src/cg/client.js';

describe('raw gets', () => {
  it('a raw call refused by the governor is the refusal error, never a cached parsed object', async () => {
    const day = 86_400_000, now = () => 10 * day + day / 2; // half a day in
    const governor = new CreditGovernor(1000, now);
    governor.charge(0, 700); // far ahead of the pace: P3 is refused
    const cached = JSON.stringify({ d: { cached: true }, t: new Date(now()).toISOString() });
    const client = new CgClient({ apiKey: 'FAKE', governor, cache: { get: async () => cached, set: async () => undefined }, now, fetch: async () => { throw new Error('no network'); } });
    await expect(client.get('/x', {}, { ttlSec: 60, priority: 3, raw: true })).rejects.toBeInstanceOf(CgError);
    await expect(client.get('/x', {}, { ttlSec: 60, priority: 3 })).resolves.toMatchObject({ data: { cached: true } }); // the parsed path is unchanged
  });
});
