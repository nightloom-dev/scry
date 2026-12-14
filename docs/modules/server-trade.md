# server: trades

## Mainnet purchase through Jupiter (scry-9t0.6)

`POST /v1/trade/quote` with `cluster: 'mainnet'`: buy a token for SOL from the user's wallet through the Jupiter Swap API v2.
Code: `apps/server/src/trade/jupiter.ts` (client and transaction check), the `mainnetQuote` branch in `trade/routes.ts`.
Tests: `trade/jupiter.test.ts` (Jupiter behind a substituted fetch, no network).

### Jupiter API: why `/build` and not `/order` (from the documentation as of 2026-12-13; the API itself has not been called)
- https://developers.jup.ag/docs/swap , .../swap/order-and-execute , .../swap/build , .../api-reference/swap/build.md. Base `https://api.jup.ag/swap/v2`, key in the `x-api-key` header.
- `/order`: for JupiterZ "there is an additional signer which is the MM", the signature goes through `/execute`, which we do not call (the app sends the transaction itself): we would get two signers.
- `/build`: "returns raw swap instructions instead of an assembled transaction"; the integrator assembles a v0 transaction, signs it, and sends it "through your own RPC or through `/submit`"; the router is Metis only, landing is "self-managed". This one is chosen.
- `GET /build`: `inputMint`, `outputMint`, `amount`, `taker`, `slippageBps` (`payer` defaults to taker, we do not set it). Response (the fields we read): `inAmount`, `outAmount`,
  `otherAmountThreshold`, `slippageBps`, `priceImpactPct` (a string, a fraction: 0.001 = 0.1%, multiplied by 100 for percent), `computeBudgetInstructions`, `setupInstructions`, `swapInstruction`,
  `cleanupInstruction`, `otherInstructions`, `tipInstruction`, `addressesByLookupTableAddress` (table: addresses), `blockhashWithMetadata`
  (`blockhash` an array of 32 bytes, `lastValidBlockHeight`). An instruction: `programId`, `accounts[{pubkey,isSigner,isWritable}]`, `data` base64.
- The server assembles the v0 transaction itself: payer is the taker, blockhash from the response, order: compute budget, setup, swap, cleanup, other, tip; the address tables come from the response (checked against the chain, see below).
- Errors: only 400 with the body `{"error": string}` is documented; "No routes found" (no route or an unknown DEX). We compare this body and nothing else,
  and neither log nor return its text. "Insufficient funds" is not documented for `/build`: the simulation will show it. There is no example of a success body, so the shape is checked here (zod).
- Priority fee: `computeBudgetInstructions` holds only the price (`SetComputeUnitPrice`, tag 3, u64 LE, micro-lamports per unit); the limit (`SetComputeUnitLimit`, tag 2, u32 LE)
  is set by the integrator. Before the simulation the limit is the one from the response, otherwise 200 000 for every non-ComputeBudget instruction (at most 1 400 000); price x limit must not exceed `MAX_PRIORITY_FEE_LAMPORTS` = 5 000 000 lamports, otherwise 502.
  A malformed or repeated ComputeBudget instruction: 502. The tags were checked against docs.rs and `guard/ix.ts`.
- Size: an assembled transaction with room for signatures above 1232 bytes gives 502.
- `priceImpactPct`: only a non-empty decimal string with a finite number (negative: not documented, the absolute value is taken), otherwise 502.

### How the route answers
- The amount is in SOL or in USD (SOL price from CoinGecko). The price check of SPEC 5.7 runs through `priceCheck`, as on devnet; Jupiter's `priceImpactPct` replaces the pool share. `BLOCK` returns `bundle: null`.
- `verdictLevel`: the quick X-Ray verdict, 2 s budget; otherwise null.
- `guardSupported: false`, `floorPct: null`, the bundle holds one `buy` transaction, cluster `mainnet`. `audit_log` is not written.
- Without `JUPITER_API_KEY` the answer is 501 `mainnet_unsupported`. Exit and guards on mainnet are still 501.
- `arm` not null on mainnet: 501 `mainnet_unsupported`.
- Errors: the documented "No routes found" gives 404 `pool_not_found`; a mint account not owned by Token or Token-2022, or shorter than 82 bytes, gives 409 `pool_unsupported` (as on devnet); a timeout, 401/429/5xx, a malformed response, a pair or amount that is not ours, a failed check: 502 `swap_unavailable`. The key never reaches responses or logs.

