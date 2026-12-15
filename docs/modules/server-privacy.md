# server: privacy, logs, receipts and tips

What the server keeps about a user, how an account is deleted, what logs may contain, and the two wallet features that touch the chain: receipts and SKR tips. The server never signs a user transaction. Code: `apps/server/src/{auth,api,receipts,skr}/`, schema `db/schema.ts`.

## What the server stores about a user

| Scope | Data |
| --- | --- |
| Install | install token, platform, app version, install time; device row: FCM token, `locale` (always `en`: the app is English-only), alarm preferences |
| Install, after sign-in | the wallet it last signed in with (`installs.wallet`) |
| Wallet | user row, refresh-token hashes, SGT claims, watches, incidents and events, executions, Crowd Radar votes and views, tips, receipts, drills |
| Audit log | action name, wallet and a small data object for guard and keeper actions |
| No wallet link | token index, RWA allow-list, stored X-Ray verdicts, insider sets, examined-wallet requests (`wallet_calls`: examined wallet and token, no requester) |

- The `locale` field (always `en`) is on the device row only. Nothing writes `users.locale`, `skr_payments` or `entitlements`.
- Refresh tokens are stored hashed. Redis holds sign-in nonces, rate-limit counters (some keyed by wallet, deleted with the account), deletion markers (hashed) and cached CoinGecko answers; wallet balances and PnL stay up to 15 min and deletion does not purge them.
- Verdicts have no owner. A receipt links a wallet to a verdict; the verdict stays.

## `DELETE /v1/me`

JWT auth. Answers `200 {"ok":true}`. Order: Redis marker, one database transaction, Redis key cleanup.

| Outcome | Data |
| --- | --- |
| Deleted | watches, incidents, incident events, executions of the wallet; device rows (FCM tokens) of every install signed in with it; sessions; SGT claims; Crowd Radar votes and views; receipts; SKR payments; entitlements; the user row |
| Unlinked | `installs.wallet` becomes null; the install row and token stay |
| Anonymized | tips: the wallet side becomes `deleted` (a tip between two deleted wallets is removed); audit log: wallet and data become null, including keeper rows found through the wallet's incidents and signatures; drills: wallet becomes `deleted:<sha256>`, rows stay for setup limits and pool cleanup, rows still waiting for setup become `failed` |
| Kept | the tables with no wallet link (storage table, last row) |
| Not touched | the chain: an armed guard stays until the user cancels it |

- Access tokens are stateless. The Redis marker `deleted:<sha256(wallet)>` (deletion time, TTL 16 min) makes the auth check refuse any token issued at or before it; a new sign-in works.
- A repeat call with an old token answers 200 and does nothing, unless the earlier deletion did not finish; then it runs again.
- With Redis down the marker fails: 503, nothing deleted. If the transaction fails, the marker is removed and the answer is 500.
- Wallet-keyed Redis limits are deleted after the transaction; a failure there logs a warning and the answer is still 200.

Fail-open choices and their cost:
- If Redis fails when the auth check reads the marker, the request passes (one warning). While Redis is down, a deleted wallet's old access token works for up to 15 minutes and can create rows.
- A request that passed the check just before the commit can write a row after it. A deletion that meets a parallel write can answer 500 with no change; a retry passes.

Lock-order guarantee: the transaction locks rows in the keeper's order, so it neither deadlocks with the detector, ring, acknowledge or keeper nor sees a half-written event (`auth/delete-me.race.test.ts`).

## Logging policy

Wallet addresses belong only in the audit tables. A log line may carry no wallet, guard address, query string or failed-query parameters.

- Request line (`logRequest`, a pino serializer): method, path without the query string, `accept-version`, host, client IP and port. Other headers and the body are never logged.
- Routes with a wallet or guard address in the path (`WALLET_PATHS`: wallet X-Ray, guard update and cancel) log the route pattern. A request that matched no route logs `(no route)`. A new route with a wallet in its path must be added to the set.
- Errors (`logErr`): an ordinary error is logged in full. An error with the shape of a driver error (own `params`, `query`, `sql`, `command`, `args`, `previousErrors`, `detail`, `severity`, `routine` or `where`, or a driver class name, anywhere in its cause chain) is logged as type, a fixed text and a short code (SQLSTATE or Redis code).
- The rate limiter throws a plain error with no key or command when Redis fails. Fastify's "reply already sent" warning carries the full URL, so a hook replaces its text. Handlers log `errName` only.
- Enforcement: serializers and hook sit on the app logger; `api/log.test.ts` fails if a query string, wallet path or driver parameters reach the output.
- Limit: ordinary error messages are not scrubbed; never put an address in an `Error` text.

## Receipts

`POST /v1/receipts {verdictId}` (JWT) returns the signed payload and an unsigned memo transaction. `GET /r/{hash}` is the public page.

- Payload: `v`, `mint`, `level`, `score`, `headlineKey`, `factsDigest` (16 hex of the sha256 of the stored facts), `verdictHash`, `dataAsOf`, `issuedAt`.
- Signature: ed25519 (`RECEIPT_SIGNING_KEY`) over the canonical JSON of the payload, base58. It is recomputed on every response, not stored. The page shows the public key.
- Hash: `rc_` plus 16 hex of an HMAC-SHA256 over verdict hash and wallet, keyed by a secret derived from the signing key. Public values cannot reproduce it, so a 200 on `/r/{hash}` does not reveal that a wallet saved a receipt. It is stored and looked up by value, so a key change keeps old rows.
- The page shows the mint, level, score, headline, up to six facts, hashes, signature, network and memo transaction, never the wallet. Text is escaped, control and bidi characters are removed, lengths are capped.
- CSP: `default-src 'none'`, one `<style>` allowed by its hash, Google Fonts stylesheet and font files only, `frame-ancestors 'none'`, no scripts. Also `nosniff`, `no-referrer`.
- Third-party: fonts load from Google, which sees the visitor's IP; links to `explorer.solana.com` and `coingecko.com` load only on click.
- Cache: `public, max-age=31536000, immutable` once the memo is recorded, else 60 s; 404 and 503 are `no-store`.
- Memo: an unsigned v0 transaction with one Memo instruction `scry:receipt:v1:<verdictHash>`. `POST /v1/tx/confirm` (`receipt_memo`) records the first signature only if the fee payer is the caller and its one memo matches; else 409 `memo_mismatch`.
- Without a signing key `POST` and the page answer 503; a broken key stops startup.

## SKR tips

- Who can be tipped: the author of a confirmed Crowd Radar flag (a real SGT holder, not a creator or insider), never yourself (403). Amounts: 10, 50 or 100 SKR. Prepare: 60 per hour per wallet, fails closed.
- Build (`POST /v1/skr/tip/prepare`): an unsigned v0 with an idempotent create-account for the author's token account (the tipper pays rent), a `transfer_checked` of SKR and the memo `scry:tip:<flagId>`.
- Confirm (`tx/confirm`, `tip`) records the tip only if the transaction succeeded, has exactly one top-level `transferChecked` in the right token program with the SKR mint, the caller's account as source, the author's account as destination and an allowed amount, and exactly one matching memo. Otherwise 409 `tip_mismatch`. A repeated signature adds no row.

## Guarantees and known limitations

- A new signing key re-signs every receipt (no key id).
- Any wallet can get a receipt for any stored verdict; a memo can be anchored twice if the app offers it again.
- Tip confirm does not re-check that the flag is still confirmed, and only top-level instructions count.
- The client IP is logged with each request line.

## Code and tests

`auth/delete-me.ts`, `api/log.ts`, `receipts/`, `skr/`; tests beside the code (`*.test.ts`).
