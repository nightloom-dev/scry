# ADR-0024: Design v2 fields in the X-Ray and trade contracts

- Status: accepted
- Date: 2026-12-13

## Context

The v2 mockups (ADR-0021, `docs/design/v2`) show data that the `@scry/shared` contract did not have.
For a wallet: verdict and score, TRADER/SHILLER type, 30-day PnL with a chart, "Funded by", transfers
with rug creators, "Past calls", "You share", "Recent trades". For a token: "Price · 1h" and "Live
flow". For a ticker candidate: a level and a description line. For an RWA: verdict and score,
"Backing", "Redeemable", 24h change, "Live flow", "You". For a trade: "Fee ≈" and the fill price.
Screens could not show these blocks: the fields did not exist, and data is never invented.

## Options

1. Keep the contract and hide the blocks. Screens stay poorer than the mockups.
2. Add the fields as required. This breaks the server and its tests at once and forces one large
   server change.
3. Add the fields as optional: the server fills them as they become ready, and mobile shows a block only
   when its field is present. Nothing breaks, and client and server work proceeds in parallel.

## Decision

Option 3. Every new field is `.optional()`; without the field the UI does not show the block.

- `xray.ts`: `TradeRow`, `LiveFlow` (buy share and the pool's latest trades), `Assessment` (level,
  score, phrase, `computedBy: 'SCRY'`) for entities without a mint.
- `TokenSummary.price1h`: a `PricePoint` series of the top pool for the last hour.
  `XrayTokenResponse.liveFlow`.
- `CloneCandidate.level`, `CloneCandidate.note`.
- `XrayWalletQuery.viewer`. `XrayWalletResponse`: `verdict` (`Assessment` plus `kind`
  TRADER/SHILLER/UNKNOWN), `pnl30d` (USD: total, cumulative series, trade count, share of profitable
  trades), `fundedBy`, `rugDeployerTransfers`, `pastCalls`, `viewer` (shared tokens, how many of the
  wallet's calls the user holds), `recentTrades`.
- `XrayRwaQuery.wallet` (the `xrayRwa` route takes a `query`). `XrayRwaResponse`: `verdict`,
  `change24hPct`, `backing`, `redeemable`, `liveFlow`, `personal`.
- `trade.ts`: `TradeQuoteResponse.feeUsd`, `TxConfirmResponse.fill` (amount received and fill price).

Wallet PnL is in USD, like `realizedPnlUsd` (the mockup draws SOL; the UI shows USD). "Past calls" uses
SCRY data only: tokens for which users built this wallet's Post-Time Alignment; the server reads no
social networks. Crowd Radar for a wallet and the RWA actions (Pin, Share, Receipt, Buy) stay out of the
contract: the radar is per mint, and the actions are client-only.

The server tests compare response keys with fixture keys, so a new field goes into
`packages/shared/fixtures` together with the server code that fills it. Until then the mobile mock
(`apps/mobile/src/lib/api/fixtures.ts`) holds examples.

## Consequences

- Contracts: `packages/shared/src/api/{xray,trade,routes}.ts`.
- Server: fills the fields and adds them to the fixtures. Mobile: sheet and X-Ray blocks, RWA and trade
  screens per the mockups.
- No new dependencies.
