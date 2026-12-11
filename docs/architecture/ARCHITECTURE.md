# SCRY architecture

Three runtimes: an Android app (React Native plus the Kotlin module `scry-native`), a server (`api` and `worker`
over Postgres and Redis) and the Anchor program `scry_guard`. The app and the server share one typed contract,
`@scry/shared`; the server and the program share the program's IDL. Service keys stay on the server; users sign
with their own wallet.

## System map

```mermaid
flowchart LR
  subgraph phone["Android / Seeker"]
    entry["Entry points: text selection, Share, Assist, bubble, QS tile, widget, deep links"]
    overlay["OverlayActivity: ScryOverlay sheet"]
    main["MainActivity: expo-router app"]
    host(["one ReactHost, one JS runtime"])
    alarm["IncomingAlarmActivity: Red Phone, native"]
    wallet["Wallet: Seeker Connect or MWA"]
    notif["Notices: native notifications"]
    entry --> overlay
    entry --> main
    overlay --- host
    main --- host
    host --> wallet
  end
  subgraph srv["Server, docker compose"]
    caddy["Caddy: /v1/* and /r/* only"]
    api["api x2: Fastify HTTP + WS"]
    worker["worker x1, Redis leader lock: detector, keeper, notifier, drill, jobs"]
    pg[("Postgres 16")]
    redis[("Redis 7")]
  end
  host -->|"HTTPS + WSS, zod DTOs"| caddy
  caddy --> api
  api & worker --> pg & redis
  api & worker --> cg["CoinGecko Pro REST"]
  worker --> cgws["CoinGecko WebSocket, one"]
  api --> jup["Jupiter, mainnet buys"]
  api -->|"RPC"| helius["Helius"]
  worker -->|"RPC + WebSocket subscriptions"| helius
  worker --> fcm["FCM"]
  fcm -->|"alarm"| alarm
  fcm -->|"notice"| notif
  wallet -->|"signAndSendTransactions"| guard["scry_guard on devnet"]
  worker -->|"keeper: execute"| guard
```

## X-Ray: selected text to verdict

```mermaid
sequenceDiagram
  actor U as User
  participant N as scry-native
  participant O as ScryOverlay
  participant A as api
  participant C as CoinGecko Pro
  U->>N: select text, tap Scan with SCRY
  N->>O: OverlayActivity opens with a LaunchPayload
  O->>O: extract entities on the device
  O->>A: POST /v1/resolve, entities only
  A-->>O: candidates
  par fast
    O->>A: GET /v1/xray/token/{mint}
    A->>C: token info, token + top pools
    A-->>O: verdict within the 2 s budget
  and deep
    O->>A: GET /v1/xray/token/{mint}/deep
    A->>C: holders, traders, liquidity, trades, OHLCV
    A-->>O: refined verdict within 4 s
  end
  O->>U: verdict, sourced facts, Powered by CoinGecko API
```

- Selected text and screenshots stay on the phone (on-device OCR); only extracted entities are sent.
- Each fast source gets 2 s; a late one counts as failed, and a verdict without market data is marked `partial`.
  The deep verdict replaces the fast one.
- Facts carry `sources` (CoinGecko endpoint, `fetchedAt`); verdicts carry `computedBy: 'SCRY'` and `rulesVersion`.

## Buy + Arm, rug, Red Phone (devnet)

```mermaid
sequenceDiagram
  actor U as User
  participant App as SCRY app
  participant W as Wallet
  participant A as api
  participant K as worker
  participant S as Solana devnet
  U->>App: Buy + Arm
  App->>A: POST /v1/trade/quote with arm
  A-->>App: price check, unsigned v0 [buy, arm]
  App->>W: one signAndSendTransactions
  W->>S: buy on DAMM v2, arm: Guard PDA becomes SPL delegate
  App->>A: POST /v1/tx/confirm
  A->>S: read the Guard account, then store the watch
  K->>S: Helius subscriptions: pool vaults, pool logs
  S-->>K: reserves fall
  K->>K: detector: signals S1-S8, level, incident
  K->>S: keeper: scry_guard execute, proceeds to owner
  K->>App: FCM alarm, waits up to 4 s for the keeper
  App->>U: Red Phone over the lock screen, TTS
  App->>A: ack from native code, install token
  opt no auto-exit
    U->>App: Exit 100% or 50%
    App->>A: POST /v1/exit/prepare, sign, confirm
  end
```

**Rug Drill** runs the same path: the worker mints a devnet token and a DAMM v2 pool (the wallet also gets 0.05 devnet SOL, at most once per 24 h); the user buys and arms; the worker replays a real rug recorded from CoinGecko (`drill-packs/`) and, at
its liquidity removal, pulls the same share (at most 80%) from the devnet pool.

## Mainnet and devnet

