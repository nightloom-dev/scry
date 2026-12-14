# server: request and error log

Supplements `server.md`. Code: `apps/server/src/api/log.ts`, wired in `buildApp` (serializers `req`, `err`, hook `logMethod`). SPEC 5.9.2: wallet addresses appear only in the audit tables.

## What is logged (scry-9t0.91)

- Request (`logRequest`): method, path without the query string, `accept-version`, host, client address and port. Not logged: the query string, headers other than `accept-version`, the body. For routes with a wallet or a guard address in the path (`/v1/xray/wallet/:address`, `/v1/guards/:id/update/prepare`, `/v1/guards/:id/cancel/prepare`) the route template is logged instead of the path; a request with no matching route (404) is logged as `(no route)`. Other paths (token mint, incident id, drill id) are logged as they are, because they are not tied to a wallet. A new route with a wallet in its path must be added to `WALLET_PATHS`.
- Error (`logErr`, key `err`): an ordinary error is logged in full (type, message, stack, `code`, `statusCode`). An error shaped like a driver error (it has `params`, `query`, `sql`, `command`, `args`, `previousErrors`, `detail`, `severity`, `routine`, or a driver class name, on the error itself or in its `cause` / `previousErrors` / `errors` chain) is logged as the type, a fixed text and a short `code` (SQLSTATE, Redis code), because driver messages quote values and the stack repeats the message. The shape decides, not a list of classes.
- `hourlyHit`: when Redis fails it throws a plain `Error('rate limiter: redis failed (<name> <code>)')` with no key and no command. Callers fail with 500.
- "Reply was already sent": Fastify puts the full URL both in the error message and in the log line; `logMethod` replaces the text with a fixed one, and the error goes through `logErr`.
- `xray_verdicts.created_at`: insert and retry use the Node clock (`new Date()`), like the readers (`recentLevels`, pins) and the neighbouring tables (scry-9t0.54).
- Limits: messages of ordinary errors are not scrubbed: do not put an address in the text of an `Error`.

## Data deletion: `DELETE /v1/me`
Code: `auth/delete-me.ts` and the route in `auth/index.ts`. Answer `200 {"ok":true}`. Order: a Redis marker, one database transaction in foreign-key order, then Redis key cleanup. Without Redis the marker fails: 503 `unavailable`, nothing is deleted. A failed transaction rolls back, removes the marker and answers 500. **The server does not touch the chain: an armed Guard stays on-chain until the user cancels it.**

| What happens | Data |
| --- | --- |
| Deleted | `watches`, `incidents`, `incident_events`, `executions` of the wallet; `devices` (FCM tokens); `sessions` (refresh tokens); `sgt_claims`; `xray_views` and `votes` of the wallet; `receipts`; `skr_payments`; `entitlements`; `users` |
| Detached | `installs.wallet` becomes null; the install row and token stay |
| Anonymised | wallet side of `tips` becomes `deleted` (a tip between two deleted wallets is removed); `audit_log` wallet and data become null (also the keeper rows found by the wallet's incidents and signatures); `drills.wallet` becomes `deleted:<sha256>` (rows stay for setup limits and pool cleanup; rows still waiting for setup become `failed`) |
| Kept, no wallet link | `token_index`, `rwa_mints`, `xray_verdicts`, `insider_sets`, `credits_usage` |

- Access tokens are stateless. The marker `deleted:<sha256(wallet)>` (deletion time, TTL 16 min) makes `jwtAuth` refuse a token issued at or before it. A repeat `DELETE /v1/me` with an old token answers 200 and does nothing, unless the earlier deletion did not finish: then it runs again. A new sign-in works (`iat` is at least marker + 1).
- Redis rate-limit keys of the wallet (votes, tips, quote limits) are deleted; sign-in nonces and install limits hold no wallet.
- Fail open: if Redis fails when `jwtAuth` reads the marker, the request passes (one warn line, no wallet). While Redis is down, a deleted wallet's old access token works for up to 15 minutes and can create rows.
- Known limit: a request that passed the check before the deletion committed can write a row after it. A deletion that meets a parallel write to the same rows can answer 500 with no changes; a retry passes. Lock order and its race test: [server-incidents.md](server-incidents.md).
