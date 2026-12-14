# server: trade

The trade module builds and confirms buy, sell and guard ([guard.md](guard.md)) transactions. The server never holds user keys: each transaction it builds is an unsigned v0 that the wallet signs and sends.

## Routes

Auth is `jwt` unless noted (`packages/shared/src/api/routes.ts`).

| Route | Returns |
| --- | --- |
| `POST /v1/trade/quote` | price check, `feeUsd`, a buy bundle (plus arm tx if `arm` is set); `bundle: null` on BLOCK |
| `POST /v1/exit/prepare` | sell bundle for a position, incident or `all` |
| `POST /v1/guards/prepare`, `/:id/update/prepare`, `/:id/cancel/prepare` | one unsigned `arm`, `update` or `cancel` tx (devnet) |
| `GET /v1/guards` | the wallet's guards |
| `POST /v1/tx/confirm` | `confirmed`, `failed` or `pending`; `fill` for a buy |
| `GET /v1/skr/status`, `POST /v1/skr/tip/prepare` | SKR tier (SGT or a balance >= `SKR_PREMIUM_MIN`; no fee discount); unsigned tip tx |
| `POST /v1/receipts`, `GET /r/:hash` (no auth) | signed receipt; public page |

## Two execution paths

| | devnet | mainnet |
| --- | --- | --- |
| Venue | Meteora DAMM v2 pool, tx built by the server (`market.ts`) | Jupiter Swap v2 `GET /build`, tx compiled by the server (`jupiter.ts`) |
| Configured by | pool of the drill mint, else `DEVNET_DAMM_POOLS` | `JUPITER_API_KEY` and a mainnet RPC (`HELIUS_API_KEY` or `SOLANA_RPC_URL`) |
| Not configured | 404 `pool_not_found` | 501 `mainnet_unsupported`; never an unsimulated tx |
| Guard, exit | supported | 501 (`arm` must be null) |
| Simulation guard | no; the buy is simulated only to read the output | yes |

Why `/build`, not `/order`: an `/order` tx can need the JupiterZ market maker as a second signer via `/execute`, which the server never calls.

## Price check (`pricecheck.ts`) and simulation guard

