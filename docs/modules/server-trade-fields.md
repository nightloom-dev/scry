# server: trade fields of ADR-0024 (scry-9t0.79)

Code: `apps/server/src/trade/fill.ts`, called from `trade/routes.ts`. Tests: `fill.test.ts`, `jupiter.test.ts`, `trade.test.ts`.

## `feeUsd` in `POST /v1/trade/quote` ("Fee ≈")
- Lamports are summed as BigInt and converted to USD once, at the reference SOL price of the response (`refPrices`). No price or no bundle (`BLOCK`) gives `null`.
- mainnet: `NETWORK_FEE_LAMPORTS` (5000, one signature) + the priority fee of the transaction we return (`JupiterSwap.finalPriorityFee(consumed)`: price x the compute unit limit set after simulation, or the limit from the Jupiter response if it carries its own; the limit is capped at 1 400 000, as on the network) + the Jupiter tip (`tipInstruction` of the response, `tipOf`), if it is an ordinary System transfer (tag 2, u64 from the data). Unreadable tips are not added. The `/build` request sets no tip parameters, but if the response returns one, it is included in `feeUsd` and also in the "spent" amount of `fill`, so the two fields agree.
- The Jupiter route fee is NOT included: `/build` does not return it in a form that can be converted to lamports without guessing (we read only the fields listed above, and they contain no fee). When a documented field appears, it will be added to `feeLamports`.
- devnet: 5000 for each transaction of the bundle (buy, plus arm when present); our transactions carry no priority fee.

## `fill` in `POST /v1/tx/confirm`
- Only `purpose: buy` and `status: confirmed`; otherwise the field is absent. One extra `getTransaction` (jsonParsed, `confirmed`) through `rpc(cluster)` with the same `timed` budgets.
- `outUi`: wallet token balances after minus before (`pre/postTokenBalances`, `owner` = the wallet), summed per mint over all token accounts, Token and Token-2022 alike. Exactly one mint other than wSOL must grow.
- Spent: (lamports of the fee payer + lamports of all wallet token accounts from `preTokenBalances`) before, minus the same after (`postTokenBalances`), minus `meta.fee`, as `swapsim.ts` computes it: wrap/unwrap, a closed existing wSOL account and new accounts cancel out. `priceUsd` = spent USD / `outUi`; without a SOL price or without a positive spend it is `null`.
- SOL price: the same cache as the quote (`refPrices(mint)`, key `WSOL,mint`), within the route deadline `until`; if it is not ready in time, `priceUsd: null` and `outUi` is still returned.
- `fill: null`: the transaction cannot be read (missing, RPC error, `err`, fee payer is not the wallet, not exactly one mint grew).
