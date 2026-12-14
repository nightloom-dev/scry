# server: overview

- Owner: artem (see OWNERS)
- Paths: `apps/server/`
- Contracts: `@scry/shared` (API v1 routes and DTOs, `packages/shared/src/api/routes.ts`); IDL `scry_guard` ([guard.md](guard.md))
- ADR: ADR-0003

## What it is

The server is the backend of the SCRY Android app. It turns CoinGecko data into X-Ray verdicts for tokens, wallets and tokenized assets, runs a watcher that raises the Red Phone alarm on rug signals, and runs a keeper that executes the on-chain guard (auto-exit) for armed watches. It also builds trade and guard transactions, runs Rug Drill (a staged rug on devnet), signs receipts, and serves Discover and RWA feeds, Crowd Radar votes, SKR tips and a live pool stream. Errors are `{ error: { code, message } }`.

## Processes and stores

| Component | Role |
| --- | --- |
| `api` (2 replicas, Fastify) | HTTP and WebSocket v1, migrations at start, JWT and receipt keys |
| `worker` (1 replica) | detector, keeper, pushes, CoinGecko jobs, Drill, RWA crawl; the jobs run only under a Redis leader lock |
| Postgres 16 | users, installs, watches, incidents, executions, verdicts, votes, receipts, audit log |
| Redis 7 | CoinGecko cache and shared credit counter, rate limits, SIWS nonces, leader lock, heartbeat, deletion markers |
| Caddy | TLS; forwards only `/v1/*` and `/r/*` to the api (`/health` and `/metrics` stay internal) |

```mermaid
flowchart LR
  CG[CoinGecko / Helius] --> W[worker: detector]
  W -->|signal, incident| PG[(Postgres)]
  W -->|auto-exit| K[keeper]
  K -->|execute guard| Chain[Solana]
  W -->|FCM alarm| App[app]
  App -->|HTTPS| Caddy --> API[api x2] --> PG
```

## Route groups

Source: `routes.ts` in `@scry/shared`; registered in `src/api/app.ts`.

| Group | Routes | Note |
| --- | --- | --- |
| Auth | `POST /v1/auth/install`, `GET /v1/auth/siws/challenge`, `POST /v1/auth/siws/verify`, `POST /v1/auth/refresh` | below; [limits](server-xray-limit.md) |
| Account | `DELETE /v1/me` | [log](server-log.md) |
| Resolve | `POST /v1/resolve`, `/v1/resolve/quick` | [xray](server-xray.md), [limits](server-xray-limit.md) |
| X-Ray | `GET /v1/xray/token/:mint` (+`/deep`), `/ticker/:symbol`, `/wallet/:address`, `/rwa/:query` | [xray](server-xray.md) |
| Discover | `GET /v1/discover` | [discover](server-discover.md) |
| Crowd Radar | `POST /v1/radar/votes`, `GET /v1/radar/token/:mint` | [fields](server-xray-fields.md) |
| Trade, guard | `POST /v1/trade/quote`, `/v1/exit/prepare`, `/v1/guards/prepare`, `/v1/guards/:id/update/prepare`, `/v1/guards/:id/cancel/prepare`, `/v1/tx/confirm`; `GET /v1/guards` | [trade](server-trade.md), [fields](server-trade-fields.md) |
| Incidents | `POST /v1/devices`, `GET /v1/incidents`, `/v1/incidents/:id`, `POST /v1/incidents/:id/ack` | [incidents](server-incidents.md) |
| SKR | `GET /v1/skr/status`, `POST /v1/skr/tip/prepare` | [trade fields](server-trade-fields.md) |
| Receipts | `POST /v1/receipts`, `GET /r/:hash` (public page) | [trade fields](server-trade-fields.md) |
| Rug Drill | `POST /v1/drill/setup`, `/v1/drill/:id/start`, `GET /v1/drill/:id` | [drill](server-drill.md) |
| RPC proxy | `POST /v1/rpc/:cluster` (allow-listed methods; 503 without `HELIUS_API_KEY`) | [limits](server-xray-limit.md) |
| Live | WebSocket `/v1/live`, `/v1/live/pins` | [live](server-live.md) |

`POST /v1/skr/purchase/prepare` is in the contract but not served.

## Topic notes

