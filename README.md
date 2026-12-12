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

Server setup (docker compose, environment, migrations) will be documented here with the server task
(scry-ub6.3). Copy `.env.example` to `.env` and fill in the keys locally; the repository contains names only.

<!-- TODO(scry-ub6.3): docker compose -f infra/docker-compose.yml up -->

## How CoinGecko API is used

CoinGecko Pro is the core data source. All calls go through one server-side wrapper (Redis cache,
single-flight, retries with backoff on 429/5xx, 4 s timeout, credit governor); the key never reaches the
APK. Base URL `https://pro-api.coingecko.com/api/v3`, REST and the `wss://stream.coingecko.com/v1` stream.
Source: SPEC section 5.3 (the server implementation is in progress; rows follow the spec).

| CoinGecko endpoint | Used for in SCRY |
| --- | --- |
| `/onchain/networks/solana/tokens/{a}/info` | Security facts: mint/freeze authority, GT score, honeypot, developer holding, holder distribution, launchpad, socials |
| `/onchain/networks/solana/tokens/{a}?include=top_pools`, `/tokens/multi/{a,b,...}` | Market data and top pool for the verdict card and X-Ray |
| `/onchain/simple/networks/solana/token_price/{...}` | Prices, 24h change, reserve; protected-buy price check |
| `/onchain/networks/solana/pools/{p}` | Pool reserve, locked liquidity, buy/sell volume breakdown |
| `/onchain/search/pools` | Resolving a ticker or text to a token |
| `/onchain/pools/megafilter`, `/trending_pools`, `/new_pools` | Discover tab, fresh-graduates feed, token index |
| `/onchain/networks/solana/tokens/{a}/trades`, `/pools/{p}/trades/range` | Trade feed, insider detection, early-buyer bundles, drill packs |
| `/onchain/networks/solana/pools/{p}/liquidity_events` | LP-pull detection (core of the Guard / incident attribution) |
| `/pools/{p}/ohlcv/{second\|minute\|hour}` | Charts in the card and incident view |
| `/tokens/{a}/top_holders`, `/holders_chart`, `/top_traders` | Insider set, holder concentration, trader PnL, Shiller X-Ray |
| `/onchain/wallets/{w}/balances`, `/pnl`, `/wallets/{w}/trades`, `/transfers` | Wallet X-Ray |
| `/rwas/*` | Tokenised real-world assets view |
| `/news`, `/insights`, `/coins/{id}` | Context for listed coins |
| `/onchain/networks/solana/dexes` | Mapping PumpSwap / DAMM v2 / pump.fun / LaunchLab |
| WebSocket `OnchainTrade`, `OnchainPoolStats`, `OnchainOHLCV` | Live trade feed, buyers/sellers balance, 1s chart in an open card |
| WebSocket `OnchainSimpleTokenPrice`, `OnchainNewToken` | Bubble pinned-token prices, new-token index |

SCRY's own scores are labelled "Computed by SCRY, not a CoinGecko field". CoinGecko attribution is shown
on every surface that displays its data.

## How Solana Mobile is used

- **Seeker Connect** (`@solana-mobile/seeker-connect-react-native`, ADR-0012): "Connect with Seeker" sign-in
  and `signAndSendTransactions` on Seeker, wrapped by `apps/mobile/src/features/wallet/data-access/use-wallet.ts`.
- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit`): the same flow on other Android devices and on
  emulators with a Fake Wallet.
- **SIWS**: Sign In With Solana against the server (`/v1/auth/*`, nonce consumed once, signature verified
  server-side); the JWT then authorises API calls.
- **`scry_guard`**: Anchor program on devnet/mainnet (Program ID: TBD); Escape Hatch delegate that can only sell to the owner.
- **SGT**: Seeker Genesis Token holders are detected server-side (trust comes from the chain, not the device model).
- **SKR**: `.skr` domain, SKR balance and tier, tips and purchases through prepared transactions.
- **Memo receipts**: verdict receipts are signed by the server (ed25519) and optionally anchored with a Memo transaction;
  public signing key: TBD (published here before submission).
- **Drill packs**: TBD (published before submission).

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
