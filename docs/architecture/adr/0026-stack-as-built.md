# ADR-0026: Stack as built: no CoinGecko SDK, DEX SDKs, chart or sheet libraries from ADR-0003

- Status: accepted
- Date: 2026-12-14

## Context

ADR-0003 set the stack in advance, before any code. Several of the packages it listed were never
needed, so ADR-0003 no longer described the stack that was actually built.

## Options

1. Keep the packages listed "for later". The architecture docs then misdescribe the stack, and readers
   look for code that does not exist.
2. Record the stack as built and drop the packages that no manifest uses.

## Decision

Option 2. The stack as built differs from ADR-0003 as follows:

- **CoinGecko**: an own client on `fetch` (`apps/server/src/cg`): a cache with a TTL per endpoint, a
  daily credit budget shared through Redis (`CreditGovernor`), and defensive response parsing (an
  unexpected shape yields fewer rows, not an exception). The SDK `@coingecko/coingecko-typescript` is not
  needed: the cache, the credit budget and the parsing of on-chain documents are custom anyway.
- **DEX**: DAMM v2 instructions are built directly on `@solana/kit` (`apps/server/src/dex`); mainnet buys
  go through the Jupiter API. `@meteora-ag/cp-amm-sdk` and `@pump-fun/pump-swap-sdk` are not needed.
- **Charts and sheet**: charts on `react-native-svg` (`apps/mobile/src/lib/ui`); the sheet is the native
  `OverlayActivity` plus `react-native-reanimated` (`apps/mobile/src/features/overlay`).
  `victory-native`, `@shopify/react-native-skia` and `@gorhom/bottom-sheet` are not needed.
- **Locale**: no `expo-localization`; the app ships English only (`apps/mobile/src/lib/i18n`).
- **Sharing**: `scry-native.shareImage` instead of `expo-sharing` (ADR-0020).
- **e2e**: vitest projects and Maestro instead of Playwright (this part of ADR-0002 was replaced by
  ADR-0003).
- **`expo-kit-wallet` template**: the template's unused dependencies (`@expo/vector-icons`,
  `@solana-mobile/skr-domain`, `@solana-program/memo`) are removed from the manifest.

## Consequences

- Bringing back any of the dropped packages needs a new ADR.
- ADR-0002 is partly replaced by ADR-0003 (layout, Playwright); ADR-0003 is amended by ADR-0020 and this
  ADR.
- Modules and contracts are not affected.
