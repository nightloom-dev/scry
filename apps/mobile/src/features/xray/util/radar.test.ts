import { AUTH_HEADER } from '@scry/shared';
import radarToken from '@scry/shared/fixtures/radarToken.json';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_TOKEN_KEY, clearSession, createApi } from '../../../lib/api/client';
import { fixtures } from '../../../lib/api/fixtures';
import { memoryStore } from '../../../lib/api/storage';
import { castVote, hasSgt, radarSummaryText, radarTotal, shouldSendVote } from './radar';

const session = (sgtMints: string[]) => ({ ...(fixtures.siwsVerify as object), user: { address: 'A'.repeat(40), sgtMints } });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const MINT = radarToken.mint;

/** Логин через настоящий клиент (fetch — единственная граница), чтобы SGT попал в хранилище как в приложении. */
async function login(sgtMints: string[]) {
  const store = memoryStore();
  const f = vi.fn<typeof fetch>(async (url) => json(String(url).endsWith('/v1/radar/votes') ? fixtures.radarVote : session(sgtMints)));
  const api = createApi({ baseUrl: 'http://x', store, fetch: f });
  await api('siwsVerify', { body: {} as never });
  return { store, api, f };
}

describe('сводка Crowd Radar', () => {
  it('фикстура: 214 проверок, 31 из 38 голосов danger -> 81%', () => {
    expect(radarSummaryText(radarToken)).toBe('Checked by 214 Seeker owners · 81% flagged rug risk');
  });
  it('без голосов — только число проверок, без процента', () => {
    expect(radarSummaryText({ sgtCheckers24h: 3, votes: { danger: 0, clone: 0, safe: 0 } })).toBe('Checked by 3 Seeker owners');
  });
  it('повтор той же метки не уходит, другая — уходит', () => {
    expect([shouldSendVote('danger'), shouldSendVote('danger', 'danger'), shouldSendVote('safe', 'danger')]).toEqual([true, false, true]);
  });
});

describe('голосование только с SGT', () => {
  it('без SGT голосовать нельзя; с SGT можно; выход сбрасывает', async () => {
    expect(await hasSgt((await login([])).store)).toBe(false);
    const { store } = await login(['Sgt1111111111111111111111111111111111111111']);
    expect(await hasSgt(store)).toBe(true);
    await clearSession(store);
    expect(await hasSgt(store)).toBe(false);
  });

  it('голос уходит с меткой и JWT; другая метка — новый запрос с новой меткой (перезапись на сервере)', async () => {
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

describe('radarTotal', () => {
  it('сумма голосов', () => {
    expect(radarTotal({ votes: { danger: 2, clone: 3, safe: 4 } })).toBe(9)
  })
})
