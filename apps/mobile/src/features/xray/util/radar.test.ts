import { AUTH_HEADER } from '@scry/shared';
import radarToken from '@scry/shared/fixtures/radarToken.json';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_TOKEN_KEY, clearSession, createApi } from '../../../lib/api/client';
import { fixtures } from '../../../lib/api/fixtures';
import { memoryStore } from '../../../lib/api/storage';
import { hasSgt } from '../../wallet/data-access/sgt-query';
import { castVote, radarNote, radarSummaryText, radarTotal, shouldSendVote } from './radar';

const session = (sgtMints: string[]) => ({ ...(fixtures.siwsVerify as object), user: { address: 'A'.repeat(40), sgtMints } });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const MINT = radarToken.mint;

/** Logs in through the real client (fetch is the only boundary) so the SGT lands in storage as it does in the app. */
async function login(sgtMints: string[]) {
  const store = memoryStore();
  const f = vi.fn<typeof fetch>(async (url) => json(String(url).endsWith('/v1/radar/votes') ? fixtures.radarVote : session(sgtMints)));
  const api = createApi({ baseUrl: 'http://x', store, fetch: f });
  await api('siwsVerify', { body: {} as never });
  return { store, api, f };
}

describe('Crowd Radar summary', () => {
  it('fixture: 214 checks, 31 of 38 votes are danger -> 81%', () => {
    expect(radarSummaryText(radarToken)).toBe('Checked by 214 Seeker owners · 81% flagged rug risk');
  });
  it('without votes shows only the check count, no percentage', () => {
    expect(radarSummaryText({ sgtCheckers24h: 3, votes: { danger: 0, clone: 0, safe: 0 } })).toBe('Checked by 3 Seeker owners');
  });
  it('the same label is not resent, a different one is', () => {
    expect([shouldSendVote('danger'), shouldSendVote('danger', 'danger'), shouldSendVote('safe', 'danger')]).toEqual([true, false, true]);
  });
});

describe('SGT and vote', () => {
  it('hasSgt: false without an SGT, true with one, and logout resets it', async () => {
    expect(await hasSgt((await login([])).store)).toBe(false);
    const { store } = await login(['Sgt1111111111111111111111111111111111111111']);
    expect(await hasSgt(store)).toBe(true);
    await clearSession(store);
    expect(await hasSgt(store)).toBe(false);
  });

  it('the vote is sent with the label and JWT; a different label is a new request with the new label (overwritten on the server)', async () => {
    const { api, f, store } = await login(['Sgt1111111111111111111111111111111111111111']);
    await castVote(api, MINT, 'danger');
    await castVote(api, MINT, 'safe');
    const votes = f.mock.calls.filter(([u]) => String(u).endsWith('/v1/radar/votes'));
    expect(votes.map(([, init]) => JSON.parse((init as RequestInit).body as string))).toEqual([
      { mint: MINT, label: 'danger' },
      { mint: MINT, label: 'safe' },
    ]);
    expect(((votes[0]![1] as RequestInit).headers as Record<string, string>)[AUTH_HEADER]).toBe(`Bearer ${await store.get(ACCESS_TOKEN_KEY)}`);
  });
});

describe('vote without an SGT (ADR-0019)', () => {
  it('without an SGT the vote is sent with the JWT and the weighted:false response reaches the caller', async () => {
    const store = memoryStore();
    const f = vi.fn<typeof fetch>(async (url) => json(String(url).endsWith('/v1/radar/votes') ? { weighted: false } : session([])));
    const api = createApi({ baseUrl: 'http://x', store, fetch: f });
    await api('siwsVerify', { body: {} as never });
    expect(await hasSgt(store)).toBe(false);
    expect(await castVote(api, MINT, 'safe')).toEqual({ weighted: false });
    const vote = f.mock.calls.find(([u]) => String(u).endsWith('/v1/radar/votes'))!;
    expect(((vote[1] as RequestInit).headers as Record<string, string>)[AUTH_HEADER]).toBe(`Bearer ${await store.get(ACCESS_TOKEN_KEY)}`);
  });
  it('note: a hint before voting without an SGT; weighted:false gives unweighted; weighted:true, or an SGT before voting, gives nothing', () => {
    const base = { signedIn: true, voted: false, weighted: true };
    expect(radarNote({ ...base, sgt: false })).toBe('hint');
    expect(radarNote({ ...base, sgt: true })).toBeNull();
    expect(radarNote({ ...base, sgt: undefined })).toBeNull();
    expect(radarNote({ ...base, sgt: false, voted: true, weighted: false })).toBe('unweighted');
    expect(radarNote({ ...base, sgt: false, voted: true })).toBeNull();
    expect(radarNote({ ...base, sgt: true, voted: true })).toBeNull();
    expect(radarNote({ ...base, signedIn: false, sgt: false })).toBeNull();
  });
});

describe('radarTotal', () => {
  it('sums the votes', () => {
    expect(radarTotal({ votes: { danger: 2, clone: 3, safe: 4 } })).toBe(9)
  })
})
