SCRY for Android and Seeker: select a token address, ticker, wallet or link in any app and get a sourced verdict.

- **Phone (Seeker, arm64):** `scry-arm64-v8a.apk`
- **Emulator (x86_64 or arm64, API 35):** `scry-universal.apk`
- **Server:** the app uses the hosted SCRY API; the CoinGecko key stays on the server.
- **Wallet:** Seed Vault on Seeker. On an emulator, install [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases/download/%40solana-mobile/wallet-standard-mobile%400.7.2/fakewallet-v1-debug.apk) first.
- **Judge mode:** tap **Judge mode · ~2 min** on the welcome screen, on the Scan tab (above the **Sandbox** and **Drill** cards) or in Settings (the **Judge mode** section).
  It is a guided tour: scan a Sandbox post, Buy + Arm on devnet, the Red Phone call, the result. The drill funds your wallet with 0.05 devnet SOL.
- **Earlier builds:** if you installed v0.1.0 or v0.1.1, update to this one: the wallet now shows the app as `scry.nightloom-dev.com`.
  v0.1.0 also cannot sign in with a wallet on Android 15.
- **On-chain:** `scry_guard` [`ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`](https://explorer.solana.com/address/ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac?cluster=devnet) (devnet).

Setup, architecture and how CoinGecko and Solana Mobile are used: [README](https://github.com/nightloom-dev/scry#readme).
