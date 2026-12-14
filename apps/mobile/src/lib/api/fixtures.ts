// Mock responses from the @scry/shared fixtures. Static imports: Metro cannot do dynamic require.
// The default variant is the file without a suffix, otherwise the first variant (.clean / .danger).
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

// ADR-0024 fields live in the shared fixtures (deep, rwa, ticker, wallet). Only what is missing there is added here: price1h and liveFlow on the quick X-Ray (in shared only deep has them; the values are schema-valid), the missed call and per-mint variants.
const NOW = Date.parse('2026-12-12T12:00:00Z');
const price1h = Array.from({ length: 13 }, (_, i): [number, number] => [NOW - (12 - i) * 300_000, +(xrayTokenClean.token.priceUsd * (1 + Math.sin(i / 2) * 0.05 + (i - 6) * 0.004)).toPrecision(4)]);
const flowTrade = (i: number, side: 'buy' | 'sell', valueUsd: number) => ({ side, mint: xrayTokenClean.token.mint, symbol: xrayTokenClean.token.symbol, amountSol: +(valueUsd / 150).toFixed(3), valueUsd, trader: String(i + 1).repeat(32), txHash: `mockflow${i}`, at: new Date(NOW - i * 45_000).toISOString() });
const liveFlow = { buyShare: 0.41, trades: [flowTrade(0, 'buy', 120), flowTrade(1, 'sell', 540), flowTrade(2, 'sell', 35)] };
const xrayTokenMock = { ...xrayTokenClean, token: { ...xrayTokenClean.token, price1h }, liveFlow };

export const fixtures: Partial<Record<RouteName, unknown>> = {
  authInstall, devices, discover, drill, drillSetup, drillStart, exitPrepare, guardCancelPrepare, guardPrepare, guardUpdatePrepare, guards,
  incident, incidentAck, radarToken, radarVote, receipt, resolve, resolveQuick, siwsChallenge, siwsVerify, skrStatus, skrTipPrepare,
  tradeQuote, txConfirm,
  xrayRwa,
  xrayTicker,
  // Mock: a missed call (History voicemail) is added to the shared fixture.
  incidents: { incidents: [...incidents.incidents, { ...incidents.incidents[0], id: 'inc_2', call: 'missed', status: 'manual_needed', createdAt: '2026-12-12T08:00:00.000Z' }] },
  xrayToken: xrayTokenMock,
  xrayTokenDeep: xrayTokenDeepDanger,
  xrayWallet,
};

// Variants by mint (mock-mode demo: a clean token is green). A deep result without its own variant takes the quick one with the same mint.
// Unknown mint (Shields positions -> spam/unrated): without its own variant it would fall back to clean.
export const UNKNOWN_MINT = 'Unk1111111111111111111111111111111111111111';
const xrayTokenUnknown = { ...xrayTokenClean, token: { ...xrayTokenClean.token, mint: UNKNOWN_MINT, symbol: '' }, verdict: { ...xrayTokenClean.verdict, status: 'UNKNOWN' } };
const variants: Partial<Record<RouteName, unknown[]>> = {
  xrayToken: [xrayTokenMock, xrayTokenDanger, xrayTokenUnknown],
  xrayTokenDeep: [xrayTokenDeepDanger],
};
const mintOf = (f: unknown) => (f as { token?: { mint?: string } }).token?.mint;

// Missed-call detail (inc_2 from the incidents list): like inc_1, but call=missed.
const ev = (at: string, kind: string, key: string, params = {}) => ({ at, kind, text: { key, params }, tx: null });
const incidentMissed = {
  ...incident,
  id: 'inc_2',
  call: 'missed',
  status: 'manual_needed',
  executionTx: null,
  savedUsd: null,
  createdAt: '2026-12-12T08:00:00.000Z',
  events: [
    ev('2026-12-12T08:00:00.000Z', 'signal', 'event.signal.S1', { pct: 42 }),
    ev('2026-12-12T08:00:01.200Z', 'call', 'event.call.ring'),
    ev('2026-12-12T08:00:46.200Z', 'call', 'event.call.missed'),
  ],
};

// Drill alert poll mock: running -> triggered -> executed (the sequence exists only in the mock).
let drillPolls = 0;
let drillSetUp = false; // after setup the mock guards contain the armed guard of the drill token
const drillMock = () => [drillStart, { ...drillStart, status: 'triggered' }][drillPolls++] ?? drill;

// Discover by filters: the base fixture with filter swapped; stocks is empty (the empty state), radar has no verdict.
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
  // The mock cannot run Buy + Arm in Drill (that needs a real devnet wallet), so after setup the drill token's guard comes back already armed; otherwise Start stays locked.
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

// getTokenAccountsByOwner RPC mock (Shields): clean + danger from the X-Ray fixtures, one unknown mint (-> spam/unrated);
// Token-2022 returns danger and a zero-balance account, which is filtered out.
// Shape of the kit RPC response (`{value}`).
const rpcAcc = (mint: string, ui: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: ui } } } } } });
export const rpcTokenAccountsMock = {
  spl: { value: [rpcAcc(xrayTokenClean.token.mint, '1250.5'), rpcAcc(UNKNOWN_MINT, '42'), rpcAcc('Zero111111111111111111111111111111111111111', '0')] },
  token2022: { value: [rpcAcc(xrayTokenDanger.token.mint, '9000')] },
};

// Live stream mock: a timer loops these messages instead of a socket (LiveMessage format).
const W = (n: number) => String(n).repeat(32);
export const liveMockMessages = [
  { type: 'stats', buyers5m: 18, sellers5m: 7, buyUsd5m: 5200, sellUsd5m: 1900 },
  { type: 'trade', at: '2026-12-12T12:00:01Z', side: 'buy', usd: 120, wallet: W(2), insider: false, tx: 'mocktx1' },
  { type: 'trade', at: '2026-12-12T12:00:03Z', side: 'sell', usd: 2400, wallet: W(3), insider: true, tx: 'mocktx2' },
  { type: 'stats', buyers5m: 15, sellers5m: 14, buyUsd5m: 4100, sellUsd5m: 4300 },
  { type: 'trade', at: '2026-12-12T12:00:06Z', side: 'sell', usd: 35, wallet: W(4), insider: false, tx: 'mocktx3' },
  { type: 'price', at: '2026-12-12T12:00:07Z', usd: 0.0042 },
] as const;