| Note | Covers |
| --- | --- |
| [server-xray.md](server-xray.md), [fields](server-xray-fields.md), [lp](server-xray-lp.md) | verdicts, response fields, Crowd Radar, quick-path R07 |
| [server-xray-limit.md](server-xray-limit.md), [server-cg.md](server-cg.md) | per-install limits, 404 cache, shared credit budget |
| [server-detector.md](server-detector.md), [server-incidents.md](server-incidents.md), [server-push.md](server-push.md) | alarm flow, ring state, closing, `NoticePush` |
| [server-keeper.md](server-keeper.md) | keeper, leader lock, sweeps |
| [server-trade.md](server-trade.md), [swapsim](server-swapsim.md), [quote-budget](server-quote-budget.md), [trade-fields](server-trade-fields.md) | Jupiter buys, simulation guard, quote caps, `feeUsd`, SKR tips, receipts |
| [server-discover.md](server-discover.md), [server-rwa.md](server-rwa.md) | feeds, flag confirmation, RWA job |
| [server-drill.md](server-drill.md), [chain](server-drill-chain.md), [rules](server-drill-rules.md) | Rug Drill flow, devnet operations, safeguards |
| [server-live.md](server-live.md) | WebSocket streams |
| [server-log.md](server-log.md) | log policy, account deletion |

Also: [drill.md](drill.md), [guard.md](guard.md), [infra.md](infra.md).

## Guarantees and deliberate choices

- **Auth.** `POST /v1/auth/install` mints an install token (30 per hour per IP). Routes with `install` auth need it (`x-install-token`). Wallet routes need a 15 min JWT from a SIWS sign-in (refresh token valid 30 days, stored hashed). The ack route uses the install token and checks the incident was addressed to that install's wallet.
- **Rate limits.** X-Ray, resolve, Discover, radar summary, RPC, devices, ack and SIWS challenge are limited per install and fail open when Redis is down. Quote, vote, tip and install limits fail closed (500). Mints unknown to CoinGecko are cached 60 s.
- **Funds.** The server never signs a user transaction: trade, guard, tip and receipt routes return unsigned v0 transactions. The keeper key signs only guard `execute`; the proceeds, less a fee of at most 1%, go to the owner ([guard.md](guard.md)).
- **Secrets.** `KEEPER_KEYPAIR` and `DRILL_AUTHORITY_KEYPAIR` are file paths read by the worker only. Without them auto-exit answers `manual` and Drill answers 503. `RECEIPT_SIGNING_KEY` and `JWT_PRIVATE_KEY` are read by the api only; a broken key stops startup and the error never quotes it.
- **Privacy.** Per install: token, platform, app version, FCM token, last signed-in wallet. Per wallet: watches, incidents, sessions, SGT claims, votes, tips, receipts, views, drills. `DELETE /v1/me` deletes or anonymises the wallet's rows and its installs' FCM tokens, and unlinks the installs (rows and tokens stay; [log](server-log.md)). The chain is not touched: an armed guard stays until the user cancels it.
- **CoinGecko credits.** One daily budget (`CG_DAILY_CREDIT_BUDGET`, default 16000) is counted in Redis for api and worker. P3 work stops when spending runs ahead of the day; P0 to P2 are never refused, so the quote route caps credits per wallet, install and IP per day ([server-quote-budget.md](server-quote-budget.md), [server-cg.md](server-cg.md)).
- **One push per outcome.** One open incident and at most one unresolved send per watch; each alarm update is one check-and-write statement.

## Known limitations

- Guard, exit and Drill are devnet only; mainnet supports quotes and buys through Jupiter (501 `mainnet_unsupported` otherwise). PumpSwap is not supported by the keeper.
- The credit budget is not a hard stop for P0 to P2. Credit caps on the quote route do not bound many addresses, and `exit/prepare` and `tx/confirm` still call CoinGecko when the budget is exhausted ([server-quote-budget.md](server-quote-budget.md)).
- While Redis is down, a deleted wallet's access token works for up to 15 minutes. A request that passed the check just before a deletion can write a row after it.
- Receipt signatures are recomputed on every response: a new signing key re-signs all receipts, and there is no key id. A receipt can be anchored twice if the app offers it again.
- When token info is late, Crowd Radar excludes the creator only via the insider set (tokens under watch). Flag confirmation is approximate for pools whose value moves linearly with price.
- SKR `paid` and staking are not built. `token_stats` and chart field names are not confirmed by live responses.

## Run and test

Run: root `README.md` ("Run the server") and `infra/README.md`. Tests: `pnpm exec vitest run --project @scry/server`. Integration tests and migrations: same README section.