| Capability | Mainnet | Devnet |
| --- | --- | --- |
| X-Ray, Discover | Yes, CoinGecko on-chain data | Same mainnet data: CoinGecko does not index devnet, and these routes take no cluster |
| Buy | Jupiter, simulated before the app gets it | Server-built swap on a DAMM v2 pool |
| Guard arm, exit | `501 mainnet_unsupported` | Yes |
| Keeper auto-exit | - | DAMM v2 guards; other DEXes (PumpSwap) get a manual-exit call |
| Alarms (Red Phone, notices) | None: no mainnet watch is created | Armed guards, drills included |
| Rug Drill | - | Yes |
| Receipt memo, SKR tips, SGT check | Yes (default) | Memo and tips by config |

Watches are created only when an arm is confirmed. The detector's CoinGecko inputs (LP attribution, insider sets) serve
mainnet pools and are idle today.

## The contract

- `packages/shared/src/api/routes.ts` is one table: method, path, auth kind and zod schemas per route. The mobile
  client builds requests from it and validates every response; the server takes each route's guard from
  `auth.guard[routes.X.auth]`, and handlers parse replies with the route's `response` schema. WebSocket messages
  and FCM payloads (`alarm | notice | widget`) are typed there too. `skrPurchasePrepare` is declared, not served.
- `packages/shared/fixtures/`: with `EXPO_PUBLIC_API_MOCK=1` the app answers from them with no server;
  `e2e/api/ac-0.3.test.ts` checks each against its schema.
- Code that runs without JS keeps Kotlin copies of push keys, headers, paths and statuses;
  `apps/mobile/modules/scry-native/contract.test.ts` fails when a copy drifts.
- `programs/scry-guard/idl/scry_guard.json`: `apps/server/src/guard/ix.ts` encodes instructions from it.

## Inside the server

- **One CoinGecko client** (`apps/server/src/cg/client.ts`, plain fetch): Redis cache with per-endpoint TTLs,
  single-flight, up to 3 retries on 429/5xx, 4 s timeout.
- **Credit governor**: P0 incident attribution, P1 user X-Ray, P2 live cards, P3 Discover and jobs. One daily
  budget (`CG_DAILY_CREDIT_BUDGET`) is shared by api and worker through Redis. Spending ahead of the day's pace stops
  P3 first, then moves live cards from WebSocket to 15 s polling.
- **One CoinGecko WebSocket** in the leading worker (0.1 credit per message) publishes pool stats on Redis; `api`
  relays them on `WS /v1/live`.
- **api** serves the app: HTTP, `WS /v1/live`, RPC proxy, receipt page `/r/{hash}`. **worker** acts: Helius stream
  hub, detector, keeper, FCM, jobs; only the Redis leader-lock holder runs them, and a single SQL claim lets only one process push each call.
- `apps/server/src/*` folders are features, not layers; they import each other.

## Inside the Android app

- `MainActivity` (expo-router) and `OverlayActivity` (`ScryOverlay`) are two roots on one ReactHost, so the sheet
  shares the app's runtime and caches.
- Red Phone, notices, the bubble, the widget, the tile with its clipboard probe and the assistant are native and
  work without JS; `ScryNative.setSession` hands them the session. The widget polls `GET /v1/guards` every 30 min.
- Code: `apps/mobile/src/features/<name>/{data-access,ui,util}`.
- Wallet calls go through `features/wallet/data-access/use-wallet.ts` (Seeker Connect on Seeker, MWA elsewhere). A
  bundle is one `signAndSendTransactions`; while a signature's outcome is unknown, a sign lock blocks a second one for the same target (up to 90 s, the blockhash lifetime).

## On-chain: `scry_guard`

Program `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac` (devnet). A Guard is a PDA `["guard", owner, mint]` that the
owner approves as SPL delegate for a set amount.

- **Can:** sell at most the delegated amount, only in `execute` signed by a keeper listed in the config, only
  through the pool recorded at arm (DAMM v2 or PumpSwap), only into an allowed quote mint. Stage A needs output of
  at least amount x floor price; Stage B needs the quote reserve down by the trigger share from its reference.
- **Cannot:** send proceeds anywhere but the owner (less a fee capped at 1%), pick another pool, DEX or mint, or
  execute while paused.
- **Owner** can cancel at any time, even while paused, and alone raises the Stage B reference.

## Security boundaries

- CoinGecko, Helius and Jupiter keys never reach the APK. `api` holds the JWT, receipt and Jupiter keys; `worker`
  holds FCM credentials and the keeper and drill keypairs.
- The app never builds program transactions: it signs unsigned v0 transactions from the server. A Guard is stored
  only after the server reads it on chain and it matches wallet and mint.
