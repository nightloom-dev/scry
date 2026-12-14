import { describe, expect, it, vi } from 'vitest';
import radarToken from '@scry/shared/fixtures/radarToken.json';
import { ACCESS_TOKEN_KEY, createApi } from '../../../lib/api/client';
import { memoryStore } from '../../../lib/api/storage';
import { outcomeKey, settleSign } from '../../wallet/util/sign-bundle';
import { signErrorView } from '../../wallet/util/sign-error-view';
import { ageSec } from './updated-note';
import { TIP_AMOUNTS, prepareTip, savingFlags, showHeldLock, tipLockId } from './skr-tip';

describe('tip block view', () => {
  it('the held lock is hidden while signing and once the outcome is "sent"', () => {
    const lock = { signatures: [], at: 1 };
    expect(showHeldLock(lock, true, { isPending: true })).toBe(false);
    expect(showHeldLock(lock, true, { isPending: false, data: {} })).toBe(false);
    expect(showHeldLock(lock, true, { isPending: false })).toBe(true);
    expect(showHeldLock(lock, false, { isPending: true })).toBe(true); // the lock of another flag
    expect(showHeldLock(undefined, true, { isPending: false })).toBe(false);
  });
  it('flag age in seconds uses the shared ageSec', () => {
    expect(ageSec('2026-12-11T18:30:00Z', Date.parse('2026-12-11T18:32:00Z'))).toBe(120);
    expect(ageSec('2026-12-11T18:30:00Z', 0)).toBe(0);
  });
});

const SIG = '5'.repeat(88);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** The boundary is fetch (the server) and the wallet; prepareTip, settleSign and txConfirm are real. */
async function setup() {
  const store = memoryStore();
  await store.set(ACCESS_TOKEN_KEY, 'jwt');
  const calls: { url: string; body: unknown }[] = [];
  const f = vi.fn<typeof fetch>(async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), body });
    if (String(url).endsWith('/v1/skr/tip/prepare')) {
      return json({ orderId: null, bundle: { cluster: 'devnet', transactions: [{ purpose: 'tip', tx: 'AQID', description: { key: 'skr.tip', params: {} }, refId: body.flagId }] } });
    }
    return json({ status: 'confirmed', refId: body.refId });
  });
  return { api: createApi({ baseUrl: 'http://x', store, fetch: f }), calls };
}
const confirmVia = (api: Awaited<ReturnType<typeof setup>>['api'], cluster: 'devnet' | 'mainnet') => (p: Parameters<Parameters<typeof settleSign>[4]>[0]) => api('txConfirm', { body: { ...p, cluster } });

describe('SKR tips', () => {
  it('Radar fixture has a confirmed flag; without the field the list is empty', () => {
    expect(savingFlags(radarToken).map((f) => f.id)).toEqual(['flag_demo_1']);
    expect(savingFlags({})).toEqual([]);
    expect(tipLockId('flag_demo_1')).toBe('tip:flag_demo_1');
  });

  it.each(TIP_AMOUNTS)('%i SKR: prepare -> signAndSend -> txConfirm with purpose tip', async (amount) => {
    const { api, calls } = await setup();
    const bundle = await prepareTip(api, 'flag_demo_1', amount);
    const sign = vi.fn(async () => [SIG]);
    const res = await settleSign('mwa', bundle, await sign(), undefined, confirmVia(api, bundle.cluster));
    expect(calls[0].body).toEqual({ flagId: 'flag_demo_1', amount });
    expect(calls[1]).toMatchObject({ url: 'http://x/v1/tx/confirm', body: { purpose: 'tip', signature: SIG, refId: 'flag_demo_1', cluster: 'devnet' } });
    expect(res.confirms).toEqual(['confirmed']);
    expect(outcomeKey(res, 'skr.tip')).toBe('skr.tip.done');
  });

  it('amounts are only 10/50/100', () => {
    expect(TIP_AMOUNTS).toEqual([10, 50, 100]);
  });

  it('canceled in the wallet: throws without txConfirm, the UI stays silent', async () => {
    const { api, calls } = await setup();
    const bundle = await prepareTip(api, 'flag_demo_1', 10);
    const cancel = { code: 'cancelled' };
    await expect(settleSign('seeker', bundle, [], cancel, confirmVia(api, 'devnet'))).rejects.toBe(cancel);
    expect(calls.map((c) => c.url)).toEqual(['http://x/v1/skr/tip/prepare']);
    expect(signErrorView(cancel, undefined, undefined, 'seeker')).toBeNull();
  });
});
