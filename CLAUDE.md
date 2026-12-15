# SCRY

Android app (Expo + a Kotlin module) that checks a Solana token, ticker or wallet against CoinGecko's on-chain API,
plus its server and the `scry_guard` Anchor program. A pnpm monorepo:

- `apps/mobile` (app; `modules/scry-native` is Kotlin), `apps/server` (Fastify `api` and `worker`),
  `packages/shared` (API contract: routes, zod DTOs, fixtures), `programs/scry-guard` (Anchor), `tools/drill-capture`.
- `docs/architecture/ARCHITECTURE.md` (modules, boundaries, enforced rules), `docs/architecture/adr/` (decisions),
  `docs/modules/` (one note per module), `e2e/` (API contract tests, Maestro flows).

Commands: `pnpm install`, `pnpm check` (typecheck, lint, dependency-cruiser, vitest), `anchor test` in
`programs/scry-guard`. A new dependency or contract change gets an ADR.