| Input | WARN | BLOCK |
| --- | --- | --- |
| Deviation from the CoinGecko price | > 100 bps | > 500 bps |
| Price impact (mainnet: Jupiter's) | > 3% | > 10% |
| Trade share of pool quote reserve (devnet) | | > 5% |
| No CoinGecko price, verdict DANGER, no verdict (mainnet) | always | never |

A mainnet buy that is not BLOCK is refused with 502 `swap_unavailable` unless: the tx is v0, paid and signed only by the wallet, unsigned, no trailing bytes; the minimum out lies between `outAmount` x (1 - slippage) and `outAmount`; the priority fee is at most `MAX_PRIORITY_FEE_LAMPORTS` (5,000,000); and the simulation (`swapsim.ts`) passes. The tx handed over is the simulated one plus at most a `SetComputeUnitLimit` (1.2x the units used).

**The simulation guard blocks:**
- wallet SOL (with its token-account lamports) falling by more than `inLamports` plus the simulated fee;
- an output account missing, of another mint, or short of the minimum out;
- a non-wSOL wallet token falling; a new delegate, close authority or larger delegated amount; a token account changing owner;
- the wallet no longer System-owned or gaining data;
- any other writable account that held the wallet key and is now closed, reassigned, drained by even 1 lamport, or without the key at the same offsets (stake, nonce, NFT record);
- a bad lookup table, more than `MAX_WRITABLE` (100) accounts, a simulation older than the state read.

So the wallet loses at most `inLamports` plus the fee, and only while receiving the minimum out. Its tokens (except wSOL) and token-account rights stay.

**Residual risk the guard does not remove:**
- accounts whose data lacks the wallet key: a wallet PDA with seed authority, a hashed or compressed key, a Merkle tree;
- other edits to an account that holds the key (NFT fields, balances in program state);
- mint or freeze authority set to none; rights transferred to the wallet;
- state changing between the read slot and a later simulation slot;
- no CoinGecko price: the expected output rests on Jupiter alone.

## Fields a client relies on

| Field | Meaning | Null or absent |
| --- | --- | --- |
| `feeUsd` | 5,000 lamports per tx (`NETWORK_FEE_LAMPORTS`), plus on mainnet the priority fee at the final limit and a System-transfer tip, at the SOL price | no SOL price, or BLOCK |
| `fill.outUi` | tokens gained, from tx metadata; exactly one non-wSOL mint must grow | `fill: null` if unreadable, failed, payer not the wallet, or not one mint grew; absent unless a `buy` is confirmed |
| `fill.priceUsd` | USD spent (SOL and token-account lamports, minus fee) / `outUi` | no SOL price or no spend |
| `verdictLevel` | quick X-Ray level, 2 s budget | devnet; mainnet when late, capped or failed |
| `guardSupported`, `floorPct` | false, null on mainnet; devnet default floor `FLOOR_PCT_NO_CANDLES` (30) | |

## Limits

| Constant | Value | Scope |
| --- | --- | --- |
| `QUOTES_PER_MINUTE`, `QUOTES_PER_HOUR` | 20, 240 | wallet and cluster |
| `QUOTES_PER_INSTALL_MINUTE`, `_HOUR` | 40, 480 | install token; skipped without it |
| `QUOTES_PER_IP_HOUR` | 1,200 | client address, last |
| `QUOTE_CG_PER_WALLET_DAY`, `_INSTALL_DAY`, `_IP_DAY` | 600, 600, 2,400 | CoinGecko credits per day, 1 per cache miss |
| `JUPITER_TIMEOUT_MS`, `RPC_BUDGET_MS` | 4 s, 3 s | one Jupiter call; one RPC call or the whole simulation |
| `CONFIRM_WAIT_MS`, `CONFIRM_GRACE_MS` | 20 s, 3 s | `tx/confirm` polling; last call and follow-up work |
| `EXIT_DEADLINE_MS`, `EXIT_MAX_TXS` | 20 s, 10 | `exit/prepare` |
| `TIP_PREPARES_PER_HOUR` | 60 | wallet |

Windows are fixed: twice a limit fits across a boundary. Counters run before any Jupiter, CoinGecko or RPC call; the first one over answers 429 `rate_limited` with `Retry-After` (at least 1 s). Redis failure answers 500. A cache hit is always served; a miss over a daily cap or at governor level `exhausted` is not looked up (no 429), and a USD amount then answers 503 `price_unavailable` without a cached SOL price. One address spends at most 2,400 credits a day (15% of 16,000); many addresses, `exit/prepare` and `tx/confirm` are not bounded.

## Deadlines and error codes

- `tx/confirm` answers within about 23 s; `pending` means retry. Devnet quote and guard prepare routes have no per-call RPC budget. With `target: all`, `exit/prepare` silently skips unsellable, late or extra positions; with none left, it answers the first skip's error.
- 502 `rpc_unavailable`: chain unreadable or timed out. 502 `swap_unavailable`: Jupiter timeout or error, bad answer, failed check. 404 `pool_not_found`: no pool or route. 409 `pool_unsupported`: not a Token or Token-2022 mint, or an unusable pool.
- 403 `wallet_mismatch`; 409 `guard_exists`; 404 `guard_not_found`, `unknown_ref`; 409 `cluster_mismatch`; 409 `guard_account_mismatch` (guard account missing or of another wallet or mint).
- Exit: 400 `nothing_to_sell`, 400 `amount_too_small`, 409 `no_liquidity`, 404 `no_protected_positions`.
- Tips: 404 `flag_not_found`, 409 `flag_not_confirmed`, `author_unknown`, `tip_mismatch`, 403 `own_flag`, 503 `skr_unavailable`. Receipts: 404 `verdict_not_found`, 503 `receipts_unavailable`, 409 `memo_mismatch`.

## Guarantees

- The Jupiter key, upstream bodies and RPC URLs never reach responses or logs.
- Quote and tip limits fail closed; `DELETE /v1/me` removes the wallet's quote counters.
- A tip or receipt memo is recorded only for exactly one matching transfer or memo from the caller; a repeat adds no row.
- Receipts are ed25519-signed canonical JSON; the receipt hash is an HMAC, so public values cannot reproduce it. The page escapes all text; CSP `default-src 'none'`.

## Known limitations

- Guard and exit are devnet only. Only quote and tip prepare are rate-limited.
- `feeUsd` omits the Jupiter route fee. Jupiter `/build` follows its docs; it was never called live.
- A new `RECEIPT_SIGNING_KEY` re-signs every receipt (no key id). Any wallet can get a receipt for any stored `verdictId`. A memo can be anchored twice.
- Tip confirmation does not re-check that the flag is confirmed; only top-level instructions count.

## Code and tests

`apps/server/src/{trade,skr,receipts}/`, tests beside the code (Jupiter behind a substituted fetch).