### Checking the transaction from Jupiter (`swapTxProblem`)
v0; the payer equals the wallet of the request; exactly one required signer; no signatures (or all zeros); no extra bytes after the message; the response belongs to our pair and amount.

### Simulation before returning (scry-9t0.72, .87)
Rules, tolerances and limits: `server-swapsim.md`.

### tx/confirm
`buy` is not "stateful" and works on mainnet too. `fill`, `feeUsd`: `server-trade-fields.md`.

### Quote limits (scry-9t0.73, 9t0.92)
`POST /v1/trade/quote`: five counters, a fixed window, the mechanism `windowHit(redis, key, window_s)` (`api/rate-limit.ts`; `hourlyHit` = window 3600 for rl:tip, rl:vote, rl:install). The order (wallet first, address last: an earlier refusal does not spend the shared address bucket) and the keys (`<prefix>` = `deps.auth.prefix`, `scry:` by default): 1) the wallet from the session (not from the body) and the cluster: `rl:quote-min:<cluster>:<wallet>` 20/min (`QUOTES_PER_MINUTE`), then `rl:quote:<cluster>:<wallet>` 240/hour (`QUOTES_PER_HOUR`); 2) the install token from the `x-install-token` header: `rl:quote-install-min:<sha256[:32]>` 40/min, then `rl:quote-install:<sha256[:32]>` 480/hour (no header: these two are skipped and the address counter remains; the token is not checked against the database here); 3) the client address `req.ip`, as with `rl:install`: `rl:quote-ip:<ip>`, 1200/hour (`QUOTES_PER_IP_HOUR`).
Counting happens after the body checks, 403 (the wallet in the body differs from the session) and 501 `mainnet_unsupported` (mainnet without Jupiter or the mainnet RPC), before any call to Jupiter, CoinGecko or the RPC. The first exceeded counter answers 429 `rate_limited` with its own `Retry-After`; the following counters are not incremented (the earlier ones are already counted). The 501 for `arm` on mainnet (`mainnetQuote`, `b.arm`) also lands here: it comes after counting and is counted.
`Retry-After` = the remaining TTL of the key, at least 1 s (Redis returns 0 when less than 0.5 s remain, and -2 if the key expired between calls); with TTL -1 (a key without expiry) it is the window of the counter itself: 60 for minute counters, 3600 for hourly ones. The key gets its expiry in the same transaction (`INCR` + `EXPIRE NX`).
The numbers: the app re-requests a quote once per its lifetime (60 s, not more often than every 5 s) and 400 ms after an amount edit (`use-trade.ts`); a live user makes tens of requests per hour, a loop makes hundreds per minute. The minute window limits the spend of CoinGecko credits and Jupiter calls; the install and address quotas limit wallet enumeration from one installation. The SPEC (§5, "separate quotas on /trade/quote") gives no numbers.
Fail closed: if Redis is unavailable, one command inside the transaction returns an error, or a count is not numeric, `windowHit` throws a plain error (name and code, without the key and command arguments: the key contains the wallet), the answer is 500 and the request does not pass. Redis and the prefix come from `deps.auth` (`limit` in `tradeRoutes`), as for the other limits; without `deps.auth` the route is closed (denyAll). The other routes of `trade/routes.ts` and `exit.ts` stay without this limit (guards/prepare, update, cancel, exit, tx/confirm).
`DELETE /v1/me` deletes the wallet's `rl:quote*` keys (+`rl:quote-cg`, `server-quote-budget.md`) for both clusters together with `rl:tip` and `rl:vote` (`quoteLimitKeys`, `auth/delete-me.ts`); the install and address keys do not contain the wallet.
