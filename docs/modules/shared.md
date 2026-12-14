# shared: `@scry/shared`

Owner: naezo (see `OWNERS`). Path: `packages/shared/`.

## Purpose

The contract between the app and the server: zod schemas for the API v1 DTOs, the route table, constants, the entity-extraction grammar, test vectors and response fixtures. It depends only on `zod` and is a leaf of the import graph (`depcruise:shared-is-leaf`, INV-7).

## Public API

Package exports: `.`, `./fixtures/*`, `./test-vectors/*`.

| Path | Contents |
| --- | --- |
| `src/api/` | Request/response schemas, `Verdict`, `Fact`, `ApiError`, `GuardStatus`, `Cluster`, WS `live` messages, push payloads (`AlarmPush`, `NoticePush`, `WidgetPush`, union `Push`). `community.ts` holds Radar, Discover, receipts, SKR and drill. |
| `src/api/routes.ts` | `routes`: one entry per HTTP route (method, path, auth kind, schemas) used by both the app client and the server. Also `buildPath`, `wsRoutes`, `RPC_PATH`, `RPC_METHODS`. |
| `src/api/auth.ts` | `INSTALL_HEADER` (`x-install-token`), `AUTH_HEADER`, SIWS and session schemas. |
| `src/entities.ts` | `extractEntities(text)` (full or truncated address, ticker, links, post time), `toEntityInputs` (input for `resolve`), `ocrVariants` (OCR corrections), `isBase58Pubkey`. |
| `src/constants.ts` | `APP_NAME`, PumpSwap and DAMM v2 program ids, WSOL/USDC/SKR mints, the devnet `scry_guard` program id, the CoinGecko attribution URL. |
| `fixtures/` | Canonical API responses. The app's mock client (`EXPO_PUBLIC_API_MOCK=1`) serves them through the same schemas. |
| `test-vectors/entities.json` | Vectors for the entity grammar, run by both the TypeScript and the Kotlin implementation. |

## Rules

- `src/api/` is a contract: changes go through an ADR and are protected for workers (INV-10).
- Push payloads and the types of native HTTP calls have Kotlin copies in `scry-native`. After changing `AlarmPush`, `NoticePush`, `WidgetPush`, `IncidentAckRequest`, `ResolveQuickRequest`, `GuardsResponse` or `routes.incidentAck`, update the Kotlin side in the same branch (INV-11, see [native.md](native.md)).
- After changing `entities.ts`, update `test-vectors/entities.json`; the Kotlin `EntityGrammar` must pass the same vectors.
- The `ago` parameter of localized texts (`I18n` params) is integer seconds; the client formats it (ADR-0016). `ArmRequest.floorPct` is nullable and the server returns the resolved value (ADR-0008). A repeated `txConfirm` is idempotent (ADR-0015).
- Fixtures must stay valid against their schemas; a new route needs a fixture the mock client can serve.

## Tests

`pnpm test` (vitest): `src/entities.test.ts` (grammar), `src/api/routes.test.ts` (path building, unique method and path pairs). The mock client is exercised against the fixtures in `apps/mobile/src/lib/api/fixtures.test.ts` and `client.test.ts`. The Kotlin side runs the entity vectors in `EntityGrammarTest`.
