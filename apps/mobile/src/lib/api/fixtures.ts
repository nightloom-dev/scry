// Мок-ответы по фикстурам @scry/shared (A-17). Статические импорты: Metro не умеет динамический require.
// Вариант по умолчанию — файл без суффикса, иначе первый вариант (.clean / .danger).
import type { RouteName } from '@scry/shared';
import authInstall from '@scry/shared/fixtures/authInstall.json';
import devices from '@scry/shared/fixtures/devices.json';
import discover from '@scry/shared/fixtures/discover.json';
import drill from '@scry/shared/fixtures/drill.json';
import drillSetup from '@scry/shared/fixtures/drillSetup.json';
import drillStart from '@scry/shared/fixtures/drillStart.json';
import exitPrepare from '@scry/shared/fixtures/exitPrepare.json';
import guardCancelPrepare from '@scry/shared/fixtures/guardCancelPrepare.json';
import guardPrepare from '@scry/shared/fixtures/guardPrepare.json';
import guardUpdatePrepare from '@scry/shared/fixtures/guardUpdatePrepare.json';
import guards from '@scry/shared/fixtures/guards.json';
import incident from '@scry/shared/fixtures/incident.json';
import incidentAck from '@scry/shared/fixtures/incidentAck.json';
import incidents from '@scry/shared/fixtures/incidents.json';
import radarToken from '@scry/shared/fixtures/radarToken.json';
import radarVote from '@scry/shared/fixtures/radarVote.json';
import receipt from '@scry/shared/fixtures/receipt.json';
import resolve from '@scry/shared/fixtures/resolve.json';
import resolveQuick from '@scry/shared/fixtures/resolveQuick.json';
import skrStatus from '@scry/shared/fixtures/skrStatus.json';
import skrTipPrepare from '@scry/shared/fixtures/skrTipPrepare.json';
import siwsChallenge from '@scry/shared/fixtures/siwsChallenge.json';
import siwsVerify from '@scry/shared/fixtures/siwsVerify.json';
import tradeQuote from '@scry/shared/fixtures/tradeQuote.json';
import txConfirm from '@scry/shared/fixtures/txConfirm.json';
import xrayRwa from '@scry/shared/fixtures/xrayRwa.json';
import xrayTicker from '@scry/shared/fixtures/xrayTicker.json';
import xrayTokenClean from '@scry/shared/fixtures/xrayToken.clean.json';
import xrayTokenDanger from '@scry/shared/fixtures/xrayToken.danger.json';
import xrayTokenDeepDanger from '@scry/shared/fixtures/xrayTokenDeep.danger.json';
import xrayWallet from '@scry/shared/fixtures/xrayWallet.json';

// Поля ADR-0024, которых нет в shared-фикстурах (их сверяют серверные тесты по ключам, фильтр ADR_0024_KEYS): примеры для мок-режима, значения валидны по схеме.
const NOW = Date.parse('2026-12-12T12:00:00Z');
const price1h = Array.from({ length: 13 }, (_, i): [number, number] => [NOW - (12 - i) * 300_000, +(0.0041 + Math.sin(i / 2) * 0.0002 + i * 0.00001).toFixed(6)]);
const flowTrade = (i: number, side: 'buy' | 'sell', valueUsd: number) => ({ side, mint: xrayTokenClean.token.mint, symbol: xrayTokenClean.token.symbol, amountSol: +(valueUsd / 150).toFixed(3), valueUsd, trader: String(i + 1).repeat(32), txHash: `mockflow${i}`, at: new Date(NOW - i * 45_000).toISOString() });
const liveFlow = { buyShare: 0.41, trades: [flowTrade(0, 'buy', 120), flowTrade(1, 'sell', 540), flowTrade(2, 'sell', 35)] };
const withTokenFields = <T extends { token: object }>(f: T) => ({ ...f, token: { ...f.token, price1h }, liveFlow });
const xrayTickerMock = {
  ...xrayTicker,
  canonical: { ...xrayTicker.canonical, level: 'CLEAN', note: { key: 'note.ticker_listed', params: {} } },
  clones: xrayTicker.clones.map((c, i) => (i === 0 ? { ...c, level: 'DANGER', note: { key: 'note.ticker_clone_new', params: { hours: 3 } } } : c)),
};

export const fixtures: Partial<Record<RouteName, unknown>> = {
  authInstall, devices, discover, drill, drillSetup, drillStart, exitPrepare, guardCancelPrepare, guardPrepare, guardUpdatePrepare, guards,
  incident, incidentAck, radarToken, radarVote, receipt, resolve, resolveQuick, siwsChallenge, siwsVerify, skrStatus, skrTipPrepare,
  tradeQuote, txConfirm,
  // Мок: verdict/change24hPct/backing/redeemable сервер шлёт всегда, их нет в shared из-за фильтра ADR_0024_KEYS в серверных тестах; liveFlow и personal условны (пул, ?wallet=), как и их источники.
  xrayRwa: {
    ...xrayRwa,
    sources: [...xrayRwa.sources, { endpoint: 'onchain/networks/solana/pools/{pool}/trades', fetchedAt: xrayRwa.dataAsOf }, { endpoint: 'onchain/wallets/{w}/balances', fetchedAt: xrayRwa.dataAsOf }],
    liveFlow,
    verdict: { level: 'CLEAN', score: 100, headline: { key: 'headline.rwa_clean', params: {} }, computedBy: 'SCRY' },
    change24hPct: 0.95,
    backing: null,
    redeemable: null,
    personal: { holdings: [{ mint: xrayRwa.tokens[0].mint, amount: 2.5, valueUsd: 454.75 }] },
  },
  xrayTicker: xrayTickerMock,
  // Мок: к shared-фикстуре добавлен пропущенный звонок (голосовая почта History, AC-25).
  incidents: { incidents: [...incidents.incidents, { ...incidents.incidents[0], id: 'inc_2', call: 'missed', createdAt: '2026-12-12T08:00:00.000Z' }] },
  xrayToken: withTokenFields(xrayTokenClean),
  xrayTokenDeep: withTokenFields(xrayTokenDeepDanger),
  // fundedBy в shared-фикстуре нет: сервер шлёт его только с базой (known creators), тест сервера требует ключи фикстуры ⊆ ответ. Мок показывает блок «Funded by».
  xrayWallet: { ...xrayWallet, fundedBy: { address: 'BgQ41Gv6nrCpz69auVzW5PNFquYsJ6eon3gswgGVuavX', kind: 'unknown', label: null, at: '2026-11-20T10:00:00.000Z' } },
};

