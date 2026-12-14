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

## Guard prepare, SKR tips and receipts
- Guard instructions are built from `programs/scry-guard/idl/scry_guard.json` (after a program change: `anchor build`, copy `target/idl/scry_guard.json`). The pool of a devnet token comes from `drills` (`drill_mint` to `drill_pool`), else `DEVNET_DAMM_POOLS`. Arming state is in `watches`; the parameters of a prepared arm or update stay in `audit_log` (`guard.arm.prepare`, `guard.update.prepare`) until the signature is confirmed.
- `POST /v1/skr/tip/prepare` returns an unsigned v0: the author's ATA (idempotent), `transfer_checked` of the SKR mint, memo `scry:tip:<flagId>`, for 10, 50 or 100 SKR. Refusals: `flag_not_found` 404, `flag_not_confirmed` 409, `own_flag` 403, `author_unknown` 409, `skr_unavailable` 503. `POST /v1/tx/confirm` with `purpose: 'tip'` reads the transaction and writes `tips` only if it holds exactly one matching `transferChecked` and one matching memo; otherwise 409 `tip_mismatch`. A repeated signature answers 200 with no new row.
- `GET /v1/skr/status`: balance by ATA, `staked` is null, premium by SGT (`sgt`) or by balance of at least `SKR_PREMIUM_MIN` (`skr`). `paid` is not built: `POST /v1/skr/purchase/prepare` is in the contract but not served.
- Receipts (`src/receipts/`): `POST /v1/receipts {verdictId}` (JWT), public `GET /r/{hash}`, memo check in `tx/confirm` with `purpose: 'receipt_memo'`. Signed bytes: the canonical JSON `{v, mint, level, score, headlineKey, factsDigest, verdictHash, dataAsOf, issuedAt}`, ed25519, base58. `factsDigest` is the first 16 hex of the sha256 of the stored `facts`, so a schema change leaves old receipts valid. The signature is not stored: it is recomputed on every response, so a changed `RECEIPT_SIGNING_KEY` re-signs all receipts (no key id).
- Receipt hash: `rc_` + 16 hex of HMAC-SHA256(`verdictHash\nwallet`) with a secret derived from the signing key; public values cannot reproduce it. It is stored, so old rows survive a key change. Verdicts have no owner: any wallet can get a receipt for any stored `verdictId`; an unknown id is 404 `verdict_not_found`.
- Memo: an unsigned v0 with one Memo instruction `scry:receipt:v1:<verdictHash>`. After confirmation the server writes `memo_signature` only if the payer is the caller and exactly one memo matches; otherwise 409 `memo_mismatch`. Known limit: the contract returns the memo transaction on every `POST`, so a user could anchor twice; the app must not offer it again.
- Without `RECEIPT_SIGNING_KEY` (Ed25519 PKCS8 PEM; a broken key stops startup, naming only the variable) `POST` and the page answer 503. The page escapes all text, strips control and bidi characters, limits lengths, uses fixed English headlines, and sets a CSP with `default-src 'none'`, no scripts and one hashed `<style>`.

## Deadlines and error codes
| What | Bound or rule |
| --- | --- |
| RPC calls of `exit/prepare`, `tx/confirm`, SKR and receipts | each at most `RPC_BUDGET_MS` = 3 s; in `exit/prepare` and `tx/confirm` also never past the request deadline; a timeout is 502 `rpc_unavailable` (the SGT re-check in `GET /v1/skr/status` answers 503) |
| `POST /v1/tx/confirm` (every `purpose`) | polls the signature up to `CONFIRM_WAIT_MS` = 20 s (then answers `status: pending`, the client retries), plus `CONFIRM_GRACE_MS` = 3 s for the last call and all post-confirmation work: an answer within about 23 s |
| `POST /v1/exit/prepare` | RPC and price calls stay within `EXIT_DEADLINE_MS` = 20 s; at most `EXIT_MAX_TXS` = 10 transactions; with `target: all` an unsellable, late or extra position is skipped with one warn log line (no contract field), and if none is left the first skip's error is returned |
| Not bounded | devnet `trade/quote` and the guard `prepare`, `update/prepare`, `cancel/prepare` routes call the RPC without a per-call budget |

- 409 `cluster_mismatch`: the request cluster differs from the prepared or stored guard's (`arm`, `update`, `cancel`, `exit`) or from `SKR_CLUSTER` (`tip`); for `receipt_memo` a wrong cluster is 400 `bad_request`. 409 `guard_account_mismatch`: after a confirmed `arm` or `update` the guard account on chain is missing or belongs to another wallet or mint.
- `exit/prepare`: 400 `amount_too_small` when the share of the balance or its payout rounds to 0; 409 `no_liquidity` when the pool cannot take the amount (drained or past its price range); 400 `nothing_to_sell` for a zero balance.
- A confirmed exit of an incident adds one `tx` event per signature and closes the incident only if the owner's token balance is zero (a missing mint or token account counts as zero); a partial sale leaves it open.
- Receipt page cache: `public, max-age=31536000, immutable` once the memo is recorded, else 60 s; 404 and 503 are `no-store`. The page shows the signing public key (the API has no field for it); its links go only to explorer.solana.com and coingecko.com, fonts only to Google Fonts.
- Tip confirmation does not re-check that the flag is confirmed (only prepare does); only top-level instructions count.
- An unknown receipt in a memo confirm is 404 `unknown_ref`.
