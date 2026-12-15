# SCRY

**SCRY is Circle to Search for Solana.** Select a token address, ticker or wallet in Telegram, X or a screenshot on
Android or Seeker, and within seconds SCRY answers CLEAN, CAUTION or DANGER with the facts behind it from CoinGecko's
on-chain API: a clone of another token, liquidity pulled, insiders or the poster's own wallet selling. From the same
sheet you can buy on mainnet, with a CoinGecko price check. On devnet, Escape Hatch, our `scry_guard` program, guards
what you hold: if the pool is rugged, a keeper sells that token for you, sends the proceeds to your wallet and your
phone rings like an incoming call. The Rug Drill shows it on a replay of a real rug.

**[APK for phones](https://github.com/nightloom-dev/scry/releases/latest/download/scry-arm64-v8a.apk)** ·
**[APK for emulators](https://github.com/nightloom-dev/scry/releases/latest/download/scry-universal.apk)** ·
**[Landing page](https://scry-rouge.vercel.app)** ·
**[`scry_guard` on Solana Explorer](https://explorer.solana.com/address/ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac?cluster=devnet)**

Built for the CoinGecko x Superteam Long Tail hackathon, Seeker Mobile Apps track. Everything in this repository was
built during the hackathon, starting on 2026-12-11 from the official Solana Mobile template.

## Quick start for judges

The APK talks to our hosted API, which holds the CoinGecko key. There is nothing to run or configure.

| Device | Download |
| --- | --- |
| Seeker or any arm64 Android phone | [`scry-arm64-v8a.apk`](https://github.com/nightloom-dev/scry/releases/latest/download/scry-arm64-v8a.apk), about 60 MB |
| Android emulator, x86_64 or arm64 (API 35 recommended) | [`scry-universal.apk`](https://github.com/nightloom-dev/scry/releases/latest/download/scry-universal.apk), about 110 MB |

**Wallet** (no funds needed). On Seeker, SCRY uses Seeker Connect (Seed Vault Wallet). On an emulator, first install
[Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases/download/%40solana-mobile/wallet-standard-mobile%400.7.2/fakewallet-v1-debug.apk)
(`adb install fakewallet-v1-debug.apk`); SCRY connects to it, or to any other Mobile Wallet Adapter wallet.
Phantom does not know the app yet, so it shows red warnings when you connect and on Buy + Arm, where you approve an
on-chain delegate for the bought token. Fake Wallet runs the same devnet drill without them.

### Judge path (about 5 minutes)

The short way is **Judge mode · ~2 min** (on the welcome screen, the Scan tab and in Settings), a guided tour. It
sets up the drill while you scan the first Sandbox post, then takes you through Buy + Arm, the Red Phone call and
the result. The same path by hand, with more to try:

1. **Onboarding.** Open SCRY and tap **Set up wallet & alerts**. Tap **Connect wallet** (on Seeker, the Seeker sign-in
   button), approve, and sign the Sign In With Solana message (it moves nothing and costs nothing), then tap
   **Continue**. Allow notifications and tap **Finish**. You land on the **Scan** tab.
2. **Sandbox.** On the Scan tab, open **01 · Sandbox**, a prepared chat. Tap a post to X-Ray it, or long-press its
   text → ⋮ → **Scan with SCRY**, the item SCRY adds to text selection in every app. The first post, `$ICE`, is a real
   token rugged on 2026-12-05: expect **DANGER**, each fact with its CoinGecko source. Then a screenshot (long-press it
   and share it to SCRY; on-device OCR reads it), a cut address `DezXAZ…B263 $BONK`, a trader's wallet (realized PnL,
   share of profitable tokens, top winners) and `$NVDA`, a tokenised stock. The app starts on Devnet, so on a real
   token the sheet offers **Open Rug Drill** instead of Buy.
3. **Rug Drill.** Back on the Scan tab, open **02 · Drill**. Connect the wallet if asked, then tap **Set up drill**
   and grant the Red Phone permissions it asks for (each is optional). The server mints a test token and a DAMM v2
   pool on devnet and sends your wallet 0.05 devnet SOL, so you need no faucet. Setup takes up to a minute.
4. **Buy + Arm.** One signature buys the drill token and arms Escape Hatch. **Start** replays the recorded ICE rug and
   pulls the same share of liquidity from the devnet pool; the keeper sells your position through `scry_guard` and the
   phone rings (Red Phone). Answer it. The result shows how much of the liquidity left in the recorded rug, and
   **Exit tx** opens the transaction on Solana Explorer.
5. **Your own token.** Paste any Solana token address or `$TICKER` on the Scan tab and tap **Scan**, or select one in
   any app and choose **Scan with SCRY**. **Discover** lists live CoinGecko feeds: New on DEX, Clean gainers,
   Liquidity pulled · 1h, Stocks.

## How CoinGecko API is used

- CoinGecko's Pro API, mostly its on-chain endpoints, is SCRY's data source: every verdict, Discover feed and buy
  price check is built on it, and each fact on the sheet names the endpoint it came from.
- The key stays on our server; the APK calls only SCRY's API. One server-side client wraps every REST call: Redis
  cache with per-endpoint TTLs, single-flight, up to 3 retries on 429/5xx, a 4 s timeout, and a credit governor.
- One `OnchainPoolStats` WebSocket in the worker streams pool stats for the cards open in the app. When spending runs
  ahead of the day's pace, Discover and background jobs pause first, then live cards fall back to 15 s polling.
- What SCRY computes (the level, the safety score, clone matches, the Saved estimate, Crowd Radar) is labelled
  "Computed by SCRY, not a CoinGecko field". Screens with CoinGecko data show "Powered by CoinGecko API".

| Endpoint | Used for |
| --- | --- |
| `/onchain/networks/solana/tokens/{a}/info`, `/tokens/{a}?include=top_pools`, `/tokens/multi/{a,b}` | Authorities, GT score, honeypot flag; market data and main pool; batch lookups |
| `/onchain/simple/networks/solana/token_price/{a,b}`, `/onchain/search/pools` | Prices and the buy price check; ticker to token, look-alikes |
| `/onchain/networks/solana/pools/{p}`, `/pools/{p}/liquidity_events` | Reserves and locked liquidity; who pulled liquidity |
| `/onchain/networks/solana/tokens/{a}/trades`, `/pools/{p}/trades`, `/pools/{p}/trades/range` | Creator and insider sells, early buyers, detector signals |
| `/onchain/networks/solana/tokens/{a}/top_holders`, `/top_traders`, `/holders_chart` | Insider set, holder concentration, trader PnL, holder trend |
| `/onchain/networks/solana/pools/{p}/ohlcv/minute`, `/ohlcv/second` | 1 h price move; per-second chart of an incident and of drill packs |
| `/onchain/wallets/{w}/balances`, `/onchain/wallets/{w}/pnl`, `/onchain/networks/solana/wallets/{w}/trades`, `/transfers` | Wallet X-Ray: holdings, PnL, sells after a post |
| `/onchain/pools/megafilter`; `/rwas/list`, `/rwas/{id}`, `/rwas/{id}/market_chart` | Discover feeds; tokenised stocks |
| `/news`, `/insights` | Headlines for tokens listed on CoinGecko |
| WebSocket `OnchainPoolStats` | Live pool stats on open cards |

The Drill's ICE rug is real CoinGecko data: [`drill-packs/ice-20261205`](drill-packs/ice-20261205) keeps each response
with its endpoint, parameters and sha256.

## How Solana is used

SCRY uses Solana in three places: the wallet flow on the phone, the `scry_guard` program on devnet, and on-chain
reads (SGT, SKR) on the server.

### How Solana Mobile is used

- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit`): connect and `signAndSendTransactions` on any Android device.
- **Seeker Connect** (`@solana-mobile/seeker-connect-react-native`): native sign-in and Seed Vault signing on Seeker.
- **Sign In With Solana**: the wallet signs a one-time server nonce, verified server-side, to start a session.
- **Seeker Genesis Token**: checked on chain after sign-in; Crowd Radar counts only checks and votes from SGT holders.
- **SKR**: the server reads SKR balances; a confirmed flag can be tipped in SKR through a server-prepared transaction.
- **Receipts**: the server signs verdict receipts with Ed25519, and the wallet can anchor one in a devnet memo. The
  public key (base58) is `H1MPgrkct32K2UFsfHTYBVmhhYACMUgEamKSWpAMYdfW`, the "Public key" row of every `/r/<hash>`
  page. How to verify one: [docs/RUN_SERVER.md](docs/RUN_SERVER.md#verify-a-receipt).
- **Template**: SCRY started from the official Solana Mobile template (`npx solana-mobile@latest create`,
  `expo-kit-wallet`: Expo, `@solana/kit`, MWA) and extended it with a Kotlin module for system entry points (text selection, Share,
  the assistant gesture, a floating bubble), OCR and
  the Red Phone, Seeker Connect, SIWS, the server and its typed API contract, and the `scry_guard` program.

### Escape Hatch: the `scry_guard` program (devnet)

[`scry_guard`](programs/scry-guard) is an Anchor program,
[`ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`](https://explorer.solana.com/address/ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac?cluster=devnet)
on devnet. Arming makes a Guard PDA the SPL delegate for a set amount of one token. The guard can sell only that
amount, only when a configured keeper calls `execute`, only through the pool recorded at arm, only into SOL or USDC,
and only to the owner's wallet, less a fee capped at 1%. The owner can cancel at any time. The server builds unsigned
transactions and the wallet signs the buy and the arm in one request.

### Mainnet and devnet

| | Mainnet | Devnet (the app's default) |
| --- | --- | --- |
| X-Ray, Discover | CoinGecko on-chain data | Same mainnet data: CoinGecko does not index devnet |
| Buy | Jupiter swap, simulated by the server first; no Escape Hatch | Only the Drill token, on a DAMM v2 pool |
| Escape Hatch, keeper, Red Phone alarms | Not available | Armed guards, Drill included; auto-exit on DAMM v2 |

## Screenshots

| Scan tab | Ticker clones | Full X-Ray | Drill incident |
| --- | --- | --- | --- |
| ![Scan tab with recent scans and Judge mode](docs/screenshots/scan.png) | ![Ticker card with one original and five clones](docs/screenshots/ticker-clones.png) | ![Full X-Ray of a tokenized stock](docs/screenshots/full-xray.png) | ![Incident report after a Rug Drill](docs/screenshots/incident.png) |

Captured on an Android phone against the hosted API on 2026-12-15.

## Repository layout

| Path | What |
| --- | --- |
| `apps/mobile` | Android app; `modules/scry-native` is the Kotlin module |
| `apps/server` | `api` and `worker` |
| `packages/shared` | API contract: routes, zod DTOs, entity grammar, fixtures |
| `programs/scry-guard` | The `scry_guard` Anchor program, its IDL and LiteSVM tests |
| `drill-packs`, `tools/drill-capture` | Recorded rugs from CoinGecko and the tool that captures them |
| `infra`, `e2e` | Docker Compose, Caddy, deploy script, landing page; API contract tests and Maestro flows |
| `docs` | Architecture, module notes, spikes, screenshots (index: [docs/README.md](docs/README.md)) |

Architecture, with diagrams: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md).

## Run it yourself

Judges don't need this: the APK uses the hosted API.

### Run the app

```bash
# needs Node 24, pnpm, JDK 17+ and the Android SDK; the app is a development build, not Expo Go
pnpm install
cd apps/mobile
EXPO_PUBLIC_API_MOCK=1 pnpm android                  # mock mode: answers from @scry/shared fixtures, no server
EXPO_PUBLIC_API_URL=<server base url> pnpm android   # against a server
```

### Run the server

```bash
cp infra/.env.example infra/.env      # fill in the required names; values never go into git
docker compose -f infra/docker-compose.yml up -d --build
```

Required, or compose refuses to start: `DOMAIN`, the Postgres and Redis settings and `JWT_PRIVATE_KEY` (Ed25519 PKCS8
PEM: `openssl genpkey -algorithm ed25519 | awk '{printf "%s\\n", $0}'`). Set `COINGECKO_API_KEY` too: without it
X-Ray and Discover answer 503. The rest is optional and
explained in [`infra/.env.example`](infra/.env.example). Every variable, key files, health checks and logs:
[docs/RUN_SERVER.md](docs/RUN_SERVER.md); auto-deploy and reverse proxies: [infra/README.md](infra/README.md).
Without Docker: Postgres 16 and Redis 7, the same variables exported, then `pnpm --filter @scry/server api` and
`pnpm --filter @scry/server worker` (port 8787).
