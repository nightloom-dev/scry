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
import resolve from '@scry/shared/fixtures/resolve.json';
import resolveQuick from '@scry/shared/fixtures/resolveQuick.json';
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

export const fixtures: Partial<Record<RouteName, unknown>> = {
  authInstall, devices, discover, drill, drillSetup, drillStart, exitPrepare, guardCancelPrepare, guardPrepare, guardUpdatePrepare, guards,
  incident, incidentAck, incidents, radarToken, resolve, resolveQuick, siwsChallenge, siwsVerify, tradeQuote,
  txConfirm, xrayRwa, xrayTicker, xrayWallet,
  xrayToken: xrayTokenClean,
  xrayTokenDeep: xrayTokenDeepDanger,
};

// Варианты по mint (демо в мок-режиме: чистый токен -> зелёный). Глубокий без своего варианта берёт быстрый с тем же mint.
// Неизвестный минт (позиции «Щитов» -> спам/неоценённые): без своего варианта он откатился бы на clean.
export const UNKNOWN_MINT = 'Unk1111111111111111111111111111111111111111';
const xrayTokenUnknown = { ...xrayTokenClean, token: { ...xrayTokenClean.token, mint: UNKNOWN_MINT, symbol: '???' }, verdict: { ...xrayTokenClean.verdict, status: 'UNKNOWN' } };
const variants: Partial<Record<RouteName, unknown[]>> = {
  xrayToken: [xrayTokenClean, xrayTokenDanger, xrayTokenUnknown],
  xrayTokenDeep: [xrayTokenDeepDanger],
};
const mintOf = (f: unknown) => (f as { token?: { mint?: string } }).token?.mint;

// Мок опроса учебной тревоги (§8.2): running -> triggered -> executed (последовательность живёт только в моке).
let drillPolls = 0;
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
  if (name === 'discover') return discoverMock(params?.filter);
  if (name === 'drill') return drillMock();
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
