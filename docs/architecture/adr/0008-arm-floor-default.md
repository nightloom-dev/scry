# ADR-0008: The server computes the default Arm floor

- Status: accepted
- Date: 2026-12-11

## Context

The default Arm floor depends on volatility: clamp(2.5·σ15, 15%, 50%). In `packages/shared/src/api/trade.ts`,
`ArmParams.floorPct` was required (15 to 60), so the client had to send a number. Only the server knows σ15: it has
the CoinGecko candles.

## Options

1. A nullable `floorPct` (`z.number().min(15).max(60).nullable()`). With null, the server computes the floor and
   returns it in `tradeQuote` and `guardPrepare`, and the UI shows it.
2. The server returns `suggestedFloorPct` in `tradeQuote` and the client sends it back: an extra round trip and
   duplicated logic.
3. A fixed 30% on the client (the behavior at the time): ignores volatility.

## Decision

Option 1. The floor UI shows the server's value; a floor the user picks by hand is sent as a number.

## Consequences

- Contract: the Arm request (`ArmRequest`, which extends `ArmParams`) carries a nullable `floorPct`; inside a `Guard`,
  `ArmParams.floorPct` is the final value. The quote and `guardPrepare` responses return the final `floorPct`.
- With a null floor the server currently uses a fixed 30% (`FLOOR_PCT_NO_CANDLES` in
  `apps/server/src/trade/pricecheck.ts`): the volatility formula needs CoinGecko candles, and a devnet training pool
  has none.
- Affected modules: server, mobile.
