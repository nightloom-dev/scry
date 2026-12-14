# server: credit budget on the quote route

`POST /v1/trade/quote` (scry-9t0.95). A fresh mint costs about 3 CoinGecko credits; request limits alone did not stop one address from using up the daily budget (16,000) in a few hours. The governor has no hard stop for P0-P2 (by design); the restrictions sit on the route itself. A counter of distinct mints was built and removed: it does not bound credits (a mint is free only while the cache lives, 10-300 s, while the counter window is an hour).

## Cache
The reference price is already cached by the CoinGecko client (`CG_TTL.tokenPrice` = 10 s, a shared Redis cache, single-flight): repeating the same mint within the window spends no credits. There is no second cache.

## "Cache only" mode and the credit counter
All of the route's CoinGecko accesses (the reference price, the fast verdict on mainnet) go through `meteredCg` (`trade/routes.ts`), which is substituted for the client; other routes are unaffected. The order for every lookup:
1. `CgClient.peek` (the same key and TTL, no network and no credits). A hit is always returned, also when `exhausted` and over the limit, so with a warm cache the response is the same as without the budget (for example DANGER/BLOCK without a transaction).
2. A miss at governor level `exhausted`: no lookup, the value is `null` (in the contract `refPriceUsd`, `verdictLevel` and others allow null); an amount in USD without the SOL price gives 503 `price_unavailable`.
3. A miss: 1 credit into the counters `rl:quote-cg:<cluster>:<wallet>` 600, `rl:quote-cg-install:<sha256[:32]>` 600 (without the `x-install-token` header the key is not touched), `rl:quote-cg-ip:<req.ip>` 2400, per window of 86,400 s (`windowHit`, `QUOTE_CG_PER_*_DAY`), before the CoinGecko call; the first counter over its limit stops the check. Over the limit there is no lookup, and the route continues in "cache only" mode (not 429). The credit is charged even when single-flight later merges the call (conservative).
4. Redis down at the charging step: this lookup is not made, the error is remembered, and the route answers 500 (fail closed). Order of charges: the price charge goes before Jupiter (on mainnet and devnet), while the verdict charges go next to the Jupiter `/build` call (in one `Promise.all`), so when they fail, `/build` and the price lookup have already been done, and the neighbouring verdict lookup may have gone out (a test pins this: Jupiter was called, one price lookup went to CoinGecko).
5. No verdict obtained on mainnet (refusal by the limit or `exhausted`, a CoinGecko error, no client): the check is no lower than WARN with the reason `check.no_verdict` (scry-9t0.122; `check.no_reference` remains only for a missing reference price, and both reasons may appear together). BLOCK stays BLOCK. Devnet has no verdict by design, and this rule does not apply to it.

## What is bounded and what is not
- Bounded: credits per day per scope. The worst case for one address is 2400 credits per day, 15% of the 16,000 budget.
- Not bounded: several addresses; `exit/prepare` and `tx/confirm` still go to CoinGecko when `exhausted`; credits are charged before the mint is validated (an invalid mint also costs a credit). The window is fixed (around a window boundary a client can spend two windows' worth back to back).
- `DELETE /v1/me` clears the wallet's `rl:quote-cg:*` (`quoteLimitKeys`).
