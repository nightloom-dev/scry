# server: request and error log

Supplements `server.md`. Code: `apps/server/src/api/log.ts`, wired in `buildApp` (serializers `req`, `err`, hook `logMethod`). SPEC 5.9.2: wallet addresses appear only in the audit tables.

## What is logged (scry-9t0.91)

- Request (`logRequest`): method, path without the query string, `accept-version`, host, client address and port. Not logged: the query string, headers other than `accept-version`, the body. For routes with a wallet or a guard address in the path (`/v1/xray/wallet/:address`, `/v1/guards/:id/update/prepare`, `/v1/guards/:id/cancel/prepare`) the route template is logged instead of the path; a request with no matching route (404) is logged as `(no route)`. Other paths (token mint, incident id, drill id) are logged as they are, because they are not tied to a wallet. A new route with a wallet in its path must be added to `WALLET_PATHS`.
- Error (`logErr`, key `err`): an ordinary error is logged in full (type, message, stack, `code`, `statusCode`). An error shaped like a driver error (it has `params`, `query`, `sql`, `command`, `args`, `previousErrors`, `detail`, `severity`, `routine`, or a driver class name, on the error itself or in its `cause` / `previousErrors` / `errors` chain) is logged as the type, a fixed text and a short `code` (SQLSTATE, Redis code), because driver messages quote values and the stack repeats the message. The shape decides, not a list of classes.
- `hourlyHit`: when Redis fails it throws a plain `Error('rate limiter: redis failed (<name> <code>)')` with no key and no command. Callers fail with 500.
- "Reply was already sent": Fastify puts the full URL both in the error message and in the log line; `logMethod` replaces the text with a fixed one, and the error goes through `logErr`.
- `xray_verdicts.created_at`: insert and retry use the Node clock (`new Date()`), like the readers (`recentLevels`, pins) and the neighbouring tables (scry-9t0.54).
- Limits: `hourlyHit` does not check the error of an individual command in the `exec()` reply (Number(undefined) = NaN, so the limit does not trigger). Known gap, tracked separately. Messages of ordinary errors are not scrubbed: do not put an address in the text of an `Error`.
