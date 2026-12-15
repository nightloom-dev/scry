# ADR-0003: pnpm monorepo and stack

- Status: accepted; stack refined by ADR-0020 and ADR-0026
- Date: 2026-12-11

## Context

The system has an Expo app with a native Kotlin module, a Fastify server, an Anchor program in Rust, a CLI and a
shared schema package. The single-package layout of ADR-0002 does not fit it. Checks must run the same way locally
and in CI without needing the Android SDK or the Solana toolchain where they are not used.

## Options

1. **pnpm workspaces** (`node-linker=hoisted`), scripts orchestrated from the root, one root vitest config with
   projects. Heavy steps (Android, `anchor test`) run only when their paths change.
2. Separate repositories for mobile, server and program. Simpler CI, but the `packages/shared` contract would have
   to be published as a package: an extra release cycle in a 3.5-day build.
3. npm workspaces. Expo and Metro document monorepos for pnpm and yarn with hoisting.

## Decision

Option 1.

**Layout.** `pnpm-workspace.yaml` lists `apps/*`, `packages/*`, `tools/*` and sets `nodeLinker: hoisted`
(pnpm 10 and later read settings from there, not from `.npmrc`). Packages: `apps/mobile` (`@scry/mobile`),
`apps/server` (`@scry/server`), `packages/shared` (`@scry/shared`), `tools/drill-capture` (`@scry/drill-capture`).
`programs/scry-guard` is an Anchor workspace outside pnpm (Cargo); its tests live inside `programs/scry-guard`.
`drill-packs/` and `infra/` hold data and configs. Node 24, locally and in CI.

**TypeScript.** The single-package scaffold of ADR-0002 (`src/`, `tests/`, `playwright.config.ts`, root
`tsconfig.json`) is removed. Contracts live in `packages/shared` as code; `docs/architecture/contracts/README.md`
points there. Packages extend the strict root `tsconfig.base.json`, and each has a `typecheck` script. `e2e/` holds
`e2e/maestro/ac-*.yaml` (mobile flows) and `e2e/api/ac-*.test.ts` (vitest). Playwright is dropped.

**Mobile template.** `apps/mobile` starts from `npx solana-mobile@latest create -t expo-kit-wallet`, first committed
unchanged (the hackathon track requires this template). Continuous Native Generation: `android/` is not committed, `expo prebuild` creates it.
Native components (Activities, Services) live in the Android library of the module
`apps/mobile/modules/scry-native/android` with its own `AndroidManifest.xml`, merged by the manifest merger. The
config plugin handles only what a library cannot declare (`google-services.json`, `MainApplication` changes). This is
simpler than writing Kotlin files into the generated project with `withDangerousMod`.

**Checks.** `pnpm check` runs, in order: `typecheck` in every package; `eslint .` from the root (flat config,
typescript-eslint; `android/`, `.expo/`, `target/`, `dist/` ignored); dependency-cruiser over `apps`, `packages`,
`tools`, `e2e`; `vitest run` from the root (projects: the packages and `e2e/api`). CI runs the same steps, plus
`anchor test` in `programs/scry-guard` when `programs/` changes.

**Android and Maestro.** An APK build needs the Android SDK and takes 10+ minutes, so it is a separate CI job,
`android`, that runs on pull requests that change mobile paths (`apps/mobile/`, `packages/shared/`,
`pnpm-lock.yaml`) and on manual runs (CI minutes are limited): `expo prebuild -p android`, then
`./gradlew assembleDebug :scry-native:testDebugUnitTest` on JDK 21, with the APK uploaded as an artifact. Maestro flows
in `e2e/maestro/` run on an API 35 emulator with Fake Wallet, outside `pnpm check`.

**Boundaries (dependency-cruiser):**
- `no-cross-app`: `apps/mobile` and `apps/server` do not import each other, `programs/` or `tools/`; they share code
  only through `@scry/shared` (INV-6).
- `shared-is-leaf`: `packages/shared` does not import `apps/`, `tools/` or `programs/` (INV-7).
- `no-circular`, `no-test-imports-in-src` (production code does not import `*.test.ts` or `e2e/`),
  `not-to-unresolvable`.

**Contract.** `packages/shared/src/api/` holds the zod DTO schemas, `packages/shared/fixtures/` the fixtures,
`packages/shared/test-vectors/entities.json` the test vectors. A change to `packages/shared/src/api/` needs an ADR.

## Consequences

- The stack packages are accepted by this ADR, together with the direct dependencies of the generated
  `expo-kit-wallet` template. Any other new dependency needs its own ADR. ADR-0026 later removed the packages that were
  never used.
  - Shared: `zod`; tests: `vitest` (ADR-0002).
  - Mobile: `@gorhom/bottom-sheet`, `react-native-reanimated`, `react-native-gesture-handler`, `victory-native`,
    `@shopify/react-native-skia`, `react-native-view-shot`, `expo-secure-store`, `expo-localization`, `expo-sharing`.
    Gradle: `com.google.mlkit:text-recognition`, `com.google.firebase:firebase-messaging`,
    `androidx.security:security-crypto`, `androidx.core:core-ktx`.
  - Server: `fastify`, `drizzle-orm`, `drizzle-kit`, `postgres`, `ioredis`, `pino`, `@coingecko/coingecko-typescript`,
    `@solana/kit`, `firebase-admin`, `@meteora-ag/cp-amm-sdk`, `@pump-fun/pump-swap-sdk`, `tsx`.
    Rust: `anchor-lang`, `anchor-spl`, `litesvm`.
- i18n without a library: a string dictionary and a `t(key, params)` function in `apps/mobile/src/lib/i18n`. Switch
  to i18next if plurals ever need more than `{n}`.
- Every module is affected by the layout. The contract is `packages/shared`.