// Варианты по mint (демо в мок-режиме: чистый токен -> зелёный). Глубокий без своего варианта берёт быстрый с тем же mint.
// Неизвестный минт (позиции «Щитов» -> спам/неоценённые): без своего варианта он откатился бы на clean.
export const UNKNOWN_MINT = 'Unk1111111111111111111111111111111111111111';
const xrayTokenUnknown = { ...xrayTokenClean, token: { ...xrayTokenClean.token, mint: UNKNOWN_MINT, symbol: '???' }, verdict: { ...xrayTokenClean.verdict, status: 'UNKNOWN' } };
const variants: Partial<Record<RouteName, unknown[]>> = {
  xrayToken: [withTokenFields(xrayTokenClean), xrayTokenDanger, xrayTokenUnknown],
  xrayTokenDeep: [withTokenFields(xrayTokenDeepDanger)],
};
const mintOf = (f: unknown) => (f as { token?: { mint?: string } }).token?.mint;

// Деталь пропущенного звонка (inc_2 из списка incidents): как inc_1, но call=missed.
const incidentMissed = { ...incident, id: 'inc_2', call: 'missed' };

// Мок опроса учебной тревоги (§8.2): running -> triggered -> executed (последовательность живёт только в моке).
let drillPolls = 0;
let drillSetUp = false; // после setup мок-guards содержит взведённый guard токена drill
const drillMock = () => [drillStart, { ...drillStart, status: 'triggered' }][drillPolls++] ?? drill;

// Discover по фильтрам (§5.10): базовая фикстура с подменой filter; stocks пуст (состояние «пусто»), radar без вердикта.
const discoverBase = discover as { filter: string; items: { level: string | null }[]; updatedAt: string };
const discoverMock = (filter = discoverBase.filter) => ({
  ...discoverBase,
  filter,
  items: filter === 'stocks' ? [] : filter === 'radar' ? discoverBase.items.map((i) => ({ ...i, level: null, note: null })) : discoverBase.items,
});

export function pickFixture(name: RouteName, params?: Record<string, string>): unknown {
  if (name === 'drillStart') drillPolls = 0;
  if (name === 'drillSetup') drillSetUp = true;
  if (name === 'discover') return discoverMock(params?.filter);
  if (name === 'drill') return drillMock();
  // Мок Buy + Arm в Drill не проходит (AC-14 на devnet): у токена учебной тревоги guard уже взведён, иначе Start заперт.
  if (name === 'guards' && drillSetUp) {
    const g = fixtures.guards as { guards: object[] };
    return { ...g, guards: [...g.guards, { ...g.guards[0], id: 'drill-guard', mint: drillSetup.mint, symbol: drillSetup.symbol, pool: drillSetup.pool }] };
  }
  if (name === 'incident' && params?.id === 'inc_2') return incidentMissed;
  const mint = params?.mint;
  if (mint) {
    const hit = [...(variants[name] ?? []), ...(name === 'xrayTokenDeep' ? variants.xrayToken ?? [] : [])].find((f) => mintOf(f) === mint);
    if (hit) return hit;
  }
  return fixtures[name];
}

// Мок RPC getTokenAccountsByOwner (§4.5 «Щиты»): clean + danger из фикстур X-Ray, один неизвестный минт (-> спам/неоценённые);
// Token-2022 отдаёт danger и аккаунт с нулём, который фильтруется.
// Форма ответа kit-RPC (`{value}`).
const rpcAcc = (mint: string, ui: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: ui } } } } } });
export const rpcTokenAccountsMock = {
  spl: { value: [rpcAcc(xrayTokenClean.token.mint, '1250.5'), rpcAcc(UNKNOWN_MINT, '42'), rpcAcc('Zero111111111111111111111111111111111111111', '0')] },
  token2022: { value: [rpcAcc(xrayTokenDanger.token.mint, '9000')] },
};

// Мок живого потока (§4.6): таймер крутит эти сообщения по кругу вместо сокета (формат LiveMessage).
const W = (n: number) => String(n).repeat(32);
export const liveMockMessages = [
  { type: 'stats', buyers5m: 18, sellers5m: 7, buyUsd5m: 5200, sellUsd5m: 1900 },
  { type: 'trade', at: '2026-12-12T12:00:01Z', side: 'buy', usd: 120, wallet: W(2), insider: false, tx: 'mocktx1' },
  { type: 'trade', at: '2026-12-12T12:00:03Z', side: 'sell', usd: 2400, wallet: W(3), insider: true, tx: 'mocktx2' },
  { type: 'stats', buyers5m: 15, sellers5m: 14, buyUsd5m: 4100, sellUsd5m: 4300 },
  { type: 'trade', at: '2026-12-12T12:00:06Z', side: 'sell', usd: 35, wallet: W(4), insider: false, tx: 'mocktx3' },
  { type: 'price', at: '2026-12-12T12:00:07Z', usd: 0.0042 },
] as const;
