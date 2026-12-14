# SCRY

SCRY is "Circle to Search for Solana" for Android and Seeker. A system-level X-Ray overlay sits on top of
Telegram, X and screenshots; select text, share, use the assistant gesture or the bubble. SCRY recognises a
token address, ticker, wallet or link and, within about 2 seconds, shows a verdict (`CLEAN` / `CAUTION` /
`DANGER`), a score, a one-line diagnosis and facts sourced from CoinGecko: original or clone, LP pulled,
insider selling, shiller honesty. From the sheet you can make a protected buy (price checked against
CoinGecko) and arm Escape Hatch: the on-chain `scry_guard` program holds an SPL delegate on a PDA that can
only sell the token into SOL/USDC to the owner's wallet. On a rug, a keeper executes the exit and the phone
rings over the lock screen (Red Phone). Judge mode: a sandbox chat and a devnet Rug Drill.

Built for the CoinGecko x Superteam Long Tail hackathon, Seeker Mobile Apps track.

## Quick start for judges

1. Download the APK from the [latest GitHub Release](https://github.com/nightloom-dev/scry/releases/latest)
   (signed universal build: `arm64-v8a` + `x86_64`).
2. Install it on a Seeker or Android phone, or on an x86_64 or arm64 emulator (API 35 recommended):
   `adb install scry-universal.apk` (use the actual asset file name from the release).
3. Wallet: on an emulator install a Fake Wallet ([releases](https://github.com/solana-mobile/mobile-wallet-adapter/releases)) (a Mobile Wallet Adapter test wallet) first; the app then
   connects and signs through MWA. On Seeker the app uses "Connect with Seeker" (Seed Vault Wallet).
4. Open the app, connect the wallet, then use Judge mode (sandbox chat and Rug Drill on devnet).

## Run the app

Requires Node 24, pnpm, JDK 17+ (CI uses 21) and the Android SDK. The app needs a development build (not Expo Go).

```bash
pnpm i
cd apps/mobile

# mock mode: API answers come from @scry/shared fixtures, no server needed
EXPO_PUBLIC_API_MOCK=1 pnpm android            # = expo run:android

# against a running server
EXPO_PUBLIC_API_URL=<server base url> pnpm android

# .env: Expo reads it only from apps/mobile (see .env.example)
pnpm android:build                             # expo prebuild -p android only
pnpm dev                                       # Metro for an installed dev client
```

Other checks from the repo root: `pnpm test`, `pnpm lint`, `pnpm build` (typecheck), `scripts/verify`.

## Run the server

**Requirements.** Docker with the compose plugin; nothing else for the compose path.

**Configuration.** `cp infra/.env.example infra/.env`, then fill it in (the file is git-ignored; the repository holds names only).
Required, or compose refuses to start: `DOMAIN`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`
(host `postgres`, same credentials), `REDIS_URL` (host `redis`), `JWT_PRIVATE_KEY` (Ed25519 PKCS8 PEM, `\n` escapes allowed; the api exits without it).
Generate a key value with `openssl genpkey -algorithm ed25519 | awk '{printf "%s\\n", $0}'`; `RECEIPT_SIGNING_KEY` takes the same format (generate a separate key). For a local run set `DOMAIN=localhost` (Caddy uses its internal CA): `curl -k -X POST https://localhost/v1/auth/install -H 'content-type: application/json' -d '{"platform":"android","appVersion":"0.1.0"}'` answers an `installToken`.
An empty optional value counts as unset. Optional keys (full list with defaults: `apps/server/src/config.ts`):

| Variable | Enables | Without it |
|---|---|---|
| `COINGECKO_API_KEY`, `CG_DAILY_CREDIT_BUDGET` | CoinGecko data and its daily credit budget (default 16000) | X-Ray (token, deep, ticker, wallet, RWA) and Discover answer 503 `upstream_not_configured` (the Discover `radar` filter answers an empty list while no token has checks or votes); resolve answers without market data |
| `HELIUS_API_KEY`, `HELIUS_*_URL` | Helius RPC | public endpoints / URL defaults |
| `SOLANA_RPC_URL` | mainnet RPC for every mainnet call, HTTP and WebSocket (api and worker) | Helius if keyed, else the public endpoint |
| `JUPITER_API_KEY` | mainnet buy quotes | mainnet buy answers 501 `mainnet_unsupported` |
| `FCM_SERVICE_ACCOUNT` | push notifications (worker) | pushes are skipped |
| `KEEPER_KEYPAIR` (file path) | keeper auto-exit (worker) | alarms stay manual |
| `SCRY_GUARD_PROGRAM_ID` | program id override | the id in `programs/scry-guard/idl` |
| `DRILL_AUTHORITY_KEYPAIR` (file path) | chain part of Rug Drill (worker, devnet) | the drill is off; `POST /v1/drill/setup` answers 503 |
| `RECEIPT_SIGNING_KEY`, `RECEIPT_CLUSTER` | signed receipts | `POST /v1/receipts` answers 503 |
| `SKR_MINT`, `SKR_CLUSTER`, `SKR_PREMIUM_MIN` | SKR premium by balance | defaults in config; no balance-based premium |

Compose forwards each name to the process that reads it. `TRUST_PROXY` and `RECEIPT_BASE_URL` are set by compose, `DRILL_PACKS_DIR` is the mounted default, and `PORT`/`HOST` are not forwarded: the server uses its defaults 8787 and 0.0.0.0, which the healthcheck and the Caddyfile assume.
Key files: put the keeper and drill authority keypair JSON files into `infra/secrets/` on the server (git-ignored, excluded from images), then set
`KEEPER_KEYPAIR=/run/scry-secrets/<file>` and `DRILL_AUTHORITY_KEYPAIR=/run/scry-secrets/<file>`. The directory is mounted read-only into `worker` only.
The container user is uid 1000 and the mount is read-only, so the files must belong to it (`solana-keygen` writes them 0600 as the creating user, root on a VPS):
`sudo chown 1000:1000 infra/secrets/*.json` and `sudo chmod 400 infra/secrets/*.json`.
`FCM_SERVICE_ACCOUNT` is the service-account JSON itself, not a path.

**Start.** From the repo root: `docker compose -f infra/docker-compose.yml up -d --build`.
Migrations run by themselves when `api` starts (replicas serialize on a Postgres advisory lock); `worker` does not migrate, so it waits until `api` is healthy.
Health: `curl -fsS http://localhost:8787/health` inside the api container network (the port is not published; e.g.
`docker compose -f infra/docker-compose.yml exec api node -e "fetch('http://127.0.0.1:8787/health').then(r=>console.log(r.status))"`;
200 = Postgres and Redis reachable, 503 = not). Through Caddy only `/v1/*` and `/r/*` are public: `https://api.example.com/health` is 404 by design.
Logs: `docker compose -f infra/docker-compose.yml logs -f api worker`. Stop: `docker compose -f infra/docker-compose.yml down` (add `-v` to delete data).

**Keys per process.** `api` holds `JWT_PRIVATE_KEY`, `RECEIPT_SIGNING_KEY`, `JUPITER_API_KEY`. `worker` holds `FCM_SERVICE_ACCOUNT`, `KEEPER_KEYPAIR`,
`DRILL_AUTHORITY_KEYPAIR` and the key files; the api never gets them. Both read the database, Redis, CoinGecko and Helius settings.

**Local development without Docker.** `pnpm install`, run your own Postgres 16 and Redis 7, export `DATABASE_URL`, `REDIS_URL`,
`JWT_PRIVATE_KEY`, then `pnpm --filter @scry/server api` and `pnpm --filter @scry/server worker`
(`db:generate` creates a migration after a schema change). Tests need `SCRY_TEST_DATABASE_URL` and `SCRY_TEST_REDIS_URL` pointing at throwaway instances.

**Deploy on a VPS.** (1) Create a DNS A/AAAA record for `DOMAIN` (e.g. `api.example.com`) pointing at the VPS; ports 80 and 443 must be open.
(2) Clone the repo, fill `infra/.env` on the server. (3) Run the compose command above; Caddy obtains and renews the TLS certificate itself.
(4) Optional daily backup: the `backup` profile dumps Postgres into `BACKUP_DIR`
(`docker compose -f infra/docker-compose.yml run --rm backup`, e.g. from cron); copy the directory off the host.
Mainnet keys never go into the repository or an image: they live only in `infra/.env` and `infra/secrets/` on the VPS.

## How CoinGecko API is used

CoinGecko Pro is the core data source. All REST calls go through one server-side wrapper (Redis cache,
single-flight, retries with backoff on 429/5xx, 4 s timeout, credit governor); the one stream is the
exception, charged to the same governor; the key never reaches the APK. Base URL `https://pro-api.coingecko.com/api/v3`, REST, plus one `OnchainPoolStats` WebSocket connection in the worker, open while a card is open and closed about a minute after the last card closes;
trades and prices are still read by REST polling and pushed to the app over the server's own WebSocket. Rows follow what `apps/server/src` calls.

| CoinGecko endpoint | Used for in SCRY |
| --- | --- |
| `/onchain/networks/solana/tokens/{a}/info` | Security facts: mint/freeze authority, GT score, honeypot flag, developer holding, launchpad |
| `/onchain/networks/solana/tokens/{a}?include=top_pools` | Market data and top pool for the verdict card and X-Ray; token supply for Shiller X-Ray |
| `/onchain/networks/solana/tokens/multi/{a,b,...}` | Resolving several tokens at once, look-alike (Origin) check, Discover |
| `/onchain/simple/networks/solana/token_price/{...}` | Prices, 24h change, reserve; protected-buy price check |
| `/onchain/networks/solana/pools/{p}` | Pool reserve, locked liquidity, buy/sell volume breakdown |
| `/onchain/search/pools` | Resolving a ticker or text to a token; finding look-alike tokens |
| `/onchain/pools/megafilter` | Discover tab: fresh graduates, clean gainers, LP dumps, tokenized stocks |
| `/onchain/networks/solana/tokens/{a}/trades`, `/pools/{p}/trades`, `/pools/{p}/trades/range` | Creator sells, early-buyer check, live trade feed, trade events for the detector's insider and creator-sell signals |
| `/onchain/networks/solana/pools/{p}/liquidity_events` | Liquidity fact; who pulled the liquidity in an incident |
| `/onchain/networks/solana/pools/{p}/ohlcv/second` | One-second chart in the incident view |
| `/tokens/{a}/top_holders`, `/holders_chart`, `/top_traders` | Insider set, holder concentration, trader PnL |
| `/onchain/wallets/{w}/balances`, `/pnl`, `/wallets/{w}/trades`, `/transfers` | Wallet X-Ray and Shiller X-Ray; the creator's past launches |
| `/rwas/list`, `/rwas/{id}`, `/market_chart` | Tokenised real-world assets view |
| `/news`, `/insights` | Headlines for tokens listed on CoinGecko |

SCRY's own scores are labelled "Computed by SCRY, not a CoinGecko field". The app shows a "Powered by CoinGecko API"
attribution.

## How Solana Mobile is used

- **Seeker Connect** (`@solana-mobile/seeker-connect-react-native`, ADR-0012): "Connect with Seeker" sign-in
  and `signAndSendTransactions` on Seeker, wrapped by `apps/mobile/src/features/wallet/data-access/use-wallet.ts`.
- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit`): the same flow on other Android devices and on
  emulators with a Fake Wallet.
- **SIWS**: Sign In With Solana against the server (`/v1/auth/*`, nonce consumed once, signature verified
  server-side); the JWT then authorises API calls.
- **`scry_guard`**: Anchor program, devnet for now (Program ID: `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`); Escape Hatch delegate that can only sell into an allowed quote token (SOL or USDC) and pay the owner, less an execution fee of at most 1%.
- **SGT**: Seeker Genesis Token holders are detected server-side (trust comes from the chain, not the device model).
- **SKR**: SKR balance and tier, tips through prepared transactions.
- **Memo receipts**: verdict receipts are signed by the server (ed25519) and optionally anchored with a Memo transaction;
  public signing key (base58): `H1MPgrkct32K2UFsfHTYBVmhhYACMUgEamKSWpAMYdfW`. It is the "Public key" row of every `/r/<hash>` page; the "Signature" row is an ed25519 signature by it over the canonical JSON of the receipt payload. To check a receipt, take the `payload` and `signature` that `POST /v1/receipts` returns (the page does not show `v` and `headlineKey`, and shows times without milliseconds), serialise the payload as canonical JSON (keys sorted at every level, no whitespace, UTF-8; `apps/server/src/receipts/canonical.ts`) and verify the base58 signature (64 bytes) against this key with any ed25519 library.
- **Drill packs**: [`drill-packs/ice-20261205`](drill-packs/ice-20261205), a real rug captured from mainnet and replayed on devnet.

## Screenshots

| | | |
| --- | --- | --- |
| ![X-Ray verdict](docs/screenshots/xray.png) | ![Discover](docs/screenshots/discover.png) | ![Red Phone](docs/screenshots/red-phone.png) |

(Mock build on the CI emulator, captured by `e2e/maestro/readme-shots.yaml`; the Red Phone ring is shown as a
heads-up because the screen was on.)

## Architecture

- pnpm monorepo: `apps/mobile` (Expo / React Native + Kotlin Expo module `scry-native`), `apps/server`,
  `packages/shared` (API v1 DTOs, zod schemas), `programs/` (on-chain `scry_guard`).
- Android entry points (PROCESS_TEXT, Share, Assist, bubble) open an overlay React root that shares one
  ReactHost with the main app.
- Mobile and server talk only through HTTP/WS API v1; types live in `@scry/shared`. API keys live on the
  server only (proxy).
- Server: `api` (Fastify) and `worker` (stream hub, detector, keeper, notifier, drill) over Postgres and Redis.
- The mobile app never builds Guard transactions: the server returns unsigned v0 transactions, the wallet signs.
- Details: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md).

## License

TBD (the app template under `apps/mobile` carries its own Apache-2.0 `LICENSE`).