- Auth: install token, then Sign In With Solana, then an EdDSA JWT (15 min) plus refresh token.
- `/v1/rpc/{cluster}` needs an install token and allows 7 read and simulate methods.

## Repository map

| Path | What | Doc |
| --- | --- | --- |
| `apps/mobile/src` | React Native app | [mobile.md](../modules/mobile.md) |
| `apps/mobile/modules/scry-native` | Kotlin: entry points, OCR, FCM, Red Phone, bubble, widget, tile | [native.md](../modules/native.md) |
| `packages/shared` | Contract: routes, zod DTOs, entity grammar, fixtures | [shared.md](../modules/shared.md) |
| `apps/server` | `api` and `worker` | [server.md](../modules/server.md) |
| `programs/scry-guard` | Anchor program, IDL, LiteSVM tests | [guard.md](../modules/guard.md) |
| `tools/drill-capture`, `drill-packs` | Rug capture from CoinGecko, replay | [drill.md](../modules/drill.md) |
| `infra` | Compose, Caddy, deploy, landing (Vercel) | [infra.md](../modules/infra.md) |
| `e2e` | API contract tests, Maestro flows | - |

## Enforced rules

CI (`.github/workflows/verify.yml`) runs on every pull request and every push to `main`: typecheck, ESLint,
dependency-cruiser (`pnpm arch`, rules in `.dependency-cruiser.cjs`) and vitest, plus `anchor test` when `programs/`
changes. Its `android` job builds the debug APK and runs the Kotlin JUnit tests of `scry-native` on pull requests that
touch `apps/mobile/`, `packages/shared/` or the lockfile, and on manual runs; a `gitleaks` job scans commits for
secrets. `pnpm check` runs the typecheck, ESLint, dependency-cruiser and vitest steps locally. The `INV-N` labels are
stable rule ids that the module notes refer to.

| Rule | Check |
| --- | --- |
| Apps never import each other, `tools/` or `programs/`; `@scry/shared` imports none | depcruise `no-cross-app`, `shared-is-leaf` (INV-6, 7) |
| No file-level runtime cycles; production code imports no tests | depcruise `no-circular`, `no-test-imports-in-src` (INV-8, 9) |
| Kotlin contract copies match `@scry/shared` | `apps/mobile/modules/scry-native/contract.test.ts` (INV-11) |
| Mobile feature graph is acyclic | `apps/mobile/src/lib/feature-graph.test.ts` (INV-12) |
| Wallet SDKs only in `wallet`, `core`, `cluster`; wallet error classifier only in `wallet` | depcruise `wallet-sdk-only-in-wallet`, `wallet-errors-only-in-wallet` (INV-13, 14) |
| Fixtures match schemas; every fact has a source | `e2e/api/ac-0.3.test.ts` |
| TS and Kotlin entity grammars agree | `packages/shared/src/entities.test.ts` and `EntityGrammarTest.kt`, both over `packages/shared/test-vectors/entities.json` |

## Decisions

Files: [adr/](adr/). Dependencies live in `package.json`, `Cargo.toml` and the Gradle files; the ADR that added a
dependency records why.

| ADR | Decision |
| --- | --- |
| 0001 | Record decisions as ADRs |
| 0002 | TypeScript toolchain baseline |
| 0003 | pnpm monorepo and stack |
| 0004 | Gradle dependencies of `scry-native` |
| 0005 | JUnit dependencies of `scry-native` |
| 0006 | `expo-asset` for the sandbox image (sharing: see 0020) |
| 0007 | Incident ack authorized by the install token |
| 0008 | Server computes the default Arm floor |
| 0009 | Overlay "back" routed natively |
| 0010 | Kotlin contract copies checked by a test |
| 0011 | Radar exposes confirmed flag ids for SKR tips |
| 0012 | "Connect with Seeker" through the official SDK |
| 0013 | Bubble events in JS, `Pin.symbol` |
| 0014 | Machine-checked boundaries: wallet, error classifier, feature graph |
| 0015 | Idempotent `POST /v1/tx/confirm` |
| 0016 | `ago` sent in seconds, formatted by the client |
| 0017 | Rust test crates for LiteSVM |
| 0018 | Server auth libraries: `jose`, `@solana/wallet-standard-util` |
| 0019 | Crowd Radar votes without SGT count unweighted |
| 0020 | Image sharing through `scry-native.shareImage` |
| 0021 | Design system v2: tokens, Geist, dark only, motion |
| 0022 | Push without a call (L1 quiet, L2 heads-up); repeated alarm |
| 0023 | Shields widget (RemoteViews), QS tile, clipboard probe |
| 0024 | Optional v2 design fields in X-Ray and trade |
| 0025 | `ws` library for `/v1/live` |
| 0026 | Stack as built: no CoinGecko SDK, DEX SDKs, chart or bottom-sheet libraries |
